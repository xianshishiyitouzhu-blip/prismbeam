import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

import { createAppServer } from '../server.mjs';
import { generateDailyPuzzle, shiftUtcDate, todayUtcDateStr } from '../public/optics-engine.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function reqHttp(port, method, rawPath, body = null, headers = {}) {
  return new Promise((resolve, reject) => {
    const data = body !== null ? JSON.stringify(body) : null;
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        method,
        path: rawPath,
        headers: {
          ...(data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {}),
          ...headers,
        },
      },
      (res) => {
        let raw = '';
        res.on('data', (c) => { raw += c; });
        res.on('end', () => {
          let json = null;
          try { json = JSON.parse(raw); } catch {}
          resolve({ status: res.statusCode, headers: res.headers, raw, json });
        });
      }
    );
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

describe('Server Anti-Cheat API, Devvit Hooks & Static Security', () => {
  it('never leaks solution in /api/init, blocks future UTC dates, and gives single-mirror hints', async () => {
    const server = createAppServer();
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const { port } = server.address();
    try {
      const today = todayUtcDateStr();
      const init = await reqHttp(port, 'GET', `/api/init?date=${today}&stage=prism`);
      assert.equal(init.status, 200);
      assert.equal(init.json.puzzle.size, 6);
      assert.equal('solution' in init.json.puzzle, false, 'solution leaked in /api/init!');
      assert.equal(init.raw.includes('"solution"'), false);

      const tomorrow = shiftUtcDate(today, 1);
      const fut = await reqHttp(port, 'GET', `/api/init?date=${tomorrow}&stage=lens`);
      assert.equal(fut.status, 400);
      assert.equal(fut.json.error, 'future_date_locked');

      const hint = await reqHttp(port, 'POST', '/api/hint', { date: today, stage: 'prism', mirrors: [] });
      assert.equal(hint.status, 200);
      assert.equal(hint.json.hasHint, true);
      assert.ok(hint.json.mirror.type === '/' || hint.json.mirror.type === '\\');
      assert.equal('solution' in hint.json, false);
    } finally {
      server.closeAllConnections?.();
      await new Promise((r) => server.close(r));
    }
  });

  it('rejects bogus submissions, verifies real ray-trace solves, and updates leaderboard & streaks', async () => {
    const server = createAppServer();
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const { port } = server.address();
    try {
      const today = todayUtcDateStr();
      const full = generateDailyPuzzle(today, 'lens');

      // Empty mirrors rejected as unsolved
      const bad = await reqHttp(port, 'POST', '/api/submit', { date: today, stage: 'lens', mirrors: [] });
      assert.equal(bad.status, 200);
      assert.equal(bad.json.verified, false);

      // Mirror placed on emitter rejected with 400
      const cheat = await reqHttp(port, 'POST', '/api/submit', {
        date: today,
        stage: 'lens',
        mirrors: [{ r: full.emitter.r, c: full.emitter.c, type: '/' }],
      });
      assert.equal(cheat.status, 400);

      // True optimal solution accepted -> Rank S + streak=1 + leaderboard entry
      const ok = await reqHttp(
        port,
        'POST',
        '/api/submit',
        { date: today, stage: 'lens', mirrors: full.solution, elapsedSec: 18 },
        { 'x-prismbeam-user': 'prism_ace' }
      );
      assert.equal(ok.status, 200);
      assert.equal(ok.json.verified, true);
      assert.equal(ok.json.rank, 'S');
      assert.equal(ok.json.pureOptics, true);
      assert.equal(ok.json.player.streak, 1);

      const lb = await reqHttp(port, 'GET', `/api/leaderboard?date=${today}&stage=lens`);
      assert.equal(lb.status, 200);
      assert.equal(lb.json.entries[0].username, 'prism_ace');
      assert.equal(lb.json.distribution.S, 1);

      const arch = await reqHttp(port, 'GET', '/api/archive', null, { 'x-prismbeam-user': 'prism_ace' });
      assert.equal(arch.status, 200);
      assert.equal(arch.json.days.length, 14);
      assert.equal(arch.json.days[0].clearedCount, 1);
    } finally {
      server.closeAllConnections?.();
      await new Promise((r) => server.close(r));
    }
  });

  it('validates custom community PB1 puzzle proofs and Devvit internal menu/trigger/cron hooks', async () => {
    const server = createAppServer();
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const { port } = server.address();
    try {
      const board = {
        size: 6,
        emitter: { r: 1, c: 0, dir: 'E' },
        target: { r: 4, c: 5 },
        crystals: [{ r: 1, c: 2 }, { r: 3, c: 3 }, { r: 4, c: 4 }],
        walls: [{ r: 2, c: 1 }, { r: 3, c: 2 }, { r: 2, c: 4 }],
        bombs: [{ r: 1, c: 5 }, { r: 5, c: 3 }],
      };
      const badProof = await reqHttp(port, 'POST', '/api/custom-post', {
        title: 'Broken',
        board,
        proofMirrors: [{ r: 1, c: 1, type: '/' }],
      });
      assert.equal(badProof.status, 400);

      const goodProof = await reqHttp(port, 'POST', '/api/custom-post', {
        title: 'Diamond Corridor',
        board,
        proofMirrors: [{ r: 1, c: 3, type: '\\' }, { r: 4, c: 3, type: '\\' }],
      });
      assert.equal(goodProof.status, 201);
      assert.ok(goodProof.json.code.startsWith('PB1.6.'));

      for (const hook of [
        '/internal/menu/post-create',
        '/internal/triggers/on-app-install',
        '/internal/cron/daily-post',
      ]) {
        const h = await reqHttp(port, 'POST', hook, {});
        assert.equal(h.status, 200, `Hook ${hook} failed`);
        assert.equal(h.json.ok, true);
      }
    } finally {
      server.closeAllConnections?.();
      await new Promise((r) => server.close(r));
    }
  });

  it('enforces static allowlist security, relative GitHub Pages paths, and valid devvit.json v1 config', async () => {
    const server = createAppServer();
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const { port } = server.address();
    try {
      for (const p of ['/', '/styles.css', '/app.js', '/optics-engine.js', '/audio.js']) {
        const r = await reqHttp(port, 'GET', p);
        assert.equal(r.status, 200, `Expected 200 for ${p}`);
        assert.equal(r.headers['x-content-type-options'], 'nosniff');
      }
      for (const blocked of ['/../package.json', '/%2e%2e/server.mjs', '/.git/config', '/server.mjs', '/devvit.json', '/src/server/core.mjs', '/app.js\\..']) {
        const r = await reqHttp(port, 'GET', blocked);
        assert.equal(r.status, 403, `Expected 403 for ${blocked}, got ${r.status}`);
      }
      const badUri = await reqHttp(port, 'GET', '/%E0%A4%A');
      assert.equal(badUri.status, 400);
      const badMethod = await reqHttp(port, 'POST', '/index.html');
      assert.equal(badMethod.status, 405);
    } finally {
      server.closeAllConnections?.();
      await new Promise((r) => server.close(r));
    }

    assert.equal(fs.existsSync(path.join(ROOT, 'public', '.nojekyll')), true);
    const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
    assert.equal([...html.matchAll(/(?:href|src)=["']\/(?!\/)[^"']*["']/gi)].length, 0);
    assert.equal([...html.matchAll(/https?:\/\/(?:cdn|unpkg|fonts\.googleapis|cdnjs)/gi)].length, 0);

    const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'devvit.json'), 'utf8'));
    assert.equal(cfg.$schema, 'https://developers.reddit.com/schema/config-file.v1.json');
    assert.equal(cfg.name, 'prismbeam');
    assert.equal(cfg.post.dir, 'public');
    assert.equal(fs.existsSync(path.join(ROOT, cfg.post.dir, cfg.post.entrypoints.default.entry)), true);
    assert.equal(fs.existsSync(path.join(ROOT, cfg.server.dir, cfg.server.entry)), true);
    assert.equal(cfg.permissions.redis, true);
    assert.equal(cfg.scheduler.tasks['daily-prismbeam-post'].cron, '0 0 * * *');
  });
});
