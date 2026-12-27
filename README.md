# Band Song Voting (Schulze Method)

A lightweight, zero-build-tool web app for running ranked-choice band song votes—from a Spotify playlist straight to a shareable Schulze consensus ranking.

- **Live Results Viewer:** https://mckyrosenthal.github.io/band-voting/
- **Create a New Poll:** https://mckyrosenthal.github.io/band-voting/create.html

## How It Works
1. **Paste a public Spotify playlist URL** on `create.html` → tracks (plus Spotify preview IDs) are pulled automatically via a lightweight Google Apps Script backend.
2. **Share the voting link** (`vote.html?api=...&poll=...`) with bandmates. Everyone rates each song on a 5-point emoji scale (`🔥 Must Play`, `🟢 Great`, `🟣 Good`, `🔵 Okay`, `🟡 Meh`, plus optional `⛔ Veto`) with built-in Spotify audio previews.
3. **Share live results** (`index.html?sheet=...`). Rankings update automatically from your Google Sheet using the **Schulze method** (margin-based widest-path Condorcet ranking), which is immune to individual voter grade inflation.

## Features
- **Schulze consensus ranking** with configurable **Veto Rules** (`Strict: 1+ removes`, `Soft: 2+ removes / 1 flags ⚠️`, or `Off`).
- **Stacked vote-distribution bars** with instant hover/tap tooltips showing who gave each rating.
- **Anonymous mode** by default (shows `Voter 1`, `Voter 2`, etc. until you check **Show Voter Names**).
- **Bandmate Fairness Check** showing how many of each voter's personal top-rated picks made the Top N cutoff.
- **Interactive Head-to-Head Matrix** with click-to-inspect vote splits and Schulze beatpaths.
- **Print / Save PDF** layout for clean, shareable snapshots.
- **Vote editing:** Returning to a voting link on the same device reloads your previous picks, and submitting again with the same name automatically replaces your earlier ballot.

## Files
- `index.html`, `app.js` — Shareable Schulze Results viewer (loads any public Google Sheet via `gviz/tq` JSONP).
- `schulze.js` — Pure JavaScript CSV/table parser and Schulze ranking engine.
- `vote.html`, `vote.js` — Mobile-friendly voting ballot with on-demand Spotify preview embeds.
- `create.html`, `create.js` — Poll creator with Spotify playlist auto-pull.
- `apps-script.gs` — Google Apps Script backend deployed once inside your master Google Sheet.
- `style.css` — Dark UI styling + print/PDF stylesheet.

## One-Time Backend Setup (Google Apps Script)
1. Create a Google Sheet (e.g., *Band Song Voting Polls*) and set **Share → Anyone with the link can view**.
2. Open **Extensions → Apps Script**, paste `apps-script.gs`, and click **Save**.
3. Click **Deploy → New deployment → Web app** (*Execute as: Me*, *Who has access: Anyone*) and copy the `/exec` URL.
4. Paste that `/exec` URL once into `create.html` (saved automatically in your browser's `localStorage`).
