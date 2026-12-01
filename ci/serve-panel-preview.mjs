// Локальный просмотр только статики с рабочей CSP; API и SSH здесь не запускаются.
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../web/static/', import.meta.url));
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' };
const port = Number(process.env.PANEL_PREVIEW_PORT || 3380);
http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405); return res.end(); }
  let name;
  try { name = decodeURIComponent(url.pathname).replace(/^\/(?:admin\/)?/, '') || 'index.html'; } catch { res.writeHead(400); return res.end(); }
  if (name === 'status') name = 'status.html';
  if (/^status\/assets\/(?:status\.js|common\.js|app\.css|favicon\.svg|logo-panel\.svg)$/.test(name)) {
    name = path.basename(name);
  }
  if (name.includes('/') || name.includes('\\') || !types[path.extname(name)]) { res.writeHead(404); return res.end(); }
  try {
    const body = await fs.readFile(path.join(root, name));
    res.writeHead(200, { 'Content-Type': types[path.extname(name)], 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; form-action 'self'" });
    res.end(req.method === 'HEAD' ? undefined : body);
  } catch { res.writeHead(404); res.end(); }
}).listen(port, '127.0.0.1', () => console.log(`Просмотр панели: http://127.0.0.1:${port}/?demo (без API и SSH)`));
