# Roadster: The Ramp

A browser 3D stunt-driving game that recreates the stunts from the October 2026 Tesla Roadster reveal in Waco, Texas. You drive the new Roadster up a multi-story ramp on fan-suction downforce, hang upside down at the top, drive off the inverted lip, and use the cold-gas thrusters to roll back onto your wheels. There's also the "kickflip": a rolling-start, thrusters-only leap (no ramp, like the reveal) over the Tesla lineup (Model 3, Model Y, Cybertruck, Semi, Cybercab).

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

## Run sheet (objectives)

1. Climb the vertical wall of The Ramp.
2. Stop upside down at the top for 2 seconds. Creep up slowly, then brake once you're inverted.
3. Drive off the lip and land on all four wheels. Roll with `A`/`D`, then hold `Space` to slow the fall.
4. Kickflip over the entire Tesla lineup. From a rolling start, hold `Space` at the launch line, do at least one full barrel roll, and land clean.
5. Do 0–60 mph in under 1 second. Hold `Shift` and `W` from a standstill.

Your progress and best score are saved in `localStorage`.

## Project layout

- `src/track.ts`: ramp profiles (lines and arcs), surface frames, and deck mesh generation.
- `src/vehicle.ts`: driving, wall-riding, flight, landing and crash physics.
- `src/carModel.ts`: the procedural Roadster model and thruster plumes.
- `src/world.ts`: the environment, The Ramp, the launch line, Tesla lineup, crowd, colliders and spawn points.
- `src/main.ts`: game loop, cameras, stunt detection and scoring, and the HUD.
- `src/audio.ts`: synthesized motor, thruster and fan sounds.
- `src/particles.ts`: vapor, dust and spark particles.
