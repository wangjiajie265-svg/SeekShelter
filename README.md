# SeekShelter

**Pre-position the smallest set of video bytes shared by several possible starting points.** Select an MP4 locally, mark likely jumps in a lecture or review session, set the available video bandwidth, startup allowance and clip length, then export a range plan or an actual sparse cache.

[Download SeekShelter.html](https://github.com/wangjiajie265-svg/SeekShelter/releases/download/v0.1.0/SeekShelter.html) · [Python cache reader](tools/cache.py) · [Mobile view](docs/mobile.png)

![A variable-rate lecture and five overlapping cue windows](docs/preview.png)

## 快速试用

打开离线 HTML。示例使用合成码率，五个起点各播放 12 秒。尝试调整带宽和启动等待，再点击码率波形添加一个起点。下方每一行代表从同一份预置缓存出发的一次独立播放。橙色高度反映该样本被预置的比例。横轴按解码时间计。

选择本地单视频轨 MP4 后，程序读取顶层头部和 moov 样本表。导出的 JSON 记录起点、播放条件和文件字节区间。另存的 SSC 包**含有实际视频内容**，仅供本地使用。可用 Python 读取器配合原始文件复核。请勿把私人视频的缓存包发到公共仓库。

## What the planner answers

[StreamLens](https://research.google/pubs/streamlens-an-open-source-abr-simulation-environment-for-multi-region-buffering-seeking-and-prefetching/) explores buffering, seeking and prefetching in adaptive video. SeekShelter works on one static file and a finite set of alternative seeks. It computes a minimum byte count for an idealized delivery model and maps the answer back to actual file ranges.

* The player already has metadata and starts at a sync sample. Each scenario starts with the same cache and no other downloaded data. Only one scenario runs at a time.
* Bytes outside the cache arrive at constant net video throughput in decode order. Arbitrary byte splits, no request latency, sufficient buffering, free cache reads and zero decoding overhead are assumed. Each video sample must be complete by its decode deadline.
* Audio, metadata, presentation reordering, edit lists, range request overhead, competing downloads, decoder limits, packetization and rotation of the cache across plays are outside the model. HTTP range overhead alone can matter a great deal for sparse solutions. The number is a model-specific lower bound. The app does not change an installed player or predict actual stall-free playback.

### From deadlines to a minimum set

Number the bytes of the video samples consecutively **in decode order**. For a cue starting at byte a, each sample ending just before b gives one interval [a,b). Let e be its elapsed decode time in ticks, T the timescale, m the startup allowance in milliseconds and r the rate in decimal kbit/s. The interval must already contain at least

```text
max(0, b − a − floor(r × (m × T + 1000 × e) / (8 × T)))
```

cached bytes. These inequalities are necessary and sufficient under the model. Discard weaker later requirements from the same cue. Sweep the remaining intervals by increasing right endpoint. For every unsatisfied requirement, cache its rightmost still-missing bytes.

**Exchange argument.** Assume an optimum contains all earlier greedy choices. It has enough other selected bytes in the current interval to cover the deficit. Replace any missing greedy choices with those other bytes, moving selections rightward within the interval. Earlier constraints still hold because the earlier greedy choices remain. A future interval containing a displaced byte also contains its replacement, since its right endpoint is at least the current one. Thus an optimum agrees with every greedy step. The implementation stores disjoint runs and cumulative counts, without allocating a bitmap the size of the video.

[Sample-to-chunk tables](https://developer.apple.com/documentation/quicktime-file-format/sample-to-chunk_atom) and chunk offsets recover the original file positions, skipping interleaved audio. These positions may be far apart even for adjacent logical bytes. Every deadline, including those omitted from the sweep, is checked again.

## File support and export

Use a self-contained, unfragmented file with one video track. Reads mdhd, stsz, stts, stsc, stco or co64 and optional stss. Only video chunks within mdat are accepted. No compact stz2 or fragmented moof input. At most 250,000 samples, 32 MiB of moov payload, 12 cues and 500,000 combined deadlines. The cache export is capped at 512 MiB of payload and 12,000 physical ranges. A plan is still available above these two cache limits.

JSON fileRanges are zero-based **half-open** offsets in the original file. An inclusive range API would use end minus one. The ranges array uses logical video bytes. The demo has synthetic offsets and cannot be packed. SSC1 contains four magic bytes, a big-endian unsigned 32-bit JSON length, that UTF-8 JSON, then each physical file range concatenated in order. Metadata and container bytes are excluded from the reported cache payload size.

```sh
python tools/cache.py SeekShelter.ssc original.mp4
```

```python
from tools.cache import Cache

cache = Cache("SeekShelter.ssc")
cache.verify("original.mp4")
with open("original.mp4", "rb") as original:
    def fetch(lo, hi):
        original.seek(lo)
        return original.read(hi-lo)
    data = cache.read(0, 1024, fetch)
```

The reader calls the supplied function only for uncovered spans. Use a matching source. A metadata digest, when available, plus cached-byte comparison does not authenticate all unselected bytes.

## Reproduction

```sh
python build.py
node --test tests/core.test.js
python -m pip install playwright
python -m playwright install chromium
python tests/browser.py
```

The tests compare 1,000 interval systems and 380 small media models against exhaustive byte selection, then exercise a browser metadata fixture with co64, noncontiguous chunks, a short final window, JSON export and a sparse cache round trip.

For an independent real MP4 test, generate an original test signal, open it in the built HTML, leave the proposed settings unchanged, download the SSC, then replay against PyAV packets.

```sh
python -m pip install imageio-ffmpeg av
python tools/fixture.py test.mp4
python tools/replay.py test.mp4 SeekShelter.ssc
```

One Edge run with an 18-second H.264/AAC fixture and four cues produced **140,494 cached bytes** in 236 ranges, compared to 328,358 bytes if each cue had separate minimum storage. Across 1,050 deadline checks, including all 450 distinct video packets, every reconstructed packet matched PyAV and every modeled deadline held. Encoder versions can change the byte counts.

MIT · No runtime dependencies in the HTML.
