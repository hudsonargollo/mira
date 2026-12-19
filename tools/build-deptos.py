# -*- coding: utf-8 -*-
"""
MIRA — contexto nacional.

Escribe data/mira-bolivia-deptos.json: los 9 departamentos de Bolivia muy
simplificados, para el fondo del mapa mientras la Etapa 1 carga Santa Cruz.

    python3 tools/build-deptos.py
"""
import json
import os
from pathlib import Path

import importlib.util

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("bd", HERE / "build-data.py")
bd = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bd)

DATA = HERE.parent / "data"
OUT = DATA / "mira-bolivia-deptos.json"
TOL = 0.012  # ~1.2 km, contexto: solo silueta


def main():
    feats = bd.load("BOL-ADM1-simplified.geojson")
    out = []
    for f in feats:
        polys_out = []
        for poly in bd.polygons_of(f["geometry"]):
            rings = []
            for r in poly:
                r = bd.dedupe(bd.simplify_ring(r, TOL))
                if len(r) < 4:
                    continue
                rings.append([[round(v, 4) for v in pt] for pt in r])
            if rings:
                polys_out.append(rings)
        if not polys_out:
            continue
        allpts = [pt for poly in polys_out for ring in poly for pt in ring]
        out.append({
            "id": (f["properties"].get("shapeISO") or f["properties"].get("shapeName", "")).replace("BO-", "BO-"),
            "nombre": f["properties"].get("shapeName", "").strip(),
            "centro": [round(sum(p[0] for p in allpts) / len(allpts), 4),
                       round(sum(p[1] for p in allpts) / len(allpts), 4)],
            "poligonos": polys_out,
        })

    payload = {
        "meta": {
            "capa": "departamentos",
            "pais": "Bolivia",
            "fuente": "geoBoundaries gbOpen BOL ADM1 (derivado de GeoBolivia), dominio público",
            "sistema": "WGS84 lon/lat",
            "departamentos": len(out),
        },
        "features": out,
    }
    with open(OUT, "w", encoding="utf-8") as fh:
        json.dump(payload, fh, ensure_ascii=False, separators=(",", ":"))
    verts = sum(len(ring) for f in out for poly in f["poligonos"] for ring in poly)
    print("-> %s" % OUT)
    print("   %d departamentos, %d vértices, %.0f KB"
          % (len(out), verts, os.path.getsize(OUT) / 1024))
    print("   nombres:", ", ".join(sorted(f["nombre"] for f in out)))


if __name__ == "__main__":
    main()
