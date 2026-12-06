import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  STAGES,
  buildShareCard,
  cellKey,
  decodeCustomCode,
  encodeCustomCode,
  generateDailyPuzzle,
  getFlairForStreak,
  scoreCompletion,
  shiftUtcDate,
  stripSolution,
  traceBeam,
  validateMirrorList,
} from '../public/optics-engine.js';

describe('Laser-Mirror Ray Physics & Cycle Detection', () => {
  it('reflects accurately off / and \\ mirrors, lights crystals, and terminates on infinite loops', () => {
    const board = {
      size: 5,
      emitter: { r: 0, c: 0, dir: 'E' },
      target: { r: 3, c: 4 },
      crystals: [{ r: 0, c: 2 }, { r: 3, c: 3 }],
      walls: [{ r: 2, c: 1 }],
      bombs: [{ r: 4, c: 2 }],
    };
    assert.equal(traceBeam(board, []).solved, false);

    // Route: (0,0)E -> (0,2)[C] -> (0,3)\ -> S -> (3,3)[C] wait turn at (3,3) is occupied!
    // Use (0,4)\ -> (3,4) misses (3,3). Use (0,3)\ -> (1,3) -> (2,3) -> (3,3)[C] -> (4,3)\ -> misses.
    // Clean board with crystal on straight run (2,3):
    const b2 = {
      ...board,
      crystals: [{ r: 0, c: 2 }, { r: 2, c: 3 }],
    };
    const res = traceBeam(b2, [
      { r: 0, c: 3, type: '\\' },
      { r: 3, c: 3, type: '\\' },
    ]);
    assert.equal(res.solved, true);
    assert.equal(res.hitTarget, true);
    assert.equal(res.hitBomb, false);
    assert.equal(res.litCount, 2);
    assert.equal(res.bounceCount, 2);

    // 4-mirror closed optical cavity returning back into the emitter must terminate cleanly
    const loopBoard = {
      size: 5,
      emitter: { r: 0, c: 2, dir: 'E' },
      target: { r: 4, c: 4 },
      crystals: [],
      walls: [],
      bombs: [],
    };
    const loopRes = traceBeam(loopBoard, [
      { r: 0, c: 3, type: '\\' },
      { r: 3, c: 3, type: '/' },
      { r: 3, c: 1, type: '\\' },
      { r: 0, c: 1, type: '/' },
    ]);
    assert.equal(loopRes.solved, false);
    assert.equal(loopRes.bounceCount, 4);
    assert.equal(loopRes.exitReason, 'emitter');
  });

  it('halts beam on walls and flags bomb hits as unsolved', () => {
    const board = {
      size: 5,
      emitter: { r: 1, c: 0, dir: 'E' },
      target: { r: 1, c: 4 },
      crystals: [],
      walls: [{ r: 1, c: 2 }],
      bombs: [{ r: 2, c: 1 }],
    };
    const w = traceBeam(board, []);
    assert.equal(w.exitReason, 'wall');
    assert.equal(w.hitTarget, false);

    const bm = traceBeam(board, [{ r: 1, c: 1, type: '\\' }]);
    assert.equal(bm.exitReason, 'bomb');
    assert.equal(bm.hitBomb, true);
    assert.equal(bm.solved, false);
  });
});

describe('365-Day × 3-Stage Deterministic Daily Generator (1,095 Boards)', () => {
  it('generates 1,095 distinct solvable, non-trivial, non-overlapping UTC boards', () => {
    const startDate = '2026-01-01';
    let checked = 0;

    for (let day = 0; day < 365; day++) {
      const dateStr = shiftUtcDate(startDate, day);
      for (const st of STAGES) {
        const p = generateDailyPuzzle(dateStr, st.id);
        assert.equal(p.size, st.size);
        assert.ok(p.par >= st.minPar, `${dateStr} ${st.id} par ${p.par} < minPar ${st.minPar}`);
        assert.equal(p.solution.length, p.par);

        // Blank board MUST NOT be solved
        assert.equal(traceBeam(p, []).solved, false, `Blank solved on ${dateStr} ${st.id}`);

        // Hidden solution MUST pass mirror validation and solve cleanly
        const mv = validateMirrorList(p, p.solution);
        assert.equal(mv.ok, true, `Invalid solution on ${dateStr} ${st.id}: ${mv.error}`);

        const tr = traceBeam(p, p.solution);
        assert.equal(tr.solved, true, `Unsolved on ${dateStr} ${st.id}`);
        assert.equal(tr.hitBomb, false);
        assert.equal(tr.litCount, p.crystals.length);

        // Assert zero overlapping static elements
        const occupied = new Set();
        for (const item of [p.emitter, p.target, ...p.crystals, ...p.walls, ...p.bombs, ...p.solution]) {
          const k = cellKey(item.r, item.c);
          assert.equal(occupied.has(k), false, `Overlap at ${k} on ${dateStr} ${st.id}`);
          occupied.add(k);
        }

        // stripSolution must never leak solution
        const pub = stripSolution(p);
        assert.equal('solution' in pub, false);
        checked += 1;
      }
    }

    assert.equal(checked, 1095);
    // Determinism check
    const a = generateDailyPuzzle('2026-12-07', 'observatory');
    const b = generateDailyPuzzle('2026-12-07', 'observatory');
    assert.deepEqual(a, b);
  });
});

describe('Scoring, Flair Ladder, Share Cards & Portable PB1 Codes', () => {
  it('assigns ranks S/A/B/C, flair ladder milestones, and spoiler-free emoji cards', () => {
    const sRank = scoreCompletion({ stageId: 'prism', usedMirrors: 4, par: 4, bombHits: 0, hintsUsed: 0, elapsedSec: 20 });
    assert.equal(sRank.rank, 'S');
    assert.equal(sRank.pureOptics, true);
    assert.equal(sRank.stars, 3);

    const aRank = scoreCompletion({ stageId: 'prism', usedMirrors: 5, par: 4, bombHits: 0, hintsUsed: 0, elapsedSec: 20 });
    assert.equal(aRank.rank, 'A');

    const hintPenalty = scoreCompletion({ stageId: 'prism', usedMirrors: 4, par: 4, bombHits: 0, hintsUsed: 1, elapsedSec: 20 });
    assert.equal(hintPenalty.rank, 'A');
    assert.ok(hintPenalty.score < sRank.score);

    assert.equal(getFlairForStreak(0).badge, 'Initiate');
    assert.equal(getFlairForStreak(1).badge, 'Spark');
    assert.equal(getFlairForStreak(7).badge, 'Prism Weaver');
    assert.equal(getFlairForStreak(30).badge, 'Grand Optician');

    const p = generateDailyPuzzle('2026-12-07', 'prism');
    const card = buildShareCard({ puzzle: p, usedMirrors: p.par, rank: 'S', score: sRank.score, streak: 5, elapsedSec: 32 });
    assert.ok(card.includes('PrismBeam #'));
    assert.ok(card.includes('Pure Optics'));
    assert.ok(!card.includes('solution'));
  });

  it('round-trips PB1 portable custom codes cleanly and verifies starter template', () => {
    const starter = {
      size: 6,
      emitter: { r: 1, c: 0, dir: 'E' },
      target: { r: 4, c: 5 },
      crystals: [{ r: 1, c: 2 }, { r: 3, c: 3 }, { r: 4, c: 4 }],
      walls: [{ r: 2, c: 1 }, { r: 3, c: 2 }, { r: 2, c: 4 }],
      bombs: [{ r: 1, c: 5 }, { r: 5, c: 3 }],
      par: 2,
    };
    const code = encodeCustomCode(starter, 'Diamond Corridor');
    assert.ok(code.startsWith('PB1.6.'));
    const decoded = decodeCustomCode(code);
    assert.equal(decoded.size, 6);
    assert.equal(decoded.title, 'Diamond Corridor');
    assert.equal(decoded.crystals.length, 3);
    assert.equal(traceBeam(decoded, [{ r: 1, c: 3, type: '\\' }, { r: 4, c: 3, type: '\\' }]).solved, true);

    assert.throws(() => decodeCustomCode('BAD.6.00E'));
    assert.throws(() => decodeCustomCode('PB1.9.00E.11.-.-.-.-.2.Test'));
    assert.throws(() => decodeCustomCode('PB1.6.00E.11.zz.-.-.2.Test'));
  });
});
