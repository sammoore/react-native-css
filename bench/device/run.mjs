/* eslint-disable */
/**
 * Single-ref on-device benchmark driver (agent-readable stdout JSONL + strict exit codes).
 *
 * Usage:
 *   node bench/device/run.mjs --platform ios|android [--device <id>] [--ref WORKTREE|<git-ref>]
 *     [--css plain|tailwind] [--runs 10] [--warmup 3] [--mem-runs 3] [--items 1000]
 *     [--filter <re>] [--gc 1|0] [--max-temp 38] [--timeout 300] [--round 0]
 *     [--bundle <path/to/override.hbc>] [--skip-install] [--skip-cold-discard]
 *     [--rebuild] [--allow-simulator] [--json]
 *
 * Exit codes:
 *   0  all scenarios passed
 *   1  one or more scenarios failed assertions or threw
 *   2  build, install, bundle or device setup error
 *   3  timeout waiting for device results
 */
import { parseArgs } from "node:util";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { buildDeviceBundle } from "./bundle.mjs";
import { parseJsonlFallback, startCollector } from "./collector.mjs";
import {
  buildAndroidApk,
  buildIosApp,
  clearAndroidFallback,
  DEFAULT_BUNDLE_ID,
  dumpAndroidLogs,
  getHostLanIp,
  installAndroidApk,
  installIosApp,
  launchAndroid,
  launchIos,
  listAndroidDevices,
  listIosDevices,
  pullAndroidFallback,
  pullIosFallback,
  pushAndroidBundle,
  pushIosBundle,
  readAndroidMeminfo,
  waitAndroidCooldown,
} from "./devices.mjs";

export async function runDeviceBench(opts) {
  const {
    platform,
    device: requestedDevice,
    lib = "nw5",
    ref = "WORKTREE",
    css = "plain",
    runs = 10,
    warmup = 3,
    memRuns = 3,
    items = 1000,
    filter = "",
    gc = true,
    maxTemp = 38,
    timeoutSec = 300,
    round = 0,
    bundlePath = null,
    skipInstall = false,
    skipColdDiscard = false,
    rebuild = false,
    allowSimulator = false,
    teamId = process.env.BENCH_IOS_TEAM_ID,
  } = opts;

  // 1. Resolve physical device
  let device;
  if (platform === "android") {
    const list = listAndroidDevices({ allowSimulator });
    device = requestedDevice
      ? list.find((d) => d.id === requestedDevice)
      : list[0];
    if (!device) {
      throw Object.assign(
        new Error(
          requestedDevice
            ? `Android device "${requestedDevice}" not found or is an emulator (pass --allow-simulator to include emulators)`
            : "No physical Android device attached via adb (pass --allow-simulator to include emulators)",
        ),
        { exitCode: 2 },
      );
    }
  } else if (platform === "ios") {
    const list = listIosDevices({ allowSimulator });
    device = requestedDevice
      ? list.find((d) => d.id === requestedDevice || d.devicectlId === requestedDevice)
      : list.find((d) => d.connected) ?? list[0];
    if (!device) {
      throw Object.assign(
        new Error(
          requestedDevice
            ? `iOS device "${requestedDevice}" not found`
            : "No physical iOS device found via `xcrun devicectl list devices` (pass --allow-simulator for simulators)",
        ),
        { exitCode: 2 },
      );
    }
    if (device.physical && !device.connected) {
      throw Object.assign(
        new Error(
          `Physical iOS device "${device.name}" (${device.id}) is "${device.state}" — connect/unlock it first`,
        ),
        { exitCode: 2 },
      );
    }
  } else {
    throw Object.assign(new Error(`Unsupported platform "${platform}"`), {
      exitCode: 2,
    });
  }

  const isSim = !device.physical;

  // 2. Build & install host app once (unless --skip-install)
  if (!skipInstall) {
    if (platform === "android") {
      const apk = buildAndroidApk({ rebuild });
      installAndroidApk(device.id, apk, DEFAULT_BUNDLE_ID);
    } else {
      const app = buildIosApp({
        rebuild,
        teamId,
        simulator: isSim,
        destinationId: isSim ? device.id : null,
      });
      installIosApp(device.id, app, { simulator: isSim });
    }
  }

  // 3. Build (if needed) & push override.hbc
  let hbcPath = bundlePath;
  let bundleMeta = null;
  if (!hbcPath) {
    bundleMeta = await buildDeviceBundle({
      platform,
      lib,
      ref,
      items,
      runs,
      warmup,
    });
    hbcPath = bundleMeta.hbcPath;
  }

  const pushedMd5 =
    platform === "android"
      ? pushAndroidBundle(device.id, hbcPath, DEFAULT_BUNDLE_ID)
      : pushIosBundle(device.id, hbcPath, DEFAULT_BUNDLE_ID, {
          simulator: isSim,
        });

  // 4. Thermal cooldown (Android) + device metadata
  let deviceInfo;
  if (platform === "android") {
    deviceInfo = await waitAndroidCooldown(device.id, maxTemp);
  } else {
    deviceInfo = {
      id: device.id,
      model: device.model,
      os: device.os,
      physical: device.physical,
    };
  }

  // 5. Optional discarded cold launch (also records cold-start timing)
  const hostIp =
    platform === "android" || isSim ? "127.0.0.1" : getHostLanIp();

  let coldStartRecord = null;
  if (!skipColdDiscard) {
    const coldCollector = await startCollector();
    try {
      const coldQuery = new URLSearchParams({
        host: hostIp,
        port: String(coldCollector.port),
        css,
        items: String(items),
        coldOnly: "1",
      }).toString();
      if (platform === "android") {
        clearAndroidFallback(device.id, DEFAULT_BUNDLE_ID);
        launchAndroid(device.id, coldQuery, coldCollector.port, DEFAULT_BUNDLE_ID);
      } else {
        launchIos(device.id, coldQuery, DEFAULT_BUNDLE_ID, { simulator: isSim });
      }
      const coldPayload = await coldCollector.waitForResults(60_000);
      coldStartRecord = coldPayload?.header?.coldStart ?? null;
    } finally {
      await coldCollector.close();
    }
  }

  // 6. Main timed run
  let hostAndroidMeminfo = null;
  const collector = await startCollector({
    onMemoryReady: async () => {
      if (platform === "android") {
        hostAndroidMeminfo = readAndroidMeminfo(device.id, DEFAULT_BUNDLE_ID);
      }
    },
  });

  let payload = null;
  let launchInfo = {};
  const runId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  try {
    const query = new URLSearchParams({
      host: hostIp,
      port: String(collector.port),
      css,
      runs: String(runs),
      warmup: String(warmup),
      memRuns: String(memRuns),
      items: String(items),
      filter,
      gc: gc ? "1" : "0",
      round: String(round),
      runId,
    }).toString();

    if (platform === "android") {
      clearAndroidFallback(device.id, DEFAULT_BUNDLE_ID);
      launchInfo = launchAndroid(
        device.id,
        query,
        collector.port,
        DEFAULT_BUNDLE_ID,
      );
    } else {
      launchIos(device.id, query, DEFAULT_BUNDLE_ID, { simulator: isSim });
    }

    payload = await collector.waitForResults(timeoutSec * 1000);

    // Fallback: pull bench.jsonl if HTTP POST was blocked (e.g., iOS Local Network prompt).
    if (!payload) {
      const fallbackRaw =
        platform === "android"
          ? pullAndroidFallback(device.id, DEFAULT_BUNDLE_ID)
          : pullIosFallback(device.id, DEFAULT_BUNDLE_ID, { simulator: isSim });
      if (fallbackRaw) {
        const parsed = parseJsonlFallback(fallbackRaw);
        if (parsed.complete && parsed.header?.runId === runId) {
          payload = {
            header: parsed.header,
            results: parsed.results,
            failures: parsed.failures,
          };
        }
      }
    }
  } finally {
    await collector.close();
  }

  if (!payload) {
    if (platform === "android") {
      process.stderr.write(
        "\n--- last 200 logcat lines ---\n" + dumpAndroidLogs(device.id, 200),
      );
    }
    throw Object.assign(
      new Error(`Timed out after ${timeoutSec}s waiting for device results`),
      { exitCode: 3 },
    );
  }

  // Attach host-side Android dumpsys meminfo (PSS + breakdown) to the mounted memory row.
  if (hostAndroidMeminfo) {
    const memRow = payload.results.find(
      (r) => r.scenario === "memory, mounted tree (JS heap)",
    );
    if (memRow) {
      memRow.osPssMiB = hostAndroidMeminfo.totalPssMiB;
      memRow.osRssMiB = hostAndroidMeminfo.totalRssMiB;
      memRow.osMemoryBreakdown = hostAndroidMeminfo.breakdown;
    }
  }

  const header = {
    ...payload.header,
    device: deviceInfo,
    pushedMd5,
    ...(coldStartRecord ? { coldLaunchStart: coldStartRecord } : {}),
    ...(launchInfo.amStartTotalMs != null
      ? { amStartTotalMs: launchInfo.amStartTotalMs }
      : {}),
  };

  return {
    header,
    results: payload.results.map((r) => ({
      ...r,
      device: deviceInfo.model,
    })),
    failures: payload.failures ?? [],
  };
}

// CLI entrypoint
if (resolve(process.argv[1] ?? "") === resolve(fileURLToPath(import.meta.url))) {
  const { values } = parseArgs({
    options: {
      platform: { type: "string" },
      device: { type: "string" },
      lib: { type: "string", default: "nw5" },
      ref: { type: "string", default: "WORKTREE" },
      css: { type: "string", default: "plain" },
      runs: { type: "string", default: "10" },
      warmup: { type: "string", default: "3" },
      "mem-runs": { type: "string", default: "3" },
      items: { type: "string", default: "1000" },
      filter: { type: "string", default: "" },
      gc: { type: "string", default: "1" },
      "max-temp": { type: "string", default: "38" },
      timeout: { type: "string", default: "300" },
      round: { type: "string", default: "0" },
      bundle: { type: "string" },
      "skip-install": { type: "boolean", default: false },
      "skip-cold-discard": { type: "boolean", default: false },
      rebuild: { type: "boolean", default: false },
      "allow-simulator": { type: "boolean", default: false },
      json: { type: "boolean", default: false },
    },
  });

  if (!values.platform) {
    console.error(
      "usage: run.mjs --platform ios|android [--device <id>] [--ref <ref>] [--css plain|tailwind]",
    );
    process.exit(2);
  }

  try {
    const out = await runDeviceBench({
      platform: values.platform,
      device: values.device,
      lib: values.lib,
      ref: values.ref,
      css: values.css,
      runs: Number(values.runs),
      warmup: Number(values.warmup),
      memRuns: Number(values["mem-runs"]),
      items: Number(values.items),
      filter: values.filter,
      gc: values.gc !== "0" && values.gc !== "false",
      maxTemp: Number(values["max-temp"]),
      timeoutSec: Number(values.timeout),
      round: Number(values.round),
      bundlePath: values.bundle ? resolve(values.bundle) : null,
      skipInstall: values["skip-install"],
      skipColdDiscard: values["skip-cold-discard"],
      rebuild: values.rebuild,
      allowSimulator: values["allow-simulator"],
    });

    if (values.json) {
      console.log(JSON.stringify(out, null, 2));
    } else {
      const h = out.header;
      console.log(
        `# engine=${h.engine} platform=${h.platform} build=${h.build} ` +
          `device=${JSON.stringify(h.device?.model ?? "unknown")} ` +
          `lib=${h.lib ?? values.lib} css=${h.css} gc=${h.gc} ref=${h.ref} md5=${String(h.pushedMd5 ?? "").slice(0, 12)}`,
      );
      for (const r of out.results) {
        console.log(`BENCH ${JSON.stringify(r)}`);
      }
      console.log(
        `BENCH_DONE ${JSON.stringify({
          ok: out.failures.length === 0,
          failures: out.failures,
          coldStart: h.coldLaunchStart ?? h.coldStart,
          thermalStart: h.thermalStart,
          thermalEnd: h.thermalEnd,
        })}`,
      );
    }

    process.exit(out.failures.length === 0 ? 0 : 1);
  } catch (err) {
    console.error(err?.stack ?? String(err));
    process.exit(err?.exitCode ?? 2);
  }
}
