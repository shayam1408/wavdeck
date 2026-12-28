import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  audioLab,
  EQ_FREQUENCIES,
} from '../core/audio/audioLab';
import * as audioEngineModule from '../core/audio/audioEngine';
import {
  filterPlayableHttpsStations,
  RADIO_ENDPOINTS,
  radioPlayer,
  searchRadioStations,
} from '../core/radio/radioService';

function createMockAudioContext() {
  const createdNodes: { type: string; gain?: { value: number }; frequency?: { value: number } }[] = [];
  const makeGain = () => {
    const node = { gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() };
    createdNodes.push({ type: 'gain', gain: node.gain });
    return node;
  };
  const makeFilter = () => {
    const node = {
      type: 'peaking',
      frequency: { value: 0 },
      Q: { value: 1 },
      gain: { value: 0 },
      connect: vi.fn(),
      disconnect: vi.fn(),
    };
    createdNodes.push({ type: 'filter', gain: node.gain, frequency: node.frequency });
    return node;
  };
  const makeBuffer = (channels: number, length: number) => ({
    getChannelData: () => new Float32Array(length),
    numberOfChannels: channels,
    length,
  });

  const ctx = {
    state: 'running',
    sampleRate: 44100,
    destination: { type: 'destination' },
    resume: vi.fn().mockResolvedValue(undefined),
    createMediaElementSource: vi.fn(() => ({ connect: vi.fn(), disconnect: vi.fn() })),
    createBiquadFilter: vi.fn(makeFilter),
    createGain: vi.fn(makeGain),
    createConvolver: vi.fn(() => ({ buffer: null, connect: vi.fn(), disconnect: vi.fn() })),
    createBuffer: vi.fn(makeBuffer),
    createBufferSource: vi.fn(() => ({
      buffer: null,
      loop: false,
      connect: vi.fn(),
      disconnect: vi.fn(),
      start: vi.fn(),
      stop: vi.fn(),
    })),
    createOscillator: vi.fn(() => ({
      type: 'sine',
      frequency: { value: 0 },
      connect: vi.fn(),
      disconnect: vi.fn(),
      start: vi.fn(),
      stop: vi.fn(),
    })),
  };

  return { ctx, createdNodes };
}

describe('Step D — Opt-in Audio Lab', () => {
  const originalAudioCtx = window.AudioContext;

  beforeEach(() => {
    audioLab.resetForTest();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    window.AudioContext = originalAudioCtx;
    audioLab.resetForTest();
  });

  it('defaults strictly to OFF with zero AudioContext created', () => {
    const spy = vi.fn();
    window.AudioContext = spy as unknown as typeof AudioContext;

    const snap = audioLab.getSnapshot();
    expect(snap.enabled).toBe(false);
    expect(snap.speed).toBe(1);
    expect(snap.reverbWet).toBe(0);
    expect(audioLab.hasAudioContext()).toBe(false);
    expect(audioLab.hasDspGraph()).toBe(false);
    expect(spy).not.toHaveBeenCalled();

    // Configuring presets while OFF must NOT instantiate AudioContext
    audioLab.applySpeedPreset('slowed');
    audioLab.applyEqPreset('gym_bass');
    audioLab.setEqBand(0, 99);
    expect(audioLab.getSnapshot().eqGains[0]).toBe(12);
    expect(audioLab.getSnapshot().speed).toBe(0.84);
    expect(audioLab.getSnapshot().reverbWet).toBe(0.35);
    expect(spy).not.toHaveBeenCalled();
  });

  it('clamps speed, reverb wet, EQ gains, and supports ambient mixer state', () => {
    const { ctx } = createMockAudioContext();
    window.AudioContext = vi.fn(function () {
      return ctx;
    }) as unknown as typeof AudioContext;

    audioLab.setSpeed(5);
    expect(audioLab.getSnapshot().speed).toBe(1.4);
    audioLab.setSpeed(0.1);
    expect(audioLab.getSnapshot().speed).toBe(0.7);
    audioLab.setReverbWet(2);
    expect(audioLab.getSnapshot().reverbWet).toBe(0.7);
    audioLab.setEqBand(2, -50);
    expect(audioLab.getSnapshot().eqGains[2]).toBe(-12);

    // Ambient soundscape works independently without touching main audio element
    audioLab.toggleAmbient('rain');
    audioLab.toggleAmbient('drone');
    expect(audioLab.getSnapshot().activeAmbients).toEqual(['rain', 'drone']);
    expect(audioLab.hasDspGraph()).toBe(false);

    audioLab.setAmbientVolume(0.75);
    expect(audioLab.getSnapshot().ambientVolume).toBe(0.75);

    audioLab.stopAllAmbient();
    expect(audioLab.getSnapshot().activeAmbients).toEqual([]);
  });

  it('connects lazy DSP graph once when turned ON and flattens safely when turned OFF', () => {
    const { ctx, createdNodes } = createMockAudioContext();
    window.AudioContext = vi.fn(function () {
      return ctx;
    }) as unknown as typeof AudioContext;

    const fakeAudio = { playbackRate: 1, preservesPitch: true } as unknown as HTMLAudioElement;
    vi.spyOn(audioEngineModule, 'getAudioEngine').mockReturnValue({
      getAudioElement: () => fakeAudio,
    } as unknown as ReturnType<typeof audioEngineModule.getAudioEngine>);

    audioLab.applySpeedPreset('slowed');
    audioLab.applyEqPreset('gym_bass');
    audioLab.setEnabled(true);

    expect(audioLab.hasDspGraph()).toBe(true);
    expect(ctx.createMediaElementSource).toHaveBeenCalledTimes(1);
    expect(ctx.createBiquadFilter).toHaveBeenCalledTimes(EQ_FREQUENCIES.length);
    expect(fakeAudio.playbackRate).toBe(0.84);
    expect((fakeAudio as unknown as { preservesPitch: boolean }).preservesPitch).toBe(false);

    // Turning OFF flattens EQ/reverb and restores native speed without destroying playback
    audioLab.setEnabled(false);
    expect(audioLab.getSnapshot().enabled).toBe(false);
    expect(fakeAudio.playbackRate).toBe(1);
    expect((fakeAudio as unknown as { preservesPitch: boolean }).preservesPitch).toBe(true);
    const filterGains = createdNodes.filter((n) => n.type === 'filter').map((n) => n.gain?.value);
    expect(filterGains.every((v) => v === 0)).toBe(true);
  });
});

describe('Step D — Live Internet Radio service', () => {
  const originalOnLine = navigator.onLine;

  beforeEach(() => {
    localStorage.clear();
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });
  });

  afterEach(() => {
    Object.defineProperty(navigator, 'onLine', { value: originalOnLine, configurable: true });
  });

  it('guards against offline state with zero network calls', async () => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true });
    const fetchSpy = vi.fn();

    const res = await searchRadioStations({ tag: 'lofi' }, fetchSpy as unknown as typeof fetch);
    expect(res.offline).toBe(true);
    expect(res.stations).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('filters strictly for deduplicated HTTPS stations', () => {
    const filtered = filterPlayableHttpsStations([
      { stationuuid: '1', name: 'HTTP Bad', url_resolved: 'http://example.com/stream', favicon: '', country: 'IN', tags: '', bitrate: 128 },
      { stationuuid: '2', name: 'HTTPS Good', url_resolved: 'https://radio.example/live', favicon: 'http://insecure/icon.png', country: 'US', tags: 'lofi', bitrate: 192 },
      { stationuuid: '3', name: 'Duplicate', url_resolved: 'https://radio.example/live', favicon: '', country: 'US', tags: '', bitrate: 128 },
      { stationuuid: '4', name: '', url_resolved: 'https://noname.example/live', favicon: '', country: '', tags: '', bitrate: 64 },
    ]);
    expect(filtered).toHaveLength(1);
    expect(filtered[0]?.name).toBe('HTTPS Good');
    expect(filtered[0]?.favicon).toBe('');
  });

  it('falls back from primary Radio Browser endpoint to secondary endpoint', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 503 })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => [
          {
            stationuuid: 's1',
            name: 'Chill Station',
            url_resolved: 'https://stream.example/chill',
            favicon: 'https://stream.example/icon.png',
            country: 'DE',
            tags: 'lofi',
            bitrate: 128,
          },
        ],
      });

    const res = await searchRadioStations({ tag: 'lofi' }, fetchMock as unknown as typeof fetch);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain(RADIO_ENDPOINTS[0]);
    expect(String(fetchMock.mock.calls[1]?.[0])).toContain(RADIO_ENDPOINTS[1]);
    expect(res.offline).toBe(false);
    expect(res.stations).toHaveLength(1);
  });

  it('toggles and persists favorite radio stations', () => {
    const st = {
      stationuuid: 'fav-1',
      name: 'Study Beats',
      url_resolved: 'https://beats.example/live',
      favicon: '',
      country: 'IN',
      tags: 'lofi',
      bitrate: 128,
    };
    radioPlayer.toggleFavorite(st);
    expect(radioPlayer.isFavorite('fav-1')).toBe(true);
    expect(localStorage.getItem('wavdeck.radioFavorites')).toContain('Study Beats');

    radioPlayer.toggleFavorite(st);
    expect(radioPlayer.isFavorite('fav-1')).toBe(false);
  });
});

describe('Step D — Flagship Studio Icon assets & cache-bust', () => {
  it('verifies opaque RGB PNG dimensions and index.html ?v=4 cache-busting', async () => {
    const fsSpec = 'node:fs';
    const fs = (await import(/* @vite-ignore */ fsSpec)) as {
      readFileSync: (p: string) => Uint8Array;
    };
    const fsText = (await import(/* @vite-ignore */ fsSpec)) as {
      readFileSync: (p: string, enc: string) => string;
    };

    const expected: [string, number, number][] = [
      ['public/icons/apple-touch-icon.png', 180, 180],
      ['public/icons/icon-192.png', 192, 192],
      ['public/icons/icon-512.png', 512, 512],
      ['public/icons/icon-maskable-512.png', 512, 512],
      ['public/favicon-32.png', 32, 32],
    ];

    for (const [file, expW, expH] of expected) {
      const bytes = fs.readFileSync(file);
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      // PNG signature 0x89504E47
      expect(view.getUint32(0, false)).toBe(0x89504e47);
      // IHDR width / height / colorType (2 = truecolor RGB, opaque, no alpha)
      expect(view.getUint32(16, false)).toBe(expW);
      expect(view.getUint32(20, false)).toBe(expH);
      expect(bytes[25]).toBe(2);
    }

    const html = fsText.readFileSync('index.html', 'utf8');
    expect(html).toContain('/icons/apple-touch-icon.png?v=4');
  });
});
