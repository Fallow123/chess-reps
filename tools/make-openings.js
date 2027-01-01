// Builds src/openings.js from the lichess chess-openings TSV files (CC0, https://github.com/lichess-org/chess-openings).
// Usage: node tools/make-openings.js path/to/a.tsv ... path/to/e.tsv
const fs = require('fs'); const path = require('path');
const { Chess } = require(path.join(__dirname, '..', 'vendor', 'chess.js'));
const rows = [];
for (const f of process.argv.slice(2)) for (const line of fs.readFileSync(f, 'utf8').split('\n').slice(1)) {
  const [eco, name, pgn] = line.split('\t'); if (!pgn) continue;
  const c = new Chess(); let ok = true;
  for (const t of pgn.replace(/\d+\./g, ' ').split(/\s+/).filter(Boolean)) if (!c.move(t)) { ok = false; break; }
  if (!ok) { console.error('skip', name, pgn); continue; }
  rows.push([c.fen().split(' ').slice(0, 4).join(' '), eco, name]);
}
fs.writeFileSync(path.join(__dirname, '..', 'src', 'openings.js'),
  '// Opening names from the lichess chess-openings dataset (CC0): https://github.com/lichess-org/chess-openings\n' +
  '// Rebuild with tools/make-openings.js. Each entry: [position (first four FEN fields), ECO code, name].\n' +
  'const ECO_RAW = ' + JSON.stringify(rows) + ';\n');
console.log(rows.length, 'openings');
