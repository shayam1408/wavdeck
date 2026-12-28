# Wavdeck

**Wavdeck** is a personal, offline-first music library and playback Progressive Web App (PWA) designed for reliability on desktop browsers and iOS Safari standalone Home Screen installs. It keeps audio files as native `Blob` objects inside IndexedDB (never Base64, never routed through a remote streaming backend or CDN), pairs a pure HTML5 `<audio>` playback engine with five bespoke visual skins, and adds practical local tools for workouts, desk listening, study sessions, and metadata-only backups.

---

## Key Features

- **Offline-First Local Library:** Imports MP3, M4A, WAV, and FLAC files via file picker, folder picker (`webkitdirectory` where supported), or desktop drag-and-drop. Parses tags & artwork off the main thread via a `music-metadata` Web Worker, commits atomically per track, and renders 1,000+ track lists smoothly with `@tanstack/react-virtual`.
- **Reliable Native `<audio>` Playback Engine:** Uses a single persistent `<audio>` element with a bounded 5-track hot-preload URL pool (`{prev2, prev1, current, next1, next2}`), explicit MIME normalization, `navigator.audioSession.type = 'playback'` where supported, lock-screen `MediaSession` controls, anti-repeat Smart Shuffle, and zero mandatory Web Audio dependency on the default playback path.
- **5 Original Visual Skins** *(internal theme IDs remain stable for existing preferences)*:

  | Display Name | Internal ID | Character |
  |---|---|---|
  | **Pulse Flow** | `spotify` | Dynamic palette top wash, compact quick-pick tiles, 3-pane desktop layout |
  | **Crimson Glass** | `apple` | Translucent frosted floating capsules, drifting mesh artwork backdrop, pop-scale cover |
  | **Night Ops** | `batman` | Pure `#000000` OLED carbon grid, corner bracket reticles, segmented precision rail |
  | **Analog Atelier** | `vinyl` | Warm espresso charcoal, brushed brass, spinning vinyl platter & animated tonearm |
  | **Tape Studio** | `cassette` | Anodized gunmetal, signal orange, smoked-acrylic shell & dual spinning tape reels |

- **First-Visit Welcome & Isolated CC0 Demo Pack:** New visitors can explore 4 original Wavdeck compositions (~32–38s stereo AAC `.m4a` files, ~1.14 MiB total) without importing files first. Demo tracks are tagged (`isDemo: true`, `origin: 'demo'`), excluded from Replay stats, and removable in one tap without touching personal tracks.
- **Workout & Desk Utilities:**
  - **Gym / Cycling Mode:** Oversized OLED tap zones, optional Screen Wake Lock, spin-bike interval presets (`30m Ride`, `45m Ride`, `HIIT 1m Hard · 1m Easy`, custom minutes), and **PR Beat-Drop** bookmarks.
  - **StandBy Desk Clock:** Full-screen OLED tabular clock paired with live track visuals (stacked portrait / side-by-side landscape).
- **Offline Power Tools:** Synced `.lrc` lyrics (tap-a-line-to-seek), Sleep / Study timer (`15m–60m` or `End of Track`), 1-tap Mood tags (`Gym`, `Cycling`, `Study`, `Night Drive`, `Chill`, `Hindi`), touch drag-to-reorder Up Next queue, and HTML5 Canvas **Offline Replay Share Cards** (`1080×1920` Story / `1080×1080` Square).
- **Opt-In Foreground Audio Lab:** Defaults strictly to **OFF** (zero `AudioContext` created on boot). When enabled by the user, provides Speed / Slowed + Reverb presets, algorithmic stereo `ConvolverNode` reverb, a 10-band EQ, and a 0 KB procedural **Offline Study Ambient Mixer** (Soft Rain, Deep Brown Noise, Warm Pink Noise, 852 Hz Calm Drone).
- **Live Internet Radio (`LIVE · INTERNET`):** Explicitly separated from your offline library, backed by Radio Browser API HTTPS streams with automatic server fallback and offline detection (zero network requests when `!navigator.onLine`).
- **Privacy-First Metadata Backup & Restore (`schemaVersion: 1`):** Exports an explicit allowlist of personal library metadata (track manifest with UUIDs & SHA-256, playlists, mood tags, `.lrc` lyrics, PR Beat-Drop bookmarks, Replay stats, and safe UI settings). **Audio Blobs remain local**, and private sync config is never exported. Restore previews exact SHA-256 matches, UUID matches, unchecked manual Title+Artist candidates, and missing audio files (preserving missing playlist entries losslessly without fake audio blobs).
- **Optional Advanced / Local PC Sync:** Self-hosted Windows + Tailscale HTTPS companion (`wavdeck_server.py`) with Exportify CSV batching and zero-space rolling temp staging lives tucked inside a collapsible section in Settings.

---

## Offline-First Architecture

```mermaid
flowchart TB
  UI["React UI (5 Skins, Virtual Lists, Overlays)"]
  SW["Service Worker (vite-plugin-pwa)\nPrecaches App Shell + /demo/ Pack Only"]
  Engine["Single Persistent HTMLAudioElement\n(Zero AudioContext on Default Path)"]
  Lab["Opt-In Foreground Audio Lab\n(Lazy AudioContext + 0 KB Ambient Synth)"]
  Radio["Live Internet Radio\n(Separate audio element, HTTPS-only)"]
  IDB["IndexedDB via Dexie v2 (nox-music-db)\ntracks · audioFiles · artwork · playlists\nplaylistTracks · settings · playerState · importJobs"]
  LS["localStorage\ntheme · shuffle · trackExtras\nreplayStats · onboardingCompleted"]
  Worker["metadata.worker.ts\n(music-metadata ESM)"]

  SW --> UI
  UI --> Engine
  UI -. "explicit opt-in" .-> Lab
  Lab -. "connects lazily" .-> Engine
  UI -. "online only" .-> Radio
  UI --> Worker
  Worker --> IDB
  Engine --> IDB
  UI --> LS
```

- **Database Schema (`nox-music-db`, Dexie v2):** Audio bytes live exclusively in `audioFiles` so library queries, sorting, and search never load gigabytes of `Blob`s into memory. Schema migrations are strictly additive and never delete user music.
- **Workbox Boundary:** Precaches the app shell (`js, css, html, svg, png, woff2, webmanifest`) plus only the small bundled CC0 demo pack (`demo/*.m4a`, `demo/*.json`). Arbitrary user audio is never cached by Workbox (`runtimeCaching: []`).

---

## Local Development, Testing & Build

```bash
npm install
npm run dev        # Start Vite dev server
npm run typecheck  # Strict TypeScript check (app + node configs)
npm test           # Run Vitest unit suite (fake-indexeddb + isolated DBs)
npm run build      # Typecheck + production Vite + PWA build into dist/
npm run preview    # Preview built production bundle locally
```

---

## Privacy, Backups & Demo Licensing

- **100% Local-First:** No accounts, no backend required, no analytics, no ads, and no remote font/icon CDNs at runtime.
- **Metadata Backup Allowlist:** Exported JSON backups (`schemaVersion: 1`, `appVersion: "1.5.0"`) include **only** personal track metadata, playlists, mood tags, `.lrc` lyrics, PR Beat-Drop bookmarks, Replay stats, and safe UI preferences. Private keys (`wavdeck.sync.serverUrl`, `wavdeck.sync.token`, localhost/Tailscale URLs, tokens, credentials) and demo tracks are strictly excluded.
- **Audio Bytes Stay Local:** Restoring a backup never wipes or overwrites existing `audioFiles` Blobs and never creates empty/unplayable ghost rows. Missing playlist items stay visible as disabled `"Missing offline file"` rows with preserved metadata.
- **Demo Library License (`CC0-1.0`):** All 4 bundled demo tracks in `public/demo/` (*Midnight Chord Pad*, *Lo-Fi Pulse*, *Warm Synth Arpeggio*, *Quiet Horizon*) are original procedural stereo compositions authored and synthesized exclusively for Wavdeck with zero third-party samples, released under **CC0 1.0 Universal** (see `public/demo/manifest.json`). Clearing demo tracks deletes them from IndexedDB, playlists, artwork, and `trackExtras` without touching personal music; static bundled assets under `/demo/` may remain in the app's service-worker cache for offline access.

---

## Known iOS WebKit Limitations

Testing on real hardware (iPhone 12, iOS standalone Home Screen PWA) revealed real WebKit constraints that Wavdeck mitigates honestly rather than hiding:

- **Background pause/resume & Control Center stability:** iOS WebKit can suspend web audio pipelines when an installed PWA enters the background or the screen locks. Wavdeck keeps the default playback path on a single native `HTMLAudioElement` with hot-preloaded `blob:` URLs (zero `AudioContext`) for maximum reliability, but OS-level media suspension cannot be guaranteed away completely across all iOS versions.
- **Opt-In Audio Lab DSP:** Turning **Audio Lab ON** lazily attaches a `MediaElementAudioSourceNode` for EQ, speed, and reverb. Leave it **OFF** when locking your screen or exercising for maximum background reliability and battery life.
- **Storage Persistence & Eviction:** `navigator.storage.persist()` reduces automatic eviction risk, but Safari/iOS does not guarantee permanent retention. Clearing Safari website data or extreme OS storage pressure can still remove local IndexedDB audio—always keep original backups of your music files.
- **Screen Wake Lock:** Supported selectively depending on iOS version and Low Power Mode; Gym Mode degrades gracefully when unavailable.
- **Folder Picking:** `webkitdirectory` behavior varies on iOS Safari; a standard multi-file picker fallback is always provided.

---

## License

Application source is maintained at [shayam1408/wavdeck](https://github.com/shayam1408/wavdeck). Bundled demo compositions under `public/demo/` are dedicated to the public domain under **CC0 1.0 Universal**.
