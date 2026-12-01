/* eslint-disable */
/**
 * Synchronous Jest / Hermes CLI benchmark suite driver.
 *
 * Uses the shared trees, scenarios and style checks in ./scenarios.tsx so the
 * Jest, Hermes CLI and on-device runners all exercise the exact same trees.
 */
import { StyleSheet } from "react-native";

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
import type { BenchLibrary, ThemeName } from "./libraries";
import {
  assertThemedStyles,
  BenchApp,
  BenchBody,
  RENDER_SCENARIOS,
  THEME_SCENARIO_DEFS,
  type RunState,
  type ThemeScenarioDef,
} from "./scenarios";
import { loadStylesheet, STYLESHEET, type Stylesheet } from "./stylesheets";

export const ITEMS_COUNT = Number(process.env.BENCH_ITEMS ?? 1000);
const MEM_RUNS = Number(process.env.BENCH_MEM_RUNS ?? 3);

/**
 * Renders per scenario: the initial render, warmup runs and timed runs. The
 * "first time" scenario needs fresh class names for every item in each.
 */
const RENDERS = 1 + WARMUP_RUNS + RUNS;

/** The first item's flattened styles, across the wrapper and host nodes. */
function firstItemStyles(renderer: Renderer) {
  return renderer.root
    .findAll((node) => node.props.testID === "item-0")
    .map((node) => StyleSheet.flatten(node.props.style) as Record<string, any>)
    .filter(Boolean);
}

function mountThemeScenario(lib: BenchLibrary, def: ThemeScenarioDef) {
  const body = (
    <BenchBody
      lib={lib}
      mode="styled"
      renderKey={0}
      tick={0}
      itemsCount={ITEMS_COUNT}
      darkUtilities={def.mechanism === "dark-utilities"}
    />
  );
  let renderer!: Renderer;

  if (def.mechanism === "root-media" || def.mechanism === "dark-utilities") {
    const View = lib.View;
    act(() => {
      lib.setRootTheme!("light");
      renderer = create(<View className={CLASSES.root}>{body}</View>);
    });
    return {
      renderer,
      setTheme: (theme: ThemeName) => {
        act(() => {
          lib.setRootTheme!(theme);
        });
      },
    };
  }

  if (def.mechanism === "vars-provider") {
    const Root = lib.ThemedView;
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
      setTheme: (theme: ThemeName) => {
        act(() => {
          renderer.update(
            <Root className={CLASSES.root} theme={theme}>
              {body}
            </Root>,
          );
        });
      },
    };
  }

  if (def.mechanism === "variable-context-provider") {
    const Provider = lib.VariableProvider!;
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
      setTheme: (theme: ThemeName) => {
        act(() => {
          renderer.update(
            <Provider className={CLASSES.root} theme={theme}>
              {body}
            </Provider>,
          );
        });
      },
    };
  }

  // use-color-scheme-vars (NW4 ThemeProvider pattern)
  const Provider = lib.ColorSchemeThemeProvider!;
  act(() => {
    lib.setRootTheme!("light");
    renderer = create(<Provider className={CLASSES.root}>{body}</Provider>);
  });
  return {
    renderer,
    setTheme: (theme: ThemeName) => {
      act(() => {
        lib.setRootTheme!(theme);
      });
    },
  };
}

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

    for (const scenario of RENDER_SCENARIOS) {
      test(scenario.name, async () => {
        lib.instantiate(artifact)();
        const state: RunState = { renderKey: 0, tick: 0 };
        const element = () => scenario.render(lib, state, ITEMS_COUNT);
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

        scenario.check?.(
          firstItemStyles(renderer),
          stylesheet.expected(lib.rem),
        );

        if (scenario === RENDER_SCENARIOS[0]) {
          await profile(`${lib.name}-${stylesheet.name}-remount`, () => {
            for (let i = 0; i < RUNS; i++) step();
          });
        }

        act(() => {
          renderer.unmount();
        });
      });
    }

    for (const def of THEME_SCENARIO_DEFS) {
      if (!def.supported(lib)) continue;
      test(def.name, () => {
        lib.instantiate(artifact)();
        const expected = stylesheet.expected(lib.rem);
        const initial = lib.counters?.();
        const { renderer, setTheme } = mountThemeScenario(lib, def);
        const firstRender = lib.counters?.();

        // Confirm light mounted, and confirm dark applies on the first switch
        // so a broken theme trigger can never pass as a fast no-op.
        assertThemedStyles(firstItemStyles(renderer), expected, "light");

        let current: ThemeName = "light";
        let checkedDark = false;
        const step = () => {
          current = current === "light" ? "dark" : "light";
          setTheme(current);
          if (!checkedDark && current === "dark") {
            checkedDark = true;
            assertThemedStyles(firstItemStyles(renderer), expected, "dark");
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
        report(lib.name, def.name, stats, extra);

        assertThemedStyles(firstItemStyles(renderer), expected, current);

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
              <BenchApp
                lib={lib}
                mode={mode}
                renderKey={renderKey}
                tick={0}
                itemsCount={ITEMS_COUNT}
              />,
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
                  itemsCount={ITEMS_COUNT}
                />,
              );
            });
          }
          if (mode === "styled") {
            assertThemedStyles(
              firstItemStyles(renderer),
              stylesheet.expected(lib.rem),
            );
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
