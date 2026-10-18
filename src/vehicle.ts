import * as THREE from 'three';
import type { RampPath } from './track';

export type Mode = 'ground' | 'ramp' | 'air' | 'wrecked';

export interface Controls {
  throttle: number;
  brake: number;
  /** +1 = left */
  steer: number;
  /** +1 = nose down */
  pitch: number;
  /** +1 = roll right */
  roll: number;
  /** +1 = yaw left */
  yaw: number;
  boost: boolean;
  lift: boolean;
}

export interface Collider {
  box: THREE.Box3;
  label: string;
  /** Only blocks cars on the ground (e.g. the footprint under a ramp). */
  groundOnly?: boolean;
}

export interface VehicleListener {
  onLaunch(ramp: RampPath | null, fromLip: boolean): void;
  onLand(impact: number, onRamp: RampPath | null): void;
  onCrash(reason: string): void;
  onAttach(ramp: RampPath): void;
}

export const G = 9.81;
export const AIR_MAX = 250;
const SUCTION = 2 * G;
const MU = 1.35;
const ENGINE = 12.5;
const MAIN_THRUST = 22;
const LIFT_THRUST = 22;
const ROT_ACC = 7.5;
const BRAKE = 16;
const REVERSE = 6;
const WHEELBASE = 2.8;
const LAT_MAX = 20;
const AIR_MAIN_USE = 26;
const AIR_LIFT_USE = 16;
const AIR_ATT_USE = 4;
const AIR_RECHARGE = 9;
const LAND_UPRIGHT = 0.62;
const LAND_SPEED = 24;
const WORLD_LIMIT = 700;

const CORNERS = [
  new THREE.Vector3(1, 0, 2.25),
  new THREE.Vector3(-1, 0, 2.25),
  new THREE.Vector3(1, 0, -2.25),
  new THREE.Vector3(-1, 0, -2.25),
  new THREE.Vector3(1, 1.2, 2.0),
  new THREE.Vector3(-1, 1.2, 2.0),
  new THREE.Vector3(1, 1.2, -2.0),
  new THREE.Vector3(-1, 1.2, -2.0),
];

const tmpV = new THREE.Vector3();
const tmpV2 = new THREE.Vector3();
const tmpV3 = new THREE.Vector3();
const tmpQ = new THREE.Quaternion();
const tmpQ2 = new THREE.Quaternion();
const Y_AXIS = new THREE.Vector3(0, 1, 0);

function wrapAngle(a: number) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export class Vehicle {
  mode: Mode = 'ground';
  readonly pos = new THREE.Vector3();
  readonly quat = new THREE.Quaternion();
  readonly vel = new THREE.Vector3();
  /** Body-frame angular velocity while airborne. */
  readonly omega = new THREE.Vector3();
  speed = 0;
  yaw = 0;
  ramp: RampPath | null = null;
  s = 0;
  u = 0;
  psi = 0;
  rampTheta = 0;
  air = AIR_MAX;
  fans = true;
  steerSmooth = 0;
  wheelSpin = 0;
  mainOn = false;
  liftOn = false;
  readonly attitude = new THREE.Vector3();
  /** Felt acceleration in G for the HUD. */
  gLoad = 1;
  private rampCooldown = 0;
  private readonly ramps: RampPath[];
  private readonly colliders: Collider[];
  private readonly listener: VehicleListener;

  constructor(ramps: RampPath[], colliders: Collider[], listener: VehicleListener) {
    this.ramps = ramps;
    this.colliders = colliders;
    this.listener = listener;
  }

  get forward() {
    return tmpV3.set(0, 0, 1).applyQuaternion(this.quat).clone();
  }

  get up() {
    return new THREE.Vector3(0, 1, 0).applyQuaternion(this.quat);
  }

  get speedAbs() {
    return this.mode === 'air' || this.mode === 'wrecked' ? this.vel.length() : Math.abs(this.speed);
  }

  reset(pos: THREE.Vector3, yaw: number) {
    this.mode = 'ground';
    this.pos.copy(pos);
    this.yaw = yaw;
    this.speed = 0;
    this.vel.set(0, 0, 0);
    this.omega.set(0, 0, 0);
    this.ramp = null;
    this.air = AIR_MAX;
    this.steerSmooth = 0;
    this.quat.setFromAxisAngle(Y_AXIS, yaw);
    this.rampCooldown = 0;
  }

  step(dt: number, c: Controls) {
    this.rampCooldown = Math.max(0, this.rampCooldown - dt);
    const hasAir = this.air > 0.5;
    this.mainOn = c.boost && hasAir && this.mode !== 'wrecked';
    this.liftOn = c.lift && hasAir && this.mode !== 'wrecked';
    this.attitude.set(0, 0, 0);

    let use = 0;
    if (this.mainOn) use += AIR_MAIN_USE;
    if (this.liftOn) use += AIR_LIFT_USE;

    this.steerSmooth += (c.steer - this.steerSmooth) * Math.min(1, dt * 7);

    switch (this.mode) {
      case 'ground':
        this.stepGround(dt, c);
        break;
      case 'ramp':
        this.stepRamp(dt, c);
        break;
      case 'air':
        use += this.stepAir(dt, c, hasAir);
        break;
      case 'wrecked':
        this.stepWrecked(dt);
        break;
    }

    if (use > 0) this.air = Math.max(0, this.air - use * dt);
    else if (this.mode === 'ground' || this.mode === 'ramp') this.air = Math.min(AIR_MAX, this.air + AIR_RECHARGE * dt);

    if (this.mode === 'ground' || this.mode === 'ramp') this.wheelSpin += (this.speed / 0.36) * dt;
  }

  private driveAccel(c: Controls, grip: number) {
    const v = this.speed;
    let a = 0;
    if (c.throttle > 0) {
      if (v < -0.5) a += Math.min(BRAKE, grip) * c.throttle;
      else a += Math.min(ENGINE * Math.max(0.15, 1 - Math.max(v, 0) / 125), grip) * c.throttle;
    }
    if (c.brake > 0) {
      if (v > 0.5) a -= Math.min(BRAKE, grip) * c.brake;
      else if (v > -14) a -= Math.min(REVERSE, grip) * c.brake;
    }
    if (this.mainOn) a += MAIN_THRUST;
    const drag = 0.25 + 0.00055 * v * v + (c.throttle === 0 && c.brake === 0 ? 0.6 : 0);
    if (Math.abs(v) > 0.05) a -= Math.sign(v) * Math.min(drag, Math.abs(v) / 0.016);
    else if (c.throttle === 0 && !this.mainOn && c.brake === 0) this.speed = 0;
    return a;
  }

  private yawRate(gripLat: number) {
    const v = this.speed;
    const av = Math.abs(v);
    const delta = 0.6 / (1 + av / 16);
    const geometric = (av * Math.tan(delta)) / WHEELBASE;
    const limit = Math.min(LAT_MAX, gripLat) / Math.max(av, 1);
    return this.steerSmooth * Math.min(geometric, limit) * Math.sign(v);
  }

  private stepGround(dt: number, c: Controls) {
    const suction = this.fans ? SUCTION : 0;
    const N = this.liftOn ? G - LIFT_THRUST : G + suction;
    if (N < 0) {
      const fwd = tmpV.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
      this.vel.copy(fwd).multiplyScalar(this.speed);
      this.vel.y = 1.5;
      this.pos.y = 0.05;
      this.omega.set(0, 0, 0);
      this.mode = 'air';
      this.ramp = null;
      this.listener.onLaunch(null, false);
      return;
    }
    const grip = MU * N;
    const prevX = this.pos.x;
    const prevZ = this.pos.z;
    const drive = this.driveAccel(c, grip);
    this.speed += drive * dt;
    this.yaw += this.yawRate(grip) * dt;
    const lat = this.yawRate(grip) * this.speed;
    this.gLoad = Math.hypot(1, drive / G, lat / G);
    const fwd = tmpV.set(Math.sin(this.yaw), 0, Math.cos(this.yaw));
    this.pos.addScaledVector(fwd, this.speed * dt);
    this.pos.y = 0;
    this.pos.x = THREE.MathUtils.clamp(this.pos.x, -WORLD_LIMIT, WORLD_LIMIT);
    this.pos.z = THREE.MathUtils.clamp(this.pos.z, -WORLD_LIMIT, WORLD_LIMIT);
    this.quat.setFromAxisAngle(Y_AXIS, this.yaw);
    this.vel.copy(fwd).multiplyScalar(this.speed);

    const hit = this.hitCollider(true);
    if (hit) {
      if (Math.abs(this.speed) > 9) {
        this.crash(`You drove into the ${hit.label} at ${Math.round(Math.abs(this.speed) * 2.237)} mph.`);
      } else {
        this.pos.x = prevX;
        this.pos.z = prevZ;
        this.speed = -this.speed * 0.2;
      }
      return;
    }

    for (const ramp of this.ramps) {
      const local = ramp.worldToLocal(this.pos, tmpV2);
      if (Math.abs(local.x) <= ramp.width / 2 && local.z >= 0 && local.z <= ramp.flatLength + 2.5) {
        this.ramp = ramp;
        this.s = local.z;
        this.u = local.x;
        this.psi = wrapAngle(this.yaw - ramp.yaw);
        this.mode = 'ramp';
        this.listener.onAttach(ramp);
        break;
      }
    }
  }

  private stepRamp(dt: number, c: Controls) {
    const ramp = this.ramp!;
    const p = ramp.evaluate(this.s);
    this.rampTheta = p.theta;
    const cp = Math.cos(this.psi);
    const sp = Math.sin(this.psi);
    const kEff = p.kappa * cp * cp;
    const nUp = Math.cos(p.theta);
    const fwdUp = Math.sin(p.theta) * cp;
    const suction = this.fans ? SUCTION : 0;
    const lift = this.liftOn ? LIFT_THRUST : 0;
    const N = this.speed * this.speed * kEff + G * nUp + suction - lift;

    // Past vertical (or when the lift jets push off the deck) losing contact means falling off.
    // Below that, a car without enough normal force just loses grip and slides back down.
    const overhang = p.theta > THREE.MathUtils.degToRad(100);
    if (N < 0.3 && this.s > ramp.flatLength && (overhang || this.liftOn)) {
      this.updateRampPose();
      this.detach(false);
      return;
    }
    const grip = MU * Math.max(N, 0);
    const gravA = -G * fwdUp;
    const idle = c.throttle === 0 && c.brake === 0 && !this.mainOn;
    let drive: number;
    let feltT: number;
    if (idle && Math.abs(this.speed) < 1.5 && grip >= Math.abs(gravA) + 0.2) {
      // Hill hold: with enough suction the brakes keep the car parked on the wall.
      this.speed = 0;
      drive = 0;
      feltT = -gravA;
    } else {
      drive = this.driveAccel(c, grip);
      feltT = drive;
      this.speed += (drive + gravA) * dt;
    }
    this.gLoad = Math.hypot(this.speed * this.speed * kEff + G * nUp, feltT) / G;
    this.psi = wrapAngle(this.psi + this.yawRate(grip) * dt);
    this.s += this.speed * cp * dt;
    this.u += this.speed * sp * dt;

    if (this.s >= ramp.length) {
      this.s = ramp.length;
      this.updateRampPose();
      this.detach(true);
      return;
    }
    if (this.s < 0) {
      this.toGround(ramp);
      return;
    }
    if (Math.abs(this.u) > ramp.width / 2) {
      if (this.s <= ramp.flatLength) {
        this.toGround(ramp);
      } else {
        this.updateRampPose();
        this.detach(false);
      }
      return;
    }
    this.updateRampPose();
  }

  private toGround(ramp: RampPath) {
    this.mode = 'ground';
    this.yaw = ramp.yaw + this.psi;
    ramp.localToWorld(this.u, 0, Math.max(this.s, 0), this.pos);
    this.pos.y = 0;
    this.ramp = null;
    this.quat.setFromAxisAngle(Y_AXIS, this.yaw);
  }

  private updateRampPose() {
    const ramp = this.ramp!;
    const p = ramp.evaluate(this.s);
    ramp.localToWorld(this.u, p.y, p.z, this.pos);
    ramp.surfaceQuat(p.theta, this.quat);
    this.quat.multiply(tmpQ.setFromAxisAngle(Y_AXIS, this.psi));
    this.vel.set(0, 0, this.speed).applyQuaternion(this.quat);
  }

  private detach(fromLip: boolean) {
    const ramp = this.ramp!;
    const p = ramp.evaluate(this.s);
    const pitchRate = this.speed * Math.cos(this.psi) * p.kappa;
    const lat = ramp.lateralWorld(tmpV).multiplyScalar(-pitchRate);
    this.omega.copy(lat.applyQuaternion(tmpQ2.copy(this.quat).invert()));
    this.pos.addScaledVector(ramp.normalWorld(p.theta, tmpV2), 0.05);
    this.mode = 'air';
    this.rampCooldown = 0.6;
    this.listener.onLaunch(ramp, fromLip);
    this.ramp = null;
  }

  private stepAir(dt: number, c: Controls, hasAir: boolean): number {
    const fwd = tmpV.set(0, 0, 1).applyQuaternion(this.quat);
    const up = tmpV2.set(0, 1, 0).applyQuaternion(this.quat);
    const acc = tmpV3.set(0, -G, 0);
    if (this.mainOn) acc.addScaledVector(fwd, MAIN_THRUST);
    if (this.liftOn) acc.addScaledVector(up, LIFT_THRUST);
    acc.addScaledVector(this.vel, -0.00045 * this.vel.length());
    this.gLoad = acc.clone().add(new THREE.Vector3(0, G, 0)).length() / G;
    this.vel.addScaledVector(acc, dt);
    this.pos.addScaledVector(this.vel, dt);

    const input = [c.pitch, c.yaw * 0.75, c.roll];
    let use = 0;
    const axes: ('x' | 'y' | 'z')[] = ['x', 'y', 'z'];
    const anyInput = input.some((v) => Math.abs(v) > 0.05);
    for (let i = 0; i < 3; i++) {
      const ax = axes[i];
      if (Math.abs(input[i]) > 0.05 && hasAir) {
        this.omega[ax] += input[i] * ROT_ACC * dt;
        this.omega[ax] *= Math.exp(-0.15 * dt);
        this.attitude[ax] = Math.sign(input[i]);
      } else {
        this.omega[ax] *= Math.exp(-(hasAir ? 4.5 : 0.3) * dt);
      }
    }
    if (anyInput && hasAir) use += AIR_ATT_USE;

    // Attitude-control assist: gently rights the car when the pilot lets go.
    if (hasAir) {
      const bodyWorldUp = tmpV3.set(0, 1, 0).applyQuaternion(tmpQ2.copy(this.quat).invert());
      const err = new THREE.Vector3(0, 1, 0).cross(bodyWorldUp);
      if (Math.abs(c.pitch) < 0.05) this.omega.x += err.x * 6 * dt;
      if (Math.abs(c.roll) < 0.05) this.omega.z += err.z * 6 * dt;
    }

    const ang = this.omega.length();
    if (ang > 1e-6) {
      tmpQ.setFromAxisAngle(tmpV3.copy(this.omega).divideScalar(ang), ang * dt);
      this.quat.multiply(tmpQ).normalize();
    }

    let minY = Infinity;
    for (const corner of CORNERS) {
      const y = tmpV3.copy(corner).applyQuaternion(this.quat).add(this.pos).y;
      if (y < minY) minY = y;
    }
    if (minY <= 0) {
      this.landGround(minY);
      return use;
    }

    const hit = this.hitCollider(false);
    if (hit) {
      this.crash(`You flew into the ${hit.label}.`);
      return use;
    }

    if (this.rampCooldown <= 0) this.checkRampContact();
    return use;
  }

  private landGround(minY: number) {
    const up = this.up;
    const impact = -this.vel.y;
    if (up.y < LAND_UPRIGHT) {
      this.pos.y -= minY;
      this.crash(up.y < 0 ? 'You landed on the roof. Roll upright with A/D before touchdown.' : 'You landed on your side. Level out before touchdown.');
      return;
    }
    if (impact > LAND_SPEED) {
      this.pos.y -= minY;
      this.crash(`Touchdown at ${Math.round(impact * 2.237)} mph vertical. Hold Space to fire the lift jets and cushion the drop.`);
      return;
    }
    const fwd = this.forward;
    fwd.y = 0;
    if (fwd.lengthSq() < 0.01) fwd.set(this.vel.x, 0, this.vel.z);
    if (fwd.lengthSq() < 0.0001) fwd.set(0, 0, 1);
    fwd.normalize();
    this.yaw = Math.atan2(fwd.x, fwd.z);
    this.speed = fwd.dot(tmpV.set(this.vel.x, 0, this.vel.z)) * 0.92;
    this.pos.y = 0;
    this.mode = 'ground';
    this.omega.set(0, 0, 0);
    this.quat.setFromAxisAngle(Y_AXIS, this.yaw);
    this.listener.onLand(impact, null);
  }

  private checkRampContact() {
    for (const ramp of this.ramps) {
      const local = ramp.worldToLocal(this.pos, tmpV);
      if (Math.abs(local.x) > ramp.width / 2 + 0.2) continue;
      const smp = ramp.nearestSample(local);
      const ny = Math.cos(smp.theta);
      const nz = -Math.sin(smp.theta);
      const d = (local.y - smp.y) * ny + (local.z - smp.z) * nz;
      const along = (local.z - smp.z) * Math.cos(smp.theta) + (local.y - smp.y) * Math.sin(smp.theta);
      if (Math.abs(along) > 0.6 || d > 0.1 || d < -1.6) continue;
      if (smp.s <= ramp.flatLength && Math.abs(local.x) <= ramp.width / 2) continue;

      const n = ramp.normalWorld(smp.theta, tmpV2);
      const up = this.up;
      const impact = -this.vel.dot(n);
      if (up.dot(n) < LAND_UPRIGHT || impact > LAND_SPEED) {
        this.crash(`You slammed into ${ramp.name}.`);
        return;
      }
      const t = ramp.tangentWorld(smp.theta);
      const lat = ramp.lateralWorld();
      const f = this.forward;
      this.ramp = ramp;
      this.s = smp.s;
      this.u = THREE.MathUtils.clamp(local.x, -ramp.width / 2, ramp.width / 2);
      this.psi = Math.atan2(f.dot(lat), f.dot(t));
      const dir = t.multiplyScalar(Math.cos(this.psi)).addScaledVector(lat, Math.sin(this.psi));
      this.speed = this.vel.dot(dir);
      this.mode = 'ramp';
      this.omega.set(0, 0, 0);
      this.updateRampPose();
      this.listener.onLand(impact, ramp);
      return;
    }
  }

  private stepWrecked(dt: number) {
    this.vel.y -= G * dt;
    this.pos.addScaledVector(this.vel, dt);
    if (this.pos.y < 0.4) {
      this.pos.y = 0.4;
      this.vel.y = Math.abs(this.vel.y) * 0.3;
      this.vel.x *= 0.7;
      this.vel.z *= 0.7;
      this.omega.multiplyScalar(0.7);
    }
    const ang = this.omega.length();
    if (ang > 1e-6) {
      tmpQ.setFromAxisAngle(tmpV.copy(this.omega).divideScalar(ang), ang * dt);
      this.quat.multiply(tmpQ).normalize();
    }
  }

  crash(reason: string) {
    if (this.mode === 'wrecked') return;
    if (this.mode !== 'air') this.vel.set(0, 0, this.speed).applyQuaternion(this.quat);
    this.vel.multiplyScalar(0.35);
    this.vel.y = Math.abs(this.vel.y) * 0.4 + 4;
    this.omega.set((Math.random() - 0.5) * 6, (Math.random() - 0.5) * 4, (Math.random() - 0.5) * 8);
    this.mode = 'wrecked';
    this.ramp = null;
    this.listener.onCrash(reason);
  }

  private hitCollider(onGround: boolean): Collider | null {
    const p = this.pos;
    for (const col of this.colliders) {
      if (col.groundOnly && !onGround) continue;
      const b = col.box;
      const m = 0.9;
      if (p.x > b.min.x - m && p.x < b.max.x + m && p.z > b.min.z - m && p.z < b.max.z + m && p.y < b.max.y && p.y + 1.1 > b.min.y) {
        return col;
      }
    }
    return null;
  }
}
