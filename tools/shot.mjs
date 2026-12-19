#!/usr/bin/env node
/* tools/shot.mjs — banco de pruebas del mapa: viewport, métricas, consola y captura.
   Levanta Chrome headless con WebGL por software (SwiftShader) y habla CDP por WebSocket.

   Uso:
     node tools/shot.mjs --url "http://127.0.0.1:8099/index.html#especie=x" \
          --size 390x844 --out _shots/movil.png --wait 3000 \
          --js "JSON.stringify(window.MIRA_MAP.getView())"

   Imprime por stdout: consola de la página, resultado de --js y la ruta de la captura. */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const argv = process.argv.slice(2);
const arg = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const flag = (k) => argv.includes('--' + k);

const url = arg('url', 'http://127.0.0.1:8099/index.html');
const [W, H] = (arg('size', '1440x900')).split('x').map(Number);
const out = arg('out', null);
const wait = Number(arg('wait', 2500));
const expr = arg('js', null);
const dpr = Number(arg('dpr', 2));
const mobile = flag('mobile') || W < 860;
const port = Number(arg('port', 9333 + (W % 100)));

const profile = mkdtempSync(join(tmpdir(), 'mira-cdp-'));
const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${port}`, '--remote-allow-origins=*',
  `--user-data-dir=${profile}`,
  '--no-first-run', '--no-default-browser-check', '--disable-extensions',
  '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
  '--hide-scrollbars', `--window-size=${W}x${H}`, 'about:blank',
], { stdio: 'ignore' });

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function waitForTarget() {
  let lastErr = 'sin intentos';
  for (let i = 0; i < 160; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/list`);
      const list = await r.json();
      const page = list.find(t => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) return page;
      lastErr = 'targets: ' + list.map(t => t.type).join(',');
    } catch (e) { lastErr = e.message; }
    await sleep(250);
  }
  throw new Error('Chrome no expuso un target CDP (' + lastErr + ')');
}

let ws, seq = 0;
const pending = new Map();
const logs = [];
function send(method, params = {}) {
  const id = ++seq;
  return new Promise((res, rej) => {
    const timer = setTimeout(() => {
      if (pending.has(id)) { pending.delete(id); rej(new Error('timeout en ' + method)); }
    }, Number(arg('timeout', 20000)));
    pending.set(id, { res: (v) => { clearTimeout(timer); res(v); }, rej: (e) => { clearTimeout(timer); rej(e); } });
    ws.send(JSON.stringify({ id, method, params }));
  });
}

// red de seguridad: el script siempre termina, aunque Chrome quede colgado
const watchdog = setTimeout(() => {
  console.log('FALLO> tiempo máximo agotado');
  try { ws?.close(); } catch {}
  chrome.kill('SIGKILL');
  process.exit(1);
}, Number(arg('max', 90000)));

console.error('[t] esperando target...');
try {
  const target = await waitForTarget();
  console.error('[t] target:', target.url.slice(0,40));
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { res, rej } = pending.get(msg.id); pending.delete(msg.id);
      msg.error ? rej(new Error(msg.error.message)) : res(msg.result);
    }
    if (msg.method === 'Runtime.consoleAPICalled') {
      logs.push(msg.params.type + ': ' + msg.params.args.map(a => a.value ?? a.description ?? a.type).join(' '));
    }
    if (msg.method === 'Runtime.exceptionThrown') {
      const d = msg.params.exceptionDetails;
      logs.push('error: ' + (d.exception?.description || d.text).split('\n').slice(0, 3).join(' | '));
    }
  };

  console.error('[t] conectado');
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');
  await send('Emulation.setDeviceMetricsOverride', {
    width: W, height: H, deviceScaleFactor: dpr, mobile,
  });
  console.error('[t] metricas ok');
  await send('Page.navigate', { url });
  // en headless el compositor no produce frames si nadie los pide y requestAnimationFrame
  // se queda dormido; el screencast obliga a animar (necesario para probar transiciones)
  if (flag('screencast')) await send('Page.startScreencast', { everyNthFrame: 1, format: 'jpeg', quality: 30 }).catch(() => {});
  await sleep(wait);

  // esperar a que el mapa termine de cargar (MIRA_MAP.ready) antes de medir
  try {
    await send('Runtime.evaluate', {
      expression: 'window.MIRA_MAP ? MIRA_MAP.ready.then(()=>true) : Promise.resolve(true)',
      awaitPromise: true, returnByValue: true,
    });
  } catch { /* no hay mapa: se mide igual */ }
  console.error('[t] ready ok');
  await sleep(400);

  if (expr) {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    console.log('JS> ' + (typeof r.result?.value === 'object'
      ? JSON.stringify(r.result.value) : String(r.result?.value ?? r.exceptionDetails?.text)));
  }
  if (out) {
    await send('Page.stopScreencast').catch(() => {});
    await sleep(200);
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    const { writeFileSync } = await import('node:fs');
    writeFileSync(out, Buffer.from(shot.data, 'base64'));
    console.log('SHOT> ' + out);
  }
  console.log('CONSOLE> ' + (logs.length ? '\n  ' + logs.join('\n  ') : '(sin mensajes)'));
} catch (e) {
  console.log('FALLO> ' + e.message);
  process.exitCode = 1;
} finally {
  clearTimeout(watchdog);
  try { ws?.close(); } catch {}
  chrome.kill('SIGKILL');
  await sleep(300);
  rmSync(profile, { recursive: true, force: true });
}
