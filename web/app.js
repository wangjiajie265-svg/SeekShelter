"use strict";
const $ = (k) => document.getElementById(k);
const set = (k, v) => ($(k).textContent = v);
const bytes = (n) =>
  n < 1000 ? n + " B" : n < 1e6 ? (n / 1e3).toFixed(1) + " kB" : (n / 1e6).toFixed(2) + " MB";
function time(s) {
  const cs = Math.round(s * 100);
  return (
    [Math.floor(cs / 6000), Math.floor(cs / 100) % 60].map((v) => String(v).padStart(2, "0")).join(":") +
    "." +
    String(cs % 100).padStart(2, "0")
  );
}
let localFile,
  track,
  starts,
  proposal,
  bins,
  duration,
  token = 0;
function load(t, name, file = null) {
  localFile = file;
  track = t;
  duration = t.ticks / t.scale;
  set("name", name);
  set("stats", `${time(duration)}　/　${track.items.length} samples`);
  set("notice", "");
  $("seconds").max = duration;
  $("seconds").value = t.synthetic ? 22 : Math.round(0.75 * duration * 100) / 100;
  const average = (t.bytes * 8) / (1000 * duration);
  $("band").max = Math.min(1e6, Math.max(8000, 50 * Math.ceil((3 * average) / 50)));
  $("band").value = t.synthetic ? 1900 : Math.max(50, 50 * Math.round((average * 0.8) / 50));
  $("delay").value = 400;
  $("length").value = 12;
  starts = [
    ...new Set(
      (t.synthetic ? [8, 12, 16, 28, 32] : [0, duration * 0.2, duration * 0.45, duration * 0.65]).map((s) =>
        Shelter.atOrBefore(t, s),
      ),
    ),
  ];
  const n = Math.min(t.items.length, Math.max(10, Math.min(180, Math.round(duration * 3))));
  bins = new Float64Array(n);
  for (const q of t.items)
    bins[Math.min(n - 1, Math.floor((q.ticks * n) / t.ticks))] += (q.length * 8 * n) / (1000 * duration);
  $("axis").replaceChildren(
    ...Array.from({ length: 5 }, (_, i) => {
      const e = document.createElement("span");
      e.textContent = time((duration * i) / 4).split(".")[0];
      return e;
    }),
  );
  compute();
}
function plot() {
  if (!track) return;
  const c = $("plot"),
    ctx = c.getContext("2d"),
    W = (c.width = Math.round(c.clientWidth * 2)),
    H = (c.height = 290);
  const peak = Math.max(...bins, +$("band").value) * 1.12;
  const X = (i) => (W * i) / bins.length,
    Y = (v) => H - (H * v) / peak;
  ctx.lineWidth = 1;
  ctx.strokeStyle = "#ffffff24";
  for (let i = 0; i <= 4; i++) {
    ctx.beginPath();
    ctx.moveTo((W * i) / 4, 0);
    ctx.lineTo((W * i) / 4, H);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, (H * i) / 4);
    ctx.lineTo(W, (H * i) / 4);
    ctx.stroke();
  }
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, "#d7bfff");
  g.addColorStop(1, "#6b4de7");
  ctx.fillStyle = g;
  for (let i = 0; i < bins.length; i++)
    ctx.fillRect(X(i), Y(bins[i]), Math.max(0.5, X(1) * 0.77), H - Y(bins[i]));
  ctx.strokeStyle = "#a5eee0";
  ctx.setLineDash([12, 7]);
  ctx.lineWidth = 3;
  const y = Y(+$("band").value);
  ctx.beginPath();
  ctx.moveTo(0, y);
  ctx.lineTo(W, y);
  ctx.stroke();
  ctx.setLineDash([]);
  for (const i of starts) {
    const x = (W * track.items[i].ticks) / track.ticks;
    ctx.fillStyle = "#ffc483";
    ctx.fillRect(x - 1, 0, 2, H);
    ctx.beginPath();
    ctx.moveTo(x - 9, 0);
    ctx.lineTo(x + 9, 0);
    ctx.lineTo(x, 14);
    ctx.fill();
  }
}
function lane(c) {
  const row = document.createElement("div");
  row.className = "lane";
  row.title = time(c.seconds);
  const b = document.createElement("canvas");
  b.className = "band";
  const start = track.items[c.i].ticks,
    end = track.items[c.last].ticks + track.items[c.last].duration;
  b.style.left = (start / track.ticks) * 100 + "%";
  b.style.width = ((end - start) / track.ticks) * 100 + "%";
  b.style.height = "100%";
  const W = (b.width = 1800);
  b.height = 20;
  const ctx = b.getContext("2d");
  ctx.fillStyle = "#ffc483";
  for (let j = c.i; j <= c.last; j++) {
    const s = track.items[j];
    const hit =
      Shelter.prefix(proposal.ranges, s.bytes + s.length) - Shelter.prefix(proposal.ranges, s.bytes);
    if (hit)
      ctx.fillRect(
        ((s.ticks - start) / (end - start)) * W,
        20 * (1 - hit / s.length),
        Math.max(1, (s.duration * W) / (end - start)),
        20,
      );
  }
  row.append(b);
  return row;
}
function row(c) {
  const tr = document.createElement("tr");
  const critical = track.items[c.critical].ticks / track.scale;
  for (const s of [
    time(c.seconds),
    bytes(c.hi - c.lo),
    bytes(c.need),
    bytes(c.cached),
    c.need ? time(critical) : "—",
  ]) {
    const td = document.createElement("td");
    td.textContent = s;
    tr.append(td);
  }
  const td = document.createElement("td"),
    del = document.createElement("button");
  del.textContent = "移除";
  del.disabled = starts.length === 1;
  del.onclick = () => {
    starts = starts.filter((i) => i !== c.i);
    compute();
  };
  td.append(del);
  tr.append(td);
  return tr;
}
function compute() {
  const rate = +$("band").value,
    ms = +$("delay").value,
    len = +$("length").value;
  set("r1", (rate / 1000).toFixed(2) + " Mbps");
  set("r2", ms + " ms");
  set("r3", len + " 秒");
  set("notice", "");
  plot();
  try {
    proposal = Shelter.plan(track, starts, rate, ms, len);
    if (!Shelter.verify(track, proposal)) throw Error("未通过截止时间复核。");
    set("amount", bytes(proposal.total));
    set("sum", bytes(proposal.separate));
    set("saved", bytes(proposal.separate - proposal.total));
    set("count", starts.length);
    set("check", `✓　已核对 ${proposal.deadlines} 次解码期限`);
    set(
      "note",
      `${proposal.fileRanges.length} 个数据区间。` +
        (proposal.synthetic ? "当前使用合成码率。" : "按原文件位置导出。"),
    );
    $("strips").replaceChildren(...proposal.cues.map(lane));
    $("rows").replaceChildren(...proposal.cues.map(row));
    $("save").disabled = false;
    if (track.moov) {
      proposal.moov = track.moov;
      proposal.moovHash = track.moovHash;
    }
    const tooBig = proposal.total > 512 * 1024 ** 2 || proposal.fileRanges.length > 12000;
    $("pack").disabled = !localFile || !proposal.total || tooBig;
    $("pack").title = tooBig
      ? "超过 512 MiB 或 12000 个区间，仅可导出清单。"
      : !localFile
        ? "选择本地 MP4 后可用。"
        : "含实际视频数据，请妥善保存。";
    if (tooBig) set("notice", $("pack").title);
  } catch (e) {
    $("pack").disabled = $("save").disabled = true;
    set("notice", e.message);
    for (const k of ["amount", "sum", "saved", "check", "note"]) set(k, "—");
    $("rows").replaceChildren();
    $("strips").replaceChildren();
  }
}
function add(s) {
  if (!Number.isFinite(s) || s < 0 || s >= duration) {
    set("notice", "请输入视频时长以内的秒数。");
    return;
  }
  const i = Shelter.atOrBefore(track, s);
  if (track.items[i].ticks > track.scale * s) {
    set("notice", "此时刻之前没有同步样本。");
    return;
  }
  if (starts.includes(i)) {
    set("notice", "该同步样本已选中。");
    return;
  }
  if (starts.length >= 12) {
    set("notice", "达到 12 段上限，请先移除部分片段。");
    return;
  }
  starts.push(i);
  starts.sort((a, b) => a - b);
  compute();
  if ($("save").disabled) {
    const msg = $("notice").textContent;
    starts = starts.filter((k) => k !== i);
    compute();
    set("notice", msg);
  }
}
$("add").onclick = () => add($("seconds").valueAsNumber);
$("seconds").onkeydown = (e) => {
  if (e.key === "Enter") add(e.target.valueAsNumber);
};
function fraction(e) {
  const r = $("plot").getBoundingClientRect();
  return Math.max(0, Math.min(0.999999, (e.clientX - r.left) / r.width));
}
$("plot").onclick = (e) => add(fraction(e) * duration);
$("plot").onpointermove = (e) => {
  const u = fraction(e),
    tip = $("hover");
  tip.hidden = false;
  tip.style.left = u > 0.5 ? "6px" : "auto";
  tip.style.right = u > 0.5 ? "auto" : "6px";
  tip.textContent = `${time(u * duration)}　${(bins[Math.floor(u * bins.length)] / 1000).toFixed(2)} Mbps`;
};
$("plot").onpointerleave = () => ($("hover").hidden = true);
window.addEventListener("resize", plot);
for (const id of ["band", "length", "delay"]) $(id).oninput = compute;
$("save").onclick = () => {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(proposal)], { type: "application/json" }));
  a.download = proposal.synthetic ? "SeekShelter-demo.json" : "SeekShelter.json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
};
$("open").onclick = () => $("file").click();
$("file").onchange = async (e) => {
  const file = e.target.files[0],
    id = ++token;
  e.target.value = "";
  if (!file) return;
  set("notice", "正在读取 MP4 样本表…");
  try {
    const t = await MP4.read(file);
    if (id === token) load(t, file.name, file);
  } catch (e) {
    if (id === token) set("notice", e instanceof RangeError ? "无法读取完整的 MP4 样本表。" : e.message);
  }
};
$("pack").onclick = () => {
  if (!localFile || $("pack").disabled) return;
  const info = new TextEncoder().encode(JSON.stringify(proposal));
  const hdr = new DataView(new ArrayBuffer(8));
  hdr.setUint32(0, 0x53534331);
  hdr.setUint32(4, info.length);
  const body = proposal.fileRanges.map(([a, b]) => localFile.slice(a, b));
  const file = new Blob([hdr.buffer, info, ...body], { type: "application/octet-stream" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(file);
  a.download = "SeekShelter.ssc";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  set("notice", "缓存包包含本地视频片段。请妥善保管，避免公开分享。");
};
function demo() {
  token++;
  load(Shelter.demo(), "演示录像 · 模拟码率");
}
$("reset").onclick = demo;
demo();
