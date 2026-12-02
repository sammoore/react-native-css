/* eslint-disable */
/**
 * Multi-ref / multi-library on-device comparison driver.
 *
 * Builds the native host app ONCE, compiles `override.hbc` once per target
 * (using each target's own compiler and runtime), then alternates order across
 * `--rounds N` on a physical device with thermal cooldown and control-drift
 * rejection (`remount, raw react-native`).
 *
 * Target specs can be:
 * - Two git refs (defaults to `--lib nw5`):
 *     node bench/device/compare.mjs bench HEAD --platform ios --rounds 4
 * - Two or more libraries (e.g., `nw4`, `nw5`, or `--libs nw5,nw4`):
 *     BENCH_NW4_INTEROP=/path/to/react-native-css-interop \
 *       node bench/device/compare.mjs nw4 nw5 --platform ios --rounds 4
 * - Mixed `lib:ref` specs:
 *     node bench/device/compare.mjs nw4:WORKTREE nw5:bench nw5:HEAD --platform ios
 */
import { parseArgs } from "node:util";

import { AVAILABLE_LIBS, buildDeviceBundle } from "./bundle.mjs";
import { runDeviceBench } from "./run.mjs";

const { values: args, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    platform: { type: "string" },
    device: { type: "string" },
    lib: { type: "string", default: "nw5" },
    libs: { type: "string" },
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
    "skip-install": { type: "boolean", default: false },
    "skip-cold-discard": { type: "boolean", default: false },
    rebuild: { type: "boolean", default: false },
    "allow-simulator": { type: "boolean", default: false },
    json: { type: "boolean", default: false },
  },
});

const knownLibs = new Set(AVAILABLE_LIBS);

function parseTarget(spec) {
  if (knownLibs.has(spec)) {
    return { lib: spec, ref: "WORKTREE", label: spec };
  }
  const colon = spec.indexOf(":");
  if (colon > 0) {
    const maybeLib = spec.slice(0, colon);
    const ref = spec.slice(colon + 1) || "WORKTREE";
    if (knownLibs.has(maybeLib)) {
      return {
        lib: maybeLib,
        ref,
        label: ref === "WORKTREE" ? maybeLib : `${maybeLib}@${ref}`,
      };
    }
  }
  return { lib: args.lib, ref: spec, label: spec };
}

const rawTargets = args.libs
  ? args.libs
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
  : positionals;

if (rawTargets.length < 2 || !args.platform) {
  console.error(
    "usage: compare.mjs <target1> <target2> [target3 ...] --platform ios|android\n" +
      "   or: compare.mjs --libs nw5,nw4 --platform ios|android [--rounds 4] [--css plain|tailwind]",
  );
  process.exit(2);
}

const targets = rawTargets.map(parseTarget);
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

// Build every target's override.hbc up front.
const builds = [];
for (let i = 0; i < targets.length; i++) {
  const t = targets[i];
  const meta = await buildDeviceBundle({
    platform: args.platform,
    lib: t.lib,
    ref: t.ref,
    items,
    runs,
    warmup,
  });
  builds.push({
    ...meta,
    key: `${i}:${meta.lib}:${meta.sha}`,
    label: t.label,
  });
}

const pooled = Object.fromEntries(
  builds.map((b) => [b.key, { frame: {}, jsCommit: {}, osMem: {} }]),
);
const scenarioOrder = [];
const seenScenarios = new Set();
const units = {};
let controlBaseline = null;
let installed = args["skip-install"];
const rejectedRounds = [];

for (let round = 0; round < rounds; round++) {
  // Reverse target order on odd rounds (AB / BA for 2, ABC / CBA for 3+).
  const order = round % 2 ? [...builds].reverse() : builds;

  for (const build of order) {
    let accepted = null;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      process.stderr.write(
        `[compare] round ${round + 1}/${rounds} ${build.label} (${build.lib}/${build.sha}) attempt ${attempt}/${maxAttempts}\n`,
      );
      const out = await runDeviceBench({
        platform: args.platform,
        device: args.device,
        lib: build.lib,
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
        skipColdDiscard: args["skip-cold-discard"],
        rebuild: !installed && args.rebuild,
        allowSimulator: args["allow-simulator"],
      });
      installed = true;

      if (out.failures.length > 0) {
        throw Object.assign(
          new Error(
            `${build.label} failed scenarios: ${out.failures.join("; ")}`,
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
          const drift =
            Math.abs(ctrl.median - controlBaseline) / controlBaseline;
          if (drift > tolerance) {
            const msg = `round ${round + 1} ${build.label} attempt ${attempt}: control ${ctrl.median} ms drifted ${(drift * 100).toFixed(1)}% from baseline ${controlBaseline} ms`;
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
    const bucket = pooled[build.key];
    for (const r of accepted.results) {
      if (!seenScenarios.has(r.scenario)) {
        seenScenarios.add(r.scenario);
        scenarioOrder.push(r.scenario);
      }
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

const pct = (x) =>
  Number.isNaN(x) ? "       -" : `${x >= 0 ? "+" : ""}${(x * 100).toFixed(1)}%`;
const val = (x) => (Number.isNaN(x) ? "      -" : x.toFixed(1).padStart(7));

if (builds.length === 2) {
  const [base, head] = builds;
  const table = scenarioOrder.map((scenario) => {
    const unit = units[scenario] ?? "ms";
    const baseFrame = median(pooled[base.key].frame[scenario] ?? []);
    const headFrame = median(pooled[head.key].frame[scenario] ?? []);
    const row = {
      scenario,
      unit,
      frame: {
        base: baseFrame,
        head: headFrame,
        change:
          Number.isNaN(baseFrame) || Number.isNaN(headFrame) || baseFrame === 0
            ? NaN
            : headFrame / baseFrame - 1,
      },
    };
    const bJs = pooled[base.key].jsCommit[scenario] ?? [];
    const hJs = pooled[head.key].jsCommit[scenario] ?? [];
    if (bJs.length || hJs.length) {
      const a = median(bJs);
      const b = median(hJs);
      row.jsCommit = {
        base: a,
        head: b,
        change: Number.isNaN(a) || Number.isNaN(b) || a === 0 ? NaN : b / a - 1,
      };
    }
    const bOs = pooled[base.key].osMem[scenario] ?? [];
    const hOs = pooled[head.key].osMem[scenario] ?? [];
    if (bOs.length || hOs.length) {
      const a = median(bOs);
      const b = median(hOs);
      row.osMemMiB = {
        base: a,
        head: b,
        change: Number.isNaN(a) || Number.isNaN(b) || a === 0 ? NaN : b / a - 1,
      };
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
          base: { label: base.label, lib: base.lib, ref: base.ref, sha: base.sha, md5: base.md5 },
          head: { label: head.label, lib: head.lib, ref: head.ref, sha: head.sha, md5: head.md5 },
          table,
        },
        null,
        2,
      ),
    );
  } else {
    console.log(
      `\n${args.platform} (${args.css} CSS): ${base.label} (${base.sha}) → ${head.label} (${head.sha}), ` +
        `median of ${rounds} rounds pooled (control baseline ${controlBaseline ?? "-"} ms)\n`,
    );
    console.log(
      [
        "scenario".padEnd(42),
        `frame ${base.label}`.slice(0, 12).padStart(12),
        head.label.slice(0, 8).padStart(8),
        "Δ".padStart(8),
        `js ${base.label}`.slice(0, 11).padStart(11),
        head.label.slice(0, 8).padStart(8),
        "Δ".padStart(8),
      ].join(" "),
    );
    for (const row of table) {
      const label =
        row.unit === "ms" ? row.scenario : `${row.scenario} [${row.unit}]`;
      const cells = [
        label.padEnd(42),
        val(row.frame.base).padStart(12),
        val(row.frame.head).padStart(8),
        pct(row.frame.change).padStart(8),
      ];
      if (row.jsCommit) {
        cells.push(
          val(row.jsCommit.base).padStart(11),
          val(row.jsCommit.head).padStart(8),
          pct(row.jsCommit.change).padStart(8),
        );
      } else if (row.osMemMiB) {
        cells.push(
          `${val(row.osMemMiB.base)} OS`.padStart(11),
          val(row.osMemMiB.head).padStart(8),
          pct(row.osMemMiB.change).padStart(8),
        );
      }
      console.log(cells.join(" "));
    }
    if (rejectedRounds.length) {
      console.log(`\nRejected rounds: ${rejectedRounds.length}`);
    }
  }
} else {
  // 3+ targets: multi-column matrix (frame + jsCommit / OS memory)
  const table = scenarioOrder.map((scenario) => {
    const unit = units[scenario] ?? "ms";
    const entry = { scenario, unit, frame: {}, jsCommit: {}, osMemMiB: {} };
    for (const b of builds) {
      entry.frame[b.label] = median(pooled[b.key].frame[scenario] ?? []);
      const js = pooled[b.key].jsCommit[scenario] ?? [];
      if (js.length) entry.jsCommit[b.label] = median(js);
      const os = pooled[b.key].osMem[scenario] ?? [];
      if (os.length) entry.osMemMiB[b.label] = median(os);
    }
    return entry;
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
          targets: builds.map((b) => ({
            label: b.label,
            lib: b.lib,
            ref: b.ref,
            sha: b.sha,
            md5: b.md5,
          })),
          table,
        },
        null,
        2,
      ),
    );
  } else {
    const colW = 10;
    console.log(
      `\n${args.platform} (${args.css} CSS): ${builds.map((b) => `${b.label} (${b.sha})`).join(" vs ")}, ` +
        `median of ${rounds} rounds pooled (control baseline ${controlBaseline ?? "-"} ms)\n`,
    );
    console.log("Frame-to-paint (ms) / JS heap (MiB):");
    console.log(
      [
        "scenario".padEnd(42),
        ...builds.map((b) => b.label.slice(0, colW).padStart(colW)),
      ].join(" "),
    );
    for (const row of table) {
      const label =
        row.unit === "ms" ? row.scenario : `${row.scenario} [${row.unit}]`;
      console.log(
        [
          label.padEnd(42),
          ...builds.map((b) => val(row.frame[b.label]).padStart(colW)),
        ].join(" "),
      );
    }
    console.log("\nJS commit (ms) / OS memory (MiB):");
    console.log(
      [
        "scenario".padEnd(42),
        ...builds.map((b) => b.label.slice(0, colW).padStart(colW)),
      ].join(" "),
    );
    for (const row of table) {
      const hasJs = Object.keys(row.jsCommit).length > 0;
      const hasOs = Object.keys(row.osMemMiB).length > 0;
      if (!hasJs && !hasOs) continue;
      const label = hasOs ? `${row.scenario} [OS MiB]` : row.scenario;
      console.log(
        [
          label.padEnd(42),
          ...builds.map((b) =>
            val(
              hasJs ? (row.jsCommit[b.label] ?? NaN) : (row.osMemMiB[b.label] ?? NaN),
            ).padStart(colW),
          ),
        ].join(" "),
      );
    }
    if (rejectedRounds.length) {
      console.log(`\nRejected rounds: ${rejectedRounds.length}`);
    }
  }
}
