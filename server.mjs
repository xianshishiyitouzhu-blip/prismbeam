import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDevvitRequestHandler } from './src/server/devvit-entry.mjs';
import { createMemoryRedis } from './src/server/core.mjs';

const __filename = fileURLToPath(import.meta.url);
const ROOT_DIR = path.dirname(__filename);
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

const ALLOWED_FILES = new Set(['index.html', 'styles.css', 'app.js', 'optics-engine.js', 'audio.js']);

function sendErr(res, code, msg) {
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(JSON.stringify({ error: msg }));
}

export function createAppServer({ redis = createMemoryRedis(), reddit = null } = {}) {
  const apiHandler = createDevvitRequestHandler({ redis, reddit });

  return http.createServer(async (req, res) => {
    const rawUrl = req.url || '/';
    if (rawUrl.includes('\0') || rawUrl.includes('..') || rawUrl.toLowerCase().includes('%2e%2e')) {
      sendErr(res, 403, 'forbidden');
      return;
    }

    const qIdx = rawUrl.indexOf('?');
    const rawPath = qIdx >= 0 ? rawUrl.slice(0, qIdx) : rawUrl;

    if (rawPath.startsWith('/api/') || rawPath.startsWith('/internal/')) {
      const handled = await apiHandler(req, res);
      if (handled === false && !res.writableEnded) {
        sendErr(res, 404, 'api_not_found');
      }
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendErr(res, 405, 'method_not_allowed');
      return;
    }

    let decoded;
    try {
      decoded = decodeURIComponent(rawPath === '/' ? '/index.html' : rawPath);
    } catch {
      sendErr(res, 400, 'malformed_uri');
      return;
    }

    const rel = decoded.replace(/^\/+/, '');
    if (
      !ALLOWED_FILES.has(rel) ||
      rel.includes('..') ||
      rel.includes('\\') ||
      rel.includes('/') ||
      decoded.includes('\0') ||
      rel.startsWith('.')
    ) {
      sendErr(res, 403, 'forbidden');
      return;
    }

    const resolved = path.resolve(PUBLIC_DIR, rel);
    if (!resolved.startsWith(PUBLIC_DIR + path.sep)) {
      sendErr(res, 403, 'forbidden');
      return;
    }

    if (!fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
      sendErr(res, 404, 'not_found');
      return;
    }

    const ext = path.extname(resolved).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-store',
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    fs.createReadStream(resolved).pipe(res);
  });
}

const isDirect = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isDirect) {
  const port = Number(process.env.PORT || 4185);
  const host = process.env.HOST || '127.0.0.1';
  const server = createAppServer();
  server.listen(port, host, () => {
    console.log(`\nPrismBeam running at http://${host}:${port}\n`);
  });
}
