# ChessKeeper

A personal chess training app that runs entirely in the browser.

The main app is openings only:

- **Home**: one card per side with how many moves and lines you have saved, how much of what players at your level play your prep covers (from the lichess explorer), how many lines are due or new, your biggest holes, and where your own games left your prep.
- **Repertoire**: your White and Black repertoire as a move tree, with Stockfish and the lichess opening explorer beside the board. Record as I play, notes on any position, PGN import with side variations, coverage and biggest holes.
- **Practice**: new lines start with a walkthrough (each of your moves is shown and you play it), then you play the line from memory; after that they come back on a spaced-repetition schedule.
- **Gaps**: replies you have not prepared for, from your own games and from what players at your rating play on lichess, plus an engine check of your own moves.

**Classic ChessKeeper** at `classic/` keeps the older full app: the daily plan, your story, game review and the endgame course. Both read the same saved data in the browser.

Your data stays in your browser (use Download a backup on the Games tab). Nothing about you is stored in this repository.

## Layout

- `src/egcourse.js` holds the course content: lessons, diagrams and practice positions.
- `index.html` is the openings app and `classic/index.html` the full app, both built from `src/`: run `python3 src/site.py` to rebuild both.
- `engine/` is [Stockfish.js](https://github.com/nmrugg/stockfish.js) 18 (lite, single-threaded WebAssembly), GPLv3, see `engine/Copying.txt`.
- `src/openings.js` holds opening names from the lichess [chess-openings](https://github.com/lichess-org/chess-openings) dataset (CC0), built by `tools/make-openings.js`.
- `vendor/chess.js` is [chess.js](https://github.com/jhlywa/chess.js) 0.10.3, BSD-2-Clause.

## Piece sets

The board pieces come from [lichess](https://github.com/lichess-org/lila/tree/master/public/piece) and keep their own licenses: **Classic** (cburnett) by Colin M.L. Burnett, GPLv2+; **Merida** by Armando Hernandez Marroquin, GPLv2+; **Chessnut** by Alexis Luengas, Apache 2.0; **Celtic** and **Fantasy** by Maurizio Monge, MIT; **Minimal** (totoy) by Kosal Sen, CC BY 4.0. `tools/make-pieces.py` builds `src/pieces.js` from the SVG files.
