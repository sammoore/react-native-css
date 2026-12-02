/* eslint-disable */
/**
 * Asynchronous on-device Fabric benchmark runner.
 *
 * Reuses bench/scenarios.tsx (the exact same trees, classes and style checks
 * as Jest and bench/hermes/) on real React Native Fabric + production Hermes,
 * with Nitro V1 BenchNative providing JSI gc(), monotonic timing, OS memory
 * footprint and Release-safe file output.
 */
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
} from "react";
import {
  Appearance,
  Platform,
  Pressable as RNPressable,
  StyleSheet,
  Text as RNText,
  View as RNView,
} from "react-native";

import { BenchNative } from "react-native-css-bench-native";
import { Pressable } from "react-native-css/components/Pressable";
import { Text } from "react-native-css/components/Text";
import { View } from "react-native-css/components/View";
import * as nativeInternal from "react-native-css/native-internal";
import { styled, vars } from "react-native-css/runtime";
// @ts-ignore resolved by metro.config.js
import compiledSheets from "virtual:bench-stylesheets";

import { CLASSES } from "../../../classes";
import { THEMES, type BenchLibrary, type ThemeName } from "../../../theme";
import {
  assertThemedStyles,
  BenchApp,
  BenchBody,
  RENDER_SCENARIOS,
  THEME_SCENARIO_DEFS,
  type RunState,
  type ThemeScenarioDef,
} from "../../../scenarios";
import type { BenchRunConfig } from "./config";

const BUNDLE_EVAL_MS =
  BenchNative.getMonotonicMs() - BenchNative.getProcessStartMs();

const { StyleCollection } = nativeInternal;
const VariableContextProvider = (nativeInternal as any)
  .VariableContextProvider;

const MIB = 1024 * 1024;
const round = (n: number) => Math.round(n * 100) / 100;

interface Stats {
  runs: number[];
  min: number;
  median: number;
  mean: number;
  max: number;
}

function summarizeSamples(samples: number[]): Stats {
  const sorted = [...samples].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2
      ? (sorted[mid] ?? NaN)
      : ((sorted[mid - 1] ?? NaN) + (sorted[mid] ?? NaN)) / 2;
  return {
    runs: samples.map(round),
    min: round(sorted[0] ?? NaN),
    median: round(median),
    mean: round(samples.reduce((a, b) => a + b, 0) / samples.length),
    max: round(sorted[sorted.length - 1] ?? NaN),
  };
}

function jsHeapBytes(): number | undefined {
  const h = (globalThis as any).HermesInternal;
  if (typeof h?.getInstrumentedStats === "function") {
    const stats = h.getInstrumentedStats();
    const size = stats?.js_allocatedBytes ?? stats?.js_heapSize;
    if (typeof size === "number") return size;
  }
  return undefined;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

/** Wait two animation frames so Fabric commits, Yoga lays out, and the UI thread paints. */
async function waitForPaint(): Promise<number> {
  await nextFrame();
  await nextFrame();
  return BenchNative.getMonotonicMs();
}

/**
 * Switch Appearance color scheme and await the OS change event that drives
 * react-native-css's colorScheme observable.
 */
function applyAppearanceColorScheme(theme: ThemeName): Promise<void> {
  return new Promise((resolve) => {
    if (Appearance.getColorScheme() === theme) {
      Appearance.setColorScheme(theme);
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
    Appearance.setColorScheme(theme);
  });
}

function expectedFor(css: "plain" | "tailwind", rem: number) {
  return css === "plain"
    ? { padding: 16, borderRadius: 16 }
    : { padding: 4 * 0.25 * rem, borderRadius: 1 * rem };
}

export interface BenchRunProgress {
  status: "idle" | "running" | "done" | "error";
  currentScenario: string;
  completed: number;
  total: number;
  failures: string[];
  summaryLines: string[];
  resultsPath?: string;
}

export interface BenchResultPayload {
  header: Record<string, unknown>;
  results: Record<string, unknown>[];
  failures: string[];
}

interface HostBridge {
  render: (el: ReactElement | null) => Promise<number>;
  lastItem0Style: () => Record<string, any> | undefined;
  clearItem0Style: () => void;
}

export function BenchRunner({
  config,
  onProgress,
}: {
  config: BenchRunConfig;
  onProgress: (progress: BenchRunProgress) => void;
}) {
  const [renderSlot, setRenderSlot] = useState<{
    id: number;
    el: ReactElement | null;
  }>({ id: 0, el: null });
  const commitResolverRef = useRef<((ts: number) => void) | null>(null);
  const item0StyleRef = useRef<Record<string, any> | undefined>(undefined);
  const startedRef = useRef(false);

  useLayoutEffect(() => {
    if (commitResolverRef.current) {
      const resolve = commitResolverRef.current;
      commitResolverRef.current = null;
      resolve(BenchNative.getMonotonicMs());
    }
  });

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;

    const bridge: HostBridge = {
      render: (el) =>
        new Promise<number>((resolve) => {
          commitResolverRef.current = resolve;
          // Wrap in a fresh object so consecutive render(null) calls never hit
          // React's Object.is state bailout and always trigger useLayoutEffect.
          setRenderSlot((prev) => ({ id: prev.id + 1, el }));
        }),
      lastItem0Style: () => item0StyleRef.current,
      clearItem0Style: () => {
        item0StyleRef.current = undefined;
      },
    };

    void runAllScenarios(config, bridge, item0StyleRef, onProgress);
  }, [config, onProgress]);

  return (
    <RNView style={styles.stage} pointerEvents="none">
      {renderSlot.el}
    </RNView>
  );
}

const styles = StyleSheet.create({
  stage: {
    flex: 1,
    width: "100%",
  },
});

function createDeviceLibrary(
  item0StyleRef: { current: Record<string, any> | undefined },
): BenchLibrary {
  const CaptureView = ({ style, ...rest }: any) => {
    item0StyleRef.current = StyleSheet.flatten(style) as
      | Record<string, any>
      | undefined;
    return <RNView {...rest} style={style} />;
  };
  const CapturePressable = ({ style, ...rest }: any) => {
    const resolved = typeof style === "function" ? style({ pressed: false }) : style;
    item0StyleRef.current = StyleSheet.flatten(resolved) as
      | Record<string, any>
      | undefined;
    return <RNPressable {...rest} style={style} />;
  };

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
    rem: 14,
    build: async () => "",
    instantiate: () => () => {},
    reset: () => {
      StyleCollection.styles.clear();
      StyleCollection.keyframes.clear();
      (nativeInternal as any).resetVariableRegistries?.();
    },
  };
}

async function runAllScenarios(
  config: BenchRunConfig,
  bridge: HostBridge,
  item0StyleRef: { current: Record<string, any> | undefined },
  onProgress: (progress: BenchRunProgress) => void,
) {
  const lib = createDeviceLibrary(item0StyleRef);
  const sheetData =
    config.css === "tailwind" ? compiledSheets.tailwind : compiledSheets.plain;
  const expected = expectedFor(config.css, lib.rem);
  const filterRe = config.filter ? new RegExp(config.filter) : null;

  const renderList = RENDER_SCENARIOS.filter(
    (s) => !filterRe || filterRe.test(s.name),
  );
  const themeList = THEME_SCENARIO_DEFS.filter(
    (s) => s.supported(lib) && (!filterRe || filterRe.test(s.name)),
  );
  const memNames = [
    ["memory, mounted tree (JS heap)", "styled"],
    ["memory, raw react-native (JS heap)", "raw"],
  ] as const;
  const memList =
    config.memRuns > 0
      ? memNames.filter(([n]) => !filterRe || filterRe.test(n))
      : [];

  const total = config.coldOnly
    ? 1
    : renderList.length + themeList.length + memList.length;
  let completed = 0;
  const results: Record<string, unknown>[] = [];
  const failures: string[] = [];
  const summaryLines: string[] = [];

  const gcAvailable = BenchNative.available;
  const useGc = config.gc && gcAvailable;
  const maybeGc = () => {
    if (useGc) BenchNative.collectGarbage();
  };
  const flushGc = () => {
    if (!gcAvailable) return false;
    BenchNative.collectGarbage();
    BenchNative.collectGarbage();
    return true;
  };

  const resetAndInject = () => {
    lib.reset();
    StyleCollection.inject(sheetData);
  };

  // Cold-start measurement: inject stylesheet once and measure first render.
  const tBeforeInject = BenchNative.getMonotonicMs();
  resetAndInject();
  const afterInjectMs =
    BenchNative.getMonotonicMs() - BenchNative.getProcessStartMs();
  const injectDurationMs = BenchNative.getMonotonicMs() - tBeforeInject;

  const header: Record<string, unknown> = {
    engine: "hermes",
    platform: Platform.OS,
    osVersion: String(Platform.Version),
    build: BenchNative.buildType,
    nitroAvailable: BenchNative.available,
    gc: useGc,
    css: config.css,
    items: config.items,
    runs: config.runs,
    warmup: config.warmup,
    round: config.round,
    runId: config.runId,
    ref: compiledSheets.ref ?? "unknown",
    bundleId: compiledSheets.bundleId ?? "unknown",
    thermalStart: BenchNative.getThermalState(),
    coldStart: {
      bundleEvalMs: round(BUNDLE_EVAL_MS),
      afterInjectMs: round(afterInjectMs),
      injectMs: round(injectDurationMs),
    },
  };

  const pushProgress = (currentScenario: string, status: BenchRunProgress["status"] = "running") => {
    onProgress({
      status,
      currentScenario,
      completed,
      total,
      failures: [...failures],
      summaryLines: [...summaryLines],
    });
  };

  try {
    // Cold-launch discard mode: mount once, paint, report coldStart, exit.
    if (config.coldOnly) {
      pushProgress("cold-launch warmup");
      await bridge.render(
        <BenchApp
          lib={lib}
          mode="styled"
          renderKey={0}
          tick={0}
          itemsCount={config.items}
        />,
      );
      const firstPaintMs =
        (await waitForPaint()) - BenchNative.getProcessStartMs();
      (header.coldStart as Record<string, unknown>).firstPaintMs =
        round(firstPaintMs);
      await bridge.render(null);
      await waitForPaint();
      completed = 1;
      await deliverResults(config, header, results, failures, (resultsPath) =>
        onProgress({
          status: "done",
          currentScenario: "cold-launch complete",
          completed,
          total,
          failures,
          summaryLines: [`cold firstPaint: ${round(firstPaintMs)} ms`],
          resultsPath,
        }),
      );
      return;
    }

    // 1. Render / mount / remount / targeted scenarios
    for (const scenario of renderList) {
      pushProgress(scenario.name);
      try {
        resetAndInject();
        await applyAppearanceColorScheme("light");
        bridge.clearItem0Style();

        const state: RunState = { renderKey: 0, tick: 0 };
        const makeEl = () => scenario.render(lib, state, config.items);

        await bridge.render(makeEl());
        await waitForPaint();
        await sleep(config.delayMs);

        const stepOnce = async (): Promise<{
          jsCommitMs: number;
          frameIdleMs: number;
        }> => {
          state.tick++;
          if (scenario.kind === "remount") state.renderKey++;

          if (scenario.kind === "mount") {
            maybeGc();
            const t0 = BenchNative.getMonotonicMs();
            await bridge.render(null);
            const tCommit = await bridge.render(makeEl());
            const tIdle = await waitForPaint();
            return { jsCommitMs: tCommit - t0, frameIdleMs: tIdle - t0 };
          }

          maybeGc();
          const t0 = BenchNative.getMonotonicMs();
          const tCommit = await bridge.render(makeEl());
          const tIdle = await waitForPaint();
          return { jsCommitMs: tCommit - t0, frameIdleMs: tIdle - t0 };
        };

        for (let i = 0; i < config.warmup; i++) {
          await stepOnce();
          await sleep(config.delayMs);
        }

        const jsCommits: number[] = [];
        const frameIdles: number[] = [];
        for (let i = 0; i < config.runs; i++) {
          const { jsCommitMs, frameIdleMs } = await stepOnce();
          jsCommits.push(jsCommitMs);
          frameIdles.push(frameIdleMs);
          await sleep(config.delayMs);
        }

        if (scenario.check) {
          const probed = bridge.lastItem0Style();
          scenario.check(probed ? [probed] : [], expected);
        }

        const frameStats = summarizeSamples(frameIdles);
        const jsStats = summarizeSamples(jsCommits);
        results.push({
          engine: "hermes",
          platform: Platform.OS,
          build: BenchNative.buildType,
          gc: useGc,
          mode: __DEV__ ? "development" : "production",
          lib: lib.name,
          scenario: scenario.name,
          section: "Suite",
          css: config.css,
          round: config.round,
          ...frameStats,
          jsCommitMedian: jsStats.median,
          jsCommitRuns: jsStats.runs,
        });
        summaryLines.push(
          `${scenario.name}: ${frameStats.median} ms (js ${jsStats.median} ms)`,
        );
      } catch (err: any) {
        failures.push(`${scenario.name}: ${err?.message ?? String(err)}`);
      } finally {
        await bridge.render(null);
        await waitForPaint();
        await sleep(config.delayMs);
        completed++;
      }
    }

    // 2. Theme-change scenarios
    for (const def of themeList) {
      pushProgress(def.name);
      try {
        resetAndInject();
        await applyAppearanceColorScheme("light");
        bridge.clearItem0Style();

        const body = (
          <BenchBody
            lib={lib}
            mode="styled"
            renderKey={0}
            tick={0}
            itemsCount={config.items}
            darkUtilities={def.mechanism === "dark-utilities"}
          />
        );

        const renderRoot = (theme: ThemeName) => {
          if (
            def.mechanism === "root-media" ||
            def.mechanism === "dark-utilities"
          ) {
            return <lib.View className={CLASSES.root}>{body}</lib.View>;
          }
          if (def.mechanism === "vars-provider") {
            return (
              <lib.ThemedView className={CLASSES.root} theme={theme}>
                {body}
              </lib.ThemedView>
            );
          }
          const Provider = lib.VariableProvider!;
          return (
            <Provider className={CLASSES.root} theme={theme}>
              {body}
            </Provider>
          );
        };

        await bridge.render(renderRoot("light"));
        await waitForPaint();
        await sleep(config.delayMs);

        // Confirm light resolved before switching.
        const initialProbed = bridge.lastItem0Style();
        assertThemedStyles(initialProbed ? [initialProbed] : [], expected, "light");

        let current: ThemeName = "light";
        let checkedDark = false;

        const stepTheme = async (): Promise<{
          jsCommitMs: number;
          frameIdleMs: number;
        }> => {
          current = current === "light" ? "dark" : "light";
          maybeGc();
          const t0 = BenchNative.getMonotonicMs();
          let tCommit: number;
          let tIdle: number;

          if (
            def.mechanism === "root-media" ||
            def.mechanism === "dark-utilities"
          ) {
            await applyAppearanceColorScheme(current);
            // Match the 2-frame paint window used by provider-driven updates.
            await nextFrame();
            tCommit = BenchNative.getMonotonicMs();
            await nextFrame();
            tIdle = BenchNative.getMonotonicMs();
          } else {
            tCommit = await bridge.render(renderRoot(current));
            tIdle = await waitForPaint();
          }

          if (!checkedDark && current === "dark") {
            checkedDark = true;
            const probed = bridge.lastItem0Style();
            assertThemedStyles(probed ? [probed] : [], expected, "dark");
          }

          return { jsCommitMs: tCommit - t0, frameIdleMs: tIdle - t0 };
        };

        for (let i = 0; i < config.warmup; i++) {
          await stepTheme();
          await sleep(config.delayMs);
        }

        const jsCommits: number[] = [];
        const frameIdles: number[] = [];
        for (let i = 0; i < config.runs; i++) {
          const { jsCommitMs, frameIdleMs } = await stepTheme();
          jsCommits.push(jsCommitMs);
          frameIdles.push(frameIdleMs);
          await sleep(config.delayMs);
        }

        const finalProbed = bridge.lastItem0Style();
        assertThemedStyles(finalProbed ? [finalProbed] : [], expected, current);

        const frameStats = summarizeSamples(frameIdles);
        const jsStats = summarizeSamples(jsCommits);
        results.push({
          engine: "hermes",
          platform: Platform.OS,
          build: BenchNative.buildType,
          gc: useGc,
          mode: __DEV__ ? "development" : "production",
          lib: lib.name,
          scenario: def.name,
          section: "Suite",
          css: config.css,
          round: config.round,
          ...frameStats,
          jsCommitMedian: jsStats.median,
          jsCommitRuns: jsStats.runs,
        });
        summaryLines.push(
          `${def.name}: ${frameStats.median} ms (js ${jsStats.median} ms)`,
        );
      } catch (err: any) {
        failures.push(`${def.name}: ${err?.message ?? String(err)}`);
      } finally {
        await applyAppearanceColorScheme("light");
        await bridge.render(null);
        await waitForPaint();
        await sleep(config.delayMs);
        completed++;
      }
    }

    // 3. Memory pass (JS heap via js_allocatedBytes + OS footprint via BenchNative / host dumpsys)
    for (const [name, mode] of memList) {
      pushProgress(name);
      try {
        const jsDeltas: number[] = [];
        const jsTotals: number[] = [];
        const jsRetained: number[] = [];
        const osFootprints: number[] = [];
        const osPeaks: number[] = [];
        let gcOk = false;

        for (let run = 0; run < config.memRuns; run++) {
          resetAndInject();
          await applyAppearanceColorScheme("light");
          bridge.clearItem0Style();
          gcOk = flushGc();
          await sleep(100);
          const jsBefore = jsHeapBytes() ?? 0;

          let renderKey = 0;
          await bridge.render(
            <BenchApp
              lib={lib}
              mode={mode}
              renderKey={renderKey}
              tick={0}
              itemsCount={config.items}
            />,
          );
          await waitForPaint();

          for (let i = 0; i < config.warmup; i++) {
            renderKey++;
            await bridge.render(
              <BenchApp
                lib={lib}
                mode={mode}
                renderKey={renderKey}
                tick={i + 1}
                itemsCount={config.items}
              />,
            );
            await waitForPaint();
          }

          if (mode === "styled") {
            const probed = bridge.lastItem0Style();
            assertThemedStyles(probed ? [probed] : [], expected, "light");
          }

          flushGc();
          await sleep(200);
          const jsMounted = jsHeapBytes() ?? 0;
          const osMem = BenchNative.getProcessMemory();

          // On the last pass of the styled tree, let the host capture Android
          // `dumpsys meminfo` while all 2,003 views remain mounted & GC'd.
          if (
            config.collectorUrl &&
            mode === "styled" &&
            run === config.memRuns - 1
          ) {
            await fetch(`${config.collectorUrl}/memory-ready`, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ scenario: name, run }),
            }).catch(() => {});
          }

          await bridge.render(null);
          await waitForPaint();
          flushGc();
          await sleep(100);
          const jsAfterUnmount = jsHeapBytes() ?? 0;

          jsDeltas.push(Math.max(0, (jsMounted - jsBefore) / MIB));
          jsTotals.push(jsMounted / MIB);
          jsRetained.push((jsAfterUnmount - jsBefore) / MIB);
          if (osMem && osMem.osFootprintBytes > 0) {
            osFootprints.push(osMem.osFootprintBytes / MIB);
          }
          if (osMem && osMem.osPeakFootprintBytes > 0) {
            osPeaks.push(osMem.osPeakFootprintBytes / MIB);
          }
        }

        const stats = summarizeSamples(jsDeltas);
        const totalStats = summarizeSamples(jsTotals);
        const retainedStats = summarizeSamples(jsRetained);
        const osStats = osFootprints.length
          ? summarizeSamples(osFootprints)
          : null;
        const peakStats = osPeaks.length ? summarizeSamples(osPeaks) : null;

        results.push({
          engine: "hermes",
          platform: Platform.OS,
          build: BenchNative.buildType,
          gc: gcOk,
          mode: __DEV__ ? "development" : "production",
          lib: lib.name,
          scenario: name,
          section: "Memory",
          unit: "MiB",
          css: config.css,
          round: config.round,
          ...stats,
          totalMiB: round(totalStats.median),
          retainedAfterUnmountMiB: round(retainedStats.median),
          ...(osStats ? { osFootprintMiB: round(osStats.median) } : {}),
          ...(peakStats ? { osPeakFootprintMiB: round(peakStats.median) } : {}),
        });
        summaryLines.push(
          `${name}: ${stats.median} MiB JS` +
            (osStats ? ` / ${osStats.median} MiB OS` : ""),
        );
      } catch (err: any) {
        failures.push(`${name}: ${err?.message ?? String(err)}`);
      } finally {
        await bridge.render(null);
        await waitForPaint();
        completed++;
      }
    }

    header.thermalEnd = BenchNative.getThermalState();
    await deliverResults(config, header, results, failures, (resultsPath) =>
      onProgress({
        status: failures.length ? "error" : "done",
        currentScenario: failures.length ? "Completed with failures" : "Done",
        completed,
        total,
        failures,
        summaryLines,
        resultsPath,
      }),
    );
  } catch (err: any) {
    failures.push(`runner: ${err?.message ?? String(err)}`);
    header.thermalEnd = BenchNative.getThermalState();
    await deliverResults(config, header, results, failures, (resultsPath) =>
      onProgress({
        status: "error",
        currentScenario: String(err?.message ?? err),
        completed,
        total,
        failures,
        summaryLines,
        resultsPath,
      }),
    );
  }
}

async function deliverResults(
  config: BenchRunConfig,
  header: Record<string, unknown>,
  results: Record<string, unknown>[],
  failures: string[],
  onDone: (resultsPath?: string) => void,
) {
  const payload: BenchResultPayload = { header, results, failures };
  const jsonl =
    [
      JSON.stringify({ type: "header", ...header }),
      ...results.map((r) => JSON.stringify({ type: "bench", ...r })),
      JSON.stringify({ type: "done", failures }),
    ].join("\n") + "\n";

  // 1. Always write the Release-safe fallback file first (pullable via adb/devicectl).
  let resultsPath: string | undefined;
  try {
    if (BenchNative.available) {
      resultsPath = BenchNative.writeResultsFile("bench.jsonl", jsonl);
    }
  } catch {
    // Best-effort; HTTP POST below is primary.
  }

  // 2. Single-shot HTTP POST after all timed scenarios and memory reads finish.
  if (config.collectorUrl) {
    try {
      await fetch(`${config.collectorUrl}/results`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
    } catch {
      // Host driver falls back to pulling bench.jsonl if POST didn't arrive.
    }
  }

  onDone(resultsPath);
}
