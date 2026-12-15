from pathlib import Path
import argparse
import json
from playwright.sync_api import sync_playwright

parser = argparse.ArgumentParser()
parser.add_argument("path", type=Path, nargs="?", default=Path("dist/SeekShelter.html"))
parser.add_argument("--channel")
parser.add_argument("--screens", type=Path)
args = parser.parse_args()
with sync_playwright() as pw:
    browser = pw.chromium.launch(channel=args.channel)
    page = browser.new_page(offline=True, viewport={"width": 1400, "height": 950})
    page.set_default_timeout(7000)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("request", lambda req: errors.append(req.url) if req.url.startswith("http") else None)
    page.goto(args.path.resolve().as_uri())
    loc = page.locator
    for width in (1400, 1024, 820, 320, 390):
        page.set_viewport_size({"width":width, "height":844})
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), width
        if args.screens and width in (1400,390):
            args.screens.mkdir(exist_ok=True, parents=True)
            img = "preview.png" if width == 1400 else "mobile.png"
            page.screenshot(path=args.screens / img, full_page=True)
    import struct
    import sys
    import tempfile
    sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"tools"))
    from cache import Cache
    assert loc("#pack").is_disabled()
    assert loc("#count").inner_text()=="5"
    loc("#add").click()
    assert loc("#count").inner_text()=="6"
    loc("#rows button").first.click()
    assert loc("#count").inner_text()=="5"
    loc("#delay").fill("0")
    loc("#reset").click()
    with page.expect_download() as event:
        loc("#save").click()
    demo=json.loads(event.value.path().read_text(encoding="utf8"))
    assert demo["total"]==2157528 and demo["synthetic"]
    def box(tag,data):
        return struct.pack(">I4s",len(data)+8,tag.encode())+data
    def ints(*values):
        return struct.pack(">"+len(values)*"I", *values)
    # A metadata fixture with co64, two chunks, variable size samples and a gap.
    video=box("mdat",b"A"*24+b"other"+b"C"*30)
    stbl = box("stsz",ints(0,0,3,12,12,30))
    stbl += box("stss",ints(0,2,1,3))
    stbl += box("stsc",ints(0,2,1,2,1,2,1,1))
    stbl += box("stts",ints(0,2,2,200,1,400))
    stbl += box("co64",ints(0,2,0,8,0,37))
    mdia = box("hdlr",ints(0,0)+b"vide")+box("mdhd",ints(0,0,0,1000))
    mdia += box("minf",box("stbl",stbl))
    video += box("moov",box("trak",box("mdia",mdia)))
    loc("#file").set_input_files({"name":"tiny.mp4","mimeType":"video/mp4","buffer":video})
    page.wait_for_function('document.querySelector("#name").textContent==="tiny.mp4"')
    loc("#delay").fill("0")
    assert loc("#pack").is_enabled()
    with page.expect_download() as event:
        loc("#pack").click()
    cache = Cache(event.value.path())
    with tempfile.TemporaryDirectory() as folder:
        src=Path(folder)/"synthetic.mp4"
        src.write_bytes(video)
        cache.verify(src)
        fetched=[]
        def fetch(a,b):
            fetched.append((a,b))
            return video[a:b]
        assert cache.read(0,len(video),fetch)==video
        assert cache.info["fileRanges"]==[[8,20],[37,67]]
        assert sum(b-a for a,b in fetched)==len(video)-42
    loc("#file").set_input_files({"name":"bad.mp4","mimeType":"video/mp4","buffer":b"short"})
    page.wait_for_function('document.querySelector("#notice").textContent.includes("样本表")')
    assert loc("#name").inner_text()=="tiny.mp4"
    assert not errors, errors
    browser.close()
    print("PASS offline desktop, mobile, interactions and exports")
