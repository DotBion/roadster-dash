# Roadster: The Ramp

A browser 3D stunt-driving game. You drive a rocket-assisted electric roadster up a multi-story ramp on fan-suction downforce, hang upside down at the top, drive off the inverted lip, and use the cold-gas thrusters to roll back onto your wheels. There's also the "kickflip": a rolling-start, thrusters-only leap (no ramp) over a parked lineup (Modal 3, Modal Why, Cyberwedge, Semi-Serious truck, Robocab).

Built with Vite, TypeScript and Three.js. The car physics are custom, with no physics engine:

- **Fan suction (2 G)**: adds normal force, so the car can stick to the vertical wall, and when you let off the throttle the brakes hold it in place, even upside down. Turn it off with `F` and you need real speed (v²/r ≥ g) to make it over the top. If you stall below vertical, you lose grip and slide back down. If you stall past vertical, you fall off.
- **Tire grip**: limited by μ·N, so suction directly increases how hard you can accelerate and brake on the wall.
- **Rear thrusters** (`Shift`): about 2.2 G of extra push, enough for 0–60 mph in under one second.
- **Lift jets** (`Space`): about 2.2 G along the car's own up axis. They launch the car off flat ground for the lineup jump. In the air, roll upright first, then fire them to cushion a drop.
- **Attitude thrusters**: control pitch, roll and yaw in the air. When you let go, they gently self-right the car.
- **Air tank**: 250 kg of compressed air, matching the reveal spec. Thrusters use it up, and it refills while you're on the ground.

## Run locally

```bash
npm install
npm run dev
```

Then open http://localhost:47321.

`npm run build` type-checks the project and produces a static bundle in `dist/`.

## Controls

| Key | Ground / ramp | In the air |
| --- | --- | --- |
| `W` / `S` (or arrows) | Throttle / brake & reverse | Pitch nose down / up |
| `A` / `D` | Steer | Barrel roll |
| `Q` / `E` | – | Yaw |
| `Shift` | Rear thrusters | Rear thrusters |
| `Space` | Lift jets (hop) | Lift jets (hover / soften landing) |
| `F` | Toggle fan suction | |
| `C` | Cycle camera: chase, broadcast, cockpit | |
| `R` | Reset car | |
| `1` / `2` | Spawn at The Ramp / The Kickflip | |
| `M` | Mute | |
| `H` | Show / hide controls (pauses) | |

Touch devices get on-screen buttons. The HUD shows speed, G-force, altitude, pitch and roll.

## Leaderboard

Players enter a driver name on the start screen; it can be changed later in the controls panel (`H`). A run ends when you wreck or press `R`. Its score is posted, and the next run starts from zero. `1`, `2`, and the pause-menu spawn buttons only move the car, so the current score stays. Each name keeps only its best score.

- **API**: `api/leaderboard.ts` is a Vercel Function (`GET` returns the top 20, `POST { name, score }` records a run). It stores scores in a Redis sorted set through Upstash's REST API.
- **Storage setup on Vercel**: in your Vercel project, open **Storage** (or the Marketplace), add **Upstash Redis** (the free tier is enough), and connect it to the project. That sets `KV_REST_API_URL` and `KV_REST_API_TOKEN` (or `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN`), then redeploy. Until storage is connected, the API answers `503` and the game falls back to a leaderboard saved on each player's device.
- **Local development**: `npm run dev` serves the same API from a Vite plugin. It uses Redis if those variables are set, otherwise a JSON file at `.data/leaderboard.json` (gitignored).
- **Static hosts** (GitHub Pages and similar) have no API, so they always use the on-device leaderboard.

Names are limited to 16 letters, numbers, spaces, dots, dashes and underscores, and scores are capped at 250,000. Scores are calculated in the browser, so a determined player could post a fake one. Treat the board as a fun leaderboard, not a tamper-proof one.

## Visitor tracking (internal)

There are two layers, and both are private to you.

1. **Vercel Web Analytics**: page views and visitors, with charts, in the Vercel dashboard. Turn it on in your Vercel project under **Analytics → Enable**. It's cookie-free, and the script is already included (`@vercel/analytics` in `src/analytics.ts`).
2. **Game stats endpoint**: `api/stats.ts` counts visits, unique visitors (one random ID per browser, counted approximately with Redis HyperLogLog), games started, share taps, visits that arrived from a shared link, runs posted, and drivers on the leaderboard, both in total and per day. Counters are stored in the same Upstash Redis database as the leaderboard; daily counters expire after 120 days, and no IP addresses or names are stored. To read them:
   - In Vercel, go to **Settings → Environment Variables** and add `STATS_KEY` set to a long random secret (for example, the output of `openssl rand -hex 24`). Then redeploy.
   - Open `https://<your-site>/api/stats?key=<STATS_KEY>&days=30`, or run `curl -H "Authorization: Bearer <STATS_KEY>" https://<your-site>/api/stats`.

   Without `STATS_KEY`, the endpoint keeps recording but refuses to show the numbers.

3. **Feedback**: a Feedback button on the start screen, the pause screen, and the wrecked screen. A note is a choice (bug, idea, or feels good), up to 280 characters, and a line of context (phone or desktop, the score, and which screen it came from). The driver name is included only if they tick the box. Notes are stored in the same Redis list, capped at 500, and a browser can send one every 3 minutes. Read them with the same key: `https://<your-site>/api/feedback?key=<STATS_KEY>`. Without Redis the dev server keeps notes in `.data/feedback.json`.

## Sharing

Pasting the site link into iMessage, WhatsApp, Discord or X shows `public/og.png` with the title and description from `index.html`. The address in those tags is `VITE_SITE_URL` in `.env` (currently `https://roadster-dash.vercel.app`). To shoot a new card, run `npm run dev`, then `npm run og`.

**Share my best** is in the controls panel. **Share run** is on the wrecked screen. Finishing every run-sheet objective shows **Brag about it** once. Phones open the system share sheet. Other browsers get Copy, X and WhatsApp. Shared links use `?ref=share`, and the stats page counts those arrivals as `visitsFromShares`.

itch.io has no field for an outside address. Create an HTML project and upload `itch/index.html` on its own (not in a zip). Embed options appear after the upload; pick "Click to launch in fullscreen" and turn on mobile friendly. The page frames the live site, so the leaderboard still works. Put the same URL in the project description too.

## Run sheet (objectives)

1. Climb the vertical wall of The Ramp.
2. Stop upside down at the top for 2 seconds. Creep up slowly, then brake once you're inverted.
3. Drive off the lip and land on all four wheels. Roll with `A`/`D`, then hold `Space` to slow the fall.
4. Kickflip over the entire parked lineup. From a rolling start, hold `Space` at the launch line, do at least one full barrel roll, and land clean.
5. Do 0–60 mph in under 1 second. Hold `Shift` and `W` from a standstill.

Your progress and best score are saved in `localStorage`.

## Project layout

- `src/track.ts`: ramp profiles (lines and arcs), surface frames, and deck mesh generation.
- `src/vehicle.ts`: driving, wall-riding, flight, landing and crash physics.
- `src/carModel.ts`: the procedural Roadster model and thruster plumes.
- `src/world.ts`: the environment, The Ramp, the launch line, parked lineup, crowd, colliders and spawn points.
- `src/main.ts`: game loop, cameras, stunt detection and scoring, and the HUD.
- `src/leaderboard.ts`: client for the leaderboard API with the on-device fallback.
- `api/leaderboard.ts`: the leaderboard Vercel Function and its Redis store.
- `api/stats.ts`: private visit, visitor, game-start and share counters.
- `api/feedback.ts`: private feedback notes.
- `src/analytics.ts`: Vercel Web Analytics and the stats pings.
- `src/share.ts`: the text a player shares after a run.
- `public/og.png`: the image shown when the link is pasted into a chat. Rebuild it with `npm run og` while `npm run dev` is running.
- `itch/index.html`: a one-file page that embeds the live site, for an itch.io HTML project.
- `vite.config.ts`: serves the `api/` functions during `npm run dev`.
- `src/audio.ts`: synthesized motor, thruster and fan sounds.
- `src/particles.ts`: vapor, dust and spark particles.
