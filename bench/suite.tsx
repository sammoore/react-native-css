/* eslint-disable */
/**
 * The benchmark tree and scenarios, shared by every library under test so
 * each one renders exactly the same components, classes and CSS.
 *
 * The tree mirrors the on-device benchmark app: a root View providing CSS
 * variables (each library's ThemedView), a header, and a container of
 * ITEMS_COUNT item Views (6 classes, one var() color), each with a Text child
 * (3 classes, one var() color) — 2,003 views at the default 1,000 items.
 *
 * Theme-change scenarios mount the same 2,003-view tree once and toggle
 * between light and dark themes across each mechanism the library supports:
 * - `:root prefers-color-scheme` (Appearance / colorScheme.set)
 * - `dark: utilities` (media-query rules without CSS variables)
 * - `vars() provider` (root vars() with static children)
 * - `VariableContextProvider` (NW5's non-deprecated variable provider)
 * - `useColorScheme + vars()` (NW4's ThemeProvider pattern)
 *
 * Targeted scenarios after them use flat trees of plain Views, each isolating
 * one runtime path. Memory scenarios measure retained JS heap after forced GC
 * while the 2,003-view tree stays mounted.
 *
 * BENCH_CSS selects the stylesheet (see stylesheets.ts). Every class name
 * rendered here is listed in CLASSES (classes.ts), so the Tailwind build
 * generates exactly those utilities.
 */
import type { ReactElement } from "react";
import { Text as RNText, View as RNView, StyleSheet } from "react-native";

import { CLASSES } from "./classes";
import {
  act,
  collectGarbage,
  create,
  heapUsedBytes,
  measure,
  MODE,
  profile,
  report,
  RUNS,
  summarizeSamples,
  WARMUP_RUNS,
  type Renderer,
} from "./harness";
import { THEME, THEMES, type BenchLibrary, type ThemeName } from "./libraries";
import {
  loadStylesheet,
  STYLESHEET,
  uniqueClass,
  type Expected,
  type Stylesheet,
} from "./stylesheets";

export const ITEMS_COUNT = Number(process.env.BENCH_ITEMS ?? 1000);
const MEM_RUNS = Number(process.env.BENCH_MEM_RUNS ?? 3);

/**
 * Renders per scenario: the initial render, warmup runs and timed runs. The
 * "first time" scenario needs fresh class names for every item in each.
 */
const RENDERS = 1 + WARMUP_RUNS + RUNS;

const STABLE_INLINE = { marginTop: 1, opacity: 0.9 };

type Mode = "styled" | "stable-inline" | "fresh-inline" | "unstyled" | "raw";

interface AppProps {
  lib: BenchLibrary;
  mode: Mode;
  renderKey: number;
  tick: number;
}

function BenchBody({
  lib,
  mode,
  renderKey,
  tick,
  darkUtilities = false,
}: AppProps & { darkUtilities?: boolean }) {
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
        {Array.from({ length: ITEMS_COUNT }, (_, index) => (
          <View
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
          </View>
        ))}
      </View>
    </>
  );
}

function BenchApp(props: AppProps) {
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
 * Flat trees for the targeted scenarios: ITEMS_COUNT Views under a plain
 * root, without the themed tree's variables or Text children, so each one
 * isolates a single runtime path.
 */
function FlatApp({
  lib,
  className,
  renderKey,
  component = "View",
  themedRoot = false,
}: {
  lib: BenchLibrary;
  className: (index: number) => string;
  renderKey: number;
  /** The item component. */
  component?: "View" | "Pressable";
  /** Provide the theme variables from the root, for classes that read them. */
  themedRoot?: boolean;
}) {
  const View = themedRoot ? lib.ThemedView : lib.View;
  const Item = lib[component];
  return (
    <View key={renderKey}>
      {Array.from({ length: ITEMS_COUNT }, (_, index) => (
        <Item
          key={index}
          testID={`item-${index}`}
          className={className(index)}
        />
      ))}
    </View>
  );
}

interface RunState {
  renderKey: number;
  tick: number;
}

interface Scenario {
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
  render: (lib: BenchLibrary, state: RunState) => ReactElement;
  /** Sanity check that styles were applied. */
  check?: (renderer: Renderer, expected: Expected) => void;
}

interface ThemeScenario {
  name: string;
  /** Whether this library supports this theme-switching mechanism. */
  supported: (lib: BenchLibrary) => boolean;
  /**
   * Mount the 2,003-view tree once in light mode, and return a step function
   * that switches to the given theme.
   */
  mount: (lib: BenchLibrary) => {
    renderer: Renderer;
    setTheme: (theme: ThemeName) => void;
  };
}

function themed(mode: Mode) {
  return (lib: BenchLibrary, { renderKey, tick }: RunState) => (
    <BenchApp lib={lib} mode={mode} renderKey={renderKey} tick={tick} />
  );
}

function flat(
  className: (index: number, state: RunState) => string,
  component: "View" | "Pressable" = "View",
  themedRoot = false,
) {
  return (lib: BenchLibrary, state: RunState) => (
    <FlatApp
      lib={lib}
      className={(index) => className(index, state)}
      renderKey={state.renderKey}
      component={component}
      themedRoot={themedRoot}
    />
  );
}

/** The first item's flattened styles, across the wrapper and host nodes. */
function firstItemStyles(renderer: Renderer) {
  return renderer.root
    .findAll((node) => node.props.testID === "item-0")
    .map((node) => StyleSheet.flatten(node.props.style))
    .filter(Boolean);
}

/**
 * The parts of a style the checks compare. Libraries may emit shorthands
 * (padding) or longhands (paddingTop, ...), so read either.
 */
function summarize(style: Record<string, any>) {
  return {
    padding: style.padding ?? style.paddingTop,
    borderRadius: style.borderRadius ?? style.borderTopLeftRadius,
    backgroundColor: style.backgroundColor,
  };
}

/** Rounded, and colored by the active theme's primary color. */
function expectThemed(
  renderer: Renderer,
  expected: Expected,
  theme: ThemeName = "light",
) {
  expect(firstItemStyles(renderer).map(summarize)).toContainEqual(
    expect.objectContaining({
      borderRadius: expected.borderRadius,
      backgroundColor: THEMES[theme]["--color-primary"],
    }),
  );
}

function expectPadded(renderer: Renderer, expected: Expected) {
  expect(firstItemStyles(renderer).map(summarize)).toContainEqual(
    expect.objectContaining({ padding: expected.padding }),
  );
}

/**
 * Padded, and the inline border colour resolved from the root's variables.
 * React Native has no borderInlineColor, so a library may write the colour
 * there (not drawn) or to the start/end or left/right keys; read any of them,
 * so the check confirms the variable resolved without fixing the key.
 */
function expectAxisBorder(renderer: Renderer, expected: Expected) {
  expect(
    firstItemStyles(renderer).map((style) => ({
      padding: style.padding ?? style.paddingTop,
      inlineColor:
        style.borderStartColor ??
        style.borderLeftColor ??
        style.borderInlineColor,
    })),
  ).toContainEqual({
    padding: expected.padding,
    inlineColor: THEME["--color-primary"],
  });
}

const SCENARIOS: Scenario[] = [
  {
    name: "remount",
    kind: "remount",
    render: themed("styled"),
    check: expectThemed,
  },
  {
    name: "remount, stable inline style",
    kind: "remount",
    render: themed("stable-inline"),
    check: expectThemed,
  },
  {
    name: "rerender, same props",
    kind: "rerender",
    render: themed("styled"),
    check: expectThemed,
  },
  {
    name: "rerender, new inline style",
    kind: "rerender",
    render: themed("fresh-inline"),
    check: expectThemed,
  },
  {
    name: "remount, wrapped without classes",
    kind: "remount",
    render: themed("unstyled"),
  },
  { name: "remount, raw react-native", kind: "remount", render: themed("raw") },

  // Targeted scenarios: each isolates one runtime path.
  {
    name: "mount, shared className",
    kind: "mount",
    render: flat(() => CLASSES.flat),
    check: expectPadded,
  },
  {
    // Same rules, but a distinct string per item: defeats caches keyed on the
    // className string (e.g. the split cache) while still sharing rule sets.
    name: "mount, unique className strings",
    kind: "mount",
    render: flat((index) => CLASSES.flat + " ".repeat(index + 1)),
    check: expectPadded,
  },
  {
    // A distinct rule set per item, the same ones every run. Libraries that
    // keep resolved styles for class strings they've seen serve later runs
    // from that cache; others resolve every instance again.
    name: "mount, unique rule sets, repeat",
    kind: "mount",
    render: flat((index) => `${CLASSES.flat} ${uniqueClass(index)}`),
    check: expectPadded,
  },
  {
    // A distinct rule set per item that no earlier run has used, so no cache
    // can help: every library resolves every instance from scratch.
    name: "mount, unique rule sets, first time",
    kind: "mount",
    render: flat(
      (index, { tick }) =>
        `${CLASSES.flat} ${uniqueClass(tick * ITEMS_COUNT + index)}`,
    ),
    check: expectPadded,
  },
  {
    // Alternates between two rule sets in place, exercising updateRules.
    name: "rerender, className toggles",
    kind: "rerender",
    render: flat((_, { tick }) =>
      tick % 2 ? CLASSES.toggleA : CLASSES.toggleB,
    ),
    check: expectPadded,
  },
  {
    // Interaction state on Pressable, the component every library applies
    // active: to (some apply it only there, so a View would skip the work).
    name: "mount, active: pseudo-class",
    kind: "mount",
    render: flat(() => CLASSES.active, "Pressable"),
    check: expectPadded,
  },
  {
    // Media query: rule matching reads and subscribes to the window width.
    name: "mount, media query",
    kind: "mount",
    render: flat(() => CLASSES.media),
    check: expectPadded,
  },
  {
    // A themed card with an inline-axis border (border-x-<colour>): the colour
    // is a variable, so it resolves at runtime on every element, next to a
    // themed background. Tailwind emits border-inline-color, which React
    // Native has no key for.
    name: "mount, themed axis border colour",
    kind: "mount",
    render: flat(() => CLASSES.axisBorder, "View", true),
    check: expectAxisBorder,
  },
];

/**
 * Theme-change scenarios: the 2,003-view tree stays mounted while the theme
 * toggles dark/light/dark... Each library runs every mechanism that applies
 * to it, so options can be compared both within and across libraries.
 */
const THEME_SCENARIOS: ThemeScenario[] = [
  {
    // Pure CSS :root + @media (prefers-color-scheme: dark), switched via
    // Appearance / colorScheme.set with no root provider re-render.
    name: "theme change, :root prefers-color-scheme",
    supported: (lib) => Boolean(lib.setRootTheme),
    mount: (lib) => {
      const View = lib.View;
      const body = <BenchBody lib={lib} mode="styled" renderKey={0} tick={0} />;
      let renderer!: Renderer;
      act(() => {
        lib.setRootTheme!("light");
        renderer = create(<View className={CLASSES.root}>{body}</View>);
      });
      return {
        renderer,
        setTheme: (theme) => {
          act(() => {
            lib.setRootTheme!(theme);
          });
        },
      };
    },
  },
  {
    // Direct dark: media-query utilities (no CSS variables), switched via
    // Appearance / colorScheme.set.
    name: "theme change, dark: utilities",
    supported: (lib) => Boolean(lib.setRootTheme),
    mount: (lib) => {
      const View = lib.View;
      const body = (
        <BenchBody
          lib={lib}
          mode="styled"
          renderKey={0}
          tick={0}
          darkUtilities
        />
      );
      let renderer!: Renderer;
      act(() => {
        lib.setRootTheme!("light");
        renderer = create(<View className={CLASSES.root}>{body}</View>);
      });
      return {
        renderer,
        setTheme: (theme) => {
          act(() => {
            lib.setRootTheme!(theme);
          });
        },
      };
    },
  },
  {
    // Root vars() provider with stable children so React bails out on the
    // static subtree and only variable consumers re-render.
    name: "theme change, vars() provider",
    supported: () => true,
    mount: (lib) => {
      const Root = lib.ThemedView;
      const body = <BenchBody lib={lib} mode="styled" renderKey={0} tick={0} />;
      let renderer!: Renderer;
      act(() => {
        lib.setRootTheme?.("light");
        renderer = create(
          <Root className={CLASSES.root} theme="light">
            {body}
          </Root>,
        );
      });
      return {
        renderer,
        setTheme: (theme) => {
          act(() => {
            renderer.update(
              <Root className={CLASSES.root} theme={theme}>
                {body}
              </Root>,
            );
          });
        },
      };
    },
  },
  {
    // NW5's recommended <VariableContextProvider /> replacement for vars().
    name: "theme change, VariableContextProvider",
    supported: (lib) => Boolean(lib.VariableProvider),
    mount: (lib) => {
      const Provider = lib.VariableProvider!;
      const body = <BenchBody lib={lib} mode="styled" renderKey={0} tick={0} />;
      let renderer!: Renderer;
      act(() => {
        lib.setRootTheme?.("light");
        renderer = create(
          <Provider className={CLASSES.root} theme="light">
            {body}
          </Provider>,
        );
      });
      return {
        renderer,
        setTheme: (theme) => {
          act(() => {
            renderer.update(
              <Provider className={CLASSES.root} theme={theme}>
                {body}
              </Provider>,
            );
          });
        },
      };
    },
  },
  {
    // NW4's ThemeProvider pattern: useColorScheme() + vars() on the root View,
    // switched via colorScheme.set().
    name: "theme change, useColorScheme + vars()",
    supported: (lib) =>
      Boolean(lib.ColorSchemeThemeProvider && lib.setRootTheme),
    mount: (lib) => {
      const Provider = lib.ColorSchemeThemeProvider!;
      const body = <BenchBody lib={lib} mode="styled" renderKey={0} tick={0} />;
      let renderer!: Renderer;
      act(() => {
        lib.setRootTheme!("light");
        renderer = create(<Provider className={CLASSES.root}>{body}</Provider>);
      });
      return {
        renderer,
        setTheme: (theme) => {
          act(() => {
            lib.setRootTheme!(theme);
          });
        },
      };
    },
  },
];

const MIB = 1024 * 1024;
const round = (n: number) => Math.round(n * 100) / 100;

function flushGc() {
  // Two collections settle weak refs and old-generation promotions.
  const ok = collectGarbage();
  if (ok) collectGarbage();
  return ok;
}

export function runSuite(lib: BenchLibrary) {
  describe(`${lib.name}, ${MODE}, ${STYLESHEET} CSS (${ITEMS_COUNT} items, ${RUNS} runs, ${WARMUP_RUNS} warmup)`, () => {
    let stylesheet: Stylesheet;
    let artifact: string;
    beforeAll(async () => {
      stylesheet = await loadStylesheet(
        Object.values(CLASSES),
        ITEMS_COUNT * RENDERS,
      );
      artifact = await lib.build(stylesheet);
    }, 120_000);

    for (const scenario of SCENARIOS) {
      test(scenario.name, async () => {
        lib.instantiate(artifact)();
        const state: RunState = { renderKey: 0, tick: 0 };
        const element = () => scenario.render(lib, state);
        const initial = lib.counters?.();
        let renderer!: Renderer;
        act(() => {
          renderer = create(element());
        });
        const firstRender = lib.counters?.();
        const step = () => {
          state.tick++;
          if (scenario.kind === "remount") state.renderKey++;
          if (scenario.kind === "mount") {
            act(() => {
              renderer.unmount();
            });
            act(() => {
              renderer = create(element());
            });
          } else {
            act(() => {
              renderer.update(element());
            });
          }
        };

        for (let i = 0; i < WARMUP_RUNS; i++) step();
        const before = lib.counters?.();
        const stats = measure(step, RUNS, 0);
        const after = lib.counters?.();

        const extra: Record<string, unknown> = {
          section: "Suite",
          css: stylesheet.name,
        };
        if (initial && firstRender && before && after) {
          for (const key of Object.keys(after)) {
            extra[`${key}OnFirstRender`] =
              (firstRender[key] ?? 0) - (initial[key] ?? 0);
            extra[`${key}PerRun`] = Math.round(
              ((after[key] ?? 0) - (before[key] ?? 0)) / RUNS,
            );
          }
        }
        report(lib.name, scenario.name, stats, extra);

        scenario.check?.(renderer, stylesheet.expected(lib.rem));

        if (scenario === SCENARIOS[0]) {
          await profile(`${lib.name}-${stylesheet.name}-remount`, () => {
            for (let i = 0; i < RUNS; i++) step();
          });
        }

        act(() => {
          renderer.unmount();
        });
      });
    }

    for (const scenario of THEME_SCENARIOS) {
      if (!scenario.supported(lib)) continue;
      test(scenario.name, () => {
        lib.instantiate(artifact)();
        const expected = stylesheet.expected(lib.rem);
        const initial = lib.counters?.();
        const { renderer, setTheme } = scenario.mount(lib);
        const firstRender = lib.counters?.();

        // Confirm light mounted, and confirm dark applies on the first switch
        // so a broken theme trigger can never pass as a fast no-op.
        expectThemed(renderer, expected, "light");

        let current: ThemeName = "light";
        let checkedDark = false;
        const step = () => {
          current = current === "light" ? "dark" : "light";
          setTheme(current);
          if (!checkedDark && current === "dark") {
            checkedDark = true;
            expectThemed(renderer, expected, "dark");
          }
        };

        for (let i = 0; i < WARMUP_RUNS; i++) step();
        const before = lib.counters?.();
        const stats = measure(step, RUNS, 0);
        const after = lib.counters?.();

        const extra: Record<string, unknown> = {
          section: "Suite",
          css: stylesheet.name,
        };
        if (initial && firstRender && before && after) {
          for (const key of Object.keys(after)) {
            extra[`${key}OnFirstRender`] =
              (firstRender[key] ?? 0) - (initial[key] ?? 0);
            extra[`${key}PerRun`] = Math.round(
              ((after[key] ?? 0) - (before[key] ?? 0)) / RUNS,
            );
          }
        }
        report(lib.name, scenario.name, stats, extra);

        expectThemed(renderer, expected, current);

        act(() => {
          renderer.unmount();
        });
      });
    }

    // JS heap memory footprint after forced GC while the 2,003-view tree is
    // mounted (and retained delta after unmount to spot caches/leaks).
    for (const [name, mode] of [
      ["memory, mounted tree (JS heap)", "styled"],
      ["memory, raw react-native (JS heap)", "raw"],
    ] as const) {
      test(name, () => {
        if (heapUsedBytes() === undefined) return;
        const deltas: number[] = [];
        const totals: number[] = [];
        const afterUnmountDeltas: number[] = [];
        let gcAvailable = false;

        for (let run = 0; run < MEM_RUNS; run++) {
          lib.instantiate(artifact)();
          gcAvailable = flushGc();
          const before = heapUsedBytes()!;

          let renderKey = 0;
          let renderer!: Renderer;
          act(() => {
            renderer = create(
              <BenchApp lib={lib} mode={mode} renderKey={renderKey} tick={0} />,
            );
          });
          for (let i = 0; i < WARMUP_RUNS; i++) {
            renderKey++;
            act(() => {
              renderer.update(
                <BenchApp
                  lib={lib}
                  mode={mode}
                  renderKey={renderKey}
                  tick={i + 1}
                />,
              );
            });
          }
          if (mode === "styled") {
            expectThemed(renderer, stylesheet.expected(lib.rem));
          }

          flushGc();
          const mounted = heapUsedBytes()!;

          act(() => {
            renderer.unmount();
          });
          flushGc();
          const afterUnmount = heapUsedBytes()!;

          deltas.push(Math.max(0, (mounted - before) / MIB));
          totals.push(mounted / MIB);
          afterUnmountDeltas.push((afterUnmount - before) / MIB);
        }

        const stats = summarizeSamples(deltas);
        const totalStats = summarizeSamples(totals);
        const retainedStats = summarizeSamples(afterUnmountDeltas);
        report(lib.name, name, stats, {
          section: "Memory",
          unit: "MiB",
          css: stylesheet.name,
          totalMiB: round(totalStats.median),
          retainedAfterUnmountMiB: round(retainedStats.median),
          ...(gcAvailable ? {} : { gc: "unavailable (pass --expose-gc)" }),
        });
      });
    }
  });
}
