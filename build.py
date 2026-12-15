"""Bundle an auditable offline file using only the Python standard library."""
from pathlib import Path
import sys

root = Path(__file__).resolve().parent
src = root / 'web'
target = Path(sys.argv[1]) if len(sys.argv) > 1 else root/'dist'/('SeekShelter.html')
target.parent.mkdir(exist_ok=True, parents=True)
doc = (src/'index.html').read_text(encoding='utf8')
for part in ('design.css', 'core.js', 'mp4.js', 'app.js'):
    marker = '/* '+part+' */'
    assert doc.count(marker) == 1
    doc = doc.replace(marker, (src/part).read_text(encoding='utf8'))
target.write_text(doc, encoding='utf8', newline='\n')
print(target, target.stat().st_size)
