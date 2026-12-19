# -*- coding: utf-8 -*-
"""
MIRA — Etapa 1 data pipeline.

Reads geoBoundaries (Public Domain, derived from GeoBolivia) ADM1/ADM2/ADM3 for
Bolivia, spatially joins each municipio to its provincia and departamento, keeps
the Santa Cruz department, simplifies the rings for WebGL and writes the JSON the
map consumes.

    python3 tools/build-data.py

Inputs (data/):  BOL-ADM1-simplified.geojson  BOL-ADM2-simplified.geojson
                 BOL-ADM3-full.geojson
Output (data/):  mira-santa-cruz.json
"""
import json
import math
import os
from pathlib import Path

DATA = Path(__file__).resolve().parent.parent / "data"
OUT = DATA / "mira-santa-cruz.json"

TARGET_DEPTO = "Santa Cruz"
TOLERANCE = 0.0015          # ~150 m, Visvalingam-Whyatt style threshold in degrees
MIN_HOLE_AREA = 0.000002    # drop slivers


# ---------------------------------------------------------------- geometry ops
def rings_of(geom):
    """Yield every linear ring as a list of (lon, lat)."""
    if geom is None:
        return
    if geom["type"] == "Polygon":
        for r in geom["coordinates"]:
            yield r
    elif geom["type"] == "MultiPolygon":
        for poly in geom["coordinates"]:
            for r in poly:
                yield r


def polygons_of(geom):
    """Yield polygons as [outer_ring, hole, ...] with each ring a list of (lon, lat)."""
    if geom is None:
        return
    if geom["type"] == "Polygon":
        yield [list(map(tuple, r)) for r in geom["coordinates"]]
    elif geom["type"] == "MultiPolygon":
        for poly in geom["coordinates"]:
            yield [list(map(tuple, r)) for r in poly]


def ring_area(ring):
    """Signed area in deg^2 (shoelace)."""
    a = 0.0
    n = len(ring)
    for i in range(n):
        x1, y1 = ring[i]
        x2, y2 = ring[(i + 1) % n]
        a += x1 * y2 - x2 * y1
    return a / 2.0


def perimeter(ring):
    p = 0.0
    n = len(ring)
    for i in range(n):
        x1, y1 = ring[i]
        x2, y2 = ring[(i + 1) % n]
        p += math.hypot(x2 - x1, y2 - y1)
    return p


def point_in_ring(pt, ring):
    """Ray casting. pt = (lon, lat)."""
    x, y = pt
    inside = False
    n = len(ring)
    j = n - 1
    for i in range(n):
        xi, yi = ring[i]
        xj, yj = ring[j]
        if ((yi > y) != (yj > y)) and (x < (xj - xi) * (y - yi) / (yj - yi + 1e-15) + xi):
            inside = not inside
        j = i
    return inside


def point_in_polygon(pt, poly):
    if not point_in_ring(pt, poly[0]):
        return False
    for hole in poly[1:]:
        if point_in_ring(pt, hole):
            return False
    return True


def poly_centroid(poly):
    """Area-weighted centroid of the outer ring (holes ignored, good enough for lookup)."""
    outer = poly[0]
    cx = cy = a2 = 0.0
    n = len(outer)
    for i in range(n):
        x1, y1 = outer[i]
        x2, y2 = outer[(i + 1) % n]
        cross = x1 * y2 - x2 * y1
        a2 += cross
        cx += (x1 + x2) * cross
        cy += (y1 + y2) * cross
    if abs(a2) < 1e-15:
        xs = [p[0] for p in outer]
        ys = [p[1] for p in outer]
        return sum(xs) / len(xs), sum(ys) / len(ys)
    a2 /= 2.0
    return cx / (6 * a2), cy / (6 * a2)


def bbox(ring):
    xs = [p[0] for p in ring]
    ys = [p[1] for p in ring]
    return min(xs), min(ys), max(xs), max(ys)


def _dp_open(points, eps):
    """Douglas-Peucker over an OPEN polyline. Returns kept points."""
    if len(points) < 3:
        return list(points)
    keep = [False] * len(points)
    keep[0] = keep[-1] = True
    stack = [(0, len(points) - 1)]
    while stack:
        first, last = stack.pop()
        if last <= first + 1:
            continue
        x1, y1 = points[first]
        x2, y2 = points[last]
        dx, dy = x2 - x1, y2 - y1
        norm = math.hypot(dx, dy)
        if norm < 1e-12:
            # degenerate chord: fall back to distance from the anchor point
            worst, idx = -1.0, -1
            for i in range(first + 1, last):
                d = math.hypot(points[i][0] - x1, points[i][1] - y1)
                if d > worst:
                    worst, idx = d, i
        else:
            worst, idx = -1.0, -1
            for i in range(first + 1, last):
                d = abs((points[i][0] - x1) * dy - (points[i][1] - y1) * dx) / norm
                if d > worst:
                    worst, idx = d, i
        if worst > eps:
            keep[idx] = True
            stack.append((first, idx))
            stack.append((idx, last))
    return [p for p, k in zip(points, keep) if k]


def simplify_ring(ring, eps):
    """Douglas-Peucker over a possibly-closed linear ring.

    A closed ring cannot be simplified as a single polyline: its first and last
    point coincide, so the anchor chord has zero length and every vertex measures
    distance 0, collapsing the shape. Split at the vertex farthest from the start
    and simplify the two open chains instead.
    """
    pts = list(ring)
    if len(pts) > 1 and pts[0][0] == pts[-1][0] and pts[0][1] == pts[-1][1]:
        pts = pts[:-1]
    n = len(pts)
    if n < 4:
        return pts
    x0, y0 = pts[0]
    k = max(range(1, n), key=lambda i: (pts[i][0] - x0) ** 2 + (pts[i][1] - y0) ** 2)
    chain_a = _dp_open(pts[:k + 1], eps)
    chain_b = _dp_open(pts[k:] + [pts[0]], eps)
    return chain_a + chain_b[1:-1]


def dedupe(ring):
    out = []
    for p in ring:
        if not out or (abs(p[0] - out[-1][0]) > 1e-12 or abs(p[1] - out[-1][1]) > 1e-12):
            out.append(p)
    if len(out) > 1 and abs(out[0][0] - out[-1][0]) < 1e-12 and abs(out[0][1] - out[-1][1]) < 1e-12:
        out.pop()
    return out


# ---------------------------------------------------------------------- load
def load(name):
    with open(DATA / name, encoding="utf-8") as f:
        return json.load(f)["features"]


def main():
    adm1 = load("BOL-ADM1-simplified.geojson")
    adm2 = load("BOL-ADM2-simplified.geojson")
    adm3 = load("BOL-ADM3-full.geojson")

    def prep(features):
        rows = []
        for f in features:
            polys = list(polygons_of(f["geometry"]))
            if not polys:
                continue
            bxs, bys = [], []
            for poly in polys:
                for r in poly:
                    x0, y0, x1, y1 = bbox(r)
                    bxs += [x0, x1]
                    bys += [y0, y1]
            rows.append({
                "name": f["properties"].get("shapeName") or "",
                "polys": polys,
                "bbox": (min(bxs), min(bys), max(bxs), max(bys)),
            })
        return rows

    print("indexing ADM2 (provincias) and ADM1 (departamentos)...")
    p2 = prep(adm2)
    p1 = prep(adm1)

    def lookup(pt, rows):
        for r in rows:
            bb = r["bbox"]
            if not (bb[0] <= pt[0] <= bb[2] and bb[1] <= pt[1] <= bb[3]):
                continue
            for poly in r["polys"]:
                if point_in_polygon(pt, poly):
                    return r["name"]
        return ""

    print("spatial join on %d municipios..." % len(adm3))
    out_features = []
    joined = 0
    dept_seen = {}
    for f in adm3:
        polys = list(polygons_of(f["geometry"]))
        if not polys:
            continue
        big = max(polys, key=lambda p: abs(ring_area(p[0])))
        c = poly_centroid([big[0]])
        prov = lookup(c, p2)
        dept = lookup(c, p1)
        if not prov:
            # fall back: nearest bbox candidate centroid containment is overkill; keep blank
            prov = ""
        joined += 1
        dept_seen[dept] = dept_seen.get(dept, 0) + 1
        if (dept or "").strip().upper() != TARGET_DEPTO.upper():
            continue

        clean = []
        for poly in polys:
            rings = []
            for r in poly:
                r = dedupe(simplify_ring(r, TOLERANCE))
                if len(r) < 4:
                    continue
                rings.append(r)
            if not rings:
                continue
            # keep the outer ring, drop sliver holes
            rings = [rings[0]] + [h for h in rings[1:] if abs(ring_area(h)) >= MIN_HOLE_AREA]
            clean.append(rings)
        if not clean:
            continue

        name = (f["properties"].get("shapeName") or "").strip()
        allr = [pt for rings in clean for ring in rings for pt in ring]
        xs = [p[0] for p in allr]
        ys = [p[1] for p in allr]
        area_deg = sum(abs(ring_area(poly[0])) - sum(abs(ring_area(h)) for h in poly[1:]) for poly in clean)
        lat0 = sum(ys) / len(ys)
        km2 = area_deg * (111.32 ** 2) * math.cos(math.radians(lat0))

        out_features.append({
            "id": "SC-" + str(len(out_features) + 1).zfill(3),
            "nombre": name,
            "provincia": prov,
            "departamento": dept,
            "area_km2": round(km2, 1),
            "centro": [round(sum(p[0] for p in allr) / len(allr), 5),
                       round(sum(p[1] for p in allr) / len(allr), 5)],
            "bbox": [round(min(xs), 5), round(min(ys), 5), round(max(xs), 5), round(max(ys), 5)],
            "poligonos": [[[[round(v, 5) for v in pt] for pt in ring] for ring in poly] for poly in clean],
        })

    out_features.sort(key=lambda x: x["nombre"].lower())
    for i, feat in enumerate(out_features, 1):
        feat["id"] = "SC-" + str(i).zfill(3)

    payload = {
        "meta": {
            "capa": "municipios",
            "departamento": TARGET_DEPTO,
            "pais": "Bolivia",
            "fuente": "geoBoundaries gbOpen BOL ADM1/ADM2/ADM3 (derivado de GeoBolivia), dominio público",
            "anio_referencia": 2015,
            "sistema": "WGS84 lon/lat",
            "tolerancia_simplificacion": TOLERANCE,
            "municipios": len(out_features),
        },
        "provincias": sorted({f["provincia"] for f in out_features if f["provincia"]}),
        "features": out_features,
    }

    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, separators=(",", ":"))

    verts = sum(len(ring) for feat in out_features for poly in feat["poligonos"] for ring in poly)
    print("join ok: %d/%d municipios georreferenciados" % (joined, len(adm3)))
    print("   departamentos:", sorted(dept_seen.items(), key=lambda kv: -kv[1]))
    print("-> %s" % OUT)
    print("   %d municipios en %s, %d vértices, %.2f MB"
          % (len(out_features), TARGET_DEPTO, verts, os.path.getsize(OUT) / 1e6))
    print("   provincias:", ", ".join(payload["provincias"]))
    missing = [f["nombre"] for f in out_features if not f["provincia"]]
    if missing:
        print("   SIN PROVINCIA:", missing)


if __name__ == "__main__":
    main()
