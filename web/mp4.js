"use strict";
// Parse the sample tables of an ordinary, self-contained non-fragmented file.
// Only top-level headers and moov contents are fetched from the File.
const MP4 = (() => {
  const bad = (msg) => {
    throw Error(msg || "样本表不完整，无法读取该 MP4。");
  };
  const four = (v, i) =>
    String.fromCharCode(v.getUint8(i), v.getUint8(i + 1), v.getUint8(i + 2), v.getUint8(i + 3));
  function u64(v, i) {
    const x = v.getUint32(i) * 4294967296 + v.getUint32(i + 4);
    if (!Number.isSafeInteger(x)) bad("文件偏移超出范围。");
    return x;
  }
  function header(v, i, remain) {
    if (remain < 8 || i + 8 > v.byteLength) bad();
    const tag = four(v, i + 4),
      small = v.getUint32(i),
      base = small === 1 ? 16 : 8;
    if (remain < base || i + base > v.byteLength) bad();
    const len = small === 0 ? remain : small === 1 ? u64(v, i + 8) : small;
    if (len < base || len > remain) bad();
    return { tag, base, len };
  }
  function boxes(v) {
    const out = [];
    let i = 0;
    while (i < v.byteLength) {
      if (out.length > 10000) bad();
      const { tag, base, len } = header(v, i, v.byteLength - i);
      out.push({ tag, v: new DataView(v.buffer, v.byteOffset + i + base, len - base) });
      i += len;
    }
    return out;
  }
  function one(list, tag, optional = false) {
    const parts = list.filter((q) => q.tag === tag);
    if (parts.length > 1 || (!optional && !parts.length)) bad("无法定位 " + tag + " 表。");
    return parts[0]?.v;
  }
  function table(v, stride) {
    if (v.byteLength < 8 || v.getUint8(0) !== 0) bad();
    const n = v.getUint32(4);
    if (n > 250000 || 8 + n * stride > v.byteLength) bad();
    return n;
  }
  function fromMoov(v, size, mdats) {
    const root = boxes(v);
    if (one(root, "mvex", true)) bad("暂不支持分片 MP4。");
    const video = [];
    for (const box of root)
      if (box.tag === "trak") {
        const track = boxes(box.v);
        const mdia = boxes(one(track, "mdia"));
        if (four(one(mdia, "hdlr"), 8) === "vide") video.push(mdia);
      }
    if (video.length !== 1) bad("只支持恰好一条视频轨的文件。");
    const mdia = video[0],
      mdhd = one(mdia, "mdhd"),
      version = mdhd.getUint8(0);
    if (version > 1) bad();
    const scale = mdhd.getUint32(version ? 20 : 12);
    const minf = boxes(one(mdia, "minf")),
      stbl = boxes(one(minf, "stbl"));
    const sizes = one(stbl, "stsz"),
      timing = one(stbl, "stts"),
      sync = one(stbl, "stss", true);
    const mapping = one(stbl, "stsc"),
      short = one(stbl, "stco", true),
      long = one(stbl, "co64", true);
    if (!!short === !!long) bad("需要唯一的块偏移表。");
    const offsets = short || long,
      step = short ? 4 : 8;
    const fixed = sizes.getUint32(4),
      n = sizes.getUint32(8);
    if (!n || n > 250000 || sizes.getUint8(0) !== 0 || (!fixed && 12 + 4 * n > sizes.byteLength))
      bad("不支持该视频样本数或大小表。");
    const samples = Array.from({ length: n }, (_, i) => ({
      length: fixed || sizes.getUint32(12 + 4 * i),
      key: !sync,
    }));
    if (sync) {
      let last = 0;
      for (let i = 0, m = table(sync, 4); i < m; i++) {
        const k = sync.getUint32(8 + i * 4);
        if (k <= last || k > n) bad();
        samples[k - 1].key = true;
        last = k;
      }
    }
    let p = 0;
    for (let i = 0, m = table(timing, 8); i < m; i++) {
      const count = timing.getUint32(8 + 8 * i),
        duration = timing.getUint32(12 + 8 * i);
      if (!count || p + count > n || !duration) bad();
      for (let j = 0; j < count; j++) samples[p++].duration = duration;
    }
    if (p !== n) bad();
    const entries = table(mapping, 12),
      chunks = table(offsets, step);
    if (!entries || !chunks || mapping.getUint32(8) !== 1) bad();
    p = 0;
    for (let i = 0; i < entries; i++) {
      const start = mapping.getUint32(8 + 12 * i),
        per = mapping.getUint32(12 + 12 * i);
      const stop = i === entries - 1 ? chunks + 1 : mapping.getUint32(20 + 12 * i);
      if (!per || stop <= start || stop > chunks + 1 || (stop - start) * per > n - p) bad();
      for (let k = start; k < stop; k++) {
        const pos = 8 + step * (k - 1);
        const offset = short ? offsets.getUint32(pos) : u64(offsets, pos);
        let here = offset;
        for (let j = 0; j < per; j++) {
          const s = samples[p++];
          s.offset = here;
          here += s.length;
        }
        let a = 0,
          b = mdats.length;
        while (a < b) {
          const mid = (a + b) >> 1;
          if (mdats[mid][0] <= offset) a = mid + 1;
          else b = mid;
        }
        if (!a || mdats[a - 1][1] < here) bad("视频块不在本文件的媒体数据范围内。");
      }
    }
    if (p !== n) bad();
    return Shelter.make(samples, scale, size);
  }
  async function read(file) {
    if (!Number.isSafeInteger(file.size) || !file.size) bad("文件大小异常。");
    const mdats = [];
    let moov = null,
      p = 0,
      count = 0;
    while (p < file.size) {
      if (++count > 4096) bad("顶层分块过多。");
      const v = new DataView(await file.slice(p, p + 16).arrayBuffer());
      const { tag, base, len } = header(v, 0, file.size - p);
      if (tag === "moof") bad("暂不支持分片 MP4。");
      if (tag === "mdat") mdats.push([p + base, p + len]);
      if (tag === "moov") {
        if (moov || len > 33554432) bad("需要唯一且不超过 32 MiB 的 moov。");
        moov = [p + base, p + len];
      }
      p += len;
    }
    if (!moov || !mdats.length) bad("找不到完整的 moov 和 mdat。");
    const buf = await file.slice(...moov).arrayBuffer();
    const t = fromMoov(new DataView(buf), file.size, mdats);
    t.moov = moov;
    if (globalThis.crypto?.subtle) {
      const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", buf));
      t.moovHash = Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
    }
    return t;
  }
  return { read, fromMoov, boxes, header };
})();
if (typeof module !== "undefined") module.exports = MP4;
