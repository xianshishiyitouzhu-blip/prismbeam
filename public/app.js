/**
 * PrismBeam — Interactive Browser & Reddit Devvit Web Client (Pure ESM, Zero CDN)
 * - Uses authoritative server-side `/api/*` endpoints when running inside Devvit Web or localhost Node.
 * - Falls back seamlessly to deterministic client-side engine + localStorage on static GitHub Pages.
 * - Escapes every dynamic HTML interpolation via `esc()`.
 */

import {
  FLAIR_LADDER,
  STAGES,
  buildShareCard,
  cellKey,
  decodeCustomCode,
  encodeCustomCode,
  generateDailyPuzzle,
  getFlairForStreak,
  scoreCompletion,
  shiftUtcDate,
  todayUtcDateStr,
  traceBeam,
} from './optics-engine.js';
import { OpticsAudio } from './audio.js';

function esc(v) {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const el = (id) => document.getElementById(id);
const audio = new OpticsAudio();
const STORAGE_KEY = 'prismbeam_local_profile_v1';

// Detect live API backend (Devvit Web or local Node server); avoid console 404s on static github.io
const HAS_BACKEND =
  typeof window !== 'undefined' &&
  (/^(localhost|127\.0\.0\.1)$/.test(window.location.hostname) ||
    /\.(devvit\.net|reddit\.com)$/i.test(window.location.hostname));

function apiUrl(route) {
  return `${window.location.origin}/${route}`;
}

async function apiFetch(route, opts = {}) {
  if (!HAS_BACKEND) return null;
  try {
    const res = await fetch(apiUrl(route), {
      headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
      ...opts,
    });
    const ct = res.headers.get('content-type') || '';
    if (!ct.includes('application/json')) return null;
    const data = await res.json();
    return { ok: res.ok, status: res.status, data };
  } catch {
    return null;
  }
}

function loadLocalProfile() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return JSON.parse(raw);
  } catch {}
  return {
    username: 'u_optician',
    streak: 0,
    bestStreak: 0,
    lastSolvedDate: null,
    totalSolved: 0,
    totalScore: 0,
    completions: {},
    customPosts: [],
  };
}

function saveLocalProfile(p) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(p));
  } catch {}
}

// App State
const state = {
  today: todayUtcDateStr(),
  date: todayUtcDateStr(),
  stageId: 'lens',
  mode: 'daily', // 'daily' | 'custom'
  customCode: null,
  puzzle: null,
  stages: [],
  player: { username: 'u_optician', streak: 0, bestStreak: 0, totalSolved: 0, totalScore: 0, flair: getFlairForStreak(0) },
  mirrors: new Map(),
  history: [],
  cursor: { r: 0, c: 0 },
  bombHits: 0,
  hintsUsed: 0,
  startMs: Date.now(),
  elapsedSec: 0,
  lastLitCount: 0,
  lastSolved: false,
  verifiedResult: null,
  timerId: null,
  backendActive: HAS_BACKEND,
};

// Builder State (6x6 verified Par-2 starter template)
const builder = {
  size: 6,
  tool: 'mirror',
  emitter: { r: 1, c: 0, dir: 'E' },
  target: { r: 4, c: 5 },
  crystals: [{ r: 1, c: 2 }, { r: 3, c: 3 }, { r: 4, c: 4 }],
  walls: [{ r: 2, c: 1 }, { r: 3, c: 2 }, { r: 2, c: 4 }],
  bombs: [{ r: 1, c: 5 }, { r: 5, c: 3 }],
  mirrors: new Map([['1,3', '\\'], ['4,3', '\\']]),
};

function startTimer() {
  if (state.timerId) clearInterval(state.timerId);
  state.startMs = Date.now();
  state.elapsedSec = 0;
  state.timerId = setInterval(() => {
    if (!state.verifiedResult) {
      state.elapsedSec = Math.floor((Date.now() - state.startMs) / 1000);
      const tEl = document.getElementById('hud-time');
      if (tEl) tEl.textContent = formatTime(state.elapsedSec);
    }
  }, 500);
}

function formatTime(sec) {
  const m = Math.floor(sec / 60);
  const s = String(sec % 60).padStart(2, '0');
  return `${m}:${s}`;
}

async function loadPuzzle({ date = state.date, stageId = state.stageId, customCode = null } = {}) {
  state.verifiedResult = null;
  state.mirrors = new Map();
  state.history = [];
  state.bombHits = 0;
  state.hintsUsed = 0;
  state.lastLitCount = 0;
  state.lastSolved = false;
  el('result-card-wrap').style.display = 'none';

  const qs = customCode
    ? `api/init?code=${encodeURIComponent(customCode)}`
    : `api/init?date=${encodeURIComponent(date)}&stage=${encodeURIComponent(stageId)}`;
  const resp = await apiFetch(qs);

  if (resp && resp.ok && resp.data?.puzzle) {
    state.backendActive = true;
    state.mode = resp.data.mode;
    state.today = resp.data.today;
    state.date = resp.data.date;
    state.puzzle = resp.data.puzzle;
    state.stageId = customCode ? 'custom' : stageId;
    state.customCode = customCode;
    state.stages = resp.data.stages || [];
    state.player = resp.data.player;
  } else {
    state.backendActive = false;
    const local = loadLocalProfile();
    state.today = todayUtcDateStr();
    state.date = date <= state.today ? date : state.today;
    state.mode = customCode ? 'custom' : 'daily';
    state.customCode = customCode;
    if (customCode) {
      state.puzzle = decodeCustomCode(customCode);
      state.stageId = 'custom';
    } else {
      const full = generateDailyPuzzle(state.date, stageId);
      const { solution, ...pub } = full;
      void solution;
      state.puzzle = pub;
      state.stageId = stageId;
    }
    state.stages = STAGES.map((s) => {
      const done = local.completions[`${state.date}:${s.id}`] || null;
      return { id: s.id, label: s.label, size: s.size, completed: Boolean(done), result: done };
    });
    state.player = {
      username: local.username,
      streak: local.streak,
      bestStreak: local.bestStreak,
      totalSolved: local.totalSolved,
      totalScore: local.totalScore,
      flair: getFlairForStreak(local.streak),
    };
  }

  state.cursor = { r: Math.floor(state.puzzle.size / 2), c: Math.floor(state.puzzle.size / 2) };
  startTimer();
  renderHeader();
  renderPlay();
}

function renderHeader() {
  const p = state.puzzle;
  el('hdr-puzzle-num').textContent = state.mode === 'custom' ? 'LAB' : `#${p.puzzleNumber}`;
  el('hdr-subtitle').textContent = state.backendActive
    ? 'Daily Laser-Mirror Optics • Server-Verified API'
    : 'Daily Laser-Mirror Optics • Standalone Edition';
  const fl = state.player.flair || getFlairForStreak(state.player.streak);
  el('badge-flair').textContent = `${fl.icon} ${fl.badge} • ${state.player.streak}d`;
  el('badge-mode').textContent = state.mode === 'custom' ? 'Community PB1' : state.date;
}

function renderOpticsSvg(svgEl, board, mirrorMap, { onCellClick, onCellRightClick, cursor = null, showExitHint = true } = {}) {
  const size = board.size;
  const pad = 18;
  const inner = 500 - pad * 2;
  const cell = inner / size;
  const cx = (c) => pad + (c + 0.5) * cell;
  const cy = (r) => pad + (r + 0.5) * cell;

  const trace = traceBeam(board, mirrorMap);
  const litSet = new Set(trace.litCrystals);
  const wallSet = new Set((board.walls || []).map((w) => cellKey(w.r, w.c)));
  const bombSet = new Set((board.bombs || []).map((b) => cellKey(b.r, b.c)));
  const crySet = new Set((board.crystals || []).map((x) => cellKey(x.r, x.c)));
  const emKey = cellKey(board.emitter.r, board.emitter.c);
  const tgKey = cellKey(board.target.r, board.target.c);

  const beamColor = trace.solved ? 'var(--solved)' : trace.hitBomb ? 'var(--danger)' : 'var(--beam)';
  const cellsHtml = [];

  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const k = cellKey(r, c);
      const x = pad + c * cell;
      const y = pad + r * cell;
      const locked = wallSet.has(k) || bombSet.has(k) || crySet.has(k) || k === emKey || k === tgKey;
      const isCur = cursor && cursor.r === r && cursor.c === c;
      cellsHtml.push(
        `<rect class="board-cell ${locked ? 'locked' : ''}" data-r="${r}" data-c="${c}"
               x="${(x + 2).toFixed(1)}" y="${(y + 2).toFixed(1)}"
               width="${(cell - 4).toFixed(1)}" height="${(cell - 4).toFixed(1)}" rx="8"
               fill="${wallSet.has(k) ? 'var(--wall)' : 'var(--tile)'}"
               stroke="${isCur ? 'var(--crystal)' : wallSet.has(k) ? 'var(--wall-stroke)' : 'var(--border)'}"
               stroke-width="${isCur ? '2.4' : '1.2'}" />`
      );
      if (wallSet.has(k)) {
        cellsHtml.push(
          `<line x1="${(x + 12).toFixed(1)}" y1="${(y + 12).toFixed(1)}" x2="${(x + cell - 12).toFixed(1)}" y2="${(y + cell - 12).toFixed(1)}" stroke="var(--wall-stroke)" stroke-width="2" opacity="0.55" pointer-events="none"/>
           <line x1="${(x + cell - 12).toFixed(1)}" y1="${(y + 12).toFixed(1)}" x2="${(x + 12).toFixed(1)}" y2="${(y + cell - 12).toFixed(1)}" stroke="var(--wall-stroke)" stroke-width="2" opacity="0.55" pointer-events="none"/>`
        );
      }
    }
  }

  // Beam polyline segments
  const beamHtml = trace.segments
    .map((seg) => {
      const x1 = cx(seg.c1).toFixed(1);
      const y1 = cy(seg.r1).toFixed(1);
      const x2 = cx(seg.c2).toFixed(1);
      const y2 = cy(seg.r2).toFixed(1);
      return `
        <line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${beamColor}" stroke-width="9" opacity="0.22" stroke-linecap="round" filter="url(#beamGlow)" pointer-events="none"/>
        <line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${beamColor}" stroke-width="4" stroke-linecap="round" pointer-events="none"/>
        <line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="var(--beam-core)" stroke-width="1.8" class="beam-flow" stroke-linecap="round" pointer-events="none"/>
      `;
    })
    .join('');

  // Mirrors
  const mirrorHtml = [];
  for (const [k, type] of mirrorMap.entries()) {
    const [r, c] = k.split(',').map(Number);
    const mx = cx(c);
    const my = cy(r);
    const h = cell * 0.31;
    const [x1, y1, x2, y2] =
      type === '/' ? [mx - h, my + h, mx + h, my - h] : [mx - h, my - h, mx + h, my + h];
    mirrorHtml.push(`
      <line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}"
            stroke="var(--mirror-edge)" stroke-width="10" stroke-linecap="round" opacity="0.45" pointer-events="none" />
      <line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}"
            stroke="var(--mirror)" stroke-width="5" stroke-linecap="round" pointer-events="none" />
      <circle cx="${mx.toFixed(1)}" cy="${my.toFixed(1)}" r="3.2" fill="var(--beam)" pointer-events="none" />
    `);
  }

  // Crystals
  const crystalHtml = (board.crystals || [])
    .map((cr) => {
      const k = cellKey(cr.r, cr.c);
      const lit = litSet.has(k);
      const x = cx(cr.c);
      const y = cy(cr.r);
      const rad = cell * 0.24;
      const pts = `${x},${y - rad} ${x + rad},${y} ${x},${y + rad} ${x - rad},${y}`;
      return `
        ${lit ? `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(rad * 1.45).toFixed(1)}" fill="var(--crystal-lit)" opacity="0.28" filter="url(#beamGlow)" pointer-events="none"/>` : ''}
        <polygon points="${pts}" fill="${lit ? 'var(--crystal-lit)' : 'rgba(56,189,248,0.22)'}"
                 stroke="var(--crystal)" stroke-width="2.5" pointer-events="none" />
      `;
    })
    .join('');

  // Bombs
  const bombHtml = (board.bombs || [])
    .map((bm) => {
      const hit = trace.bombAt && trace.bombAt.r === bm.r && trace.bombAt.c === bm.c;
      const x = cx(bm.c);
      const y = cy(bm.r);
      const rad = cell * 0.21;
      return `
        ${hit ? `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(rad * 1.9).toFixed(1)}" fill="var(--danger)" opacity="0.4" pointer-events="none"/>` : ''}
        <circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${rad.toFixed(1)}" fill="${hit ? '#ef4444' : '#3b151a'}" stroke="var(--danger)" stroke-width="2.2" pointer-events="none"/>
        <text x="${x.toFixed(1)}" y="${(y + 5).toFixed(1)}" text-anchor="middle" fill="#fecaca" font-size="${Math.round(cell * 0.26)}" font-weight="bold" pointer-events="none">✕</text>
      `;
    })
    .join('');

  // Emitter
  const ex = cx(board.emitter.c);
  const ey = cy(board.emitter.r);
  const er = cell * 0.28;
  const rot = { E: 0, S: 90, W: 180, N: 270 }[board.emitter.dir] || 0;
  const emitterHtml = `
    <g transform="translate(${ex.toFixed(1)},${ey.toFixed(1)}) rotate(${rot})" pointer-events="none">
      <circle r="${er.toFixed(1)}" fill="#261c07" stroke="var(--beam)" stroke-width="2.6" />
      <polygon points="${-er * 0.35},${-er * 0.45} ${er * 0.62},0 ${-er * 0.35},${er * 0.45}" fill="var(--beam)" />
    </g>
  `;

  // Target
  const tx = cx(board.target.c);
  const ty = cy(board.target.r);
  const tr = cell * 0.28;
  const targetHtml = `
    <g pointer-events="none">
      ${trace.hitTarget ? `<circle cx="${tx.toFixed(1)}" cy="${ty.toFixed(1)}" r="${(tr * 1.5).toFixed(1)}" fill="var(--solved)" opacity="0.3" filter="url(#beamGlow)" />` : ''}
      <circle cx="${tx.toFixed(1)}" cy="${ty.toFixed(1)}" r="${tr.toFixed(1)}" fill="${trace.hitTarget ? 'rgba(16,185,129,0.28)' : 'rgba(16,185,129,0.08)'}" stroke="var(--solved)" stroke-width="2.8" />
      <circle cx="${tx.toFixed(1)}" cy="${ty.toFixed(1)}" r="${(tr * 0.45).toFixed(1)}" fill="var(--solved)" />
    </g>
  `;

  void showExitHint;
  svgEl.innerHTML = `
    <defs>
      <filter id="beamGlow" x="-40%" y="-40%" width="180%" height="180%">
        <feGaussianBlur stdDeviation="4" result="blur" />
        <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
      </filter>
    </defs>
    ${cellsHtml.join('')}
    ${beamHtml}
    ${crystalHtml}
    ${bombHtml}
    ${mirrorHtml.join('')}
    ${emitterHtml}
    ${targetHtml}
  `;

  svgEl.querySelectorAll('.board-cell').forEach((rect) => {
    rect.addEventListener('click', () => {
      const r = Number(rect.getAttribute('data-r'));
      const c = Number(rect.getAttribute('data-c'));
      onCellClick(r, c);
    });
    rect.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const r = Number(rect.getAttribute('data-r'));
      const c = Number(rect.getAttribute('data-c'));
      if (onCellRightClick) onCellRightClick(r, c);
    });
  });

  return trace;
}

function isFixedCell(board, r, c) {
  const k = cellKey(r, c);
  if (k === cellKey(board.emitter.r, board.emitter.c)) return true;
  if (k === cellKey(board.target.r, board.target.c)) return true;
  if ((board.crystals || []).some((x) => cellKey(x.r, x.c) === k)) return true;
  if ((board.walls || []).some((x) => cellKey(x.r, x.c) === k)) return true;
  if ((board.bombs || []).some((x) => cellKey(x.r, x.c) === k)) return true;
  return false;
}

function cycleMirror(r, c, reverse = false) {
  if (!state.puzzle || state.verifiedResult) return;
  if (isFixedCell(state.puzzle, r, c)) return;
  const k = cellKey(r, c);
  const prev = state.mirrors.get(k) || '';
  const order = reverse ? ['', '\\', '/'] : ['', '/', '\\'];
  const next = order[(order.indexOf(prev) + 1) % order.length];

  if (next && !prev && state.mirrors.size >= state.puzzle.maxMirrors) {
    const sb = el('play-status');
    sb.className = 'status-banner bad';
    sb.textContent = `Mirror budget reached (${state.puzzle.maxMirrors} max). Remove or reposition an existing mirror.`;
    return;
  }

  state.history.push({ k, prev });
  if (next) state.mirrors.set(k, next);
  else state.mirrors.delete(k);
  state.cursor = { r, c };

  const trace = traceBeam(state.puzzle, state.mirrors);
  if (trace.hitBomb) {
    state.bombHits += 1;
    audio.playBombWarn();
  } else if (trace.solved && !state.lastSolved) {
    audio.playSolvedFanfare();
  } else if (trace.litCount > state.lastLitCount) {
    audio.playCrystalChime(trace.litCount);
  } else {
    audio.playMirrorClick(!next);
  }
  state.lastLitCount = trace.litCount;
  state.lastSolved = trace.solved;

  renderPlay();
}

function renderPlay() {
  const p = state.puzzle;
  if (!p) return;

  el('stage-strip').innerHTML = STAGES.map((st) => {
    const info = state.stages.find((x) => x.id === st.id);
    const active = state.mode === 'daily' && state.stageId === st.id;
    const cleared = info?.completed;
    return `<button class="stage-pill ${active ? 'active' : ''} ${cleared ? 'cleared' : ''}" data-stage="${esc(st.id)}">
      ${esc(st.label)}
      <span class="sub">${cleared ? `✓ Rank ${esc(info.result.rank)} (${esc(info.result.score)})` : 'Unsolved'}</span>
    </button>`;
  }).join('');

  el('stage-strip').querySelectorAll('.stage-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      loadPuzzle({ date: state.date, stageId: btn.getAttribute('data-stage') });
    });
  });

  const trace = renderOpticsSvg(el('game-svg'), p, state.mirrors, {
    onCellClick: (r, c) => cycleMirror(r, c, false),
    onCellRightClick: (r, c) => cycleMirror(r, c, true),
    cursor: state.cursor,
  });

  const mirrorCls = trace.usedMirrors <= p.par ? 'good' : trace.usedMirrors <= p.par + 1 ? 'warn' : 'bad';
  const cryCls = trace.litCount === trace.totalCrystals ? 'good' : '';
  el('hud-row').innerHTML = `
    <div class="hud-cell ${mirrorCls}"><div class="k">Mirrors / Par</div><div class="v">${esc(trace.usedMirrors)} / ${esc(p.par)}</div></div>
    <div class="hud-cell ${cryCls}"><div class="k">Crystals</div><div class="v">${esc(trace.litCount)} / ${esc(trace.totalCrystals)}</div></div>
    <div class="hud-cell ${state.bombHits > 0 ? 'bad' : 'good'}"><div class="k">Bomb Touches</div><div class="v">${esc(state.bombHits)}</div></div>
    <div class="hud-cell"><div class="k">Time</div><div class="v" id="hud-time">${esc(formatTime(state.elapsedSec))}</div></div>
  `;

  el('side-title').textContent = state.mode === 'custom' ? p.stageLabel : `How to Play • ${p.stageLabel}`;
  el('side-date').textContent = state.mode === 'custom' ? `Par ${p.par}` : state.date;

  el('btn-undo').disabled = state.history.length === 0 || Boolean(state.verifiedResult);
  el('btn-clear').disabled = state.mirrors.size === 0 || Boolean(state.verifiedResult);
  el('btn-hint').disabled = state.mode === 'custom' || Boolean(state.verifiedResult);
  el('btn-submit').disabled = !trace.solved || Boolean(state.verifiedResult);

  const sb = el('play-status');
  if (state.verifiedResult) {
    sb.className = 'status-banner ok';
    sb.textContent = `VERIFIED! Rank ${state.verifiedResult.rank}${state.verifiedResult.pureOptics ? ' ✨ Pure Optics' : ''} • ${state.verifiedResult.score} pts • ${state.verifiedResult.usedMirrors}/${state.verifiedResult.par} par mirrors.`;
  } else if (trace.hitBomb) {
    sb.className = 'status-banner bad';
    sb.textContent = `Volatile bomb hit at (${trace.bombAt.r}, ${trace.bombAt.c})! Deflect the beam around it.`;
  } else if (trace.solved) {
    sb.className = 'status-banner ok';
    sb.textContent = `All ${trace.totalCrystals} crystals ignited & receiver locked! Click "Verify & Lock In" to claim your score.`;
  } else if (trace.hitTarget) {
    sb.className = 'status-banner gold';
    sb.textContent = `Receiver reached, but light all crystals first (${trace.litCount}/${trace.totalCrystals}).`;
  } else {
    sb.className = 'status-banner';
    sb.textContent = `Click empty cells to toggle / and \\ mirrors • Right-click reverses • Budget: ${p.maxMirrors} max (${p.par} par).`;
  }
}

function mirrorArray() {
  return [...state.mirrors.entries()].map(([k, type]) => {
    const [r, c] = k.split(',').map(Number);
    return { r, c, type };
  });
}

async function submitSolution() {
  const p = state.puzzle;
  const mirrors = mirrorArray();
  const payload = {
    date: state.date,
    stage: state.stageId,
    customCode: state.customCode,
    mirrors,
    bombHits: state.bombHits,
    hintsUsed: state.hintsUsed,
    elapsedSec: Math.max(1, state.elapsedSec),
  };

  let res = null;
  const resp = await apiFetch('api/submit', { method: 'POST', body: JSON.stringify(payload) });
  if (resp && resp.ok && resp.data?.verified) {
    res = resp.data;
    state.player = res.player;
  } else if (!HAS_BACKEND) {
    const tr = traceBeam(p, mirrors);
    if (!tr.solved) return;
    const scored = scoreCompletion({
      stageId: state.mode === 'custom' ? 'prism' : p.stageId,
      usedMirrors: mirrors.length,
      par: p.par,
      bombHits: state.bombHits,
      hintsUsed: state.hintsUsed,
      elapsedSec: Math.max(1, state.elapsedSec),
    });
    const local = loadLocalProfile();
    if (state.mode === 'daily') {
      const ck = `${state.date}:${p.stageId}`;
      const prev = local.completions[ck];
      if (!prev) local.totalSolved += 1;
      if (!prev || scored.score > prev.score) {
        local.totalScore += scored.score - (prev?.score || 0);
        local.completions[ck] = { ...scored, usedMirrors: mirrors.length, par: p.par };
      }
      if (state.date === state.today && local.lastSolvedDate !== state.date) {
        const yest = shiftUtcDate(state.date, -1);
        local.streak = local.lastSolvedDate === yest ? local.streak + 1 : 1;
        local.bestStreak = Math.max(local.bestStreak, local.streak);
        local.lastSolvedDate = state.date;
      }
      saveLocalProfile(local);
    }
    state.player = { ...local, flair: getFlairForStreak(local.streak) };
    res = {
      verified: true,
      ...scored,
      usedMirrors: mirrors.length,
      par: p.par,
      shareCard: buildShareCard({
        puzzle: p,
        usedMirrors: mirrors.length,
        rank: scored.rank,
        score: scored.score,
        streak: local.streak,
        bombHits: state.bombHits,
        hintsUsed: state.hintsUsed,
        elapsedSec: Math.max(1, state.elapsedSec),
      }),
    };
  } else {
    el('play-status').className = 'status-banner bad';
    el('play-status').textContent = resp?.data?.message || resp?.data?.error || 'Verification rejected.';
    return;
  }

  state.verifiedResult = res;
  if (state.mode === 'daily') {
    const slot = state.stages.find((s) => s.id === state.stageId);
    if (slot) {
      slot.completed = true;
      slot.result = { rank: res.rank, score: res.score };
    }
  }

  el('result-card-wrap').style.display = 'block';
  el('result-headline').textContent = res.pureOptics ? '✨ Pure Optics!' : 'Beam Verified!';
  el('result-rank-badge').textContent = `RANK ${res.rank} • ${res.score} PTS`;
  el('share-preview').textContent = res.shareCard;

  const idx = STAGES.findIndex((s) => s.id === state.stageId);
  el('btn-next-stage').style.display = state.mode === 'daily' && idx >= 0 && idx < STAGES.length - 1 ? 'inline-block' : 'none';

  audio.playSolvedFanfare();
  renderHeader();
  renderPlay();
}

async function requestHint() {
  if (state.mode === 'custom' || state.verifiedResult) return;
  let hintMirror = null;
  const resp = await apiFetch('api/hint', {
    method: 'POST',
    body: JSON.stringify({ date: state.date, stage: state.stageId, mirrors: mirrorArray() }),
  });
  if (resp && resp.ok && resp.data?.hasHint) {
    hintMirror = resp.data.mirror;
  } else if (!HAS_BACKEND) {
    const full = generateDailyPuzzle(state.date, state.stageId);
    hintMirror = full.solution.find((m) => state.mirrors.get(cellKey(m.r, m.c)) !== m.type) || null;
  }
  if (!hintMirror) {
    el('play-status').className = 'status-banner gold';
    el('play-status').textContent = 'All optimal solution mirrors are already aligned!';
    return;
  }
  const k = cellKey(hintMirror.r, hintMirror.c);
  state.history.push({ k, prev: state.mirrors.get(k) || '' });
  state.mirrors.set(k, hintMirror.type);
  state.hintsUsed += 1;
  audio.playCrystalChime(2);
  renderPlay();
}

async function renderLeaderboard() {
  el('lb-date').textContent = state.date;
  let entries = [];
  let dist = { S: 0, A: 0, B: 0, C: 0 };

  const resp = await apiFetch(`api/leaderboard?date=${encodeURIComponent(state.date)}&stage=${encodeURIComponent(state.stageId === 'custom' ? 'prism' : state.stageId)}`);
  if (resp && resp.ok) {
    entries = resp.data.entries || [];
    dist = resp.data.distribution || dist;
  } else {
    const local = loadLocalProfile();
    const myDay = STAGES.reduce((a, s) => a + (local.completions[`${state.date}:${s.id}`]?.score || 0), 0);
    if (myDay > 0) entries.push({ rank: 1, username: local.username, score: myDay });
    for (const s of STAGES) {
      const r = local.completions[`${state.date}:${s.id}`]?.rank;
      if (r && dist[r] !== undefined) dist[r] += 1;
    }
  }

  el('lb-table').innerHTML = entries.length
    ? `<thead><tr><th>#</th><th>Redditor</th><th>Daily Total</th></tr></thead>
       <tbody>${entries.map((e) => `<tr><td>${esc(e.rank)}</td><td>u/${esc(e.username)}</td><td><strong>${esc(e.score)} pts</strong></td></tr>`).join('')}</tbody>`
    : `<tbody><tr><td style="color:var(--muted);padding:18px 8px;">No verified solves recorded yet for ${esc(state.date)}. Lock in a daily beam to take #1!</td></tr></tbody>`;

  const maxD = Math.max(1, dist.S, dist.A, dist.B, dist.C);
  const colors = { S: '#10b981', A: '#38bdf8', B: '#fbbf24', C: '#94a3b8' };
  el('lb-dist').innerHTML = ['S', 'A', 'B', 'C']
    .map(
      (rk) => `<div class="dist-bar">
        <strong style="width:52px;">Rank ${rk}</strong>
        <div class="dist-track"><div class="dist-fill" style="width:${((dist[rk] / maxD) * 100).toFixed(1)}%;background:${colors[rk]};"></div></div>
        <span style="width:28px;text-align:right;">${esc(dist[rk])}</span>
      </div>`
    )
    .join('');

  el('flair-list').innerHTML = FLAIR_LADDER.map((t) => {
    const unlocked = state.player.streak >= t.minStreak;
    return `<div style="display:flex;justify-content:space-between;padding:7px 10px;border-bottom:1px solid var(--border);font-family:var(--mono);font-size:12px;">
      <span>${esc(t.icon)} <strong>${esc(t.badge)}</strong></span>
      <span style="color:${unlocked ? 'var(--solved)' : 'var(--muted)'};">${esc(t.minStreak)}d streak ${unlocked ? '✓' : ''}</span>
    </div>`;
  }).join('');
}

async function renderArchive() {
  let days = [];
  const resp = await apiFetch('api/archive');
  if (resp && resp.ok) {
    days = resp.data.days || [];
  } else {
    const local = loadLocalProfile();
    for (let i = 0; i < 14; i++) {
      const d = shiftUtcDate(state.today, -i);
      const stages = STAGES.map((s) => ({ id: s.id, rank: local.completions[`${d}:${s.id}`]?.rank || null }));
      days.push({ date: d, isToday: i === 0, stages, clearedCount: stages.filter((x) => x.rank).length });
    }
  }

  el('archive-grid').innerHTML = days
    .map(
      (d) => `<div class="archive-card ${d.isToday ? 'today' : ''}" data-date="${esc(d.date)}">
        <div style="display:flex;justify-content:space-between;font-family:var(--mono);font-size:12px;font-weight:700;">
          <span>${esc(d.date)}</span>
          <span style="color:var(--beam);">${d.isToday ? 'TODAY' : `${esc(d.clearedCount)}/3`}</span>
        </div>
        <div style="display:flex;gap:6px;margin-top:8px;">
          ${d.stages
            .map(
              (s) => `<span class="badge ${s.rank ? 'ok' : ''}" style="font-size:10.5px;padding:2px 7px;">${esc(s.id[0].toUpperCase())}: ${esc(s.rank || '·')}</span>`
            )
            .join('')}
        </div>
      </div>`
    )
    .join('');

  el('archive-grid').querySelectorAll('.archive-card').forEach((card) => {
    card.addEventListener('click', () => {
      switchView('play');
      loadPuzzle({ date: card.getAttribute('data-date'), stageId: 'lens' });
    });
  });
}

function builderClearAt(r, c) {
  const k = cellKey(r, c);
  builder.crystals = builder.crystals.filter((x) => cellKey(x.r, x.c) !== k);
  builder.walls = builder.walls.filter((x) => cellKey(x.r, x.c) !== k);
  builder.bombs = builder.bombs.filter((x) => cellKey(x.r, x.c) !== k);
  builder.mirrors.delete(k);
}

function handleBuilderClick(r, c, reverse = false) {
  const k = cellKey(r, c);
  const isEm = k === cellKey(builder.emitter.r, builder.emitter.c);
  const isTg = k === cellKey(builder.target.r, builder.target.c);
  const t = builder.tool;

  if (t === 'mirror') {
    if (isEm || isTg || isFixedCell(builder, r, c)) return;
    const prev = builder.mirrors.get(k) || '';
    const order = reverse ? ['', '\\', '/'] : ['', '/', '\\'];
    const next = order[(order.indexOf(prev) + 1) % order.length];
    if (next) builder.mirrors.set(k, next);
    else builder.mirrors.delete(k);
  } else if (t === 'emitter') {
    if (isTg) return;
    if (isEm) {
      const dirs = ['E', 'S', 'W', 'N'];
      builder.emitter.dir = dirs[(dirs.indexOf(builder.emitter.dir) + 1) % 4];
    } else {
      builderClearAt(r, c);
      builder.emitter = { r, c, dir: builder.emitter.dir };
    }
  } else if (t === 'target') {
    if (isEm) return;
    builderClearAt(r, c);
    builder.target = { r, c };
  } else if (t === 'erase') {
    if (!isEm && !isTg) builderClearAt(r, c);
  } else {
    if (isEm || isTg) return;
    const listName = t === 'crystal' ? 'crystals' : t === 'wall' ? 'walls' : 'bombs';
    const existed = builder[listName].some((x) => cellKey(x.r, x.c) === k);
    builderClearAt(r, c);
    if (!existed) builder[listName].push({ r, c });
  }
  renderBuilder();
}

function renderBuilder() {
  const trace = renderOpticsSvg(el('builder-svg'), builder, builder.mirrors, {
    onCellClick: (r, c) => handleBuilderClick(r, c, false),
    onCellRightClick: (r, c) => handleBuilderClick(r, c, true),
  });
  const ok = trace.solved && builder.mirrors.size >= 1;
  const badge = el('builder-badge');
  badge.className = `badge ${ok ? 'ok' : ''}`;
  badge.textContent = ok ? `✓ Verified (Par ${builder.mirrors.size})` : 'Unverified';

  const st = el('builder-status');
  const title = el('builder-title').value.trim() || 'Custom Lab';
  if (ok) {
    const code = encodeCustomCode({ ...builder, par: builder.mirrors.size }, title);
    el('builder-code').value = code;
    st.className = 'status-banner ok';
    st.textContent = `Valid proof! Beam hits ${trace.litCount}/${trace.totalCrystals} crystals & receiver in ${builder.mirrors.size} mirror(s).`;
  } else {
    el('builder-code').value = '';
    st.className = 'status-banner';
    st.textContent = trace.hitBomb
      ? 'Beam hits a bomb! Reroute with Proof Mirrors.'
      : builder.mirrors.size === 0 && trace.solved
        ? 'Add at least 1 mirror bounce (move target or add a wall) so it is a real puzzle!'
        : `Crystals lit: ${trace.litCount}/${trace.totalCrystals} • Receiver: ${trace.hitTarget ? 'YES' : 'NO'}.`;
  }
  el('btn-b-publish').disabled = !ok;
  el('btn-b-play').disabled = !ok;
  el('btn-b-copy').disabled = !ok;
}

function switchView(name) {
  document.querySelectorAll('.nav-btn').forEach((b) => b.classList.toggle('active', b.getAttribute('data-view') === name));
  document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${name}`));
  if (name === 'leaderboard') renderLeaderboard();
  if (name === 'archive') renderArchive();
  if (name === 'builder') renderBuilder();
}

function bindEvents() {
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.getAttribute('data-view')));
  });

  el('btn-audio').addEventListener('click', () => {
    audio.setMuted(!audio.muted);
    el('btn-audio').textContent = audio.muted ? '🔇 Muted' : '🔊 SFX';
  });

  el('btn-theme').addEventListener('click', () => {
    const isLight = document.documentElement.getAttribute('data-theme') === 'light';
    if (isLight) {
      document.documentElement.removeAttribute('data-theme');
      el('btn-theme').textContent = '☀ Light';
    } else {
      document.documentElement.setAttribute('data-theme', 'light');
      el('btn-theme').textContent = '☾ Dark';
    }
  });

  el('btn-undo').addEventListener('click', () => {
    const last = state.history.pop();
    if (!last) return;
    if (last.prev) state.mirrors.set(last.k, last.prev);
    else state.mirrors.delete(last.k);
    renderPlay();
  });

  el('btn-clear').addEventListener('click', () => {
    state.mirrors.clear();
    state.history = [];
    renderPlay();
  });

  el('btn-hint').addEventListener('click', requestHint);
  el('btn-submit').addEventListener('click', submitSolution);

  el('btn-copy-share').addEventListener('click', async () => {
    const txt = el('share-preview').textContent;
    try {
      await navigator.clipboard.writeText(txt);
      el('btn-copy-share').textContent = '✓ Copied!';
      setTimeout(() => { el('btn-copy-share').textContent = '📋 Copy Emoji Card'; }, 1500);
    } catch {}
  });

  el('btn-reddit-comment').addEventListener('click', async () => {
    const txt = el('share-preview').textContent;
    const resp = await apiFetch('api/share', { method: 'POST', body: JSON.stringify({ shareCard: txt }) });
    el('btn-reddit-comment').textContent = resp?.data?.postedToReddit ? '✓ Posted!' : '📋 Ready to Paste';
    setTimeout(() => { el('btn-reddit-comment').textContent = '💬 Post to Comments'; }, 1800);
  });

  el('btn-next-stage').addEventListener('click', () => {
    const idx = STAGES.findIndex((s) => s.id === state.stageId);
    if (idx >= 0 && idx < STAGES.length - 1) {
      loadPuzzle({ date: state.date, stageId: STAGES[idx + 1].id });
    }
  });

  el('btn-load-code').addEventListener('click', () => {
    const raw = el('input-load-code').value.trim();
    if (!raw) return;
    try {
      decodeCustomCode(raw);
      loadPuzzle({ customCode: raw });
    } catch (e) {
      el('play-status').className = 'status-banner bad';
      el('play-status').textContent = `Invalid PB1 code: ${e.message}`;
    }
  });

  // Keyboard support on grid SVG
  el('game-svg').addEventListener('keydown', (e) => {
    if (!state.puzzle) return;
    const max = state.puzzle.size - 1;
    if (e.key === 'ArrowUp') { state.cursor.r = Math.max(0, state.cursor.r - 1); e.preventDefault(); renderPlay(); }
    else if (e.key === 'ArrowDown') { state.cursor.r = Math.min(max, state.cursor.r + 1); e.preventDefault(); renderPlay(); }
    else if (e.key === 'ArrowLeft') { state.cursor.c = Math.max(0, state.cursor.c - 1); e.preventDefault(); renderPlay(); }
    else if (e.key === 'ArrowRight') { state.cursor.c = Math.min(max, state.cursor.c + 1); e.preventDefault(); renderPlay(); }
    else if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); cycleMirror(state.cursor.r, state.cursor.c, e.shiftKey); }
  });

  // Builder controls
  el('builder-tools').querySelectorAll('.tool-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      builder.tool = btn.getAttribute('data-tool');
      el('builder-tools').querySelectorAll('.tool-btn').forEach((x) => x.classList.toggle('active', x === btn));
    });
  });
  el('builder-title').addEventListener('input', renderBuilder);
  el('btn-b-clear-mirrors').addEventListener('click', () => { builder.mirrors.clear(); renderBuilder(); });
  el('btn-b-reset').addEventListener('click', () => {
    builder.emitter = { r: 1, c: 0, dir: 'E' };
    builder.target = { r: 4, c: 5 };
    builder.crystals = [{ r: 1, c: 2 }, { r: 3, c: 3 }, { r: 4, c: 4 }];
    builder.walls = [{ r: 2, c: 1 }, { r: 3, c: 2 }, { r: 2, c: 4 }];
    builder.bombs = [{ r: 1, c: 5 }, { r: 5, c: 3 }];
    builder.mirrors = new Map([['1,3', '\\'], ['4,3', '\\']]);
    el('builder-title').value = 'Diamond Corridor';
    renderBuilder();
  });
  el('btn-b-copy').addEventListener('click', async () => {
    const code = el('builder-code').value;
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      el('btn-b-copy').textContent = '✓ Copied!';
      setTimeout(() => { el('btn-b-copy').textContent = '📋 Copy Code'; }, 1400);
    } catch {}
  });
  el('btn-b-play').addEventListener('click', () => {
    const code = el('builder-code').value;
    if (!code) return;
    switchView('play');
    loadPuzzle({ customCode: code });
  });
  el('btn-b-publish').addEventListener('click', async () => {
    const proofMirrors = [...builder.mirrors.entries()].map(([k, type]) => {
      const [r, c] = k.split(',').map(Number);
      return { r, c, type };
    });
    const title = el('builder-title').value.trim() || 'Custom Lab';
    const resp = await apiFetch('api/custom-post', {
      method: 'POST',
      body: JSON.stringify({
        title,
        board: {
          size: builder.size,
          emitter: builder.emitter,
          target: builder.target,
          crystals: builder.crystals,
          walls: builder.walls,
          bombs: builder.bombs,
          par: proofMirrors.length,
        },
        proofMirrors,
      }),
    });
    if (resp && resp.ok) {
      el('builder-code').value = resp.data.code;
      el('builder-status').className = 'status-banner ok';
      el('builder-status').textContent = `Published & server-verified! Share code: ${resp.data.code}`;
    } else if (!HAS_BACKEND) {
      el('builder-status').className = 'status-banner ok';
      el('builder-status').textContent = `Verified locally! Copy the PB1 code below or paste ?code=... to share.`;
    }
  });
}

// Boot (support ?code=PB1... portable deep-link)
bindEvents();
const urlParams = new URLSearchParams(window.location.search);
const deepCode = urlParams.get('code');
if (deepCode) {
  try {
    decodeCustomCode(deepCode);
    loadPuzzle({ customCode: deepCode });
  } catch {
    loadPuzzle();
  }
} else {
  loadPuzzle();
}
