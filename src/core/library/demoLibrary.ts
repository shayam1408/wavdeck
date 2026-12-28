import { db, type NoxDatabase } from '../../db/database';
import { getAllTracks, getTrackBySha256 } from '../../db/tracksRepo';
import type { Track } from '../../types/domain';
import { buildFileKey } from '../import/fileValidation';
import { runImportBatch, type ImportOptions } from '../import/importEngine';
import { generateDemoTrackFiles } from '../import/demoTrackGenerator';

export const DEMO_LICENSE = 'CC0-1.0';
export const DEMO_PROVENANCE =
  'Original procedural composition authored and synthesized for Wavdeck. Zero third-party samples. Released under CC0 1.0 Universal (Public Domain Dedication).';

export const DEMO_ARTISTS = new Set([
  'Wavdeck Originals',
  'Wavdeck Test Lab',
  'NOX Test Lab',
]);

export interface DemoManifestTrack {
  file: string;
  filename: string;
  title: string;
  artist: string;
  album: string;
  genre: string;
  trackNumber: number;
  duration: number;
  size: number;
  sha256: string;
  license: string;
  provenance: string;
}

export interface DemoManifest {
  version: number;
  packName: string;
  license: string;
  licenseUrl: string;
  provenance: string;
  tracks: DemoManifestTrack[];
}

export function isDemoTrack(track: Pick<Track, 'isDemo' | 'origin' | 'artist'>): boolean {
  return (
    track.isDemo === true ||
    track.origin === 'demo' ||
    DEMO_ARTISTS.has(track.artist)
  );
}

export function splitPersonalAndDemoTracks<T extends Pick<Track, 'isDemo' | 'origin' | 'artist'>>(
  tracks: readonly T[],
): { personal: T[]; demo: T[] } {
  const personal: T[] = [];
  const demo: T[] = [];
  for (const t of tracks) {
    if (isDemoTrack(t)) demo.push(t);
    else personal.push(t);
  }
  return { personal, demo };
}

export interface DemoLoadResult {
  importedCount: number;
  skippedCount: number;
  source: 'bundled' | 'synthesized_fallback';
}

/**
 * Loads the bundled 4-track CC0 original demo pack into IndexedDB through `runImportBatch`.
 * Fully idempotent: tapping twice skips tracks whose SHA-256 or filename+artist already exist.
 * Falls back cleanly to procedural WAV generation if static assets are unavailable.
 */
export async function loadBundledDemoLibrary(
  database: NoxDatabase = db,
  fetchImpl: typeof fetch = fetch,
  importOverrides: Pick<ImportOptions, 'extractMetadata' | 'compressArtwork'> = {},
): Promise<DemoLoadResult> {
  const existingTracks = await getAllTracks(database);
  const existingShas = new Set(
    existingTracks.map((t) => t.sha256).filter((s): s is string => typeof s === 'string' && s.length > 0),
  );
  const existingDemoKeys = new Set(
    existingTracks
      .filter((t) => isDemoTrack(t))
      .map((t) => `${t.title.toLowerCase()}::${t.artist.toLowerCase()}`),
  );

  try {
    const manifestRes = await fetchImpl('/demo/manifest.json');
    if (!manifestRes.ok) {
      throw new Error(`Demo manifest HTTP ${manifestRes.status}`);
    }
    const manifest = (await manifestRes.json()) as DemoManifest;
    if (!Array.isArray(manifest.tracks) || manifest.tracks.length === 0) {
      throw new Error('Demo manifest is empty.');
    }

    const filesToImport: File[] = [];
    const sha256ByFileKey = new Map<string, string>();
    let skippedCount = 0;

    for (const entry of manifest.tracks) {
      const demoKey = `${entry.title.toLowerCase()}::${entry.artist.toLowerCase()}`;
      if (existingShas.has(entry.sha256) || existingDemoKeys.has(demoKey)) {
        skippedCount++;
        continue;
      }
      const alreadyBySha = await getTrackBySha256(entry.sha256, database);
      if (alreadyBySha) {
        skippedCount++;
        continue;
      }

      const audioRes = await fetchImpl(entry.file);
      if (!audioRes.ok) {
        throw new Error(`Demo asset HTTP ${audioRes.status}: ${entry.file}`);
      }
      const rawBuffer = await audioRes.arrayBuffer();
      const copy = new Uint8Array(rawBuffer.byteLength);
      copy.set(new Uint8Array(rawBuffer));
      const file = new File([copy], entry.filename, {
        type: 'audio/mp4',
        lastModified: 1767225600000 + entry.trackNumber * 1000,
      });
      filesToImport.push(file);
      sha256ByFileKey.set(buildFileKey(file), entry.sha256);
    }

    if (filesToImport.length === 0) {
      return { importedCount: 0, skippedCount, source: 'bundled' };
    }

    const job = await runImportBatch(filesToImport, {
      database,
      sha256ByFileKey,
      ...importOverrides,
      defaultTrackExtras: {
        isDemo: true,
        origin: 'demo',
        license: manifest.license || DEMO_LICENSE,
        provenance: manifest.provenance || DEMO_PROVENANCE,
      },
    });

    return {
      importedCount: job.importedCount,
      skippedCount: skippedCount + job.skippedDuplicatesCount,
      source: 'bundled',
    };
  } catch {
    // Graceful fallback: synthesize local CC0 WAV tracks directly in browser
    const rawFiles = await generateDemoTrackFiles();
    const filesToImport = rawFiles.filter((f) => {
      const baseTitle = f.name.replace(/^\d+\s*-\s*[^-]+-\s*/i, '').replace(/\.wav$/i, '').toLowerCase();
      return !existingDemoKeys.has(`${baseTitle}::wavdeck test lab`);
    });
    if (filesToImport.length === 0) {
      return {
        importedCount: 0,
        skippedCount: rawFiles.length,
        source: 'synthesized_fallback',
      };
    }
    const job = await runImportBatch(filesToImport, {
      database,
      ...importOverrides,
      defaultTrackExtras: {
        isDemo: true,
        origin: 'demo',
        license: DEMO_LICENSE,
        provenance: DEMO_PROVENANCE,
      },
    });
    return {
      importedCount: job.importedCount,
      skippedCount: rawFiles.length - filesToImport.length + job.skippedDuplicatesCount,
      source: 'synthesized_fallback',
    };
  }
}
