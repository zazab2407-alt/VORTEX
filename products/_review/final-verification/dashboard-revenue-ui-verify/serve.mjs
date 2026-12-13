// Serves the built client on 4210 and proxies /api to the isolated API on 4110.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
const DIST = path.join(process.env.TEMP, 'client-dist-ui');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.txt': 'text/plain', '.woff2': 'font/woff2' };
http.createServer((req, res) => {
  if (req.url.startsWith('/api')) {
    const up = http.request({ host: '127.0.0.1', port: 4110, path: req.url, method: req.method, headers: { ...req.headers, host: '127.0.0.1:4110' } }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    up.on('error', (e) => { res.writeHead(502); res.end(String(e)); });
    req.pipe(up);
    return;
  }
  const clean = decodeURIComponent(req.url.split('?')[0]);
  let file = path.join(DIST, clean);
  if (!file.startsWith(DIST) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, 'index.html');
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
}).listen(4210, '127.0.0.1', () => console.log('ui static+proxy on 4210'));
