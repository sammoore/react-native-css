/* eslint-disable */
import type { ReactNode } from "react";
import {
  Pressable as RNPressable,
  Text as RNText,
  View as RNView,
} from "react-native";

// @ts-ignore resolved via BENCH_NW4_INTEROP in metro.config.js
import * as interop from "react-native-css-interop";
// @ts-ignore resolved via BENCH_NW4_INTEROP in metro.config.js
import {
  injectData,
  resetData,
} from "react-native-css-interop/dist/runtime/native/styles";

import { THEMES, type ThemeName } from "../../../../theme";
import {
  applyAppearanceColorScheme,
  createProbeComponents,
  type DeviceBenchLibrary,
  type StyleProbeRef,
} from "./types";

export function createDeviceLibrary(
  item0StyleRef: StyleProbeRef,
): DeviceBenchLibrary {
  const { CaptureView, CapturePressable } =
    createProbeComponents(item0StyleRef);

  const View = interop.cssInterop(RNView, { className: "style" });
  const Text = interop.cssInterop(RNText, { className: "style" });
  const Pressable = interop.cssInterop(RNPressable, { className: "style" });
  const ProbeView = interop.cssInterop(CaptureView, { className: "style" });
  const ProbePressable = interop.cssInterop(CapturePressable, {
    className: "style",
  });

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
    Text,
    Pressable,
    ProbeView,
    ProbePressable,
    ThemedView: ({ theme = "light", ...props }) => (
      <View {...props} style={themeVars[theme]} />
    ),
    ColorSchemeThemeProvider: interop.useColorScheme
      ? NW4ThemeProvider
      : undefined,
    setRootTheme: interop.colorScheme?.set
      ? (theme) => interop.colorScheme.set(theme)
      : undefined,
    applyRootTheme: interop.colorScheme?.set
      ? (theme) =>
          applyAppearanceColorScheme(theme, (t) => interop.colorScheme.set(t))
      : undefined,
    rem: 14,
    build: async () => "",
    instantiate: () => () => {},
    injectStylesheet: (data) => {
      injectData(data);
    },
    reset: () => {
      resetData();
    },
  };
}
