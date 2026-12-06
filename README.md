# PrismBeam

**Daily Laser-Mirror Optics Puzzle Game for Reddit Devvit Web & Standalone Browsers.**

Place angled glass mirrors (`/` and `\`) to ricochet a continuous glowing photon beam around obsidian walls and volatile bomb sensors, ignite **every diamond crystal**, and lock into the receiver aperture within **Par** mirrors to earn **Rank S ✨ Pure Optics**.

- **Play Live (Standalone GitHub Pages Edition):** `https://xianshishiyitouzhu-blip.github.io/prismbeam/`

---

## Key Features

- **3 Daily UTC Stages (`Lens 5×5`, `Prism 6×6`, `Observatory 7×7`):** Seeded deterministically with `FNV-1a` + `Mulberry32` and **unit-tested across 365 days × 3 stages = 1,095 daily boards** (zero blank solves, zero overlapping obstacles, exact ray-loop cycle detection, beam-guided shortcut elimination for tight `Par`).
- **True Server-Side Secret Keeping & Anti-Cheat (`src/server/core.mjs`):**
  - `GET /api/init` strictly strips hidden `solution` mirrors.
  - Future UTC dates are locked server-side (`400 future_date_locked`).
  - `POST /api/submit` re-traces full optical reflection physics on the server before scoring, incrementing daily streaks, or updating the Redis sorted-set leaderboard and `S/A/B/C` distribution histogram.
  - `POST /api/hint` reveals at most **one** progressive mirror per request.
- **Official Reddit Devvit Web v1 (`devvit.json`):** Configured against `https://developers.reddit.com/schema/config-file.v1.json` with `post` (`public/` tall inline WebView), `server` (`src/server/devvit-entry.mjs`), Redis + Reddit API permissions, moderator menu action (`/internal/menu/post-create`), `onAppInstall` trigger, and midnight UTC daily post scheduler (`0 0 * * *`).
- **Community 6×6 Optics Lab Builder (`PB1.` Share Codes):** Paint Emitter (click to rotate N/E/S/W), Target, Crystals, Walls, and Bombs, verify solvability live with Proof Mirrors, export spoiler-free `PB1.` portable codes (`?code=...`), or publish via `POST /api/custom-post`.
- **Reddit-Native Engagement & Polish:**
  - 1-click spoiler-free emoji reflection share cards (`copy` / `POST /api/share` comment posting)
  - 14-day interactive UTC Archive
  - Streak Flair Ladder (`Spark` &rarr; `Lens Crafter` &rarr; `Prism Weaver` &rarr; `Beam Master` &rarr; `Grand Optician`)
  - **Obsidian Observatory** dark theme + **Ivory Blueprint** light theme toggle
  - Zero-asset procedural Web Audio crystal chimes & keyboard arrow/space support
  - **Zero runtime npm dependencies**

---

## Quickstart & Automated Tests (Node.js &ge; 20)

```bash
# Syntax check all JS/MJS files
npm run check

# Run full suite (incl. 1,095 daily boards, anti-cheat API & HTTP security)
npm test

# Preview today's 3-stage daily puzzle triad in CLI
npm run demo:cli

# Run local server with live in-memory /api/* backend at http://127.0.0.1:4185
npm start
```

### Deploying to Reddit via Devvit CLI

> **Note:** Uploading to a live subreddit requires installing `@devvit/web` and authenticating your Reddit developer account with `devvit login`. The standalone server (`npm start`) and GitHub Pages build run with zero external dependencies.

```bash
npm install -g devvit
npm install @devvit/web
devvit login
devvit upload
devvit install <your-subreddit>
```

---

## Project Structure

```text
├── devvit.json                          # Official Devvit Web v1 manifest (config-file.v1.json)
├── server.mjs                           # Hardened local Node server + in-memory /api/* & /internal/*
├── public/
│   ├── index.html                       # Interactive 4-view game (Play, Leaderboard, Archive, Lab)
│   ├── styles.css                       # Obsidian Observatory dark + Ivory Blueprint light theme
│   ├── optics-engine.js                 # Shared zero-dep ray tracer, generator, solver & PB1 codec
│   ├── audio.js                         # Procedural pentatonic Web Audio SFX synthesizer
│   ├── app.js                           # Client controller (auto-detects Devvit/local API vs Pages)
│   └── .nojekyll                        # Clean GitHub Pages static publishing
├── src/server/
│   ├── core.mjs                         # Anti-cheat ray-trace verifier, Redis leaderboard & streaks
│   └── devvit-entry.mjs                 # Official @devvit/web/server HTTP/internal hook adapter
├── scripts/demo-cli.mjs                 # Deterministic daily triad CLI showcase
├── test/{core,server}.test.mjs          # 9 automated tests (incl. 365 × 3 = 1,095 boards)
└── .github/workflows/ci-and-pages.yml   # Node 20/22 CI + automatic GitHub Pages deployment
```

---

## License

MIT — see [LICENSE](./LICENSE).
