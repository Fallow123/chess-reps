import sys, subprocess, os
here = os.path.dirname(os.path.abspath(__file__)); site = os.path.join(here, '..')
# Two builds from the same parts: the openings app at the root, and the older full app (daily plan,
# endgame course, story) under classic/. Both read the same saved data in the browser.
def build(mode, base, out):
    tmp = os.path.join(site, 'body.html')
    subprocess.run([sys.executable, os.path.join(here, 'build.py'), tmp, mode, base], check=True, stdout=subprocess.DEVNULL)
    body = open(tmp).read(); os.remove(tmp)
    body = body.replace('<script src="https://cdn.jsdelivr.net/npm/chess.js@0.10.3/chess.js"></script>', '<script src="' + base + 'vendor/chess.js"></script>')
    title_end = body.index('</title>') + 8
    head = body[:title_end]
    html = '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">\n' + head + '\n<style>*,*::before,*::after{box-sizing:border-box}body{margin:0}img{max-width:100%}</style>\n</head>\n<body>\n' + body[title_end:] + '\n</body>\n</html>\n'
    os.makedirs(os.path.dirname(out), exist_ok=True)
    open(out, 'w').write(html)
    print('ok', mode, len(html))
build('openings', '', os.path.join(site, 'index.html'))
build('classic', '../', os.path.join(site, 'classic', 'index.html'))
