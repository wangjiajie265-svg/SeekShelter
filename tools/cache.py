"""Read a SeekShelter cache, copying missing bytes via a supplied function."""
from bisect import bisect_right
import hashlib
import json
from pathlib import Path
import struct


def require(ok):
    if not ok:
        raise ValueError("Cache format or source mismatch")


class Cache:
    def __init__(self, filename):
        self.path = Path(filename)
        with self.path.open("rb") as f:
            tag,n = struct.unpack(">4sI",f.read(8))
            require(tag == b"SSC1" and n <= 64*1024**2)
            self.info = meta = json.loads(f.read(n))
            require(meta["version"] == 1 and not meta["synthetic"])
            require(type(meta["sourceBytes"]) is int and meta["sourceBytes"] > 0)
            self.ranges = meta["fileRanges"]
            self.starts = []
            self.offsets = []
            prev, pos = 0,f.tell()
            for lo,hi in self.ranges:
                require(type(lo) is type(hi) is int and prev <= lo < hi <= meta["sourceBytes"])
                self.starts.append(lo)
                self.offsets.append(pos)
                prev,pos = hi, pos+hi-lo
            require(pos == self.path.stat().st_size and pos-f.tell() == meta["total"])

    def read(self, start, stop, fetch):
        """Return bytes [start,stop). fetch accepts two absolute half-open offsets."""
        require(0 <= start <= stop <= self.info["sourceBytes"])
        out = bytearray()
        i = max(0,bisect_right(self.starts,start)-1)
        with self.path.open("rb") as f:
            while start < stop:
                if i < len(self.ranges) and self.ranges[i][1] <= start:
                    i += 1
                    continue
                if i >= len(self.ranges) or self.starts[i] > start:
                    end = min(stop,self.starts[i]) if i < len(self.ranges) else stop
                    data = fetch(start,end)
                else:
                    lo,hi = self.ranges[i]
                    end = min(stop,hi)
                    f.seek(self.offsets[i]+start-lo)
                    data = f.read(end-start)
                require(len(data) == end-start)
                out.extend(data)
                start = end
        return bytes(out)

    def verify(self, source):
        """Match local metadata and compare all cached bytes with an original file."""
        require(Path(source).stat().st_size == self.info["sourceBytes"])
        with Path(source).open("rb") as original, self.path.open("rb") as packed:
            if self.info.get("moovHash"):
                a,b = self.info["moov"]
                require(0 <= a < b <= self.info["sourceBytes"] and b-a <= 33554432)
                original.seek(a)
                require(hashlib.sha256(original.read(b-a)).hexdigest() == self.info["moovHash"])
            for (lo,hi),offset in zip(self.ranges,self.offsets):
                original.seek(lo)
                packed.seek(offset)
                for i in range(lo,hi,1024**2):
                    size = min(1024**2,hi-i)
                    require(original.read(size) == packed.read(size))


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser()
    parser.add_argument("cache")
    parser.add_argument("source")
    args = parser.parse_args()
    cache = Cache(args.cache)
    cache.verify(args.source)
    print("Verified",len(cache.ranges),"ranges,",cache.info["total"],"bytes")
