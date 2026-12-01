/**
 * Runs after the React Native and Expo jest setup files.
 *
 * 1. React Native's jest setup always defines __DEV__ as true. In production
 *    mode that would leave React Native's own JavaScript, and any library that
 *    checks __DEV__, on their development code paths while React itself runs
 *    its production build, so match __DEV__ to NODE_ENV.
 * 2. React Native's jest Appearance mock updates its value on setColorScheme()
 *    without emitting the native "appearanceChanged" event, so change
 *    listeners (such as react-native-css's colorScheme observable) never fire.
 *    Wire setColorScheme() to notify Appearance.addChangeListener() callbacks,
 *    matching real devices and bench/hermes/react-native.tsx.
 */
if (process.env.NODE_ENV === "production") {
  (globalThis as { __DEV__?: boolean }).__DEV__ = false;
}

/* eslint-disable @typescript-eslint/no-require-imports, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-call */
const { Appearance, AppState } = require("react-native");

// NW4 ignores Appearance change events unless AppState.currentState === "active"
// (which RN's jest setup leaves undefined in production mode).
if (AppState && AppState.currentState !== "active") {
  AppState.currentState = "active";
}

type ColorScheme = "light" | "dark" | null;
type AppearanceListener = (preferences: { colorScheme: ColorScheme }) => void;

const appearanceListeners = new Set<AppearanceListener>();
let currentColorScheme: ColorScheme = "light";

const originalAddChangeListener =
  Appearance.addChangeListener?.bind(Appearance);
const originalSetColorScheme = Appearance.setColorScheme?.bind(Appearance);

Appearance.getColorScheme = () => currentColorScheme;
Appearance.addChangeListener = (listener: AppearanceListener) => {
  appearanceListeners.add(listener);
  const sub = originalAddChangeListener?.(listener);
  return {
    remove() {
      appearanceListeners.delete(listener);
      sub?.remove?.();
    },
  };
};
Appearance.setColorScheme = (
  scheme: "light" | "dark" | "unspecified" | null,
) => {
  currentColorScheme = scheme === "unspecified" ? null : scheme;
  originalSetColorScheme?.(scheme);
  for (const listener of appearanceListeners) {
    listener({ colorScheme: currentColorScheme });
  }
};
