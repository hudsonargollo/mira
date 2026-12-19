# MIRA — Guía de integración del mapa

El mapa es un **módulo autónomo**: una carpeta con HTML, CSS, JavaScript y tres JSON.
No llama a ninguna API de mapas de pago, no necesita clave ni backend, y corre en el
navegador con WebGL. Se puede incrustar de dos formas (iframe o paquete JS) y se
alimenta de archivos JSON estáticos, así que sirve cualquier hosting que entregue
archivos estáticos por HTTP —incluido `mira.mainter.com.bo`—.

> Los datos cargados hoy son **de demostración** (`datos_demo: true`). El mapa lo avisa
> en pantalla con una nota visible. Al reemplazar el JSON por la tabla real de MIRA,
> la nota desaparece sola.

**Dónde está corriendo ahora.** La copia de prueba vive en
`https://mira.clubemkt.digital/` — nginx en el VPS de ClubeMKT sirviendo `/var/www/mira`
como archivo estático, con `server_name` exacto y `X-Robots-Tag: noindex`. La carpeta
publicada es exactamente el contenido de este repo menos `tools/` y `docs/`:
`index.html`, `src/`, `vendor/`, `data/*.json` y `assets/`. El destino final del cliente
sigue siendo `mira.mainter.com.bo`.

---

## 1. Qué contiene la carpeta

```
mira-map/
├── index.html                  página de ejemplo / modo iframe
├── src/
│   ├── mira-map.js             motor del mapa (≈42 KB, sin dependencias externas)
│   └── mira-map.css            hoja de estilo del módulo (≈9 KB)
├── vendor/
│   ├── three.module.min.js     three.js r180 local
│   └── three.core.min.js       parte núcleo de three.js r180
├── data/
│   ├── mira-santa-cruz.json    geometría de los 56 municipios (361 KB)
│   ├── mira-bolivia-deptos.json contexto nacional (52 KB)
│   └── mira-datos-demo.json    registros de demostración (35 KB)
├── assets/
│   ├── mira-logo-dark.png      logo MIRA sobre fondo oscuro
│   ├── mainter-logo.png        logo MAINTER (se invierte a blanco por CSS)
│   └── mira-logo.png           logo MIRA a color
└── tools/
    ├── build-data.py           geoBoundaries → mira-santa-cruz.json
    ├── build-deptos.py         geoBoundaries → mira-bolivia-deptos.json
    ├── build-demo-data.py      generador del dataset de demostración
    └── shot.mjs                banco de pruebas headless (ver §9)
```

Requisitos del contenedor: **el elemento raíz necesita altura propia** (`height: 100%`
con un padre que mida, o una altura fija). Con altura 0 el mapa carga pero no se ve.

---

## 2. Opción A — iframe (la más simple)

Subí la carpeta `mira-map/` completa a una ruta del sitio (por ejemplo
`https://mira.mainter.com.bo/mapa/`) e incrustá:

```html
<iframe src="/mapa/index.html#grupo=gramineas"
        title="Mapa de resistencia de malezas — MIRA"
        width="100%" height="720"
        style="border:0; border-radius:12px"
        allow="fullscreen" loading="lazy"></iframe>
```

Ventajas: cero integración con el bundle del sitio, aislamiento de estilos, actualización
independiente. Limitaciones: la página madre no lee el estado del mapa y el filtro se
transfiere solo por el hash de la URL (§6).

---

## 3. Opción B — paquete JS (integración nativa)

Tres archivos en el `<head>`/`<body>` del sitio:

```html
<link rel="stylesheet" href="/mapa/src/mira-map.css">
<div id="mira" style="height:78vh"></div>

<script type="importmap">
  { "imports": { "three": "/mapa/vendor/three.module.min.js" } }
</script>
<script type="module">
  import { createMiraMap } from '/mapa/src/mira-map.js';

  const map = createMiraMap(document.getElementById('mira'), {
    base: '/mapa/',                    // prefijo de data/ y assets/
    onSelect: (id, feature) => console.log('municipio', id, feature?.nombre),
  });
  window.MIRA_MAP = map;
  map.ready.catch(err => console.error('MIRA:', err));   // promesa resuelta al montar
</script>
```

Si el sitio ya usa three.js, apuntá el import map a **la misma copia** (r180 o
posterior) para no duplicar el runtime. Si el sitio bundlea con Vite/Next/Rollup,
importá `createMiraMap` como módulo normal y dejá `three` como dependencia del bundle.

### Opciones de `createMiraMap(root, options)`

| Opción | Por defecto | Para qué sirve |
|---|---|---|
| `base` | `'.'` | Prefijo para las rutas relativas de datos y logos. |
| `dataUrl` | `'data/mira-santa-cruz.json'` | Geometría de municipios. |
| `deptosUrl` | `'data/mira-bolivia-deptos.json'` | Contexto nacional; `null` lo desactiva. |
| `recordsUrl` | `'data/mira-datos-demo.json'` | Registros de resistencia. |
| `logoMira` / `logoMainter` | `assets/…` | Rutas de los dos logos. |
| `department` | `'Santa Cruz'` | Texto del subtítulo del encabezado. |
| `onSelect` | `null` | Callback `(id, feature)` al seleccionar un municipio. |
| `fetchCache` | `'default'` | Modo de caché de `fetch` para los JSON. |
| `dataVersion` | `''` | Si se define, agrega `?v=<valor>` a los JSON. |

`dataVersion` es la palanca de publicación: con `fetchCache: 'force-cache'` y un
`dataVersion` que cambie con cada dataset (por ejemplo el hash SHA-256 del archivo),
el navegador cachea agresivo y a la vez ve datos nuevos en cuanto se publican.

---

## 4. Contrato de datos

### 4.1 Geometría — `data/mira-santa-cruz.json`

```jsonc
{
  "meta": { "capa": "municipios", "municipios": 56, "sistema": "WGS84 lon/lat", … },
  "provincias": ["Andrés Ibáñez", …],
  "features": [{
    "id": "SC-001",                 // clave estable: la usan los registros y el hash
    "nombre": "Ascención de Guarayos",
    "provincia": "Guarayos",
    "departamento": "Santa Cruz",
    "area_km2": 9093.8,
    "centro": [-63.45239, -15.17462],   // [lon, lat] para el rótulo y el encuadre
    "bbox":  [-63.97847, -16.0, -62.9, -14.5],
    "poligonos": [[[[-63.9, -15.2], … ]]]   // [polígono][anillo][punto][lon,lat]
  }]
}
```

**El anidamiento de `poligonos` es obligatorio en cuatro niveles** (polígono → anillo →
punto → `[lon, lat]`), incluso cuando hay un solo anillo: el primer anillo es el
exterior y los siguientes son agujeros. Un generador que aplana los anillos produce
puntos sueltos y three.js falla; el módulo lo detecta y muestra un mensaje accionable
en consola en lugar de romper. Coordenadas en WGS84 (EPSG:4326), longitud primero.

### 4.2 Registros — `data/mira-datos-demo.json`

```jsonc
{
  "meta": { "datos_demo": true, "escala": {"0":"sin datos","1":"no_presente","2":"sospecha","3":"resistencia"} },
  "grupos":   [{ "id": "gramineas", "nombre": "Gramíneas" }],
  "especies": [{ "id": "conyza-bonariensis", "nombre": "Capín bermejo",
                 "cientifica": "Conyza bonariensis", "grupo": "hojas-anchas",
                 "herbicidas": ["Glifosato", …] }],
  "anios":    [2023, 2024, 2025, 2026],
  "registros": [{
    "municipio_id": "SC-001",       // debe coincidir con features[].id
    "municipio": "Ascención de Guarayos",
    "especie_id": "conyza-bonariensis",
    "estado": 2,                    // 0 sin datos · 1 no presente · 2 sospecha · 3 resistencia
    "ano": 2023,
    "reportes": 3,
    "herbicidas_afectados": ["Paraquat", …],
    "fuente": "asesor"
  }]
}
```

Reglas que conviene respetar al pasar la tabla real:

- Un registro por `(municipio_id, especie_id, ano)`. Si un municipio tiene varios
  estados para la misma especie y año, el mapa toma **el peor** (resistencia > sospecha >
  no presente > sin datos).
- `municipio_id` desconocido se ignora en silencio; `especie_id` desconocido aparece con
  su id como nombre. Publicá siempre la especie en `especies` antes que sus registros.
- `grupo` de la especie es lo que filtra el selector "Grupo de maleza"; si falta, la
  especie no aparece en ningún grupo.
- `meta.datos_demo: true` muestra el aviso amarillo. Con datos reales, quitar la clave.
- `reportes`, `herbicidas_afectados` y `area_km2` alimentan la ficha del municipio;
  pueden venir vacíos sin romper nada.

### 4.3 Contexto — `data/mira-bolivia-deptos.json`

Mismo formato que 4.1 pero con los 9 departamentos (`id`, `nombre`, `centro`,
`poligonos`). Solo dibuja el fondo; es opcional (`deptosUrl: null`).

---

## 5. Comportamiento que hay que conocer

**Sin filtro activo el mapa se pinta neutro** (losa `#2b3b38`, altura uniforme) y la
leyenda muestra `—`. Es intencional, igual que el mapa REM de AAPRESID: el color y la
altura representan el estado **de la especie o grupo elegido**, así que sin selección
no hay nada que comparar. Basta marcar un grupo o una especie para que el mapa se pinte.

Altura de tesela por estado: sin datos 0.55 · no presente 1.35 · sospecha 2.90 ·
resistencia 4.80.

Interfaz: paneles laterales en escritorio, hojas inferiores en pantallas ≤ 860 px
(filtros y ficha nunca se montan: abrir uno cierra el otro), rótulos de municipio
opcionales (`Aa`), PNG, hoja imprimible con los dos logos, y compartir por URL.

---

## 6. Estado compartible por URL

El módulo escribe el estado en el hash con `history.replaceState` y lo lee al arrancar.

| Parámetro | Ejemplo | Efecto |
|---|---|---|
| `especie` | `#especie=conyza-bonariensis,sorghum-halepense` | Especies activas (lista separada por comas). |
| `grupo` | `#grupo=gramineas` | Grupo de maleza activo. |
| `anio` | `#anio=2025` | Año de registro. |
| `municipio` | `#municipio=SC-040` | Abre la ficha y centra la cámara en ese municipio. |

Se pueden combinar: `#especie=sorghum-halepense&municipio=SC-040`. Un enlace con
`municipio` hace que el mapa cargue ya enfocado, útil para reportes y WhatsApp.

---

## 7. API pública (`window.MIRA_MAP` u objeto devuelto)

```js
await map.ready            // promesa: resuelta cuando el mapa está montado
map.getState()             // { grupo, especies[], anio, selected }
map.getView()              // { dist, azim, pitch, target[], tiles, extent, fit, userMoved }
map.select('SC-040')       // selecciona; null limpia la ficha
map.setSpecies(['x','y'])  // fija el filtro de especies
map.setYear(2025)          // fija el filtro de año (null = todos)
map.inspect()              // [{ id, estado, alto, color, objetivo }] — 56 teselas
map.fitView(true)          // reencuadre forzado
map.resetView()            // vista inicial
map.settle()               // salta la animación y deja el estado final
map.exportPNG()            // descarga la imagen del mapa
map.destroy()              // libera WebGL y el DOM
```

`inspect()` es el gancho de verificación: devuelve el color pintado y el objetivo de cada
tesela, así que un test puede afirmar "56 municipios, 16 en resistencia" sin mirar
píxeles. `settle()` existe porque los navegadores congelan `requestAnimationFrame` en
pestañas ocultas; sin él, una captura automatizada tomaría el mapa a media transición.

---

## 8. Marca y personalización

Los colores están en tokens CSS sobre `.mira`, así que se pueden sobreescribir sin tocar
el módulo:

```css
#mira .mira {
  --accent: #3f7ce0;      /* azul interactivo (MAINTER #1e40af aclarado) */
  --resistencia: #c92a24; --sospecha: #efa80f;
  --no-presente: #8fa832; --sin-datos: #33463f;
  --ink: #182424; --text: #eaf2ef; --muted: #9fb3ad;
}
```

Los cuatro colores de estado también viven en `ESTADOS` (línea 17 de `src/mira-map.js`)
porque se usan para pintar los materiales 3D; si se cambia la marca ahí, actualizar el
token CSS correspondiente para que leyenda y teselas coincidan.

El logo de MAINTER se sirve a color y se invierte a blanco con
`.mira-promo-logo { filter: brightness(0) invert(1) }` para el pie oscuro. Sobre fondo
claro, quitar ese filtro.

---

## 9. Verificación antes de publicar

```bash
cd mira-map
python3 -m http.server 8099 --bind 127.0.0.1 &      # los JSON se leen con fetch
node tools/shot.mjs --url "http://127.0.0.1:8099/index.html" \
     --size 1440x900 --wait 5000 --screencast \
     --out _shots/desktop.png \
     --js '(()=>{MIRA_MAP.settle();const c={};for(const t of MIRA_MAP.inspect())c[t.color]=(c[t.color]||0)+1;return JSON.stringify(c)})()'
```

`tools/shot.mjs` levanta Chrome headless con WebGL por software, espera `MIRA_MAP.ready`,
imprime la consola de la página, el resultado de `--js` y guarda la captura. Flags:
`--size WxH`, `--wait ms`, `--dpr n`, `--mobile`, `--screencast` (fuerza frames de
animación), `--port`, `--out`. Medir siempre los tres anchos: `1440x900`, `1024x768`,
`390x844`. En 1440 con `--dpr 2` la captura puede agotarse por software; usar
`--dpr 1`.

Chequeos mínimos: `tiles: 56`; con un grupo activo, que la suma de la leyenda dé 56;
`#2b3b38` en los 56 colores con filtros limpiados; los dos logos con
`complete && naturalWidth > 0`; y que la hoja de filtros y la ficha no se monten en 390 px.

---

## 10. Regenerar los datos

```bash
python3 tools/build-data.py        # BOL-ADM{1,2,3} → data/mira-santa-cruz.json
python3 tools/build-deptos.py      # BOL-ADM1      → data/mira-bolivia-deptos.json
python3 tools/build-demo-data.py   #                → data/mira-datos-demo.json
```

Los `.geojson` de entrada vienen de geoBoundaries (gbOpen Bolivia, dominio público,
derivado de GeoBolivia) y quedan en `data/`. ADM3 no trae el padre de cada municipio:
el script hace la unión espacial municipio → provincia → departamento y recorta a
Santa Cruz. La tolerancia de simplificación es `0.0015` (~165 m), que mantiene las
fronteras legibles y el archivo en 361 KB.

Para otro departamento: cambiar el filtro de `build-data.py` y el prefijo de `id`
(`SC-` → `BH-`, `LP-`, etc.), y publicar el nuevo JSON con `dataUrl`.

---

## 11. Límites y siguientes etapas

- **Datos de demostración.** Falta la tabla real de MIRA (estado por municipio, especie y
  campaña). El contrato de §4.2 ya está cerrado; el reemplazo es un archivo.
- Un solo departamento por instancia. El selector nacional (ver mapa de referencia de
  AAPRESID) requiere publicar la geometría de los nueve departamentos y un `dataUrl`
  por región.
- Los rótulos se auto-excluyen por colisión en pantalla: gana el municipio con peor
  estado y, a igualdad, el de mayor superficie; el seleccionado se muestra siempre. Con
  el mapa muy apretado algunos nombres desaparecen y vuelven al acercar la cámara
  (medido: 26 rótulos → 17 sin solaparse en 1440×900, 15 → 9 en 390×844).
- WebGL por software (máquinas sin GPU, algunas VM) funciona pero baja la tasa de
  cuadros; el render ya es dependiente del tiempo para que las transiciones se vean igual.
- La ficha muestra el peor estado del municipio entre los registros que pasan el filtro;
  si el filtro deja cero registros, la ficha dice "Sin registros para los filtros actuales".
