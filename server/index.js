'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { handleApi } = require('./api');
const { DB_DIR } = require('./db');

const PORT = Number(process.env.PORT || 8088);
const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const UPLOAD_DIR = path.join(DB_DIR, 'uploads');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2'
};

function sendFile(res, filePath, cache = false) {
  let stat;
  try {
    stat = fs.statSync(filePath);
    if (!stat.isFile()) throw new Error('not a file');
  } catch {
    return false;
  }
  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Content-Length': stat.size,
    'Cache-Control': cache ? 'public, max-age=3600' : 'no-store'
  });
  fs.createReadStream(filePath).pipe(res);
  return true;
}

function safeJoin(base, urlPath) {
  const decoded = decodeURIComponent(urlPath);
  const target = path.resolve(base, '.' + decoded);
  return target.startsWith(path.resolve(base)) ? target : null;
}

const server = http.createServer(async (req, res) => {
  let url;
  try {
    url = new URL(req.url, 'http://localhost');
  } catch {
    return res.writeHead(400).end('Bad Request');
  }

  try {
    if (url.pathname.startsWith('/api/')) {
      return await handleApi(req, res, url);
    }

    if (url.pathname.startsWith('/uploads/')) {
      const target = safeJoin(UPLOAD_DIR, url.pathname.replace('/uploads/', '/'));
      if (target && sendFile(res, target, true)) return;
      return res.writeHead(404).end('Not Found');
    }

    const target = safeJoin(PUBLIC_DIR, url.pathname);
    if (target && sendFile(res, target, url.pathname !== '/')) return;

    // 单页应用回退（前端使用 hash 路由）
    if (sendFile(res, path.join(PUBLIC_DIR, 'index.html'))) return;
    return res.writeHead(404).end('Not Found');
  } catch (err) {
    console.error('[request error]', err);
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, message: err.message || '服务器内部错误' }));
    } else {
      res.end();
    }
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`德行工单管理平台已启动: http://localhost:${PORT}`);
});
