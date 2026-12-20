#!/usr/bin/env node
/*
 * Carlosify — servidor local sem dependências (Node 18 ou mais recente).
 * Serve a aplicação e um proxy (/api/proxy) para ler o Apple Podcasts e os feeds RSS
 * sem bloqueios de CORS.
 *
 *   node server.js              -> http://localhost:8080
 *   PORT=3000 node server.js    -> outra porta
 *   HOST=0.0.0.0 node server.js -> acessível a partir do telemóvel na mesma rede
 */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const dns = require('dns').promises;

const PORT = Number(process.env.PORT) || 8080;
const HOST = process.env.HOST || '127.0.0.1';
const ROOT = __dirname;
const MAX_BYTES = 20 * 1024 * 1024;
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.xml': 'application/xml; charset=utf-8'
};

function isPrivateHost(hostname) {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return h === 'localhost' || h.endsWith('.local') || h === '::1' || h === '0.0.0.0'
    || /^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /^169\.254\./.test(h)
    || /^172\.(1[6-9]|2\d|3[01])\./.test(h) || /^f[cd][0-9a-f]{2}:/.test(h)
    || /^0\./.test(h) || /^fe80:/.test(h) || /^::ffff:/.test(h) || /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(h);
}

/* Endereço público? Verifica o nome e os IPs para onde aponta. */
async function isAllowed(url) {
  if (!/^https?:$/.test(url.protocol) || isPrivateHost(url.hostname)) return false;
  try {
    const ips = await dns.lookup(url.hostname.replace(/^\[|\]$/g, ''), { all: true });
    return ips.length > 0 && ips.every(a => !isPrivateHost(a.address));
  } catch (e) { return false; }
}

async function proxy(req, res, target, audio) {
  let url;
  try { url = new URL(target); } catch (e) { return send(res, 400, 'Endereço inválido'); }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), audio ? 30 * 60000 : 20000);
  req.on('close', () => ctrl.abort());
  try {
    let upstream;
    // segue os redirecionamentos um a um, verificando cada endereço
    for (let hop = 0; ; hop++) {
      if (hop > 5) return send(res, 508, 'Demasiados redirecionamentos');
      if (!(await isAllowed(url))) return send(res, 400, 'Endereço não permitido');
      upstream = await fetch(url, {
        redirect: 'manual',
        signal: ctrl.signal,
        headers: {
          'User-Agent': 'Carlosify/1.0 (podcast app)',
          'Accept': audio ? 'audio/*, */*' : 'application/rss+xml, application/xml, text/xml, application/json, */*'
        }
      });
      const loc = upstream.status >= 300 && upstream.status < 400 && upstream.headers.get('location');
      if (!loc) break;
      url = new URL(loc, url);
    }
    const type = upstream.headers.get('content-type') || 'application/octet-stream';
    if (audio) {
      // descarregar episódios: envia à medida que chega, só áudio/vídeo
      if (!upstream.ok) return send(res, 502, 'O servidor do podcast respondeu com o erro ' + upstream.status);
      if (!/^(audio|video)\/|^application\/(octet-stream|ogg|mp4)|^binary\//i.test(type)) return send(res, 415, 'O endereço não é um ficheiro de áudio');
      const headers = { 'Content-Type': type, 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' };
      const len = upstream.headers.get('content-length');
      if (len && !upstream.headers.get('content-encoding')) headers['Content-Length'] = len;
      res.writeHead(200, headers);
      for await (const chunk of upstream.body) res.write(chunk);
      return res.end();
    }
    const buf = Buffer.from(await upstream.arrayBuffer());
    if (buf.length > MAX_BYTES) return send(res, 413, 'Resposta demasiado grande');
    res.writeHead(upstream.status, {
      'Content-Type': type,
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-store'
    });
    res.end(buf);
  } catch (e) {
    if (res.headersSent) res.destroy();
    else send(res, 502, 'Não foi possível contactar ' + url.hostname);
  } finally {
    clearTimeout(timer);
  }
}

function send(res, status, text) {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Access-Control-Allow-Origin': '*' });
  res.end(text);
}

const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://localhost');
  if (u.pathname === '/api/ping') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    return res.end('{"carlosify":true}');
  }
  if (u.pathname === '/api/proxy') return proxy(req, res, u.searchParams.get('url') || '', u.searchParams.has('audio'));

  let file = decodeURIComponent(u.pathname);
  if (file === '/' || file === '') file = '/index.html';
  const full = path.normalize(path.join(ROOT, file));
  if (!full.startsWith(ROOT) || full.includes(path.sep + 'node_modules')) return send(res, 403, 'Proibido');
  fs.stat(full, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, 'Não encontrado');
    const type = TYPES[path.extname(full).toLowerCase()] || 'application/octet-stream';
    const range = req.headers.range;
    if (range && /^bytes=\d*-\d*$/.test(range)) {
      let [s, e] = range.slice(6).split('-');
      const start = s ? parseInt(s, 10) : 0;
      const end = e ? Math.min(parseInt(e, 10), st.size - 1) : st.size - 1;
      res.writeHead(206, { 'Content-Type': type, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1 });
      return fs.createReadStream(full, { start, end }).pipe(res);
    }
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': st.size, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache' });
    fs.createReadStream(full).pipe(res);
  });
});

if (require.main === module) {
  server.listen(PORT, HOST, () => {
    console.log(`Carlosify a correr em http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
  });
}
module.exports = server;
