/* eslint-disable */
import { Appearance } from "react-native";

import { Pressable } from "react-native-css/components/Pressable";
import { Text } from "react-native-css/components/Text";
import { View } from "react-native-css/components/View";
import * as nativeInternal from "react-native-css/native-internal";
import { styled, vars } from "react-native-css/runtime";

import { THEMES, type ThemeName } from "../../../../theme";
import {
  applyAppearanceColorScheme,
  createProbeComponents,
  type DeviceBenchLibrary,
  type StyleProbeRef,
} from "./types";

const { StyleCollection } = nativeInternal;
const VariableContextProvider = (nativeInternal as any)
  .VariableContextProvider;

export function createDeviceLibrary(
  item0StyleRef: StyleProbeRef,
): DeviceBenchLibrary {
  const { CaptureView, CapturePressable } =
    createProbeComponents(item0StyleRef);
  const ProbeView = styled(CaptureView, { className: "style" });
  const ProbePressable = styled(CapturePressable, { className: "style" });

  const themeVars: Record<ThemeName, unknown> = {
    light: vars(THEMES.light),
    dark: vars(THEMES.dark),
  };

  return {
    name: "nw5",
    View,
    Text,
    Pressable,
    ProbeView,
    ProbePressable,
    ThemedView: ({ theme = "light", ...props }) => (
      <View {...props} style={themeVars[theme] as any} />
    ),
    VariableProvider: VariableContextProvider
      ? ({ theme, children, ...props }) => (
          <VariableContextProvider value={THEMES[theme]}>
            <View {...props}>{children}</View>
          </VariableContextProvider>
        )
      : undefined,
    setRootTheme: (theme) => Appearance.setColorScheme(theme),
    applyRootTheme: (theme) => applyAppearanceColorScheme(theme),
    rem: 14,
    build: async () => "",
    instantiate: () => () => {},
    injectStylesheet: (data) => {
      StyleCollection.inject(data);
    },
    reset: () => {
      StyleCollection.styles.clear();
      StyleCollection.keyframes.clear();
      (nativeInternal as any).resetVariableRegistries?.();
    },
  };
}
