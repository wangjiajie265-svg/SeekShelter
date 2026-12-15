"use strict";
const Shelter = (() => {
  // Logical positions concatenate video samples in decode order. Offsets in the
  // original MP4 can skip bytes belonging to sound, metadata or other tracks.
  function make(samples, scale, size, synthetic = false) {
    if (
      !Number.isInteger(scale) ||
      scale <= 0 ||
      scale > 0xffffffff ||
      !Number.isSafeInteger(size) ||
      size <= 0
    )
      throw Error("文件尺寸或时基无效。");
    if (!samples.length || samples.length > 250000) throw Error("仅支持 1–250000 个视频样本。");
    const sync = [];
    let bytes = 0,
      ticks = 0;
    const items = samples.map(({ offset, length, duration, key }, i) => {
      if (
        ![offset, length, duration].every(Number.isSafeInteger) ||
        offset < 0 ||
        length <= 0 ||
        duration <= 0 ||
        offset + length > size
      )
        throw Error("存在越界或无效的视频样本。");
      const sample = { offset, length, duration, key: !!key, ticks, bytes };
      if (key) sync.push(i);
      ticks += duration;
      bytes += length;
      if (!Number.isSafeInteger(ticks) || !Number.isSafeInteger(bytes))
        throw Error("视频超出安全计算范围。");
      return sample;
    });
    if (!sync.length) throw Error("该轨道未提供可用的同步样本。");
    const ordered = items.slice().sort((a, b) => a.offset - b.offset);
    for (let j = 1; j < ordered.length; j++)
      if (ordered[j - 1].offset + ordered[j - 1].length > ordered[j].offset)
        throw Error("视频样本的文件位置有重叠。");
    return { items, sync, scale, size, synthetic, ticks, bytes };
  }
  function atOrBefore(track, seconds) {
    let a = 0,
      b = track.sync.length;
    while (a < b) {
      const mid = (a + b) >> 1;
      if (track.items[track.sync[mid]].ticks <= seconds * track.scale) a = mid + 1;
      else b = mid;
    }
    return track.sync[Math.max(0, a - 1)];
  }
  // Prefix length below x in an ordered union of disjoint half-open ranges.
  function prefix(ranges, x) {
    let a = 0,
      b = ranges.length;
    while (a < b) {
      const i = (a + b) >> 1;
      if (ranges[i].lo < x) a = i + 1;
      else b = i;
    }
    if (!a) return 0;
    const q = ranges[a - 1];
    return q.before + Math.min(q.hi, x) - q.lo;
  }
  function cover(requests) {
    const sorted = requests.slice().sort((a, b) => a.hi - b.hi || b.lo - a.lo);
    const ranges = [];
    let total = 0;
    for (const { lo, hi, need } of sorted) {
      if (![lo, hi, need].every(Number.isSafeInteger) || lo < 0 || hi <= lo || need < 0 || need > hi - lo)
        throw Error("无效的区间配额。");
      let deficit = need - (total - prefix(ranges, lo));
      if (deficit <= 0) continue;
      total += deficit;
      let cursor = hi;
      while (ranges.length && cursor - ranges[ranges.length - 1].hi <= deficit) {
        const q = ranges.pop();
        deficit -= cursor - q.hi;
        cursor = q.lo;
      }
      const start = cursor - deficit;
      // Joining an older range can extend left of lo without selecting any
      // *new* byte there. Only a remaining positive deficit could violate lo.
      if (deficit > 0 && start < lo) throw Error("区间构造失败。");
      ranges.push({ lo: start, hi, before: total - (hi - start) });
    }
    return { total, ranges };
  }
  // Throughput is in decimal kilobits per second. The integer quotient is the
  // exact count deliverable by this sample deadline with millisecond startup.
  function capacity(kbps, ms, ticks, scale) {
    const f = kbps * (ms * scale + 1000 * ticks);
    if (Number.isSafeInteger(f)) return Math.floor(f / (8 * scale));
    return Number(
      (BigInt(kbps) * (BigInt(ms) * BigInt(scale) + 1000n * BigInt(ticks))) / (8n * BigInt(scale)),
    );
  }
  function physical(track, ranges) {
    const chunks = [];
    let j = 0;
    for (const s of track.items) {
      const end = s.bytes + s.length;
      while (j < ranges.length && ranges[j].hi <= s.bytes) j++;
      for (let k = j; k < ranges.length && ranges[k].lo < end; k++) {
        const q = ranges[k],
          lo = Math.max(s.bytes, q.lo),
          hi = Math.min(end, q.hi);
        chunks.push([s.offset + lo - s.bytes, s.offset + hi - s.bytes]);
      }
    }
    chunks.sort((a, b) => a[0] - b[0]);
    const merged = [];
    for (const c of chunks) {
      const last = merged[merged.length - 1];
      if (last && last[1] === c[0]) last[1] = c[1];
      else merged.push(c.slice());
    }
    return merged;
  }
  function plan(track, starts, kbps, ms, horizon) {
    if (
      !Number.isInteger(kbps) ||
      kbps < 1 ||
      kbps > 1000000 ||
      !Number.isInteger(ms) ||
      ms < 0 ||
      ms > 60000 ||
      !Number.isInteger(horizon) ||
      horizon < 1 ||
      horizon > 120
    )
      throw Error("请检查带宽、起播等待和片段长度。");
    const ids = [...new Set(starts)].sort((a, b) => a - b);
    if (!ids.length || ids.length > 12) throw Error("请选择 1–12 个起点。");
    const { scale, items } = track,
      requests = [];
    let count = 0;
    const cues = ids.map((i) => {
      if (!Number.isInteger(i) || !items[i]?.key) throw Error("起点须为同步样本。");
      const first = items[i],
        lo = first.bytes;
      let need = 0,
        hi = lo,
        last = i,
        critical = i;
      for (let j = i; j < items.length; j++) {
        const s = items[j],
          elapsed = s.ticks - first.ticks;
        if (elapsed >= horizon * scale) break;
        if (++count > 500000) throw Error("累计检查超过 50 万个样本。请缩短片段。");
        last = j;
        hi = s.bytes + s.length;
        const required = hi - lo - capacity(kbps, ms, elapsed, scale);
        // For the same cue a later quota no larger than an earlier one is redundant.
        if (required > need) {
          need = required;
          critical = j;
          requests.push({ lo, hi, need });
        }
      }
      return { i, last, lo, hi, need, critical, seconds: first.ticks / scale };
    });
    const chosen = cover(requests);
    for (const c of cues) c.cached = prefix(chosen.ranges, c.hi) - prefix(chosen.ranges, c.lo);
    const separate = cues.reduce((s, q) => s + q.need, 0);
    return {
      version: 1,
      synthetic: track.synthetic,
      sourceBytes: track.size,
      kbps,
      ms,
      horizon,
      cues,
      deadlines: count,
      quotas: requests.length,
      separate,
      ...chosen,
      fileRanges: physical(track, chosen.ranges),
    };
  }
  function verify(track, plan) {
    let seen = 0;
    for (const q of plan.cues)
      for (let j = q.i; j <= q.last; j++) {
        const s = track.items[j],
          first = track.items[q.i];
        const end = s.bytes + s.length;
        const bytes = end - first.bytes - (prefix(plan.ranges, end) - prefix(plan.ranges, first.bytes));
        if (bytes > capacity(plan.kbps, plan.ms, s.ticks - first.ticks, track.scale)) return false;
        seen++;
      }
    return seen === plan.deadlines && plan.fileRanges.reduce((a, b) => a + b[1] - b[0], 0) === plan.total;
  }
  function demo() {
    const samples = [];
    let at = 4096;
    for (let i = 0; i < 48 * 25; i++) {
      const t = i / 25,
        key = i % 50 === 0;
      const volume =
        3800 +
        4200 * Math.sin(0.32 * t) ** 2 +
        13200 * Math.exp(-(((t - 16) / 4) ** 2)) +
        8700 * Math.exp(-(((t - 34) / 3) ** 2));
      const length = Math.round(
        volume * (0.58 + 0.44 * Math.sin(1.1 * i) ** 2 + 0.38 * Math.sin(i / 15) ** 2) * (key ? 5 : 1),
      );
      samples.push({ length, offset: at, duration: 1, key });
      at += length + (i % 25 === 24 ? 16000 : 0);
    }
    return make(samples, 25, at, true);
  }
  return { make, atOrBefore, prefix, cover, capacity, physical, plan, verify, demo };
})();
if (typeof module !== "undefined") module.exports = Shelter;
