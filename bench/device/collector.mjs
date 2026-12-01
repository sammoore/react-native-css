/* eslint-disable */
/**
 * Local HTTP collector for receiving buffered on-device benchmark results
 * (single POST at end of run so networking never perturbs timed scenarios)
 * plus an optional `/memory-ready` hook so the host can capture Android
 * `dumpsys meminfo` while 2,003 views remain mounted after forced GC.
 */
import http from "node:http";

/**
 * Start an ephemeral HTTP server on 0.0.0.0:0.
 * @param {{ onMemoryReady?: (body: any) => Promise<void> | void }} [options]
 */
export async function startCollector(options = {}) {
  let resolveResults;
  let settled = false;
  const resultsPromise = new Promise((resolve) => {
    resolveResults = (payload) => {
      if (settled) return;
      settled = true;
      resolve(payload);
    };
  });

  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", async () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      let body = null;
      try {
        body = raw ? JSON.parse(raw) : null;
      } catch {
        res.writeHead(400, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: false, error: "invalid json" }));
        return;
      }

      if (req.method === "POST" && req.url === "/memory-ready") {
        try {
          await options.onMemoryReady?.(body);
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ ok: true }));
        } catch (err) {
          res.writeHead(500, { "content-type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: String(err) }));
        }
        return;
      }

      if (req.method === "POST" && req.url === "/results") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
        resolveResults(body);
        return;
      }

      if (req.method === "GET" && req.url === "/health") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
        return;
      }

      res.writeHead(404);
      res.end();
    });
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "0.0.0.0", resolve);
  });

  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;

  return {
    port,
    /** Wait for `/results` up to `timeoutMs`, returning null on timeout. */
    waitForResults(timeoutMs) {
      return new Promise((resolve) => {
        const timer = setTimeout(() => resolve(null), timeoutMs);
        resultsPromise.then((payload) => {
          clearTimeout(timer);
          resolve(payload);
        });
      });
    },
    close() {
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
}

/** Parse fallback `bench.jsonl` written by BenchNative.writeResultsFile(). */
export function parseJsonlFallback(raw) {
  const lines = raw
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => JSON.parse(l));
  const header = lines.find((l) => l.type === "header") ?? {};
  const results = lines
    .filter((l) => l.type === "bench")
    .map(({ type: _t, ...rest }) => rest);
  const done = lines.find((l) => l.type === "done");
  const { type: _ht, ...cleanHeader } = header;
  return {
    header: cleanHeader,
    results,
    failures: done?.failures ?? [],
    complete: Boolean(done),
  };
}
