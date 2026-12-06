/**
 * PrismBeam — Shared Zero-Dependency Laser-Mirror Optics Engine (ESM)
 * Used identically by the browser client, local Node server, and Reddit Devvit Web backend.
 */

export const EPOCH_UTC = '2026-11-11'; // Day #1 reference anchor

export const STAGES = Object.freeze([
  { id: 'lens',        label: 'Lens 5×5',        size: 5, targetTurns: 3, minPar: 2, crystals: 2, walls: 2, bombs: 1, baseScore: 600 },
  { id: 'prism',       label: 'Prism 6×6',       size: 6, targetTurns: 4, minPar: 3, crystals: 3, walls: 3, bombs: 2, baseScore: 900 },
  { id: 'observatory', label: 'Observatory 7×7', size: 7, targetTurns: 5, minPar: 4, crystals: 4, walls: 4, bombs: 2, baseScore: 1250 },
]);

export const FLAIR_LADDER = Object.freeze([
  { minStreak: 1,  badge: 'Spark',          icon: '✦' },
  { minStreak: 3,  badge: 'Lens Crafter',   icon: '◇' },
  { minStreak: 7,  badge: 'Prism Weaver',   icon: '◈' },
  { minStreak: 14, badge: 'Beam Master',    icon: '☀' },
  { minStreak: 30, badge: 'Grand Optician', icon: '❖' },
]);

export const DIR_DELTA = Object.freeze({
  N: { dr: -1, dc: 0 },
  E: { dr: 0, dc: 1 },
  S: { dr: 1, dc: 0 },
  W: { dr: 0, dc: -1 },
});

export const REFLECT_SLASH = Object.freeze({ E: 'N', N: 'E', W: 'S', S: 'W' });     // '/'
export const REFLECT_BACK  = Object.freeze({ E: 'S', S: 'E', W: 'N', N: 'W' });     // '\'

export function cellKey(r, c) {
  return `${r},${c}`;
}

export function getFlairForStreak(streak) {
  const s = Number(streak) || 0;
  let best = { minStreak: 0, badge: 'Initiate', icon: '·' };
  for (const tier of FLAIR_LADDER) {
    if (s >= tier.minStreak) best = tier;
  }
  return best;
}

export function isValidDateStr(str) {
  if (typeof str !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(str)) return false;
  const d = new Date(`${str}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === str;
}

export function todayUtcDateStr(now = new Date()) {
  return new Date(now).toISOString().slice(0, 10);
}

export function shiftUtcDate(dateStr, deltaDays) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

export function getPuzzleNumber(dateStr) {
  const a = Date.parse(`${EPOCH_UTC}T00:00:00Z`);
  const b = Date.parse(`${dateStr}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 1;
  return Math.max(1, Math.round((b - a) / 86400000) + 1);
}

/** FNV-1a 32-bit hash for deterministic cross-platform seeding */
export function fnv1a32(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Mulberry32 deterministic PRNG */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function mirrorForTurn(dirIn, dirOut) {
  if (REFLECT_SLASH[dirIn] === dirOut) return '/';
  if (REFLECT_BACK[dirIn] === dirOut) return '\\';
  return null;
}

function perpDirs(dir) {
  return dir === 'N' || dir === 'S' ? ['E', 'W'] : ['N', 'S'];
}

function shuffleInPlace(arr, rng) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

/**
 * Exact ray-tracing physics with cycle detection.
 * @param {object} board - { size, emitter:{r,c,dir}, target:{r,c}, crystals:[{r,c}], walls:[{r,c}], bombs:[{r,c}] }
 * @param {Array<{r:number,c:number,type:'/'|'\\'}>|Map<string,string>} mirrorsInput
 */
export function traceBeam(board, mirrorsInput = []) {
  const size = board.size;
  const mirrorMap = new Map();
  if (mirrorsInput instanceof Map) {
    for (const [k, v] of mirrorsInput.entries()) {
      if (v === '/' || v === '\\') mirrorMap.set(k, v);
    }
  } else if (Array.isArray(mirrorsInput)) {
    for (const m of mirrorsInput) {
      if (m && (m.type === '/' || m.type === '\\') && Number.isInteger(m.r) && Number.isInteger(m.c)) {
        if (m.r >= 0 && m.r < size && m.c >= 0 && m.c < size) {
          mirrorMap.set(cellKey(m.r, m.c), m.type);
        }
      }
    }
  }

  const wallSet = new Set((board.walls || []).map((w) => cellKey(w.r, w.c)));
  const bombSet = new Set((board.bombs || []).map((b) => cellKey(b.r, b.c)));
  const crystalSet = new Set((board.crystals || []).map((x) => cellKey(x.r, x.c)));
  const targetKey = cellKey(board.target.r, board.target.c);
  const emitterKey = cellKey(board.emitter.r, board.emitter.c);

  const litCrystals = new Set();
  const visitedStates = new Set();
  const traversedEmpty = [];
  const traversedEmptySet = new Set();
  const segments = [];

  let r = board.emitter.r;
  let c = board.emitter.c;
  let dir = board.emitter.dir;
  let hitTarget = false;
  let hitBomb = false;
  let bombAt = null;
  let exitReason = 'edge';
  let bounceCount = 0;

  const maxSteps = size * size * 4 + 8;
  for (let step = 0; step < maxSteps; step++) {
    const { dr, dc } = DIR_DELTA[dir];
    const nr = r + dr;
    const nc = c + dc;

    if (nr < 0 || nr >= size || nc < 0 || nc >= size) {
      segments.push({ r1: r, c1: c, r2: r + dr * 0.52, c2: c + dc * 0.52, dir, kind: 'exit' });
      exitReason = 'edge';
      break;
    }

    const stateKey = `${nr},${nc},${dir}`;
    if (visitedStates.has(stateKey)) {
      exitReason = 'loop';
      break;
    }
    visitedStates.add(stateKey);

    const k = cellKey(nr, nc);
    if (wallSet.has(k)) {
      segments.push({ r1: r, c1: c, r2: nr - dr * 0.44, c2: nc - dc * 0.44, dir, kind: 'wall' });
      exitReason = 'wall';
      break;
    }

    segments.push({ r1: r, c1: c, r2: nr, c2: nc, dir, kind: 'beam' });

    if (k === emitterKey) {
      exitReason = 'emitter';
      break;
    }
    if (bombSet.has(k)) {
      hitBomb = true;
      bombAt = { r: nr, c: nc };
      exitReason = 'bomb';
      break;
    }
    if (crystalSet.has(k)) {
      litCrystals.add(k);
    }
    if (k === targetKey) {
      hitTarget = true;
      exitReason = 'target';
      break;
    }

    const mType = mirrorMap.get(k);
    if (mType === '/') {
      dir = REFLECT_SLASH[dir];
      bounceCount += 1;
    } else if (mType === '\\') {
      dir = REFLECT_BACK[dir];
      bounceCount += 1;
    } else if (!crystalSet.has(k) && !traversedEmptySet.has(k)) {
      traversedEmptySet.add(k);
      traversedEmpty.push({ r: nr, c: nc });
    }

    r = nr;
    c = nc;
  }

  const totalCrystals = crystalSet.size;
  const solved = hitTarget && !hitBomb && litCrystals.size === totalCrystals;

  return {
    segments,
    litCrystals: [...litCrystals],
    litCount: litCrystals.size,
    totalCrystals,
    hitTarget,
    hitBomb,
    bombAt,
    exitReason,
    bounceCount,
    usedMirrors: mirrorMap.size,
    traversedEmpty,
    solved,
  };
}

/**
 * Beam-guided iterative-deepening DFS checking if a valid solution exists using <= maxDepth mirrors.
 * Places candidate mirrors ONLY on empty cells currently hit by the laser ray.
 */
export function findShortSolution(board, maxDepth, nodeLimit = 3500) {
  let nodes = 0;
  let aborted = false;

  function dfs(depthLeft, mirrorMap) {
    if (aborted) return null;
    nodes += 1;
    if (nodes > nodeLimit) {
      aborted = true;
      return null;
    }
    const tr = traceBeam(board, mirrorMap);
    if (tr.solved) {
      return [...mirrorMap.entries()].map(([k, type]) => {
        const [r, c] = k.split(',').map(Number);
        return { r, c, type };
      });
    }
    if (depthLeft === 0) return null;

    for (const cell of tr.traversedEmpty) {
      const k = cellKey(cell.r, cell.c);
      if (mirrorMap.has(k)) continue;
      for (const type of ['/', '\\']) {
        mirrorMap.set(k, type);
        const found = dfs(depthLeft - 1, mirrorMap);
        mirrorMap.delete(k);
        if (found) return found;
        if (aborted) return null;
      }
    }
    return null;
  }

  for (let d = 0; d <= maxDepth; d++) {
    nodes = 0;
    aborted = false;
    const found = dfs(d, new Map());
    if (found) return { found: true, solution: found, exhaustive: !aborted };
  }
  return { found: false, solution: null, exhaustive: !aborted };
}

function buildRandomZigZag(size, turns, rng) {
  // Choose border emitter pointing strictly inward
  const edge = Math.floor(rng() * 4);
  let er = 0;
  let ec = 0;
  let startDir = 'E';
  if (edge === 0) { er = 0; ec = Math.floor(rng() * size); startDir = 'S'; }
  else if (edge === 1) { er = size - 1; ec = Math.floor(rng() * size); startDir = 'N'; }
  else if (edge === 2) { er = Math.floor(rng() * size); ec = 0; startDir = 'E'; }
  else { er = Math.floor(rng() * size); ec = size - 1; startDir = 'W'; }

  const visited = new Set([cellKey(er, ec)]);
  const straightCellsBySeg = [];
  const mirrors = [];

  function walk(r, c, dir, turnsLeft) {
    const { dr, dc } = DIR_DELTA[dir];
    const maxStep = [];
    for (let s = 1; s < size; s++) {
      const nr = r + dr * s;
      const nc = c + dc * s;
      if (nr < 0 || nr >= size || nc < 0 || nc >= size) break;
      if (visited.has(cellKey(nr, nc))) break;
      maxStep.push(s);
    }
    if (maxStep.length === 0) return null;

    // Prefer slightly longer steps (>= 2) for open, satisfying optical paths
    shuffleInPlace(maxStep, rng);
    maxStep.sort((a, b) => (b >= 2 ? 1 : 0) - (a >= 2 ? 1 : 0));

    for (const step of maxStep) {
      const added = [];
      const segIntermediates = [];
      for (let i = 1; i <= step; i++) {
        const cr = r + dr * i;
        const cc = c + dc * i;
        const k = cellKey(cr, cc);
        visited.add(k);
        added.push(k);
        if (i < step) segIntermediates.push({ r: cr, c: cc });
      }
      const endR = r + dr * step;
      const endC = c + dc * step;
      straightCellsBySeg.push(segIntermediates);

      if (turnsLeft === 0) {
        return {
          emitter: { r: er, c: ec, dir: startDir },
          target: { r: endR, c: endC },
          mirrors: mirrors.map((m) => ({ ...m })),
          straightCellsBySeg: straightCellsBySeg.map((arr) => arr.slice()),
          pathSet: new Set(visited),
        };
      }

      const nextDirs = shuffleInPlace(perpDirs(dir).slice(), rng);
      for (const nd of nextDirs) {
        const mType = mirrorForTurn(dir, nd);
        mirrors.push({ r: endR, c: endC, type: mType });
        const res = walk(endR, endC, nd, turnsLeft - 1);
        if (res) return res;
        mirrors.pop();
      }

      straightCellsBySeg.pop();
      for (const k of added) visited.delete(k);
    }
    return null;
  }

  return walk(er, ec, startDir, turns);
}

/**
 * Generates a deterministic daily puzzle for (dateStr, stageId).
 * Includes internal `solution` array — call `stripSolution(puzzle)` before sending via `/api/init`!
 */
export function generateDailyPuzzle(dateStr, stageIdOrIdx = 'lens') {
  const stage =
    typeof stageIdOrIdx === 'number'
      ? STAGES[stageIdOrIdx] || STAGES[0]
      : STAGES.find((s) => s.id === stageIdOrIdx) || STAGES[0];
  const seed = fnv1a32(`prismbeam-v1:${dateStr}:${stage.id}`);
  const rng = mulberry32(seed);
  const { size, targetTurns, minPar } = stage;

  let fallbackCandidate = null;

  for (let attempt = 0; attempt < 90; attempt++) {
    const zig = buildRandomZigZag(size, targetTurns, rng);
    if (!zig) continue;

    // Select crystals spread across distinct straight segments when possible
    const allStraight = [];
    const crystals = [];
    const usedCry = new Set();
    const segIndices = zig.straightCellsBySeg.map((_, idx) => idx);
    shuffleInPlace(segIndices, rng);
    for (const si of segIndices) {
      const seg = zig.straightCellsBySeg[si];
      if (seg.length === 0) continue;
      if (crystals.length < stage.crystals) {
        const pick = seg[Math.floor(rng() * seg.length)];
        const k = cellKey(pick.r, pick.c);
        if (!usedCry.has(k)) {
          usedCry.add(k);
          crystals.push(pick);
        }
      }
      for (const p of seg) allStraight.push(p);
    }
    shuffleInPlace(allStraight, rng);
    for (const p of allStraight) {
      if (crystals.length >= stage.crystals) break;
      const k = cellKey(p.r, p.c);
      if (!usedCry.has(k)) {
        usedCry.add(k);
        crystals.push(p);
      }
    }
    if (crystals.length < Math.min(stage.crystals, 1)) continue;

    // Collect empty non-path cells for walls & bombs
    const freeCells = [];
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!zig.pathSet.has(cellKey(r, c))) freeCells.push({ r, c });
      }
    }
    shuffleInPlace(freeCells, rng);

    // Prioritize blocking overshoot straight past the first turn mirror if free
    const priorityBlock = [];
    const restFree = [];
    const m0 = zig.mirrors[0];
    const { dr, dc } = DIR_DELTA[zig.emitter.dir];
    const overKey = cellKey(m0.r + dr, m0.c + dc);
    for (const fc of freeCells) {
      if (cellKey(fc.r, fc.c) === overKey) priorityBlock.push(fc);
      else restFree.push(fc);
    }
    const orderedFree = [...priorityBlock, ...restFree];

    const walls = orderedFree.slice(0, Math.min(stage.walls, orderedFree.length));
    const bombs = orderedFree.slice(walls.length, Math.min(walls.length + stage.bombs, orderedFree.length));

    const board = {
      id: `${dateStr}:${stage.id}`,
      date: dateStr,
      puzzleNumber: getPuzzleNumber(dateStr),
      stageId: stage.id,
      stageLabel: stage.label,
      size,
      emitter: zig.emitter,
      target: zig.target,
      crystals,
      walls,
      bombs,
      maxMirrors: targetTurns + 4,
      par: zig.mirrors.length,
      solution: zig.mirrors,
    };

    // Sanity check: blank fails, constructed solution succeeds
    if (traceBeam(board, []).solved) continue;
    const solTrace = traceBeam(board, zig.mirrors);
    if (!solTrace.solved) continue;

    // Reject trivial shortcuts below minPar using fast beam-guided search
    const trivial = findShortSolution(board, minPar - 1, 2200);
    if (trivial.found) continue;

    // If a cleaner optimal solution exists between minPar and targetTurns - 1, adopt it as true par!
    const optCheck = findShortSolution(board, targetTurns - 1, 1800);
    if (optCheck.found && optCheck.solution.length >= minPar) {
      board.solution = optCheck.solution;
      board.par = optCheck.solution.length;
      board.maxMirrors = board.par + 4;
    }

    if (crystals.length === stage.crystals && board.par >= minPar) {
      return board;
    }
    if (!fallbackCandidate) fallbackCandidate = board;
  }

  if (fallbackCandidate) return fallbackCandidate;

  // Deterministic guaranteed safety net (should never trigger)
  const safeMirrors = [
    { r: 0, c: size - 1, type: '\\' },
    { r: size - 1, c: size - 1, type: '/' },
    { r: size - 1, c: 1, type: '\\' },
  ];
  return {
    id: `${dateStr}:${stage.id}`,
    date: dateStr,
    puzzleNumber: getPuzzleNumber(dateStr),
    stageId: stage.id,
    stageLabel: stage.label,
    size,
    emitter: { r: 0, c: 0, dir: 'E' },
    target: { r: 2, c: 1 },
    crystals: [{ r: 0, c: 2 }, { r: 2, c: size - 1 }],
    walls: [{ r: 1, c: 1 }],
    bombs: [{ r: 1, c: 2 }],
    maxMirrors: 7,
    par: safeMirrors.length,
    solution: safeMirrors,
  };
}

export function stripSolution(puzzle) {
  const { solution, ...pub } = puzzle;
  void solution;
  return pub;
}

export function scoreCompletion({ stageId, usedMirrors, par, bombHits = 0, hintsUsed = 0, elapsedSec = 30 }) {
  const stage = STAGES.find((s) => s.id === stageId) || STAGES[0];
  const extra = Math.max(0, usedMirrors - par);
  const rank =
    extra === 0 && bombHits === 0 && hintsUsed === 0
      ? 'S'
      : extra <= 1 && bombHits === 0 && hintsUsed <= 1
        ? 'A'
        : extra <= 2
          ? 'B'
          : 'C';
  const stars = rank === 'S' ? 3 : rank === 'A' ? 2 : 1;
  const pureOptics = rank === 'S';
  const effBonus = Math.max(0, 260 - extra * 90);
  const cleanBonus = bombHits === 0 ? 150 : 0;
  const speedBonus = Math.max(0, Math.round(120 - Math.min(120, Number(elapsedSec) || 0)));
  const hintPenalty = Math.max(0, Number(hintsUsed) || 0) * 140;
  const score = Math.max(100, stage.baseScore + effBonus + cleanBonus + speedBonus - hintPenalty);
  return { score, rank, stars, pureOptics };
}

export function validateMirrorList(board, mirrors) {
  if (!Array.isArray(mirrors)) return { ok: false, error: 'mirrors must be an array' };
  const size = board.size;
  if (mirrors.length > (board.maxMirrors || size * size)) {
    return { ok: false, error: `exceeds mirror budget (${board.maxMirrors})` };
  }
  const blocked = new Set([
    cellKey(board.emitter.r, board.emitter.c),
    cellKey(board.target.r, board.target.c),
    ...(board.crystals || []).map((x) => cellKey(x.r, x.c)),
    ...(board.walls || []).map((x) => cellKey(x.r, x.c)),
    ...(board.bombs || []).map((x) => cellKey(x.r, x.c)),
  ]);
  const seen = new Set();
  const clean = [];
  for (const m of mirrors) {
    if (!m || !Number.isInteger(m.r) || !Number.isInteger(m.c)) {
      return { ok: false, error: 'mirror coordinates must be integers' };
    }
    if (m.r < 0 || m.r >= size || m.c < 0 || m.c >= size) {
      return { ok: false, error: 'mirror coordinates out of bounds' };
    }
    if (m.type !== '/' && m.type !== '\\') {
      return { ok: false, error: 'mirror type must be "/" or "\\"' };
    }
    const k = cellKey(m.r, m.c);
    if (blocked.has(k)) {
      return { ok: false, error: `cannot place mirror on occupied cell (${m.r},${m.c})` };
    }
    if (seen.has(k)) {
      return { ok: false, error: `duplicate mirror at (${m.r},${m.c})` };
    }
    seen.add(k);
    clean.push({ r: m.r, c: m.c, type: m.type });
  }
  return { ok: true, mirrors: clean };
}

/**
 * Generates a spoiler-free Wordle-style emoji reflection card for Reddit comments.
 */
export function buildShareCard({ puzzle, usedMirrors, rank, score, streak = 1, bombHits = 0, hintsUsed = 0, elapsedSec = 0 }) {
  const num = puzzle.puzzleNumber || getPuzzleNumber(puzzle.date || todayUtcDateStr());
  const starTxt = rank === 'S' ? '★★★' : rank === 'A' ? '★★☆' : '★☆☆';
  const beamRow = '🟡' + '🔷'.repeat(Math.max(1, Math.min(6, usedMirrors))) + '💎'.repeat(puzzle.crystals.length) + '🎯';
  const pureTxt = rank === 'S' ? ' ✨ Pure Optics' : '';
  const mins = Math.floor((Number(elapsedSec) || 0) / 60);
  const secs = String(Math.floor((Number(elapsedSec) || 0) % 60)).padStart(2, '0');
  return [
    `🔦 PrismBeam #${num} • ${puzzle.stageLabel}`,
    `Rank ${rank}${pureTxt} ${starTxt} (${score} pts)`,
    beamRow,
    `Mirrors: ${usedMirrors}/${puzzle.par} par • 💣 ${bombHits} • 💡 ${hintsUsed} • ⏱ ${mins}:${secs}${streak > 0 ? ` • 🔥 ${streak}d` : ''}`,
    `Play daily in r/PrismBeam`,
  ].join('\n');
}

/**
 * Compact portable Community Puzzle share code (`PB1-...`) for 5x5/6x6/7x7 custom puzzles.
 * Format: PB1-<size>-<er><ec><dir>-<tr.tc>-<crystals>-<walls>-<bombs>-<par>-<titleEnc>
 */
function encodeCoordList(list) {
  if (!list || list.length === 0) return '-';
  return list.map((p) => `${p.r.toString(16)}${p.c.toString(16)}`).join('');
}

function decodeCoordList(tok, size) {
  if (!tok || tok === '-') return [];
  if (tok.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(tok)) {
    throw new Error('Malformed coordinate token');
  }
  const out = [];
  for (let i = 0; i < tok.length; i += 2) {
    const r = parseInt(tok[i], 16);
    const c = parseInt(tok[i + 1], 16);
    if (r < 0 || r >= size || c < 0 || c >= size) throw new Error('Coordinate out of range');
    out.push({ r, c });
  }
  return out;
}

export function encodeCustomCode(board, title = 'Custom Lab') {
  const safeTitle = encodeURIComponent(String(title || 'Custom Lab').trim().slice(0, 32));
  const em = `${board.emitter.r}${board.emitter.c}${board.emitter.dir}`;
  const tg = `${board.target.r}${board.target.c}`;
  const par = Math.max(1, Math.min(20, Number(board.par) || 3));
  return [
    'PB1',
    board.size,
    em,
    tg,
    encodeCoordList(board.crystals),
    encodeCoordList(board.walls),
    encodeCoordList(board.bombs),
    par,
    safeTitle,
  ].join('.');
}

export function decodeCustomCode(code) {
  if (typeof code !== 'string' || !code.startsWith('PB1.')) {
    throw new Error('Custom code must start with PB1.');
  }
  const parts = code.trim().split('.');
  if (parts.length !== 9) throw new Error('Invalid PB1 code segment count');
  const size = Number(parts[1]);
  if (!Number.isInteger(size) || size < 5 || size > 7) throw new Error('Board size must be 5, 6, or 7');

  const emMatch = /^(\d)(\d)([NESW])$/.exec(parts[2]);
  if (!emMatch) throw new Error('Invalid emitter format');
  const emitter = { r: Number(emMatch[1]), c: Number(emMatch[2]), dir: emMatch[3] };
  const tgMatch = /^(\d)(\d)$/.exec(parts[3]);
  if (!tgMatch) throw new Error('Invalid target format');
  const target = { r: Number(tgMatch[1]), c: Number(tgMatch[2]) };
  if (emitter.r >= size || emitter.c >= size || target.r >= size || target.c >= size) {
    throw new Error('Emitter or target out of bounds');
  }

  const crystals = decodeCoordList(parts[4], size);
  const walls = decodeCoordList(parts[5], size);
  const bombs = decodeCoordList(parts[6], size);
  const par = Math.max(1, Math.min(20, Number(parts[7]) || 3));
  let title = 'Custom Lab';
  try {
    title = decodeURIComponent(parts[8]).slice(0, 32) || 'Custom Lab';
  } catch {
    throw new Error('Malformed title encoding');
  }

  return {
    id: `custom:${fnv1a32(code).toString(16)}`,
    date: todayUtcDateStr(),
    puzzleNumber: 0,
    stageId: 'custom',
    stageLabel: `${title} (${size}×${size})`,
    title,
    size,
    emitter,
    target,
    crystals,
    walls,
    bombs,
    par,
    maxMirrors: par + 6,
    customCode: code.trim(),
  };
}
