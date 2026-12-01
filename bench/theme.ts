/* eslint-disable */
/**
 * Shared pure types, theme palettes, and class-name helpers for the benchmark
 * suite. Kept free of Node-only imports (fs, inspector, postcss, etc.) so
 * bench/scenarios.tsx can be bundled directly by Metro for on-device runs.
 */
import type { ComponentType, ReactNode } from "react";

export type ThemeName = "light" | "dark";

export type StylesheetName = "plain" | "tailwind";

export interface Expected {
  padding: number;
  borderRadius: number;
}

/** A stylesheet as the libraries' build steps receive it. */
export interface StylesheetSource {
  name: StylesheetName;
  /** CSS ready to compile: hand-written, or Tailwind output. */
  css: string;
}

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

/**
 * The nth class with a rule of its own, so no two share a rule set (see the
 * "unique rule sets" scenarios).
 */
export const uniqueClass = (n: number) => `mt-[${n}px]`;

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
