// Zero-dependency performance benchmark script for HERO Backend (NFR)
// Usage: node scripts/perf-check.mjs [url] [totalRequests] [concurrency]
const url = process.env.HERO_PERF_URL || process.argv[2] || 'http://127.0.0.1:5001/health';
const total = Number(process.env.HERO_PERF_REQUESTS || process.argv[3] || 100);
const concurrency = Number(process.env.HERO_PERF_CONCURRENCY || process.argv[4] || 10);

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[idx];
}

async function main() {
  const latencies = [];
  let okCount = 0;
  let errCount = 0;
  let nextIdx = 0;
  const startAll = performance.now();

  async function worker() {
    while (nextIdx < total) {
      nextIdx++;
      const t0 = performance.now();
      try {
        const res = await fetch(url);
        await res.text();
        if (res.ok) okCount++;
        else errCount++;
        latencies.push(performance.now() - t0);
      } catch {
        errCount++;
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  const elapsedSec = (performance.now() - startAll) / 1000;
  latencies.sort((a, b) => a - b);

  const avg = latencies.length ? latencies.reduce((a, b) => a + b, 0) / latencies.length : 0;
  const p50 = percentile(latencies, 50);
  const p95 = percentile(latencies, 95);
  const p99 = percentile(latencies, 99);
  const rps = elapsedSec > 0 ? total / elapsedSec : 0;

  console.log('====================================================');
  console.log(' HERO Performance Check (NFR)');
  console.log('====================================================');
  console.log(` Target:       ${url}`);
  console.log(` Requests:     ${total} (concurrency=${concurrency})`);
  console.log(` Success/Err:  ${okCount} / ${errCount}`);
  console.log(` Throughput:   ${rps.toFixed(1)} req/s`);
  console.log(` Latency Avg:  ${avg.toFixed(2)} ms`);
  console.log(` Latency p50:  ${p50.toFixed(2)} ms`);
  console.log(` Latency p95:  ${p95.toFixed(2)} ms`);
  console.log(` Latency p99:  ${p99.toFixed(2)} ms`);
  console.log(` SLA (<3000ms): ${errCount === 0 && p95 < 3000 ? 'PASS' : 'FAIL'}`);
  console.log('====================================================');

  if (errCount > 0 || p95 >= 3000) process.exit(1);
}

main();
