import { Linking, Platform, Settings } from "react-native";

export interface BenchRunConfig {
  css: "plain" | "tailwind";
  runs: number;
  warmup: number;
  memRuns: number;
  items: number;
  filter: string;
  gc: boolean;
  delayMs: number;
  /** Optional HTTP collector URL (e.g. http://127.0.0.1:43210). */
  collectorUrl: string | null;
  /** Optional round label echoed back to the host. */
  round: number;
  /** Unique per-launch identifier echoed in header to reject stale fallback files. */
  runId: string;
  /** When true, exit/finish after first mount (cold-launch discard pass). */
  coldOnly: boolean;
}

const DEFAULTS: BenchRunConfig = {
  css: "plain",
  runs: 10,
  warmup: 3,
  memRuns: 3,
  items: 1000,
  filter: "",
  gc: true,
  delayMs: 50,
  collectorUrl: null,
  round: 0,
  runId: "",
  coldOnly: false,
};

function parseQuery(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  const qIndex = raw.indexOf("?");
  const query = qIndex >= 0 ? raw.slice(qIndex + 1) : raw;
  for (const part of query.split("&")) {
    if (!part) continue;
    const eq = part.indexOf("=");
    if (eq < 0) {
      out[decodeURIComponent(part)] = "1";
    } else {
      out[decodeURIComponent(part.slice(0, eq))] = decodeURIComponent(
        part.slice(eq + 1),
      );
    }
  }
  return out;
}

function applyParams(
  base: BenchRunConfig,
  params: Record<string, string>,
): BenchRunConfig {
  const next = { ...base };
  if (params.css === "plain" || params.css === "tailwind") {
    next.css = params.css;
  }
  if (params.runs) next.runs = Math.max(1, Number(params.runs) || base.runs);
  if (params.warmup !== undefined) {
    const n = Number(params.warmup);
    if (!Number.isNaN(n) && n >= 0) next.warmup = n;
  }
  if (params.memRuns !== undefined) {
    const n = Number(params.memRuns);
    if (!Number.isNaN(n) && n >= 0) next.memRuns = n;
  }
  if (params.items) {
    next.items = Math.max(1, Number(params.items) || base.items);
  }
  if (params.filter !== undefined) next.filter = params.filter;
  if (params.gc !== undefined) {
    next.gc = params.gc !== "0" && params.gc !== "false";
  }
  if (params.delayMs !== undefined) {
    const n = Number(params.delayMs);
    if (!Number.isNaN(n) && n >= 0) next.delayMs = n;
  }
  if (params.collector) next.collectorUrl = params.collector;
  if (params.port) {
    const host = params.host || "127.0.0.1";
    next.collectorUrl = `http://${host}:${params.port}`;
  }
  if (params.round !== undefined) {
    const n = Number(params.round);
    if (!Number.isNaN(n)) next.round = n;
  }
  if (params.runId !== undefined) next.runId = params.runId;
  if (params.coldOnly !== undefined) {
    next.coldOnly = params.coldOnly === "1" || params.coldOnly === "true";
  }
  return next;
}

/**
 * Read benchmark configuration from:
 * - iOS launch argument `-benchmarkConfig "<query string>"` (NSUserDefaults via Settings.get)
 * - Android explicit VIEW intent `rncssbench://run?runs=10&...` (Linking.getInitialURL)
 */
export async function readBenchConfig(): Promise<BenchRunConfig> {
  if (Platform.OS === "ios") {
    const fromSettings = Settings.get("benchmarkConfig");
    if (typeof fromSettings === "string" && fromSettings.length > 0) {
      return applyParams(DEFAULTS, parseQuery(fromSettings));
    }
  }
  const url = await Linking.getInitialURL().catch(() => null);
  if (url && url.startsWith("rncssbench://")) {
    return applyParams(DEFAULTS, parseQuery(url));
  }
  return DEFAULTS;
}
