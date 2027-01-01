#!/usr/bin/env node
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.bmat': 'application/json; charset=utf-8',
  '.bscene': 'application/json; charset=utf-8',
  '.glsl': 'text/plain; charset=utf-8',
  '.metal': 'text/plain; charset=utf-8',
  '.wgsl': 'text/wgsl; charset=utf-8',
  '.wasm': 'application/wasm',
  '.glb': 'model/gltf-binary',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

function parseArgs(argv) {
  let port = 4173;
  let quiet = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--port' && i + 1 < argv.length) {
      port = Number(argv[++i]);
    } else if (a.startsWith('--port=')) {
      port = Number(a.slice('--port='.length));
    } else if (a === '--quiet') {
      quiet = true;
    } else if (a === '--help' || a === '-h') {
      console.log('usage: node tools/serve.mjs [--port 4173] [--quiet]');
      process.exit(0);
    }
  }
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    console.error('invalid --port value');
    process.exit(2);
  }
  return { port, quiet };
}

function send(res, status, headers, body) {
  res.writeHead(status, headers);
  res.end(body);
}

function handle(req, res, quiet) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    send(res, 405, { 'Content-Type': 'text/plain; charset=utf-8', Allow: 'GET, HEAD' }, 'method not allowed\n');
    return;
  }
  let pathname;
  const rawUrl = new URL(req.url, 'http://localhost');
  try {
    pathname = decodeURIComponent(rawUrl.pathname);
  } catch {
    send(res, 400, { 'Content-Type': 'text/plain; charset=utf-8' }, 'bad request\n');
    return;
  }
  if (pathname === '/' || pathname === '/index.html' || pathname === '/web') {
    res.writeHead(302, {
      Location: `/web/${rawUrl.search}`,
      'Cache-Control': 'no-store',
      'Content-Length': 0,
    });
    res.end();
    return;
  }
  if (pathname.endsWith('/')) {
    pathname += 'index.html';
  }
  const filePath = path.resolve(ROOT, '.' + pathname);
  if (filePath !== ROOT && !filePath.startsWith(ROOT + path.sep)) {
    send(res, 403, { 'Content-Type': 'text/plain; charset=utf-8' }, 'forbidden\n');
    return;
  }
  fs.stat(filePath, (err, st) => {
    if (err || !st.isFile()) {
      if (!quiet) console.log(`${req.method} ${pathname} 404`);
      send(res, 404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }, 'not found\n');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const type = MIME[ext] || 'application/octet-stream';
    const headers = {
      'Content-Type': type,
      'Content-Length': st.size,
      'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0',
      Pragma: 'no-cache',
      Expires: '0',
    };
    if (req.method === 'HEAD') {
      res.writeHead(200, headers);
      res.end();
      return;
    }
    fs.readFile(filePath, (readErr, data) => {
      if (readErr) {
        send(res, 500, { 'Content-Type': 'text/plain; charset=utf-8' }, 'read error\n');
        return;
      }
      if (!quiet) console.log(`${req.method} ${pathname} 200 ${type}`);
      res.writeHead(200, headers);
      res.end(data);
    });
  });
}

export function startServer({ port = 4173, quiet = false } = {}) {
  const server = http.createServer((req, res) => handle(req, res, quiet));
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: addr.port });
    });
  });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const { port, quiet } = parseArgs(process.argv.slice(2));
  startServer({ port, quiet }).then(({ port: bound }) => {
    console.log(`Bloodstone: http://localhost:${bound}/`);
  }).catch((err) => {
    console.error(`server error: ${err.message}`);
    process.exit(1);
  });
}
