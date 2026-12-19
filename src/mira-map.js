/**
 * MIRA — Mapa Interactivo de Resistencia de Agronómica
 * Motor de mapa en three.js. Módulo autónomo y embebible.
 *
 *   import { createMiraMap } from './mira-map.js'
 *   const map = createMiraMap(document.querySelector('#mira'), { ... })
 *
 * Renderiza WebGL + su propia interfaz (filtros, leyenda, tooltip, ficha)
 * dentro del elemento raíz. No depende de APIs de mapas de pago.
 *
 * Fuente de límites: geoBoundaries / GeoBolivia (dominio público).
 */
import * as THREE from 'three';

/* ───────────────────────── escala de estados ───────────────────────── */

export const ESTADOS = [
  { id: 0, clave: 'sin_datos',   nombre: 'Sin datos',    color: 0x33463f, css: '#33463f', alto: 0.55 },
  { id: 1, clave: 'no_presente', nombre: 'No presente',  color: 0x8fa832, css: '#8fa832', alto: 1.35 },
  { id: 2, clave: 'sospecha',    nombre: 'Sospecha',     color: 0xefa80f, css: '#efa80f', alto: 2.90 },
  { id: 3, clave: 'resistencia', nombre: 'Resistencia',  color: 0xc92a24, css: '#c92a24', alto: 4.80 },
];
const POR_ID = Object.fromEntries(ESTADOS.map(e => [e.id, e]));

const NEUTRO = 0x2b3b38;      // losa sin filtro activo
const ACECENTO = 0x3f7ce0;    // azul MAINTER (#1e40af) aclarado para fondo oscuro
const PRIORIDAD = { 3: 4, 2: 3, 1: 2, 0: 1 };

/* ───────────────────────── proyección ───────────────────────── */

const R_EARTH = 6378137;
function mercator(lon, lat) {
  const x = R_EARTH * (lon * Math.PI / 180);
  const s = Math.sin(Math.max(-85, Math.min(85, lat)) * Math.PI / 180);
  const y = R_EARTH * 0.5 * Math.log((1 + s) / (1 - s));
  return [x, y];
}

/** Ajusta un bbox [w,s,e,n] a un cuadrado de `size` unidades. */
function makeProjection(bbox, size) {
  const a = mercator(bbox[0], bbox[1]);
  const b = mercator(bbox[2], bbox[3]);
  const w = b[0] - a[0], h = b[1] - a[1];
  const scale = size / Math.max(w, h);
  const cx = (a[0] + b[0]) / 2, cy = (a[1] + b[1]) / 2;
  return {
    scale,
    project(lon, lat) {
      const p = mercator(lon, lat);
      return [(p[0] - cx) * scale, (p[1] - cy) * scale];
    },
  };
}

/* ───────────────────────── utilidades ───────────────────────── */

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const fmt = (n) => new Intl.NumberFormat('es-BO').format(n);

async function getJSON(url, { cache = 'default', version = '' } = {}) {
  const final = version ? url + (url.includes('?') ? '&' : '?') + 'v=' + encodeURIComponent(version) : url;
  const r = await fetch(final, { cache });
  if (!r.ok) throw new Error(`${final} → HTTP ${r.status}`);
  return r.json();
}

/* ───────────────────────── plantilla de interfaz ───────────────────────── */

const TEMPLATE = `
<div class="mira" data-vista="departamento">
  <div class="mira-stage">
    <canvas class="mira-canvas"></canvas>
    <div class="mira-vignette"></div>

    <header class="mira-head">
      <div class="mira-brand">
        <img class="mira-logo" alt="MIRA — Manejo Integrado de Resistencia Agronómica">
        <div>
          <h2 class="mira-title">Mapa de resistencia de malezas</h2>
          <p class="mira-sub">Santa Cruz, Bolivia · <span data-role="count">—</span> municipios</p>
        </div>
      </div>
      <div class="mira-head-tools">
        <button class="mira-btn" data-act="toggle-panel" title="Mostrar u ocultar filtros">Filtros</button>
        <button class="mira-btn" data-act="labels" title="Etiquetas de municipios">Aa</button>
        <button class="mira-btn" data-act="reset" title="Vista inicial">⟲</button>
        <button class="mira-btn" data-act="png" title="Descargar imagen">⤓ PNG</button>
        <button class="mira-btn" data-act="print" title="Hoja imprimible">⎙</button>
      </div>
    </header>

    <aside class="mira-panel" data-panel="filtros">
      <div class="mira-panel-head">
        <span>Filtros</span>
        <button class="mira-x" data-act="close-panel" aria-label="Cerrar">×</button>
      </div>

      <label class="mira-field">
        <span>Grupo de maleza</span>
        <select data-role="grupo">
          <option value="">Todos los grupos</option>
        </select>
      </label>

      <div class="mira-field">
        <span>Especie <em data-role="especie-hint"></em></span>
        <div class="mira-search"><input type="search" data-role="buscar" placeholder="Buscar especie…" aria-label="Buscar especie"></div>
        <div class="mira-list" data-role="lista-especies"></div>
      </div>

      <label class="mira-field">
        <span>Año de registro</span>
        <select data-role="anio"></select>
      </label>

      <div class="mira-actions">
        <button class="mira-btn wide" data-act="clear">Limpiar filtros</button>
      </div>

      <div class="mira-legend" data-role="leyenda"></div>

      <div class="mira-demo" data-role="demo-aviso" hidden>
        <b>Datos de demostración.</b> Esta carga no proviene del registro de MIRA.
      </div>
    </aside>

    <aside class="mira-detail" data-panel="detalle" hidden>
      <div class="mira-panel-head">
        <span data-role="detalle-titulo">Municipio</span>
        <button class="mira-x" data-act="close-detalle" aria-label="Cerrar">×</button>
      </div>
      <div class="mira-detail-body" data-role="detalle-cuerpo"></div>
    </aside>

    <div class="mira-tip" data-role="tip" hidden></div>
    <div class="mira-labels" data-role="labels"></div>

    <div class="mira-tilt">
      <input type="range" min="20" max="88" value="55" data-role="tilt" aria-label="Inclinación de la cámara">
    </div>

    <footer class="mira-foot">
      <span class="mira-foot-note">Unidad territorial: municipio · Fuente de límites: GeoBolivia / geoBoundaries</span>
      <span class="mira-promo">Una iniciativa promovida por <img class="mira-promo-logo" alt="MAINTER"></span>
    </footer>
  </div>
</div>
`;

/* ───────────────────────── construcción de geometría ───────────────────────── */

// El dataset debe venir anidado: poligonos = [polígono][anillo][punto][lon,lat].
// Un generador que aplana los anillos produce puntos sueltos y THREE falla con un
// TypeError críptico, así que se valida una vez y el mensaje dice qué corregir.
function assertGeometryShape(geo, label) {
  const feat = ((geo && geo.features) || [])[0];
  const poly = feat && feat.poligonos && feat.poligonos[0];
  const ring = poly && poly[0];
  const pt = ring && ring[0];
  const ok = Array.isArray(poly) && Array.isArray(ring) && Array.isArray(pt)
    && pt.length === 2 && typeof pt[0] === 'number' && typeof pt[1] === 'number';
  if (!ok) {
    throw new Error(`${label}: "poligonos" debe ser [polígono][anillo][punto][lon,lat]. `
      + 'Recibí una lista plana de coordenadas: regenerar el dataset sin aplanar los anillos.');
  }
}

function buildTileGeometry(feature, proj) {
  const [cx, cy] = proj.project(feature.centro[0], feature.centro[1]);
  const shapes = [];
  for (const rings of feature.poligonos) {
    const outer = rings[0].map(([lon, lat]) => {
      const [x, y] = proj.project(lon, lat);
      return new THREE.Vector2(x - cx, y - cy);
    });
    if (outer.length < 3) continue;
    const shape = new THREE.Shape(outer);
    for (const hole of rings.slice(1)) {
      const pts = hole.map(([lon, lat]) => {
        const [x, y] = proj.project(lon, lat);
        return new THREE.Vector2(x - cx, y - cy);
      });
      if (pts.length >= 3) shape.holes.push(new THREE.Path(pts));
    }
    shapes.push(shape);
  }
  if (!shapes.length) return null;
  // profundidad 1: la altura se controla con scale.y para poder animarla
  const geo = new THREE.ExtrudeGeometry(shapes, { depth: 1, bevelEnabled: false, curveSegments: 2 });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, 0, 0);
  geo.computeVertexNormals();
  return { geo, cx, cy };
}

/* ───────────────────────── API principal ───────────────────────── */

export function createMiraMap(root, options = {}) {
  const opts = Object.assign({
    base: '.',
    dataUrl: 'data/mira-santa-cruz.json',
    deptosUrl: 'data/mira-bolivia-deptos.json',
    recordsUrl: 'data/mira-datos-demo.json',
    logoMira: 'assets/mira-logo-dark.png',
    logoMainter: 'assets/mainter-logo.png',
    department: 'Santa Cruz',
    onSelect: null,
    // los datos se revalidan con el servidor en cada carga; dataVersion permite
    // cachear agresivamente en producción publicando ?v=<hash del dataset>
    fetchCache: 'default',
    dataVersion: '',
  }, options);

  root.innerHTML = TEMPLATE;
  const el = (r) => root.querySelector(`[data-role="${r}"]`);
  const stage = $('.mira-stage', root);
  const canvas = $('.mira-canvas', root);
  const tip = el('tip');
  const labelsHost = el('labels');

  $('.mira-logo', root).src = opts.logoMira;
  $('.mira-promo-logo', root).src = opts.logoMainter;

  /* ── escena ── */
  const renderer = new THREE.WebGLRenderer({
    canvas, antialias: true, alpha: true, preserveDrawingBuffer: true, powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0x101a19, 420, 1100);

  const camera = new THREE.PerspectiveCamera(38, 1, 0.5, 3000);
  const view = { target: new THREE.Vector3(0, 0, 0), dist: 210, azim: 0, pitch: THREE.MathUtils.degToRad(55) };

  scene.add(new THREE.AmbientLight(0xbcd0cc, 0.85));
  const key = new THREE.DirectionalLight(0xffffff, 1.35);
  key.position.set(-90, 160, 120);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0x7fb2c9, 0.5);
  rim.position.set(120, 70, -140);
  scene.add(rim);

  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(1400, 1400),
    new THREE.MeshStandardMaterial({ color: 0x121c1b, roughness: 1, metalness: 0, transparent: true, opacity: 0.92 })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.35;
  scene.add(ground);

  const grid = new THREE.GridHelper(1400, 70, 0x1f2f2c, 0x1a2725);
  grid.position.y = -0.3;
  grid.material.transparent = true;
  grid.material.opacity = 0.5;
  scene.add(grid);

  const groupContext = new THREE.Group();
  const groupTiles = new THREE.Group();
  scene.add(groupContext, groupTiles);

  /* ── estado de datos ── */
  let geo = null;          // municipios
  let catalog = null;      // grupos / especies / registros
  let proj = null;
  const tiles = new Map(); // id -> { mesh, edge, feature, estado, targetAlto, targetColor }
  const state = {
    grupo: '',
    especies: new Set(),
    anio: null,
    hovered: null,
    selected: null,
    labels: false,
  };

  /* ── conteos para la leyenda ── */
  // especie → grupo, para que el filtro por grupo afecte al mapa y no sólo a la lista
  const grupoDe = Object.create(null);
  function indexGrupos() {
    if (!catalog) return;
    for (const sp of catalog.especies || []) grupoDe[sp.id] = sp.grupo || '';
  }
  function pasaFiltro(r) {
    return (!state.anio || r.ano === state.anio) &&
      (!state.grupo || grupoDe[r.especie_id] === state.grupo) &&
      (!state.especies.size || state.especies.has(r.especie_id));
  }
  function estadoDe(id) {
    if (!catalog) return { estado: 0, registros: [] };
    const regs = catalog.registros.filter(r => r.municipio_id === id && pasaFiltro(r));
    if (!state.especies.size && !state.grupo) return { estado: regs.length ? best(regs) : 0, registros: regs, filtrado: false };
    return { estado: regs.length ? best(regs) : 0, registros: regs, filtrado: true };
  }
  function best(regs) {
    let b = 0;
    for (const r of regs) if (PRIORIDAD[r.estado] > PRIORIDAD[b]) b = r.estado;
    return b;
  }

  /* ── construir teselas ── */
  function buildTiles() {
    const b = geo.bbox_union || computeBBox();
    proj = makeProjection(b, 150);

    const edgeMat = new THREE.LineBasicMaterial({ color: 0x0d1615, transparent: true, opacity: 0.85 });

    for (const feature of geo.features) {
      const built = buildTileGeometry(feature, proj);
      if (!built) continue;
      const mat = new THREE.MeshStandardMaterial({
        color: NEUTRO, roughness: 0.62, metalness: 0.04,
        transparent: true, opacity: 0.95, flatShading: false,
      });
      const mesh = new THREE.Mesh(built.geo, mat);
      mesh.position.set(built.cx, 0, -built.cy);
      mesh.userData.id = feature.id;

      const edge = new THREE.LineSegments(new THREE.EdgesGeometry(built.geo, 45), edgeMat);
      edge.userData.baseMat = edgeMat;
      mesh.add(edge);

      groupTiles.add(mesh);
      tiles.set(feature.id, {
        mesh, edge, feature,
        estado: 0, alto: 0.55,
        targetAlto: 0.55,
        targetColor: new THREE.Color(NEUTRO),
      });
    }
  }

  function computeBBox() {
    let w = 1e9, s = 1e9, e = -1e9, n = -1e9;
    for (const f of geo.features) {
      const bb = f.bbox;
      w = Math.min(w, bb[0]); s = Math.min(s, bb[1]);
      e = Math.max(e, bb[2]); n = Math.max(n, bb[3]);
    }
    return [w, s, e, n];
  }

  function buildContext() {
    if (!catalog?.context) return;
    const mat = new THREE.MeshStandardMaterial({ color: 0x1b2726, roughness: 0.95, metalness: 0, transparent: true, opacity: 0.85 });
    for (const dep of catalog.context.features) {
      if (dep.nombre === opts.department) continue;
      const g = buildTileGeometry(dep, proj);
      if (!g) continue;
      const m = new THREE.Mesh(g.geo, mat.clone());
      m.position.set(g.cx, -0.2, -g.cy);
      m.scale.y = 0.35;
      m.userData.context = true;
      groupContext.add(m);
    }
  }

  /* ── pintar estados ── */
  function paint({ animate = true } = {}) {
    const counts = [0, 0, 0, 0];
    const sinFiltro = !state.especies.size && !state.grupo;
    // en una pestaña oculta no hay requestAnimationFrame: fijar directo evita dejar el
    // mapa con los colores del filtro anterior cuando se vuelve a mostrar
    const snap = !animate || document.hidden;

    for (const t of tiles.values()) {
      const { estado } = estadoDe(t.feature.id);
      t.estado = estado;
      if (!sinFiltro) counts[estado]++;
      const e = POR_ID[estado] || POR_ID[0];
      t.targetAlto = sinFiltro ? 0.75 : e.alto;
      t.targetColor.set(sinFiltro ? NEUTRO : e.color);
      if (snap) {
        t.mesh.scale.y = t.alto = t.targetAlto;
        t.mesh.material.color.copy(t.targetColor);
      }
    }
    renderLegend(counts, sinFiltro);
    renderTitle();
    renderLabels();
  }

  /* ── interfaz: leyenda, título ── */
  function renderLegend(counts, sinFiltro) {
    const host = el('leyenda');
    host.innerHTML = ESTADOS.map(e => `
      <div class="mira-leg ${sinFiltro ? 'off' : ''}">
        <i style="background:${e.css}"></i>
        <span>${e.nombre}</span>
        <b>${sinFiltro ? '—' : fmt(counts[e.id])}</b>
      </div>`).join('');
  }

  function renderTitle() {
    const sel = [...state.especies];
    const titulo = $('.mira-title', root);
    if (!sel.length) {
      titulo.textContent = state.grupo
        ? `Resistencia por grupo — ${groupName(state.grupo)}`
        : 'Mapa de resistencia de malezas';
    } else if (sel.length === 1) {
      const sp = catalog.especies.find(s => s.id === sel[0]);
      titulo.innerHTML = `Resistencia de <i>${esc(sp.cientifica)}</i> — ${esc(sp.nombre)}`;
    } else {
      titulo.textContent = `Resistencia de ${sel.length} especies`;
    }
    el('count').textContent = fmt(tiles.size);
  }

  const groupName = (id) => (catalog?.grupos.find(g => g.id === id) || {}).nombre || id;

  /* ── interfaz: panel de filtros ── */
  function buildFilters() {
    const g = el('grupo');
    g.innerHTML = '<option value="">Todos los grupos</option>' +
      catalog.grupos.map(x => `<option value="${x.id}">${esc(x.nombre)}</option>`).join('');
    g.onchange = () => { state.grupo = g.value; refreshSpeciesList(); sync(); writeHash(); };

    const a = el('anio');
    const anos = [...new Set(catalog.registros.map(r => r.ano))].sort((x, y) => y - x);
    a.innerHTML = '<option value="">Todos los años</option>' +
      anos.map(y => `<option value="${y}">${y}</option>`).join('');
    a.onchange = () => { state.anio = a.value ? +a.value : null; sync(); writeHash(); };

    el('buscar').oninput = refreshSpeciesList;
    refreshSpeciesList();
  }

  function visibleSpecies() {
    const q = (el('buscar').value || '').trim().toLowerCase();
    return catalog.especies.filter(sp => {
      if (state.grupo && sp.grupo !== state.grupo) return false;
      if (!q) return true;
      return (sp.nombre + ' ' + sp.cientifica).toLowerCase().includes(q);
    });
  }

  function refreshSpeciesList() {
    const host = el('lista-especies');
    const list = visibleSpecies();
    host.innerHTML = list.map(sp => `
      <label class="mira-item ${state.especies.has(sp.id) ? 'on' : ''}" data-id="${sp.id}">
        <input type="checkbox" ${state.especies.has(sp.id) ? 'checked' : ''}>
        <span class="mira-item-n">${esc(sp.nombre)}</span>
        <span class="mira-item-s">${esc(sp.cientifica)}</span>
      </label>`).join('') || '<p class="mira-empty">Sin especies para ese grupo o búsqueda.</p>';

    host.querySelectorAll('.mira-item').forEach(node => {
      node.onclick = (ev) => {
        ev.preventDefault();
        const id = node.dataset.id;
        state.especies.has(id) ? state.especies.delete(id) : state.especies.add(id);
        refreshSpeciesList();
        sync();
        writeHash();
      };
    });
    el('especie-hint').textContent = state.especies.size ? `(${state.especies.size} seleccionadas)` : `(${list.length} disponibles)`;
  }

  function sync() {
    paint();
    if (state.selected) renderDetail(state.selected);
  }

  /* ── ficha de detalle ── */
  function renderDetail(id) {
    const t = tiles.get(id);
    if (!t) return;
    const host = el('detalle-cuerpo');
    // la ficha lista sólo lo que el filtro deja ver en el mapa: si se ve "Ciperáceas",
    // una fila de una asterácea en la misma ficha se leería como un error de datos
    const regs = catalog ? catalog.registros.filter(r => r.municipio_id === id && pasaFiltro(r)) : [];

    const e = POR_ID[t.estado];
    const agrup = {};
    for (const r of regs) (agrup[r.especie_id] = agrup[r.especie_id] || []).push(r);

    host.innerHTML = `
      <div class="mira-d-hero">
        <b>${esc(t.feature.nombre)}</b>
        <span>${esc(t.feature.provincia || '')}${t.feature.provincia ? ' · ' : ''}${esc(t.feature.departamento || '')}</span>
        <em class="mira-chip" style="background:${e.css}">${e.nombre}</em>
      </div>
      <dl class="mira-d-meta">
        <div><dt>Superficie</dt><dd>${fmt(t.feature.area_km2 || 0)} km²</dd></div>
        <div><dt>Reportes</dt><dd>${fmt(regs.reduce((s, r) => s + (r.reportes || 0), 0))}</dd></div>
        <div><dt>Especies</dt><dd>${fmt(Object.keys(agrup).length)}</dd></div>
      </dl>
      ${Object.keys(agrup).length ? Object.entries(agrup).map(([eid, rs]) => {
        const sp = catalog.especies.find(s => s.id === eid) || { nombre: eid, cientifica: '', herbicidas: [] };
        const worst = best(rs);
        return `<div class="mira-d-row">
          <i style="background:${POR_ID[worst].css}"></i>
          <div>
            <b>${esc(sp.nombre)}</b> <em>${esc(sp.cientifica)}</em>
            <p>${esc(POR_ID[worst].nombre)} · ${rs.map(r => r.ano).sort().join(', ')} · ${esc((rs[0].herbicidas_afectados || []).join(', '))}</p>
          </div>
          <span>${fmt(rs.reduce((s, r) => s + (r.reportes || 0), 0))}</span>
        </div>`;
      }).join('') : '<p class="mira-empty">Sin registros para los filtros actuales.</p>'}
      <button class="mira-btn wide" data-act="focus">Centrar en el mapa</button>
    `;
    $('[data-act="focus"]', host).onclick = () => focusTile(t);
    el('detalle-titulo').textContent = t.feature.nombre;
    $('[data-panel="detalle"]', root).hidden = false;
  }

  // En pantallas angostas filtros y ficha son hojas inferiores que ocupan el mismo
  // sitio (bottom: 58px): si quedan abiertas a la vez se montan una sobre otra.
  const esAngosto = () => stage.getBoundingClientRect().width <= 860;
  function soloHoja(abierta) {
    if (!esAngosto()) return;
    if (abierta === 'filtros') { if (!$('[data-panel="detalle"]', root).hidden) select(null); }
    else $('.mira-panel', root).classList.add('closed');
  }

  function select(id) {
    state.selected = id;
    for (const t of tiles.values()) {
      t.edge.material = t.feature.id === id
        ? (t.edge.userData.selMat || (t.edge.userData.selMat = new THREE.LineBasicMaterial({ color: ACECENTO, linewidth: 2 })))
        : t.edge.userData.baseMat;
    }
    if (id) { soloHoja('detalle'); renderDetail(id); }
    else $('[data-panel="detalle"]', root).hidden = true;
    opts.onSelect && opts.onSelect(id, id ? tiles.get(id).feature : null);
    writeHash();
  }

  /* ── tooltip ── */
  function showTip(t, x, y) {
    const e = POR_ID[t.estado];
    const regs = catalog.registros.filter(r => r.municipio_id === t.feature.id &&
      (!state.anio || r.ano === state.anio) && (!state.especies.size || state.especies.has(r.especie_id)));
    const top = regs.slice(0, 4).map(r => {
      const sp = catalog.especies.find(s => s.id === r.especie_id) || { nombre: r.especie_id };
      return `<li><i style="background:${POR_ID[r.estado].css}"></i>${esc(sp.nombre)}</li>`;
    }).join('');
    tip.innerHTML = `<b>${esc(t.feature.nombre)}</b>
      <span class="mira-tip-estado" style="color:${e.css}">${e.nombre}</span>
      ${top ? `<ul>${top}</ul>` : ''}
      ${regs.length > 4 ? `<em>+${regs.length - 4} más</em>` : ''}
      <em class="mira-tip-hint">clic para la ficha</em>`;
    tip.hidden = false;
    const r = stage.getBoundingClientRect();
    const w = tip.offsetWidth, h = tip.offsetHeight;
    tip.style.left = clamp(x - r.left + 16, 8, r.width - w - 8) + 'px';
    tip.style.top = clamp(y - r.top + 16, 8, r.height - h - 8) + 'px';
  }
  const hideTip = () => { tip.hidden = true; };

  /* ── etiquetas HTML sobre el lienzo ── */
  let labelNodes = [];
  function renderLabels() {
    labelsHost.innerHTML = '';
    labelNodes = [];
    if (!state.labels) return;
    for (const t of tiles.values()) {
      if (t.estado === 0) continue;
      const d = document.createElement('div');
      d.className = 'mira-label';
      d.textContent = t.feature.nombre;
      labelsHost.appendChild(d);
      const [lon, lat] = t.feature.centro;
      const [x, z] = proj.project(lon, lat);
      d.userData = new THREE.Vector3(x, t.alto + 0.6, -z);
      // tamaño y peso del rótulo se miden una sola vez: leerlos en cada cuadro obligaría
      // un reflow por municipio
      d._id = t.feature.id;
      d._pri = PRIORIDAD[t.estado];
      d._area = t.feature.area_km2 || 0;
      d._w = d.offsetWidth + 4;
      d._h = d.offsetHeight + 3;
      labelNodes.push(d);
    }
    // se acomodan ya: si la pestaña está oculta el bucle de render no corre y, sin esta
    // pasada, los rótulos nuevos quedarían amontonados en el borde del lienzo
    positionLabels();
  }
  const v3 = new THREE.Vector3();
  // Los rótulos se excluyen entre sí: con el mapa apretado gana el municipio con peor
  // estado (y, a igualdad, el más grande); los que chocan quedan ocultos hasta que el
  // operador se aleje o gire. El seleccionado manda siempre: es el que se está mirando.
  function positionLabels() {
    if (!state.labels || !labelNodes.length) return;
    const r = stage.getBoundingClientRect();
    const cand = [];
    for (const d of labelNodes) {
      v3.copy(d.userData).project(camera);
      if (!(v3.z < 1 && Math.abs(v3.x) < 1.1 && Math.abs(v3.y) < 1.1)) { d.style.opacity = '0'; continue; }
      cand.push({ d, x: (v3.x * 0.5 + 0.5) * r.width, y: (-v3.y * 0.5 + 0.5) * r.height });
    }
    cand.sort((a, b) =>
      ((b.d._id === state.selected) - (a.d._id === state.selected)) ||
      (b.d._pri - a.d._pri) || (b.d._area - a.d._area));
    const ocupado = [];
    for (const c of cand) {
      const box = { x0: c.x - c.d._w / 2, x1: c.x + c.d._w / 2, y0: c.y - c.d._h / 2, y1: c.y + c.d._h / 2 };
      if (ocupado.some(p => box.x0 < p.x1 && p.x0 < box.x1 && box.y0 < p.y1 && p.y0 < box.y1)) {
        c.d.style.opacity = '0';
        continue;
      }
      ocupado.push(box);
      c.d.style.opacity = '1';
      c.d.style.transform = `translate(-50%,-50%) translate(${c.x}px,${c.y}px)`;
    }
  }

  /* ── controles de cámara ── */
  let drag = null;
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();

  function updateCamera() {
    const p = view.pitch;
    camera.position.set(
      view.target.x + view.dist * Math.sin(view.azim) * Math.cos(p),
      view.target.y + view.dist * Math.sin(p),
      view.target.z + view.dist * Math.cos(view.azim) * Math.cos(p)
    );
    camera.lookAt(view.target);
  }

  function screenToWorld(clientX, clientY) {
    const r = renderer.domElement.getBoundingClientRect();
    ndc.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const hit = new THREE.Vector3();
    return ray.ray.intersectPlane(plane, hit) ? hit : null;
  }

  function pick(clientX, clientY) {
    const r = renderer.domElement.getBoundingClientRect();
    ndc.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    const hits = ray.intersectObjects([...tiles.values()].map(t => t.mesh), false);
    return hits.length ? tiles.get(hits[0].object.userData.id) : null;
  }

  function focusTile(t) {
    const [lon, lat] = t.feature.centro;
    const [x, z] = proj.project(lon, lat);
    userMoved = true;
    animateView(new THREE.Vector3(x, 1, -z), 95);
  }

  let viewAnim = null;
  function animateView(target, dist) {
    viewAnim = { from: view.target.clone(), to: target, dFrom: view.dist, dTo: dist, t: 0 };
  }

  /* ── encuadre: el departamento entra entero, salvo el área que tapa el panel ── */
  let userMoved = false;
  let lastFit = null;

  function worldExtent() {
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (const t of tiles.values()) {
      const bb = t.feature.bbox;
      const a = proj.project(bb[0], bb[1]);   // esquina suroeste
      const b = proj.project(bb[2], bb[3]);   // esquina noreste
      x0 = Math.min(x0, a[0]); x1 = Math.max(x1, b[0]);
      // el eje z del mundo está invertido (z = -y): el norte es el z mínimo
      z0 = Math.min(z0, -b[1]); z1 = Math.max(z1, -a[1]);
    }
    if (x0 > x1) return { x0: -75, x1: 75, z0: -75, z1: 75, w: 150, d: 150 };
    return { x0, x1, z0, z1, w: x1 - x0, d: z1 - z0 };
  }

  // Encuadre. La primera pasada usa la fórmula de una cámara ortográfica; la perspectiva
  // a 55° no reparte el encuadre en partes iguales (el borde cercano ocupa más píxeles
  // que el lejano), así que después se refina proyectando las esquinas reales del territorio
  // hasta que entren en el área libre —la ventana menos el panel y la cabecera—.
  function fitView(animate = true) {
    const r = stage.getBoundingClientRect();
    const W = Math.max(320, r.width), H = Math.max(260, r.height);
    const ext = worldExtent();
    const panelBox = $('.mira-panel', root);
    const detailBox = $('[data-panel="detalle"]', root);
    const chrome = { top: 84, bottom: 58 };        // cabecera y pie traslúcidos
    // área libre = lienzo menos lo que ocupan los paneles flotantes. Se mide, no se supone:
    // en escritorio el panel va a un costado y en móvil cae abajo como hoja.
    const free = { x0: 14, x1: W - 14, y0: chrome.top, y1: H - chrome.bottom };
    const band = (box) => {
      if (!box || box.hidden || box.classList.contains('closed')) return null;
      const b = box.getBoundingClientRect();
      if (b.width < 40 || b.height < 40) return null;
      return { x0: b.left - r.left, x1: b.right - r.left, y0: b.top - r.top, y1: b.bottom - r.top };
    };
    for (const box of [panelBox, detailBox]) {
      const b = band(box);
      if (!b) continue;
      const bw = b.x1 - b.x0, bh = b.y1 - b.y0;
      // hoja inferior: ancha y apoyada bajo la mitad del lienzo (móvil)
      if (bw > W * 0.6 && b.y0 > H * 0.28 && b.y1 > H * 0.6) {
        free.y1 = Math.min(free.y1, b.y0 - 12);
      } else if (bh > H * 0.45 && bw < W * 0.5) {          // columna lateral (escritorio)
        if (b.x0 <= W * 0.5) free.x0 = Math.max(free.x0, b.x1 + 18);
        else free.x1 = Math.min(free.x1, b.x0 - 18);
      }
    }
    free.x1 = Math.max(free.x0 + 160, free.x1);
    free.y1 = Math.max(free.y0 + 160, free.y1);
    const overlap = free.x0 - 14;
    const half = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const sinp = Math.max(0.42, Math.sin(view.pitch));
    const aspect = W / H;

    const needD = (ext.d * sinp) / (2 * half) * (H / Math.max(120, free.y1 - free.y0));
    const needW = (ext.w * sinp) / (2 * half * aspect) * (W / Math.max(160, free.x1 - free.x0));
    let dist = clamp(Math.max(needD, needW) * 1.02, 60, 1600);
    let target = new THREE.Vector3(ext.x0 + ext.w / 2, 0, ext.z0 + ext.d / 2);

    const prevDist = view.dist, prevTarget = view.target.clone();
    const corners = [];
    for (const x of [ext.x0, ext.x1]) for (const z of [ext.z0, ext.z1]) for (const y of [0, 5.2]) {
      corners.push(new THREE.Vector3(x, y, z));
    }
    const v = new THREE.Vector3();
    const META = 0.97;                       // se busca llenar ~97% del área libre
    let tries = 0, over = 1;
    for (; tries < 8; tries++) {
      view.dist = dist; view.target.copy(target);
      camera.aspect = aspect; camera.updateProjectionMatrix(); updateCamera();
      let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
      for (const c of corners) {
        v.copy(c).project(camera);
        const px = (v.x * 0.5 + 0.5) * W, py = (0.5 - v.y * 0.5) * H;
        minX = Math.min(minX, px); maxX = Math.max(maxX, px);
        minY = Math.min(minY, py); maxY = Math.max(maxY, py);
      }
      over = Math.max((maxX - minX) / (free.x1 - free.x0), (maxY - minY) / (free.y1 - free.y0));
      // el objetivo de cámara se mueve en sentido contrario a lo que se ve en pantalla
      const pxW = (2 * dist * half * aspect) / W;
      const pxZ = (2 * dist * half / sinp) / H;
      target.x -= ((free.x0 + free.x1) / 2 - (minX + maxX) / 2) * pxW;
      target.z -= ((free.y0 + free.y1) / 2 - (minY + maxY) / 2) * pxZ;
      if (Math.abs(over - META) < 0.04) break;
      dist = clamp(dist * (over / META), 60, 1600);   // acerca si sobra espacio, aleja si desborda
    }

    if (animate) {
      view.dist = prevDist; view.target.copy(prevTarget);
      animateView(target, dist);
    } else {
      view.target.copy(target); view.dist = dist;
      camera.aspect = aspect; camera.updateProjectionMatrix(); updateCamera();
    }
    // la niebla sigue al encuadre: si no, alejar la cámara deja el territorio lavado
    if (scene.fog) { scene.fog.near = dist * 1.25; scene.fog.far = dist * 3.6; }
    lastFit = { W: Math.round(W), H: Math.round(H), overlap: Math.round(overlap), dist: Math.round(dist),
      needD: Math.round(needD), needW: Math.round(needW), over: Math.round(over * 1000) / 1000,
      tries, tz: Math.round(target.z * 10) / 10, tx: Math.round(target.x * 10) / 10 };
    userMoved = false;
    return dist;
  }

  function resetView() { fitView(true); }

  /* eventos de puntero */
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    drag = { x: e.clientX, y: e.clientY, ox: view.target.x, oz: view.target.z, mode: e.button === 2 || e.shiftKey ? 'orbit' : 'pan', moved: 0 };
  });
  canvas.addEventListener('pointermove', (e) => {
    if (drag) {
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      drag.moved += Math.abs(dx) + Math.abs(dy);
      if (drag.mode === 'orbit') {
        view.azim -= dx * 0.005;
        view.pitch = clamp(view.pitch + dy * 0.004, THREE.MathUtils.degToRad(18), THREE.MathUtils.degToRad(88));
        el('tilt').value = Math.round(THREE.MathUtils.radToDeg(view.pitch));
        userMoved = true;
      } else {
        const w0 = screenToWorld(drag.x, drag.y), w1 = screenToWorld(e.clientX, e.clientY);
        if (w0 && w1) {
          view.target.x = drag.ox - (w1.x - w0.x);
          view.target.z = drag.oz - (w1.z - w0.z);
          userMoved = true;
        }
      }
      drag.x = e.clientX; drag.y = e.clientY;
      hideTip();
      return;
    }
    const t = pick(e.clientX, e.clientY);
    if (t !== state.hovered) {
      state.hovered = t;
      canvas.style.cursor = t ? 'pointer' : 'grab';
    }
    if (t) { showTip(t, e.clientX, e.clientY); } else hideTip();
  });
  canvas.addEventListener('pointerup', (e) => {
    const wasDrag = drag && drag.moved > 6;
    if (!wasDrag) {
      const t = pick(e.clientX, e.clientY);
      select(t ? t.feature.id : null);
    }
    drag = null;
  });
  canvas.addEventListener('pointerleave', () => { hideTip(); });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    view.dist = clamp(view.dist * Math.exp(e.deltaY * 0.0011), 45, 1500);
    userMoved = true;
  }, { passive: false });

  // pellizco para móvil
  let pinch = null;
  canvas.addEventListener('touchstart', (e) => {
    if (e.touches.length === 2) {
      pinch = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
    }
  }, { passive: true });
  canvas.addEventListener('touchmove', (e) => {
    if (e.touches.length === 2 && pinch) {
      const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
      view.dist = clamp(view.dist * (pinch / d), 45, 1500);
      pinch = d;
      userMoved = true;
      e.preventDefault();
    }
  }, { passive: false });

  el('tilt').oninput = (e) => { view.pitch = THREE.MathUtils.degToRad(+e.target.value); userMoved = true; };

  /* ── botones ── */
  root.querySelectorAll('[data-act]').forEach(btn => {
    btn.addEventListener('click', () => {
      const a = btn.dataset.act;
      if (a === 'reset') resetView();
      if (a === 'labels') { state.labels = !state.labels; btn.classList.toggle('on', state.labels); renderLabels(); }
      if (a === 'png') exportPNG();
      if (a === 'print') printSheet();
      if (a === 'clear') {
        state.especies.clear(); state.grupo = ''; state.anio = null;
        el('grupo').value = ''; el('anio').value = '';
        refreshSpeciesList(); sync(); writeHash();
      }
      if (a === 'close-panel' || a === 'toggle-panel') {
        const p = $('[data-panel="filtros"]', root);
        p.classList.toggle('closed');
        // al abrir la hoja de filtros en móvil se cede el sitio a la ficha
        if (!p.classList.contains('closed')) soloHoja('filtros');
        // el panel tapa terreno: al abrir o cerrar se reencuadra si el operador no lo movió
        setTimeout(() => { if (!userMoved) fitView(true); }, 240);
      }
      if (a === 'close-detalle') select(null);
    });
  });

  /* ── exportación ── */
  function exportPNG() {
    settle();          // la imagen debe salir con el estado final, no a media transición
    render();
    const url = renderer.domElement.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = url;
    a.download = `mira-mapa-${[...state.especies][0] || 'resistencia'}.png`;
    a.click();
  }

  function printSheet() {
    const w = window.open('', '_blank', 'width=1100,height=800');
    if (!w) return;
    const img = renderer.domElement.toDataURL('image/png');
    const leg = ESTADOS.map(e => `<li><i style="background:${e.css}"></i>${e.nombre}</li>`).join('');
    w.document.write(`<!doctype html><html lang="es"><head><meta charset="utf-8"><title>MIRA — ${esc($('.mira-title', root).textContent)}</title>
      <style>
        body{font-family:Helvetica,Arial,sans-serif;margin:24px;color:#182424}
        header{display:flex;justify-content:space-between;align-items:center;border-bottom:3px solid #182424;padding-bottom:10px}
        h1{font-size:19px;margin:0} .sub{font-size:12px;color:#5e6d77;margin:3px 0 0}
        img.logo{height:44px} figure{margin:14px 0} figure img{width:100%;border:1px solid #d9e0dd}
        ul{list-style:none;display:flex;gap:18px;padding:0;font-size:12px} li{display:flex;align-items:center;gap:6px}
        i{width:14px;height:14px;border-radius:3px;display:inline-block}
        footer{margin-top:16px;font-size:11px;color:#5e6d77;display:flex;justify-content:space-between;align-items:center}
        footer img{height:26px}
      </style></head><body>
      <header><div><h1>${esc($('.mira-title', root).textContent)}</h1>
        <p class="sub">Mapa de resistencia de malezas · ${esc(opts.department)}, Bolivia · ${new Date().toLocaleDateString('es-BO')}</p></div>
        <img class="logo" src="${opts.base}${opts.logoMira}"></header>
      <figure><img src="${img}"></figure>
      <ul>${leg}</ul>
      <footer><span>Unidad territorial: municipio · Límites: GeoBolivia / geoBoundaries (dominio público)</span>
        <span>Una iniciativa promovida por <img src="${opts.base}${opts.logoMainter}"></span></footer>
      </body></html>`);
    w.document.close();
    setTimeout(() => w.print(), 400);
  }

  /* ── estado en la URL (vista compartible) ── */
  function writeHash() {
    const p = new URLSearchParams();
    if (state.grupo) p.set('grupo', state.grupo);
    if (state.especies.size) p.set('especie', [...state.especies].join(','));
    if (state.anio) p.set('anio', state.anio);
    if (state.selected) p.set('municipio', state.selected);
    const q = p.toString();
    history.replaceState(null, '', q ? '#' + q : location.pathname);
  }

  function readHash() {
    const p = new URLSearchParams(location.hash.replace(/^#/, ''));
    if (p.get('grupo')) state.grupo = p.get('grupo');
    if (p.get('anio')) state.anio = +p.get('anio');
    if (p.get('especie')) p.get('especie').split(',').forEach(id => state.especies.add(id));
    return p.get('municipio') || null;
  }

  /* ── bucle de render ── */
  let raf = 0, lastT = 0;
  // fijar los valores objetivo sin esperar animación (exportar, imprimir, pestaña oculta)
  function settle() {
    for (const t of tiles.values()) {
      t.alto = t.targetAlto;
      t.mesh.scale.y = Math.max(0.05, t.alto);
      t.mesh.material.color.copy(t.targetColor);
      t.mesh.material.emissive.setRGB(0, 0, 0);
    }
    if (viewAnim) { view.target.copy(viewAnim.to); view.dist = viewAnim.dTo; viewAnim = null; }
  }
  function render(dt = 16.7) {
    // paso dependiente del tiempo: a 30 fps o en un equipo lento la transición se ve igual
    const k = clamp(1 - Math.pow(0.0015, dt / 1000), 0.05, 0.5);
    for (const t of tiles.values()) {
      const isHover = state.hovered === t;
      const goal = isHover ? t.targetAlto + 1.1 : t.targetAlto;
      t.alto += (goal - t.alto) * k;
      t.mesh.scale.y = Math.max(0.05, t.alto);
      t.mesh.material.color.lerp(t.targetColor, k);
      // destello corto: si se pasa, el rojo se lava a rosa y parece otro estado de datos
      const e = isHover ? 0.055 : 0;
      t.mesh.material.emissive.setRGB(e, e, e * 1.15);
    }
    if (viewAnim) {
      viewAnim.t = Math.min(1, viewAnim.t + dt / 620);
      const e = 1 - Math.pow(1 - viewAnim.t, 3);
      view.target.lerpVectors(viewAnim.from, viewAnim.to, e);
      view.dist = viewAnim.dFrom + (viewAnim.dTo - viewAnim.dFrom) * e;
      if (viewAnim.t >= 1) viewAnim = null;
    }
    updateCamera();
    positionLabels();
    renderer.render(scene, camera);
  }
  function loop(now = performance.now()) {
    const dt = Math.min(80, Math.max(4, now - lastT));
    lastT = now;
    render(dt);
    raf = requestAnimationFrame(loop);
  }

  function resize() {
    const r = stage.getBoundingClientRect();
    renderer.setSize(r.width, r.height, false);
    camera.aspect = r.width / Math.max(1, r.height);
    camera.updateProjectionMatrix();
    // si el operador no movió la cámara, el encuadre se recalcula al cambiar de tamaño
    if (tiles.size && !userMoved) fitView(false);
  }
  const ro = new ResizeObserver(resize);
  ro.observe(stage);

  /* ── arranque ── */
  async function init() {
    const q = { cache: opts.fetchCache, version: opts.dataVersion };
    const [municipios, deptos, datos] = await Promise.all([
      getJSON(opts.base + opts.dataUrl, q),
      opts.deptosUrl ? getJSON(opts.base + opts.deptosUrl, q).catch(() => null) : Promise.resolve(null),
      getJSON(opts.base + opts.recordsUrl, q),
    ]);
    geo = municipios;
    assertGeometryShape(geo, opts.dataUrl);
    catalog = Object.assign({}, datos, { context: deptos });
    indexGrupos();

    el('demo-aviso').hidden = !catalog.meta.datos_demo;

    buildTiles();
    buildContext();
    buildFilters();
    // en pantallas angostas el panel es una hoja que tapa medio mapa: arranca cerrado
    if (stage.getBoundingClientRect().width <= 860) $('.mira-panel', root).classList.add('closed');

    const pending = readHash();
    if (state.grupo) el('grupo').value = state.grupo;
    if (state.anio) el('anio').value = String(state.anio);
    refreshSpeciesList();

    paint({ animate: false });
    resize();
    fitView(false);
    updateCamera();
    loop();

    if (pending && tiles.has(pending)) { select(pending); focusTile(tiles.get(pending)); }
    return api;
  }

  const api = {
    ready: init(),
    select,
    setSpecies(ids) { state.especies = new Set(ids); refreshSpeciesList(); sync(); writeHash(); },
    setYear(y) { state.anio = y; el('anio').value = y || ''; sync(); writeHash(); },
    getState: () => ({ grupo: state.grupo, especies: [...state.especies], anio: state.anio, selected: state.selected }),
    getView: () => ({ dist: view.dist, azim: view.azim, pitch: view.pitch, target: view.target.toArray(),
      tiles: tiles.size, extent: worldExtent(), fit: lastFit, userMoved }),
    // para pruebas de integración: estado real de cada tesela (color pintado vs. objetivo)
    inspect: () => [...tiles.values()].map(t => ({
      id: t.feature.id, estado: t.estado, alto: Math.round(t.alto * 100) / 100,
      color: '#' + t.mesh.material.color.getHexString(), objetivo: '#' + t.targetColor.getHexString(),
    })),
    exportPNG,
    fitView,
    resetView,
    // salta la transición y deja el mapa en su estado final (tiles de prueba, capturas)
    settle() { settle(); render(); },
    destroy() {
      cancelAnimationFrame(raf);
      ro.disconnect();
      tiles.forEach(t => { t.mesh.geometry.dispose(); t.mesh.material.dispose(); t.edge.geometry.dispose(); });
      renderer.dispose();
      root.innerHTML = '';
    },
  };
  return api;
}

export default createMiraMap;
