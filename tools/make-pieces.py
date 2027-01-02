# Builds src/pieces.js from lichess piece-set SVGs (see README for authors and licenses).
# Usage: python3 tools/make-pieces.py /path/to/pieces   (one folder per set, files wK.svg ... bP.svg)
import sys, os, json, re, urllib.parse
root = sys.argv[1]
SETS = ['cburnett', 'merida', 'chessnut', 'celtic', 'fantasy', 'totoy']
out = {}
for s in SETS:
    out[s] = {}
    for c in 'wb':
        for p in 'KQRBNP':
            t = open(os.path.join(root, s, c + p + '.svg'), encoding='utf-8').read()
            t = re.sub(r'<\?xml[^>]*>|<!DOCTYPE[^>]*>|<!--.*?-->', '', t, flags=re.S)
            t = re.sub(r'>\s+<', '><', t).strip()
            out[s][c + p] = 'data:image/svg+xml,' + urllib.parse.quote(t, safe=" =:/;,'()-.")
open(os.path.join(os.path.dirname(__file__), '..', 'src', 'pieces.js'), 'w').write(
    '// Piece sets from lichess (lila/public/piece). cburnett, merida: GPLv2+; chessnut: Apache 2.0; celtic, fantasy: MIT (Maurizio Monge); totoy: CC BY 4.0 (Kosal Sen).\nconst PIECE_SETS = ' + json.dumps(out, separators=(',', ':')) + ';\n')
