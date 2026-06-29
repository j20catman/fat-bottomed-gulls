#!/usr/bin/env python3
"""
Build data/race.json from data/track.gpx for the Fat Bottomed Gulls race dashboard.

Run:  python3 scripts/build_data.py

What it does:
- Parses the Geo Tracker GPX (4227 trackpoints).
- Trims to the RACE ONLY portion (under own power), cutting at the carb-failure
  breakdown. Everything after is the tow home and is discarded.
- Excludes the FIRST-breakdown episode (a ~1h15 stop incl. low-speed drift)
  from moving-time and average-moving-speed, but keeps it in total elapsed time.
- Emits aligned series so the map and the two speed charts can be linked:
  link = [[lat, lon, nm, hours, knots], ...]   (one shared, indexed series)

Speeds are in KNOTS, distances in NAUTICAL MILES.

KEY INDICES (found by inspecting the speed trace; see HANDOFF.md):
  CUT       = 3622   last race point before the boat was under tow
  EP_START  = 3418   first-breakdown speed collapse begins
  EP_END    = 3470   resumed cruising after first breakdown
If you re-cut the data, these are the only magic numbers to revisit.
"""
import xml.etree.ElementTree as ET
from datetime import datetime
import math, json, statistics, os

GNS = '{http://www.topografix.com/GPX/1/1}'

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
GPX  = os.path.join(HERE, 'data', 'track.gpx')
OUT  = os.path.join(HERE, 'data', 'race.json')

KN = 1.94384      # m/s -> knots
NM = 1852.0       # metres per nautical mile
M  = 1609.34      # metres per statute mile
US_GAL = 3.785412 # litres per US gallon (for MPG / nm-per-gallon)

CUT      = 3622
EP_START = 3418
EP_END   = 3470

# --- Fuel (manual measurements; NOT derived from GPS) ---
# 25:1 petrol:oil premix. The burn is matched to the under-own-power distance
# (dist_nm) only -- the engine was dead during the tow, so no fuel after CUT.
FUEL_START_L = 20.95   # litres of premix in the tank at the start
FUEL_LEFT_KG = 7.643   # premix remaining afterward, weighed (tank weight removed)
FUEL_DENS    = 0.745   # kg/L density of 25:1 premix (~0.74 petrol + ~0.88 2-stroke oil)


def haversine(a, b):
    R = 6371000
    la1, lo1, la2, lo2 = map(math.radians, [a[0], a[1], b[0], b[1]])
    dla, dlo = la2 - la1, lo2 - lo1
    h = math.sin(dla / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin(dlo / 2) ** 2
    return 2 * R * math.asin(math.sqrt(h))


def hms(s):
    s = int(s)
    return f"{s // 3600}:{(s % 3600) // 60:02d}:{s % 60:02d}"


def main():
    tree = ET.parse(GPX)
    root = tree.getroot()
    pts = []
    for tp in root.iter(GNS + 'trkpt'):
        lat = float(tp.get('lat')); lon = float(tp.get('lon'))
        t = datetime.strptime(tp.find(GNS + 'time').text, '%Y-%m-%dT%H:%M:%SZ')
        pts.append((lat, lon, t))

    cum = 0.0
    rows = []
    for i, p in enumerate(pts[:CUT + 1]):
        d = haversine(pts[i - 1], p) if i > 0 else 0.0
        cum += d
        dt = (p[2] - pts[i - 1][2]).total_seconds() if i > 0 else 1
        v = (d / dt * KN) if dt > 0 else 0.0
        rows.append({'i': i, 'el': (p[2] - pts[0][2]).total_seconds(),
                     'nm': cum / NM, 'mi': cum / M, 'kn': v,
                     'lat': p[0], 'lon': p[1]})

    # 3-point median smoothing of speed (kills single-point GPS spikes)
    kn = [r['kn'] for r in rows]
    sm = [kn[0]] + [statistics.median(kn[i - 1:i + 2]) for i in range(1, len(kn) - 1)] + [kn[-1]]
    for i, r in enumerate(rows):
        r['ks'] = sm[i]

    dist_nm = rows[-1]['nm']
    dist_mi = rows[-1]['mi']
    total_t = rows[-1]['el']

    in_ep = lambda i: EP_START <= i <= EP_END

    MOVE = 0.36  # m/s (~0.7 kn) threshold for the small stops
    movt = movd = 0.0
    for i in range(1, len(rows)):
        if in_ep(i):
            continue  # first-breakdown episode excluded from moving stats
        dt = rows[i]['el'] - rows[i - 1]['el']
        dd = (rows[i]['mi'] - rows[i - 1]['mi']) * M
        if (dd / dt if dt > 0 else 0) > MOVE:
            movt += dt; movd += dd

    avg_kn = (dist_mi * M / total_t) * KN
    avgmov_kn = (movd / movt) * KN
    max_kn = max(sm)

    # fuel: convert remaining mass -> volume, derive litres burned and nm/litre
    fuel_left_l = FUEL_LEFT_KG / FUEL_DENS
    fuel_used_l = FUEL_START_L - fuel_left_l
    fuel_nm_l   = dist_nm / fuel_used_l
    fuel_gal_us = fuel_used_l / US_GAL          # US gallons burned
    fuel_mpg    = dist_mi / fuel_gal_us         # statute miles per US gallon
    fuel_nm_gal = dist_nm / fuel_gal_us         # nautical miles per US gallon

    # histogram: minutes spent in each 1-knot band (excl. breakdown episode)
    bins = {}
    for i in range(1, len(rows)):
        if in_ep(i):
            continue
        dt = rows[i]['el'] - rows[i - 1]['el']
        v = rows[i]['ks']
        if v > 0.7:
            b = int(v); bins[b] = bins.get(b, 0) + dt
    hist = [[b, round(bins[b] / 60, 1)] for b in sorted(bins)]

    # per-nautical-mile pace (avg moving speed in each nm, excl. episode)
    splits_nm = []
    for nmi in range(0, int(dist_nm) + 1):
        seg = [r for r in rows if nmi <= r['nm'] < nmi + 1]
        if len(seg) < 2:
            continue
        mt = md = 0.0
        for j in range(1, len(seg)):
            if in_ep(seg[j]['i']):
                continue
            dt = seg[j]['el'] - seg[j - 1]['el']
            dd = (seg[j]['nm'] - seg[j - 1]['nm']) * NM
            if seg[j]['ks'] > 0.7:
                mt += dt; md += dd
        if mt > 0:
            splits_nm.append([nmi, round((md / mt) * KN, 2)])

    # ONE shared, decimated, aligned series for linking map <-> charts
    step = max(1, len(rows) // 360)
    link = [[round(r['lat'], 6), round(r['lon'], 6), round(r['nm'], 3),
             round(r['el'] / 3600, 4), round(r['ks'], 2)] for r in rows[::step]]
    last = rows[-1]
    if link[-1][0] != round(last['lat'], 6):
        link.append([round(last['lat'], 6), round(last['lon'], 6),
                     round(last['nm'], 3), round(last['el'] / 3600, 4),
                     round(last['ks'], 2)])

    lats = [r['lat'] for r in rows]
    lons = [r['lon'] for r in rows]

    # first-breakdown marker coord (~mile 25.24 historically; use EP_START point)
    firstbreak = [round(rows[EP_START]['lat'], 6), round(rows[EP_START]['lon'], 6)]

    data = {
        'stats': {
            'dist_nm': round(dist_nm, 2),
            'total': '%d:%02d' % (total_t // 3600, (total_t % 3600) // 60),
            'total_hms': hms(total_t),
            'moving': '%d:%02d' % (movt // 3600, (movt % 3600) // 60),
            'avg': round(avg_kn, 1),
            'avgmov': round(avgmov_kn, 1),
            'max': round(max_kn, 1),
            'fuel_used_l': round(fuel_used_l, 1),
            'fuel_nm_l': round(fuel_nm_l, 1),
            'fuel_mpg': round(fuel_mpg, 1),
            'fuel_nm_gal': round(fuel_nm_gal, 1),
        },
        'avg': round(avg_kn, 2),
        'avgmov': round(avgmov_kn, 2),
        'hist': hist,
        'splits_nm': splits_nm,
        'link': link,                       # [lat, lon, nm, hr, kn]
        'link_max_nm': round(dist_nm, 2),
        'link_max_hr': round(total_t / 3600, 3),
        'start': [round(rows[0]['lat'], 6), round(rows[0]['lon'], 6)],
        'brk':   [round(rows[-1]['lat'], 6), round(rows[-1]['lon'], 6)],
        'firstbreak': firstbreak,
        'bounds': {'minlat': min(lats), 'maxlat': max(lats),
                   'minlon': min(lons), 'maxlon': max(lons)},
        'spdmax': round(max(p[4] for p in link), 2),
        'spdmin': round(min(p[4] for p in link), 2),
        'cut': CUT, 'ep': [EP_START, EP_END],
    }

    with open(OUT, 'w') as f:
        json.dump(data, f, indent=0)

    print(f"Wrote {OUT}")
    print(f"  distance {data['stats']['dist_nm']} nm")
    print(f"  total {data['stats']['total_hms']}  moving {data['stats']['moving']}")
    print(f"  avg {data['avg']} kn  avg-moving {data['avgmov']} kn  max {data['stats']['max']} kn")
    print(f"  fuel {data['stats']['fuel_used_l']} L burned  ->  {data['stats']['fuel_nm_l']} nm/L, "
          f"{data['stats']['fuel_mpg']} mpg(US), {data['stats']['fuel_nm_gal']} nm/US-gal")
    print(f"  link points: {len(link)}")


if __name__ == '__main__':
    main()
