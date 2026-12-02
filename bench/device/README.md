# On-Device Benchmarks (`bench/device/`)

Runs the shared benchmark suite (`bench/scenarios.tsx`) on **physical iOS and
Android devices** with real React Native Fabric (RN 0.88 / Expo 58), production
Hermes, and a Nitro V1 native module (`BenchNative`) for deterministic JSI GC,
kernel memory footprint, and cold-start timing.

## Architecture

- **`nitro-bench/`**: Local Nitro V1 `HybridObject` (`BenchNative`) providing:
  - `collectGarbage()` via C++ JSI `runtime.instrumentation().collectGarbage("bench")`
    in Release builds (no simulator-only memory warnings or `send-trim-memory` hacks).
  - `getProcessMemory()` via `task_vm_info` (`phys_footprint` & `ledger_phys_footprint_peak`)
    on iOS and `/proc/self/status` on Android (complemented by host `dumpsys meminfo` PSS).
  - `getProcessStartMs()` / `getMonotonicMs()` for real cold-start timings.
  - `writeResultsFile()` writing `bench.jsonl` to `Documents/` (iOS) or
    `getExternalFilesDir(null)` (Android) — accessible on unrooted Release devices.
- **`app/`**: Minimal Expo 58 / RN 0.88 Release host app (native `ios/` and
  `android/` folders are generated and gitignored).
  - Loads `override.hbc` from `Documents/override.hbc` (iOS) or
    `/sdcard/Android/data/<pkg>/files/override.hbc` (Android) so commits can be
    compared without rebuilding the APK/IPA.
  - Probes only `item-0` (`ProbeView` / `ProbePressable`) to assert styles and
    light/dark colors actually reached Fabric with zero overhead on items `1..999`.
  - Records both **`frameIdleMs`** (JS + Fabric + Yoga + paint, primary) and
    **`jsCommitMs`** (JS + React commit, comparable with `bench/hermes/`).
- **`bundle.mjs`**: Compiles both `plain` and `tailwind` stylesheets in Node
  using the target git ref's own `src/compiler/`, bundles against that ref's
  `src/native/` with `--reset-cache`, and compiles to `override.hbc` via RN
  0.88's `hermesc -O`.
- **`run.mjs` / `compare.mjs`**: Agent-friendly host CLI drivers emitting
  `BENCH {...}` JSONL + `BENCH_DONE {...}` (or `--json`), with strict exit
  codes (`0` pass, `1` scenario failure, `2` build/device error, `3` timeout),
  MD5 bundle verification, thermal cooldown, and control-drift rejection.

## One-time setup

```bash
cd bench/device/app
bun install   # or npm install
```

- **iOS physical device:** Set `BENCH_IOS_TEAM_ID=<your Apple Team ID>` (and
  ensure the device is paired & unlocked in Xcode). Nitro V1 builds via RN 0.88
  SwiftPM (`setup-apple-spm.js`, no CocoaPods required — handled automatically
  by `devices.mjs` on first build).
- **Android physical device:** Enable USB debugging and connect over USB.

## Running

```bash
# Single run on a physical Android or iOS device
node bench/device/run.mjs --platform android --css plain
node bench/device/run.mjs --platform ios --css tailwind --json

# Compare two commits (builds native app once, swaps override.hbc per round)
node bench/device/compare.mjs bench HEAD --platform android --rounds 4
node bench/device/compare.mjs bench HEAD --platform ios --rounds 4 --json

# Compare NativeWind v4 vs v5 on-device (plain CSS; reuses the same native app)
BENCH_NW4_INTEROP=/path/to/react-native-css-interop \
  node bench/device/compare.mjs nw4 nw5 --platform ios --rounds 4
```

Useful flags:

| Flag | Default | Meaning |
| --- | --- | --- |
| `--platform` | required | `ios` or `android` |
| `--device` | first physical | Specific UDID / adb serial |
| `--lib` | `nw5` | Library adapter (`nw5` or `nw4`; NW4 requires `BENCH_NW4_INTEROP`) |
| `--libs` | — | Comma-separated libraries for `compare.mjs` (e.g. `nw4,nw5`) |
| `--ref` | `WORKTREE` | Git ref to bundle (for `run.mjs`) |
| `--css` | `plain` | `plain` or `tailwind` |
| `--runs` / `--warmup` | `10` / `3` | Timed and warmup iterations |
| `--items` | `1000` | Items per tree (2,003 views at 1,000) |
| `--filter` | `""` | RegExp matching scenario names |
| `--gc` | `1` | Run JSI `collectGarbage()` before every timed run |
| `--max-temp` | `38` | Android battery °C cooldown gate between rounds |
| `--tolerance` | `0.15` | Control-drift threshold on `remount, raw react-native` |
| `--rebuild` | `false` | Force `expo prebuild --clean` + native Release rebuild |
| `--allow-simulator` | `false` | Opt-in for simulators/emulators (rejected by default) |
| `--json` | `false` | Print single JSON object to stdout |
