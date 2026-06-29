# Fat Bottomed Gulls — Round De Island Seagull Race 2026

An interactive dashboard for boat **#88 _Fat Bottomed Gulls_** (Seagull Kingfisher
outboard) in the 2026 Round De Island Seagull Race, Bermuda. Built from the
Geo Tracker GPX log of the run.

## Run it

It must be served over HTTP (it `fetch`es `data/race.json`, which won't work from
a `file://` path). From this folder:

```bash
python3 -m http.server 8000
```

then open <http://localhost:8000>.

## Layout

```
fat-bottomed-gulls/
├── index.html          # markup: banner, stat chips, map, 4 chart canvases
├── styles.css          # all styling (boat colours, waves, silver #88, charts)
├── app.js              # map + charts + linked selection (no libraries)
├── data/
│   ├── track.gpx       # raw Geo Tracker export (4227 points)
│   └── race.json       # computed series the dashboard reads
└── scripts/
    └── build_data.py   # regenerates data/race.json from track.gpx
```

## Regenerate the data

If you re-cut the race or change the breakdown windows:

```bash
python3 scripts/build_data.py
```

All the analysis logic (trimming the tow, excluding the first-breakdown
episode, knots/nautical-mile conversions, the shared `link` series) lives in
that one script. The dashboard only consumes its JSON output.

## Units & conventions

- Speeds in **knots**, distances in **nautical miles**.
- "Moving" excludes both the first-breakdown episode and small stops; "total"
  includes everything up to the carb failure. The tow home is discarded entirely.

See `HANDOFF.md` for the full state, decisions, and the open to-do list.
