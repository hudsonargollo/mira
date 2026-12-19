# -*- coding: utf-8 -*-
"""
MIRA — juego de datos de DEMOSTRACIÓN.

NO son registros de MIRA. Sirven para validar el contrato de datos y la
interfaz hasta que MAINTER entregue la tabla real de estados por municipio.
Queda marcado con "datos_demo": true y el mapa lo muestra en pantalla.

Esquema (replica la lógica del mapa REM de AAPRESID, adaptado a Bolivia):

  estado 0  sin datos        el municipio no tiene registro todavía
  estado 1  no_presente      muestreado, sin la especie
  estado 2  sospecha         falla de control reportada, sin confirmar
  estado 3  resistencia      caso confirmado por la red técnica

    python3 tools/build-demo-data.py
"""
import json
import random
from pathlib import Path

HERE = Path(__file__).resolve().parent
DATA = HERE.parent / "data"
SEED = 20261218

GRUPOS = [
    {"id": "gramineas", "nombre": "Gramíneas"},
    {"id": "hojas-anchas", "nombre": "Hojas anchas"},
    {"id": "ciperaceas", "nombre": "Ciperáceas"},
]

# Especies con casos de resistencia reportados en el cono sur / Santa Cruz.
ESPECIES = [
    ("conyza-bonariensis", "Capín bermejo", "Conyza bonariensis", "hojas-anchas", ["Glifosato", "Paraquat", "2,4-D"]),
    ("conyza-sumo", "Capín blanco", "Conyza sumatrensis", "hojas-anchas", ["Glifosato", "Paraquat"]),
    ("amaranthus-palmeri", "Yuyo colorado", "Amaranthus palmeri", "hojas-anchas", ["Glifosato", "PPO", "Nicosulfurón"]),
    ("amaranthus-hybridus", "Yuyo colorado común", "Amaranthus hybridus", "hojas-anchas", ["PPO", "Glifosato"]),
    ("euphorbia-heterophylla", "Lecherosa", "Euphorbia heterophylla", "hojas-anchas", ["ALS", "Glifosato"]),
    ("digitaria-insularis", "Capín amargoso", "Digitaria insularis", "gramineas", ["Glifosato"]),
    ("eleusine-indica", "Pie de gallina", "Eleusine indica", "gramineas", ["Glifosato"]),
    ("sorghum-halepense", "Sorgo de Alepo", "Sorghum halepense", "gramineas", ["Glifosato"]),
    ("brachiaria-plantaginea", "Pasto picudo", "Urochloa plantaginea", "gramineas", ["Glifosato"]),
    ("cyperus-rotundus", "Cebollín", "Cyperus rotundus", "ciperaceas", ["Glifosato"]),
    ("cyperus-esculentus", "Ajenjo", "Cyperus esculentus", "ciperaceas", ["Glifosato"]),
]

# El cinturón productivo del este: donde la red técnica muestrea más.
EJE_AGRICOLA = [
    "Montero", "Warnes", "Cotoca", "La Guardia", "El Torno", "Porongo", "Santa Cruz de la Sierra",
    "San Julián", "San Pedro", "San Ramón", "Santa Rosa", "Fernández Alonso", "Cuatro Cañadas",
    "Pailón", "Minero", "General Saavedra", "Montero", "Okinawa", "Colpa Bélgica", "Portachuelo",
    "San Carlos", "Buena Vista", "Yapacaní", "San Juan", "Motacú", "Las Cruces", "Cabezas",
    "Concepción", "San Ignacio", "San Rafael", "San Miguel", "San Antonio", "Ascención de Guarayos",
    "El Puente", "San Javier", "Charagua", "Saavedra",
]

ANOS = [2023, 2024, 2025, 2026]


def main():
    with open(DATA / "mira-santa-cruz.json", encoding="utf-8") as f:
        municipios = json.load(f)["features"]

    rng = random.Random(SEED)
    by_name = {m["nombre"]: m for m in municipios}

    especies = []
    for eid, nombre, cientifica, grupo, herbicidas in ESPECIES:
        especies.append({
            "id": eid,
            "nombre": nombre,
            "cientifica": cientifica,
            "grupo": grupo,
            "herbicidas": herbicidas,
        })

    registros = []
    for sp in especies:
        # cada especie ocupa un subconjunto distinto del mapa
        n = rng.randint(9, 22)
        pool = [m for m in municipios if m["nombre"] in EJE_AGRICOLA and m["nombre"] in by_name]
        pool = list({m["nombre"]: m for m in pool}.values())
        if len(pool) < n:
            pool += [m for m in municipios if m not in pool]
        for m in rng.sample(pool, min(n, len(pool))):
            estado = rng.choices([3, 2, 1], weights=[3, 5, 2])[0]
            ano = rng.choice(ANOS[-2:] if estado == 3 else ANOS)
            registros.append({
                "municipio_id": m["id"],
                "municipio": m["nombre"],
                "especie_id": sp["id"],
                "estado": estado,
                "ano": ano,
                "reportes": rng.randint(1, 14) if estado > 1 else 0,
                "herbicidas_afectados": rng.sample(sp["herbicidas"], k=rng.randint(1, len(sp["herbicidas"]))),
                "fuente": rng.choice(["red técnica", "productor", "asesor", "ensayo a campo"]),
            })

    payload = {
        "meta": {
            "datos_demo": True,
            "aviso": "Datos de demostración generados para validar el contrato de datos. "
                     "Reemplazar por la tabla de estados de MIRA.",
            "escala": {
                "0": "sin datos",
                "1": "no_presente",
                "2": "sospecha",
                "3": "resistencia",
            },
            "semilla": SEED,
            "especies": len(especies),
            "registros": len(registros),
        },
        "grupos": GRUPOS,
        "especies": especies,
        "anios": ANOS,
        "registros": registros,
    }

    out = DATA / "mira-datos-demo.json"
    with open(out, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, separators=(",", ":"))

    print("-> %s" % out)
    print("   %d especies, %d registros, %d municipios cubiertos"
          % (len(especies), len(registros), len({r["municipio_id"] for r in registros})))
    dist = {}
    for r in registros:
        dist[r["estado"]] = dist.get(r["estado"], 0) + 1
    print("   distribución por estado:", sorted(dist.items()))


if __name__ == "__main__":
    main()
