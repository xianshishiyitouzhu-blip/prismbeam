/**
 * PrismBeam — Server-Side Anti-Cheat Core (Redis-compatible for Devvit Web & local Node)
 * Guarantees:
 *   1. `/api/init` NEVER transmits hidden `solution` mirrors.
 *   2. Future UTC dates are strictly rejected (`400 future_date_locked`).
 *   3. `POST /api/submit` re-traces full laser physics server-side before saving score/streak/leaderboard.
 *   4. `POST /api/hint` reveals at most 1 progressive mirror per request.
 *   5. `POST /api/custom-post` validates `PB1.` share code solvability with player's proof mirrors.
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
  isValidDateStr,
  scoreCompletion,
  shiftUtcDate,
  stripSolution,
  todayUtcDateStr,
  traceBeam,
  validateMirrorList,
} from '../../public/optics-engine.js';

/** Minimal in-memory Redis shim matching Devvit Redis API (`get/set/hGet/hSet/hGetAll/zAdd/zRange/zCard`). */
export function createMemoryRedis() {
  const kv = new Map();
  const hashes = new Map();
  const zsets = new Map();

  return {
    async get(key) {
      return kv.has(key) ? kv.get(key) : undefined;
    },
    async set(key, value) {
      kv.set(key, String(value));
    },
    async hGet(key, field) {
      return hashes.get(key)?.get(field);
    },
    async hSet(key, entries) {
      if (!hashes.has(key)) hashes.set(key, new Map());
      const h = hashes.get(key);
      for (const [k, v] of Object.entries(entries)) {
        h.set(k, String(v));
      }
    },
    async hGetAll(key) {
      const h = hashes.get(key);
      if (!h) return {};
      return Object.fromEntries(h.entries());
    },
    async hIncrBy(key, field, delta) {
      if (!hashes.has(key)) hashes.set(key, new Map());
      const h = hashes.get(key);
      const next = (Number(h.get(field)) || 0) + Number(delta);
      h.set(field, String(next));
      return next;
    },
    async zAdd(key, memberObj) {
      if (!zsets.has(key)) zsets.set(key, new Map());
      zsets.get(key).set(String(memberObj.member), Number(memberObj.score));
    },
    async zRange(key, start, stop, opts = {}) {
      const z = zsets.get(key);
      if (!z) return [];
      const arr = [...z.entries()].map(([member, score]) => ({ member, score }));
      arr.sort((a, b) => (opts.reverse ? b.score - a.score : a.score - b.score) || a.member.localeCompare(b.member));
      const end = stop < 0 ? arr.length + stop + 1 : stop + 1;
      return arr.slice(Math.max(0, start), Math.min(arr.length, end));
    },
  };
}

function sanitizeUsername(raw) {
  const s = String(raw || 'u_optician').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 24);
  return s || 'u_optician';
}

function parseJsonSafe(raw, fallback) {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function createPrismBeamApi({ redis = createMemoryRedis(), reddit = null, getToday = () => todayUtcDateStr() } = {}) {
  function assertDateAllowed(dateStr) {
    const today = getToday();
    const target = dateStr || today;
    if (!isValidDateStr(target)) {
      return { ok: false, status: 400, error: 'invalid_date_format' };
    }
    if (target > today) {
      return { ok: false, status: 400, error: 'future_date_locked', today };
    }
    const oldest = shiftUtcDate(today, -365);
    if (target < oldest) {
      return { ok: false, status: 400, error: 'date_out_of_archive_range' };
    }
    return { ok: true, date: target, today };
  }

  async function getUserProfile(username) {
    const raw = await redis.get(`pb:user:${username}`);
    return parseJsonSafe(raw, {
      username,
      streak: 0,
      bestStreak: 0,
      lastSolvedDate: null,
      totalSolved: 0,
      totalScore: 0,
      completions: {}, // key: `${date}:${stageId}` -> { rank, score, usedMirrors, par, pureOptics }
    });
  }

  async function saveUserProfile(profile) {
    await redis.set(`pb:user:${profile.username}`, JSON.stringify(profile));
  }

  async function handleInit({ query = {}, username = 'u_optician' } = {}) {
    const user = sanitizeUsername(username);
    const dCheck = assertDateAllowed(query.date);
    if (!dCheck.ok) return { status: dCheck.status, body: { error: dCheck.error } };

    const stageId = STAGES.some((s) => s.id === query.stage) ? query.stage : 'lens';
    const profile = await getUserProfile(user);

    let customPuzzle = null;
    if (query.code) {
      try {
        customPuzzle = decodeCustomCode(query.code);
      } catch (e) {
        return { status: 400, body: { error: `invalid_custom_code: ${e.message}` } };
      }
    }

    const fullPuzzle = customPuzzle || generateDailyPuzzle(dCheck.date, stageId);
    const pubPuzzle = stripSolution(fullPuzzle);

    const dayStages = STAGES.map((s) => {
      const done = profile.completions[`${dCheck.date}:${s.id}`] || null;
      return { id: s.id, label: s.label, size: s.size, completed: Boolean(done), result: done };
    });

    return {
      status: 200,
      body: {
        mode: customPuzzle ? 'custom' : 'daily',
        today: dCheck.today,
        date: dCheck.date,
        puzzle: pubPuzzle, // NEVER contains `solution`
        stages: dayStages,
        player: {
          username: profile.username,
          streak: profile.streak,
          bestStreak: profile.bestStreak,
          totalSolved: profile.totalSolved,
          totalScore: profile.totalScore,
          flair: getFlairForStreak(profile.streak),
        },
        flairLadder: FLAIR_LADDER,
      },
    };
  }

  async function handleSubmit({ body = {}, username = 'u_optician' } = {}) {
    const user = sanitizeUsername(username);
    const isCustom = Boolean(body.customCode);
    let puzzle;
    let dateStr = getToday();

    if (isCustom) {
      try {
        puzzle = decodeCustomCode(body.customCode);
      } catch (e) {
        return { status: 400, body: { error: `invalid_custom_code: ${e.message}` } };
      }
    } else {
      const dCheck = assertDateAllowed(body.date);
      if (!dCheck.ok) return { status: dCheck.status, body: { error: dCheck.error } };
      dateStr = dCheck.date;
      if (!STAGES.some((s) => s.id === body.stage)) {
        return { status: 400, body: { error: 'invalid_stage' } };
      }
      puzzle = generateDailyPuzzle(dateStr, body.stage);
    }

    const mv = validateMirrorList(puzzle, body.mirrors);
    if (!mv.ok) {
      return { status: 400, body: { error: mv.error } };
    }

    // Authoritative server-side ray-tracing proof
    const trace = traceBeam(puzzle, mv.mirrors);
    if (!trace.solved) {
      return {
        status: 200,
        body: {
          verified: false,
          solved: false,
          hitTarget: trace.hitTarget,
          hitBomb: trace.hitBomb,
          litCount: trace.litCount,
          totalCrystals: trace.totalCrystals,
          exitReason: trace.exitReason,
          message: trace.hitBomb
            ? 'Beam hit a volatile bomb sensor!'
            : !trace.hitTarget
              ? 'Beam did not reach the receiver aperture.'
              : `Ignite all crystals (${trace.litCount}/${trace.totalCrystals}).`,
        },
      };
    }

    const bombHits = Math.max(0, Math.min(99, Math.round(Number(body.bombHits) || 0)));
    const hintsUsed = Math.max(0, Math.min(10, Math.round(Number(body.hintsUsed) || 0)));
    const elapsedSec = Math.max(1, Math.min(3600, Math.round(Number(body.elapsedSec) || 15)));
    const scored = scoreCompletion({
      stageId: isCustom ? 'prism' : puzzle.stageId,
      usedMirrors: mv.mirrors.length,
      par: puzzle.par,
      bombHits,
      hintsUsed,
      elapsedSec,
    });

    const profile = await getUserProfile(user);
    if (!isCustom) {
      const compKey = `${dateStr}:${puzzle.stageId}`;
      const prev = profile.completions[compKey];
      const isFirstClear = !prev;
      if (!prev || scored.score > prev.score) {
        profile.totalScore += scored.score - (prev?.score || 0);
        profile.completions[compKey] = {
          rank: scored.rank,
          score: scored.score,
          stars: scored.stars,
          pureOptics: scored.pureOptics,
          usedMirrors: mv.mirrors.length,
          par: puzzle.par,
          elapsedSec,
        };
      }
      if (isFirstClear) {
        profile.totalSolved += 1;
        await redis.hIncrBy(`pb:dist:${dateStr}:${puzzle.stageId}`, scored.rank, 1);
      }

      // Daily UTC streak update (counts solving any stage for today's date)
      if (dateStr === getToday() && profile.lastSolvedDate !== dateStr) {
        const yesterday = shiftUtcDate(dateStr, -1);
        profile.streak = profile.lastSolvedDate === yesterday ? profile.streak + 1 : 1;
        profile.bestStreak = Math.max(profile.bestStreak, profile.streak);
        profile.lastSolvedDate = dateStr;
      }

      await saveUserProfile(profile);

      // Update Redis sorted-set daily leaderboard (sum of user's best stage scores on `dateStr`)
      const dayTotal = STAGES.reduce(
        (acc, s) => acc + (profile.completions[`${dateStr}:${s.id}`]?.score || 0),
        0
      );
      await redis.zAdd(`pb:lb:${dateStr}`, { member: user, score: dayTotal });
    }

    const shareCard = buildShareCard({
      puzzle,
      usedMirrors: mv.mirrors.length,
      rank: scored.rank,
      score: scored.score,
      streak: profile.streak,
      bombHits,
      hintsUsed,
      elapsedSec,
    });

    return {
      status: 200,
      body: {
        verified: true,
        solved: true,
        ...scored,
        usedMirrors: mv.mirrors.length,
        par: puzzle.par,
        shareCard,
        player: {
          username: profile.username,
          streak: profile.streak,
          bestStreak: profile.bestStreak,
          totalSolved: profile.totalSolved,
          totalScore: profile.totalScore,
          flair: getFlairForStreak(profile.streak),
        },
      },
    };
  }

  async function handleHint({ body = {} } = {}) {
    const dCheck = assertDateAllowed(body.date);
    if (!dCheck.ok) return { status: dCheck.status, body: { error: dCheck.error } };
    if (!STAGES.some((s) => s.id === body.stage)) {
      return { status: 400, body: { error: 'invalid_stage' } };
    }
    const puzzle = generateDailyPuzzle(dCheck.date, body.stage);
    const placed = new Map();
    if (Array.isArray(body.mirrors)) {
      for (const m of body.mirrors) {
        if (m && Number.isInteger(m.r) && Number.isInteger(m.c) && (m.type === '/' || m.type === '\\')) {
          placed.set(cellKey(m.r, m.c), m.type);
        }
      }
    }
    // Reveal strictly ONE missing or mis-angled mirror from the hidden optimal solution
    for (const sm of puzzle.solution) {
      const k = cellKey(sm.r, sm.c);
      if (placed.get(k) !== sm.type) {
        return {
          status: 200,
          body: {
            hasHint: true,
            mirror: { r: sm.r, c: sm.c, type: sm.type },
            totalPar: puzzle.par,
          },
        };
      }
    }
    return {
      status: 200,
      body: { hasHint: false, message: 'All optimal solution mirrors are already placed!' },
    };
  }

  async function handleLeaderboard({ query = {} } = {}) {
    const dCheck = assertDateAllowed(query.date);
    if (!dCheck.ok) return { status: dCheck.status, body: { error: dCheck.error } };
    const stageId = STAGES.some((s) => s.id === query.stage) ? query.stage : 'prism';

    const top = await redis.zRange(`pb:lb:${dCheck.date}`, 0, 14, { reverse: true });
    const distRaw = await redis.hGetAll(`pb:dist:${dCheck.date}:${stageId}`);
    const distribution = {
      S: Number(distRaw.S) || 0,
      A: Number(distRaw.A) || 0,
      B: Number(distRaw.B) || 0,
      C: Number(distRaw.C) || 0,
    };

    return {
      status: 200,
      body: {
        date: dCheck.date,
        stage: stageId,
        entries: top.map((row, idx) => ({ rank: idx + 1, username: row.member, score: row.score })),
        distribution,
      },
    };
  }

  async function handleArchive({ username = 'u_optician' } = {}) {
    const user = sanitizeUsername(username);
    const today = getToday();
    const profile = await getUserProfile(user);
    const days = [];
    for (let i = 0; i < 14; i++) {
      const d = shiftUtcDate(today, -i);
      const stages = STAGES.map((s) => {
        const res = profile.completions[`${d}:${s.id}`] || null;
        return { id: s.id, rank: res?.rank || null, score: res?.score || 0 };
      });
      days.push({
        date: d,
        isToday: i === 0,
        stages,
        clearedCount: stages.filter((x) => x.rank).length,
      });
    }
    return { status: 200, body: { today, days } };
  }

  async function handleCustomPost({ body = {}, username = 'u_optician' } = {}) {
    const user = sanitizeUsername(username);
    const title = String(body.title || 'Community Optics Lab').trim().slice(0, 32) || 'Community Optics Lab';
    let board;
    if (body.code) {
      try {
        board = decodeCustomCode(body.code);
      } catch (e) {
        return { status: 400, body: { error: `invalid_custom_code: ${e.message}` } };
      }
    } else if (body.board && typeof body.board === 'object') {
      const size = Number(body.board.size);
      if (!Number.isInteger(size) || size < 5 || size > 7) {
        return { status: 400, body: { error: 'size must be 5, 6, or 7' } };
      }
      const code = encodeCustomCode(body.board, title);
      board = decodeCustomCode(code);
    } else {
      return { status: 400, body: { error: 'provide board or code' } };
    }

    const mv = validateMirrorList(board, body.proofMirrors);
    if (!mv.ok || mv.mirrors.length === 0) {
      return { status: 400, body: { error: mv.ok ? 'at least 1 mirror required to prove puzzle' : mv.error } };
    }
    const proof = traceBeam(board, mv.mirrors);
    if (!proof.solved) {
      return { status: 400, body: { error: 'proof_mirrors_do_not_solve_puzzle' } };
    }

    board.par = mv.mirrors.length;
    const canonicalCode = encodeCustomCode(board, title);
    await redis.hSet('pb:custom_posts', {
      [canonicalCode]: JSON.stringify({ code: canonicalCode, title, author: user, par: board.par, createdAt: getToday() }),
    });

    let redditPostId = null;
    if (reddit?.submitCustomPost) {
      const created = await reddit.submitCustomPost({
        title: `🔦 PrismBeam Community Lab: ${title} (Par ${board.par})`,
        postData: { customCode: canonicalCode },
      });
      redditPostId = created?.id || null;
    }

    return {
      status: 201,
      body: {
        created: true,
        code: canonicalCode,
        title,
        par: board.par,
        author: user,
        redditPostId,
      },
    };
  }

  async function handleShare({ body = {}, postId = null } = {}) {
    const text = String(body.shareCard || '').slice(0, 600);
    if (!text) return { status: 400, body: { error: 'missing_share_card' } };
    if (reddit?.submitComment && postId) {
      await reddit.submitComment({ id: postId, text });
      return { status: 200, body: { postedToReddit: true } };
    }
    return { status: 200, body: { postedToReddit: false, copiedReady: true } };
  }

  async function handleInternalDailyPost({ trigger = 'cron' } = {}) {
    const today = getToday();
    let postId = null;
    if (reddit?.submitCustomPost) {
      const p = generateDailyPuzzle(today, 'prism');
      const created = await reddit.submitCustomPost({
        title: `🔦 PrismBeam #${p.puzzleNumber} — Daily Laser-Mirror Optics (${today})`,
        postData: { date: today },
      });
      postId = created?.id || null;
    }
    await redis.set(`pb:daily_post:${today}`, postId || `local-${trigger}-${today}`);
    return { status: 200, body: { ok: true, trigger, date: today, postId } };
  }

  return {
    handleInit,
    handleSubmit,
    handleHint,
    handleLeaderboard,
    handleArchive,
    handleCustomPost,
    handleShare,
    handleInternalDailyPost,
  };
}
