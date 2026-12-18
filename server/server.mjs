// Servidor de Azure Lab para Docker: sirve la app compilada (dist/) y guarda tu nube en disco (DATA_DIR).
// Sólo usa módulos de Node, sin dependencias. Arranque local: npm run build && npm start
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

// Qué se guarda y en qué fichero del volumen.
const FILES = { 'azlab:cloud:v1': 'nube.json', 'azlab:academy:v1': 'academia.json' };
const MAX_BODY = 50 * 1024 * 1024;
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

const revOf = (text) => createHash('sha1').update(text).digest('hex').slice(0, 16);

function send(res, status, body, headers = {}) {
  const isJson = typeof body === 'object' && !Buffer.isBuffer(body);
  const type = isJson ? { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } : typeof body === 'string' ? { 'content-type': 'text/plain; charset=utf-8' } : {};
  res.writeHead(status, { 'x-content-type-options': 'nosniff', ...type, ...headers });
  res.end(isJson ? JSON.stringify(body) : body);
}

async function readText(path) {
  try {
    return await readFile(path, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
}

function readBody(req) {
  return new Promise((ok, fail) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size <= MAX_BODY) chunks.push(c);
    });
    req.on('end', () => (size > MAX_BODY ? fail(Object.assign(new Error('Save exceeds 50 MiB'), { status: 413 })) : ok(Buffer.concat(chunks).toString('utf8'))));
    req.on('error', fail);
  });
}

export function createApp(opts) {
  const distDir = resolve(opts.distDir);
  const dataDir = resolve(opts.dataDir);
  const writes = new Map(); // fichero -> última escritura en curso (se encadenan para no pisarse)

  const mirror = opts.mirrorDir ? resolve(opts.mirrorDir) : null;
  const badCopies = new Set();
  const error = (status, message) => Object.assign(new Error(message), { status });
  async function atomic(path, text) {
    await writeFile(path + '.tmp', text, { encoding: 'utf8', mode: 0o600, flush: true });
    await rename(path + '.tmp', path);
  }
  function validate(file, text) {
    const x = JSON.parse(text);
    if (opts.requireRevision && !(file === 'nube.json'
        ? x?.schema === 1 && Array.isArray(x?.resourceGroups) && Array.isArray(x?.resources)
          && x.settings && x.me?.upn && x.fs && Array.isArray(x.devops?.projects) && Array.isArray(x.subscriptions)
        : x?.v === 1 && x.steps && x.done && x.quiz))
      throw error(422, 'The save is incomplete or incompatible. The previous file has been kept.');
    return x;
  }
  async function copyToWindows(file, text, cloud) {
    if (!mirror) return;
    try {
      await atomic(join(mirror, file), text);
      if (file === 'nube.json') {
        const inventory = {
          revision: revOf(text), updatedUTC: new Date().toISOString(),
          resourceGroups: cloud.resourceGroups.map(({name, location, subscriptionId}) => ({name, location, subscriptionId})),
          resources: cloud.resources.map(({name, type, resourceGroup, location, subscriptionId, properties}) =>
            ({name, type, resourceGroup, location, subscriptionId, state: properties?.provisioningState}))
        };
        await atomic(join(mirror, 'inventory.json'), JSON.stringify(inventory, null, 2));
      }
      badCopies.delete(file);
    } catch (e) {
      console.error('Windows copy failed for', file, e.code);
      badCopies.add(file);
    }
  }
  // Run once before accepting requests. Never initialize an empty Docker volume
  // over a surviving Windows copy. Validate both files before changing either.
  async function prepare() {
    if (mirror) await mkdir(mirror, {recursive: true});
    const existing = [];
    for (const file of Object.values(FILES)) {
      const raw = await readText(join(dataDir, file));
      const saved = mirror ? await readText(join(mirror, file)) : null;
      if (raw === null && saved !== null) throw error(409, 'Volume empty. Existing Windows copy protected: ' + file);
      if (raw !== null) {
        const parsed = validate(file, raw);
        if (saved !== null && saved !== raw)
          await writeFile(join(mirror, 'recovery-' + Date.now() + '-' + file), saved, {flag:'wx', mode:0o600});
        existing.push([file, raw, parsed]);
      }
    }
    for (const args of existing) await copyToWindows(...args);
  }

  // Three fixed slots per file. Keep them inside the server volume, outside dist.
  const snapshots = join(dataDir, 'snapshots');
  async function slots(file) {
    const entries = [];
    for (let i = 0; i < 3; i++) {
      const name = file + '.' + i;
      const path = join(snapshots, name);
      try {
        const info = await stat(path);
        entries.push({path, name, time: info.mtimeMs, bytes: info.size});
      } catch (e) {
        if (e.code !== 'ENOENT') throw e;
        entries.push({path, name, time: 0});
      }
    }
    return entries.sort((a,b) => b.time - a.time);
  }
  async function checkpoint(file, old, force) {
    const list = await slots(file);
    if (!force && Date.now() - list[0].time < 900000) return;
    await mkdir(snapshots, {recursive:true});
    await atomic(list[2].path, old);
  }
  async function recovery(res, path) {
    const points = [];
    for (const file of Object.values(FILES)) {
      for (const slot of await slots(file)) {
        if (!slot.time) continue;
        const url = '/api/backups/' + slot.name + '/' + slot.time;
        if (path === '/api/backups') points.push({url, file, time:slot.time, bytes:slot.bytes});
        if (path !== url) continue;
        const text = await readText(slot.path);
        if (text === null || (await stat(slot.path)).mtimeMs !== slot.time) break;
        try { validate(file, text); }
        catch { return send(res, 422, {error:'Invalid recovery point. Try an older copy.'}); }
        return send(res, 200, text, {'cache-control':'no-store', 'content-type':'application/json',
          'content-disposition':'attachment; filename="recovery-' + Math.floor(slot.time) + '-' + file + '"'});
      }
    }
    if (path === '/api/backups') return send(res, 200, points.sort((a,b)=>b.time-a.time));
    return send(res, 404, {error:'Recovery point unavailable. Refresh the list.'});
  }

  // Compare and write in the same per-file queue so two tabs cannot both win.
  function save(file, text, expected, parsed) {
    const path = join(dataDir, file);
    const prev = writes.get(file) ?? Promise.resolve();
    const next = prev.then(async () => {
      const old = await readText(path);
      const current = old === null ? 'new' : revOf(old);
      if (expected !== undefined && expected !== current && old !== text)
        throw error(409, 'A newer copy is already saved. Export this tab before reloading.');
      if (old !== text) {
        if (old !== null && opts.requireRevision) {
          const last = validate(file, old);
          let removal;
          if (file === 'nube.json') {
            const ids = new Set([...parsed.resources, ...parsed.resourceGroups].map(r => r.id));
            removal = [...last.resources, ...last.resourceGroups].some(r => !ids.has(r.id)) || last.me.upn !== parsed.me.upn;
            if (removal) await atomic(join(dataDir, 'before-removal.json'), old);
          } else {
            removal = ['steps','done','quiz'].some(k => Object.keys(last[k]).some(id => !(id in parsed[k])));
          }
          await checkpoint(file, old, removal);
        }
        await atomic(path, text);
      }
      await copyToWindows(file, text, parsed);
    });
    writes.set(file, next.catch(() => {}));
    return next;
  }
  function mirrorInfo() {
    return mirror ? { mirror: badCopies.size ? 'pending' : 'ready', failedCopies: [...badCopies] } : {};
  }

  async function api(req, res, path, raw) {
    if (opts.requireRevision && req.method === 'GET' && (path === '/api/backups' || path.startsWith('/api/backups/')))
      return recovery(res, path);
    if (path === '/api/health') return send(res, 200, { status: 'ok' });
    if (path === '/api/state' && req.method === 'GET') {
      const keys = {};
      const revs = {};
      for (const [key, file] of Object.entries(FILES)) {
        const text = await readText(join(dataDir, file));
        if (text !== null) {
          keys[key] = text;
          revs[key] = revOf(text);
        }
      }
      return send(res, 200, { server: 'azure-lab', keys, revs, ...mirrorInfo() });
    }
    // La clave se busca en la ruta sin descodificar: una "/" codificada (%2F) no parte la ruta.
    const m = /^\/api\/state\/([^/]+)$/.exec(raw);
    if (m && req.method === 'PUT') {
      const key = decodeURIComponent(m[1]);
      const file = Object.hasOwn(FILES, key) ? FILES[key] : null;
      if (!file) return send(res, 404, { error: 'Unknown key' });
      const expected = req.headers['x-azlab-base'];
      if (opts.requireRevision && expected === undefined)
        return send(res, 428, {error: 'Refresh this old tab before saving.'});
      const text = await readBody(req);
      try {
        JSON.parse(text);
      } catch {
        return send(res, 400, { error: 'Invalid JSON body' });
      }
      await save(file, text, expected, validate(file, text));
      return send(res, 200, { rev: revOf(text), ...mirrorInfo() });
    }
    return send(res, path.startsWith('/api/state') ? 405 : 404, { error: 'Not found' });
  }

  async function files(req, res, path) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed', { allow: 'GET, HEAD' });
    const rel = path === '/' ? 'index.html' : path.slice(1);
    const full = resolve(distDir, rel);
    // Nada fuera de dist/ (rutas con ../).
    if (full !== distDir && !full.startsWith(distDir + sep)) return send(res, 404, 'Not found');
    let info;
    try {
      info = await stat(full);
    } catch {
      return send(res, 404, 'Not found');
    }
    if (!info.isFile()) return send(res, 404, 'Not found');
    // Los ficheros de assets/ llevan un hash en el nombre: pueden guardarse en caché para siempre.
    const cache = rel.startsWith('assets/') ? 'public, max-age=31536000, immutable' : 'no-cache';
    const type = TYPES[extname(full).toLowerCase()] ?? 'application/octet-stream';
    const body = req.method === 'HEAD' ? '' : await readFile(full);
    send(res, 200, body, { 'content-type': type, 'cache-control': cache, 'content-length': String(info.size) });
  }

  const server = createServer(async (req, res) => {
    try {
      const raw = new URL(req.url ?? '/', 'http://localhost').pathname;
      let path;
      try {
        path = decodeURIComponent(raw);
      } catch {
        return send(res, 400, 'Invalid path');
      }
      if (path.startsWith('/api/')) await api(req, res, path, raw);
      else await files(req, res, path);
    } catch (e) {
      if (!e.status) console.error(e);
      if (!res.headersSent) send(res, e.status ?? 500, { error: e.status ? e.message : 'Internal server error' });
      else res.destroy();
    }
  });
  /** Espera a que terminen las escrituras en curso (para apagar sin perder datos). */
  server.prepare = prepare;
  server.flush = () => Promise.all(writes.values());
  return server;
}

// Arranque directo (node server/server.mjs). Al importarlo, en las pruebas, no arranca nada.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const here = dirname(fileURLToPath(import.meta.url));
  const distDir = resolve(process.env.DIST_DIR ?? join(here, '..', 'dist'));
  const dataDir = resolve(process.env.DATA_DIR ?? join(here, '..', 'data'));
  const port = Number(process.env.PORT ?? 8080);
  await mkdir(dataDir, { recursive: true });
  const server = createApp({ distDir, dataDir, mirrorDir: process.env.MIRROR_DIR, requireRevision: true });
  await server.prepare();
  // En Docker éste es el puerto de dentro del contenedor; desde tu PC entras por el que publique docker-compose.yml.
  server.listen(port, process.env.HOST || '127.0.0.1', () => console.log(`Azure Lab listening on port ${port} · data in ${dataDir}`));
  // docker stop envía SIGTERM: se termina lo que se estaba guardando y se sale (sin esperar los 10 s del apagado forzoso).
  const stop = async (signal) => {
    console.log(`${signal} received. Saving and shutting down...`);
    await new Promise(done => server.close(done));
    await server.flush();
    process.exit(0);
  };
  process.on('SIGTERM', () => void stop('SIGTERM'));
  process.on('SIGINT', () => void stop('SIGINT'));
}
