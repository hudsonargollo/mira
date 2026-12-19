# MIRA — mapa interactivo de resistencia de malezas

Mapa de resistencia de malezas en los **56 municipios de Santa Cruz, Bolivia**, hecho con
three.js (WebGL, teselas extruidas por estado). Iniciativa **MIRA** promovida por
[MAINTER](https://mainter.com.bo).

**Verlo funcionando → https://mira.clubemkt.digital**

Sin dependencias de APIs de mapas, sin backend y sin claves: son archivos estáticos que
cualquier hosting sirve. Filtros por grupo de maleza, especie y año; ficha por municipio
con especies, herbicidas y reportes; leyenda con conteos; rótulos; exportación PNG; hoja
imprimible con los dos logos; y estado compartible por URL
(`#grupo=gramineas&municipio=SC-010`).

## Correrlo local

```bash
python3 -m http.server 8099 --bind 127.0.0.1
# abrir http://127.0.0.1:8099/   (los datos se leen con fetch: hace falta HTTP)
```

## Estructura

```
index.html              página de ejemplo / modo iframe
src/mira-map.js         motor del mapa (createMiraMap)
src/mira-map.css        hoja de estilo con los tokens de marca
vendor/                 three.js r180 local
data/*.json             geometría de municipios, departamentos y registros
tools/                  generadores del dataset + banco de pruebas headless
deploy/                 vhost de nginx del despliegue de prueba
docs/INTEGRACION.md     contrato de datos, embebido, API y verificación
```

## Los datos

Los **registros son de demostración** y el mapa lo avisa en pantalla hasta recibir la
tabla real de MIRA; el contrato de datos ya está cerrado en la guía de integración.
Los límites vienen de geoBoundaries gbOpen Bolivia (dominio público, derivado de
GeoBolivia) y se regeneran con `tools/build-data.py`.

## Verificación

```bash
node tools/shot.mjs --url "http://127.0.0.1:8099/index.html" --size 390x844 \
     --screencast --out _shots/movil.png --js 'MIRA_MAP.getView().tiles'
```

Levanta Chrome headless con WebGL por software, espera a que el mapa monte, imprime
consola y métricas y guarda la captura. Medido en 1440×900, 1024×768 y 390×844.
