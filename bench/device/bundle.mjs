/* eslint-disable */
/**
 * Build a Hermes bytecode override bundle (`override.hbc`) for a given git ref
 * (or working tree) without rebuilding the native iOS/Android app.
 *
 * Compiles BOTH `plain` and `tailwind` stylesheets in Node using the target
 * ref's OWN `src/compiler/` (so compiler PRs are always accurately measured
 * and stale Metro caches can never leak), writes `app/generated/stylesheets.json`,
 * runs Expo Metro (`expo export:embed --dev false --reset-cache`) pointing
 * `react-native-css` at the target ref's `src/`, and compiles to `.hbc` with
 * RN 0.88's `hermesc -O`.
 *
 * Usage:
 *   node bench/device/bundle.mjs --platform ios|android [--ref HEAD] [--items 1000]
 *                                [--runs 10] [--warmup 3] [--out <dir>]
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
 * Compile both `plain` and `tailwind` stylesheets in Node using `srcDir/compiler`.
 */
async function compileStylesheets(srcDir, uniqueClassCount, workDir) {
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
  const prebuildFile = join(workDir, "prebuild-sheets.cjs");
  await esbuild.build({
    stdin: {
      contents: `
        import { CLASSES } from "./bench/classes";
        import { buildTailwindCss } from "./bench/tailwind";
        import { compile } from "react-native-css/compiler";
        import { uniqueClass } from "./bench/stylesheets";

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

        export async function buildBoth(count) {
          process.env.BENCH_CSS = "plain";
          const { loadStylesheet } = await import("./bench/stylesheets");
          const plainSheet = await loadStylesheet(Object.values(CLASSES), count);
          const plain = compile(plainSheet.css, {}).stylesheet();

          const classes = new Set(
            Object.values(CLASSES)
              .flatMap((c) => c.split(/\\s+/))
              .filter(Boolean),
          );
          for (let n = 0; n < count; n++) classes.add(uniqueClass(n));
          const twCss = await buildTailwindCss([...classes], TAILWIND_THEME);
          const tailwind = compile(twCss, {}).stylesheet();

          return { plain, tailwind };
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
    outfile: prebuildFile,
    define: { __dirname: JSON.stringify(benchDir) },
    logLevel: "warning",
    logOverride: { "package.json": "silent" },
  });

  // Clear Node require cache if re-running inside the same process.
  delete require.cache[require.resolve(prebuildFile)];
  const { buildBoth } = require(prebuildFile);
  return buildBoth(uniqueClassCount);
}

/**
 * Build `override.hbc` for `platform` and `ref` ("WORKTREE" uses local `src/`).
 */
export async function buildDeviceBundle({
  platform,
  ref = "WORKTREE",
  items = 1000,
  runs = 10,
  warmup = 3,
  outDir,
}) {
  if (platform !== "ios" && platform !== "android") {
    throw new Error(`--platform must be "ios" or "android", got "${platform}"`);
  }

  const sha =
    ref === "WORKTREE"
      ? "worktree"
      : execFileSync("git", ["rev-parse", "--short", ref], {
          cwd: root,
          encoding: "utf8",
        }).trim();

  const targetDir =
    outDir ?? join(here, ".build", "bundles", `${platform}-${sha}`);
  rmSync(targetDir, { recursive: true, force: true });
  mkdirSync(targetDir, { recursive: true });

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

  const renders = 1 + warmup + runs;
  const uniqueClassCount = items * renders;

  process.stderr.write(
    `[bundle] compiling plain + tailwind CSS with ${ref} (${sha}) compiler...\n`,
  );
  const { plain, tailwind } = await compileStylesheets(
    srcDir,
    uniqueClassCount,
    targetDir,
  );

  const bundleId = `${sha}-${Date.now().toString(36)}`;
  const generatedDir = join(appDir, "generated");
  mkdirSync(generatedDir, { recursive: true });
  writeFileSync(
    join(generatedDir, "stylesheets.json"),
    JSON.stringify({
      ref,
      sha,
      bundleId,
      itemsCount: items,
      renders,
      plain,
      tailwind,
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
    `[bundle] running Metro export:embed (${platform}, release, reset-cache)...\n`,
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
        BENCH_SRC_DIR: srcDir,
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
    `[bundle] ready: ${hbcPath} (md5=${md5.slice(0, 12)})\n`,
  );
  return meta;
}

// CLI entrypoint
if (resolve(process.argv[1] ?? "") === resolve(fileURLToPath(import.meta.url))) {
  const { values } = parseArgs({
    options: {
      platform: { type: "string" },
      ref: { type: "string", default: "WORKTREE" },
      items: { type: "string", default: "1000" },
      runs: { type: "string", default: "10" },
      warmup: { type: "string", default: "3" },
      out: { type: "string" },
    },
  });
  if (!values.platform) {
    console.error("usage: bundle.mjs --platform ios|android [--ref <ref>]");
    process.exit(2);
  }
  const meta = await buildDeviceBundle({
    platform: values.platform,
    ref: values.ref,
    items: Number(values.items),
    runs: Number(values.runs),
    warmup: Number(values.warmup),
    outDir: values.out ? resolve(values.out) : undefined,
  });
  console.log(JSON.stringify(meta));
}
