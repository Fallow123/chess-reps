// ---------- Repertoire app ----------
const $ = s => document.querySelector(s);
const h = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v != null && v !== false) e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat(3)) if (k != null && k !== false) e.append(k.nodeType ? k : document.createTextNode(k));
  return e;
};
/*PIECE*/
const pct = (pts, n) => n ? Math.round(100 * pts / n) + '%' : 'n/a';
const sideName = s => s === 'w' ? 'White' : 'Black';
const lineText = path => path.map((s, i) => (i % 2 === 0 ? (i / 2 + 1) + '.' : '') + s).join(' ') || 'the start';

// The root app is openings only; classic/ keeps the full app with the daily plan, story and endgames.
const OPEN = window.PS_MODE === 'openings';
const S = {
  side: 'w', tab: OPEN ? 'home' : 'today',
  settings: { mins: 40, cls: 'auto', rush: null }, plans: {}, stats: null,
  rep: { w: new Map(), b: new Map() }, alt: { w: {}, b: {} }, author: { w: {}, b: {} }, draft: { w: new Map(), b: new Map() }, notes: { w: {}, b: {} }, record: false,
  games: [], username: '', cards: {},
  path: [], game: new Chess(), sel: null, hint: null,
  drill: null, mp: null, th: null, lp: null, drillMode: 'lines', store: 'loading', batch: false, review: null, xgaps: { w: null, b: null }, checks: {},
};
let db = null;

function toast(msg) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true; }, 2600); }

// ---------- Saving ----------
const LS = { get(k) { try { return JSON.parse(localStorage.getItem('reps:' + k)); } catch { return null; } }, set(k, v) { try { localStorage.setItem('reps:' + k, JSON.stringify(v)); } catch {} } };
function applyTextSize(v) { document.documentElement.dataset.textsize = v || 'large'; }
applyTextSize(LS.get('textsize'));
const DOCS = { 'rep-w': 'rep/white', 'rep-b': 'rep/black', cards: 'drill/stats', settings: 'settings/main' };
const timers = {};
function save(what) {
  clearTimeout(timers[what]);
  timers[what] = setTimeout(async () => {
    const data = what === 'rep-w' ? { edges: repToEdges(S.rep.w), notes: cleanNotes(S.notes.w), author: S.author.w, alt: S.alt.w, updated: Date.now() }
      : what === 'rep-b' ? { edges: repToEdges(S.rep.b), notes: cleanNotes(S.notes.b), author: S.author.b, alt: S.alt.b, updated: Date.now() }
      : what === 'cards' ? { cards: S.cards, updated: Date.now() }
      : { username: S.username, mins: S.settings.mins, cls: S.settings.cls, rush: S.settings.rush, engine: S.settings.engine !== false, lichessToken: S.settings.lichessToken || '', lichessUser: S.settings.lichessUser || '', site: S.settings.site || 'chesscom' };
    if (db) { try { await db.doc(DOCS[what]).set(data); } catch (e) { toast(e && e.code === 'quota_exceeded' ? 'Storage is full. Remove some imported games.' : 'Could not save that change. Check your connection.'); } }
    else LS.set(DOCS[what], data);
  }, 600);
}
async function saveGames(batch) {
  const id = 'b' + Date.now().toString(36);
  for (let i = 0, j = 0; i < batch.length; i += 350, j++) {
    const data = { list: batch.slice(i, i + 350), added: Date.now() };
    if (db) await db.doc('games/' + id + '-' + j).set(data);
    else { const all = LS.get('games') || {}; all[id + '-' + j] = data; LS.set('games', all); }
  }
}
async function clearGames() {
  try {
    if (db) { const snap = await db.collection('games').limit(1000).get(); for (const d of snap.docs) await db.doc('games/' + d.id).delete(); }
    else LS.set('games', {});
  } catch { return toast('Could not remove the games. Try again.'); }
  S.games = []; refresh(); render(); toast('Imported games removed');
}
// Drop games that are not yours any more (say, after linking a different chess.com account) and store the rest.
async function removeGames(drop) {
  const keep = S.games.filter(g => !drop(g)); if (keep.length === S.games.length) return 0;
  const n = S.games.length - keep.length;
  if (db) { const snap = await db.collection('games').limit(1000).get(); for (const d of snap.docs) await db.doc('games/' + d.id).delete(); }
  else LS.set('games', {});
  S.games = keep; if (keep.length) await saveGames(keep);
  refresh(); return n;
}
// Games from an account other than the one linked now. Older games have no owner recorded, so they go too and the sync brings yours back.
const notFrom = (src, user) => g => srcOf(g) === src && g.who !== String(user || '').toLowerCase();
async function load() {
  S.xgaps = { w: LS.get('xgaps-w'), b: LS.get('xgaps-b') }; S.li = LS.get('li') || {};
  try { db = window.claude && window.claude.use ? await window.claude.use('db') : null; } catch { db = null; }
  const get = async p => { if (db) { const s = await db.doc(p).get(); return s.exists ? s.data() : null; } return LS.get(p); };
  try {
    const [w, b, cards, set] = await Promise.all([get('rep/white'), get('rep/black'), get('drill/stats'), get('settings/main')]);
    S.rep.w = repFromEdges(w && w.edges); S.rep.b = repFromEdges(b && b.edges);
    const nn = o => { const out = {}; for (const [k, v] of Object.entries(o || {})) { const nk = normKey(k); out[nk] = out[nk] ? out[nk] + '\n' + v : v; } return out; };
    S.notes = { w: nn(w && w.notes), b: nn(b && b.notes) };
    const na = o => { const out = {}; for (const [k, v] of Object.entries(o || {})) out[normKey(k)] = v; return out; };
    S.alt = { w: na(w && w.alt), b: na(b && b.alt) }; S.author = { w: nn(w && w.author), b: nn(b && b.author) }; S.record = !!LS.get('record');
    S.draft.w = repFromEdges(LS.get('draft-w')); S.draft.b = repFromEdges(LS.get('draft-b'));
    // Prep used to be seeded from games. Those moves become drafts until you confirm them.
    if (!LS.get('prep-v2')) {
      for (const sd of ['w', 'b']) if (S.rep[sd].size) { S.draft[sd] = S.rep[sd]; S.rep[sd] = new Map(); saveDraft(sd); save('rep-' + sd); S.movedToDraft = true; }
      LS.set('prep-v2', true);
    }
    S.cards = cards && cards.cards ? JSON.parse(JSON.stringify(cards.cards)) : {};
    S.username = (set && set.username) || '';
    if (set) S.settings = { mins: set.mins || 40, cls: set.cls || 'auto', rush: set.rush || null, engine: set.engine !== false, lichessToken: set.lichessToken || '', lichessUser: set.lichessUser || '', site: set.site || 'chesscom' };
    S.stats = await get('stats/main');
    const planDocs = db ? (await db.collection('plans').limit(120).get()).docs.map(d => [d.id, d.data()]) : Object.entries(LS.get('plans') || {});
    for (const [id, d] of planDocs) S.plans[id] = JSON.parse(JSON.stringify(d));
    const docs = db ? (await db.collection('games').limit(1000).get()).docs.map(d => d.data()) : Object.values(LS.get('games') || {});
    const seen = new Set(); S.games = [];
    for (const d of docs) for (const g of d.list || []) if (!seen.has(g.id)) { seen.add(g.id); S.games.push(g); }
    S.store = db ? 'cloud' : 'local';
  } catch { S.store = 'error'; }
  if (S.analysis) { S.record = false; S.tab = 'build'; goTo(S.analysis.path); }
  refresh(); ensurePlan(); render();
  if (!S.analysis) autoSync();
}

// ---------- Derived state ----------
let D = { idx: new Map(), gaps: { list: [], games: 0, avgBook: 0, early: 0 }, ends: [], lines: [], due: [] };
const lineId = l => hashStr(S.side + ':' + l.join(' '));
const depthTarget = () => tierFor(D.profile && D.profile.elo).depth;
// Ratings differ between sites, so the profile reads the main site's games when there are enough.
const srcOf = g => g.src || (g.url && g.url.includes('lichess.org') ? 'lichess' : 'chesscom');
// One sample everywhere: your last 150 games on both sites and every time control.
// Ratings stay per site and time control; "your site" is the one with the time control you play most lately.
const SAMPLE = 150;
function mySite() {
  if (D.profile && D.profile.mainSite) return D.profile.mainSite;
  const want = onLichess() ? 'lichess' : 'chesscom', other = want === 'lichess' ? 'chesscom' : 'lichess';
  const n = s => S.games.filter(g => srcOf(g) === s).length;
  if (n(other) < 20) return want; if (n(want) < 20) return other;
  // Both sites have enough games: your story follows the one you have played more on lately.
  const recent = s => S.games.filter(g => srcOf(g) === s && gameTime(g) > Date.now() - 30 * 864e5).length;
  return recent(other) > recent(want) ? other : want;
}
function myGames() { return S.games.slice().sort((a, b) => gameTime(a) - gameTime(b)).slice(-SAMPLE); }
// A learned line that a new import makes longer keeps its progress: it takes over the card of the old, shorter line,
// comes up now, and its walkthrough starts where the new moves begin (grow = how many moves were already learned).
function inheritCards(sd, lines) {
  let n = 0; const now = Date.now();
  for (const l of lines) {
    const id = hashStr(sd + ':' + l.join(' ')); if (S.cards[id]) continue;
    for (let k = l.length - 1; k > 0; k--) { const old = S.cards[hashStr(sd + ':' + l.slice(0, k).join(' '))]; if (old) { S.cards[id] = { iv: 0, n: old.n || 0, miss: old.miss || 0, due: now, last: old.last, grow: k }; n++; break; } }
  }
  return n;
}
function refresh() {
  const rep = S.rep[S.side];
  D.idx = gameIndex(S.games, S.side);
  D.gaps = analyzeGaps(rep, S.games, S.side, depthTarget());
  D.ends = openEnds(rep, S.side);
  D.lines = trainLines(S.side);
  const other = S.side === 'w' ? 'b' : 'w'; if (inheritCards(S.side, D.lines) + inheritCards(other, trainLines(other))) save('cards');
  D.map = repMap(S.side);
  const now = Date.now();
  D.due = D.lines.filter(l => { const c = S.cards[lineId(l)]; return !c || c.due <= now; });
  const live = onLichess() && S.li && S.li.ratings || null;
  const sig = S.games.length + ':' + ((S.games[S.games.length - 1] || {}).id || '') + JSON.stringify(live);
  if (D.pKey !== sig) {
    D.pKey = sig; const mg = myGames(); D.profile = computeProfile(mg);
    // A game's PGN carries the rating from before it was played. lichess's profile has the rating now.
    if (D.profile && live) { for (const c of Object.values(D.profile.classes)) if (c.site === 'lichess' && live[c.cls]) { c.last = live[c.cls]; c.peak = Math.max(c.peak, live[c.cls]); c.trend = c.first ? c.last - c.first : 0; } D.profile.elo = D.profile.classes[D.profile.mainKey].last; }
    D.recentLosses = mg.filter(g => g.score === 0).sort((a, b) => gameTime(b) - gameTime(a)).slice(0, 5);
  }
  D.gapsBoth = { w: analyzeGaps(S.rep.w, S.games, 'w', depthTarget()), b: analyzeGaps(S.rep.b, S.games, 'b', depthTarget()) };
  D.linesBoth = { w: S.side === 'w' ? D.lines.length : trainLines('w').length, b: S.side === 'b' ? D.lines.length : trainLines('b').length };
  D.dueBoth = { w: 0, b: 0 };
  for (const sd of ['w', 'b']) D.dueBoth[sd] = (sd === S.side ? D.lines : trainLines(sd)).filter(l => { const c = S.cards[hashStr(sd + ':' + l.join(' '))]; return !c || c.due <= now; }).length;
  D.weak = weaknesses(D.profile, D.gapsBoth, D.linesBoth);
  const gc = D.gaps.list.filter(g => g.type !== 'short').length + D.ends.length;
  $('#count-gaps').textContent = gc ? String(gc) : '';
  const dc = (D.lines.length ? D.due.length : 0) + (OPEN ? 0 : mpDue().length); $('#count-drill').textContent = dc ? String(dc) : '';
}

// ---------- Board ----------
// Piece style: a lichess set (src/pieces.js), or 'original' for the app's own drawn pieces. Device setting.
const PIECE_STYLES = [['cburnett', 'Classic'], ['merida', 'Merida'], ['chessnut', 'Chessnut'], ['celtic', 'Celtic'], ['fantasy', 'Fantasy'], ['totoy', 'Minimal'], ['original', 'Original']];
const pieceStyle = () => { const v = LS.get('pieces'); return v === 'original' || (typeof PIECE_SETS !== 'undefined' && PIECE_SETS[v]) ? v : 'cburnett'; };
function pieceEl(p, st = pieceStyle()) {
  const d = document.createElement('div');
  d.className = 'piece ' + p.color;
  if (st !== 'original' && typeof PIECE_SETS !== 'undefined') { d.classList.add('pimg'); const im = document.createElement('img'); im.alt = ''; im.draggable = false; im.src = PIECE_SETS[st][p.color + p.type.toUpperCase()]; d.append(im); return d; }
  d.innerHTML = '<svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg"><g>' + PIECE[p.type] + '</g></svg>';
  return d;
}
const mpOn = () => S.tab === 'drill' && S.drillMode === 'mistakes';
const thOn = () => S.tab === 'drill' && S.drillMode === 'threats';
const lpOn = () => S.tab === 'drill' && S.drillMode === 'loose';
const boardGame = () => (lpOn() ? (S.lp && !S.lp.done && S.lp.game ? S.lp.game : new Chess()) : thOn() ? (S.th && !S.th.done && S.th.game && !S.th.loading ? S.th.game : new Chess()) : mpOn() ? (S.mp && !S.mp.done ? S.mp.game : new Chess()) : S.tab === 'drill' && S.drill && !S.drill.done ? S.drill.game : S.tab === 'games' && S.review ? reviewGame() : S.game);
function canMove() {
  if (lpOn()) return false;
  if (thOn()) { const d = S.th; return !!(d && !d.done && !d.finished && !d.loading && !d.checking); }
  if (mpOn()) { const d = S.mp; return !!(d && !d.done && !d.finished && !d.checking && d.game.turn() === d.p.g.me); }
  if (S.tab === 'drill') { const d = S.drill; return d && !d.done && !d.finished && !d.busy && d.game.turn() === S.side; }
  return S.tab === 'build' || S.tab === 'gaps';
}
function renderBoard() {
  const g = boardGame(); const b = $('#rw-board'); b.replaceChildren();
  const flip = (S.tab === 'games' && S.review ? S.review.g.me : lpOn() && S.lp && S.lp.p && !S.lp.done ? S.lp.p.me : thOn() && S.th && S.th.p && !S.th.done && !S.th.loading ? S.th.p.me : mpOn() && S.mp && !S.mp.done ? S.mp.p.g.me : S.side) === 'b'; const hist = g.history({ verbose: true }); const last = thOn() && S.th && S.th.p && !S.th.done && !S.th.loading ? S.th.p.last : lpOn() && S.lp && S.lp.p && !S.lp.done ? S.lp.p.last : hist[hist.length - 1];
  const targets = S.sel ? g.moves({ square: S.sel, verbose: true }) : [];
  const live = canMove();
  for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) {
    const file = flip ? 7 - f : f, rank = flip ? r + 1 : 8 - r;
    const sq = 'abcdefgh'[file] + rank; const p = g.get(sq);
    const cls = ['sq', (file + rank) % 2 ? 'dark' : 'light'];
    if (last && last.from === sq) cls.push('from');
    if (last && last.to === sq) cls.push('to');
    if (S.sel === sq) cls.push('sel');
    if (S.hint && (S.hint.from === sq || S.hint.to === sq)) cls.push('hint');
    if (lpOn()) { const mk = looseMark(sq); if (mk) cls.push(mk); if (p && S.lp && !S.lp.checked && !S.lp.done) cls.push('pickable'); }
    const t = targets.find(m => m.to === sq); if (t) cls.push('target', 'pickable'); if (t && p) cls.push('occupied');
    if (live && p && p.color === g.turn()) cls.push('pickable');
    const btn = h('button', { class: cls.join(' '), 'data-sq': sq, 'aria-label': sq + (p ? ' ' + (p.color === 'w' ? 'white ' : 'black ') + ({ k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' })[p.type] : ''), onclick: () => clickSq(sq) });
    if (p) btn.append(pieceEl(p));
    if (r === 7) btn.append(h('span', { class: 'coord' }, 'abcdefgh'[file]));
    if (f === 0) btn.append(h('span', { class: 'coord rank' }, String(rank)));
    b.append(btn);
  }
  if (S.hint && S.hint.arrow) b.append(arrowSvg(S.hint.from, S.hint.to, flip));
}
// A green arrow from one square to another, drawn over the board: the move to play in a walkthrough.
function arrowSvg(from, to, flip) {
  const xy = sq => { let f = 'abcdefgh'.indexOf(sq[0]), r = 8 - +sq[1]; if (flip) { f = 7 - f; r = 7 - r; } return [f * 10 + 5, r * 10 + 5]; };
  const [x1, y1] = xy(from), [x2, y2] = xy(to); const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy) || 1;
  // Slim shaft that starts at the edge of the piece and stops where the head begins, so nothing overlaps.
  const ux = dx / len, uy = dy / len, hl = 3.2, hw = 2.3, ex = x2 - ux * (hl + 0.8), ey = y2 - uy * (hl + 0.8), sx = x1 + ux * 3.2, sy = y1 + uy * 3.2;
  const px = -uy, py = ux, tx = x2 - ux * 0.8, ty = y2 - uy * 0.8;
  const el = document.createElement('div'); el.className = 'arrow';
  el.innerHTML = `<svg viewBox="0 0 80 80" aria-hidden="true"><g><line x1="${sx}" y1="${sy}" x2="${ex + ux * 0.3}" y2="${ey + uy * 0.3}" stroke-width="1.5" stroke-linecap="butt"/><polygon points="${tx},${ty} ${ex + px * hw},${ey + py * hw} ${ex - px * hw},${ey - py * hw}"/></g></svg>`;
  return el;
}
// Drag and drop, alongside click-click: press on one of your pieces, drag it, and let go on the square.
const DRAG = { from: null, ghost: null, moved: false, x: 0, y: 0, id: null };
function dragEnd(cancel) {
  if (DRAG.ghost) DRAG.ghost.remove();
  const from = DRAG.from; DRAG.from = null; DRAG.ghost = null; DRAG.id = null;
  return cancel ? null : from;
}
(() => {
  const board = $('#rw-board'); if (!board) return;
  board.addEventListener('pointerdown', e => {
    DRAG.justDropped = false;
    if (e.button !== 0 || lpOn() || !canMove()) return;
    const el = e.target.closest('.sq'); if (!el) return; const sq = el.dataset.sq;
    const g = boardGame(); const p = g.get(sq); if (!p || p.color !== g.turn()) return;
    // A press on a target square while a piece is selected is a normal click move.
    if (S.sel && g.moves({ square: S.sel, verbose: true }).some(m => m.to === sq) && S.sel !== sq) return;
    DRAG.wasSel = S.sel === sq; DRAG.from = sq; DRAG.moved = false; DRAG.x = e.clientX; DRAG.y = e.clientY; DRAG.id = e.pointerId;
    S.sel = sq; renderBoard();
    const src = board.querySelector(`[data-sq="${sq}"]`); const r = src.getBoundingClientRect();
    const ghost = pieceEl(p); ghost.classList.add('ghost'); ghost.style.width = r.width * .95 + 'px'; ghost.style.height = r.height * .95 + 'px';
    ghost.style.left = e.clientX + 'px'; ghost.style.top = e.clientY + 'px'; ghost.hidden = true;
    $('#rw').append(ghost); DRAG.ghost = ghost; DRAG.w = r.width;
    try { board.setPointerCapture(e.pointerId); } catch {}
    e.preventDefault();
  });
  board.addEventListener('pointermove', e => {
    if (!DRAG.from || e.pointerId !== DRAG.id) return;
    if (!DRAG.moved && Math.hypot(e.clientX - DRAG.x, e.clientY - DRAG.y) < 6) return;
    if (!DRAG.moved) { DRAG.moved = true; DRAG.ghost.hidden = false; const src = board.querySelector(`[data-sq="${DRAG.from}"] .piece`); if (src) src.style.opacity = '.25'; }
    DRAG.ghost.style.left = e.clientX + 'px'; DRAG.ghost.style.top = e.clientY + 'px';
  });
  board.addEventListener('pointerup', e => {
    if (!DRAG.from || e.pointerId !== DRAG.id) return;
    const moved = DRAG.moved; if (DRAG.ghost) DRAG.ghost.hidden = true;
    const over = document.elementFromPoint(e.clientX, e.clientY); const to = over && over.closest && over.closest('#rw-board .sq');
    const from = dragEnd();
    // This press is fully handled here, so the click that follows (on touch it lands on the redrawn square) is swallowed.
    DRAG.justDropped = true;
    if (!moved) { if (DRAG.wasSel) { S.sel = null; renderBoard(); } return; } // a plain click selects (or unselects); click-click carries on
    if (to && to.dataset.sq !== from) { S.sel = from; clickSq(to.dataset.sq); if (S.sel === from) { S.sel = null; renderBoard(); } }
    else { S.sel = null; renderBoard(); }
  });
  board.addEventListener('pointercancel', () => { if (DRAG.from) { dragEnd(true); S.sel = null; renderBoard(); } });
  // The click that follows a drop must not act as a second click.
  board.addEventListener('click', e => { if (DRAG.justDropped) { DRAG.justDropped = false; e.stopPropagation(); e.preventDefault(); } }, true);
})();
function clickSq(sq) {
  if (lpOn()) return looseClick(sq);
  if (!canMove()) return;
  const g = boardGame();
  if (S.sel) {
    const opts = g.moves({ square: S.sel, verbose: true }).filter(m => m.to === sq);
    if (opts.length) { const mv = opts.find(m => !m.promotion || m.promotion === 'q') || opts[0]; S.sel = null; userMove(mv.san); return; }
  }
  const p = g.get(sq);
  S.sel = p && p.color === g.turn() && S.sel !== sq ? sq : null;
  renderBoard();
}
// Move sounds, made on the fly with Web Audio (no sound files). Device setting, on by default.
const SFX = { ctx: null };
const soundOn = () => LS.get('sound') !== false;
function sfx(m) {
  if (!m || !soundOn()) return;
  try {
    const A = SFX.ctx || (SFX.ctx = new (window.AudioContext || window.webkitAudioContext)());
    if (A.state === 'suspended') A.resume();
    const knock = (at, freq, vol, len) => {
      const t = A.currentTime + at, n = Math.floor(A.sampleRate * len), buf = A.createBuffer(1, n, A.sampleRate), d = buf.getChannelData(0);
      for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 4);
      const src = A.createBufferSource(); src.buffer = buf;
      const f = A.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = 1.4;
      const g = A.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + len);
      src.connect(f); f.connect(g); g.connect(A.destination); src.start(t);
    };
    const tone = (at, freq, vol, len) => {
      const t = A.currentTime + at, o = A.createOscillator(), g = A.createGain(); o.type = 'sine'; o.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
      o.connect(g); g.connect(A.destination); o.start(t); o.stop(t + len + 0.02);
    };
    const san = m.san || '';
    if (m.captured || san.includes('x')) { knock(0, 1500, 1.1, 0.09); knock(0.055, 900, 0.9, 0.11); }
    else knock(0, 1100, 1.0, 0.1);
    if (san.includes('O-O')) knock(0.09, 1100, 0.8, 0.1);
    if (/[+#]/.test(san)) tone(0.04, 880, 0.12, 0.22);
  } catch (e) { /* no audio here */ }
}
function userMove(san) {
  if (thOn()) return threatAnswer(san);
  if (mpOn()) return mpMove(san);
  if (S.tab === 'drill') return drillMove(san);
  if (S.tab === 'gaps') S.tab = 'build';
  // On Build, moves explore. Nothing joins your prep until you save it, unless Record is on.
  sfx(S.game.move(san)); S.path.push(san); S.hint = null;
  if (S.record && S.tab === 'build') return saveLine(S.path, true);
  render();
}
// Your own notes, one per position (so a transposition finds the same note). Saved with the repertoire.
function cleanNotes(n) { const o = {}; for (const [k, v] of Object.entries(n || {})) { const t = String(v || '').trim(); if (t) o[k] = t.slice(0, 2000); } return o; }
const authorAt = (side, fen) => (S.author[side] || {})[posKey(fen)] || '';
const noteAt = (side, fen) => (S.notes[side] || {})[posKey(fen)] || '';
const fenAfter = path => { const c = new Chess(); for (const s of path) c.move(s); return c.fen(); };
function setNote(side, fen, text) { S.notes[side][posKey(fen)] = text; save('rep-' + side); }
const firstLine = (t, n = 70) => { const l = String(t).split('\n')[0].trim(); return l.length > n ? l.slice(0, n - 1) + '…' : l; };
// The name a line goes by: the first line of the last note along it.
// Opening names (lichess chess-openings). A position without its own name takes the name of the last named position on the way there.
let ECO = null;
function ecoAt(fen) { if (typeof ECO_RAW === 'undefined') return null; if (!ECO) { ECO = new Map(); for (const [k, eco, name] of ECO_RAW) ECO.set(normKey(k), { eco, name }); } return ECO.get(posKey(fen)) || null; }
function openingOf(path) { const c = new Chess(); let best = null; for (const s of path) { if (!c.move(s)) break; const o = ecoAt(c.fen()); if (o) best = o; } return best; }
const ecoName = path => { const o = openingOf(path); return o ? o.name : ''; };
// The name a move leads to, only when it is a new name for that move.
function moveName(fen, san) { const c = new Chess(fen); if (!c.move(san)) return ''; const o = ecoAt(c.fen()); return o ? o.name : ''; }
const nameTag = path => { const n = ecoName(path); return n ? h('div', { class: 'opname gapname' }, n) : null; };
function lineLabel(side, line) { const c = new Chess(); let lab = ''; for (const s of line) { if (!c.move(s)) break; const n = noteAt(side, c.fen()); if (n) lab = firstLine(n); } return lab || ecoName(line); }
function saveDraft(sd) { LS.set('draft-' + sd, repToEdges(S.draft[sd])); }
const inMap = (m, path, i) => { const c = new Chess(); for (let j = 0; j < i; j++) c.move(path[j]); return (m.get(posKey(c.fen())) || []).includes(path[i]); };
const inPrep = (path, i) => inMap(S.rep[S.side], path, i);
// Save every move of a line into your prep, and drop them from drafts.
function saveLine(path, quiet) {
  const rep = S.rep[S.side], dr = S.draft[S.side]; const c = new Chess(); let added = 0;
  for (const s of path) { const k = posKey(c.fen()); if (!rep.has(k)) rep.set(k, []); if (!rep.get(k).includes(s)) { rep.get(k).push(s); added++; }
    if (dr.has(k)) { dr.set(k, dr.get(k).filter(x => x !== s)); if (!dr.get(k).length) dr.delete(k); } c.move(s); }
  save('rep-' + S.side); saveDraft(S.side); refresh(); render();
  if (!quiet) toast(added ? `Saved ${added} move${added > 1 ? 's' : ''} to your ${sideName(S.side)} prep` : 'Already in your prep');
}
function discardDraft(k, s) { const dr = S.draft[S.side]; dr.set(k, (dr.get(k) || []).filter(x => x !== s)); if (!dr.get(k).length) dr.delete(k); saveDraft(S.side); render(); }
function goTo(path) { S.game = new Chess(); S.path = []; for (const s of path) { if (!S.game.move(s)) break; S.path.push(s); } S.sel = null; S.hint = null; }
const nav = path => () => { goTo(path); render(); };

// ---------- Build ----------
function renderBuild(panel, bar) {
  const rep = S.rep[S.side]; const k = posKey(S.game.fen()); const list = rep.get(k) || [];
  const mine = S.game.turn() === S.side;
  bar.append(
    h('button', { class: 'btn quiet tiny', onclick: nav([]), 'aria-label': 'Back to the start' }, 'Start'),
    h('button', { class: 'btn quiet tiny', onclick: nav(S.path.slice(0, -1)), disabled: !S.path.length }, 'Back'),
    h('button', { class: 'btn quiet tiny', onclick: () => list.length && nav(S.path.concat(list[0]))(), disabled: !list.length }, 'Forward'),
    h('span', { class: 'grow' }),
    pgnImportBtn(),
    h('span', { class: 'store' }, { cloud: 'Saved to your account', local: 'Saved in this browser', loading: 'Loading…', error: 'Could not load saved data' }[S.store]));

  const sn = sideName(S.side);
  if (S.analysis) panel.append(h('section', { class: 'learnbar anbar' },
    h('span', { class: 'lb-text' }, h('b', {}, 'Analysis board. '), 'Try any moves and the engine follows. Nothing is saved unless you press Save line.'),
    h('a', { class: 'btn quiet tiny', href: 'https://lichess.org/analysis/' + S.game.fen().replace(/ /g, '_'), target: '_blank', rel: 'noopener' }, 'Open on lichess ↗')));
  if (S.analysis && engineOk()) panel.append(engineSection());
  else panel.append(h('section', { class: 'sec recbar' + (S.record ? ' on' : '') },
    h('button', { class: 'btn' + (S.record ? '' : ' quiet'), 'aria-pressed': String(S.record), onclick: () => { S.record = !S.record; LS.set('record', S.record); if (S.record && S.path.length && S.path.some((_, i) => !inPrep(S.path, i))) saveLine(S.path); else render(); } }, S.record ? '● Recording' : 'Record as I play'),
    h('p', { class: 'note' }, S.record ? 'Saving every move you play. Back, then another move, adds a sideline.' : 'Saves every move you play, handy while following a video.')));
  const FD = S.fromDrill && S.drill && !S.drill.done ? S.fromDrill : null;
  if (FD) panel.append(h('div', { class: 'learnbar frombar' },
    h('span', { class: 'lb-text' }, 'Building on from your practice line. Pick from the common moves below or play your own, then press Save line.'),
    h('div', { class: 'row', style: 'gap:8px;flex-wrap:nowrap' },
      S.path.join(' ') !== FD.line.join(' ') ? h('button', { class: 'btn quiet tiny', onclick: nav(FD.line) }, 'Line end') : null,
      h('button', { class: 'btn tiny', onclick: backToDrill }, 'Back to practice'))));
  const toLearn = l => { const c = S.cards[lineId(l)]; return !c || c.grow != null; };
  const fresh = FD ? [] : D.lines.filter(toLearn);
  if (!FD && !S.analysis && D.lines.length) {
    const all = learnedOf(S.side, D.lines);
    const branch = S.path.length ? trainLines(S.side, S.path) : [];
    const bst = branch.length && branch.length < D.lines.length ? learnedOf(S.side, branch) : null;
    const bFresh = bst ? branch.filter(toLearn) : [];
    panel.append(h('section', { class: 'learnbox' },
      learnedBar(all, `${sideName(S.side)} lines learned`),
      bst ? learnedBar(bst, 'learned after this move') : null,
      fresh.length ? h('div', { class: 'row', style: 'gap:8px' },
        h('button', { class: 'btn tiny', onclick: () => { S.tab = 'drill'; S.drill = null; goTo([]); render(); startDrill(fresh); } }, `Learn ${fresh.length} new`),
        bFresh.length && bFresh.length < fresh.length ? h('button', { class: 'btn quiet tiny', onclick: () => { S.tab = 'drill'; S.drill = null; render(); startDrill(bFresh); } }, `Only the ${bFresh.length} from here`) : null) : null));
  }
  const line = h('div', { class: 'moveline' });
  if (!S.path.length) line.append(h('span', { class: 'empty' }, 'Starting position. Play a move or pick one below to look at it.'));
  const saved = S.path.map((_, i) => inPrep(S.path, i)); const firstOff = saved.indexOf(false);
  S.path.forEach((s, i) => { if (i % 2 === 0) line.append(h('span', { class: 'no' }, (i / 2 + 1) + '.')); line.append(h('button', { class: (i === S.path.length - 1 ? 'cur ' : '') + (saved[i] ? '' : 'unsaved'), onclick: nav(S.path.slice(0, i + 1)) }, s)); });
  const curName = ecoName(S.path);
  const lineSec = h('section', { class: 'sec' }, h('h2', {}, 'Current line'), curName ? h('p', { class: 'opname' }, curName, openingOf(S.path) ? h('span', { class: 'eco' }, openingOf(S.path).eco) : null) : null, line);
  if (firstOff >= 0) { const n = S.path.length - firstOff; lineSec.append(h('div', { class: 'savebar slim', title: OPEN ? 'Only saved moves count in Gaps and Practice.' : 'Only saved moves count in Gaps, Drill and your daily plan.' },
    h('span', { class: 'sb-text' }, n > 1 ? `${n} moves not saved` : 'Not saved yet'),
    h('button', { class: 'btn tiny', onclick: () => saveLine(S.path) }, 'Save line'),
    h('button', { class: 'btn quiet tiny', onclick: nav(S.path.slice(0, firstOff)) }, 'Undo'))); }
  panel.append(lineSec);
  // Building on from practice: the common moves here come first.
  if (FD) panel.append(explorerSection());
  if (S.path.length) {
    const fen = S.game.fen(); const side = S.side; let t = null;
    const ta = h('textarea', { class: 'notebox', 'aria-label': 'Your note for this position', placeholder: 'The plan from the video, in your words. Drill shows it here.',
      oninput: e => { const v = e.target.value; clearTimeout(t); t = setTimeout(() => setNote(side, fen, v), 400); },
      onblur: e => { clearTimeout(t); setNote(side, fen, e.target.value); } }, noteAt(side, fen));
    const au = authorAt(side, fen); if (au) panel.append(h('section', { class: 'author' }, h('p', { class: 'au-h' }, 'The author says'), h('p', { class: 'au-t' }, au)));
    panel.append(h('section', { class: 'sec' }, h('h3', {}, 'Your note on this position'), ta, h('p', { class: 'note' }, 'The first line also names the line in your Drill list.')));
  }
  if (S.movedToDraft && !LS.get('draft-note')) panel.append(h('section', { class: 'card acard' }, h('b', {}, 'Your prep is now only what you save'),
    h('p', { class: 'note' }, 'Moves that were filled in from your games are now drafts, marked below in each position. Confirm the ones you want as your standard and discard the rest. Until then, Gaps, Drill and your plan ignore them.'),
    h('div', { class: 'row' }, h('button', { class: 'btn quiet tiny', onclick: () => { LS.set('draft-note', true); render(); } }, 'Got it'))));

  const idx = D.idx.get(k); const drafts = (S.draft[S.side].get(k) || []).filter(s => !list.includes(s));
  const ul = h('ul', { class: 'list' });
  const statText = s => { const st = idx && idx.get(s); return st ? `${st.n} of your games · you scored ${pct(st.pts, st.scored)}` : 'Not seen in your games yet'; };
  const notePrev = s => { const c = new Chess(S.game.fen()); if (!c.move(s)) return null; const n = noteAt(S.side, c.fen()); return n ? h('span', { class: 'notep' }, firstLine(n, 90)) : null; };
  const mvName = s => { const n = moveName(S.game.fen(), s); return n ? h('span', { class: 'mvname' }, n) : null; };
  for (const s of list) ul.append(h('li', { class: 'item' },
    h('button', { class: 'go', onclick: nav(S.path.concat(s)) }, h('span', { class: 'san' }, s), h('span', { class: 'meta' }, mvName(s), statText(s), notePrev(s))),
    h('span', { class: 'tag ' + (mine && S.alt[S.side][k] && S.alt[S.side][k] !== 'both' && S.alt[S.side][k] !== s ? 'dim' : 'ok') }, mine && S.alt[S.side][k] && S.alt[S.side][k] !== 'both' && S.alt[S.side][k] !== s ? 'not trained' : list[0] === s && mine ? 'main' : 'saved'),
    mine && list.length > 1 && list[0] !== s ? h('button', { class: 'btn quiet tiny', onclick: () => makeMain(S.side, k, s) }, 'Make main') : null,
    h('button', { class: 'btn quiet tiny danger', 'aria-label': 'Remove ' + s, onclick: () => { rep.set(k, list.filter(x => x !== s)); save('rep-' + S.side); refresh(); render(); toast(s + ' removed, with everything after it'); } }, 'Remove')));
  for (const s of drafts) ul.append(h('li', { class: 'item draft' },
    h('button', { class: 'go', onclick: nav(S.path.concat(s)) }, h('span', { class: 'san' }, s), h('span', { class: 'meta' }, mvName(s), statText(s), notePrev(s))),
    h('span', { class: 'tag warn' }, 'draft'),
    h('button', { class: 'btn tiny', onclick: () => saveLine(S.path.concat(s)) }, 'Confirm'),
    h('button', { class: 'btn quiet tiny', onclick: () => discardDraft(k, s) }, 'Discard')));
  if (!list.length && !drafts.length) ul.append(h('li', { class: 'empty' }, mine ? 'No move saved here. Look at the suggestions below, play the one you want, then save the line.' : 'No replies saved. Save the ones you expect to meet, starting with the most common.'));
  const afterMoves = () => { if (S.analysis ? !engineOk() : (S.settings.engine !== false || !engineOk())) panel.append(engineSection()); if (!FD) panel.append(explorerSection()); };
  const others = D.map && S.path.length ? [D.map.first.get(k)].concat(D.map.extra.get(k) || []).filter(p => p && p.join(' ') !== S.path.join(' ')) : [];
  if (others.length) panel.append(h('p', { class: 'lnote tip' }, `Same position as after ${others.slice(0, 2).map(lineText).join(' and ')}. What you save here counts for both move orders, and Practice drills what follows once.`));
  if (mine && list.length > 1) { const ch = S.alt[S.side][k]; panel.append(h('section', { class: 'altbox' },
    h('p', { class: 'note', style: 'margin:0;color:var(--bone)' }, ch && ch !== 'both' ? `You have ${list.length} moves saved here and train only ${ch}. The other${list.length > 2 ? 's stay' : ' stays'} saved as an alternative.` : ch === 'both' ? `You have ${list.length} moves saved here and train all of them.` : `You have ${list.length} moves saved here: ${list.join(' and ')}. ${list[0]} is the main line in what you saved it from. The engine and the lichess numbers below help you compare. Which do you want to train?`),
    altChoiceRow(S.side, k, list))); }
  panel.append(h('section', { class: 'sec' },
    h('h3', {}, mine ? 'Your move' : 'Their replies'),
    h('p', { class: 'ask' }, mine ? 'Your saved move here. Keep one main move; a second one is a sideline, and drills ask for both.' : 'The replies you have prepared for. Save every reply you meet often at your level.'),
    ul));
  afterMoves();
  if (!S.path.length) panel.append(holesSection());

  if (idx && idx.size) {
    const rows = [...idx.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 8);
    const top = rows[0][1].n;
    const u2 = h('ul', { class: 'list' });
    for (const [s, e] of rows) {
      const covered = list.includes(s);
      u2.append(h('li', { class: 'item' },
        h('button', { class: 'go', onclick: () => userMove(s), title: 'Look at ' + s },
          h('span', { class: 'san' }, s), h('span', { class: 'meter' }, h('i', { style: `width:${Math.round(100 * e.n / top)}%` })),
          h('span', { class: 'meta' }, `${e.n}× · you scored ${pct(e.pts, e.scored)}`)),
        covered ? h('span', { class: 'tag ok' }, 'in your prep') : saveBtn(s, mine ? '' : 'gap')));
    }
    panel.append(h('section', { class: 'sec' }, h('h2', {}, 'In your games from here'), u2));
  }

  const ta = h('textarea', { id: 'rw-bulk', placeholder: '1. e4 c6 2. d4 d5 3. Nc3 dxe4 4. Nxe4 Bf5\nOne line per row, or paste a PGN.' });
  const clearRow = h('div', { class: 'row' });
  clearRow.append(h('button', { class: 'btn quiet tiny danger', onclick: () => {
    clearRow.replaceChildren(h('span', { class: 'note' }, `Delete every move in your ${sideName(S.side)} repertoire?`),
      h('button', { class: 'btn tiny', onclick: () => { S.rep[S.side] = new Map(); save('rep-' + S.side); goTo([]); refresh(); render(); toast(sideName(S.side) + ' repertoire cleared'); } }, 'Delete all'),
      h('button', { class: 'btn quiet tiny', onclick: render }, 'Keep it'));
  } }, `Clear ${sideName(S.side)} repertoire…`));
  panel.append(h('details', { class: 'sec' }, h('summary', {}, 'Paste lines or import a PGN'),
    h('p', { class: 'ask' }, `Each row is played from the start and added to your ${sideName(S.side)} repertoire. A PGN's side variations are added too, so you can paste a whole course chapter.`), ta,
    h('div', { class: 'row', style: 'margin-top:10px' }, h('button', { class: 'btn', onclick: () => bulkAdd(ta.value) }, 'Add lines'), pgnImportBtn('Or import a .pgn file')),
    h('div', { style: 'margin-top:14px' }, clearRow)));
}
// Holes from the last lichess scan that are still open: the line leading there is saved, the reply is not.
function openHoles(side) {
  const rep = S.rep[side]; const xs = S.xgaps[side] || [];
  return xs.filter(g => { const c = new Chess(); for (const s of g.path) { if (!(rep.get(posKey(c.fen())) || []).includes(s)) return false; c.move(s); } return !(rep.get(posKey(c.fen())) || []).includes(g.san); }).sort((a, b) => b.reach - a.reach);
}
// The most-reached replies you have no answer for, from the last lichess scan on Gaps. Answered ones drop off as you save.
function holesSection() {
  const side = S.side; const rep = S.rep[side]; const xs = S.xgaps[side];
  const sec = h('section', { class: 'sec' }, h('h2', {}, `Biggest holes in your ${sideName(side)} prep`));
  if (!xs) return sec.append(h('p', { class: 'ask' }, 'Common replies at your level that you have no answer for yet. Run the lichess check once to list them here.'),
    h('div', { class: 'row' }, h('button', { class: 'btn quiet', onclick: () => { S.tab = 'gaps'; render(); } }, 'Check on the Gaps tab'))), sec;
  const open = openHoles(side).slice(0, 5);
  const ul = h('ul', { class: 'list' });
  for (const g of open) ul.append(h('li', { class: 'item' },
    h('button', { class: 'go', onclick: nav(g.path.concat(g.san)) }, h('span', { class: 'san' }, g.san),
      h('span', { class: 'meta' }, `after ${lineText(g.path)} · ${Math.max(1, Math.round(100 * g.reach))}% of your ${sideName(side)} games get here`)),
    h('span', { class: 'tag gap' }, 'no answer')));
  if (!open.length) ul.append(h('li', { class: 'empty' }, 'Every hole from the last check is filled. Check again on Gaps after you add more lines.'));
  return sec.append(ul), sec;
}
// Save one suggested move from here, along with the line that leads to it.
function saveBtn(san, tag) { return h('span', { class: 'row', style: 'gap:8px;flex-wrap:nowrap' }, tag ? h('span', { class: 'tag ' + (tag === 'gap' ? 'gap' : 'dim') }, tag) : null, h('button', { class: 'btn quiet tiny', onclick: () => saveLine(S.path.concat(san)) }, '+ Save')); }
// Button + hidden picker: reads .pgn files straight into the current side's repertoire, variations included.
function pgnImportBtn(label = 'Import PGN file') {
  const inp = h('input', { type: 'file', accept: '.pgn,.txt,application/x-chess-pgn', multiple: true, hidden: true,
    onchange: async e => { const fs = [...e.target.files]; if (!fs.length) return; const txt = (await Promise.all(fs.map(f => f.text()))).join('\n\n'); e.target.value = ''; bulkAdd(txt); } });
  return h('span', {}, inp, h('button', { class: 'btn tiny', title: `Add every move in a .pgn file, side variations included, to your ${sideName(S.side)} repertoire`, onclick: () => inp.click() }, label));
}
function bulkAdd(text) {
  const rep = S.rep[S.side]; let added = 0, lines = 0, vars = 0, cmts = 0; const before = new Set(D.lines.map(l => l.join(' '))); const learnedBefore = learnedOf(S.side, D.lines).n;
  const rows = /\[\w+ "/.test(text) ? splitPgn(text) : /[(]/.test(text) ? [text] : text.split(/\n+/);
  for (const row of rows) {
    const r = pgnEdges(row); if (!r.edges.length) continue; lines++; vars += r.vars;
    for (const [k, c] of Object.entries(r.notes || {})) { const cur = S.author[S.side][k]; if (!cur) { S.author[S.side][k] = c.slice(0, 3000); cmts++; } else if (!cur.includes(c)) { S.author[S.side][k] = (cur + '\n' + c).slice(0, 3000); cmts++; } }
    for (const [k, s] of r.edges) { if (!rep.has(k)) rep.set(k, []); if (!rep.get(k).includes(s)) { rep.get(k).push(s); added++; } }
  }
  if (!lines) return toast('No moves found. Write them like 1. e4 e5 2. Nf3');
  save('rep-' + S.side); refresh();
  const msg = `Read ${lines} line${lines === 1 ? '' : 's'}${vars ? ` with ${vars} variation${vars === 1 ? '' : 's'}` : ''}, added ${added} new move${added === 1 ? '' : 's'}${cmts ? ` and ${cmts} author comment${cmts === 1 ? '' : 's'}` : ''}`;
  // Like a course: the new lines are walked through move by move straight away, then drilled from memory.
  const fresh = D.lines.filter(l => !before.has(l.join(' ')) && (!S.cards[lineId(l)] || S.cards[lineId(l)].grow != null));
  const nNew = fresh.filter(l => !S.cards[lineId(l)]).length, nGrown = fresh.length - nNew;
  const sum = `. ${nNew} new line${nNew === 1 ? '' : 's'}` + (nGrown ? `, ${nGrown} learned line${nGrown === 1 ? '' : 's'} now go further` : '') + (learnedBefore ? `. Your ${learnedBefore} learned line${learnedBefore === 1 ? ' is' : 's are'} kept` : '');
  if (OPEN && fresh.length) { S.tab = 'drill'; S.drill = null; goTo([]); render(); window.scrollTo(0, 0); startDrill(fresh); toast(msg + sum + '. Walking you through the new moves now.'); return; }
  render(); toast(msg);
}

// ---------- Alternatives and transpositions ----------
// Walks each position once. Alternatives: positions where you have more than one move saved.
// Transpositions: positions your prep reaches by more than one move order (the moves after them are shared).
function repMap(side) {
  const rep = S.rep[side]; const first = new Map(); const extra = new Map(); const queue = [[START_FEN, []]];
  first.set(posKey(START_FEN), []);
  while (queue.length) {
    const [fen, path] = queue.shift(); if (path.length > 40) continue;
    for (const san of rep.get(posKey(fen)) || []) {
      const c = new Chess(fen); if (!c.move(san)) continue; const k = posKey(c.fen()); const p2 = path.concat(san);
      if (!first.has(k)) { first.set(k, p2); queue.push([c.fen(), p2]); }
      else { if (!extra.has(k)) extra.set(k, []); if (extra.get(k).length < 4) extra.get(k).push(p2); }
    }
  }
  const alts = [], trans = [];
  for (const [k, path] of first) { const list = rep.get(k) || []; const c = new Chess(); for (const x of path) c.move(x); if (c.turn() === side && list.length > 1) alts.push({ path, list }); }
  for (const [k, ps] of extra) trans.push({ key: k, paths: [first.get(k)].concat(ps) });
  alts.sort((a, b) => a.path.length - b.path.length); trans.sort((a, b) => a.paths[0].length - b.paths[0].length);
  return { alts, trans, first, extra };
}
const trainLines = (sd, prefix = []) => allLines(S.rep[sd], prefix, S.alt[sd], true);
// Your choice at a position with more than one of your moves: a move (train only that one) or 'both' (train all).
// The saved order is left alone, so the first move stays the one your course or file gave as its main line.
function setAlt(side, k, choice) {
  S.alt[side][k] = choice; save('rep-' + side); refresh();
  // A session in progress drops the lines you no longer train.
  const d = S.drill; if (d && !d.done && side === S.side) {
    const keep = new Set(D.lines.map(l => l.join(' ')));
    const cur = d.queue[d.i]; d.queue = d.queue.filter((l, j) => j <= d.i || keep.has(l.join(' ')));
    if (!keep.has(cur.join(' ')) && !d.finished) { d.queue.splice(d.i, 1); if (d.i >= d.queue.length) { d.done = true; render(); return; } loadLine(); return; }
  }
  render();
}
function altChoiceRow(side, k, list, compact) {
  const ch = S.alt[side][k];
  return h('div', { class: 'altpick' + (compact ? ' compact' : '') },
    list.map((san, i) => h('button', { class: 'btn tiny' + (ch === san ? '' : ' quiet'), 'aria-pressed': String(ch === san), title: i === 0 ? 'The main line in the file or course you saved it from' : '', onclick: () => { setAlt(side, k, san); toast(`Training only ${san} here. The other move${list.length > 2 ? 's stay' : ' stays'} saved.`); } }, i === 0 ? `Only ${san} · main` : `Only ${san}`)),
    h('button', { class: 'btn tiny' + (ch === 'both' ? '' : ' quiet'), 'aria-pressed': String(ch === 'both'), onclick: () => { setAlt(side, k, 'both'); toast('Training every move here'); } }, list.length > 2 ? 'Train all' : 'Train both'));
}
function makeMain(side, k, san) { const list = S.rep[side].get(k) || []; S.rep[side].set(k, [san].concat(list.filter(x => x !== san))); save('rep-' + side); refresh(); render(); toast(san + ' is now your main move here'); }
function altSection(limit) {
  const M = D.map || repMap(S.side); const sec = h('section', { class: 'sec' });
  sec.append(h('h2', {}, `Alternatives in your ${sideName(S.side)} prep`),
    h('p', { class: 'ask' }, M.alts.length ? `${M.alts.length} position${M.alts.length === 1 ? ' has' : 's have'} more than one move of yours saved. Choose to train only one of them (the others stay saved, out of your training and your to-learn count) or all of them. You can change it any time.` : 'Every position has one move of yours saved. No choices to make.'));
  if (M.alts.length) {
    const box = h('div', { class: 'gaps' });
    for (const a of M.alts.slice(0, limit)) {
      const k = posKey(fenAfter(a.path));
      box.append(h('div', { class: 'gapi t-dev' },
        h('div', {}, nameTag(a.path), h('div', { class: 'after' }, 'After ' + lineText(a.path)),
          h('div', { class: 'played' }, S.alt[S.side][k] && S.alt[S.side][k] !== 'both' ? `Training only ${S.alt[S.side][k]}` : S.alt[S.side][k] === 'both' ? 'Training all' : `Not decided yet: training all. ${a.list[0]} is the main line from your file.`),
          altChoiceRow(S.side, k, a.list, true)),
        h('div', { class: 'act' }, h('button', { class: 'btn tiny', onclick: () => { goTo(a.path); S.tab = 'build'; render(); window.scrollTo(0, 0); } }, 'Open'))));
    }
    sec.append(box);
    if (M.alts.length > limit) sec.append(h('p', { class: 'note' }, `Showing the first ${limit} by move number.`));
  }
  sec.append(h('h2', { style: 'margin-top:22px' }, 'Same position, different move order'),
    h('p', { class: 'ask' }, M.trans.length ? `${M.trans.length} position${M.trans.length === 1 ? ' is' : 's are'} reached by more than one move order. ChessKeeper treats them as one position, so what you save after it counts for every move order. Practice drills what follows once, and the other move order only up to where it joins.` : 'No transpositions: each position in your prep is reached one way.'));
  if (M.trans.length) {
    const box = h('div', { class: 'gaps' });
    for (const t of M.trans.slice(0, limit)) box.append(h('div', { class: 'gapi' },
      h('div', {}, nameTag(t.paths[0]), t.paths.map((p, i) => h('div', { class: i ? 'played' : 'after' }, (i ? 'also ' : '') + lineText(p)))),
      h('div', { class: 'act' }, h('button', { class: 'btn tiny', onclick: () => { goTo(t.paths[0]); S.tab = 'build'; render(); window.scrollTo(0, 0); } }, 'Open'))));
    sec.append(box);
  }
  return sec;
}

// ---------- Gaps ----------
async function runScan(side) {
  if (S.scanning) return;
  S.scanning = { side, n: 0 }; render();
  try { const r = await scanExplorerGaps(side, n => { S.scanning.n = n; for (const p of document.querySelectorAll('.scanprog')) p.textContent = `Checked ${n} positions on lichess…`; const q = $('#rw-scan'); if (q) q.textContent = `Checked ${n} positions on lichess…`; }); S.xgaps[side] = r; LS.set('xgaps-' + side, r); LS.set('xgaps-at-' + side, Date.now()); toast(`Found ${r.length} gap${r.length === 1 ? '' : 's'} at your level`); }
  catch (e) { toast(explorerError(e)); }
  S.scanning = null; refresh(); render();
}
function renderGaps(panel, bar) {
  const G = D.gaps; const sn = sideName(S.side);
  panel.append(h('section', { class: 'sec' }, h('h3', {}, `Gaps in your ${sn} repertoire`),
    h('p', { class: 'ask' }, S.games.length ? `Checked against your ${G.games} games as ${sn}. The gaps you meet most often come first.` : OPEN ? 'Link your lichess or chess.com account in Settings to rank gaps by how often you actually face them.' : 'Import your chess.com games on the Games tab to rank gaps by how often you actually face them.')));
  if (G.games) panel.append(h('div', { class: 'stats' },
    h('div', { class: 'stat' }, h('b', {}, String(G.games)), h('span', {}, 'games as ' + sn)),
    h('div', { class: 'stat' }, h('b', {}, (G.avgBook / 2).toFixed(1)), h('span', {}, 'moves in prep, on average')),
    h('div', { class: 'stat' }, h('b', {}, pct(G.early, G.games)), h('span', {}, 'hit a gap before move 8'))));
  if (OPEN) panel.append(altSection(30));
  // Explorer scan
  const xs = S.xgaps[S.side];
  const xsec = h('section', { class: 'sec' }, h('div', { class: 'row', style: 'justify-content:space-between' }, h('h2', { style: 'margin:0' }, 'Common replies you have not covered'),
    h('button', { class: 'btn tiny', disabled: !!S.scanning, onclick: () => runScan(S.side) }, xs ? 'Scan again' : 'Scan with lichess')));
  xsec.append(h('p', { class: 'ask', id: 'rw-scan' }, S.scanning ? `Checked ${S.scanning.n} positions on lichess…` : `Looks at every position in your ${sn} prep where it is their move, and lists the replies players at your level (${explorerParams().label}) actually choose that you have no answer for.`));
  if (xs && xs.length) {
    const xl = h('div', { class: 'gaps' });
    for (const g of xs.slice(0, 25)) xl.append(h('div', { class: 'gapi t-opp' },
      h('div', {}, nameTag(g.path.concat(g.san)), h('div', { class: 'after' }, lineText(g.path.concat(g.san))), h('div', { class: 'played' }, `Played ${Math.round(g.share * 100)}% of the time here · ${g.n.toLocaleString()} games`), h('div', { class: 'sub' }, `${sn} scores ${pc(g.score)} after it`)),
      h('div', { class: 'act' }, h('div', { class: 'num' }, Math.max(1, Math.round(g.reach * 100)) + '%', h('small', {}, 'of your games')), h('button', { class: 'btn tiny', onclick: () => { goTo(g.path.concat(g.san)); S.tab = 'build'; render(); } }, 'Fix it'))));
    xsec.append(xl);
  } else if (xs) xsec.append(h('p', { class: 'empty' }, 'No common reply is missing. Your prep covers what players at your level play.'));
  panel.append(xsec);

  // Engine check
  const ck = S.checks[S.side];
  const csec = h('section', { class: 'sec' }, h('div', { class: 'row', style: 'justify-content:space-between' }, h('h2', { style: 'margin:0' }, 'Engine check of your moves'),
    engineOk() ? h('button', { class: 'btn tiny', disabled: !!S.batch, onclick: async () => {
      S.batch = true; render(); const side = S.side;
      const r = await checkRepertoire(side, (i, n) => { const p = $('#rw-check'); if (p) p.textContent = `Checking position ${i} of ${n}…`; });
      S.batch = false; if (r) { S.checks[side] = r; toast(r.length ? `${r.length} questionable move${r.length > 1 ? 's' : ''} found` : 'Every move in your prep holds up'); } render(); } }, ck ? 'Check again' : 'Check my moves') : null));
  csec.append(h('p', { class: 'ask', id: 'rw-check' }, engineOk() ? 'Stockfish looks at every move you chose and flags the ones that give away more than half a pawn.' : 'Needs the engine, which runs on the hosted version of ChessKeeper.'));
  if (ck && ck.length) {
    const cl = h('div', { class: 'gaps' });
    for (const m of ck) cl.append(h('div', { class: 'gapi ' + (m.loss >= 150 ? 't-opp' : 't-dev') },
      h('div', {}, h('span', { class: 'tag ' + (m.loss >= 150 ? 'gap' : 'warn') }, m.loss >= 150 ? 'Mistake' : 'Dubious'), nameTag(m.path.concat(m.san)), h('div', { class: 'after' }, lineText(m.path.concat(m.san))), h('div', { class: 'played' }, 'Stockfish prefers ', h('b', {}, m.best), ` · costs about ${(m.loss / 100).toFixed(1)} pawns`)),
      h('div', { class: 'act' }, h('button', { class: 'btn tiny', onclick: () => { goTo(m.path); S.tab = 'build'; render(); } }, 'Review'))));
    csec.append(cl);
  } else if (ck) csec.append(h('p', { class: 'empty' }, 'Every move in your prep holds up.'));
  panel.append(csec);
  panel.append(h('h2', { class: 'subhead' }, 'From your own games'));

  const box = h('div', { class: 'gaps' });
  const TYPE = { opp: ['Uncovered reply', 'gap'], nomove: ['No move prepared', 'gap'], dev: ['You left your prep', 'warn'], short: ['Prep ends early', 'dim'] };
  for (const g of G.list.slice(0, 40)) {
    const [label, tag] = TYPE[g.type];
    const played = [...g.played.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 5);
    const who = g.type === 'dev' || g.type === 'nomove' ? 'You played ' : 'They played ';
    box.append(h('div', { class: 'gapi t-' + g.type },
      h('div', {}, h('div', { class: 'row' }, h('span', { class: 'tag ' + tag }, label)), nameTag(g.path),
        h('div', { class: 'after' }, 'After ' + lineText(g.path)),
        h('div', { class: 'played' }, who, played.map(([s, e], i) => [i ? ', ' : '', h('b', {}, s), ` ${e.n}×`]), g.type === 'dev' ? ['. Your prep says ', h('b', {}, g.expect.join(' or ')), '.'] : ''),
        h('div', { class: 'sub' }, `You scored ${pct(g.points, g.scored)} in these games`)),
      h('div', { class: 'act' }, h('div', { class: 'num' }, String(g.games.length), h('small', {}, g.games.length === 1 ? 'game' : 'games')),
        h('button', { class: 'btn tiny', onclick: () => { goTo(g.type === 'opp' || g.type === 'short' ? g.path.concat(played[0][0]) : g.path); S.tab = 'build'; render(); } }, g.type === 'dev' ? 'Review' : 'Fix it'))));
  }
  for (const e of D.ends.slice(0, 30)) {
    box.append(h('div', { class: 'gapi t-nomove' },
      h('div', {}, h('span', { class: 'tag gap' }, 'Unanswered'), nameTag(e.path), h('div', { class: 'after' }, 'After ' + lineText(e.path)), h('div', { class: 'sub' }, 'You prepared their reply but no move for yourself.')),
      h('div', { class: 'act' }, h('button', { class: 'btn tiny', onclick: () => { goTo(e.path); S.tab = 'build'; render(); } }, 'Answer it'))));
  }
  if (!box.children.length) box.append(h('p', { class: 'empty' }, S.games.length ? 'No gaps. Every game stayed in your prep until it ran out.' : 'No open ends in your prep yet.'));
  panel.append(box);
  bar.append(h('span', { class: 'note' }, 'Fix it opens the position in Build. Play your answer, then save the line.'));
}

// ---------- Games ----------
const MONTHS = 3;
async function importText(text, user, quiet, src) {
  const { me, games } = importPgn(text, user);
  if (!games.length) return quiet ? null : toast(me ? `No games found for ${me}. Check the username.` : 'No games found in that text.');
  const have = new Set(S.games.map(g => g.id)); const fresh = games.filter(g => !have.has(g.id));
  if (!S.username && me && src !== 'lichess') { S.username = me; save('settings'); }
  if (fresh.length) { try { await saveGames(fresh); } catch { return toast('Could not save the games. Try a smaller file.'); } }
  S.games.push(...fresh); refresh();
  const rec = S.plans[todayId()]; if (rec && rec.plan.tasks.some(t => t.id === 'import')) ensurePlan(true);
  render();
  if (quiet && !fresh.length) return;
  toast(`Imported ${fresh.length} new game${fresh.length === 1 ? '' : 's'}${games.length > fresh.length ? `, ${games.length - fresh.length} were already here` : ''}`);
}
const ago = t => { if (!t) return 'never'; const m = Math.round((Date.now() - t) / 6e4); return m < 1 ? 'just now' : m < 60 ? m + ' min ago' : m < 1440 ? Math.round(m / 60) + ' h ago' : Math.round(m / 1440) + ' d ago'; };
function renderGames(panel, bar) {
  if (S.review) return renderReview(panel, bar);
  const accts = [S.settings.lichessUser && ['lichess', S.settings.lichessUser], S.username && ['chesscom', S.username]].filter(Boolean);
  const top = h('section', { class: 'sec' });
  if (!accts.length) top.append(h('h3', {}, 'Link your accounts'), h('p', { class: 'ask' }, 'Link lichess and chess.com in Settings and your games come in by themselves, with new ones added each time you open ChessKeeper.'),
    h('button', { class: 'btn', onclick: () => { S.tab = 'settings'; render(); } }, 'Open Settings'));
  else {
    const rows = h('div', { class: 'accts' });
    for (const [src, u] of accts) { const n = S.games.filter(g => srcOf(g) === src).length;
      rows.append(h('div', { class: 'acct' }, h('span', { class: 'srcdot s-' + src }), h('div', { style: 'flex:1;min-width:0' }, h('b', {}, u), h('div', { class: 'note' }, `${src === 'lichess' ? 'lichess' : 'chess.com'} · ${n} games · synced ${ago(src === 'lichess' ? S.li.fetched : S.lastSync)}`)))); }
    top.append(h('h2', {}, 'Synced accounts'), rows, h('div', { class: 'row', style: 'margin-top:10px' },
      h('button', { class: 'btn tiny', disabled: !!S.syncing, onclick: () => checkChessCom(false) }, S.syncing ? 'Syncing…' : 'Sync now'),
      h('button', { class: 'btn quiet tiny', onclick: () => { S.tab = 'settings'; render(); } }, 'Manage accounts')));
  }
  panel.append(top);

  const f = S.gfilter || 'all'; const list = S.games.filter(g => f === 'all' || srcOf(g) === f);
  const w = list.filter(g => g.me === 'w'), b = list.filter(g => g.me === 'b');
  const sc = arr => { const s = arr.filter(g => g.score != null); return pct(s.reduce((a, g) => a + g.score, 0), s.length); };
  const sec = h('section', { class: 'sec' }, h('div', { class: 'row', style: 'justify-content:space-between;margin-bottom:10px' }, h('h2', { style: 'margin:0' }, 'Your games'),
    S.games.some(g => srcOf(g) === 'lichess') && S.games.some(g => srcOf(g) === 'chesscom') ? h('div', { class: 'seg' }, [['all', 'All'], ['lichess', 'lichess'], ['chesscom', 'chess.com']].map(([v, l]) => h('button', { 'aria-pressed': String(f === v), onclick: () => { S.gfilter = v; render(); } }, l))) : null));
  if (!list.length) sec.append(h('p', { class: 'empty' }, 'No games yet. Once they are in, Gaps ranks what you face most.'));
  else {
    sec.append(h('div', { class: 'stats' },
      h('div', { class: 'stat' }, h('b', {}, String(w.length)), h('span', {}, 'as White · scored ' + sc(w))),
      h('div', { class: 'stat' }, h('b', {}, String(b.length)), h('span', {}, 'as Black · scored ' + sc(b))),
      h('div', { class: 'stat' }, h('b', {}, String(list.length)), h('span', {}, 'in total'))));
    const ul = h('ul', { class: 'list', style: 'margin-top:12px' }); const shown = S.gshow || 25;
    for (const g of list.slice().sort((a, b) => gameTime(b) - gameTime(a)).slice(0, shown))
      ul.append(h('li', { class: 'item' }, h('span', { class: 'srcdot s-' + srcOf(g), title: srcOf(g) === 'lichess' ? 'lichess' : 'chess.com' }), h('span', { class: 'tag ' + (g.score === 1 ? 'ok' : g.score === 0 ? 'gap' : 'dim') }, g.score === 1 ? 'won' : g.score === 0 ? 'lost' : 'drew'),
        h('span', { class: 'meta', style: 'flex:1' }, `${sideName(g.me)} vs ${g.opp}${g.oppElo ? ' (' + g.oppElo + ')' : ''} · ${g.cls} · ${g.date} · ${g.opening || ''}`),
        engineOk() ? h('button', { class: 'btn quiet tiny', onclick: () => startReview(g) }, 'Review') : null,
        g.url ? h('a', { href: g.url, target: '_blank', rel: 'noopener', class: 'note' }, 'open') : null));
    sec.append(ul);
    if (list.length > shown) sec.append(h('button', { class: 'btn quiet tiny', style: 'margin-top:10px', onclick: () => { S.gshow = shown + 50; render(); } }, `Show more (${list.length - shown} older)`));
  }
  panel.append(sec);
  bar.append(h('span', { class: 'note' }, `${S.games.length} games loaded`));
}

// ---------- Settings ----------
async function linkLichess(u, token) {
  S.settings.lichessUser = u; if (token != null) { S.settings.lichessToken = token; XCACHE.clear(); } save('settings');
  try {
    // A different lichess account: drop the old one's games and fetch the new one's history from scratch.
    const lo = u.toLowerCase(); let gone = 0;
    if (S.li && S.li.owner && S.li.owner !== lo) { gone = await removeGames(g => srcOf(g) === 'lichess'); S.li = {}; LS.set('li-days', {}); }
    const t = await syncLichess(u); S.li.owner = lo; LS.set('li', S.li); await importText(t, u, true, 'lichess'); refresh(); ensurePlan(true);
    if (gone) toast(`Removed ${gone} games from your previous lichess account.`);
    return true;
  }
  catch (e) { if (e.message === 'nouser') { S.settings.lichessUser = ''; save('settings'); toast(`lichess has no player called ${u}`); } else toast('Could not reach lichess just now. Try Sync in a minute.'); return false; }
}
function renderSettings() {
  const box = $('#rw-settings'); box.replaceChildren();
  box.append(h('p', { class: 'eyebrow' }, 'Settings'), h('h3', { class: 'plantitle' }, 'Your accounts and preferences'));
  const field = (label, inp, extra) => h('label', { class: 'field' }, h('span', { class: 'note' }, label), inp, extra || null);

  // lichess
  const L = S.li || {}; const liU = S.settings.lichessUser;
  const liName = h('input', { type: 'text', id: 'set-liuser', value: liU || '', placeholder: 'e.g. Jon-Fallow', autocomplete: 'off' });
  const liTok = h('input', { type: 'password', id: 'set-litoken', value: S.settings.lichessToken || '', placeholder: 'lip_…', autocomplete: 'off' });
  const tokState = !S.settings.lichessToken ? ['dim', 'No token yet: games and Storm sync, but puzzles cannot be read.'] : L.puzzleErr === 'scope' ? ['gap', 'This token cannot read puzzles. Create a new one with the link below.'] : L.tokenOk ? ['ok', 'Token works: your puzzles are read each sync.'] : ['dim', 'Token saved. It is checked on the next sync.'];
  const li = h('section', { class: 'card acard' },
    h('div', { class: 'cardhead' }, h('div', { class: 'row' }, h('span', { class: 'srcdot s-lichess' }), h('b', { class: 'aname' }, 'lichess')), h('span', { class: 'tag ' + (liU ? 'ok' : 'warn') }, liU ? 'Linked' : OPEN ? 'Recommended' : 'Needed for the daily plan')),
    h('p', { class: 'ask' }, OPEN ? 'Your lichess games show where you leave your prep and which replies you meet without an answer.' : 'Your daily plan runs on lichess. It sets your puzzles, Puzzle Storm and games, then reads lichess to tick them off and keep your history.'),
    field('Username', liName), field('API token', liTok, h('a', { class: 'note', href: LI_TOKEN_URL, target: '_blank', rel: 'noopener' }, OPEN ? 'Create a token ↗' : 'Create a token with puzzle access ↗')),
    h('p', { class: 'note' }, OPEN ? 'The lichess opening explorer (common moves at your level) needs a free token. On lichess press Create and copy the token here. It is saved in this browser only.' : 'On lichess, keep “Read puzzle activity” ticked, press Create, and copy the token here. It is saved in this browser only.'),
    liU && !OPEN ? h('p', { class: 'tag ' + tokState[0], style: 'white-space:normal' }, tokState[1]) : null,
    liU ? h('p', { class: 'note' }, `${S.games.filter(g => srcOf(g) === 'lichess').length} games${L.puzzle ? ` · puzzle rating ${L.puzzle}` : ''}${L.storm ? ` · Storm best ${L.storm}` : ''} · synced ${ago(L.fetched)}`) : null,
    h('div', { class: 'row', style: 'margin-top:12px' },
      h('button', { class: 'btn', disabled: !!S.syncing, onclick: async () => { const u = liName.value.trim(); if (!u) return toast('Enter your lichess username'); S.syncing = true; renderSettings(); const ok = await linkLichess(u, liTok.value.trim()); S.syncing = false; render(); if (ok) toast('lichess linked and synced'); } }, S.syncing ? 'Syncing…' : liU ? 'Save and sync' : 'Link lichess'),
      liU ? h('button', { class: 'btn quiet', onclick: () => { S.settings.lichessUser = ''; S.settings.lichessToken = ''; save('settings'); refresh(); render(); toast('lichess unlinked. Your games stay here.'); } }, 'Unlink') : null));

  // chess.com
  const ccName = h('input', { type: 'text', id: 'set-ccuser', value: S.username || '', placeholder: 'e.g. TechMate007', autocomplete: 'off' });
  const cc = h('section', { class: 'card acard' },
    h('div', { class: 'cardhead' }, h('div', { class: 'row' }, h('span', { class: 'srcdot s-chesscom' }), h('b', { class: 'aname' }, 'chess.com')), h('span', { class: 'tag ' + (S.username ? 'ok' : 'dim') }, S.username ? 'Linked' : 'Optional')),
    h('p', { class: 'ask' }, OPEN ? 'Your chess.com games are checked against your repertoire too.' : 'Your chess.com games feed your story, gaps and openings. chess.com does not share puzzle history, so the plan’s puzzles run on lichess.'),
    field('Username', ccName),
    S.username ? h('p', { class: 'note' }, `${S.games.filter(g => srcOf(g) === 'chesscom').length} games${S.stats && S.stats.rush ? ` · Rush best ${S.stats.rush}` : ''} · synced ${ago(S.lastSync)}`) : null,
    h('div', { class: 'row', style: 'margin-top:12px' },
      h('button', { class: 'btn' + (S.username ? ' quiet' : ''), disabled: !!S.syncing, onclick: async () => { const u = ccName.value.trim(); if (!u) return toast('Enter your chess.com username'); S.username = u; save('settings'); S.syncing = true; renderSettings();
        try { const t = await syncChessCom(u, { months: MONTHS }); const gone = await removeGames(notFrom('chesscom', u)); await importText(t, u, true); toast(gone ? `chess.com linked and synced. Removed ${gone} games from your previous account.` : 'chess.com linked and synced'); } catch (e) { toast(e.message === 'nouser' ? `chess.com has no player called ${u}` : 'Could not reach chess.com just now'); }
        S.syncing = false; render(); } }, S.username ? 'Save and sync' : 'Link chess.com'),
      S.username ? h('button', { class: 'btn quiet', onclick: () => { S.username = ''; save('settings'); render(); toast('chess.com unlinked. Your games stay here.'); } }, 'Unlink') : null));
  box.append(h('div', { class: 'cards' }, li, cc));

  // Plan + engine
  const setRow = (label, opts, cur, fn) => h('div', { class: 'setrow' }, h('span', { class: 'note' }, label), h('div', { class: 'seg' }, opts.map(([v, l]) => h('button', { 'aria-pressed': String(cur === v), onclick: () => fn(v) }, l))));
  const changed = () => { save('settings'); ensurePlan(true); render(); };
  const pieceRow = () => h('div', { class: 'setrow' }, h('span', { class: 'note' }, 'Pieces'),
    h('div', { class: 'pickrow' }, PIECE_STYLES.map(([v, l]) => h('button', { class: 'pstyle', 'aria-pressed': String(pieceStyle() === v), title: l, onclick: () => { LS.set('pieces', v); renderSettings(); renderBoard(); } },
      h('span', { class: 'pprev' }, pieceEl({ color: 'w', type: 'n' }, v), pieceEl({ color: 'b', type: 'k' }, v)), h('span', {}, l)))));
  const soundRow = () => setRow('Move sound', [[true, 'On'], [false, 'Off']], soundOn(), v => { LS.set('sound', v); if (v) sfx({ san: 'e4' }); renderSettings(); });
  if (OPEN) box.append(h('section', { class: 'sec setsec' }, h('h2', {}, 'Board'),
    pieceRow(), soundRow(), firstGapRow(),
    setRow('Engine', [[true, 'On'], [false, 'Off']], S.settings.engine !== false, v => { S.settings.engine = v; save('settings'); render(); })));
  else box.append(h('section', { class: 'sec setsec' }, h('h2', {}, 'Daily plan'),
    setRow('Usual time', [[20, '20 min'], [40, '40 min'], [60, '1 hour'], [90, '90 min'], [120, '2 hours'], [180, '3 hours']], S.settings.mins, v => { S.settings.mins = v; changed(); }),
    pieceRow(), soundRow(),
    setRow('Games to play', [['auto', 'Auto'], ['rapid', 'Rapid'], ['blitz', 'Blitz'], ['bullet', 'Bullet']], S.settings.cls, v => { S.settings.cls = v; changed(); }),
    setRow('Engine', [[true, 'On'], [false, 'Off']], S.settings.engine !== false, v => { S.settings.engine = v; save('settings'); render(); })));
  box.append(h('section', { class: 'sec setsec' }, h('h2', {}, 'Reading'),
    setRow('Text size', [['normal', 'Normal'], ['large', 'Large'], ['xl', 'Extra large']], LS.get('textsize') || 'large', v => { LS.set('textsize', v); applyTextSize(v); renderSettings(); })));

  // Data
  const restore = h('input', { type: 'file', id: 'rw-restore', accept: '.json', hidden: true });
  restore.addEventListener('change', () => restore.files[0] && importData(restore.files[0]));
  const rm = h('div', { class: 'row' }, h('button', { class: 'btn quiet tiny danger', onclick: () => rm.replaceChildren(h('span', { class: 'note' }, 'Remove every imported game?'), h('button', { class: 'btn tiny', onclick: clearGames }, 'Remove'), h('button', { class: 'btn quiet tiny', onclick: render }, 'Keep them')) }, 'Remove all games…'));
  const ta = h('textarea', { id: 'rw-pgn', placeholder: '[Event "Live Chess"]\n[White "you"] …\n\n1. e4 e5 2. Nf3 …' });
  const file = h('input', { type: 'file', id: 'rw-file', accept: '.pgn,.txt', multiple: true });
  file.addEventListener('change', async () => { let t = ''; for (const f of file.files) t += '\n\n' + await f.text(); ta.value = t.trim(); });
  const who = h('input', { type: 'text', id: 'rw-user', value: S.username || S.settings.lichessUser || '', placeholder: 'your name in the file', autocomplete: 'off' });
  box.append(h('section', { class: 'sec' }, h('h2', {}, 'Your data'),
    h('p', { class: 'ask' }, 'Everything is saved in this browser, never on a server. Keep a backup file to move to another device or recover after clearing your browser.'),
    h('div', { class: 'row' }, h('button', { class: 'btn quiet', onclick: exportData }, 'Download a backup'), h('button', { class: 'btn quiet', onclick: () => restore.click() }, 'Restore from a backup'), restore),
    h('details', { class: 'sec', style: 'margin-top:18px' }, h('summary', {}, 'Import a PGN file by hand'),
      h('p', { class: 'ask' }, 'For games from other sites or over-the-board. Linked accounts sync on their own.'),
      field('Your name in the file', who), h('div', { style: 'margin:10px 0 8px' }, file), ta,
      h('div', { class: 'row', style: 'margin-top:10px' }, h('button', { class: 'btn', onclick: () => ta.value.trim() ? importText(ta.value, who.value.trim()) : toast('Choose a .pgn file or paste PGN first') }, 'Import'))),
    h('div', { style: 'margin-top:14px' }, rm)));
  if (OPEN) box.append(h('section', { class: 'sec' }, h('h2', {}, 'Classic ChessKeeper'),
    h('p', { class: 'ask' }, 'The older full app, with the daily plan, your story, game review and the endgame course, is still there. It reads the same saved data, so your repertoire shows in both.'),
    h('div', { class: 'row' }, h('a', { class: 'btn quiet', href: 'classic/' }, 'Open classic ChessKeeper'))));
  else box.append(h('section', { class: 'sec' }, h('h2', {}, 'Openings app'),
    h('p', { class: 'ask' }, 'The simpler openings-only ChessKeeper: repertoire, practice and gaps.'),
    h('div', { class: 'row' }, h('a', { class: 'btn quiet', href: '../' }, 'Open the openings app'))));
}

// ---------- Drill (same rules as the model-line trainer) ----------
// A line counts as learned once you have played it from memory (it has a review schedule).
function learnedOf(sd, lines) { let n = 0; for (const l of lines) if (S.cards[hashStr(sd + ':' + l.join(' '))]) n++; return { n, total: lines.length, pc: lines.length ? Math.floor(100 * n / lines.length) : 0 }; }
function learnedBar(st, label, extra) {
  return h('div', { class: 'lprog' },
    h('div', { class: 'lp-top' }, h('span', { class: 'lp-text' }, h('b', {}, `${st.n} of ${st.total}`), ` ${label}`), h('span', { class: 'lp-pc' }, st.pc + '%')),
    h('div', { class: 'lp-bar', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(st.total), 'aria-valuenow': String(st.n), 'aria-label': `${st.n} of ${st.total} ${label}` }, h('i', { style: `width:${st.total ? 100 * st.n / st.total : 0}%` })),
    extra || null);
}
// From the end of a practice line, open Repertoire at that position to add more moves, then come back to the same spot in the session.
function extendFrom(line) { S.fromDrill = { line: line.slice() }; goTo(line); S.tab = 'build'; render(); window.scrollTo(0, 0); }
function backToDrill() {
  S.fromDrill = null; S.tab = 'drill'; const d = S.drill;
  if (d && !d.done) {
    S.hint = null; S.sel = null;
    // Lines you just added from the end of this one join the session in its place, ready for the from-memory run.
    const key = d.line.join(' ') + ' '; const ext = D.lines.filter(l => (l.join(' ') + ' ').startsWith(key) && l.length > d.line.length);
    if (ext.length && d.finished) { d.queue.splice(d.i, 1, ...ext); d.line = ext[0]; d.learn = true; d.note = { cls: 'payoff', text: 'What you built is added. Now play the line from memory, new moves included.' }; }
  }
  render(); window.scrollTo(0, 0);
}
// Start a side's learning over: every line goes back to new. Lines, notes, author comments and your picks stay.
function resetLearning(side) {
  const ids = new Set(); for (const l of allLines(S.rep[side]).concat(trainLines(side))) ids.add(hashStr(side + ':' + l.join(' ')));
  const undo = {}; for (const id of ids) if (S.cards[id]) { undo[id] = S.cards[id]; delete S.cards[id]; }
  LS.set('cards-undo-' + side, { at: Date.now(), cards: undo }); save('cards'); S.drill = null; refresh(); render();
  toast(`${sideName(side)} learning reset: ${Object.keys(undo).length} line${Object.keys(undo).length === 1 ? '' : 's'} back to new`);
}
function undoReset(side) {
  const u = LS.get('cards-undo-' + side); if (!u) return; Object.assign(S.cards, u.cards); LS.set('cards-undo-' + side, null); save('cards'); refresh(); render(); toast(`${sideName(side)} learning restored`);
}
function resetSection() {
  const sec = h('details', { class: 'sec' }, h('summary', {}, 'Start learning over'));
  sec.append(h('p', { class: 'ask' }, 'Puts every line of one side back to new, so it starts again with walkthroughs. Your saved lines, notes, the author’s comments and your move picks all stay.'));
  for (const sd of ['w', 'b']) {
    const st = learnedOf(sd, trainLines(sd)); const row = h('div', { class: 'row', style: 'margin-top:10px' }); const u = LS.get('cards-undo-' + sd);
    const base = () => { row.replaceChildren(
      h('button', { class: 'btn quiet tiny danger', disabled: !st.n, onclick: () => row.replaceChildren(h('span', { class: 'note' }, `Reset ${st.n} learned ${sideName(sd)} line${st.n === 1 ? '' : 's'} to new?`),
        h('button', { class: 'btn tiny', onclick: () => resetLearning(sd) }, 'Reset'), h('button', { class: 'btn quiet tiny', onclick: base }, 'Keep them')) }, `Reset ${sideName(sd)} learning…`),
      h('span', { class: 'note' }, `${st.n} of ${st.total} learned`),
      ...(u ? [h('button', { class: 'btn quiet tiny', onclick: () => undoReset(sd) }, `Undo the ${sideName(sd)} reset`)] : [])); };
    if (!st.total && !u) continue;
    base(); sec.append(row);
  }
  return sec;
}
function startDrill(pool) {
  if (!pool.length) return toast('No lines to drill yet. Build some first.');
  const queue = pool.slice().sort((a, b) => ((S.cards[lineId(a)] || {}).due || 0) - ((S.cards[lineId(b)] || {}).due || 0));
  S.drill = { queue, i: 0, done: false, tally: { clean: 0, missed: 0 }, results: [] };
  loadLine();
}
function loadLine() {
  const d = S.drill; const line = d.queue[d.i];
  if (!line) { d.done = true; render(); return; }
  // A line you have never practiced is walked through first: each of your moves is shown, you play it, then you play the whole line from memory.
  const card = S.cards[lineId(line)];
  let learn = !d.recall && (!card || card.grow != null);
  Object.assign(d, { line, ply: 0, game: new Chess(), wrong: 0, mistakes: 0, sheet: [], note: null, busy: false, finished: false, learn, known: learn ? knownMoves() : null, skipped: 0 });
  // The walkthrough skips the moves you already know from your learned lines and starts at the first new one.
  if (learn) {
    let k = 0; const c = new Chess(); while (k < line.length && (d.known.has(posKey(c.fen()) + '|' + line[k]) || (card && k < card.grow))) { if (!c.move(line[k])) break; k++; }
    if (k >= line.length) { d.learn = false; }
    else if (k > 0) { for (let i = 0; i < k; i++) { d.game.move(line[i]); d.sheet.push({ san: line[i], ann: null }); } d.ply = k; d.skipped = k; }
  }
  d.recall = false;
  S.hint = null; S.sel = null; learnHint(d); render(); autoReply();
}
// Moves that belong to a line you have already practiced: the walkthrough lets you play those without showing them.
function knownMoves() {
  const set = new Set();
  for (const l of D.lines) { if (!S.cards[lineId(l)]) continue; const c = new Chess(); for (const s of l) { set.add(posKey(c.fen()) + '|' + s); if (!c.move(s)) break; } }
  return set;
}
function learnHint(d) {
  if (!d.learn || d.ply >= d.line.length || d.game.turn() !== S.side) return;
  const want = d.line[d.ply]; const n = noteAt(S.side, d.game.fen());
  const known = d.known && d.known.has(posKey(d.game.fen()) + '|' + want);
  const m = new Chess(d.game.fen()).move(want); S.hint = m ? { from: m.from, to: m.to, arrow: true } : null;
  const c = new Chess(d.game.fen()); c.move(want); const after = noteAt(S.side, c.fen());
  const skip = d.skipped && d.ply - d.skipped <= 1 ? `You know the first ${Math.ceil(d.skipped / 2)} move${d.skipped > 2 ? 's' : ''} of this line already, so it starts at the new part. ` : '';
  d.note = { cls: 'tip', text: skip + (known ? `Play ${want}, as in your other lines.` : `Play ${want}.`) + (after ? ' ' + after : n ? ' ' + n : '') };
}
function autoReply() {
  const d = S.drill;
  if (d.ply >= d.line.length) return finishLine();
  if (d.game.turn() === S.side) return;
  d.busy = true;
  setTimeout(() => {
    if (S.drill !== d) return;
    const san = d.line[d.ply]; sfx(d.game.move(san)); d.sheet.push({ san, ann: null }); d.ply++; d.busy = false;
    const n = drillNote(d); if (n) d.note = n; learnHint(d);
    if (d.ply >= d.line.length) finishLine(); else render();
  }, 620);
}
function drillMove(san) {
  const d = S.drill; const want = d.line[d.ply];
  if (san === want) {
    sfx(d.game.move(san)); d.sheet.push({ san, ann: d.wrong ? 'slow' : 'best' }); d.ply++; d.wrong = 0; S.hint = null;
    d.note = drillNote(d); learnHint(d); render(); autoReply(); return;
  }
  if (d.learn) { d.wrong++; const m = new Chess(d.game.fen()).move(want); S.hint = m ? { from: m.from, to: m.to, arrow: true } : null; d.note = { cls: 'miss', text: `Not this time. This line plays ${want}, marked on the board.` }; render(); return; }
  const alt = (S.rep[S.side].get(posKey(d.game.fen())) || []).includes(san);
  if (alt) { d.note = { cls: 'miss', text: `${san} is in your prep too, but this line goes the other way. Find the other move.` }; render(); return; }
  d.wrong++; if (d.wrong === 1) d.mistakes++;
  if (d.wrong >= 2) { const m = new Chess(d.game.fen()).move(want); S.hint = m ? { from: m.from, to: m.to, arrow: true } : null; }
  d.note = { cls: 'miss', text: d.wrong >= 2 ? `Still not it. Your prep plays ${want}.` : 'That is legal, but it is not your prep. Think about what you decided here.' };
  render();
}
// The author's comments from the PGN: on the last two moves played, and in a walkthrough on the move you are about to play.
function drillAuthor(d) {
  const items = []; const c = new Chess(); const fens = [c.fen()];
  for (let i = 0; i < d.ply; i++) { c.move(d.line[i]); fens.push(c.fen()); }
  for (let i = Math.max(1, d.ply - 1); i <= d.ply; i++) { const t = authorAt(S.side, fens[i]); if (t) items.push([`After ${d.line[i - 1]}`, t]); }
  if (d.learn && !d.finished && d.ply < d.line.length && d.game.turn() === S.side) { const cc = new Chess(d.game.fen()); if (cc.move(d.line[d.ply])) { const t = authorAt(S.side, cc.fen()); if (t) items.push([`About ${d.line[d.ply]}`, t]); } }
  if (!items.length) return null;
  return h('section', { class: 'author' }, h('p', { class: 'au-h' }, 'The author says'), items.map(([l, t]) => h('p', { class: 'au-t' }, h('b', {}, l + ': '), t)));
}
const drillNote = d => { const n = noteAt(S.side, d.game.fen()); return n ? { cls: 'tip', text: n } : null; };
function showMove() {
  const d = S.drill; const m = new Chess(d.game.fen()).move(d.line[d.ply]); if (!m) return;
  S.hint = { from: m.from, to: m.to, arrow: true }; if (!d.wrong) d.mistakes++; d.wrong = Math.max(d.wrong, 2);
  d.note = { cls: 'miss', text: `Play ${d.line[d.ply]}.` }; render();
}
// How soon a line you have just learned comes back: 6 hours, 12 hours or 1 day (in days). Later reviews grow from there.
const firstGap = () => LS.get('first-gap') || 1;
const gapText = days => days < 1 ? `${Math.max(1, Math.round(days * 24))} hours` : Math.round(days) === 1 ? '1 day' : Math.round(days) + ' days';
const dueIn = ms => ms < 864e5 ? 'in ' + Math.max(1, Math.round(ms / 36e5)) + 'h' : 'in ' + Math.max(1, Math.round(ms / 864e5)) + 'd';
// Changing it also moves the lines waiting for their first review.
function setFirstGap(v) {
  LS.set('first-gap', v); let n = 0;
  for (const c of Object.values(S.cards)) if (c && c.n === 1 && c.iv > 0 && c.iv <= 1 && c.grow == null && c.last) { c.iv = v; c.due = c.last + v * 864e5; n++; }
  if (n) save('cards'); refresh(); render();
}
function firstGapRow() {
  return h('div', { class: 'setrow' }, h('span', { class: 'note' }, 'New lines come back after'),
    h('div', { class: 'seg' }, [[0.25, '6 hours'], [0.5, '12 hours'], [1, '1 day']].map(([v, l]) => h('button', { 'aria-pressed': String(firstGap() === v), onclick: () => setFirstGap(v) }, l))));
}
function finishLine() {
  const d = S.drill; if (d.finished) return; d.finished = true;
  if (d.learn) { S.hint = null; d.note = { cls: 'payoff', text: 'Walkthrough done. Now play the same line from memory to lock it in.' }; render(); return; }
  const id = lineId(d.line); const now = Date.now(); const old = S.cards[id];
  // Studying ahead: a clean run of a line that is not due yet leaves its schedule alone, so extra practice never pushes it further out. A slip still brings it back soon.
  const early = old && old.grow == null && old.due > now && !d.mistakes;
  if (early) S.cards[id] = Object.assign({}, old, { ahead: (old.ahead || 0) + 1 });
  else { S.cards[id] = schedule(old, d.mistakes, now, firstGap()); delete S.cards[id].grow; }
  save('cards');
  d.tally[d.mistakes ? 'missed' : 'clean']++; d.results.push({ label: lineText(d.line), good: !d.mistakes });
  const iv = S.cards[id].iv;
  d.note = d.mistakes ? { cls: 'bad', text: `Line done, with ${d.mistakes} slip${d.mistakes > 1 ? 's' : ''}. It comes back in 10 minutes.` }
    : early ? { cls: 'payoff', text: `Clean. Extra practice keeps the schedule as it was: this line still comes back in ${gapText((S.cards[id].due - now) / 864e5)}.` }
    : { cls: 'payoff', text: `Clean. You will see this line again in ${gapText(iv)}.` };
  refresh(); render();
}
function renderDrill(panel, bar) {
  const nMp = mpDue().length;
  if (!OPEN) panel.append(h('div', { class: 'seg', style: 'margin-bottom:14px' }, [['lines', 'Opening lines'], ['mistakes', 'My mistakes' + (nMp ? ` (${nMp})` : '')], ['threats', 'Threat check'], ['loose', 'Loose pieces']].map(([v, l]) => h('button', { 'aria-pressed': String(S.drillMode === v), onclick: () => { if (S.drillMode === v) return; S.drillMode = v; S.drill = null; S.mp = null; S.th = null; S.lp = null; S.batch = false; S.hint = null; S.sel = null; render(); } }, l))));
  if (S.drillMode === 'mistakes') return renderMistakes(panel, bar);
  if (S.drillMode === 'threats') return renderThreats(panel, bar);
  if (S.drillMode === 'loose') return renderLoose(panel, bar);
  const d = S.drill; const sn = sideName(S.side);
  if (!d) {
    const branch = S.path.length ? trainLines(S.side, S.path) : [];
    const fresh = D.due.filter(l => !S.cards[lineId(l)] || S.cards[lineId(l)].grow != null), rev = D.due.filter(l => S.cards[lineId(l)] && S.cards[lineId(l)].grow == null);
    const grown = fresh.filter(l => S.cards[lineId(l)]).length;
    panel.append(h('section', { class: 'sec' },
      h('h3', {}, D.due.length ? [rev.length ? `${rev.length} to review` : '', rev.length && fresh.length ? ', ' : '', fresh.length ? `${fresh.length} to learn` : ''].join('') : (D.lines.length ? 'Nothing due right now' : 'No lines yet')),
      grown ? h('p', { class: 'ask' }, `${grown} of these ${grown === 1 ? 'is a line' : 'are lines'} you had learned that now go${grown === 1 ? 'es' : ''} further. ${grown === 1 ? 'It stays' : 'They stay'} learned; the walkthrough skips the moves you know and shows only the new ones.`) : null,
      D.lines.length ? learnedBar(learnedOf(S.side, D.lines), `${sn} lines learned`) : null,
      h('p', { class: 'ask' }, `New lines start with a walkthrough: the board shows each of your moves and you play it, then you play the line again from memory. After that the board plays your opponents’ moves and you play your ${sn} prep from memory. Clean lines come back later each time; a slip brings the line back in 10 minutes.`),
      h('div', { class: 'row' },
        fresh.length ? h('button', { class: 'btn', onclick: () => startDrill(fresh) }, grown === fresh.length ? `Learn the new moves in ${fresh.length}` : `Learn ${fresh.length} new`) : null,
        D.due.length ? h('button', { class: 'btn' + (fresh.length ? ' quiet' : ''), onclick: () => startDrill(rev.length ? rev : D.due) }, rev.length ? `Review ${rev.length} due` : 'Practice due lines') : null,
        h('button', { class: 'btn' + (D.due.length ? ' quiet' : ''), onclick: () => startDrill(D.lines), disabled: !D.lines.length }, D.due.length ? `Study all ${D.lines.length}` : `Study ahead: all ${D.lines.length}`),
        branch.length ? h('button', { class: 'btn quiet', onclick: () => startDrill(branch) }, `Only after ${lineText(S.path)}`) : null),
      D.lines.length ? h('p', { class: 'note' }, 'You can study ahead any time. A clean run of a line that is not due keeps its schedule; a slip brings it back in 10 minutes.') : null,
      D.lines.length ? firstGapRow() : null));
    const ul = h('ul', { class: 'list' }); const now = Date.now();
    for (const l of D.lines.slice(0, 40)) {
      const c = S.cards[lineId(l)];
      ul.append(h('li', { class: 'item' },
        h('button', { class: 'go', onclick: () => startDrill([l]) }, lineLabel(S.side, l) ? h('span', { class: 'san', style: 'font-size: calc(15px * var(--fs, 1))' }, lineLabel(S.side, l)) : null, h('span', { class: 'meta', style: 'color:var(--bone);font-size: calc(15px * var(--fs, 1))' }, lineText(l))),
        h('span', { class: 'tag ' + (!c ? 'dim' : c.due <= now ? 'warn' : 'ok') }, !c ? 'new' : c.grow != null ? 'new moves' : c.due <= now ? 'due' : dueIn(c.due - now))));
    }
    if (!D.lines.length) ul.append(h('li', { class: 'empty' }, `Your ${sn} repertoire is empty. Add moves in Build.`));
    panel.append(h('section', { class: 'sec' }, h('h2', {}, 'Your lines'), ul));
    if (OPEN) panel.append(resetSection());
    bar.append(h('span', { class: 'note' }, 'Go to a position in Build first to drill just that branch.'));
    return;
  }
  if (d.done) {
    const ol = h('ul', { class: 'list' });
    for (const r of d.results) ol.append(h('li', { class: 'item' }, h('span', { class: 'meta', style: 'flex:1;color:var(--bone)' }, r.label), h('span', { class: 'tag ' + (r.good ? 'ok' : 'warn') }, r.good ? 'clean' : 'slipped')));
    panel.append(h('section', { class: 'sec' }, h('h3', {}, `${d.tally.clean} clean, ${d.tally.missed} with slips`), ol,
      h('div', { class: 'row', style: 'margin-top:14px' }, h('button', { class: 'btn', onclick: () => { S.drill = null; render(); } }, 'Back to your lines'))));
    return;
  }
  const mine = d.game.turn() === S.side;
  const sheet = h('ol', { class: 'moves' });
  for (let i = 0; i < d.sheet.length; i += 2) {
    const cell = m => m ? h('span', {}, m.san, m.ann ? h('span', { class: 'ann ' + m.ann }, m.ann === 'best' ? ' ✓' : ' ?!') : '') : h('span');
    sheet.append(h('li', {}, h('span', { class: 'no' }, (i / 2 + 1) + '.'), cell(d.sheet[i]), cell(d.sheet[i + 1])));
  }
  panel.append(h('section', { class: 'sec' },
    h('div', { class: 'row', style: 'justify-content:space-between' }, h('h2', { style: 'margin:0' }, `Line ${d.i + 1} of ${d.queue.length}`), h('span', { class: 'tag ' + (d.learn ? 'warn' : 'ok') }, d.learn ? 'Learn: walkthrough' : S.cards[lineId(d.line)] ? 'Review' : 'From memory')),
    lineLabel(S.side, d.line) ? h('p', { class: 'opname' }, lineLabel(S.side, d.line)) : null,
    (() => { if (d.finished || !mine) return null; const k = posKey(d.game.fen()); const list = S.rep[S.side].get(k) || [];
      if (list.length < 2 || S.alt[S.side][k]) return null;
      return h('div', { class: 'altbox' }, h('p', { class: 'note', style: 'margin:0;color:var(--bone)' }, `You have ${list.length} moves saved here: ${list.join(' and ')}. ${list[0]} is the main line from your file, and this line plays ${d.line[d.ply]}. Train only one, or all of them?`), altChoiceRow(S.side, k, list)); })(),
    h('p', { class: 'who ' + (mine && !d.finished ? 'mine' : 'theirs') }, d.finished ? 'Line complete.' : mine ? (d.learn ? `${sn} to play. Play the move the arrow shows.` : `${sn} to play. Find your prep move.`) : 'Your opponent is thinking…'),
    h('p', { class: 'lnote ' + (d.note ? d.note.cls : '') }, d.note ? d.note.text : ''),
    drillAuthor(d),
    d.finished && noteAt(S.side, d.game.fen()) ? h('p', { class: 'lnote tip' }, noteAt(S.side, d.game.fen())) : null,
    h('div', { class: 'row' },
      d.finished && OPEN ? h('button', { class: 'btn quiet', onclick: () => extendFrom(d.line) }, 'Keep building from here') : null,
      d.finished && d.learn ? h('button', { class: 'btn', onclick: () => { d.recall = true; loadLine(); } }, 'Now from memory')
      : d.finished ? h('button', { class: 'btn', onclick: () => { d.i++; loadLine(); } }, d.i + 1 < d.queue.length ? 'Next line' : 'See how you did')
        : d.learn ? null : h('button', { class: 'btn quiet', onclick: showMove, disabled: !mine }, 'Show the move'),
      h('button', { class: 'btn quiet', onclick: () => { S.drill = null; S.hint = null; render(); } }, 'Leave drill'))));
  panel.append(h('section', { class: 'sec' }, h('h2', {}, 'Score sheet'), d.sheet.length ? sheet : h('p', { class: 'empty' }, 'Moves appear here as you play.')));
}

// ---------- Today: the daily plan ----------
const todayId = () => ymd(new Date());
function egProgress() { try { return JSON.parse(localStorage.getItem('endgame-reps-progress')) || {}; } catch { return {}; } }
function planContext(date) {
  return { date, profile: D.profile, weak: D.weak, gaps: D.gapsBoth, ends: {}, lines: D.linesBoth, due: D.dueBoth, eg: egProgress(),
    focus: lastFocus(date), mp: mpDue().length, threats: threatPositions().yes.length,
    xgaps: (S.xgaps.w || []).concat(S.xgaps.b || []).sort((a, b) => b.reach - a.reach),
    settings: Object.assign({}, S.settings, { rush: (S.stats && S.stats.rush) || S.settings.rush, storm: S.li && S.li.storm, site: onLichess() ? 'lichess' : 'chesscom' }), gamesCount: S.games.length, recentLosses: D.recentLosses || [] };
}
// The theme yesterday's review chose; failing that, lichess's weakest theme this month.
function lastFocus(date) {
  const d = new Date(date);
  for (let i = 1; i <= 3; i++) { d.setDate(d.getDate() - 1); const r = S.plans[ymd(d)]; if (r && r.review && r.review.focus && r.review.focus.length) return r.review.focus; }
  const weak = ((S.li && S.li.themes) || []).filter(x => x.nb >= 8 && !BROAD_THEMES.has(x.theme)).sort((a, b) => a.first / a.nb - b.first / b.nb)[0];
  return weak ? [{ theme: weak.theme, why: `On lichess you solve ${themeName(weak.theme)} puzzles ${Math.round(100 * weak.first / weak.nb)}% of the time on the first try, your lowest theme this month.` }] : [];
}
function ensurePlan(force) {
  const id = todayId(); const old = S.plans[id];
  if (old && !force) return;
  const plan = buildPlan(planContext(new Date()));
  for (const t of plan.tasks) if (t.id === 'import' || t.id === 'import-week') t.gamesAt = S.games.length;
  // Rebuilding (say, more time today) never undoes work: finished tasks stay exactly as they were,
  // and the new plan only adds or changes what is still open.
  const done = {};
  if (old && old.plan) {
    const kept = old.plan.tasks.filter(t => isDone(old, t)); const ids = new Set(kept.map(t => t.id));
    for (const t of kept) done[t.id] = true;
    plan.tasks = kept.filter(k => !plan.tasks.some(t => t.id === k.id)).concat(plan.tasks.map(t => ids.has(t.id) ? kept.find(k => k.id === t.id) : t));
    plan.total = plan.tasks.reduce((a, t) => a + (t.mins || 0), 0);
  }
  // What chess.com showed when the day began, so a new Rush best or puzzle high can tick its task.
  const base = old && old.base || statBase();
  // Keep everything else the day already has, above all its review: that is what picks tomorrow's focus.
  S.plans[id] = Object.assign({}, old, { plan, done, base, results: old && old.results || {} });
  savePlan(id);
}
const statBase = () => S.stats ? { rush: S.stats.rush || 0, tactics: S.stats.tactics || 0 } : { rush: null, tactics: null };
function savePlan(id) {
  const data = S.plans[id];
  if (db) db.doc('plans/' + id).set(data).catch(() => toast('Could not save your plan. Check your connection.'));
  else { const all = LS.get('plans') || {}; all[id] = data; LS.set('plans', all); }
}
// Some tasks tick themselves once the app can see they are done.
const dayStart = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return +d; };
const gamesToday = () => S.games.filter(g => gameTime(g) >= dayStart()).sort((a, b) => gameTime(a) - gameTime(b));
function autoDone(t, rec) {
  const start = dayStart(); const st = S.stats || {}; const base = rec.base || {};
  if (onLichess()) {
    const pz = liPuzzlesToday().length;
    if (t.id === 'puzzles') return pz >= (t.target || 10);
    if (t.id === 'theme') return liPuzzlesToday().filter(x => (x.themes || []).includes(t.theme)).length >= (t.target || 20);
    if (t.id === 'calc') { const p = rec.plan.tasks.find(x => x.id === 'puzzles'); return pz >= ((p && p.target) || 0) + 3; }
    if (t.id === 'rush') return !!(liStormToday() || (rec.results && rec.results.rush != null));
  }
  if (t.id === 'play' || t.id === 'blitz') return gamesToday().filter(g => !t.cls || g.cls === t.cls).length >= (t.target || 1);
  if (t.id === 'rush') return (rec.results && rec.results.rush != null) || (base.rush != null && st.rush > base.rush);
  if (t.id === 'puzzles') return base.tactics != null && st.tactics > base.tactics;
  // Runs in the endgame trainer (structures course, model lines) record when they were finished.
  if (t.action && t.action.type === 'run') { const r = (egProgress().runs || {})[t.action.name]; return !!(r && r >= start); }
  if (t.id === 'threat') return thDoneToday() >= (t.target || 8);
  if (t.id === 'loose') return lpDoneToday() >= (t.target || 10);
  if (t.id === 'mp') return mpSolvedToday() >= (t.target || 1);
  if (t.courseId || t.courseExam) { const c = egProgress().course || {}; const r = t.courseExam ? (c.stages || {})[t.courseExam] : (c.lessons || {})[t.courseId]; return !!(r && r.last >= start); }
  if (t.egId && (t.id === 'eg' || t.id.startsWith('egrev'))) { const r = (egProgress().seen || {})[t.egId]; return !!(r && (r.lastWin || r.last) >= start); }
  if (t.id === 'drill') return Object.values(S.cards).filter(c => c.last >= +start).length >= (t.target || 1);
  if (t.id.startsWith('seed-')) return D.linesBoth[t.action.side] > 0;
  if (t.id.startsWith('gap-')) { const p = t.action.path; const c = new Chess(); for (const m of p) c.move(m); return (S.rep[t.action.side].get(posKey(c.fen())) || []).length > 0; }
  if (t.id === 'import' || t.id === 'import-week') return S.games.length > (t.gamesAt || 0);
  if (t.action && t.action.type === 'review' && t.action.id) return storedReviews().some(R => R.g && R.g.id === t.action.id);
  return false;
}
// Ticks that came from lichess are written down as they happen, so past days keep them.
let autoSaveT = null;
function isDone(rec, t) {
  if (rec.done && rec.done[t.id]) return true;
  if (rec.auto && rec.auto[t.id]) return true;
  if (rec.plan.date === todayId()) {
    if (!autoDone(t, rec)) return false;
    rec.auto = rec.auto || {}; rec.auto[t.id] = true;
    clearTimeout(autoSaveT); autoSaveT = setTimeout(() => savePlan(rec.plan.date), 400);
    return true;
  }
  // Rebuilt ticks are written down too, so they survive later timestamps being overwritten.
  if (!autoDonePast(t, rec.plan.date, rec)) return false;
  rec.auto = rec.auto || {}; rec.auto[t.id] = true;
  clearTimeout(autoSaveT); autoSaveT = setTimeout(() => savePlan(rec.plan.date), 400);
  return true;
}
// For days before this fix: rebuild what we can from lichess history, games and the drill logs.
function autoDonePast(t, k, rec) {
  const x = (LS.get('li-days') || {})[k] || {}; const on = ts => !!ts && ymd(new Date(ts)) === k;
  const gs = S.games.filter(g => ymd(new Date(gameTime(g))) === k);
  const pz = rec && rec.plan.tasks.find(y => y.id === 'puzzles');
  if (t.id === 'puzzles') return (x.puzzles || 0) >= (t.target || 10);
  if (t.id === 'theme') return ((x.themes || {})[t.theme] || 0) >= (t.target || 20);
  if (t.id === 'calc') return (x.puzzles || 0) >= ((pz && pz.target) || 10) + 3;
  if (t.id === 'rush') return !!x.storm;
  if (t.id === 'play' || t.id === 'blitz') return gs.filter(g => !t.cls || g.cls === t.cls).length >= (t.target || 1);
  if (t.id === 'threat') return ((thLog()[k] || {}).n || 0) >= (t.target || 8);
  if (t.id === 'loose') return ((lpLog()[k] || {}).n || 0) >= (t.target || 10);
  // Best effort from "last done" timestamps: these count when the last time was that day.
  if (t.action && t.action.type === 'run') return on((egProgress().runs || {})[t.action.name]);
  if (t.courseId || t.courseExam) { const c = egProgress().course || {}; const r = t.courseExam ? (c.stages || {})[t.courseExam] : (c.lessons || {})[t.courseId]; return !!r && on(r.last); }
  if (t.egId && (t.id === 'eg' || t.id.startsWith('egrev'))) { const r = (egProgress().seen || {})[t.egId]; return !!r && (on(r.lastWin) || on(r.last)); }
  if (t.id === 'mp') return Object.values(mpCards()).filter(c => on(c.last)).length >= (t.target || 1);
  if (t.id === 'drill') return Object.values(S.cards).filter(c => on(c.last)).length >= (t.target || 1);
  // Lasting states: once done they stay done.
  if (t.id.startsWith('seed-') || t.id.startsWith('gap-') || t.id === 'import' || t.id === 'import-week' || (t.action && t.action.type === 'review')) return autoDone(t, rec || { plan: { tasks: [] } });
  return false;
}
function ratio(rec) { const ts = rec.plan.tasks; return ts.length ? ts.filter(t => isDone(rec, t)).length / ts.length : 0; }
function streak() {
  let n = 0; const d = new Date();
  const today = S.plans[todayId()];
  if (today && ratio(today) >= 0.6) n++;
  for (let i = 1; i < 400; i++) { d.setDate(d.getDate() - 1); const r = S.plans[ymd(d)]; if (r && ratio(r) >= 0.6) n++; else break; }
  return n;
}
function runAction(t) {
  const a = t.action;
  if (a.type === 'url') return;
  if (a.side && a.side !== S.side) { S.side = a.side; S.drill = null; goTo([]); refresh(); }
  if (a.type === 'tab') { S.tab = a.tab; render(); }
  else if (a.type === 'review') { const g = S.games.find(x => x.id === a.id); if (g) startReview(g); else { S.tab = 'games'; render(); } }
  else if (a.type === 'gap') { S.tab = 'build'; goTo(a.path); render(); }
  else if (a.type === 'threats') { S.tab = 'drill'; S.drillMode = 'threats'; S.drill = null; S.mp = null; S.th = null; render(); startThreats(a.n || 8); }
  else if (a.type === 'loose') { S.tab = 'drill'; S.drillMode = 'loose'; S.drill = null; S.mp = null; S.lp = null; render(); startLoose(a.n || 10); }
  else if (a.type === 'mistakes') { S.tab = 'drill'; S.drillMode = 'mistakes'; S.drill = null; S.mp = null; render(); const due = mpDue(); if (due.length) startMp(due); }
  else if (a.type === 'seed') { S.tab = 'build'; goTo([]); render(); }
  else if (a.type === 'course') { S.tab = 'endgames'; render(); if (window.PawnCourse) window.PawnCourse.open(a); window.scrollTo({ top: 0 }); }
  else if (a.type === 'endgame' || a.type === 'run') {
    S.tab = 'endgames'; render();
    if (window.PawnCourse) window.PawnCourse.ladder();
    const sel = a.type === 'endgame' ? '#app #chapters .chapter' : '#app #runs .run';
    const btn = [...document.querySelectorAll(sel)].find(b => (b.querySelector('.name') || {}).textContent === (a.title || a.name));
    if (btn && !btn.disabled) { btn.click(); btn.scrollIntoView({ block: 'nearest' }); }
    window.scrollTo({ top: 0 });
  }
}
const ACTION_LABEL = { review: 'Review with engine', url: 'Open', tab: 'Go', gap: 'Open in Build', seed: 'Open Build', endgame: 'Start chapter', course: 'Open lesson', run: 'Start', mistakes: 'Start', threats: 'Start', loose: 'Start' };
const KIND_LABEL = { tactics: 'Tactics', openings: 'Openings', endgames: 'Endgames', play: 'Play', review: 'Review', setup: 'Setup' };

const onLichess = () => !!(S.settings && S.settings.lichessUser);
const liPuzzlesToday = () => (S.li && S.li.puzzlesToday && S.li.puzzlesToday.date === todayId()) ? S.li.puzzlesToday.list : [];
const liStormToday = () => (S.li && S.li.stormToday && S.li.stormToday.date === todayId()) ? S.li.stormToday : null;
// What chess.com says about a task today: games played, a new Rush best, a puzzle high.
function taskResult(t, rec) {
  const st = S.stats || {}; const base = rec.base || {};
  if (t.id === 'play' || t.id === 'blitz') {
    const gs = gamesToday(); if (!gs.length) return null;
    const RES = { 1: 'Won', 0: 'Lost', 0.5: 'Drew' };
    return h('ul', { class: 'tres' }, gs.map(g => h('li', { class: g.score === 1 ? 'w' : g.score === 0 ? 'l' : 'd' },
      `${RES[g.score]} as ${sideName(g.me)} vs ${g.opp}${g.oppElo ? ' (' + g.oppElo + ')' : ''} · ${g.cls}${g.myElo ? ' · you ' + g.myElo : ''}${g.opening ? ' · ' + g.opening : ''}`)));
  }
  if (onLichess() && (t.id === 'puzzles' || t.id === 'calc')) {
    if (S.li.puzzleErr === 'scope' || S.li.puzzleErr === 'token') return t.id === 'puzzles' ? h('p', { class: 'tres-line' }, h('span', { class: 'note' }, 'To tick this from lichess, add a token with puzzle access: '), h('a', { class: 'note', href: LI_TOKEN_URL, target: '_blank', rel: 'noopener' }, 'create one'), h('span', { class: 'note' }, ', then paste it in Settings.')) : null;
    const pz = liPuzzlesToday(); if (!pz.length || t.id === 'calc') return null;
    const won = pz.filter(x => x.win).length; const avg = Math.round(pz.reduce((a, x) => a + (x.rating || 0), 0) / pz.length);
    return h('p', { class: 'tres-line' + (won / pz.length >= 0.7 ? ' w' : '') }, `${pz.length} solved today, ${won} right (${Math.round(100 * won / pz.length)}%). Puzzles averaged ${avg}${S.li.puzzle ? `; your puzzle rating is ${S.li.puzzle}` : ''}.`);
  }
  if (t.id === 'theme' && onLichess()) { const pz = liPuzzlesToday().filter(x => (x.themes || []).includes(t.theme)); if (!pz.length) return null; const won = pz.filter(x => x.win).length;
    return h('p', { class: 'tres-line' + (won / pz.length >= 0.7 ? ' w' : '') }, `${pz.length} ${themeName(t.theme)} puzzles so far, ${won} right.`); }
  if (t.id === 'rush' && onLichess() && liStormToday()) { const s = liStormToday(); return h('p', { class: 'tres-line w' }, `Today’s best Storm: ${s.score} over ${s.runs} run${s.runs > 1 ? 's' : ''}${S.li.storm ? ` (all-time ${S.li.storm})` : ''}.`); }
  if (t.id === 'rush' && !onLichess()) {
    if (base.rush != null && st.rush > base.rush) return h('p', { class: 'tres-line w' }, `New Puzzle Rush best: ${st.rush} (was ${base.rush || 'none'}).`);
    const r = rec.results || {};
    const inp = h('input', { type: 'text', inputmode: 'numeric', value: r.rush != null ? r.rush : '', placeholder: 'score', style: 'width:5em', 'aria-label': 'Your Puzzle Rush score today' });
    inp.addEventListener('change', () => { const v = parseInt(inp.value, 10); rec.results = rec.results || {}; if (v >= 0) rec.results.rush = v; else delete rec.results.rush;
      if (v > (S.settings.rush || 0) && !(st.rush >= v)) { S.settings.rush = v; save('settings'); } savePlan(todayId()); renderToday(); });
    return h('div', { class: 'row tres-line' }, h('span', { class: 'note' }, r.rush != null ? `You scored ${r.rush}.` : 'Scored today:'), inp);
  }
  if (t.id === 'puzzles' && base.tactics != null && st.tactics > base.tactics) return h('p', { class: 'tres-line w' }, `New puzzle-rating high: ${st.tactics}.`);
  return null;
}
const checkable = rec => rec.plan.tasks.some(t => ['play', 'blitz', 'rush', 'puzzles'].includes(t.id) && !isDone(rec, t));
const LI_TOKEN_URL = 'https://lichess.org/account/oauth/token/create?scopes[]=puzzle:read&description=ChessKeeper';
async function checkChessCom(quiet) {
  if (!(S.username || S.settings.lichessUser) || S.syncing) return;
  S.syncing = true; if (S.tab === 'today') renderToday();
  const before = S.games.length; const failed = [];
  const rec = S.plans[todayId()]; const fixBase = () => { if (rec && !(rec.base && rec.base.rush != null) && S.stats) { rec.base = statBase(); savePlan(todayId()); } };
  fixBase();
  if (S.username) try { const pgn = await syncChessCom(S.username, { months: S.games.some(g => srcOf(g) === 'chesscom' && g.who === S.username.toLowerCase()) ? 1 : MONTHS }); fixBase(); await removeGames(notFrom('chesscom', S.username)); await importText(pgn, S.username, true); } catch { failed.push('chess.com'); }
  if (S.settings.lichessUser) try { const pgn = await syncLichess(S.settings.lichessUser); await importText(pgn, S.settings.lichessUser, true, 'lichess'); } catch { failed.push('lichess'); }
  const n = S.games.length - before;
  if (!quiet) toast(failed.length ? `Could not reach ${failed.join(' or ')} just now` : n ? `Found ${n} new game${n > 1 ? 's' : ''}` : 'No new games since the last check');
  S.syncing = false; render();
}

const engineReady = () => engineOk() && location.protocol !== 'file:';
async function runDayReview(rec) {
  S.reviewing = 'Reading your day…'; if (S.tab === 'today') renderToday();
  // The plan can be rebuilt while the engine works, and the day can roll over: save the review on the day it belongs to.
  const day = rec.plan.date || todayId();
  try { const review = await dailyReview(rec, msg => { S.reviewing = msg; const e = $('#rw-revprog'); if (e) e.textContent = msg; }); rec.review = review; if (S.plans[day]) S.plans[day].review = review; savePlan(day); }
  catch { toast('The review did not finish. Try again.'); }
  S.reviewing = null; if (S.tab === 'today') renderToday();
}
function reviewCard(rec, allDone) {
  const R = rec.review;
  if (!R) return h('section', { class: 'review' }, h('h3', {}, 'Your day in review'),
    h('p', { class: 'ask' }, allDone ? 'Everything is done. The engine is going through your lost games now.' : 'When every task is ticked, ChessKeeper reviews your day: what went well, why any game was lost, which puzzle themes you missed, and what tomorrow should train.'),
    S.reviewing ? h('p', { class: 'note', id: 'rw-revprog' }, S.reviewing) : h('button', { class: 'btn quiet tiny', onclick: () => runDayReview(rec) }, allDone ? 'Review my day' : 'Review my day so far'));
  return h('section', { class: 'review' }, h('h3', {}, 'Your day in review'),
    R.good.length ? [h('h2', { class: 'good' }, 'Went well'), h('ul', {}, R.good.map(x => h('li', {}, x)))] : null,
    R.bad.length || R.losses.length ? [h('h2', { class: 'bad' }, 'To work on'), h('ul', {}, R.bad.map(x => h('li', {}, x)), R.losses.map(l => h('li', {}, `Lost to ${l.g.opp}. ${l.text} `, l.i != null && engineOk() ? h('button', { class: 'btn quiet tiny', onclick: () => { startReview(l.g); setTimeout(() => { if (S.review) { S.review.idx = l.i; render(); } }, 50); } }, 'See it') : null)))] : null,
    R.next ? h('p', { class: 'lede', style: 'margin:6px 0 0' }, R.next) : h('p', { class: 'note' }, 'Nothing stood out to drill tomorrow. The plan keeps its weekly rhythm.'),
    h('div', { class: 'row', style: 'margin-top:10px' }, h('button', { class: 'btn quiet tiny', disabled: !!S.reviewing, onclick: () => runDayReview(rec) }, S.reviewing ? 'Reviewing…' : 'Review again'), h('span', { class: 'note' }, `Reviewed ${ago(R.at)}`)));
}
// The last two weeks, every day: plan done, puzzles, Storm, games, drills, with totals.
function historySection() {
  const H = LS.get('li-days') || {}; const TL = thLog(), LL = lpLog(); const rows = []; const d = new Date();
  for (let i = 0; i < 14; i++) {
    const k = ymd(d); const x = H[k] || {};
    rows.push({ k, d: new Date(d), r: S.plans[k], x, gs: S.games.filter(g => ymd(new Date(gameTime(g))) === k), dr: ((TL[k] || {}).n || 0) + ((LL[k] || {}).n || 0) });
    d.setDate(d.getDate() - 1);
  }
  if (!rows.some(o => o.r || o.x.puzzles || o.x.storm || o.gs.length || o.dr)) return null;
  const wld = gs => [['W', 1], ['L', 0], ['D', 0.5]].map(([l, v]) => [gs.filter(g => g.score === v).length, l]).filter(x => x[0]).map(x => x.join('')).join(' ');
  const maxP = Math.max(1, ...rows.map(o => o.x.puzzles || 0));
  const tb = h('tbody');
  for (const { d, r, x, gs, dr } of rows) {
    const empty = !r && !x.puzzles && !x.storm && !gs.length && !dr; const k = ymd(d); const past = k !== todayId();
    tb.append(h('tr', { class: (empty ? 'off' : '') + (r && past ? ' click' : ''), title: r && past ? 'Show this day’s tasks' : '', onclick: r && past ? () => { S.histOpen = S.histOpen === k ? null : k; renderToday(); } : null },
      h('td', {}, d.toLocaleDateString('en', { weekday: 'short', day: 'numeric' })),
      h('td', {}, r ? [h('span', { class: 'bar' }, h('i', { style: `width:${Math.round(100 * ratio(r))}%` })), Math.round(100 * ratio(r)) + '%'] : h('span', { class: 'note' }, '–')),
      h('td', { class: x.puzzles ? '' : 'dim' }, x.puzzles ? [h('span', { class: 'pbar' }, h('i', { style: `width:${Math.round(100 * x.puzzles / maxP)}%` })), h('b', {}, String(x.puzzles)), h('span', { class: 'note' }, ` · ${x.won || 0} right`)] : '–'),
      h('td', { class: x.storm ? '' : 'dim' }, x.storm ? [h('b', {}, String(x.storm)), x.stormRuns > 1 ? h('span', { class: 'note' }, ` ×${x.stormRuns}`) : null] : '–'),
      h('td', { class: gs.length ? '' : 'dim' }, gs.length ? wld(gs) : '–'),
      h('td', { class: dr ? '' : 'dim' }, dr ? String(dr) : '–')));
    // A past day's tasks, to tick what you did that the app could not see.
    if (r && S.histOpen === k) tb.append(h('tr', { class: 'histday' }, h('td', { colspan: 6 },
      h('ul', { class: 'histtasks' }, r.plan.tasks.map(t => { const done = isDone(r, t); const auto = done && !(r.done && r.done[t.id]);
        return h('li', {}, h('button', { class: 'tick', 'aria-pressed': String(done), disabled: auto, title: auto ? 'Ticked automatically' : '',
          onclick: e => { e.stopPropagation(); r.done = r.done || {}; if (r.done[t.id]) delete r.done[t.id]; else r.done[t.id] = true; savePlan(k); renderToday(); } }, done ? '✓' : ''), h('span', {}, t.title || t.id)); })),
      h('p', { class: 'note' }, 'Tick anything you did that day that ChessKeeper could not see. A day counts toward your streak at 60%.'))));
  }
  const sum = f => rows.reduce((a, o) => a + (f(o) || 0), 0);
  const tp = sum(o => o.x.puzzles), tw = sum(o => o.x.won), ts = sum(o => o.x.stormRuns || (o.x.storm ? 1 : 0)), tg = rows.flatMap(o => o.gs), td = sum(o => o.dr);
  const active = rows.filter(o => o.x.puzzles || o.x.storm || o.gs.length || o.dr || (o.r && ratio(o.r) > 0)).length;
  const tf = h('tfoot', {}, h('tr', {}, h('td', {}, 'Total'), h('td', {}, h('span', { class: 'note' }, `${active} of 14 days active`)),
    h('td', {}, tp ? [h('b', {}, String(tp)), h('span', { class: 'note' }, ` · ${tw} right`)] : '–'),
    h('td', {}, ts ? `${ts} run${ts > 1 ? 's' : ''}` : '–'), h('td', {}, tg.length ? wld(tg) : '–'), h('td', {}, td ? String(td) : '–')));
  return h('section', { class: 'sec' }, h('h2', {}, 'Your last two weeks'),
    h('table', { class: 'hist' }, h('thead', {}, h('tr', {}, ['Day', 'Plan', 'Puzzles', 'Storm', 'Games', 'Drills'].map(t => h('th', {}, t)))), tb, tf),
    h('p', { class: 'note' }, 'Puzzles: how many you did, and how many you got right first time. Storm is the day’s best score, ×runs when you played more than one. Drills are threat checks and loose-piece rounds. Click a past day to see and tick its tasks.'));
}
function renderToday() {
  const box = $('#rw-today'); box.replaceChildren();
  if (!onLichess()) {
    const u = h('input', { type: 'text', id: 'today-liuser', placeholder: 'lichess username', autocomplete: 'off' });
    const t = h('input', { type: 'password', id: 'today-litoken', placeholder: 'lichess token (lip_…)', autocomplete: 'off' });
    box.append(h('section', { class: 'card acard linkcard' }, h('p', { class: 'eyebrow' }, 'Your daily plan'), h('h3', { class: 'plantitle' }, 'Link lichess to start'),
      h('p', { class: 'ask' }, 'The plan gives you puzzles, Puzzle Storm and games each day, then reads lichess to tick them off, review your day and pick tomorrow’s focus. chess.com does not share puzzle history, so the plan runs on lichess.'),
      h('label', { class: 'field' }, h('span', { class: 'note' }, 'Username'), u),
      h('label', { class: 'field' }, h('span', { class: 'note' }, 'API token'), t, h('a', { class: 'note', href: LI_TOKEN_URL, target: '_blank', rel: 'noopener' }, 'Create one with puzzle access ↗')),
      h('div', { class: 'row' }, h('button', { class: 'btn', disabled: !!S.syncing, onclick: async () => { if (!u.value.trim()) return toast('Enter your lichess username'); S.syncing = true; renderToday(); const ok = await linkLichess(u.value.trim(), t.value.trim()); S.syncing = false; render(); if (ok) toast('lichess linked. Here is your plan.'); } }, S.syncing ? 'Linking…' : 'Link lichess'),
        h('button', { class: 'btn quiet', onclick: () => { S.tab = 'settings'; render(); } }, 'Open Settings'))));
    return;
  }
  const rec = S.plans[todayId()];
  if (!rec) { box.append(h('p', { class: 'empty' }, 'Building today’s plan…')); return; }
  const allDone = rec.plan.tasks.every(t => isDone(rec, t));
  if (allDone && !rec.review && !S.reviewing && engineReady()) runDayReview(rec);
  const P = rec.plan; const now = new Date();
  const doneN = P.tasks.filter(t => isDone(rec, t)).length;
  const left = h('div', { class: 'plan' });
  const setRow = (label, opts, cur, fn) => h('div', { class: 'setrow' }, h('span', { class: 'note' }, label), h('div', { class: 'seg' }, opts.map(([v, l]) => h('button', { 'aria-pressed': String(cur === v), onclick: () => fn(v) }, l))));
  const changed = () => { save('settings'); ensurePlan(true); render(); };
  const setBar = h('section', { class: 'setsec top' },
    setRow('Time today', [[20, '20 min'], [40, '40 min'], [60, '1 hour'], [90, '90 min'], [120, '2 hours'], [180, '3 hours']], S.settings.mins, v => { S.settings.mins = v; changed(); }),
    setRow('Games to play', [['auto', 'Auto'], ['rapid', 'Rapid'], ['blitz', 'Blitz'], ['bullet', 'Bullet']], S.settings.cls, v => { S.settings.cls = v; changed(); }),
    h('div', { class: 'row' }, h('button', { class: 'btn quiet tiny', onclick: () => { ensurePlan(true); render(); toast('Plan rebuilt from your latest data'); } }, 'Rebuild today’s plan'),
      h('span', { class: 'note' }, 'Rebuilding keeps what you have ticked.')));

  left.append(setBar);
  left.append(h('p', { class: 'eyebrow' }, now.toLocaleDateString('en', { weekday: 'long', day: 'numeric', month: 'long' })),
    h('h3', { class: 'plantitle' }, P.title),
    h('p', { class: 'ask' }, P.note),
    h('div', { class: 'progress' }, h('span', {}, `${doneN} of ${P.tasks.length} done`), h('span', { class: 'note' }, `about ${P.total} minutes`), h('i', { style: `width:${Math.round(100 * doneN / Math.max(1, P.tasks.length))}%` })));
  const siteName = onLichess() ? 'lichess' : 'chess.com';
  if ((S.username || S.settings.lichessUser) && location.protocol !== 'file:') left.append(h('div', { class: 'row', style: 'margin:-4px 0 14px' },
    h('button', { class: 'btn quiet tiny', disabled: !!S.syncing, onclick: () => checkChessCom(false) }, S.syncing ? `Checking ${siteName}…` : `Check ${siteName} for what I did`),
    h('span', { class: 'note' }, onLichess() ? 'Games, puzzles and Puzzle Storm tick themselves.' : 'Games, a new Puzzle Rush best and puzzle highs tick themselves.')));
  const ul = h('ol', { class: 'tasks' });
  P.tasks.forEach(t => {
    const done = isDone(rec, t); const auto = !(rec.done && rec.done[t.id]) && done;
    const asLink = t.action.type === 'url' || (t.action.type === 'review' && (!engineOk() || !S.games.find(g => g.id === t.action.id)) && t.action.url);
    const act = asLink
      ? h('a', { class: 'btn tiny' + (done ? ' quiet' : ''), href: t.action.url, target: '_blank', rel: 'noopener' }, (t.url ? 'Open game' : 'Open on ' + (t.action.url.includes('lichess') ? 'lichess' : 'chess.com')) + ' ↗')
      : h('button', { class: 'btn tiny' + (done ? ' quiet' : ''), onclick: () => runAction(t) }, ACTION_LABEL[t.action.type] || 'Go');
    ul.append(h('li', { class: 'task' + (done ? ' done' : '') },
      h('button', { class: 'tick', 'aria-pressed': String(done), 'aria-label': (done ? 'Mark not done: ' : 'Mark done: ') + t.title, disabled: auto, title: auto ? 'Ticked automatically' : '',
        onclick: () => { rec.done = rec.done || {}; if (rec.done[t.id]) delete rec.done[t.id]; else rec.done[t.id] = true; savePlan(todayId()); renderToday(); } }, done ? '✓' : ''),
      h('div', { class: 'tbody' },
        h('div', { class: 'thead' }, h('span', { class: 'tkind k-' + t.kind }, KIND_LABEL[t.kind] || ''), h('span', { class: 'tmins' }, t.mins + ' min')),
        h('div', { class: 'ttitle' }, t.title),
        h('p', { class: 'twhy' }, t.why), taskResult(t, rec)),
      h('div', { class: 'tact' }, act)));
  });
  left.append(ul);
  if (new Date().getDay() === 0) left.append(weekCard('Your week in review'));
  left.append(reviewCard(rec, allDone));

  // Right: streak, week, what your games say.
  const right = h('div', { class: 'coach' });
  const st = streak(); const themes = weekThemes(D.weak); const wd = weekdayIdx(now);
  const strip = h('div', { class: 'week' });
  for (let i = 0; i < 7; i++) {
    const d = new Date(now); d.setDate(now.getDate() - wd + i); const r = S.plans[ymd(d)];
    const state = i > wd ? 'future' : r ? (ratio(r) >= 0.6 ? 'hit' : i === wd ? 'part' : ratio(r) > 0 ? 'part' : 'miss') : 'none';
    const th = r ? r.plan.theme : themes[i];
    strip.append(h('div', { class: 'wday s-' + state + (i === wd ? ' now' : '') }, h('b', {}, d.toLocaleDateString('en', { weekday: 'short' })), h('span', {}, (THEME[th] || '').replace(' day', '').replace('Slow chess', 'Slow'))));
  }
  const histSec = historySection(); 
  right.append(h('section', { class: 'sec' }, h('div', { class: 'streak' }, h('b', {}, String(st)), h('span', {}, st === 1 ? 'day in a row' : 'days in a row')), h('p', { class: 'note' }, 'A day counts when you finish at least 60% of its plan.'), strip));

  if (histSec) right.append(histSec);
  const p = D.profile; const sec = h('section', { class: 'sec' }, h('h2', {}, 'What your games say'));
  if (!p) {
    sec.append(h('p', { class: 'empty' }, `No games yet. Import ${S.username || 'your'} games and this fills in: ratings, how you lose, and what to work on first.`), h('button', { class: 'btn tiny', onclick: () => { S.tab = 'games'; render(); } }, 'Import games'));
  } else {
    const rows = h('div', { class: 'ratings' });
    const both = p.sites.lichess && p.sites.chesscom;
    for (const [k, c] of Object.entries(p.classes).filter(([k, c]) => c.cls !== 'other' && (c.n >= 3 || k === p.mainKey)).sort((a, b) => b[1].recent - a[1].recent || b[1].n - a[1].n)) {
      rows.append(h('div', { class: 'rating' + (k === p.mainKey ? ' main' : '') }, h('span', { class: 'note' }, both ? `${c.cls} · ${c.site === 'lichess' ? 'lichess' : 'chess.com'}` : c.cls), h('b', {}, c.last ? String(c.last) : '–'),
        h('span', { class: 'trend ' + (c.trend > 0 ? 'up' : c.trend < 0 ? 'down' : '') }, c.trend ? (c.trend > 0 ? '+' : '−') + Math.abs(c.trend) : '±0'), h('span', { class: 'note' }, c.recent ? `${c.recent} game${c.recent > 1 ? 's' : ''} in 30 days · scored ${pc(c.score)}` : `none in 30 days · scored ${pc(c.score)} before`)));
    }
    if (onLichess() && S.li.puzzle) rows.append(h('div', { class: 'rating' }, h('span', { class: 'note' }, 'puzzles'), h('b', {}, String(S.li.puzzle)), h('span'), h('span', { class: 'note' }, S.li.storm ? `lichess puzzles · Storm best ${S.li.storm}` : 'lichess puzzles')));
    else if (S.stats && S.stats.tactics) rows.append(h('div', { class: 'rating' }, h('span', { class: 'note' }, 'puzzles'), h('b', {}, String(S.stats.tactics)), h('span'), h('span', { class: 'note' }, 'tactics rating')));
    sec.append(rows, h('p', { class: 'note' }, `Based on your last ${p.pool} games${both ? ` (${p.sites.lichess} lichess, ${p.sites.chesscom} chess.com)` : ''}, every time control. Each rating is for one site and time control, never mixed. ${onLichess() ? 'lichess ratings are your current ones, refreshed on every sync. ' : ''}Trend is the change over the last 30 days you played. ${tierFor(p.elo).note}`));
    const wl = h('ul', { class: 'list weak' });
    const NAMES = { time: 'The clock', tactics: 'Tactics', endgames: 'Endgames', openings: 'Openings', tilt: 'Playing on tilt' };
    for (const w of D.weak) wl.append(h('li', { class: 'item' }, h('div', { style: 'flex:1;min-width:0' }, h('div', { class: 'wname' }, NAMES[w.key]), h('div', { class: 'meta' }, w.text)), h('span', { class: 'meter' }, h('i', { style: `width:${Math.round(100 * w.score)}%` }))));
    if (!D.weak.length) wl.append(h('li', { class: 'empty' }, p.losses.n < 5 ? 'Not enough losses yet to spot a pattern. Import more games.' : 'No single weakness stands out. The plan keeps a balanced week.'));
    sec.append(h('h2', { style: 'margin-top:18px' }, 'Work on, in this order'), wl);
    const ops = p.openings.slice(0, 6);
    if (ops.length) {
      const ol = h('ul', { class: 'list' });
      for (const o of ops) ol.append(h('li', { class: 'item' }, h('span', { class: 'meta', style: 'flex:1;color:var(--bone)' }, `${o.name}`), h('span', { class: 'note' }, `as ${sideName(o.side)} · ${o.n} games`), h('span', { class: 'tag ' + (o.score >= 0.55 ? 'ok' : o.score < 0.45 ? 'gap' : 'dim') }, pc(o.score))));
      sec.append(h('h2', { style: 'margin-top:18px' }, 'Your most played openings'), ol);
    }
  }
  if (!onLichess() && !(S.stats && S.stats.rush)) {
    const inp = h('input', { type: 'text', id: 'rw-rush', inputmode: 'numeric', value: S.settings.rush || '', placeholder: 'e.g. 24', style: 'width:6em' });
    inp.addEventListener('change', () => { S.settings.rush = +inp.value || null; save('settings'); });
    sec.append(h('div', { class: 'row', style: 'margin-top:16px' }, h('label', { class: 'note', for: 'rw-rush' }, 'Your Puzzle Rush best'), inp));
  }
  right.append(sec);
  box.append(left, right);
}

// ---------- Home (openings app) ----------
// One card per side: how big the repertoire is, how much of what players at your level play it covers,
// what is due to practice, and the biggest holes. Below: where your own games left your prep.
function goSide(sd, tab, path) { S.side = sd; S.tab = tab; S.drill = null; S.hint = null; goTo(path || []); refresh(); render(); window.scrollTo(0, 0); }
function practice(sd) { goSide(sd, 'drill'); if (D.due.length) startDrill(D.due); }
function coverageOf(sd) { const xs = S.xgaps[sd]; if (!xs) return null; const miss = openHoles(sd).reduce((a, g) => a + g.reach, 0); return Math.max(0, Math.min(1, 1 - miss)); }
function ring(p) {
  const r = 34, c = 2 * Math.PI * r, v = p == null ? 0 : p;
  const svg = `<svg viewBox="0 0 84 84" aria-hidden="true"><circle cx="42" cy="42" r="${r}" class="rt"/>${p == null ? '' : `<circle cx="42" cy="42" r="${r}" class="rv" stroke-dasharray="${(c * v).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 42 42)"/>`}</svg>`;
  const el = h('div', { class: 'ring' + (p == null ? ' none' : v >= .8 ? ' good' : v >= .5 ? ' mid' : ' low') }); el.innerHTML = svg;
  el.append(h('b', {}, p == null ? '?' : Math.round(v * 100) + '%')); return el;
}
function sideCard(sd) {
  const sn = sideName(sd); const rep = S.rep[sd];
  let moves = 0; for (const l of rep.values()) moves += l.length;
  const lines = trainLines(sd); const now = Date.now();
  let nNew = 0, nDue = 0; const grown = []; for (const l of lines) { const c = S.cards[hashStr(sd + ':' + l.join(' '))]; if (!c) nNew++; else if (c.grow != null) grown.push(l); else if (c.due <= now) nDue++; }
  const nGrown = grown.length;
  const card = h('section', { class: 'hcard side-' + sd });
  card.append(h('header', { class: 'hhead' },
    h('span', { class: 'hking', 'aria-hidden': 'true' }, sd === 'w' ? '♔' : '♚'),
    h('div', { class: 'grow' }, h('h2', {}, sn), h('p', { class: 'hsub' }, moves ? `${moves} move${moves === 1 ? '' : 's'} · ${lines.length} line${lines.length === 1 ? '' : 's'}` : 'Nothing saved yet')),
    h('button', { class: 'btn quiet', onclick: () => goSide(sd, 'build') }, moves ? 'Open' : 'Start')));
  if (!moves) {
    card.append(h('p', { class: 'ask' }, `Play your ${sn} moves on the board and save them, or import a PGN from a course. Only what you save counts as your prep.`),
      h('div', { class: 'row' }, h('button', { class: 'btn', onclick: () => goSide(sd, 'build') }, `Build your ${sn} repertoire`)));
    return card;
  }
  // Coverage
  const cov = coverageOf(sd); const scanning = S.scanning && S.scanning.side === sd; const at = LS.get('xgaps-at-' + sd);
  const upTo = Math.ceil(depthTarget() / 2);
  const colA = h('div', { class: 'hcol' }), colB = h('div', { class: 'hcol' }); card.append(h('div', { class: 'hbody' }, colA, colB));
  colA.append(h('div', { class: 'hcov' }, ring(cov),
    h('div', {},
      h('b', { class: 'hbig' }, cov == null ? 'Coverage' : `${Math.round(cov * 100)}% covered`),
      h('p', { class: 'note scanprog' }, scanning ? `Checked ${S.scanning.n} positions on lichess…` : cov == null ? `Not checked yet: how much of what players at your level play you can answer, to move ${upTo}.` : `Games at your level that stay in your prep to move ${upTo}${at ? ` · checked ${ago(at)}` : ''}`),
      h('button', { class: 'btn quiet tiny', disabled: !!S.scanning, onclick: () => runScan(sd) }, scanning ? 'Checking…' : cov == null ? 'Check coverage' : 'Check again'))));
  colB.append(learnedBar(learnedOf(sd, lines), 'lines learned'));
  // Practice
  // Lines you had learned that a new import made longer: kept apart from brand new lines.
  if (nGrown) colB.append(h('div', { class: 'hprac hgrown' },
    h('div', { class: 'grow' }, h('b', { class: 'hbig' }, `${nGrown} line${nGrown === 1 ? '' : 's'} you know ${nGrown === 1 ? 'has' : 'have'} new moves`),
      h('p', { class: 'note' }, 'Still learned. The walkthrough skips what you know and shows only the new moves.')),
    h('button', { class: 'btn', onclick: () => { goSide(sd, 'drill'); startDrill(grown); } }, 'Learn new moves')));
  const todo = nNew + nDue;
  colB.append(h('div', { class: 'hprac' + (todo ? ' due' : '') },
    h('div', { class: 'grow' }, h('b', { class: 'hbig' }, todo ? `${todo} line${todo === 1 ? '' : 's'} to practice` : 'All practiced'),
      h('p', { class: 'note' }, todo ? [nDue ? `${nDue} due for review` : '', nDue && nNew ? ' · ' : '', nNew ? `${nNew} new` : ''].join('') : 'Nothing is due. Lines come back as you are about to forget them.')),
    h('button', { class: 'btn' + (todo ? '' : ' quiet'), onclick: () => todo ? practice(sd) : goSide(sd, 'drill') }, todo ? 'Practice' : 'See lines')));
  // Holes
  const holes = openHoles(sd).slice(0, 3);
  if (holes.length) {
    const ul = h('ul', { class: 'list' });
    for (const g of holes) ul.append(h('li', { class: 'item' },
      h('button', { class: 'go', onclick: () => goSide(sd, 'build', g.path.concat(g.san)) },
        h('span', { class: 'san' }, g.san), h('span', { class: 'meta' }, ecoName(g.path.concat(g.san)) ? h('span', { class: 'mvname' }, ecoName(g.path.concat(g.san))) : null, `after ${lineText(g.path)} · ${Math.max(1, Math.round(100 * g.reach))}% of games`)),
      h('button', { class: 'btn tiny', onclick: () => goSide(sd, 'build', g.path.concat(g.san)) }, 'Fix it')));
    card.append(h('h3', { class: 'hh3' }, 'Biggest holes'), ul);
  }
  return card;
}
function gameMistakes(sd) {
  const G = D.gapsBoth && D.gapsBoth[sd]; if (!G) return [];
  return G.list.filter(g => g.type === 'dev' || g.type === 'opp' || g.type === 'nomove').slice(0, 4).map(g => ({ g, sd }));
}
function renderHome() {
  const box = $('#rw-home'); box.replaceChildren();
  const hr = new Date().getHours(); const hi = hr < 12 ? 'Good morning' : hr < 18 ? 'Good afternoon' : 'Good evening';
  const todo = ['w', 'b'].reduce((a, sd) => a + (D.dueBoth ? D.dueBoth[sd] : 0), 0);
  box.append(h('p', { class: 'eyebrow' }, 'Your openings'), h('h3', { class: 'plantitle' }, todo ? `${hi}. ${todo} line${todo === 1 ? '' : 's'} to practice.` : `${hi}. Nothing to practice right now.`));
  box.append(h('div', { class: 'hcards' }, sideCard('w'), sideCard('b')));
  // Games vs repertoire
  const sec = h('section', { class: 'sec hgames' }, h('h2', {}, 'From your games'));
  const linked = S.username || S.settings.lichessUser;
  if (!S.games.length) {
    sec.append(h('p', { class: 'ask' }, linked ? 'Your games are syncing. Mistakes against your repertoire show here.' : 'Link your lichess or chess.com account and ChessKeeper shows where your games left your prep.'),
      linked ? null : h('div', { class: 'row' }, h('button', { class: 'btn quiet', onclick: () => { S.tab = 'settings'; render(); } }, 'Link an account')));
  } else {
    const items = gameMistakes('w').concat(gameMistakes('b')).sort((a, b) => b.g.games.length - a.g.games.length).slice(0, 6);
    const TYPE = { opp: ['No answer saved', 'gap'], nomove: ['No move saved', 'gap'], dev: ['You left your prep', 'warn'] };
    const box2 = h('div', { class: 'gaps' });
    for (const { g, sd } of items) {
      const [label, tag] = TYPE[g.type]; const played = [...g.played.entries()].sort((a, b) => b[1].n - a[1].n);
      const top = played[0] ? played[0][0] : '';
      const who = g.type === 'opp' ? 'They played ' : 'You played ';
      box2.append(h('div', { class: 'gapi t-' + g.type },
        h('div', {}, h('div', { class: 'row' }, h('span', { class: 'tag ' + tag }, label), h('span', { class: 'tag dim' }, 'as ' + sideName(sd))), nameTag(g.path),
          h('div', { class: 'after' }, 'After ' + lineText(g.path)),
          h('div', { class: 'played' }, who, h('b', {}, top), g.type === 'dev' ? ['. Your prep says ', h('b', {}, g.expect.join(' or ')), '.'] : '')),
        h('div', { class: 'act' }, h('div', { class: 'num' }, String(g.games.length), h('small', {}, g.games.length === 1 ? 'game' : 'games')),
          h('button', { class: 'btn tiny', onclick: () => goSide(sd, 'build', g.type === 'opp' ? g.path.concat(top) : g.path) }, g.type === 'dev' ? 'Review' : 'Fix it'))));
    }
    if (!items.length) box2.append(h('p', { class: 'empty' }, 'Your recent games stayed in your prep until it ran out. Nice.'));
    sec.append(h('p', { class: 'ask' }, `Checked ${S.games.length} recent games against what you have saved. The ones you meet most come first.`), box2,
      h('div', { class: 'row', style: 'margin-top:12px' }, h('button', { class: 'btn quiet', onclick: () => { S.tab = 'gaps'; render(); } }, 'See every gap')));
  }
  box.append(sec);
}

// ---------- Shell ----------
const TABS = ['home', 'today', 'story', 'build', 'gaps', 'drill', 'games', 'endgames', 'settings'].filter(t => document.getElementById('tab-' + t));
function render() {
  for (const t of TABS) $('#tab-' + t).setAttribute('aria-selected', String(S.tab === t));
  const eg = S.tab === 'endgames';
  $('#rw').hidden = eg; $('#app').hidden = !eg; const flat = S.tab === 'home' || S.tab === 'today' || S.tab === 'story' || S.tab === 'settings';
  const noBoard = S.tab === 'games' && !S.review; $('#rw-grid').classList.toggle('noboard', noBoard);
  $('#sidepick').hidden = eg || flat || noBoard || (S.tab === 'drill' && S.drillMode !== 'lines');
  $('#rw-grid').hidden = flat; $('#rw-home').hidden = S.tab !== 'home'; $('#rw-today').hidden = S.tab !== 'today'; $('#rw-story').hidden = S.tab !== 'story'; $('#rw-settings').hidden = S.tab !== 'settings';
  if (eg) return;
  if (S.tab === 'home') return renderHome();
  if (S.tab === 'today') return renderToday();
  if (S.tab === 'story') return renderStory();
  if (S.tab === 'settings') return renderSettings();
  $('#side-w').setAttribute('aria-pressed', String(S.side === 'w')); $('#side-b').setAttribute('aria-pressed', String(S.side === 'b'));
  const panel = $('#rw-panel'), bar = $('#rw-bar'); panel.replaceChildren(); bar.replaceChildren();
  ({ build: renderBuild, gaps: renderGaps, drill: renderDrill, games: renderGames })[S.tab](panel, bar);
  if ((S.tab === 'build' && !S.analysis) || (S.tab === 'drill' && S.drill && !S.drill.done)) { const ap = S.tab === 'drill' ? S.drill.line.slice(0, S.drill.ply) : S.path;
    bar.append(h('a', { class: 'btn quiet tiny anbtn', href: analyzeHref(ap, S.side), target: '_blank', rel: 'noopener', title: 'Open this position in a new tab with the engine' }, 'Analyze ↗')); }
  if (S.tab === 'build' || S.tab === 'drill') bar.append(h('button', { class: 'btn quiet tiny sndbtn', 'aria-pressed': String(soundOn()), title: 'Move sound on or off', onclick: () => { const v = !soundOn(); LS.set('sound', v); if (v) sfx({ san: 'e4' }); render(); } }, soundOn() ? '🔊 Sound on' : '🔇 Sound off'));
  renderBoard();
  liveEval();
}
// Arrow keys step through the line: Build follows your prep forward, game review steps move by move.
document.addEventListener('keydown', e => {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' || e.altKey || e.ctrlKey || e.metaKey) return;
  if (/^(INPUT|TEXTAREA|SELECT)$/.test((document.activeElement || {}).tagName || '')) return;
  const back = e.key === 'ArrowLeft';
  if (S.tab === 'build') {
    if (back) { if (!S.path.length) return; goTo(S.path.slice(0, -1)); }
    else { const k = posKey(S.game.fen()); const next = (S.rep[S.side].get(k) || [])[0] || (S.draft[S.side].get(k) || [])[0]; if (!next) return; goTo(S.path.concat(next)); sfx({ san: next }); }
  } else if (S.tab === 'games' && S.review) {
    const R = S.review; const i = Math.max(0, Math.min(R.sans.length, R.idx + (back ? -1 : 1))); if (i === R.idx) return; R.idx = i; S.hint = null;
  } else return;
  e.preventDefault(); render();
});
for (const t of TABS) $('#tab-' + t).addEventListener('click', () => { S.fromDrill = null; if (t !== 'games' && S.review && !S.review.running) S.review = null; S.tab = t; S.sel = null; if (t !== 'drill') S.hint = null; render(); });
$('#brand-home').addEventListener('click', e => { e.preventDefault(); $(OPEN ? '#tab-home' : '#tab-today').click(); window.scrollTo(0, 0); });
for (const s of ['w', 'b']) $('#side-' + s).addEventListener('click', () => { if (S.side === s) return; S.side = s; S.drill = null; goTo([]); refresh(); render(); });

// Analysis tab: opened from the Analyze button with ?analyze=<moves>&side=w|b. A free board with the engine; nothing is saved unless you press Save line.
const AQ = new URLSearchParams(location.search);
if (AQ.has('analyze')) { S.analysis = { path: (AQ.get('analyze') || '').split(/\s+/).filter(Boolean) }; S.side = AQ.get('side') === 'b' ? 'b' : 'w'; S.tab = 'build'; document.title = 'Analysis · ChessKeeper'; }
function analyzeHref(path, side) { return location.pathname + '?analyze=' + encodeURIComponent(path.join(' ')) + '&side=' + side; }
// Another tab (like the analysis tab) saved your repertoire or progress: read it here too, so this tab never writes over it.
window.addEventListener('storage', e => {
  if (!e.key || !e.key.startsWith('reps:')) return; const k = e.key.slice(5); let v; try { v = JSON.parse(e.newValue); } catch { return; }
  if (k === 'rep/white' || k === 'rep/black') {
    const sd = k === 'rep/white' ? 'w' : 'b'; const nn = o => { const out = {}; for (const [x, y] of Object.entries(o || {})) out[normKey(x)] = y; return out; };
    S.rep[sd] = repFromEdges(v && v.edges); S.notes[sd] = nn(v && v.notes); S.author[sd] = nn(v && v.author); S.alt[sd] = nn(v && v.alt);
  } else if (k === 'drill/stats') S.cards = v && v.cards ? v.cards : {};
  else return;
  refresh(); if (!S.drill || S.drill.done) render();
});
if (typeof Chess === 'undefined') $('#rw-panel').append(h('p', { class: 'lnote bad' }, 'The move generator did not load. Reload the page to try again.'));
else { render(); load(); }
