import { describe, expect, it, vi } from 'vitest';
import { BlobUrlManager } from '../core/media/blobUrlManager';

describe('BlobUrlManager', () => {
  it('commits new audio URL before revoking the previous one and discards unused URLs', () => {
    let counter = 0;
    const revoked: string[] = [];
    const mockApi = {
      createObjectURL: vi.fn(() => `blob:nox-${++counter}`),
      revokeObjectURL: vi.fn((u: string) => revoked.push(u)),
    };

    const mgr = new BlobUrlManager(mockApi, 2);
    const u1 = mgr.prepareAudioUrl(new Blob(['a']));
    mgr.commitAudioUrl(u1, 't1');
    expect(revoked).toEqual([]);

    const uStale = mgr.prepareAudioUrl(new Blob(['stale']));
    mgr.discardUnusedAudioUrl(uStale);
    expect(revoked).toEqual(['blob:nox-2']);

    const u2 = mgr.prepareAudioUrl(new Blob(['b']));
    mgr.commitAudioUrl(u2, 't2');
    expect(revoked).toEqual(['blob:nox-2', 'blob:nox-1']);
    expect(mgr.getActiveAudioInfo()).toEqual({ trackId: 't2', url: 'blob:nox-3' });
  });

  it('evicts only unreferenced LRU artwork URLs beyond cache limit', () => {
    let counter = 0;
    const revoked: string[] = [];
    const mgr = new BlobUrlManager(
      {
        createObjectURL: () => `blob:art-${++counter}`,
        revokeObjectURL: (u) => revoked.push(u),
      },
      2,
    );

    mgr.acquireArtworkUrl('a1', new Blob(['1']));
    mgr.acquireArtworkUrl('a2', new Blob(['2']));
    // Release a1 so it becomes eligible for eviction
    mgr.releaseArtworkUrl('a1');
    // Adding a3 triggers eviction of unreferenced a1 (leaving ref-counted a2 alive)
    mgr.acquireArtworkUrl('a3', new Blob(['3']));

    expect(revoked).toEqual(['blob:art-1']);
    expect(mgr.getArtworkCacheSize()).toBe(2);

    mgr.dispose();
    expect(mgr.getArtworkCacheSize()).toBe(0);
  });

  it('retainAudioUrls prunes stale preloads and NEVER revokes the currently active URL', () => {
    let counter = 0;
    const revoked: string[] = [];
    const mgr = new BlobUrlManager(
      {
        createObjectURL: () => `blob:a-${++counter}`,
        revokeObjectURL: (u) => revoked.push(u),
      },
      2,
    );

    const u1 = mgr.prepareAudioUrl(new Blob(['1']));
    const u2 = mgr.prepareAudioUrl(new Blob(['2']));
    const u3 = mgr.prepareAudioUrl(new Blob(['3']));
    mgr.setPreloadedAudioUrl('t1', u1);
    mgr.setPreloadedAudioUrl('t2', u2);
    mgr.setPreloadedAudioUrl('t3', u3);
    mgr.commitAudioUrl(u2, 't2');

    // Keep only t3 (t2 is active so it must NOT be revoked; t1 must be evicted & revoked)
    mgr.retainAudioUrls(new Set(['t3']));
    expect(revoked).toEqual(['blob:a-1']);
    expect(mgr.getPreloadedAudioUrl('t2')).toBe('blob:a-2');
    expect(mgr.getPreloadedAudioUrl('t3')).toBe('blob:a-3');
    expect(mgr.getPreloadedAudioUrl('t1')).toBeNull();
  });

  it('retains a bounded 5-track preload window and evicts only stale 6th+ URLs', () => {
    let counter = 0;
    const revoked: string[] = [];
    const mgr = new BlobUrlManager(
      {
        createObjectURL: () => `blob:w-${++counter}`,
        revokeObjectURL: (u) => revoked.push(u),
      },
      2,
    );

    for (let i = 1; i <= 6; i++) {
      mgr.setPreloadedAudioUrl(`t${i}`, mgr.prepareAudioUrl(new Blob([String(i)])));
    }
    mgr.commitAudioUrl(mgr.getPreloadedAudioUrl('t4')!, 't4');

    const evicted = mgr.retainAudioUrls(new Set(['t2', 't3', 't4', 't5', 't6']));
    expect(evicted).toEqual(['t1']);
    expect(revoked).toEqual(['blob:w-1']);
    expect(mgr.getPreloadedCount()).toBe(5);
  });
});
