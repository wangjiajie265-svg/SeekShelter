"""Generate a short, genuinely interleaved test file, with no private media inputs."""
from pathlib import Path
import argparse
import subprocess
import imageio_ffmpeg

parser = argparse.ArgumentParser()
parser.add_argument("out",type=Path)
args = parser.parse_args()
subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), "-n", "-loglevel", "error",
    "-f","lavfi","-i","testsrc2=size=320x192:rate=25:duration=18",
    "-f","lavfi","-i","sine=frequency=330:sample_rate=44100:duration=18",
    "-c:v","libx264","-preset","veryfast","-threads","2","-g","50","-sc_threshold","0","-bf","2",
    "-c:a","aac","-b:a","80k","-movflags","+faststart",str(args.out)],check=True)
