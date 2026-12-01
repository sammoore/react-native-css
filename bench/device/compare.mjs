/* eslint-disable */
/**
 * Commit-to-commit on-device comparison driver.
 *
 * Builds the native host app ONCE, compiles `override.hbc` once for `<base>`
 * and `<head>` (using each ref's own compiler and runtime), then alternates
 * `base, head, head, base, ...` across `--rounds N` on a physical device with
 * thermal cooldown and control-drift rejection (`remount, raw react-native`).
 *
 * Usage:
 *   node bench/device/compare.mjs <base-ref> <head-ref> --platform ios|android
 *     [--device <id>] [--rounds 4] [--css plain|tailwind] [--runs 10]
 *     [--warmup 3] [--items 1000] [--filter <re>] [--tolerance 0.15]
 *     [--attempts 3] [--max-temp 38] [--rebuild] [--allow-simulator] [--json]
 */
import { parseArgs } from "node:util";

import { buildDeviceBundle } from "./bundle.mjs";
import { runDeviceBench } from "./run.mjs";

const { values: args, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    platform: { type: "string" },
    device: { type: "string" },
    rounds: { type: "string", default: "4" },
    css: { type: "string", default: "plain" },
    runs: { type: "string", default: "10" },
    warmup: { type: "string", default: "3" },
    "mem-runs": { type: "string", default: "3" },
    items: { type: "string", default: "1000" },
    filter: { type: "string", default: "" },
    gc: { type: "string", default: "1" },
    tolerance: { type: "string", default: "0.15" },
    attempts: { type: "string", default: "3" },
    "max-temp": { type: "string", default: "38" },
    timeout: { type: "string", default: "300" },
    rebuild: { type: "boolean", default: false },
    "allow-simulator": { type: "boolean", default: false },
    json: { type: "boolean", default: false },
  },
});

const [baseRef, headRef] = positionals;
if (!baseRef || !headRef || !args.platform) {
  console.error(
    "usage: compare.mjs <base-ref> <head-ref> --platform ios|android [--rounds 4] [--css plain|tailwind]",
  );
  process.exit(2);
}

const rounds = Number(args.rounds);
const items = Number(args.items);
const runs = Number(args.runs);
const warmup = Number(args.warmup);
const memRuns = Number(args["mem-runs"]);
const tolerance = Number(args.tolerance);
const maxAttempts = Number(args.attempts);
const gc = args.gc !== "0" && args.gc !== "false";

const median = (xs) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// Build both refs' override.hbc bundles up front.
const builds = [
  await buildDeviceBundle({ platform: args.platform, ref: baseRef, items, runs, warmup }),
  await buildDeviceBundle({ platform: args.platform, ref: headRef, items, runs, warmup }),
];

/** Pooled samples per ref sha */
const pooled = {
  [builds[0].sha]: { frame: {}, jsCommit: {}, osMem: {} },
  [builds[1].sha]: { frame: {}, jsCommit: {}, osMem: {} },
};
const units = {};
let controlBaseline = null;
let installed = false;
const rejectedRounds = [];

for (let round = 0; round < rounds; round++) {
  const order = round % 2 ? [builds[1], builds[0]] : [builds[0], builds[1]];

  for (const build of order) {
    let accepted = null;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      process.stderr.write(
        `[compare] round ${round + 1}/${rounds} ${build.ref} (${build.sha}) attempt ${attempt}/${maxAttempts}\n`,
      );
      const out = await runDeviceBench({
        platform: args.platform,
        device: args.device,
        ref: build.ref,
        css: args.css,
        runs,
        warmup,
        memRuns,
        items,
        filter: args.filter,
        gc,
        maxTemp: Number(args["max-temp"]),
        timeoutSec: Number(args.timeout),
        round: round + 1,
        bundlePath: build.hbcPath,
        skipInstall: installed,
        rebuild: !installed && args.rebuild,
        allowSimulator: args["allow-simulator"],
      });
      installed = true;

      if (out.failures.length > 0) {
        throw Object.assign(
          new Error(
            `${build.ref} failed scenarios: ${out.failures.join("; ")}`,
          ),
          { exitCode: 1 },
        );
      }

      // Control-drift gate on `remount, raw react-native` (if present).
      const ctrl = out.results.find(
        (r) => r.scenario === "remount, raw react-native",
      );
      if (ctrl && typeof ctrl.median === "number") {
        if (controlBaseline === null) {
          controlBaseline = ctrl.median;
        } else {
          const drift = Math.abs(ctrl.median - controlBaseline) / controlBaseline;
          if (drift > tolerance) {
            const msg = `round ${round + 1} ${build.ref} attempt ${attempt}: control ${ctrl.median} ms drifted ${(drift * 100).toFixed(1)}% from baseline ${controlBaseline} ms`;
            process.stderr.write(`[compare] REJECTED (${msg})\n`);
            rejectedRounds.push(msg);
            if (attempt < maxAttempts) {
              await new Promise((r) => setTimeout(r, 15_000));
              continue;
            }
          }
        }
      }

      accepted = out;
      break;
    }

    if (!accepted) continue;
    const bucket = pooled[build.sha];
    for (const r of accepted.results) {
      units[r.scenario] ??= r.unit ?? "ms";
      (bucket.frame[r.scenario] ??= []).push(...r.runs);
      if (Array.isArray(r.jsCommitRuns)) {
        (bucket.jsCommit[r.scenario] ??= []).push(...r.jsCommitRuns);
      }
      const osVal = r.osPssMiB ?? r.osFootprintMiB;
      if (typeof osVal === "number") {
        (bucket.osMem[r.scenario] ??= []).push(osVal);
      }
    }
  }
}

const [base, head] = builds;
const scenarios = Object.keys(pooled[base.sha].frame);
const table = scenarios.map((scenario) => {
  const unit = units[scenario] ?? "ms";
  const baseFrame = median(pooled[base.sha].frame[scenario] ?? []);
  const headFrame = median(pooled[head.sha].frame[scenario] ?? []);
  const row = {
    scenario,
    unit,
    frame: {
      base: baseFrame,
      head: headFrame,
      change: baseFrame === 0 ? 0 : headFrame / baseFrame - 1,
    },
  };
  const bJs = pooled[base.sha].jsCommit[scenario];
  const hJs = pooled[head.sha].jsCommit[scenario];
  if (bJs?.length && hJs?.length) {
    const a = median(bJs);
    const b = median(hJs);
    row.jsCommit = { base: a, head: b, change: a === 0 ? 0 : b / a - 1 };
  }
  const bOs = pooled[base.sha].osMem[scenario];
  const hOs = pooled[head.sha].osMem[scenario];
  if (bOs?.length && hOs?.length) {
    const a = median(bOs);
    const b = median(hOs);
    row.osMemMiB = { base: a, head: b, change: a === 0 ? 0 : b / a - 1 };
  }
  return row;
});

if (args.json) {
  console.log(
    JSON.stringify(
      {
        platform: args.platform,
        css: args.css,
        rounds,
        controlBaselineMs: controlBaseline,
        rejectedRounds,
        base: { ref: base.ref, sha: base.sha, md5: base.md5 },
        head: { ref: head.ref, sha: head.sha, md5: head.md5 },
        table,
      },
      null,
      2,
    ),
  );
} else {
  const pct = (x) => `${x >= 0 ? "+" : ""}${(x * 100).toFixed(1)}%`;
  const val = (x) => (Number.isNaN(x) ? "    -" : x.toFixed(1).padStart(7));
  console.log(
    `\n${args.platform} (${args.css} CSS): ${base.sha} (${base.ref}) → ${head.sha} (${head.ref}), ` +
      `median of ${rounds} rounds pooled (control baseline ${controlBaseline ?? "-"} ms)\n`,
  );
  console.log(
    [
      "scenario".padEnd(42),
      "frame base".padStart(11),
      "head".padStart(7),
      "Δ".padStart(8),
      "js base".padStart(10),
      "head".padStart(7),
      "Δ".padStart(8),
    ].join(" "),
  );
  for (const row of table) {
    const label =
      row.unit === "ms" ? row.scenario : `${row.scenario} [${row.unit}]`;
    const cells = [
      label.padEnd(42),
      val(row.frame.base).padStart(11),
      val(row.frame.head),
      pct(row.frame.change).padStart(8),
    ];
    if (row.jsCommit) {
      cells.push(
        val(row.jsCommit.base).padStart(10),
        val(row.jsCommit.head),
        pct(row.jsCommit.change).padStart(8),
      );
    } else if (row.osMemMiB) {
      cells.push(
        `${val(row.osMemMiB.base)} OS`.padStart(10),
        val(row.osMemMiB.head),
        pct(row.osMemMiB.change).padStart(8),
      );
    }
    console.log(cells.join(" "));
  }
  if (rejectedRounds.length) {
    console.log(`\nRejected rounds: ${rejectedRounds.length}`);
  }
}
