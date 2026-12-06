import {
  STAGES,
  buildShareCard,
  encodeCustomCode,
  generateDailyPuzzle,
  scoreCompletion,
  todayUtcDateStr,
  traceBeam,
} from '../public/optics-engine.js';

const today = process.env.DEMO_DATE || todayUtcDateStr();

console.log(`\nPrismBeam — Deterministic Daily Optics CLI Demo (${today})`);
console.log('────────────────────────────────────────────────────────────────');

for (const st of STAGES) {
  const p = generateDailyPuzzle(today, st.id);
  const blank = traceBeam(p, []);
  const solved = traceBeam(p, p.solution);
  const scored = scoreCompletion({
    stageId: st.id,
    usedMirrors: p.solution.length,
    par: p.par,
    bombHits: 0,
    hintsUsed: 0,
    elapsedSec: 24,
  });
  console.log(
    `[${solved.solved && !blank.solved ? 'PASS' : 'FAIL'}] #${p.puzzleNumber} ${st.label.padEnd(16)} | par=${p.par} | crystals=${solved.litCount}/${solved.totalCrystals} | walls=${p.walls.length} | bombs=${p.bombs.length} | Rank ${scored.rank} (${scored.score} pts)`
  );
  if (st.id === 'prism') {
    console.log('\nSample Spoiler-Free Share Card:\n' + buildShareCard({
      puzzle: p,
      usedMirrors: p.solution.length,
      rank: scored.rank,
      score: scored.score,
      streak: 3,
      elapsedSec: 24,
    }) + '\n');
  }
}

const starter = {
  size: 6,
  emitter: { r: 1, c: 0, dir: 'E' },
  target: { r: 4, c: 5 },
  crystals: [{ r: 1, c: 2 }, { r: 3, c: 3 }, { r: 4, c: 4 }],
  walls: [{ r: 2, c: 1 }, { r: 3, c: 2 }, { r: 2, c: 4 }],
  bombs: [{ r: 1, c: 5 }, { r: 5, c: 3 }],
  par: 2,
};
const starterProof = traceBeam(starter, [{ r: 1, c: 3, type: '\\' }, { r: 4, c: 3, type: '\\' }]);
console.log(`Starter Lab Code : ${encodeCustomCode(starter, 'Diamond Corridor')} (solved=${starterProof.solved})`);
console.log('');
