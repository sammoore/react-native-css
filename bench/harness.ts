/* eslint-disable */
/**
 * Timing, reporting and opt-in CPU profiling shared by the *.bench.tsx files.
 *
 * Environment variables:
 * - BENCH_RUNS / BENCH_WARMUP: timed and warmup iterations (default 10 / 3)
 * - BENCH_PROFILE: a directory; when set, each suite records an extra pass of
 *   its headline scenario under the V8 profiler and writes a .cpuprofile there.
 *   Profiling runs separately from the timed runs so it never skews them.
 * - NODE_ENV=production: run against production React builds (see
 *   .config/bench.jest.config.cjs). Dev React adds substantial overhead of
 *   its own, which understates how much of the cost is the library's.
 */
import { appendFileSync, writeFileSync } from "fs";
import { Session } from "inspector";
import { basename, join } from "path";

import * as TestRenderer from "react-test-renderer";

export const MODE =
  process.env.NODE_ENV === "production" ? "production" : "development";

/**
 * Production React does not export act(). In production mode the bench config
 * maps `scheduler` to the mock scheduler, so flushing it commits renders and
 * runs effects synchronously instead.
 */
const Scheduler = (TestRenderer as any)._Scheduler;
export const act: (fn: () => void) => void =
  (TestRenderer as any).act ??
  ((fn: () => void) => {
    fn();
    Scheduler.unstable_flushAllWithoutAsserting();
  });

if (MODE === "development") {
  // Tell React this environment supports act(), as Testing Library does.
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
}

export const create = TestRenderer.create;
export type Renderer = TestRenderer.ReactTestRenderer;

export const RUNS = Number(process.env.BENCH_RUNS ?? 10);
export const WARMUP_RUNS = Number(process.env.BENCH_WARMUP ?? 3);
export const PROFILE_DIR = process.env.BENCH_PROFILE;

export interface Stats {
  runs: number[];
  min: number;
  median: number;
  mean: number;
  max: number;
}

const round = (n: number) => Math.round(n * 100) / 100;

/** Run a full garbage collection if the runtime exposes gc() (--expose-gc). */
export function collectGarbage(): boolean {
  const gc = (globalThis as { gc?: () => void }).gc;
  if (typeof gc !== "function") return false;
  gc();
  return true;
}

/** Current JS heap size in bytes, or undefined if the engine doesn't report it. */
export function heapUsedBytes(): number | undefined {
  const h = (
    globalThis as {
      HermesInternal?: {
        getInstrumentedStats?: () => {
          js_allocatedBytes?: number;
          js_heapSize?: number;
        };
      };
    }
  ).HermesInternal;
  if (typeof h?.getInstrumentedStats === "function") {
    const stats = h.getInstrumentedStats();
    const size = stats?.js_allocatedBytes ?? stats?.js_heapSize;
    if (typeof size === "number") return size;
  }
  if (typeof process?.memoryUsage === "function") {
    return process.memoryUsage().heapUsed;
  }
  return undefined;
}

export function summarizeSamples(samples: number[]): Stats {
  const sorted = [...samples].sort((a, b) => a - b);
  return {
    runs: samples.map(round),
    min: round(sorted[0] ?? NaN),
    median: round(sorted[Math.floor(sorted.length / 2)] ?? NaN),
    mean: round(samples.reduce((a, b) => a + b, 0) / samples.length),
    max: round(sorted[sorted.length - 1] ?? NaN),
  } satisfies Stats;
}

/**
 * Milliseconds from a high-resolution clock. React Native's jest setup
 * replaces performance.now() with a millisecond-resolution clock, which is too
 * coarse for short scenarios.
 */
const now = () => Number(process.hrtime.bigint()) / 1e6;

/**
 * Time `fn` over `runs` iterations after `warmup` untimed ones. `prepare`, if
 * given, runs untimed before every iteration (e.g. to build fresh input).
 */
export function measure(
  fn: () => void,
  runs = RUNS,
  warmup = WARMUP_RUNS,
  prepare?: () => void,
) {
  for (let i = 0; i < warmup; i++) {
    prepare?.();
    fn();
  }
  const times: number[] = [];
  for (let i = 0; i < runs; i++) {
    prepare?.();
    const start = now();
    fn();
    times.push(now() - start);
  }
  return summarizeSamples(times);
}

/**
 * Record one scenario's result. Every result is appended to
 * BENCH_RESULTS_FILE (set by the bench config), from which a summary is
 * printed when the run finishes (see summary.cjs). When summaries are off,
 * e.g. when output is piped, each result is also logged as a `BENCH {...}`
 * JSON line, so results are easy to grep and diff.
 */
export function report(
  lib: string,
  scenario: string,
  stats: Stats,
  extra?: Record<string, unknown>,
) {
  record({ lib, scenario, ...stats, ...extra });
}

/**
 * Record that a library was skipped and why. jest doesn't show the names of
 * skipped tests when a whole file is skipped, so the summary lists them.
 */
export function reportSkipped(lib: string, reason: string) {
  record({ lib, skipped: reason });
}

function record(fields: Record<string, unknown>) {
  const result = {
    file: basename(expect.getState().testPath ?? ""),
    mode: MODE,
    ...fields,
  };
  if (process.env.BENCH_RESULTS_FILE) {
    appendFileSync(
      process.env.BENCH_RESULTS_FILE,
      `${JSON.stringify(result)}\n`,
    );
  }
  if (process.env.BENCH_SUMMARY !== "1") {
    console.log(`BENCH ${JSON.stringify(result)}`);
  }
}

export async function profile(name: string, fn: () => void) {
  if (!PROFILE_DIR) return;
  const session = new Session();
  session.connect();
  const post = (method: string, params?: object) =>
    new Promise<any>((resolve, reject) =>
      session.post(method, params, (err, res) =>
        err ? reject(err) : resolve(res),
      ),
    );
  await post("Profiler.enable");
  await post("Profiler.setSamplingInterval", { interval: 100 });
  await post("Profiler.start");
  fn();
  const { profile } = await post("Profiler.stop");
  session.disconnect();
  const path = join(PROFILE_DIR, `${name}-${MODE}.cpuprofile`);
  writeFileSync(path, JSON.stringify(profile));
  console.log(`BENCH profile written to ${path}`);
}
