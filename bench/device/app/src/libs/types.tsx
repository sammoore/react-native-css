/* eslint-disable */
import {
  Appearance,
  Pressable as RNPressable,
  StyleSheet,
  View as RNView,
} from "react-native";

import type { BenchLibrary, ThemeName } from "../../../../theme";

export interface StyleProbeRef {
  current: Record<string, any> | undefined;
}

export interface DeviceBenchLibrary extends BenchLibrary {
  /** Inject precompiled stylesheet data (from virtual:bench-stylesheets). */
  injectStylesheet: (data: any) => void;
  /**
   * Async root theme switch (defaults to RN Appearance change listener wait).
   * Libraries whose theme changes synchronously can override this.
   */
  applyRootTheme?: (theme: ThemeName) => Promise<void>;
}

/**
 * Switch RN Appearance color scheme (or invoke a custom trigger that drives
 * Appearance) and await the OS change event.
 */
export function applyAppearanceColorScheme(
  theme: ThemeName,
  trigger: (t: ThemeName) => void = (t) => Appearance.setColorScheme(t),
): Promise<void> {
  return new Promise((resolve) => {
    if (Appearance.getColorScheme() === theme) {
      trigger(theme);
      resolve();
      return;
    }
    let settled = false;
    let timer: ReturnType<typeof setTimeout>;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      sub.remove();
      resolve();
    };
    const sub = Appearance.addChangeListener(({ colorScheme }) => {
      if (colorScheme === theme) finish();
    });
    // Safety fallback if the OS already matched or suppressed the callback.
    timer = setTimeout(finish, 1000);
    trigger(theme);
  });
}

/**
 * Host View / Pressable wrappers used ONLY on item-0 to record the resolved
 * style passed to Fabric with zero overhead on items 1..N.
 */
export function createProbeComponents(item0StyleRef: StyleProbeRef) {
  const CaptureView = ({ style, ...rest }: any) => {
    item0StyleRef.current = StyleSheet.flatten(style) as
      | Record<string, any>
      | undefined;
    return <RNView {...rest} style={style} />;
  };
  const CapturePressable = ({ style, ...rest }: any) => {
    const resolved =
      typeof style === "function" ? style({ pressed: false }) : style;
    item0StyleRef.current = StyleSheet.flatten(resolved) as
      | Record<string, any>
      | undefined;
    return <RNPressable {...rest} style={style} />;
  };
  return { CaptureView, CapturePressable };
}
