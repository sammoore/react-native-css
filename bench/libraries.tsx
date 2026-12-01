/* eslint-disable */
/**
 * Adapters for the libraries under test. Each one splits its work the way an
 * app does:
 *
 * - build(stylesheet): what the bundler does at build time, compiling CSS into
 *   the artifact the app ships. Never timed.
 * - instantiate(artifact): prepares the shipped artifact (e.g. parsing it, as
 *   the JS engine would when loading the bundle) and returns load(), which
 *   performs what the app does when that module runs at startup: handing the
 *   stylesheet to the runtime. load() is what the startup benchmark times.
 * - reset(): clears the runtime's styles, as before the app launches.
 *
 * Optional libraries are only required when enabled, so their packages don't
 * need to be installed otherwise.
 */
import type { ComponentType, ReactNode } from "react";
import {
  Appearance,
  Pressable as RNPressable,
  Text as RNText,
  View as RNView,
} from "react-native";

import { reportSkipped } from "./harness";
import { STYLESHEET, type StylesheetSource } from "./stylesheets";

export type ThemeName = "light" | "dark";

/** Light and dark theme palettes for the suite. */
export const THEMES: Record<ThemeName, Record<`--${string}`, string>> = {
  light: {
    "--color-primary": "#00a8ff",
    "--color-gray": "#f0f0f0",
    "--color-typography": "#000000",
  },
  dark: {
    "--color-primary": "#273c75",
    "--color-gray": "#353b48",
    "--color-typography": "#ffffff",
  },
};

/** Default CSS variables the suite provides on its root. */
export const THEME = THEMES.light;

export interface BenchLibrary {
  name: string;
  View: ComponentType<any>;
  Text: ComponentType<any>;
  Pressable: ComponentType<any>;
  /**
   * Optional probed host components used only on item-0 during on-device runs
   * so style assertions can inspect the resolved native style without
   * react-test-renderer or overhead on items 1..N.
   */
  ProbeView?: ComponentType<any>;
  ProbePressable?: ComponentType<any>;
  /**
   * The suite's root View, providing THEMES[theme]'s variables via the
   * library's vars() mechanism. Defaults to "light".
   */
  ThemedView: ComponentType<{
    className?: string;
    theme?: ThemeName;
    children?: ReactNode;
  }>;
  /**
   * Optional: NW5's `<VariableContextProvider />` (the non-deprecated
   * replacement for `vars()`).
   */
  VariableProvider?: ComponentType<{
    className?: string;
    theme: ThemeName;
    children?: ReactNode;
  }>;
  /**
   * Optional: NW4's `useColorScheme()` + `vars()` ThemeProvider pattern,
   * driven by `setRootTheme()`.
   */
  ColorSchemeThemeProvider?: ComponentType<{
    className?: string;
    children?: ReactNode;
  }>;
  /**
   * Switch the library's global theme / color scheme:
   * - nw5: Appearance.setColorScheme(theme)
   * - nw4: colorScheme.set(theme)
   */
  setRootTheme?: (theme: ThemeName) => void;
  /** Pixels per rem in this library's Tailwind output. */
  rem: number;
  build(stylesheet: StylesheetSource): Promise<string>;
  instantiate(artifact: string): () => void;
  reset(): void;
  /** Optional cumulative call counters, reported per timed run. */
  counters?: () => Record<string, number>;
}

/** A library, or the reason it is skipped. */
export type LibraryResult = BenchLibrary | { name: string; skip: string };

export function nw5(): LibraryResult {
  // Resets runtime state (styles, dimensions, color scheme) before each test.
  require("react-native-css/jest");
  const { compile } = require("react-native-css/compiler");
  const {
    StyleCollection,
    VariableContextProvider,
  } = require("react-native-css/native-internal");
  const { Pressable } = require("react-native-css/components/Pressable");
  const { Text } = require("react-native-css/components/Text");
  const { View } = require("react-native-css/components/View");
  const { vars } = require("react-native-css/runtime");

  /**
   * Count calculateProps calls. Babel's CommonJS output calls cross-module
   * imports through the exporting module's object, so replacing the export
   * intercepts calls from styles/index.ts. (This does not work for calls made
   * inside the same module, which is why only calculateProps is counted.)
   */
  const calculatePropsModule = require("../src/native/styles/calculate-props");
  let calculatePropsCalls = 0;
  const originalCalculateProps = calculatePropsModule.calculateProps;
  calculatePropsModule.calculateProps = (...args: unknown[]) => {
    calculatePropsCalls++;
    return originalCalculateProps(...args);
  };

  const themeVars: Record<ThemeName, unknown> = {
    light: vars(THEMES.light),
    dark: vars(THEMES.dark),
  };

  return {
    name: "nw5",
    View,
    Text,
    Pressable,
    ThemedView: ({ theme = "light", ...props }) => (
      <View {...props} style={themeVars[theme]} />
    ),
    VariableProvider: VariableContextProvider
      ? ({ theme, children, ...props }) => (
          <VariableContextProvider value={THEMES[theme]}>
            <View {...props}>{children}</View>
          </VariableContextProvider>
        )
      : undefined,
    // NW5 recommends React Native's Appearance API rather than useColorScheme.
    setRootTheme: (theme) => Appearance.setColorScheme(theme),
    rem: 14,
    // Metro runs compile() and ships StyleCollection.inject(<JSON>).
    build: async ({ css }) => JSON.stringify(compile(css, {}).stylesheet()),
    instantiate: (artifact) => {
      const data = JSON.parse(artifact);
      return () => StyleCollection.inject(data);
    },
    reset: () => {
      StyleCollection.styles.clear();
      StyleCollection.keyframes.clear();
    },
    counters: () => ({ calculateProps: calculatePropsCalls }),
  };
}

/**
 * NativeWind v4's runtime (react-native-css-interop). Not a dependency of this
 * package: set BENCH_NW4_INTEROP to an installed copy to enable it.
 *
 * Uses cssInterop()-wrapped components directly. That is the code path v4's
 * JSX runtime swap selects, without needing its babel transform.
 */
export function nw4(): LibraryResult {
  if (STYLESHEET === "tailwind") {
    return {
      name: "nw4",
      skip: "NativeWind v4 uses Tailwind CSS v3, so BENCH_CSS=tailwind excludes it",
    };
  }
  if (!process.env.BENCH_NW4_INTEROP) {
    return { name: "nw4", skip: "set BENCH_NW4_INTEROP to enable" };
  }

  const interop = require("react-native-css-interop");
  const {
    cssToReactNativeRuntime,
  } = require("react-native-css-interop/dist/css-to-rn");
  const {
    injectData,
    resetData,
  } = require("react-native-css-interop/dist/runtime/native/styles");

  const View = interop.cssInterop(RNView, { className: "style" });
  const themeVars: Record<ThemeName, unknown> = {
    light: interop.vars(THEMES.light),
    dark: interop.vars(THEMES.dark),
  };

  function NW4ThemeProvider({
    children,
    ...props
  }: {
    className?: string;
    children?: ReactNode;
  }) {
    const { colorScheme } = interop.useColorScheme();
    const scheme: ThemeName = colorScheme === "dark" ? "dark" : "light";
    return (
      <View {...props} style={themeVars[scheme]}>
        {children}
      </View>
    );
  }

  return {
    name: "nw4",
    View,
    Text: interop.cssInterop(RNText, { className: "style" }),
    Pressable: interop.cssInterop(RNPressable, { className: "style" }),
    ThemedView: ({ theme = "light", ...props }) => (
      <View {...props} style={themeVars[theme]} />
    ),
    ColorSchemeThemeProvider: interop.useColorScheme
      ? NW4ThemeProvider
      : undefined,
    setRootTheme: interop.colorScheme?.set
      ? (theme) => interop.colorScheme.set(theme)
      : undefined,
    rem: 14,
    // v4's Metro transformer ships injectData(<JSON>).
    build: async ({ css }) => JSON.stringify(cssToReactNativeRuntime(css)),
    instantiate: (artifact) => {
      const data = JSON.parse(artifact);
      return () => injectData(data);
    },
    reset: resetData,
  };
}

/** Define a test file's tests for a library, or a skipped placeholder. */
export function withLibrary(
  result: LibraryResult,
  define: (lib: BenchLibrary) => void,
) {
  if ("skip" in result) {
    reportSkipped(result.name, result.skip);
    test.skip(`${result.name} (${result.skip})`, () => {});
  } else {
    define(result);
  }
}
