"""Demux the MP4 independently and replay video sample reads through the cache."""
from fractions import Fraction
import av
import argparse
from pathlib import Path
from cache import Cache,require

parser = argparse.ArgumentParser()
parser.add_argument("video",type=Path)
parser.add_argument("cache",type=Path)
args = parser.parse_args()
bundle = Cache(args.cache)
bundle.verify(args.video)
plan = bundle.info
with av.open(str(args.video)) as container:
    v = container.streams.video[0]
    packets = [p for p in container.demux(v) if p.size]
    checks = served = transferred = 0
    touched = set()
    for q in plan["cues"]:
        start = packets[q["i"]]
        require(start.is_keyframe)
        received = [0]
        with args.video.open("rb") as file:
            def fetch(lo,hi):
                file.seek(lo)
                received[0] += hi-lo
                return file.read(hi-lo)
            for j in range(q["i"], len(packets)):
                p = packets[j]
                elapsed = (p.dts-start.dts) * p.time_base
                if elapsed >= plan["horizon"]:
                    break
                before = received[0]
                result = bundle.read(p.pos,p.pos+p.size,fetch)
                require(result == bytes(p))
                available = (Fraction(plan["ms"],1000)+elapsed)*plan["kbps"]*125
                require(received[0] <= available)
                served += p.size - (received[0] - before)
                touched.add(j)
                checks += 1
        transferred += received[0]
    require(checks==plan["deadlines"])
    ranges_hit = 0
    for j in touched:
        p = packets[j]
        for lo,hi in bundle.ranges:
            ranges_hit += max(0,min(hi,p.pos+p.size)-max(lo,p.pos))
    require(ranges_hit == plan["total"])
    print(dict(packets=len(packets),deadline_checks=checks,unique_samples=len(touched),
               cache_bytes=ranges_hit,bytes_served=served,bytes_fetched=transferred))
