# HANDOFF — Fat Bottomed Gulls race dashboard

This is a handoff from a Claude.ai chat session to Claude Code. Read this first,
then `index.html`, `app.js`, `styles.css`, and `scripts/build_data.py`. Everything
below is the current state so you can pick up without re-deriving it.

## What this is

A single-page, no-framework, no-library dashboard summarising boat **#88
_Fat Bottomed Gulls_** (Seagull Kingfisher outboard) in the 2026 Round De Island
Seagull Race, Bermuda. It reads a GPS track and shows: a stat strip, an
interactive satellite map of the course, and four charts. The boat broke down
(carburettor) before finishing and was towed in — result is a DNF.

## How to run

Serve over HTTP (it fetches JSON):
```bash
python3 -m http.server 8000   # then open http://localhost:8000
```

## Data pipeline

- `data/track.gpx` — raw Geo Tracker export, 4227 trackpoints, with timestamps.
- `scripts/build_data.py` — parses the GPX and writes `data/race.json`.
- `app.js` — reads only `data/race.json`.

Regenerate with `python3 scripts/build_data.py`.

### Key analysis decisions (all in build_data.py)

Three index constants define how the raw track is cut. They were found by
inspecting the speed trace; if you re-cut, these are the only magic numbers:

| const      | value | meaning |
|------------|-------|---------|
| `CUT`      | 3622  | last point under own power; everything after is the **tow home** and is discarded |
| `EP_START` | 3418  | first-breakdown speed collapse begins |
| `EP_END`   | 3470  | resumed cruising after the first breakdown |

- **Speeds = knots, distances = nautical miles** throughout.
- Speed is **3-point median smoothed** to kill single-point GPS spikes
  (raw GPS briefly logged ~11 kn; smoothed max is 7.4 kn, which is realistic).
- **Total time** (5:07:50) includes all stops up to the carb failure.
- **Moving time** (3:50) and **avg moving speed** (5.9 kn) EXCLUDE the
  first-breakdown episode [EP_START..EP_END] (~1h15, incl. its low-speed drift)
  AND small stops below ~0.7 kn. This was a specific request: the breakdown
  drift was being wrongly counted as "moving" and dragging the average down.
- **Avg speed** (4.5 kn) is over total elapsed time.

### race.json shape

```jsonc
{
  "stats": { "dist_nm", "total", "total_hms", "moving", "avg", "avgmov", "max",
             "fuel_used_l", "fuel_nm_l", "fuel_mpg", "fuel_nm_gal" },  // fuel: manual measurements; mpg/nm_gal are US gallons; see build_data.py
  "avg": 4.47, "avgmov": 5.94,           // full-precision for chart lines
  "hist": [[knot_band, minutes], ...],    // time at speed
  "splits_nm": [[nm_index, knots], ...],  // per-nautical-mile moving pace
  "link": [[lat, lon, nm, hours, knots], ...],  // SHARED indexed series (364 pts)
  "link_max_nm", "link_max_hr",
  "start": [lat,lon], "brk": [lat,lon], "firstbreak": [lat,lon],
  "bounds": { minlat, maxlat, minlon, maxlon },
  "spdmax", "spdmin", "cut", "ep"
}
```

The **`link` array is the spine of the whole UI**: the map track, the
speed-over-distance chart, and the speed-over-time chart all iterate the same
array, so a single `selIndex` refers to the same moment in all three.

## UI state (app.js)

- `DATA` — the loaded race.json.
- `selIndex` — currently selected point index into `DATA.link` (-1 = none).
- `CHARTS` — registry of `{ redraw() }` per chart id, so selection changes
  can re-render just the speed charts.
- `refreshSelection()` — redraws map + both speed charts after selIndex changes.

### Linked selection (the feature that was being added when we moved here)

- Click the **map track** → `mapClick()` finds nearest `link` point → sets
  `selIndex` → `refreshSelection()`.
- Click either **speed chart** → nearest point by x → same.
- Selected point shows a coral ringed marker on the map (with a kn label) and a
  coral dot + guide line + kn label on both speed charts.
- Map drag-vs-click is disambiguated with `dragMoved` (clicks only fire if the
  pointer moved ≤6px).

This is implemented and **verified working in a headless browser** (no JS
errors; a simulated chart click set selIndex correctly). This is the clean
rewrite of the version that was crashing in the artifact sandbox — the crash
was from stale references and load-order issues when it was one giant inline
file; splitting concerns + loading data via fetch fixed it.

## Map

Hand-rolled slippy map on a `<canvas>` (no Leaflet — the original Leaflet
version failed to load in the sandbox). Web-Mercator tile math, Esri World
Imagery tiles, drag to pan, wheel/buttons to zoom (cursor-anchored), FIT to
reset. Two toggles: Satellite on/off, and Speed (recolours the track by speed
using the boat's own palette).

## OPEN TO-DO (in priority order)

1. ~~**Satellite tiles fail under CORS when served over HTTP.**~~ **RESOLVED /
   not a real bug (verified 2026-06-29).** The original headless test's blank
   tiles were the sandbox blocking outbound network to arcgisonline, not a CORS
   rejection. The live Esri World Imagery server *does* send
   `Access-Control-Allow-Origin: *` on tile GETs, so `crossOrigin='anonymous'`
   loads them fine. Confirmed in a real browser over `python`-style HTTP
   (localhost:8000): tile requests return 200, the satellite layer renders under
   the track, and `map.toDataURL()` succeeds — i.e. the canvas is **NOT tainted**,
   so PNG export (#2) is already unblocked. **Keep `crossOrigin='anonymous'`**
   (app.js ~line 105); do not drop it and do not add a proxy.
2. **Export / share.** A "Save as PNG" button (render the `.card` to an image)
   and/or an Instagram-square (1080×1080) layout variant. The map canvas is
   untainted (see #1), so `toDataURL()` export works — no tile workaround needed.
3. **Reef passages.** Mark the Boiler Reefs / known reef-passage slowdowns as
   labelled points on the map (the speed dips are visible in the trace).
4. **Polish / nice-to-haves:** hover (not just click) to scrub the selection;
   a small "clear selection" affordance; optionally show elapsed time + nm in
   the selection label, not just knots.

## Things NOT to change without asking

- The knots / nautical-mile units, and the moving-vs-total definitions above —
  these were deliberate, iterated decisions.
- The boat-colour palette (navy `#16266B`, sky `#3FA9D4`, teal `#23C4C4`,
  sun `#FFD23F`, coral `#FF6B4A`) — taken from the actual boat.
- Title "Round De Island Seagull Race ’26", boat "Fat Bottomed Gulls",
  number "#88" (shiny silver), "Seagull Kingfisher", DNF stamp.
