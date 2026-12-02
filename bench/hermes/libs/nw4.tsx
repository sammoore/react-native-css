/* eslint-disable */
import type { ReactNode } from "react";
import {
  Appearance,
  Pressable as RNPressable,
  Text as RNText,
  View as RNView,
} from "react-native";

// @ts-ignore resolved via BENCH_NW4_INTEROP in bench/hermes/build.mjs
import * as interop from "react-native-css-interop";
// @ts-ignore resolved via BENCH_NW4_INTEROP in bench/hermes/build.mjs
import {
  injectData,
  resetData,
} from "react-native-css-interop/dist/runtime/native/styles";
import artifact from "virtual:bench-artifact";

import { THEMES, type ThemeName } from "../../theme";
import type { LibraryResult } from "../libraries";

export const testFile = "nw4.bench.tsx";

export function createLibrary(): LibraryResult {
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
    build: async () => artifact,
    instantiate: (art) => {
      const data = JSON.parse(art);
      return () => {
        resetData();
        Appearance.setColorScheme("light");
        injectData(data);
      };
    },
    reset: resetData,
  };
}
