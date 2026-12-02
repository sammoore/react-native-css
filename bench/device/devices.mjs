/* eslint-disable */
/**
 * Physical device control for Android (`adb`) and iOS (`xcrun devicectl` + `xcodebuild`).
 * Rejects emulators/simulators by default unless `allowSimulator` is explicitly passed.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
export const APP_DIR = join(here, "app");
export const BUILD_DIR = join(here, ".build");
export const DEFAULT_BUNDLE_ID =
  process.env.BENCH_BUNDLE_ID ?? "com.nativewind.rncssbench";

function run(cmd, args, opts = {}) {
  return execFileSync(cmd, args, {
    encoding: "utf8",
    maxBuffer: 1 << 26,
    ...opts,
  });
}

export function md5File(filePath) {
  return createHash("md5").update(readFileSync(filePath)).digest("hex");
}

export function getHostLanIp() {
  const nets = os.networkInterfaces();
  // Prefer en0 / en1 (macOS Wi-Fi/Ethernet), then any non-internal IPv4.
  const order = ["en0", "en1", ...Object.keys(nets)];
  for (const name of order) {
    for (const iface of nets[name] ?? []) {
      if (iface.family === "IPv4" && !iface.internal) return iface.address;
    }
  }
  return "127.0.0.1";
}

// ============================================================================
// Android (adb)
// ============================================================================

export function listAndroidDevices({ allowSimulator = false } = {}) {
  const out = run("adb", ["devices", "-l"]);
  const devices = [];
  for (const line of out.split("\n").slice(1)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const parts = trimmed.split(/\s+/);
    const serial = parts[0];
    const state = parts[1];
    if (state !== "device") continue;
    const isEmulator = serial.startsWith("emulator-");
    if (isEmulator && !allowSimulator) continue;
    const modelMatch = trimmed.match(/model:(\S+)/);
    devices.push({
      id: serial,
      model: modelMatch ? modelMatch[1].replace(/_/g, " ") : serial,
      physical: !isEmulator,
    });
  }
  return devices;
}

export function getAndroidDeviceInfo(serial) {
  const prop = (k) =>
    run("adb", ["-s", serial, "shell", "getprop", k]).trim();
  const battery = run("adb", ["-s", serial, "shell", "dumpsys", "battery"]);
  const tempMatch = battery.match(/temperature:\s*(\d+)/);
  const statusMatch = battery.match(/status:\s*(\d+)/);
  const levelMatch = battery.match(/level:\s*(\d+)/);
  let thermalStatus = "unknown";
  try {
    const therm = run("adb", [
      "-s",
      serial,
      "shell",
      "dumpsys",
      "thermalservice",
    ]);
    const tm = therm.match(/Thermal Status:\s*(\d+)/);
    if (tm) {
      thermalStatus =
        ["none", "light", "moderate", "severe", "critical", "emergency", "shutdown"][
          Number(tm[1])
        ] ?? tm[1];
    }
  } catch {
    // Some Android builds restrict dumpsys thermalservice.
  }
  return {
    id: serial,
    model: prop("ro.product.model"),
    os: `Android ${prop("ro.build.version.release")} (API ${prop("ro.build.version.sdk")})`,
    abi: prop("ro.product.cpu.abi"),
    batteryTempC: tempMatch ? Number(tempMatch[1]) / 10 : null,
    batteryLevel: levelMatch ? Number(levelMatch[1]) : null,
    charging: statusMatch ? statusMatch[1] === "2" : null,
    thermal: thermalStatus,
  };
}

export async function waitAndroidCooldown(serial, maxTempC, maxWaitSec = 180) {
  if (!maxTempC) return getAndroidDeviceInfo(serial);
  const deadline = Date.now() + maxWaitSec * 1000;
  let info = getAndroidDeviceInfo(serial);
  while (
    Date.now() < deadline &&
    ((info.batteryTempC !== null && info.batteryTempC > maxTempC) ||
      (info.thermal !== "none" && info.thermal !== "unknown"))
  ) {
    process.stderr.write(
      `[cooldown] Android temp=${info.batteryTempC}°C thermal=${info.thermal} (target <=${maxTempC}°C), waiting 15s...\n`,
    );
    await new Promise((r) => setTimeout(r, 15_000));
    info = getAndroidDeviceInfo(serial);
  }
  return info;
}

export function buildAndroidApk({ rebuild = false } = {}) {
  const apkOut = join(BUILD_DIR, "android", "app-release.apk");
  if (!rebuild && existsSync(apkOut)) return apkOut;

  const androidDir = join(APP_DIR, "android");
  if (rebuild || !existsSync(androidDir)) {
    process.stderr.write("[build] running expo prebuild --platform android...\n");
    run(
      join(APP_DIR, "node_modules", ".bin", "expo"),
      ["prebuild", "--platform", "android", "--clean"],
      { cwd: APP_DIR, stdio: ["ignore", "inherit", "inherit"] },
    );
  }

  process.stderr.write("[build] running Gradle assembleRelease (arm64-v8a)...\n");
  run(
    "./gradlew",
    ["assembleRelease", "-PreactNativeArchitectures=arm64-v8a"],
    { cwd: androidDir, stdio: ["ignore", "inherit", "inherit"] },
  );

  const builtApk = join(
    androidDir,
    "app/build/outputs/apk/release/app-release.apk",
  );
  if (!existsSync(builtApk)) {
    throw new Error(`APK not found at ${builtApk}`);
  }
  mkdirSync(dirname(apkOut), { recursive: true });
  execFileSync("cp", [builtApk, apkOut]);
  return apkOut;
}

export function installAndroidApk(serial, apkPath, pkg = DEFAULT_BUNDLE_ID) {
  try {
    run("adb", ["-s", serial, "shell", "am", "force-stop", pkg]);
  } catch {
    // App may not be installed yet.
  }
  run("adb", ["-s", serial, "install", "-r", "-d", apkPath], {
    stdio: ["ignore", "inherit", "inherit"],
  });
  const want = md5File(apkPath);
  const remotePath = run("adb", ["-s", serial, "shell", "pm", "path", pkg])
    .trim()
    .split("\n")[0]
    .replace(/^package:/, "");
  const got = run("adb", ["-s", serial, "shell", "md5sum", remotePath])
    .trim()
    .split(/\s+/)[0];
  if (want !== got) {
    throw new Error(`Android APK md5 mismatch (${want} != ${got})`);
  }
  return want;
}

export function pushAndroidBundle(serial, hbcPath, pkg = DEFAULT_BUNDLE_ID) {
  const remoteDir = `/sdcard/Android/data/${pkg}/files`;
  const remoteFile = `${remoteDir}/override.hbc`;
  run("adb", ["-s", serial, "shell", "mkdir", "-p", remoteDir]);
  run("adb", ["-s", serial, "push", hbcPath, remoteFile], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  const want = md5File(hbcPath);
  const got = run("adb", ["-s", serial, "shell", "md5sum", remoteFile])
    .trim()
    .split(/\s+/)[0];
  if (want !== got) {
    throw new Error(`Android override.hbc md5 mismatch (${want} != ${got})`);
  }
  return want;
}

export function clearAndroidFallback(serial, pkg = DEFAULT_BUNDLE_ID) {
  try {
    run("adb", [
      "-s",
      serial,
      "shell",
      "rm",
      "-f",
      `/sdcard/Android/data/${pkg}/files/bench.jsonl`,
    ]);
  } catch {
    // Ignore if absent.
  }
}

export function pullAndroidFallback(serial, pkg = DEFAULT_BUNDLE_ID) {
  const tmp = mkdtempSync(join(os.tmpdir(), "rncss-bench-android-"));
  const dest = join(tmp, "bench.jsonl");
  try {
    run("adb", [
      "-s",
      serial,
      "pull",
      `/sdcard/Android/data/${pkg}/files/bench.jsonl`,
      dest,
    ]);
    return readFileSync(dest, "utf8");
  } catch {
    return null;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

export function launchAndroid(serial, query, port, pkg = DEFAULT_BUNDLE_ID) {
  run("adb", ["-s", serial, "shell", "am", "force-stop", pkg]);
  if (port) {
    run("adb", ["-s", serial, "reverse", `tcp:${port}`, `tcp:${port}`]);
  }
  const activity = run("adb", [
    "-s",
    serial,
    "shell",
    "cmd",
    "package",
    "resolve-activity",
    "--brief",
    pkg,
  ])
    .trim()
    .split("\n")
    .at(-1);
  const url = `rncssbench://run?${query}`;
  const out = run("adb", [
    "-s",
    serial,
    "shell",
    "am",
    "start",
    "-W",
    "-n",
    activity,
    "-a",
    "android.intent.action.VIEW",
    "-d",
    url,
  ]);
  const totalMatch = out.match(/TotalTime:\s*(\d+)/);
  return { amStartTotalMs: totalMatch ? Number(totalMatch[1]) : null };
}

export function readAndroidMeminfo(serial, pkg = DEFAULT_BUNDLE_ID) {
  const info = run("adb", ["-s", serial, "shell", "dumpsys", "meminfo", pkg]);
  const kb = (re) => {
    const m = info.match(re);
    return m ? Math.round((Number(m[1]) / 1024) * 100) / 100 : null;
  };
  const categories = [
    "Java Heap",
    "Native Heap",
    "Code",
    "Stack",
    "Graphics",
    "Private Other",
    "System",
  ];
  const breakdown = {};
  for (const cat of categories) {
    breakdown[cat] = kb(new RegExp(`^\\s*${cat}:\\s+(\\d+)`, "m"));
  }
  return {
    totalPssMiB: kb(/TOTAL PSS:\s+(\d+)/),
    totalRssMiB: kb(/TOTAL RSS:\s+(\d+)/),
    breakdown,
  };
}

export function dumpAndroidLogs(serial, lines = 200) {
  try {
    return run("adb", ["-s", serial, "logcat", "-d", "-t", String(lines)]);
  } catch {
    return "";
  }
}

// ============================================================================
// iOS (xcrun devicectl + xcodebuild + RN 0.88 SwiftPM)
// ============================================================================

export function listIosDevices({ allowSimulator = false } = {}) {
  const tmp = mkdtempSync(join(os.tmpdir(), "rncss-bench-ios-"));
  const jsonPath = join(tmp, "devices.json");
  try {
    run("xcrun", ["devicectl", "list", "devices", "--json-output", jsonPath]);
    const parsed = JSON.parse(readFileSync(jsonPath, "utf8"));
    const devices = [];
    for (const d of parsed.result?.devices ?? []) {
      const reality = d.hardwareProperties?.reality;
      const isPhysical = reality === "physical";
      if (!isPhysical && !allowSimulator) continue;
      const state = d.connectionProperties?.tunnelState;
      const udid = d.hardwareProperties?.udid ?? d.identifier;
      const available =
        state === "connected" ||
        state === "available" ||
        d.connectionProperties?.pairingState === "paired";
      devices.push({
        id: udid,
        devicectlId: d.identifier,
        name: d.deviceProperties?.name ?? udid,
        model: d.hardwareProperties?.marketingName ?? d.hardwareProperties?.productType ?? "iOS",
        os: `iOS ${d.deviceProperties?.osVersionNumber ?? "unknown"}`,
        physical: isPhysical,
        connected: state === "connected" || state === "available",
        state: state ?? (available ? "paired" : "unavailable"),
      });
    }
    return devices;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

export function buildIosApp({
  rebuild = false,
  teamId = process.env.BENCH_IOS_TEAM_ID,
  simulator = false,
  destinationId = null,
} = {}) {
  const sdk = simulator ? "iphonesimulator" : "iphoneos";
  const outApp = join(BUILD_DIR, "ios", sdk, "RNCssBench.app");
  if (!rebuild && existsSync(outApp)) return outApp;

  const iosDir = join(APP_DIR, "ios");
  if (rebuild || !existsSync(iosDir)) {
    process.stderr.write("[build] running expo prebuild --platform ios...\n");
    run(
      join(APP_DIR, "node_modules", ".bin", "expo"),
      ["prebuild", "--platform", "ios", "--clean", "--no-install"],
      { cwd: APP_DIR, stdio: ["ignore", "inherit", "inherit"] },
    );
    // Ensure Xcode build phases can locate the active Node binary even in non-login shells.
    writeFileSync(
      join(iosDir, ".xcode.env.local"),
      `export NODE_BINARY="${process.execPath}"\n`,
    );
    // Remove unintegrated Podfile & template CocoaPods [CP] script phases so
    // RN 0.88 SwiftPM runs cleanly without requiring CocoaPods.
    rmSync(join(iosDir, "Podfile"), { force: true });
    rmSync(join(iosDir, "Podfile.properties.json"), { force: true });
    const pbxPath = join(iosDir, "RNCssBench.xcodeproj", "project.pbxproj");
    if (existsSync(pbxPath)) {
      const pbx = readFileSync(pbxPath, "utf8")
        .replace(/^\s*[0-9A-F]{24}\s*\/\*\s*\[CP\][^*]*\*\/,\n/gm, "")
        .replace(
          /^\s*[0-9A-F]{24}\s*\/\*\s*\[CP\][^*]*\*\/\s*=\s*\{[\s\S]*?\n\t\t\};\n/gm,
          "",
        );
      writeFileSync(pbxPath, pbx);
    }
    // Nitro V1 on RN 0.88 uses SwiftPM via React Native's setup-apple-spm.js.
    process.stderr.write("[build] configuring RN 0.88 SwiftPM for Nitro V1...\n");
    run(
      process.execPath,
      [
        join(
          APP_DIR,
          "node_modules",
          "react-native",
          "scripts",
          "setup-apple-spm.js",
        ),
        "add",
        "--config-command",
        JSON.stringify([
          "npx",
          "--no-install",
          "expo-modules-autolinking",
          "react-native-config",
          "--json",
          "--platform",
          "ios",
        ]),
      ],
      { cwd: APP_DIR, stdio: ["ignore", "inherit", "inherit"] },
    );
  }

  const dd = join(BUILD_DIR, "ios", `derived-${sdk}`);
  if (rebuild) rmSync(dd, { recursive: true, force: true });

  // SwiftPM-injected projects build directly from the .xcodeproj (not CocoaPods .xcworkspace).
  const usesSpm = existsSync(join(iosDir, ".spm-injected.json"));
  const projectOrWorkspace =
    !usesSpm && existsSync(join(iosDir, "RNCssBench.xcworkspace"))
      ? ["-workspace", "RNCssBench.xcworkspace"]
      : ["-project", "RNCssBench.xcodeproj"];

  const dest = simulator
    ? destinationId
      ? `id=${destinationId}`
      : "generic/platform=iOS Simulator"
    : "generic/platform=iOS";

  const xcodeArgs = [
    ...projectOrWorkspace,
    "-scheme",
    "RNCssBench",
    "-configuration",
    "Release",
    "-destination",
    dest,
    "-derivedDataPath",
    dd,
  ];
  if (!simulator) {
    if (teamId) xcodeArgs.push(`DEVELOPMENT_TEAM=${teamId}`);
    xcodeArgs.push("-allowProvisioningUpdates");
  }
  xcodeArgs.push("build");

  process.stderr.write(`[build] running xcodebuild (${sdk}, Release)...\n`);
  run("xcodebuild", xcodeArgs, {
    cwd: iosDir,
    stdio: ["ignore", "inherit", "inherit"],
  });

  const productsDir = join(dd, `Build/Products/Release-${sdk}`);
  const builtApp = join(productsDir, "RNCssBench.app");
  if (!existsSync(builtApp)) {
    throw new Error(`Built iOS app not found at ${builtApp}`);
  }
  mkdirSync(dirname(outApp), { recursive: true });
  rmSync(outApp, { recursive: true, force: true });
  execFileSync("cp", ["-R", builtApp, outApp]);
  return outApp;
}

export function installIosApp(udid, appPath, { simulator = false } = {}) {
  if (simulator) {
    run("xcrun", ["simctl", "install", udid, appPath]);
    return;
  }
  run("xcrun", ["devicectl", "device", "install", "app", "--device", udid, appPath], {
    stdio: ["ignore", "inherit", "inherit"],
  });
}

export function pushIosBundle(
  udid,
  hbcPath,
  pkg = DEFAULT_BUNDLE_ID,
  { simulator = false } = {},
) {
  if (simulator) {
    const container = run("xcrun", [
      "simctl",
      "get_app_container",
      udid,
      pkg,
      "data",
    ]).trim();
    const docs = join(container, "Documents");
    mkdirSync(docs, { recursive: true });
    execFileSync("cp", [hbcPath, join(docs, "override.hbc")]);
    return md5File(hbcPath);
  }
  run(
    "xcrun",
    [
      "devicectl",
      "device",
      "copy",
      "to",
      "--device",
      udid,
      "--domain-type",
      "appDataContainer",
      "--domain-identifier",
      pkg,
      "--source",
      hbcPath,
      "--destination",
      "Documents/override.hbc",
    ],
    { stdio: ["ignore", "pipe", "inherit"] },
  );
  return md5File(hbcPath);
}

export function pullIosFallback(
  udid,
  pkg = DEFAULT_BUNDLE_ID,
  { simulator = false } = {},
) {
  if (simulator) {
    const container = run("xcrun", [
      "simctl",
      "get_app_container",
      udid,
      pkg,
      "data",
    ]).trim();
    const file = join(container, "Documents", "bench.jsonl");
    return existsSync(file) ? readFileSync(file, "utf8") : null;
  }
  const tmp = mkdtempSync(join(os.tmpdir(), "rncss-bench-ios-pull-"));
  const dest = join(tmp, "bench.jsonl");
  try {
    run("xcrun", [
      "devicectl",
      "device",
      "copy",
      "from",
      "--device",
      udid,
      "--domain-type",
      "appDataContainer",
      "--domain-identifier",
      pkg,
      "--source",
      "Documents/bench.jsonl",
      "--destination",
      dest,
    ]);
    return existsSync(dest) ? readFileSync(dest, "utf8") : null;
  } catch {
    return null;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

export function launchIos(
  udid,
  query,
  pkg = DEFAULT_BUNDLE_ID,
  { simulator = false } = {},
) {
  if (simulator) {
    try {
      run("xcrun", ["simctl", "terminate", udid, pkg], {
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch {
      // Not running.
    }
    run("xcrun", ["simctl", "launch", udid, pkg, "-benchmarkConfig", query]);
    return;
  }
  run(
    "xcrun",
    [
      "devicectl",
      "device",
      "process",
      "launch",
      "--device",
      udid,
      "--terminate-existing",
      pkg,
      "-benchmarkConfig",
      query,
    ],
    { stdio: ["ignore", "pipe", "inherit"] },
  );
}
