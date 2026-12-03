/**
 * react-native-css for NitroUI: a NitroUI bundler plugin, which does what `withReactNativeCSS` and
 * Metro do for react-native-css on React Native.
 *
 * List it in the app's app.json:
 *
 *   "bundler": { "plugins": [["react-native-css/nitro-ui", { "inlineRem": 16 }]] }
 *
 * - `.css` imports compile at bundle time: Tailwind 4 when `@tailwindcss/node` resolves from the
 *   app (scanning the CSS file's sources), nesting lowered by lightningcss as Expo's CSS pipeline
 *   does, then react-native-css's compiler. The module injects the result, which is what the Metro
 *   transformer emits. Files Tailwind scanned are watched, so new classes reach the app on save.
 * - The Metro guard module (`react-native-css-metro-override`) becomes an empty module, as the
 *   Metro resolver makes it. Otherwise it throws a setup error.
 * - react-native-css's own extensionless imports pick `.native` files (`./runtime` is
 *   `runtime.native.js`), as Metro does by file extension.
 * - react-native-css's imports of itself by name (`react-native-css/native-internal`) resolve from
 *   the app.
 *
 * Unlike `withReactNativeCSS`, it doesn't swap `react-native` imports for react-native-css's
 * className-aware components. On NitroUI, `react-native` is whatever the app provides, so the app
 * decides which components take className.
 *
 * Options: react-native-css's compiler options, and `warnings` ("none" | "summary" | "verbose").
 */
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, sep } from "node:path";

import { compile, type CompilerOptions } from "../compiler";
import { getNativeInjectionCode } from "../metro/injection-code";
import { reportCompilerWarnings, type WarningLevel } from "../metro/warnings";

export interface WithNitroUICSSOptions extends CompilerOptions {
  warnings?: WarningLevel | undefined;
}

/** What NitroUI passes a bundler plugin's factory. */
export interface NitroUIBundlerContext {
  root: string;
  platform: "ios" | "android" | undefined;
  mode: string;
}

interface ResolvedId {
  id: string;
}

interface PluginContext {
  resolve(
    source: string,
    importer: string | undefined,
    options?: { skipSelf?: boolean },
  ): Promise<ResolvedId | null>;
  addWatchFile(id: string): void;
}

/** The part of a Rolldown plugin this uses, so the package needn't depend on Rolldown. */
export interface NitroUIBundlerPlugin {
  name: string;
  resolveId(
    this: PluginContext,
    source: string,
    importer: string | undefined,
  ): Promise<string | ResolvedId | null>;
  load(
    this: PluginContext,
    id: string,
  ): Promise<{ code: string; moduleType: "js" } | null>;
}

const OVERRIDE = "\0react-native-css-metro-override";
const EXTENSIONS = [".tsx", ".ts", ".jsx", ".js", ".mjs", ".cjs"];
const thisPackage = `${sep}react-native-css${sep}`;

function nativeFile(base: string, platform: string | undefined) {
  for (const suffix of platform ? [platform, "native"] : ["native"]) {
    for (const extension of EXTENSIONS) {
      const file = `${base}.${suffix}${extension}`;
      if (existsSync(file)) return file;
    }
  }
  return undefined;
}

export function withNitroUICSS(
  context: NitroUIBundlerContext,
  options?: WithNitroUICSSOptions,
): NitroUIBundlerPlugin {
  const { warnings, ...compilerOptions } = options ?? {};
  // The app's dependencies (Tailwind, lightningcss) resolve from its package.json
  const fromRoot = join(context.root, "package.json");
  const require = createRequire(fromRoot);

  function tailwindNode() {
    try {
      return require("@tailwindcss/node") as typeof import("@tailwindcss/node");
    } catch {
      return undefined;
    }
  }

  return {
    name: "react-native-css/nitro-ui",

    async resolveId(source, importer) {
      if (source.includes("react-native-css-metro-override")) return OVERRIDE;
      if (!importer?.includes(thisPackage)) {
        return null;
      }
      if (
        source === "react-native-css" ||
        source.startsWith("react-native-css/")
      ) {
        return this.resolve(source, fromRoot, { skipSelf: true });
      }
      if (
        source.startsWith(".") &&
        !EXTENSIONS.some((e) => source.endsWith(e))
      ) {
        const found = nativeFile(
          join(dirname(importer), source),
          context.platform,
        );
        if (found) return found;
      }
      return null;
    },

    async load(id) {
      if (id === OVERRIDE) return { code: "export {};", moduleType: "js" };
      if (!id.endsWith(".css")) return null;

      let css = readFileSync(id, "utf8");
      const base = dirname(id);

      const tailwind = tailwindNode();
      if (tailwind) {
        const { Scanner } =
          require("@tailwindcss/oxide") as typeof import("@tailwindcss/oxide");
        const compiler = await tailwind.compile(css, {
          base,
          onDependency: (path: string) => {
            this.addWatchFile(path);
          },
        });
        const root = compiler.root;
        const sources = [
          ...(root === "none"
            ? []
            : root === null
              ? [{ base, pattern: "**/*", negated: false }]
              : [{ ...root, negated: false }]),
          ...compiler.sources,
        ];
        const scanner = new Scanner({ sources });
        const candidates = scanner.scan();
        for (const file of scanner.files) this.addWatchFile(file);
        css = compiler.build(candidates);
      }

      // Nesting lowered as Expo's CSS pipeline does (lightningcss Features.Nesting)
      const { transform } =
        require("lightningcss") as typeof import("lightningcss");
      css = transform({
        filename: id,
        code: Buffer.from(css),
        include: 1,
      }).code.toString();

      const compiled = compile(css, {
        ...compilerOptions,
        filename: id,
        projectRoot: context.root,
      });
      reportCompilerWarnings(compiled.warnings(), {
        filename: id,
        projectRoot: context.root,
        level: warnings,
        option: `the "warnings" option of react-native-css/nitro-ui (app.json)`,
      });
      const code = getNativeInjectionCode(
        [],
        [compiled.stylesheet()],
      ).toString();
      return { code, moduleType: "js" };
    },
  };
}

export default withNitroUICSS;
