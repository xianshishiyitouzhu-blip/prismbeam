/**
 * PrismBeam — Official Reddit Devvit Web (`@devvit/web/server`) Entry Adapter
 * Routes `/api/*` client calls and `/internal/*` menu, trigger, and midnight UTC cron hooks
 * straight into our zero-dependency anti-cheat core (`./core.mjs`).
 */

import http from 'node:http';
import { createPrismBeamApi, createMemoryRedis } from './core.mjs';

const MAX_BODY_BYTES = 64 * 1024;

async function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('payload_too_large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('invalid_json'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(data));
}

export function createDevvitRequestHandler({ redis, reddit, getContext } = {}) {
  const api = createPrismBeamApi({ redis: redis || createMemoryRedis(), reddit: reddit || null });

  return async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const query = Object.fromEntries(url.searchParams.entries());
    const ctx = getContext ? await getContext(req) : {};
    const username = ctx.username || req.headers['x-prismbeam-user'] || 'u_optician';
    const postId = ctx.postId || null;

    try {
      if (req.method === 'GET' && url.pathname === '/api/init') {
        const r = await api.handleInit({ query, username });
        return sendJson(res, r.status, r.body);
      }
      if (req.method === 'GET' && url.pathname === '/api/leaderboard') {
        const r = await api.handleLeaderboard({ query });
        return sendJson(res, r.status, r.body);
      }
      if (req.method === 'GET' && url.pathname === '/api/archive') {
        const r = await api.handleArchive({ username });
        return sendJson(res, r.status, r.body);
      }
      if (req.method === 'POST' && url.pathname === '/api/submit') {
        const body = await readJsonBody(req);
        const r = await api.handleSubmit({ body, username });
        return sendJson(res, r.status, r.body);
      }
      if (req.method === 'POST' && url.pathname === '/api/hint') {
        const body = await readJsonBody(req);
        const r = await api.handleHint({ body });
        return sendJson(res, r.status, r.body);
      }
      if (req.method === 'POST' && url.pathname === '/api/custom-post') {
        const body = await readJsonBody(req);
        const r = await api.handleCustomPost({ body, username });
        return sendJson(res, r.status, r.body);
      }
      if (req.method === 'POST' && url.pathname === '/api/share') {
        const body = await readJsonBody(req);
        const r = await api.handleShare({ body, postId });
        return sendJson(res, r.status, r.body);
      }
      if (req.method === 'POST' && url.pathname === '/internal/menu/post-create') {
        const r = await api.handleInternalDailyPost({ trigger: 'mod-menu' });
        return sendJson(res, r.status, { ...r.body, showToast: 'Posted today’s PrismBeam daily puzzle!' });
      }
      if (req.method === 'POST' && url.pathname === '/internal/triggers/on-app-install') {
        const r = await api.handleInternalDailyPost({ trigger: 'install' });
        return sendJson(res, r.status, r.body);
      }
      if (req.method === 'POST' && url.pathname === '/internal/cron/daily-post') {
        const r = await api.handleInternalDailyPost({ trigger: 'cron' });
        return sendJson(res, r.status, r.body);
      }
      return false;
    } catch (err) {
      const code = err.message === 'payload_too_large' ? 413 : 400;
      return sendJson(res, code, { error: err.message });
    }
  };
}

// Auto-boot when invoked inside the Devvit Web runtime (`@devvit/web/server`).
// Wrapped in an async IIFE so CJS bundling via `esbuild --format=cjs` works cleanly.
if (process.env.DEVVIT_EXECUTION_ID) {
  void (async () => {
    const devvitServer = await import('@devvit/web/server');
    const handler = createDevvitRequestHandler({
      redis: devvitServer.redis,
      reddit: devvitServer.reddit,
      getContext: async () => {
        const uname = (await devvitServer.reddit.getCurrentUsername?.()) || 'u_redditor';
        return { username: uname, postId: devvitServer.context?.postId || null };
      },
    });
    const server = devvitServer.createServer
      ? devvitServer.createServer(http.createServer((req, res) => handler(req, res)))
      : http.createServer((req, res) => handler(req, res));
    const port = devvitServer.getServerPort ? devvitServer.getServerPort() : Number(process.env.PORT || 3000);
    server.listen(port);
  })().catch((err) => {
    console.error('[prismbeam] devvit boot failed:', err);
    process.exitCode = 1;
  });
}
