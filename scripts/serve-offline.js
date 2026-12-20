// Zero-dependency offline static server for HERO frontend/out on port 3005
const http = require('http');
const fs = require('fs');
const path = require('path');

const OUT_DIR = path.resolve(__dirname, '../frontend/out');
const PORT = Number(process.env.HERO_WEB_PORT || 3005);
const HOST = '0.0.0.0';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.geojson': 'application/geo+json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8'
};

if (!fs.existsSync(OUT_DIR)) {
  console.error('[HERO Offline Web] frontend/out not found. Run `npm run build --prefix frontend` while online once.');
  process.exit(1);
}

const RESOLVED_OUT_DIR = path.resolve(OUT_DIR);

const server = http.createServer((req, res) => {
  const reqUrl = (req.url || '/').split('?')[0];
  let rel;
  try {
    rel = decodeURIComponent(reqUrl);
  } catch {
    res.writeHead(400);
    res.end('Bad request');
    return;
  }
  if (rel === '/') rel = '/index.html';

  let target = path.resolve(RESOLVED_OUT_DIR, `.${rel.startsWith('/') ? rel : `/${rel}`}`);
  let statusCode = 200;
  if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) {
    const htmlCandidate = path.resolve(RESOLVED_OUT_DIR, `.${rel.replace(/\/$/, '')}.html`);
    const incidentPlaceholder = path.join(RESOLVED_OUT_DIR, 'city', 'incidents', 'placeholder.html');
    if (fs.existsSync(htmlCandidate)) {
      target = htmlCandidate;
    } else if (fs.existsSync(path.join(target, 'index.html'))) {
      target = path.join(target, 'index.html');
    } else if (/^\/city\/incidents\/[^/]+\/?$/.test(rel) && fs.existsSync(incidentPlaceholder)) {
      target = incidentPlaceholder;
    } else {
      target = path.join(RESOLVED_OUT_DIR, '404.html');
      statusCode = 404;
    }
  }

  const insideOutDir = target === RESOLVED_OUT_DIR || target.startsWith(RESOLVED_OUT_DIR + path.sep);
  if (!insideOutDir || !fs.existsSync(target)) {
    res.writeHead(404);
    res.end('Not found');
    return;
  }

  const ext = path.extname(target).toLowerCase();
  res.writeHead(statusCode, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
  fs.createReadStream(target).pipe(res);
});

server.listen(PORT, HOST, () => {
  console.log(`[HERO Offline Web] Serving ${OUT_DIR} at http://127.0.0.1:${PORT}/login (LAN: 0.0.0.0:${PORT})`);
});
