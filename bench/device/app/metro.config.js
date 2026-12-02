const fs = require("fs");
const path = require("path");
const { getDefaultConfig } = require("expo/metro-config");

const appDir = __dirname;
const repoRoot = path.resolve(appDir, "../../..");
const benchDir = path.join(repoRoot, "bench");
const nitroBenchDir = path.resolve(appDir, "../nitro-bench");
const srcDir = process.env.BENCH_SRC_DIR
  ? path.resolve(process.env.BENCH_SRC_DIR)
  : path.join(repoRoot, "src");
const benchLib = process.env.BENCH_LIB || "nw5";
const nw4InteropDir = process.env.BENCH_NW4_INTEROP
  ? path.resolve(process.env.BENCH_NW4_INTEROP)
  : null;

const config = getDefaultConfig(appDir);

config.watchFolders = Array.from(
  new Set([
    ...(config.watchFolders ?? []),
    benchDir,
    nitroBenchDir,
    srcDir,
    ...(nw4InteropDir ? [nw4InteropDir] : []),
  ]),
);

config.resolver.nodeModulesPaths = [path.join(appDir, "node_modules")];
config.resolver.disableHierarchicalLookup = true;

// Ensure generated/stylesheets.json exists even on a fresh checkout before
// bundle.mjs runs.
const generatedSheetPath = path.join(appDir, "generated", "stylesheets.json");
const placeholderSheetPath = path.join(
  appDir,
  "src",
  "stylesheets-placeholder.json",
);

const stubReanimatedPath = path.join(appDir, "src", "stub-empty.js");
const libAdapterPath = path.join(appDir, "src", "libs", `${benchLib}.tsx`);

const originalResolveRequest = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (moduleName === "virtual:bench-library") {
    if (!fs.existsSync(libAdapterPath)) {
      throw new Error(
        `Unknown BENCH_LIB="${benchLib}" (expected ${libAdapterPath})`,
      );
    }
    return {
      filePath: libAdapterPath,
      type: "sourceFile",
    };
  }

  if (moduleName === "virtual:bench-stylesheets") {
    return {
      filePath: fs.existsSync(generatedSheetPath)
        ? generatedSheetPath
        : placeholderSheetPath,
      type: "sourceFile",
    };
  }

  // Pin react, react-native and react/jsx-* to the bench app's RN 0.88 copy so
  // archived src/ or shared bench/ files never pick up the repo root's RN 0.86.
  if (
    moduleName === "react" ||
    moduleName.startsWith("react/") ||
    moduleName === "react-native" ||
    moduleName.startsWith("react-native/")
  ) {
    return context.resolveRequest(
      { ...context, originModulePath: path.join(appDir, "index.js") },
      moduleName,
      platform,
    );
  }

  // Redirect react-native-css[/sub] to the src/ directory under test.
  if (moduleName === "react-native-css") {
    return context.resolveRequest(
      { ...context, originModulePath: path.join(srcDir, "index.ts") },
      "./index",
      platform,
    );
  }
  if (moduleName.startsWith("react-native-css/")) {
    const sub = moduleName.slice("react-native-css/".length);
    return context.resolveRequest(
      { ...context, originModulePath: path.join(srcDir, "index.ts") },
      `./${sub}`,
      platform,
    );
  }

  // Redirect react-native-css-interop[/sub] when benchmarking NW4.
  if (
    nw4InteropDir &&
    (moduleName === "react-native-css-interop" ||
      moduleName.startsWith("react-native-css-interop/"))
  ) {
    const sub =
      moduleName === "react-native-css-interop"
        ? "./dist/index"
        : `./${moduleName.slice("react-native-css-interop/".length)}`;
    return context.resolveRequest(
      {
        ...context,
        originModulePath: path.join(nw4InteropDir, "package.json"),
      },
      sub,
      platform,
    );
  }

  // Metro override guard (empty module in bundled apps).
  if (moduleName.endsWith("react-native-css-metro-override")) {
    return {
      filePath: path.join(srcDir, "metro", "override.ts"),
      type: "sourceFile",
    };
  }

  // Animated / safe-area styles aren't exercised by the suite; stub optional peer deps.
  if (
    moduleName === "react-native-reanimated" ||
    moduleName === "react-native-worklets" ||
    moduleName === "react-native-safe-area-context"
  ) {
    return { filePath: stubReanimatedPath, type: "sourceFile" };
  }

  if (originalResolveRequest) {
    return originalResolveRequest(context, moduleName, platform);
  }
  return context.resolveRequest(context, moduleName, platform);
};

module.exports = config;
