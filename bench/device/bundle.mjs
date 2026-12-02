/* eslint-disable */
/**
 * Build a Hermes bytecode override bundle (`override.hbc`) for a given library
 * and git ref (or working tree) without rebuilding the native iOS/Android app.
 *
 * Compiles the stylesheets in Node using the target library/ref's own compiler
 * (so compiler changes are accurately measured and stale Metro caches can never
 * leak), writes `app/generated/stylesheets.json`, runs Expo Metro
 * (`expo export:embed --dev false --reset-cache`), and compiles to `.hbc` with
 * RN 0.88's `hermesc -O`.
 *
 * Usage:
 *   node bench/device/bundle.mjs --platform ios|android [--lib nw5|nw4]
 *                                [--ref HEAD] [--items 1000] [--runs 10]
 *                                [--warmup 3] [--out <dir>]
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import * as esbuild from "esbuild";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const benchDir = join(root, "bench");
const appDir = join(here, "app");
const require = createRequire(import.meta.url);

function md5File(filePath) {
  return createHash("md5").update(readFileSync(filePath)).digest("hex");
}

function findHermesc() {
  if (process.env.HERMESC && existsSync(process.env.HERMESC)) {
    return process.env.HERMESC;
  }
  const platDir = {
    linux: "linux64-bin",
    darwin: "osx-bin",
    win32: "win64-bin",
  }[process.platform];
  // Prefer the bench app's RN 0.88 hermes-compiler so bytecode version matches the device binary!
  const appRnDir = dirname(
    require.resolve("react-native/package.json", { paths: [appDir] }),
  );
  const compilerPkg = require.resolve("hermes-compiler/package.json", {
    paths: [appRnDir, appDir],
  });
  return join(dirname(compilerPkg), "hermesc", platDir, "hermesc");
}

/**
 * Load raw plain and/or Tailwind v4 CSS strings in Node via bench/stylesheets.ts.
 */
async function loadRawCss(uniqueClassCount, workDir, { includeTailwind = true } = {}) {
  const helperFile = join(workDir, "load-css.cjs");
  await esbuild.build({
    stdin: {
      contents: `
        import { CLASSES } from "./bench/classes";
        import { buildTailwindCss } from "./bench/tailwind";
        import { uniqueClass } from "./bench/theme";

        const TAILWIND_THEME = \`
@theme {
  --color-primary: #00a8ff;
  --color-gray: #f0f0f0;
  --color-typography: #000000;
  --color-primary-light: #00a8ff;
  --color-primary-dark: #273c75;
  --color-gray-light: #f0f0f0;
  --color-gray-dark: #353b48;
  --color-typography-light: #000000;
  --color-typography-dark: #ffffff;
}
@media (prefers-color-scheme: dark) {
  :root {
    --color-primary: #273c75;
    --color-gray: #353b48;
    --color-typography: #ffffff;
  }
}
\`;

        export async function loadCss(count, wantTailwind) {
          process.env.BENCH_CSS = "plain";
          const { loadStylesheet } = await import("./bench/stylesheets");
          const plainSheet = await loadStylesheet(Object.values(CLASSES), count);

          let twCss = null;
          if (wantTailwind) {
            const classes = new Set(
              Object.values(CLASSES)
                .flatMap((c) => c.split(/\\s+/))
                .filter(Boolean),
            );
            for (let n = 0; n < count; n++) classes.add(uniqueClass(n));
            twCss = await buildTailwindCss([...classes], TAILWIND_THEME);
          }

          return { plainCss: plainSheet.css, twCss };
        }
      `,
      resolveDir: root,
      loader: "ts",
    },
    bundle: true,
    platform: "node",
    format: "cjs",
    packages: "external",
    outfile: helperFile,
    define: { __dirname: JSON.stringify(benchDir) },
    logLevel: "warning",
    logOverride: { "package.json": "silent" },
  });
  delete require.cache[require.resolve(helperFile)];
  const { loadCss } = require(helperFile);
  return loadCss(uniqueClassCount, includeTailwind);
}

/**
 * Compile both `plain` and `tailwind` stylesheets in Node using `srcDir/compiler`.
 */
async function compileNw5Stylesheets(srcDir, uniqueClassCount, workDir) {
  const { plainCss, twCss } = await loadRawCss(uniqueClassCount, workDir, {
    includeTailwind: true,
  });
  const selfAlias = {
    name: "self-alias",
    setup(build) {
      build.onResolve({ filter: /^react-native-css(\/.*)?$/ }, (a) => {
        const [, sub = ""] = a.path.match(/^react-native-css(\/.*)?$/);
        return build.resolve(`./${sub ? sub.slice(1) : "index"}`, {
          resolveDir: srcDir,
          kind: a.kind,
        });
      });
    },
  };
  const compilerFile = join(workDir, "compile-nw5.cjs");
  await esbuild.build({
    stdin: {
      contents: `
        import { compile } from "react-native-css/compiler";
        export function compileSheet(css) {
          return compile(css, {}).stylesheet();
        }
      `,
      resolveDir: root,
      loader: "ts",
    },
    bundle: true,
    platform: "node",
    format: "cjs",
    packages: "external",
    plugins: [selfAlias],
    outfile: compilerFile,
    logLevel: "warning",
    logOverride: { "package.json": "silent" },
  });
  delete require.cache[require.resolve(compilerFile)];
  const { compileSheet } = require(compilerFile);
  return {
    plain: compileSheet(plainCss),
    tailwind: compileSheet(twCss),
  };
}

/**
 * Compile `plain` CSS with NativeWind v4's `react-native-css-interop` compiler.
 * (NW4 targets Tailwind CSS v3, so Tailwind v4 output is left null.)
 */
async function compileNw4Stylesheets(nw4Dir, uniqueClassCount, workDir) {
  const { plainCss } = await loadRawCss(uniqueClassCount, workDir, {
    includeTailwind: false,
  });
  const cssToRnPath = join(nw4Dir, "dist", "css-to-rn");
  const { cssToReactNativeRuntime } = require(cssToRnPath);
  return {
    plain: cssToReactNativeRuntime(plainCss),
    tailwind: null,
  };
}

/**
 * Registry of supported device benchmark libraries. Each entry prepares any
 * target checkout/path, compiles stylesheets, and returns extra Metro env vars.
 */
export const LIB_COMPILERS = {
  nw5: {
    supportsTailwind: true,
    async prepare({ ref, uniqueClassCount, targetDir }) {
      const sha =
        ref === "WORKTREE"
          ? "worktree"
          : execFileSync("git", ["rev-parse", "--short", ref], {
              cwd: root,
              encoding: "utf8",
            }).trim();

      let srcDir;
      if (ref === "WORKTREE") {
        srcDir = join(root, "src");
      } else {
        const archiveDir = join(targetDir, "archive");
        mkdirSync(archiveDir, { recursive: true });
        execFileSync(
          "sh",
          ["-c", `git archive ${sha} src | tar -x -C "${archiveDir}"`],
          { cwd: root },
        );
        srcDir = join(archiveDir, "src");
      }

      process.stderr.write(
        `[bundle] compiling nw5 plain + tailwind CSS with ${ref} (${sha}) compiler...\n`,
      );
      const sheets = await compileNw5Stylesheets(
        srcDir,
        uniqueClassCount,
        targetDir,
      );
      return {
        sha,
        sheets,
        metroEnv: { BENCH_SRC_DIR: srcDir },
      };
    },
  },

  nw4: {
    supportsTailwind: false,
    async prepare({ uniqueClassCount, targetDir }) {
      const rawDir = process.env.BENCH_NW4_INTEROP;
      if (!rawDir) {
        throw new Error(
          'BENCH_NW4_INTEROP must be set to an installed copy of react-native-css-interop to bundle --lib nw4',
        );
      }
      const nw4Dir = resolve(rawDir);
      if (!existsSync(join(nw4Dir, "dist", "css-to-rn", "index.js"))) {
        throw new Error(
          `BENCH_NW4_INTEROP="${nw4Dir}" is missing dist/css-to-rn/index.js (build react-native-css-interop first)`,
        );
      }
      let version = "nw4";
      try {
        const pkg = JSON.parse(
          readFileSync(join(nw4Dir, "package.json"), "utf8"),
        );
        if (pkg.version) version = `nw4-${pkg.version}`;
      } catch {
        // Fallback to "nw4".
      }

      process.stderr.write(
        `[bundle] compiling nw4 plain CSS with react-native-css-interop (${nw4Dir})...\n`,
      );
      const sheets = await compileNw4Stylesheets(
        nw4Dir,
        uniqueClassCount,
        targetDir,
      );
      return {
        sha: version,
        sheets,
        metroEnv: { BENCH_NW4_INTEROP: nw4Dir },
      };
    },
  },
};

export const AVAILABLE_LIBS = Object.keys(LIB_COMPILERS);

/**
 * Build `override.hbc` for `platform`, `lib`, and `ref` ("WORKTREE" uses local `src/`).
 */
export async function buildDeviceBundle({
  platform,
  lib = "nw5",
  ref = "WORKTREE",
  items = 1000,
  runs = 10,
  warmup = 3,
  outDir,
}) {
  if (platform !== "ios" && platform !== "android") {
    throw new Error(`--platform must be "ios" or "android", got "${platform}"`);
  }
  const compiler = LIB_COMPILERS[lib];
  if (!compiler) {
    throw new Error(
      `Unsupported --lib "${lib}" (available: ${AVAILABLE_LIBS.join(", ")})`,
    );
  }

  const refSlug =
    lib === "nw5"
      ? ref === "WORKTREE"
        ? "worktree"
        : execFileSync("git", ["rev-parse", "--short", ref], {
            cwd: root,
            encoding: "utf8",
          }).trim()
      : ref.replace(/[^a-zA-Z0-9._-]/g, "_");

  const targetDir =
    outDir ?? join(here, ".build", "bundles", `${platform}-${lib}-${refSlug}`);
  rmSync(targetDir, { recursive: true, force: true });
  mkdirSync(targetDir, { recursive: true });

  const renders = 1 + warmup + runs;
  const uniqueClassCount = items * renders;

  const { sha, sheets, metroEnv } = await compiler.prepare({
    platform,
    ref,
    items,
    runs,
    warmup,
    uniqueClassCount,
    targetDir,
  });

  const bundleId = `${lib}-${sha}-${Date.now().toString(36)}`;
  const generatedDir = join(appDir, "generated");
  mkdirSync(generatedDir, { recursive: true });
  writeFileSync(
    join(generatedDir, "stylesheets.json"),
    JSON.stringify({
      lib,
      ref,
      sha,
      bundleId,
      itemsCount: items,
      renders,
      plain: sheets.plain,
      tailwind: sheets.tailwind,
    }),
  );

  const jsBundlePath = join(targetDir, "override.jsbundle");
  const hbcPath = join(targetDir, "override.hbc");
  const expoBin = join(appDir, "node_modules", ".bin", "expo");
  if (!existsSync(expoBin)) {
    throw new Error(
      `bench/device/app dependencies not installed (${expoBin} missing). Run \`bun install\` or \`npm install\` in bench/device/app.`,
    );
  }

  process.stderr.write(
    `[bundle] running Metro export:embed (${platform}, lib=${lib}, release, reset-cache)...\n`,
  );
  execFileSync(
    expoBin,
    [
      "export:embed",
      "--platform",
      platform,
      "--dev",
      "false",
      "--reset-cache",
      "--entry-file",
      join(appDir, "index.js"),
      "--bundle-output",
      jsBundlePath,
    ],
    {
      cwd: appDir,
      env: {
        ...process.env,
        NODE_ENV: "production",
        BENCH_LIB: lib,
        ...metroEnv,
      },
      stdio: ["ignore", "pipe", "inherit"],
    },
  );

  const hermesc = findHermesc();
  process.stderr.write(`[bundle] compiling Hermes bytecode (${hermesc})...\n`);
  execFileSync(hermesc, [
    "-w",
    "-O",
    "-emit-binary",
    "-out",
    hbcPath,
    jsBundlePath,
  ]);

  const md5 = md5File(hbcPath);
  const meta = {
    platform,
    lib,
    ref,
    sha,
    bundleId,
    items,
    runs,
    warmup,
    md5,
    hbcPath,
    jsBundlePath,
    builtAt: new Date().toISOString(),
  };
  writeFileSync(join(targetDir, "meta.json"), JSON.stringify(meta, null, 2));
  process.stderr.write(
    `[bundle] ready: ${hbcPath} (lib=${lib}, md5=${md5.slice(0, 12)})\n`,
  );
  return meta;
}

// CLI entrypoint
if (
  resolve(process.argv[1] ?? "") === resolve(fileURLToPath(import.meta.url))
) {
  const { values } = parseArgs({
    options: {
      platform: { type: "string" },
      lib: { type: "string", default: "nw5" },
      ref: { type: "string", default: "WORKTREE" },
      items: { type: "string", default: "1000" },
      runs: { type: "string", default: "10" },
      warmup: { type: "string", default: "3" },
      out: { type: "string" },
    },
  });
  if (!values.platform) {
    console.error(
      `usage: bundle.mjs --platform ios|android [--lib ${AVAILABLE_LIBS.join("|")}] [--ref <ref>]`,
    );
    process.exit(2);
  }
  const meta = await buildDeviceBundle({
    platform: values.platform,
    lib: values.lib,
    ref: values.ref,
    items: Number(values.items),
    runs: Number(values.runs),
    warmup: Number(values.warmup),
    outDir: values.out ? resolve(values.out) : undefined,
  });
  console.log(JSON.stringify(meta));
}
