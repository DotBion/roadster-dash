import * as THREE from 'three';

/**
 * A ramp is a 2D profile (forward distance z, height y) swept across a lateral width.
 * Arcs with a positive angle pitch the surface upward (concave, like the inside of a loop).
 */
export type Segment =
  | { type: 'line'; length: number }
  | { type: 'arc'; radius: number; angle: number };

interface SegData {
  seg: Segment;
  s0: number;
  len: number;
  z0: number;
  y0: number;
  th0: number;
}

export interface ProfilePoint {
  z: number;
  y: number;
  theta: number;
  kappa: number;
}

export interface Sample {
  s: number;
  z: number;
  y: number;
  theta: number;
}

const X_AXIS = new THREE.Vector3(1, 0, 0);
const Y_AXIS = new THREE.Vector3(0, 1, 0);

export class RampPath {
  readonly name: string;
  readonly width: number;
  readonly length: number;
  readonly flatLength: number;
  readonly origin: THREE.Vector3;
  readonly yaw: number;
  readonly matrix = new THREE.Matrix4();
  readonly inverse = new THREE.Matrix4();
  readonly quat = new THREE.Quaternion();
  readonly samples: Sample[] = [];
  private readonly segs: SegData[] = [];

  constructor(name: string, segments: Segment[], origin: THREE.Vector3, yaw: number, width: number) {
    this.name = name;
    this.origin = origin.clone();
    this.yaw = yaw;
    this.width = width;

    let s = 0;
    let z = 0;
    let y = 0;
    let th = 0;
    for (const seg of segments) {
      const len = seg.type === 'line' ? seg.length : seg.radius * Math.abs(seg.angle);
      const data: SegData = { seg, s0: s, len, z0: z, y0: y, th0: th };
      this.segs.push(data);
      const end = this.evalSeg(data, len);
      s += len;
      z = end.z;
      y = end.y;
      th = end.theta;
    }
    this.length = s;
    const first = segments[0];
    this.flatLength = first.type === 'line' ? first.length : 0;

    this.quat.setFromAxisAngle(Y_AXIS, yaw);
    this.matrix.compose(this.origin, this.quat, new THREE.Vector3(1, 1, 1));
    this.inverse.copy(this.matrix).invert();

    const step = 0.5;
    for (let d = 0; d <= this.length + 1e-6; d += step) {
      const p = this.evaluate(d);
      this.samples.push({ s: d, z: p.z, y: p.y, theta: p.theta });
    }
    const last = this.evaluate(this.length);
    this.samples.push({ s: this.length, z: last.z, y: last.y, theta: last.theta });
  }

  private evalSeg(d: SegData, t: number): ProfilePoint {
    const seg = d.seg;
    if (seg.type === 'line') {
      return {
        z: d.z0 + t * Math.cos(d.th0),
        y: d.y0 + t * Math.sin(d.th0),
        theta: d.th0,
        kappa: 0,
      };
    }
    const sign = Math.sign(seg.angle);
    const R = seg.radius;
    const cz = d.z0 - sign * R * Math.sin(d.th0);
    const cy = d.y0 + sign * R * Math.cos(d.th0);
    const th = d.th0 + (sign * t) / R;
    return {
      z: cz + sign * R * Math.sin(th),
      y: cy - sign * R * Math.cos(th),
      theta: th,
      kappa: sign / R,
    };
  }

  evaluate(s: number): ProfilePoint {
    const c = THREE.MathUtils.clamp(s, 0, this.length);
    for (let i = this.segs.length - 1; i >= 0; i--) {
      const seg = this.segs[i];
      if (c >= seg.s0 || i === 0) return this.evalSeg(seg, c - seg.s0);
    }
    return this.evalSeg(this.segs[0], 0);
  }

  /** Orientation of the surface (lateral = +x, normal = +y, tangent = +z) at pitch theta, in world space. */
  surfaceQuat(theta: number, out = new THREE.Quaternion()): THREE.Quaternion {
    out.setFromAxisAngle(X_AXIS, -theta);
    return out.premultiply(this.quat);
  }

  localToWorld(u: number, y: number, z: number, out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(u, y, z).applyMatrix4(this.matrix);
  }

  worldToLocal(p: THREE.Vector3, out = new THREE.Vector3()): THREE.Vector3 {
    return out.copy(p).applyMatrix4(this.inverse);
  }

  normalWorld(theta: number, out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(0, Math.cos(theta), -Math.sin(theta)).applyQuaternion(this.quat);
  }

  tangentWorld(theta: number, out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(0, Math.sin(theta), Math.cos(theta)).applyQuaternion(this.quat);
  }

  lateralWorld(out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(1, 0, 0).applyQuaternion(this.quat);
  }

  /** Closest profile sample to a ramp-local point (ignoring lateral offset). */
  nearestSample(local: THREE.Vector3): Sample {
    let best = this.samples[0];
    let bestD = Infinity;
    for (const smp of this.samples) {
      const dz = local.z - smp.z;
      const dy = local.y - smp.y;
      const d = dz * dz + dy * dy;
      if (d < bestD) {
        bestD = d;
        best = smp;
      }
    }
    return best;
  }

  /** Builds the drivable deck: textured top, metal underside, side walls and curbs. */
  buildMesh(topMat: THREE.Material, underMat: THREE.Material, curbMat: THREE.Material, thickness = 0.6): THREE.Group {
    const group = new THREE.Group();
    const hw = this.width / 2;
    const n = this.samples.length;

    const top: number[] = [];
    const topUv: number[] = [];
    const under: number[] = [];
    const sideL: number[] = [];
    const sideR: number[] = [];
    const curbL: number[] = [];
    const curbR: number[] = [];
    const curbH = 0.35;
    const curbW = 0.35;

    for (const smp of this.samples) {
      const ny = Math.cos(smp.theta);
      const nz = -Math.sin(smp.theta);
      top.push(-hw, smp.y, smp.z, hw, smp.y, smp.z);
      topUv.push(0, smp.s / this.width, 1, smp.s / this.width);
      const by = smp.y - ny * thickness;
      const bz = smp.z - nz * thickness;
      under.push(hw, by, bz, -hw, by, bz);
      sideL.push(hw, smp.y, smp.z, hw, by, bz);
      sideR.push(-hw, by, bz, -hw, smp.y, smp.z);
      const cy = smp.y + ny * curbH;
      const cz = smp.z + nz * curbH;
      curbL.push(hw - curbW, cy, cz, hw, cy, cz);
      curbR.push(-hw, cy, cz, -hw + curbW, cy, cz);
    }

    const strip = (pos: number[], mat: THREE.Material, uv?: number[]) => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      if (uv) geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      const idx: number[] = [];
      for (let i = 0; i < n - 1; i++) {
        const a = i * 2;
        const b = a + 1;
        const c = a + 2;
        const d = a + 3;
        idx.push(a, c, b, b, c, d);
      }
      geo.setIndex(idx);
      geo.computeVertexNormals();
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      return mesh;
    };

    group.add(strip(top, topMat, topUv));
    group.add(strip(under, underMat));
    group.add(strip(sideL, underMat));
    group.add(strip(sideR, underMat));
    group.add(strip(curbL, curbMat));
    group.add(strip(curbR, curbMat));

    // Curb inner faces so the red rails read as solid from the deck.
    const wallL: number[] = [];
    const wallR: number[] = [];
    for (const smp of this.samples) {
      const ny = Math.cos(smp.theta);
      const nz = -Math.sin(smp.theta);
      const cy = smp.y + ny * curbH;
      const cz = smp.z + nz * curbH;
      wallL.push(hw - curbW, smp.y, smp.z, hw - curbW, cy, cz);
      wallR.push(-hw + curbW, cy, cz, -hw + curbW, smp.y, smp.z);
    }
    group.add(strip(wallL, curbMat));
    group.add(strip(wallR, curbMat));

    group.position.copy(this.origin);
    group.quaternion.copy(this.quat);
    return group;
  }
}
