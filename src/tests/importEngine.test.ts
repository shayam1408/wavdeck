import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NoxDatabase } from '../db/database';
import { parseMetadataFromFilename } from '../core/import/filenameParser';
import { validateAudioFileMeta } from '../core/import/fileValidation';
import { computeAudioFingerprint } from '../core/import/fingerprint';
import { runImportBatch } from '../core/import/importEngine';

function makeAudioFile(name: string, bytes: Uint8Array, type = 'audio/mpeg'): File {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new File([copy], name, { type, lastModified: 1700000000000 });
}

function makeFakeMp3Bytes(seed: number, size = 128): Uint8Array {
  const arr = new Uint8Array(size);
  arr[0] = 0x49; // I
  arr[1] = 0x44; // D
  arr[2] = 0x33; // 3
  for (let i = 3; i < size; i++) {
    arr[i] = (seed + i * 17) & 0xff;
  }
  return arr;
}

describe('importEngine & metadata helpers', () => {
  let db: NoxDatabase;

  beforeEach(() => {
    db = new NoxDatabase(`nox-import-test-${Math.random().toString(36).slice(2)}`);
  });

  afterEach(async () => {
    await db.delete();
  });

  it('parses metadata fallback from common filename formats', () => {
    expect(parseMetadataFromFilename('01 - Burial - Archangel.mp3')).toEqual({
      trackNumber: 1,
      artist: 'Burial',
      title: 'Archangel',
    });
    expect(parseMetadataFromFilename('03. Daft Punk - Veridis Quo.flac')).toEqual({
      trackNumber: 3,
      artist: 'Daft Punk',
      title: 'Veridis Quo',
    });
    expect(parseMetadataFromFilename('simple_ambient_loop.wav')).toEqual({
      trackNumber: null,
      artist: 'Unknown Artist',
      title: 'simple ambient loop',
    });
  });

  it('validates supported formats and rejects unsupported or empty files', () => {
    expect(validateAudioFileMeta({ name: 'song.mp3', type: 'audio/mpeg', size: 100 }).ok).toBe(true);
    expect(validateAudioFileMeta({ name: 'song.m4a', type: 'audio/mp4', size: 100 }).ok).toBe(true);
    expect(validateAudioFileMeta({ name: 'song.wav', type: 'audio/wav', size: 100 }).ok).toBe(true);
    expect(validateAudioFileMeta({ name: 'song.flac', type: 'audio/flac', size: 100 }).ok).toBe(true);
    expect(validateAudioFileMeta({ name: 'video.mp4', type: 'video/mp4', size: 100 }).ok).toBe(false);
    expect(validateAudioFileMeta({ name: 'empty.mp3', type: 'audio/mpeg', size: 0 }).ok).toBe(false);
  });

  it('produces identical duplicate fingerprints for renamed identical files', async () => {
    const bytes = makeFakeMp3Bytes(7, 200);
    const f1 = makeAudioFile('copy1.mp3', bytes);
    const f2 = makeAudioFile('copy2.mp3', bytes);
    const f3 = makeAudioFile('different.mp3', makeFakeMp3Bytes(9, 200));

    expect(await computeAudioFingerprint(f1)).toBe(await computeAudioFingerprint(f2));
    expect(await computeAudioFingerprint(f1)).not.toBe(await computeAudioFingerprint(f3));
  });

  it('imports valid tracks, skips duplicates on re-import (resume safe), and reports failed files', async () => {
    const f1 = makeAudioFile('01 - Nox - Dawn.mp3', makeFakeMp3Bytes(1));
    const f2 = makeAudioFile('02 - Nox - Dusk.mp3', makeFakeMp3Bytes(2));
    const bad = makeAudioFile('notes.txt', new Uint8Array([1, 2, 3]), 'text/plain');

    const job1 = await runImportBatch([f1, bad, f2], {
      database: db,
      extractMetadata: async () => {
        throw new Error('force fallback');
      },
      checkStorageSpace: async () => true,
    });

    expect(job1.status).toBe('completed');
    expect(job1.importedCount).toBe(2);
    expect(job1.failedCount).toBe(1);
    expect(await db.tracks.count()).toBe(2);

    // Re-running with an overlapping file list skips already-committed duplicates cleanly
    const f3 = makeAudioFile('03 - Nox - Night.mp3', makeFakeMp3Bytes(3));
    const job2 = await runImportBatch([f1, f2, f3], {
      database: db,
      extractMetadata: async () => {
        throw new Error('force fallback');
      },
      checkStorageSpace: async () => true,
    });

    expect(job2.importedCount).toBe(1);
    expect(job2.skippedDuplicatesCount).toBe(2);
    expect(await db.tracks.count()).toBe(3);
  });

  it('cancels mid-batch while preserving already committed tracks', async () => {
    const controller = new AbortController();
    const files = [
      makeAudioFile('1.mp3', makeFakeMp3Bytes(11)),
      makeAudioFile('2.mp3', makeFakeMp3Bytes(12)),
      makeAudioFile('3.mp3', makeFakeMp3Bytes(13)),
    ];

    const job = await runImportBatch(files, {
      database: db,
      signal: controller.signal,
      extractMetadata: async () => {
        controller.abort();
        throw new Error('fallback');
      },
      checkStorageSpace: async () => true,
    });

    // File 1 finishes atomic commit before loop checks abort before file 2
    expect(job.status).toBe('cancelled');
    expect(job.importedCount).toBe(1);
    expect(await db.tracks.count()).toBe(1);
  });

  it('stops gracefully when storage pre-flight indicates insufficient space', async () => {
    const f1 = makeAudioFile('1.mp3', makeFakeMp3Bytes(21));
    const f2 = makeAudioFile('2.mp3', makeFakeMp3Bytes(22));
    let calls = 0;

    const job = await runImportBatch([f1, f2], {
      database: db,
      extractMetadata: async () => {
        throw new Error('fallback');
      },
      checkStorageSpace: async () => {
        calls++;
        return calls === 1;
      },
    });

    expect(job.status).toBe('failed');
    expect(job.importedCount).toBe(1);
    expect(job.failedCount).toBe(1);
    expect(job.errorMessage).toMatch(/storage/i);
    expect(await db.tracks.count()).toBe(1);
  });
});
