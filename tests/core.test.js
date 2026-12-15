const test = require("node:test"),
  assert = require("node:assert/strict");
const s = require("../web/core.js");
global.Shelter = s;
const mp4 = require("../web/mp4.js");
let state = 23893;
function rand(n) {
  state = (Math.imul(1664525, state) + 1013904223) >>> 0;
  return Math.floor((state * n) / 2 ** 32);
}
function exact(n, requests) {
  let min = n;
  for (let i = 0; i < 1 << n; i++) {
    let count = 0;
    for (let m = i; m; m &= m - 1) count++;
    if (count >= min) continue;
    const ok = requests.every(({ lo, hi, need }) => {
      for (let j = lo; j < hi; j++) if (i & (1 << j)) need--;
      return need <= 0;
    });
    if (ok) min = count;
  }
  return min;
}
test("Optimal integer range cache versus every byte subset in 1000 quota systems", () => {
  for (let t = 0; t < 1000; t++) {
    const n = 3 + rand(10);
    const requests = Array.from({ length: 1 + rand(12) }, () => {
      const lo = rand(n),
        hi = lo + 1 + rand(n - lo);
      return { lo, hi, need: rand(hi - lo + 1) };
    });
    const q = s.cover(requests);
    assert.equal(q.total, exact(n, requests));
    for (const r of requests) assert.ok(s.prefix(q.ranges, r.hi) - s.prefix(q.ranges, r.lo) >= r.need);
    assert.equal(
      q.total,
      q.ranges.reduce((a, r) => a + r.hi - r.lo, 0),
    );
  }
});
test("Workflow optimum with independent prefix quotas and disordered file chunks", () => {
  for (let test = 0; test < 380; test++) {
    const n = 3 + rand(4);
    const samples = Array.from({ length: n }, (_, i) => ({
      offset: (n - i) * 4,
      length: 1 + rand(2),
      duration: 1 + rand(3),
      key: true,
    }));
    const t = s.make(samples, 1000, n * 4 + 2),
      kbps = 1 + rand(12),
      ms = rand(4);
    const starts = [0, 1, n - 1];
    const plan = s.plan(t, starts, kbps, ms, 1);
    const req = [];
    for (const i of starts) {
      let ticks = ms,
        lo = samples.slice(0, i).reduce((a, q) => a + q.length, 0),
        hi = lo;
      for (const sample of samples.slice(i)) {
        hi += sample.length;
        req.push({ lo, hi, need: Math.max(0, hi - lo - Math.floor((kbps * ticks) / 8)) });
        ticks += sample.duration;
      }
    }
    assert.equal(plan.total, exact(t.bytes, req));
    assert.ok(s.verify(t, plan));
    for (const q of t.items)
      for (let k = 0; k < q.length; k++) {
        const file = q.offset + k,
          logical = q.bytes + k;
        assert.equal(
          plan.fileRanges.some(([a, b]) => a <= file && file < b),
          plan.ranges.some((r) => r.lo <= logical && logical < r.hi),
        );
      }
  }
});
test("Large exact integer rate calculation and empty cache", () => {
  const k = 999999,
    m = 45677,
    t = 377237283132,
    f = 4282919919;
  const want = (BigInt(k) * (BigInt(m) * BigInt(f) + 1000n * BigInt(t))) / (8n * BigInt(f));
  assert.equal(s.capacity(k, m, t, f), Number(want));
  const q = s.plan(s.demo(), [0], 1000000, 60000, 60);
  assert.equal(q.total, 0);
  assert.deepEqual(q.fileRanges, []);
});
test("Reject malformed boxes and invalid source maps without reading mdat payload", async () => {
  await assert.rejects(mp4.read(new Blob([new Uint8Array(7)])));
  await assert.rejects(mp4.read(new Blob([new Uint8Array([0, 0, 0, 8, 109, 111, 111, 102])])), /分片/);
  assert.throws(() =>
    s.make(
      [
        { key: true, offset: 2, length: 4, duration: 1 },
        { offset: 1, length: 2, duration: 1 },
      ],
      1,
      8,
    ),
  );
  assert.throws(() => s.plan(s.demo(), [1], 100, 0, 1));
});
test("Demo startup peaks and aggregate interval accounting", () => {
  const t = s.demo(),
    p = s.plan(t, [200, 300, 400, 700, 800], 1900, 400, 12);
  assert.equal(p.total, 2157528);
  assert.equal(p.separate, 4345530);
  assert.equal(p.deadlines, 1500);
  assert.ok(s.verify(t, p));
});

test("Adjacent cached prefix merges across the next interval boundary", () => {
  const q = s.cover([{lo: 0, hi: 4, need: 4}, {lo: 3, hi: 6, need: 3}]);
  assert.deepEqual(q.ranges, [{lo: 0, hi: 6, before: 0}]);
});
