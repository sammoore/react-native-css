/* eslint-disable */
/**
 * Shared benchmark trees, scenario definitions and style checks used by both
 * the Jest / Hermes CLI runner (suite.tsx) and the on-device Fabric runner
 * (device/app/runner.tsx).
 */
import type { ReactElement } from "react";
import { Text as RNText, View as RNView, StyleSheet } from "react-native";

import { CLASSES } from "./classes";
import { THEME, THEMES, type BenchLibrary, type ThemeName } from "./libraries";
import { uniqueClass, type Expected } from "./stylesheets";

export const STABLE_INLINE = { marginTop: 1, opacity: 0.9 };

export type Mode =
  | "styled"
  | "stable-inline"
  | "fresh-inline"
  | "unstyled"
  | "raw";

export interface AppProps {
  lib: BenchLibrary;
  mode: Mode;
  renderKey: number;
  tick: number;
  itemsCount: number;
  darkUtilities?: boolean;
  /**
   * Optional probe for on-device runs where react-test-renderer is absent:
   * called only on item-0 with the flattened style received by the host View.
   */
  onItem0Style?: (style: Record<string, any> | undefined) => void;
}

export interface RunState {
  renderKey: number;
  tick: number;
}

export interface RenderScenario {
  name: string;
  /**
   * - remount: swap the container key, so the old tree unmounts after the new
   *   one renders. Live components keep shared style observables alive, so
   *   this measures the cached path.
   * - rerender: update the same tree in place.
   * - mount: unmount the previous tree, then mount a fresh one (both timed),
   *   so nothing cached by live components carries over between runs.
   */
  kind: "remount" | "rerender" | "mount";
  render: (
    lib: BenchLibrary,
    state: RunState,
    itemsCount: number,
    onItem0Style?: (style: Record<string, any> | undefined) => void,
  ) => ReactElement;
  /** Sanity check that styles reached item-0. */
  check?: (styles: Record<string, any>[], expected: Expected) => void;
}

export type ThemeMechanism =
  | "root-media"
  | "dark-utilities"
  | "vars-provider"
  | "variable-context-provider"
  | "use-color-scheme-vars";

export interface ThemeScenarioDef {
  name: string;
  mechanism: ThemeMechanism;
  supported: (lib: BenchLibrary) => boolean;
}

/**
 * Wraps only item-0 when onItem0Style is provided so on-device runners can
 * verify styles reached the native host View with zero overhead on items 1..N.
 */
function ProbedHost({
  onStyle,
  style,
  children,
  ...rest
}: {
  onStyle: (style: Record<string, any> | undefined) => void;
  style?: any;
  children?: any;
  [key: string]: any;
}) {
  onStyle(StyleSheet.flatten(style) as Record<string, any> | undefined);
  return (
    <RNView {...rest} style={style}>
      {children}
    </RNView>
  );
}

/**
 * Resolve the component to render for item-0 when probing is active.
 * Libraries with a `View` wrapper pass computed `style` down to RNView, so
 * probing at the library wrapper only sees user inline style; instead, the
 * device runner can supply a `ProbeView` or inspect `lib.View` via a custom
 * probe component. For raw RNView, ProbedHost reads style directly.
 */
export function BenchBody({
  lib,
  mode,
  renderKey,
  tick,
  itemsCount,
  darkUtilities = false,
  onItem0Style,
}: AppProps) {
  const raw = mode === "raw";
  const unstyled = raw || mode === "unstyled";
  const View = raw ? RNView : lib.View;
  const Text = raw ? RNText : lib.Text;
  const cls = (className: string) => (unstyled ? undefined : className);
  const itemStyle =
    mode === "stable-inline"
      ? STABLE_INLINE
      : mode === "fresh-inline"
        ? { marginTop: tick, opacity: 0.9 }
        : undefined;

  return (
    <>
      <View
        className={cls(darkUtilities ? CLASSES.darkHeader : CLASSES.header)}
      >
        <Text
          className={cls(darkUtilities ? CLASSES.darkTitle : CLASSES.title)}
        >
          Benchmark
        </Text>
      </View>
      <View key={renderKey} className={cls(CLASSES.container)}>
        {Array.from({ length: itemsCount }, (_, index) => {
          const ItemView =
            index === 0 && !raw && lib.ProbeView ? lib.ProbeView : View;
          if (index === 0 && onItem0Style && raw) {
            return (
              <ProbedHost
                key={index}
                testID={`item-${index}`}
                style={itemStyle}
                onStyle={onItem0Style}
              >
                <Text>{index}</Text>
              </ProbedHost>
            );
          }
          return (
            <ItemView
              key={index}
              testID={`item-${index}`}
              className={cls(darkUtilities ? CLASSES.darkItem : CLASSES.item)}
              style={itemStyle}
            >
              <Text
                className={cls(
                  darkUtilities ? CLASSES.darkItemText : CLASSES.itemText,
                )}
              >
                {index}
              </Text>
            </ItemView>
          );
        })}
      </View>
    </>
  );
}

export function BenchApp(props: AppProps) {
  const raw = props.mode === "raw";
  const unstyled = raw || props.mode === "unstyled";
  const View = raw ? RNView : props.lib.View;
  const Root = unstyled ? View : props.lib.ThemedView;
  return (
    <Root className={unstyled ? undefined : CLASSES.root}>
      <BenchBody {...props} />
    </Root>
  );
}

/**
 * Flat trees for the targeted scenarios: itemsCount Views under a plain root,
 * without the themed tree's variables or Text children, so each isolates one
 * runtime path.
 */
export function FlatApp({
  lib,
  className,
  renderKey,
  itemsCount,
  component = "View",
  themedRoot = false,
}: {
  lib: BenchLibrary;
  className: (index: number) => string;
  renderKey: number;
  itemsCount: number;
  component?: "View" | "Pressable";
  themedRoot?: boolean;
}) {
  const View = themedRoot ? lib.ThemedView : lib.View;
  const Item = lib[component];
  const ProbeItem =
    component === "Pressable"
      ? (lib.ProbePressable ?? Item)
      : (lib.ProbeView ?? Item);
  return (
    <View key={renderKey}>
      {Array.from({ length: itemsCount }, (_, index) => {
        const Comp = index === 0 ? ProbeItem : Item;
        return (
          <Comp
            key={index}
            testID={`item-${index}`}
            className={className(index)}
          />
        );
      })}
    </View>
  );
}

function themed(mode: Mode): RenderScenario["render"] {
  return (lib, { renderKey, tick }, itemsCount, onItem0Style) => (
    <BenchApp
      lib={lib}
      mode={mode}
      renderKey={renderKey}
      tick={tick}
      itemsCount={itemsCount}
      onItem0Style={onItem0Style}
    />
  );
}

function flat(
  className: (index: number, state: RunState, itemsCount: number) => string,
  component: "View" | "Pressable" = "View",
  themedRoot = false,
): RenderScenario["render"] {
  return (lib, state, itemsCount) => (
    <FlatApp
      lib={lib}
      className={(index) => className(index, state, itemsCount)}
      renderKey={state.renderKey}
      itemsCount={itemsCount}
      component={component}
      themedRoot={themedRoot}
    />
  );
}

/**
 * The parts of a style the checks compare. Libraries may emit shorthands
 * (padding) or longhands (paddingTop, ...), so read either.
 */
export function summarizeStyle(style: Record<string, any>) {
  return {
    padding: style.padding ?? style.paddingTop,
    borderRadius: style.borderRadius ?? style.borderTopLeftRadius,
    backgroundColor: style.backgroundColor,
  };
}

/** Assert item-0 is rounded and colored by the active theme's primary color. */
export function assertThemedStyles(
  styles: Record<string, any>[],
  expected: Expected,
  theme: ThemeName = "light",
) {
  const wantColor = THEMES[theme]["--color-primary"];
  const ok = styles.map(summarizeStyle).some(
    (s) => s.borderRadius === expected.borderRadius && s.backgroundColor === wantColor,
  );
  if (!ok) {
    throw new Error(
      `expected themed style { borderRadius: ${expected.borderRadius}, backgroundColor: ${wantColor} } (${theme}), got ${JSON.stringify(styles.map(summarizeStyle))}`,
    );
  }
}

export function assertPaddedStyles(
  styles: Record<string, any>[],
  expected: Expected,
) {
  const ok = styles.map(summarizeStyle).some((s) => s.padding === expected.padding);
  if (!ok) {
    throw new Error(
      `expected padded style { padding: ${expected.padding} }, got ${JSON.stringify(styles.map(summarizeStyle))}`,
    );
  }
}

/**
 * Assert item-0 is padded and its inline border colour resolved from root
 * variables (accepting borderStartColor, borderLeftColor or borderInlineColor).
 */
export function assertAxisBorderStyles(
  styles: Record<string, any>[],
  expected: Expected,
) {
  const wantColor = THEME["--color-primary"];
  const summarized = styles.map((style) => ({
    padding: style.padding ?? style.paddingTop,
    inlineColor:
      style.borderStartColor ??
      style.borderLeftColor ??
      style.borderInlineColor,
  }));
  const ok = summarized.some(
    (s) => s.padding === expected.padding && s.inlineColor === wantColor,
  );
  if (!ok) {
    throw new Error(
      `expected axis border style { padding: ${expected.padding}, inlineColor: ${wantColor} }, got ${JSON.stringify(summarized)}`,
    );
  }
}

export const RENDER_SCENARIOS: RenderScenario[] = [
  {
    name: "remount",
    kind: "remount",
    render: themed("styled"),
    check: assertThemedStyles,
  },
  {
    name: "remount, stable inline style",
    kind: "remount",
    render: themed("stable-inline"),
    check: assertThemedStyles,
  },
  {
    name: "rerender, same props",
    kind: "rerender",
    render: themed("styled"),
    check: assertThemedStyles,
  },
  {
    name: "rerender, new inline style",
    kind: "rerender",
    render: themed("fresh-inline"),
    check: assertThemedStyles,
  },
  {
    name: "remount, wrapped without classes",
    kind: "remount",
    render: themed("unstyled"),
  },
  {
    name: "remount, raw react-native",
    kind: "remount",
    render: themed("raw"),
  },

  // Targeted scenarios: each isolates one runtime path.
  {
    name: "mount, shared className",
    kind: "mount",
    render: flat(() => CLASSES.flat),
    check: assertPaddedStyles,
  },
  {
    name: "mount, unique className strings",
    kind: "mount",
    render: flat((index) => CLASSES.flat + " ".repeat(index + 1)),
    check: assertPaddedStyles,
  },
  {
    name: "mount, unique rule sets, repeat",
    kind: "mount",
    render: flat((index) => `${CLASSES.flat} ${uniqueClass(index)}`),
    check: assertPaddedStyles,
  },
  {
    name: "mount, unique rule sets, first time",
    kind: "mount",
    render: flat(
      (index, { tick }, itemsCount) =>
        `${CLASSES.flat} ${uniqueClass(tick * itemsCount + index)}`,
    ),
    check: assertPaddedStyles,
  },
  {
    name: "rerender, className toggles",
    kind: "rerender",
    render: flat((_, { tick }) =>
      tick % 2 ? CLASSES.toggleA : CLASSES.toggleB,
    ),
    check: assertPaddedStyles,
  },
  {
    name: "mount, active: pseudo-class",
    kind: "mount",
    render: flat(() => CLASSES.active, "Pressable"),
    check: assertPaddedStyles,
  },
  {
    name: "mount, media query",
    kind: "mount",
    render: flat(() => CLASSES.media),
    check: assertPaddedStyles,
  },
  {
    name: "mount, themed axis border colour",
    kind: "mount",
    render: flat(() => CLASSES.axisBorder, "View", true),
    check: assertAxisBorderStyles,
  },
];

export const THEME_SCENARIO_DEFS: ThemeScenarioDef[] = [
  {
    name: "theme change, :root prefers-color-scheme",
    mechanism: "root-media",
    supported: (lib) => Boolean(lib.setRootTheme),
  },
  {
    name: "theme change, dark: utilities",
    mechanism: "dark-utilities",
    supported: (lib) => Boolean(lib.setRootTheme),
  },
  {
    name: "theme change, vars() provider",
    mechanism: "vars-provider",
    supported: () => true,
  },
  {
    name: "theme change, VariableContextProvider",
    mechanism: "variable-context-provider",
    supported: (lib) => Boolean(lib.VariableProvider),
  },
  {
    name: "theme change, useColorScheme + vars()",
    mechanism: "use-color-scheme-vars",
    supported: (lib) =>
      Boolean(lib.ColorSchemeThemeProvider && lib.setRootTheme),
  },
];
