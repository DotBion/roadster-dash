import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import './style.css';
import { buildWorld } from './world';
import { Vehicle, AIR_MAX, type VehicleListener } from './vehicle';
import { RoadsterModel } from './carModel';
import { Input } from './input';
import { GameAudio } from './audio';
import { Particles } from './particles';
import type { RampPath } from './track';
import { startAnalytics, trackGameStart, trackShare, visitorId } from './analytics';
import { shareText } from './share';
import { Leaderboard, sanitizeName, saveName, savedName, type BoardState } from './leaderboard';

type ObjectiveId = 'wall' | 'inverted' | 'loopExit' | 'kickflip' | 'zero60';
const OBJECTIVES: { id: ObjectiveId; text: string }[] = [
  { id: 'wall', text: 'Climb the vertical wall of The Ramp' },
  { id: 'inverted', text: 'Stop upside down at the top for 2 seconds' },
  { id: 'loopExit', text: 'Drive off the lip and land on all four wheels' },
  { id: 'kickflip', text: 'Kickflip over the entire parked lineup' },
  { id: 'zero60', text: '0–60 mph in under 1 second (hold Shift)' },
];
type CamMode = 'chase' | 'broadcast' | 'hood';
const CAM_LABEL: Record<CamMode, string> = { chase: 'Chase', broadcast: 'Broadcast', hood: 'Cockpit' };

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const touchUI = window.matchMedia('(pointer: coarse)').matches;
document.body.classList.toggle('touch', touchUI);
const TOUCH_WORDS: [RegExp, string][] = [
  [/\bA\/D\b/g, '◀ ▶'],
  [/\bW\/S\b/g, '▲ ▼'],
  [/\bShift\b/g, 'THRUST'],
  [/\bSpace\b/g, 'LIFT'],
];
const keyText = (s: string) => (touchUI ? TOUCH_WORDS.reduce((t, [re, w]) => t.replace(re, w), s) : s);

const canvas = $<HTMLCanvasElement>('scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.7;
const camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.1, 4000);
const world = buildWorld(scene);
const model = new RoadsterModel();
scene.add(model.root);
const particles = new Particles();
scene.add(particles.points);
particles.setScale(window.innerHeight);

const audio = new GameAudio();
const input = new Input($('touch'));

const saved = JSON.parse(localStorage.getItem('roadster-ramp') ?? '{}') as { best?: number; done?: ObjectiveId[] };
const state = {
  started: false,
  paused: false,
  score: 0,
  best: saved.best ?? 0,
  done: new Set<ObjectiveId>(saved.done ?? []),
  spawn: 0,
  cam: 'chase' as CamMode,
  shake: 0,
  crashedAt: 0,
  invertedHold: 0,
  invertedAwarded: false,
  rampSession: { wall: false, inverted: false },
  air: { active: false, time: 0, roll: 0, pitch: 0, yaw: 0, from: null as RampPath | null, fromLip: false, overLineup: false, peak: 0 },
  zero60: { armed: false, running: false, t: 0, best: null as number | null },
  lastScore: 0,
  standing: null as { rank: number; score: number } | null,
};

function persist() {
  localStorage.setItem('roadster-ramp', JSON.stringify({ best: state.best, done: [...state.done] }));
}

// ---------- HUD ----------
const hud = {
  root: $('hud'),
  objectives: $('objectives'),
  score: $('score'),
  best: $('best'),
  rank: $('rank'),
  zero60: $('zero60'),
  live: $('live-trick'),
  popups: $('popups'),
  mode: $('mode'),
  speed: $('speed'),
  tG: $('t-g'),
  tAlt: $('t-alt'),
  tPitch: $('t-pitch'),
  tRoll: $('t-roll'),
  airKg: $('air-kg'),
  airBar: $('air-bar'),
  fans: $('chip-fans'),
  main: $('chip-main'),
  lift: $('chip-lift'),
  camLabel: $('cam-label'),
};

function renderObjectives() {
  hud.objectives.innerHTML = OBJECTIVES.map(
    (o) => `<li class="${state.done.has(o.id) ? 'done' : ''}"><span class="tick">${state.done.has(o.id) ? '✓' : ''}</span>${keyText(o.text)}</li>`,
  ).join('');
  $('obj-count').textContent = `${OBJECTIVES.filter((o) => state.done.has(o.id)).length}/${OBJECTIVES.length}`;
}

function setObjectivesOpen(open: boolean) {
  $('objectives-panel').classList.toggle('collapsed', !open);
  $('objectives-toggle').setAttribute('aria-expanded', String(open));
}
setObjectivesOpen(!touchUI);
$('objectives-toggle').addEventListener('click', () => setObjectivesOpen($('objectives-panel').classList.contains('collapsed')));

function popup(text: string, sub = '', tone: 'good' | 'big' | 'info' | 'bad' = 'good') {
  const el = document.createElement('div');
  el.className = `popup ${tone}`;
  el.innerHTML = `<strong>${keyText(text)}</strong>${sub ? `<span>${keyText(sub)}</span>` : ''}`;
  hud.popups.prepend(el);
  while (hud.popups.children.length > 4) hud.popups.lastElementChild?.remove();
  setTimeout(() => el.classList.add('out'), 2600);
  setTimeout(() => el.remove(), 3200);
}

function addScore(points: number) {
  state.score += Math.round(points);
  if (state.score > state.best) {
    state.best = state.score;
    persist();
  }
}

// ---------- Leaderboard ----------
const board = new Leaderboard();
let boardState: BoardState | null = null;
let driver = sanitizeName(savedName()) ?? '';

const escapeHtml = (t: string) => t.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function renderBoards() {
  document.querySelectorAll<HTMLElement>('[data-board]').forEach((el) => {
    const limit = Number(el.dataset.boardLimit ?? 10);
    if (!boardState) {
      el.innerHTML = `<h3>Leaderboard</h3><p class="board-empty">Loading scores…</p>`;
      return;
    }
    const { mode, entries } = boardState;
    const title = mode === 'global' ? 'Global leaderboard' : 'Leaderboard <em>· this device</em>';
    const note =
      mode === 'local'
        ? '<p class="board-note">The online leaderboard isn’t reachable here, so scores are saved on this device.</p>'
        : '';
    const shown = entries.slice(0, limit);
    const mineIndex = entries.findIndex((e) => e.name === driver);
    const rows = shown
      .map(
        (e, i) =>
          `<li class="${e.name === driver ? 'me' : ''}"><span class="pos">${i + 1}</span><span class="who">${escapeHtml(e.name)}</span><span class="pts">${e.score.toLocaleString()}</span></li>`,
      )
      .join('');
    const extra =
      mineIndex >= limit
        ? `<li class="me gap"><span class="pos">${mineIndex + 1}</span><span class="who">${escapeHtml(driver)}</span><span class="pts">${entries[mineIndex].score.toLocaleString()}</span></li>`
        : '';
    const body = shown.length
      ? `<ol>${rows}${extra}</ol>`
      : '<p class="board-empty">No scores yet. Land a stunt and wreck (or press R) to post the first one.</p>';
    el.innerHTML = `<h3>${title}</h3>${body}${note}`;
  });
  const listed = boardState?.entries.findIndex((e) => e.name === driver) ?? -1;
  if (boardState && listed >= 0) state.standing = { rank: listed + 1, score: boardState.entries[listed].score };
  const myRank = boardState?.rank ?? (listed >= 0 ? listed + 1 : state.standing?.rank ?? null);
  hud.rank.textContent = myRank ? `#${myRank}` : '—';
}

async function refreshBoard() {
  boardState = await board.load();
  renderBoards();
}

/** Ends the current run: banks its score on the leaderboard and starts the next run from zero. */
async function endRun(): Promise<string> {
  const score = state.score;
  state.lastScore = score;
  state.score = 0;
  if (score <= 0) return '';
  const result = await board.submit(driver, score);
  if (!result) return '';
  boardState = result;
  if (result.rank && result.best) state.standing = { rank: result.rank, score: result.best };
  if (result.best !== null && result.best > state.best) {
    state.best = result.best;
    persist();
  }
  renderBoards();
  const where = result.mode === 'global' ? 'globally' : 'on this device';
  const rank = result.rank ? `#${result.rank} ${where}` : '';
  const pb = result.best !== null && result.best === score ? 'New personal best!' : result.best ? `Your best: ${result.best.toLocaleString()}` : '';
  return [`Run score <strong>${score.toLocaleString()}</strong>`, rank, pb].filter(Boolean).join(' · ');
}

function setDriver(raw: string): boolean {
  const name = sanitizeName(raw);
  if (!name) return false;
  driver = name;
  saveName(name);
  document.querySelectorAll<HTMLInputElement>('[data-name-input]').forEach((i) => (i.value = name));
  renderBoards();
  return true;
}

function complete(id: ObjectiveId) {
  if (state.done.has(id)) return;
  state.done.add(id);
  persist();
  renderObjectives();
  audio.chime();
  const o = OBJECTIVES.find((x) => x.id === id)!;
  popup('Run sheet ✓', o.text, 'big');
  if (state.done.size === OBJECTIVES.length && !sessionStorage.getItem(BRAG_KEY)) $('brag').classList.remove('hidden');
}

// ---------- Vehicle events ----------
const listener: VehicleListener = {
  onLaunch(ramp, fromLip) {
    state.air = { active: true, time: 0, roll: 0, pitch: 0, yaw: 0, from: ramp, fromLip, overLineup: false, peak: vehicle.pos.y };
  },
  onAttach() {
    state.rampSession = { wall: false, inverted: false };
    state.invertedHold = 0;
  },
  onLand(impact, ramp) {
    const a = state.air;
    state.air.active = false;
    if (impact > 8) state.shake = Math.min(1, impact / 30);
    particles.burst(vehicle.pos, Math.min(60, 10 + impact * 3), 3 + impact * 0.3, 0x9c8b78, 1.2, 1.2, 0);
    if (a.time < 0.45) return;

    const tricks: string[] = [];
    let pts = a.time * 120;
    const halfRolls = Math.floor((Math.abs(a.roll) + 0.6) / Math.PI);
    const fullRolls = Math.floor(halfRolls / 2);
    const flips = Math.floor((Math.abs(a.pitch) + 0.9) / (Math.PI * 2));
    const spins = Math.floor((Math.abs(a.yaw) + 0.7) / (Math.PI * 2));
    if (fullRolls > 0) {
      tricks.push(fullRolls === 1 ? 'Barrel Roll' : `${fullRolls}× Barrel Roll`);
      pts += fullRolls * 700;
    }
    if (halfRolls % 2 === 1) {
      tricks.push('Half Roll');
      pts += 350;
    }
    if (flips > 0) {
      tricks.push(`${flips > 1 ? `${flips}× ` : ''}${a.pitch > 0 ? 'Front Flip' : 'Backflip'}`);
      pts += flips * 900;
    }
    if (spins > 0) {
      tricks.push(`${spins * 360}° Spin`);
      pts += spins * 500;
    }
    if (impact < 6) {
      tricks.push('Feather Landing');
      pts += 250;
    }

    const clearedLineup = a.overLineup && vehicle.pos.z > world.lineupZone.max.z && !ramp;
    if (clearedLineup) {
      if (fullRolls > 0) {
        tricks.unshift('KICKFLIP');
        pts += 3000;
        complete('kickflip');
      } else {
        tricks.unshift('Lineup Cleared');
        pts += 1500;
      }
    }
    if (a.from === world.bigRamp && a.fromLip && !ramp) {
      tricks.unshift('Off The Lip');
      pts += 1500;
      complete('loopExit');
    }

    addScore(pts);
    popup(tricks.length ? tricks.join(' + ') : 'Clean Landing', `+${Math.round(pts)} · ${a.time.toFixed(1)}s air · ${Math.round(a.peak)} m peak`, clearedLineup || a.fromLip ? 'big' : 'good');
  },
  onCrash(reason) {
    state.air.active = false;
    state.crashedAt = performance.now();
    state.shake = 1;
    audio.bang();
    particles.burst(vehicle.pos.clone().add(new THREE.Vector3(0, 0.6, 0)), 120, 14, 0xffa040, 0.5, 0.9);
    particles.burst(vehicle.pos.clone().add(new THREE.Vector3(0, 0.6, 0)), 60, 5, 0x55575c, 2.4, 2.4, 0.6);
    $('crash-reason').textContent = keyText(reason);
    const result = $('run-result');
    result.innerHTML = state.score > 0 ? 'Posting your score…' : 'No points this run.';
    $('crash').classList.remove('hidden');
    void endRun().then((text) => {
      if (text) result.innerHTML = text;
    });
  },
};

const vehicle = new Vehicle(world.ramps, world.colliders, listener);

function respawn(index = state.spawn, keepScore = false) {
  // R and the wrecked-screen reset end the run. Spawn switches (1, 2, and the pause-menu buttons) only move the car.
  if (!keepScore && state.started && vehicle.mode !== 'wrecked' && state.score > 0) {
    const banked = state.score;
    void endRun().then((text) => text && popup(`Run banked: ${banked.toLocaleString()}`, text.replace(/<[^>]+>/g, ''), 'info'));
  }
  state.spawn = index;
  const sp = world.spawns[index];
  vehicle.reset(sp.pos, sp.yaw);
  state.air.active = false;
  state.zero60.armed = false;
  state.zero60.running = false;
  $('crash').classList.add('hidden');
  snapCamera();
}

// ---------- Camera ----------
const camPos = new THREE.Vector3();
const camUp = new THREE.Vector3(0, 1, 0);
const look = new THREE.Vector3();

function chaseTarget(outPos: THREE.Vector3, outUp: THREE.Vector3, outLook: THREE.Vector3) {
  const fwd = vehicle.forward;
  const up = vehicle.up;
  const sp = vehicle.speedAbs;
  const dist = 8.5 + Math.min(sp, 80) * 0.035;
  if (vehicle.mode === 'ramp') {
    outUp.copy(up);
    outPos.copy(vehicle.pos).addScaledVector(fwd, -dist).addScaledVector(up, 3.2);
    outLook.copy(vehicle.pos).addScaledVector(up, 1.1).addScaledVector(fwd, 3);
    return;
  }
  outUp.set(0, 1, 0);
  const dir = new THREE.Vector3();
  if (vehicle.mode === 'air' || vehicle.mode === 'wrecked') {
    dir.set(vehicle.vel.x, 0, vehicle.vel.z);
    if (dir.lengthSq() < 4) dir.set(fwd.x, 0, fwd.z);
  } else {
    dir.set(fwd.x, 0, fwd.z);
    if (vehicle.speed < -1) dir.negate();
  }
  if (dir.lengthSq() < 1e-4) dir.set(0, 0, 1);
  dir.normalize();
  const height = vehicle.mode === 'air' ? 4.2 : 3.0;
  outPos.copy(vehicle.pos).addScaledVector(dir, -dist).add(new THREE.Vector3(0, height, 0));
  outLook.copy(vehicle.pos).add(new THREE.Vector3(0, 1.1, 0)).addScaledVector(dir, 3);
}

function snapCamera() {
  chaseTarget(camPos, camUp, look);
  camera.position.copy(camPos);
  camera.up.copy(camUp);
  camera.lookAt(look);
}

function updateCamera(dt: number) {
  const tgtPos = new THREE.Vector3();
  const tgtUp = new THREE.Vector3();
  const tgtLook = new THREE.Vector3();
  let fov = 62;

  if (state.cam === 'broadcast') {
    let best = world.broadcastCams[0];
    let bestD = Infinity;
    for (const c of world.broadcastCams) {
      const d = c.distanceTo(vehicle.pos);
      if (d < bestD) {
        bestD = d;
        best = c;
      }
    }
    camera.position.copy(best);
    camera.up.set(0, 1, 0);
    look.lerp(vehicle.pos.clone().add(new THREE.Vector3(0, 1, 0)), 1 - Math.exp(-dt * 10));
    camera.lookAt(look);
    fov = THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(2 * Math.atan(9 / Math.max(bestD, 1))), 10, 60);
  } else if (state.cam === 'hood') {
    const fwd = vehicle.forward;
    const up = vehicle.up;
    camera.position.copy(vehicle.pos).addScaledVector(up, 1.08).addScaledVector(fwd, -0.2);
    camera.up.copy(up);
    camera.lookAt(camera.position.clone().addScaledVector(fwd, 10));
    fov = 75 + Math.min(vehicle.speedAbs, 100) * 0.1;
  } else {
    chaseTarget(tgtPos, tgtUp, tgtLook);
    const k = 1 - Math.exp(-dt * (vehicle.mode === 'ramp' ? 7 : 5));
    camPos.lerp(tgtPos, k);
    camUp.lerp(tgtUp, 1 - Math.exp(-dt * 3.5)).normalize();
    look.lerp(tgtLook, 1 - Math.exp(-dt * 12));
    if (vehicle.mode !== 'ramp') camPos.y = Math.max(camPos.y, 0.8);
    camera.position.copy(camPos);
    camera.up.copy(camUp);
    camera.lookAt(look);
    fov = 62 + Math.min(vehicle.speedAbs, 100) * 0.13;
  }

  if (state.shake > 0.001) {
    camera.position.add(new THREE.Vector3((Math.random() - 0.5) * state.shake, (Math.random() - 0.5) * state.shake, (Math.random() - 0.5) * state.shake));
    state.shake *= Math.exp(-dt * 4);
  }
  camera.fov += (fov - camera.fov) * (1 - Math.exp(-dt * 4));
  camera.updateProjectionMatrix();
}

// ---------- Per-step game logic ----------
const nozzleLocal = [-0.72, -0.24, 0.24, 0.72].map((x) => new THREE.Vector3(x, 0.38, -2.5));
const liftLocal = [
  [-0.75, 1.3],
  [0.75, 1.3],
  [-0.75, -1.3],
  [0.75, -1.3],
].map(([x, z]) => new THREE.Vector3(x, 0.1, z));

function emitThrusters() {
  const fwd = vehicle.forward;
  const up = vehicle.up;
  const base = vehicle.vel.clone().multiplyScalar(0.6);
  if (vehicle.mainOn) {
    for (const n of nozzleLocal) {
      const p = n.clone().applyQuaternion(vehicle.quat).add(vehicle.pos);
      particles.emit(p, base.clone().addScaledVector(fwd, -30), { life: 0.55, size: 0.55, color: 0xeaf2ff, drag: 3, spread: 3 });
    }
  }
  if (vehicle.liftOn) {
    for (const n of liftLocal) {
      const p = n.clone().applyQuaternion(vehicle.quat).add(vehicle.pos);
      particles.emit(p, base.clone().addScaledVector(up, -22), { life: 0.5, size: 0.6, color: 0xf2f6ff, drag: 3, spread: 4 });
    }
  }
}

function gameStep(dt: number) {
  const c = input.read();
  vehicle.step(dt, c);

  if (vehicle.mode === 'air' && state.air.active) {
    const a = state.air;
    a.time += dt;
    a.roll += vehicle.omega.z * dt;
    a.pitch += vehicle.omega.x * dt;
    a.yaw += vehicle.omega.y * dt;
    a.peak = Math.max(a.peak, vehicle.pos.y);
    const z = world.lineupZone;
    if (vehicle.pos.x > z.min.x && vehicle.pos.x < z.max.x && vehicle.pos.z > z.min.z && vehicle.pos.z < z.max.z) a.overLineup = true;
  }

  if (vehicle.mode === 'ramp' && vehicle.ramp === world.bigRamp) {
    const th = vehicle.rampTheta;
    if (!state.rampSession.wall && th > THREE.MathUtils.degToRad(85)) {
      state.rampSession.wall = true;
      addScore(250);
      popup('Wall Ride', '+250 · 2 G of fan suction', 'good');
      complete('wall');
    }
    const inverted = Math.cos(th) < -0.7;
    if (inverted && !state.rampSession.inverted) {
      state.rampSession.inverted = true;
      addScore(400);
      popup('Upside Down', '+400', 'good');
    }
    if (inverted && Math.abs(vehicle.speed) < 1.2) {
      state.invertedHold += dt;
      if (state.invertedHold > 2 && !state.invertedAwarded) {
        state.invertedAwarded = true;
        addScore(1200);
        popup('Inverted Hang', '+1200 · "This car really sucks."', 'big');
        complete('inverted');
      }
    } else {
      state.invertedHold = 0;
      state.invertedAwarded = false;
    }
  }

  const z6 = state.zero60;
  if (vehicle.mode === 'ground') {
    if (Math.abs(vehicle.speed) < 0.3 && c.throttle === 0 && !c.boost) {
      z6.armed = true;
      z6.running = false;
    } else if (z6.armed && vehicle.speed > 0.3) {
      z6.armed = false;
      z6.running = true;
      z6.t = 0;
    }
    if (z6.running) {
      z6.t += dt;
      if (vehicle.speed >= 26.82) {
        z6.running = false;
        if (z6.best === null || z6.t < z6.best) z6.best = z6.t;
        popup(`0–60 mph: ${z6.t.toFixed(2)} s`, z6.t < 1 ? 'Quicker than any production car' : 'Hold Shift from a standstill for the full launch', z6.t < 1 ? 'big' : 'info');
        if (z6.t < 1) {
          addScore(800);
          complete('zero60');
        }
      } else if (c.brake > 0 || z6.t > 8) {
        z6.running = false;
      }
    }
  } else {
    z6.armed = false;
    z6.running = false;
  }
}

let hudTimer = 0;
let gSmooth = 1;
function updateHud(dt: number) {
  hudTimer -= dt;
  gSmooth += (vehicle.gLoad - gSmooth) * (1 - Math.exp(-dt * 8));
  const a = state.air;
  if (vehicle.mode === 'air' && a.active && a.time > 0.3) {
    const deg = (r: number) => Math.round(Math.abs(THREE.MathUtils.radToDeg(r)));
    const parts = [`AIR ${a.time.toFixed(1)}s`];
    if (deg(a.roll) > 30) parts.push(`ROLL ${deg(a.roll)}°`);
    if (deg(a.pitch) > 30) parts.push(`FLIP ${deg(a.pitch)}°`);
    if (deg(a.yaw) > 30) parts.push(`SPIN ${deg(a.yaw)}°`);
    hud.live.textContent = parts.join('  ·  ');
    hud.live.classList.add('show');
  } else {
    hud.live.classList.remove('show');
  }
  if (hudTimer > 0) return;
  hudTimer = 1 / 15;

  hud.score.textContent = state.score.toLocaleString();
  hud.best.textContent = state.best.toLocaleString();
  hud.zero60.textContent = state.zero60.best !== null ? `${state.zero60.best.toFixed(2)} s` : '—';
  hud.speed.textContent = String(Math.round(vehicle.speedAbs * 2.237));
  const modeText: Record<string, string> = { ground: 'GROUND', ramp: 'ON THE RAMP', air: 'FLIGHT', wrecked: 'WRECKED' };
  let mode = modeText[vehicle.mode];
  if (vehicle.mode === 'ramp') {
    const deg = Math.round(THREE.MathUtils.radToDeg(vehicle.rampTheta));
    mode = deg > 150 ? 'INVERTED' : deg > 80 ? 'VERTICAL' : `RAMP ${deg}°`;
  }
  hud.mode.textContent = mode;
  const fwd = vehicle.forward;
  const up = vehicle.up;
  const left = new THREE.Vector3(1, 0, 0).applyQuaternion(vehicle.quat);
  const pitch = THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp(fwd.y, -1, 1)));
  const roll = THREE.MathUtils.radToDeg(Math.atan2(left.y, up.y));
  hud.tG.textContent = `${gSmooth.toFixed(1)} G`;
  hud.tG.classList.toggle('hot', gSmooth > 2.5);
  hud.tAlt.textContent = `${Math.max(0, vehicle.pos.y).toFixed(vehicle.pos.y < 10 ? 1 : 0)} m`;
  hud.tPitch.textContent = `${pitch >= 0 ? '+' : ''}${Math.round(pitch)}°`;
  hud.tRoll.textContent = `${roll >= 0 ? '+' : ''}${Math.round(roll)}°`;
  hud.airKg.textContent = `${Math.round(vehicle.air)} kg`;
  const pct = (vehicle.air / AIR_MAX) * 100;
  hud.airBar.style.width = `${pct}%`;
  hud.airBar.classList.toggle('low', pct < 20);
  hud.fans.classList.toggle('on', vehicle.fans);
  hud.fans.textContent = vehicle.fans ? 'FANS 2G' : 'FANS OFF';
  hud.main.classList.toggle('on', vehicle.mainOn);
  hud.lift.classList.toggle('on', vehicle.liftOn);
  hud.camLabel.textContent = `Camera: ${CAM_LABEL[state.cam]} (C)`;
}

const CONTROLS: [string[], string, string?][] = [
  [['W', 'S'], 'Throttle / brake', 'air: pitch'],
  [['A', 'D'], 'Steer', 'air: barrel roll'],
  [['Q', 'E'], 'Yaw thrusters', 'air'],
  [['Shift'], 'Rear thrusters', '0–60 in <1 s'],
  [['Space'], 'Lift jets', 'launch, hover, soft landings'],
  [['F'], 'Fan suction on/off'],
  [['C'], 'Cycle camera'],
  [['R'], 'Reset car'],
  [['1'], 'Spawn: The Ramp', 'keeps your score'],
  [['2'], 'Spawn: The Kickflip', 'keeps your score'],
  [['M'], 'Mute'],
  [['H'], 'Show / hide controls'],
];
const TOUCH_CONTROLS: [string[], string, string?][] = [
  [['▲', '▼'], 'Throttle / brake', 'air: pitch'],
  [['◀', '▶'], 'Steer', 'air: barrel roll'],
  [['THRUST'], 'Rear thrusters', '0–60 in <1 s'],
  [['LIFT'], 'Lift jets', 'launch, hover, soft landings'],
  [['FANS'], 'Fan suction on/off'],
  [['CAM'], 'Cycle camera'],
  [['↺'], 'Reset car'],
  [['❚❚'], 'Pause and controls'],
];
$('help-close').innerHTML = touchUI ? 'Resume' : 'Resume <kbd>H</kbd>';
document.querySelector<HTMLElement>('[data-tip]')!.textContent = keyText(
  'Tip: keep the fans on to stick to the wall. If you come off upside down, roll with A/D, then hold Space to cushion the drop.',
);
document.querySelector<HTMLElement>('[data-help-tip]')!.textContent = keyText(
  'The Ramp: keep the fans on and you can stop anywhere on the wall. With the fans off you need speed; stall below vertical and you slide back down, stall past vertical and you fall. The Kickflip: no ramp, just a rolling start. Hold Space at the launch line, then roll with A/D.',
);
document.querySelectorAll<HTMLElement>('[data-controls]').forEach((el) => {
  el.innerHTML = (touchUI ? TOUCH_CONTROLS : CONTROLS).map(
    ([keys, label, note]) => `<div>${keys.map((k) => `<kbd>${k}</kbd>`).join('')} ${label}${note ? ` <em>(${note})</em>` : ''}</div>`,
  ).join('');
});

function setHelp(open: boolean) {
  state.paused = open;
  $('help').classList.toggle('hidden', !open);
  if (open) void refreshBoard();
  input.clearPressed();
}

function handleKeys() {
  if (input.consume('KeyR')) respawn();
  if (input.consume('Digit1')) {
    respawn(0, true);
    popup('The Ramp', 'Full throttle, keep the fans on. Your score stays.', 'info');
  }
  if (input.consume('Digit2')) {
    respawn(1, true);
    popup('The Kickflip', 'Rolling start, hold Space at the launch line, roll with A/D. Your score stays.', 'info');
  }
  if (input.consume('KeyF')) {
    vehicle.fans = !vehicle.fans;
    popup(vehicle.fans ? 'Fan suction ON' : 'Fan suction OFF', vehicle.fans ? '2 G of downforce' : 'You need real speed to stay on the wall now', 'info');
  }
  if (input.consume('KeyC')) {
    const order: CamMode[] = ['chase', 'broadcast', 'hood'];
    state.cam = order[(order.indexOf(state.cam) + 1) % order.length];
    if (state.cam === 'chase') snapCamera();
  }
  if (input.consume('KeyM')) popup(audio.toggleMute() ? 'Sound off' : 'Sound on', '', 'info');
}

// ---------- Main loop ----------
const FIXED = 1 / 120;
let acc = 0;
let last = performance.now();

function frame(now: number) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;

  if (!$('feedback-sheet').classList.contains('hidden')) {
    if (input.consume('Escape')) closeFeedback();
    input.clearPressed();
  } else if (input.consume('Escape') && !$('share-sheet').classList.contains('hidden')) $('share-sheet').classList.add('hidden');
  else if (state.started && (input.consume('KeyH') || (state.paused && input.consume('Escape')))) setHelp(!state.paused);

  if (state.started && !state.paused) {
    handleKeys();
    acc += dt;
    while (acc >= FIXED) {
      gameStep(FIXED);
      acc -= FIXED;
    }
    emitThrusters();
    const c = input.read();
    audio.update(vehicle.speedAbs, c.throttle, (vehicle.mainOn ? 1 : 0) * 0.7 + (vehicle.liftOn ? 0.5 : 0) + (vehicle.attitude.lengthSq() > 0 ? 0.15 : 0), vehicle.fans, vehicle.mode === 'ground' || vehicle.mode === 'ramp');
  } else {
    input.clearPressed();
    audio.update(0, 0, 0, false, false);
  }

  if (!state.paused) {
    model.update(vehicle, dt);
    particles.update(dt);
  }

  if (state.started) {
    updateCamera(dt);
    updateHud(dt);
  } else {
    const t = now / 1000;
    camera.position.set(Math.sin(t * 0.08) * 70 - 20, 22 + Math.sin(t * 0.2) * 4, Math.cos(t * 0.08) * 70 + 20);
    camera.up.set(0, 1, 0);
    camera.lookAt(0, 18, 40);
  }

  const sunDir = new THREE.Vector3(-0.55, 0.62, 0.56).normalize();
  world.sun.target.position.copy(vehicle.pos);
  world.sun.position.copy(vehicle.pos).addScaledVector(sunDir, 140);

  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}

function fitView() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setSize(w, h);
  camera.aspect = w / h;
  // Tall touch screens put the dashboard and thumb pad over the lower third; lift the scene above them.
  if (touchUI && h > w) camera.setViewOffset(w, h, 0, Math.round(h * 0.16), w, h);
  else camera.clearViewOffset();
  camera.updateProjectionMatrix();
  particles.setScale(h);
}
fitView();
window.addEventListener('resize', fitView);

$('start-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const field = $<HTMLInputElement>('driver-name');
  if (!field.value.trim()) field.value = `Driver ${Math.floor(1000 + Math.random() * 9000)}`;
  if (!setDriver(field.value)) {
    const hint = field.parentElement?.querySelector<HTMLElement>('[data-name-hint]');
    if (hint) {
      hint.textContent = 'Use letters, numbers, spaces, dots, dashes or underscores.';
      hint.classList.add('error');
    }
    field.focus();
    return;
  }
  field.blur();
  trackGameStart();
  state.started = true;
  $('start').classList.add('hidden');
  hud.root.classList.remove('hidden');
  if (touchUI) $('touch').classList.add('show');
  audio.start();
  respawn(0);
  popup('The Ramp', 'Floor it. Fans keep you on the wall.', 'info');
});
$('retry-btn').addEventListener('click', () => respawn());
$('help-btn').addEventListener('click', () => setHelp(true));
const BRAG_KEY = 'roadster-ramp-brag';

function hideBrag() {
  $('brag').classList.add('hidden');
  sessionStorage.setItem(BRAG_KEY, '1');
}

function currentShare(kind: 'run' | 'best') {
  const score = kind === 'run' ? state.lastScore : state.best;
  const rank = state.standing && state.standing.score === score ? state.standing.rank : null;
  return shareText({ kind, score, rank, stunts: [...state.done] });
}

function showShareSheet(text: string) {
  $('share-preview').textContent = text;
  $('share-status').textContent = '';
  const q = encodeURIComponent(text);
  $<HTMLAnchorElement>('share-x').href = `https://twitter.com/intent/tweet?text=${q}`;
  $<HTMLAnchorElement>('share-wa').href = `https://wa.me/?text=${q}`;
  $('share-sheet').classList.remove('hidden');
}

async function openShare(kind: 'run' | 'best') {
  const text = currentShare(kind);
  trackShare();
  if (typeof navigator.share === 'function') {
    try {
      await navigator.share({ text });
      hideBrag();
      return;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
    }
  }
  showShareSheet(text);
}

$('share-run').addEventListener('click', () => void openShare('run'));
$('share-best').addEventListener('click', () => void openShare('best'));
$('brag-share').addEventListener('click', () => void openShare('best'));
$('brag-dismiss').addEventListener('click', hideBrag);
$('share-close').addEventListener('click', () => $('share-sheet').classList.add('hidden'));
$('share-sheet').addEventListener('click', (e) => {
  if (e.target === $('share-sheet')) $('share-sheet').classList.add('hidden');
});
$('share-copy').addEventListener('click', async () => {
  const text = $('share-preview').textContent ?? '';
  let copied = false;
  try {
    await navigator.clipboard.writeText(text);
    copied = true;
  } catch {
    try {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.left = '-9999px';
      document.body.appendChild(area);
      area.select();
      copied = document.execCommand('copy');
      area.remove();
    } catch {
      copied = false;
    }
  }
  $('share-status').textContent = copied ? 'Copied. Paste it anywhere.' : 'Select the text above and copy it.';
  if (copied) hideBrag();
});
$('help-close').addEventListener('click', () => setHelp(false));

const FEEDBACK_AT = 'roadster-ramp-feedback-at';
const FEEDBACK_COOL = 3 * 60 * 1000;
type FeedbackWhere = 'start' | 'paused' | 'wrecked';
type FeedbackKind = 'bug' | 'idea' | 'good';
let feedbackWhere: FeedbackWhere = 'start';
let feedbackKind: FeedbackKind | null = null;
let feedbackPausedGame = false;
let feedbackThanks = 0;

function feedbackCooled() {
  return Date.now() - Number(localStorage.getItem(FEEDBACK_AT) || 0) < FEEDBACK_COOL;
}

function feedbackScore(where: FeedbackWhere) {
  if (where === 'start') return null;
  return where === 'wrecked' ? state.lastScore : state.score;
}

function feedbackMeta(where: FeedbackWhere) {
  const score = feedbackScore(where);
  return score ? `Includes your score of ${score.toLocaleString()}.` : '';
}

function refreshFeedbackSend() {
  const text = $<HTMLTextAreaElement>('feedback-text').value.trim();
  $<HTMLButtonElement>('feedback-send').disabled = feedbackCooled() || (!feedbackKind && !text);
}

function closeFeedback() {
  window.clearTimeout(feedbackThanks);
  $('feedback-sheet').classList.add('hidden');
  document.body.classList.remove('feedback-open');
  if (feedbackPausedGame) {
    state.paused = false;
    feedbackPausedGame = false;
  }
}

function openFeedback(where: FeedbackWhere) {
  feedbackWhere = where;
  $('feedback-compose').classList.remove('hidden');
  $('feedback-thanks').classList.add('hidden');
  const meta = feedbackMeta(where);
  $('feedback-meta').textContent = meta;
  $('feedback-meta').classList.toggle('hidden', !meta);
  const status = $('feedback-status');
  const cooled = feedbackCooled();
  status.textContent = cooled ? 'Got one a moment ago. Give it a few minutes.' : '';
  status.classList.toggle('error', cooled);
  refreshFeedbackSend();
  if (state.started && !state.paused) {
    state.paused = true;
    feedbackPausedGame = true;
    input.clearPressed();
  }
  document.body.classList.add('feedback-open');
  $('feedback-sheet').classList.remove('hidden');
  if (!touchUI) $<HTMLTextAreaElement>('feedback-text').focus();
}

function setFeedbackKind(kind: FeedbackKind) {
  feedbackKind = feedbackKind === kind ? null : kind;
  document.querySelectorAll<HTMLButtonElement>('#feedback-form [data-kind]').forEach((btn) => {
    const on = btn.dataset.kind === feedbackKind;
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  refreshFeedbackSend();
}

$('feedback-start').addEventListener('click', () => openFeedback('start'));
$('feedback-pause').addEventListener('click', () => openFeedback('paused'));
$('feedback-crash').addEventListener('click', () => openFeedback('wrecked'));
$('feedback-close').addEventListener('click', closeFeedback);
$('feedback-sheet').addEventListener('click', (e) => {
  if (e.target === $('feedback-sheet')) closeFeedback();
});
$('feedback-sheet').addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    e.preventDefault();
    closeFeedback();
  }
});
$<HTMLTextAreaElement>('feedback-text').addEventListener('input', refreshFeedbackSend);
document.querySelectorAll<HTMLButtonElement>('#feedback-form [data-kind]').forEach((btn) =>
  btn.addEventListener('click', () => setFeedbackKind(btn.dataset.kind as FeedbackKind)),
);
$('feedback-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = $<HTMLTextAreaElement>('feedback-text').value.trim();
  if (feedbackCooled() || (!feedbackKind && !text)) return;
  const send = $<HTMLButtonElement>('feedback-send');
  const status = $('feedback-status');
  send.disabled = true;
  status.textContent = '';
  status.classList.remove('error');
  const includeName = $<HTMLInputElement>('feedback-include-name').checked;
  const name = includeName ? sanitizeName(driver) || sanitizeName($<HTMLInputElement>('driver-name').value) : null;
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}api/feedback`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: visitorId(),
        kind: feedbackKind,
        text,
        device: touchUI ? 'phone' : 'desktop',
        screen: `${Math.round(window.innerWidth)}x${Math.round(window.innerHeight)}`,
        where: feedbackWhere,
        score: feedbackScore(feedbackWhere),
        ...(name ? { name } : {}),
      }),
    });
    if (res.status === 429) {
      localStorage.setItem(FEEDBACK_AT, String(Date.now()));
      status.textContent = 'Got one a moment ago. Give it a few minutes.';
      status.classList.add('error');
      refreshFeedbackSend();
      return;
    }
    if (!res.ok) {
      status.textContent = "Couldn't send. Try again.";
      status.classList.add('error');
      refreshFeedbackSend();
      return;
    }
    localStorage.setItem(FEEDBACK_AT, String(Date.now()));
    $<HTMLTextAreaElement>('feedback-text').value = '';
    $<HTMLInputElement>('feedback-include-name').checked = false;
    if (feedbackKind) setFeedbackKind(feedbackKind);
    $('feedback-compose').classList.add('hidden');
    $('feedback-thanks').classList.remove('hidden');
    feedbackThanks = window.setTimeout(closeFeedback, 900);
  } catch {
    status.textContent = "Couldn't send. Try again.";
    status.classList.add('error');
    refreshFeedbackSend();
  }
});
document.querySelectorAll<HTMLButtonElement>('[data-spot]').forEach((btn) =>
  btn.addEventListener('click', () => {
    setHelp(false);
    input.tap(`Digit${Number(btn.dataset.spot) + 1}`);
  }),
);
document.querySelector<HTMLFormElement>('[data-rename]')!.addEventListener('submit', (e) => {
  e.preventDefault();
  const form = e.currentTarget as HTMLFormElement;
  const field = form.querySelector<HTMLInputElement>('input')!;
  const hint = form.querySelector<HTMLElement>('[data-name-hint]')!;
  const ok = setDriver(field.value);
  hint.textContent = ok ? `Saved. Your next run posts as ${driver}.` : 'Use 1–16 letters, numbers, spaces, dots, dashes or underscores.';
  hint.classList.toggle('error', !ok);
  if (ok) field.blur();
});
document.querySelectorAll<HTMLInputElement>('[data-name-input]').forEach((i) => (i.value = driver));
window.addEventListener('pagehide', () => {
  if (state.score > 0) board.beacon(driver, state.score);
});
renderBoards();
void refreshBoard();
startAnalytics();

renderObjectives();
respawn(0);
requestAnimationFrame(frame);

// Exposed for automated play-testing from the console.
(window as unknown as { __game: unknown }).__game = { vehicle, world, state, respawn };
