import * as THREE from 'three';
import type { Vehicle } from './vehicle';

function sideExtrude(points: [number, number][], width: number, bevel = 0.04) {
  const shape = new THREE.Shape();
  shape.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) shape.lineTo(points[i][0], points[i][1]);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: width - bevel * 2,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
    steps: 1,
  });
  geo.rotateY(-Math.PI / 2);
  geo.translate((width - bevel * 2) / 2, 0, 0);
  geo.computeVertexNormals();
  return geo;
}

function plumeTexture() {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 256;
  const g = c.getContext('2d')!;
  const grad = g.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.35, 'rgba(190,225,255,0.75)');
  grad.addColorStop(1, 'rgba(120,170,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 256);
  // Mach diamonds: the cold-gas plume exits supersonic.
  for (let i = 0; i < 5; i++) {
    const y = 30 + i * 42;
    const a = 0.9 - i * 0.16;
    const d = g.createRadialGradient(32, y, 0, 32, y, 18);
    d.addColorStop(0, `rgba(255,255,255,${a})`);
    d.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = d;
    g.fillRect(0, y - 20, 64, 40);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.flipY = false;
  return tex;
}

export class RoadsterModel {
  readonly root = new THREE.Group();
  private readonly wheels: THREE.Object3D[] = [];
  private readonly frontPivots: THREE.Object3D[] = [];
  private readonly mainPlumes: THREE.Mesh[] = [];
  private readonly liftPlumes: THREE.Mesh[] = [];
  private readonly attPuffs: { mesh: THREE.Mesh; axis: 'x' | 'y' | 'z'; sign: number }[] = [];
  private readonly underglow: THREE.Mesh;
  private readonly lightBar: THREE.MeshBasicMaterial;
  private readonly body = new THREE.Group();
  private t = 0;

  constructor() {
    const paint = new THREE.MeshPhysicalMaterial({
      color: 0xd5dbe2,
      metalness: 0.72,
      roughness: 0.22,
      clearcoat: 1,
      clearcoatRoughness: 0.06,
    });
    const glass = new THREE.MeshPhysicalMaterial({
      color: 0xe0b45a,
      metalness: 0.55,
      roughness: 0.12,
      transparent: true,
      opacity: 0.86,
      clearcoat: 1,
    });
    const carbon = new THREE.MeshStandardMaterial({ color: 0x14161b, metalness: 0.5, roughness: 0.45 });
    this.lightBar = new THREE.MeshBasicMaterial({ color: 0xff1c28 });
    const headlight = new THREE.MeshBasicMaterial({ color: 0xf7fbff });
    const nozzleMat = new THREE.MeshStandardMaterial({ color: 0xb7b1a8, metalness: 1, roughness: 0.28 });

    this.root.add(this.body);

    const bodyGeo = sideExtrude(
      [
        [-2.18, 0.22],
        [-2.22, 0.68],
        [-1.35, 0.72],
        [-0.5, 0.84],
        [0.2, 1.0],
        [0.9, 0.76],
        [1.7, 0.5],
        [2.34, 0.34],
        [2.24, 0.18],
        [1.4, 0.15],
        [-1.9, 0.15],
      ],
      2.08,
    );
    const bodyMesh = new THREE.Mesh(bodyGeo, paint);
    bodyMesh.castShadow = true;
    this.body.add(bodyMesh);

    const canopy = new THREE.Mesh(
      sideExtrude(
        [
          [-0.72, 0.84],
          [-0.05, 1.16],
          [0.55, 1.12],
          [1.08, 0.76],
        ],
        1.22,
        0.04,
      ),
      glass,
    );
    canopy.castShadow = true;
    this.body.add(canopy);

    // Flat shoulder panels and a center spine, so the body reads as facets instead of one smooth shell.
    for (const sx of [-1, 1]) {
      const shoulder = new THREE.Mesh(
        sideExtrude(
          [
            [-2.16, 0.66],
            [-1.2, 0.78],
            [-0.2, 0.74],
            [0.7, 0.58],
            [0.15, 0.52],
          ],
          0.22,
          0.02,
        ),
        paint,
      );
      shoulder.position.x = sx * 0.9;
      shoulder.castShadow = true;
      this.body.add(shoulder);

      const skirt = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.1, 3.3), carbon);
      skirt.position.set(sx * 1.04, 0.2, 0.05);
      this.body.add(skirt);
    }
    const spine = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.035, 1.2), paint);
    spine.position.set(0, 0.76, -1.15);
    this.body.add(spine);
    for (const sx of [-0.34, 0.34]) {
      const crease = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.018, 1.25), carbon);
      crease.position.set(sx, 0.48, 1.25);
      crease.rotation.z = sx > 0 ? -0.15 : 0.15;
      this.body.add(crease);
    }

    const diffuser = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.22, 0.28), carbon);
    diffuser.position.set(0, 0.28, -2.12);
    this.body.add(diffuser);

    // One blade, corner to corner, with the plate sitting under it so the line stays unbroken.
    const bar = new THREE.Mesh(new THREE.BoxGeometry(2.16, 0.055, 0.04), this.lightBar);
    bar.position.set(0, 0.64, -2.32);
    this.body.add(bar);

    const plate = new THREE.Mesh(
      new THREE.PlaneGeometry(0.42, 0.14),
      new THREE.MeshStandardMaterial({ map: this.plateTexture(), roughness: 0.6 }),
    );
    plate.position.set(0, 0.46, -2.26);
    plate.rotation.y = Math.PI;
    this.body.add(plate);

    const lampPocket = new THREE.Mesh(new THREE.BoxGeometry(2.04, 0.11, 0.03), carbon);
    lampPocket.position.set(0, 0.32, 2.42);
    this.body.add(lampPocket);
    const head = new THREE.Mesh(new THREE.BoxGeometry(1.88, 0.04, 0.03), headlight);
    head.position.set(0, 0.32, 2.46);
    this.body.add(head);

    const plumeMat = new THREE.MeshBasicMaterial({
      map: plumeTexture(),
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const plumeGeo = new THREE.ConeGeometry(0.16, 1, 16, 1, true);
    plumeGeo.translate(0, 0.5, 0);

    for (const x of [-0.42, -0.14, 0.14, 0.42]) {
      const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.062, 0.12, 16, 1, true), nozzleMat);
      nozzle.rotation.x = Math.PI / 2;
      nozzle.position.set(x, 0.27, -2.36);
      this.body.add(nozzle);

      const plume = new THREE.Mesh(plumeGeo, plumeMat);
      plume.rotation.x = -Math.PI / 2;
      plume.position.set(x, 0.28, -2.28);
      plume.visible = false;
      this.body.add(plume);
      this.mainPlumes.push(plume);
    }

    for (const [x, z] of [
      [-0.75, 1.3],
      [0.75, 1.3],
      [-0.75, -1.3],
      [0.75, -1.3],
    ]) {
      const plume = new THREE.Mesh(plumeGeo, plumeMat);
      plume.position.set(x, 0.18, z);
      plume.rotation.x = Math.PI;
      plume.visible = false;
      this.body.add(plume);
      this.liftPlumes.push(plume);
    }

    const puffGeo = new THREE.ConeGeometry(0.08, 0.6, 10, 1, true);
    puffGeo.translate(0, 0.3, 0);
    const addPuff = (pos: THREE.Vector3, rot: THREE.Euler, axis: 'x' | 'y' | 'z', sign: number) => {
      const m = new THREE.Mesh(puffGeo, plumeMat);
      m.position.copy(pos);
      m.rotation.copy(rot);
      m.visible = false;
      this.body.add(m);
      this.attPuffs.push({ mesh: m, axis, sign });
    };
    // Roll: side jets firing up/down on opposite sides.
    addPuff(new THREE.Vector3(1.02, 0.7, 0), new THREE.Euler(Math.PI, 0, 0), 'z', 1);
    addPuff(new THREE.Vector3(-1.02, 0.7, 0), new THREE.Euler(0, 0, 0), 'z', 1);
    addPuff(new THREE.Vector3(-1.02, 0.7, 0), new THREE.Euler(Math.PI, 0, 0), 'z', -1);
    addPuff(new THREE.Vector3(1.02, 0.7, 0), new THREE.Euler(0, 0, 0), 'z', -1);
    // Pitch: nose jets.
    addPuff(new THREE.Vector3(0, 0.6, 2.1), new THREE.Euler(0, 0, 0), 'x', 1);
    addPuff(new THREE.Vector3(0, 0.25, 2.1), new THREE.Euler(Math.PI, 0, 0), 'x', -1);
    // Yaw: lateral nose jets.
    addPuff(new THREE.Vector3(-1.0, 0.45, 1.9), new THREE.Euler(0, 0, Math.PI / 2), 'y', 1);
    addPuff(new THREE.Vector3(1.0, 0.45, 1.9), new THREE.Euler(0, 0, -Math.PI / 2), 'y', -1);

    const tireMat = new THREE.MeshStandardMaterial({ color: 0x0c0c0e, roughness: 0.85 });
    const rimMat = new THREE.MeshStandardMaterial({ color: 0xc5ccd4, metalness: 0.9, roughness: 0.25 });
    const tireGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.28, 28, 1, true);
    tireGeo.rotateZ(Math.PI / 2);
    const ringGeo = new THREE.TorusGeometry(0.23, 0.02, 8, 32);
    ringGeo.rotateY(Math.PI / 2);
    const spokeGeo = new THREE.BoxGeometry(0.02, 0.44, 0.036);
    const hubGeo = new THREE.CylinderGeometry(0.16, 0.16, 0.02, 20);
    hubGeo.rotateZ(Math.PI / 2);
    const capGeo = new THREE.CylinderGeometry(0.055, 0.055, 0.06, 16);
    capGeo.rotateZ(Math.PI / 2);

    for (const [x, z, front] of [
      [0.9, 1.42, true],
      [-0.9, 1.42, true],
      [0.92, -1.38, false],
      [-0.92, -1.38, false],
    ] as [number, number, boolean][]) {
      const pivot = new THREE.Group();
      pivot.position.set(x, 0.36, z);
      const wheel = new THREE.Group();
      const tire = new THREE.Mesh(tireGeo, tireMat);
      tire.castShadow = true;
      wheel.add(tire);
      const face = Math.sign(x) * 0.11;
      const ring = new THREE.Mesh(ringGeo, rimMat);
      ring.position.x = face;
      wheel.add(ring);
      const hub = new THREE.Mesh(hubGeo, tireMat);
      hub.position.x = face;
      wheel.add(hub);
      for (let i = 0; i < 7; i++) {
        const spoke = new THREE.Mesh(spokeGeo, rimMat);
        spoke.position.x = face;
        spoke.rotation.x = (i / 7) * Math.PI;
        wheel.add(spoke);
      }
      const cap = new THREE.Mesh(capGeo, rimMat);
      cap.position.x = Math.sign(x) * 0.13;
      wheel.add(cap);
      pivot.add(wheel);
      this.root.add(pivot);
      this.wheels.push(wheel);
      if (front) this.frontPivots.push(pivot);
    }

    this.underglow = new THREE.Mesh(
      new THREE.PlaneGeometry(2.4, 4.4),
      new THREE.MeshBasicMaterial({
        map: this.glowTexture(),
        color: 0x58b4ff,
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    this.underglow.rotation.x = -Math.PI / 2;
    this.underglow.position.y = 0.04;
    this.root.add(this.underglow);
  }

  private plateTexture() {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 84;
    const g = c.getContext('2d')!;
    g.fillStyle = '#f2f2f0';
    g.fillRect(0, 0, 256, 84);
    g.fillStyle = '#222';
    g.font = 'bold 54px "Arial Narrow", Arial, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('RDSTR', 128, 46);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  private glowTexture() {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d')!;
    const grad = g.createRadialGradient(64, 64, 4, 64, 64, 64);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
    return new THREE.CanvasTexture(c);
  }

  update(v: Vehicle, dt: number) {
    this.t += dt;
    this.root.position.copy(v.pos);
    this.root.quaternion.copy(v.quat);

    for (const w of this.wheels) w.rotation.x = v.wheelSpin;
    const steerAngle = v.steerSmooth * 0.45 / (1 + Math.abs(v.speed) / 25);
    for (const p of this.frontPivots) p.rotation.y = steerAngle;

    const flicker = 0.85 + Math.sin(this.t * 60) * 0.08 + Math.random() * 0.08;
    for (const p of this.mainPlumes) {
      p.visible = v.mainOn;
      if (v.mainOn) p.scale.set(1, 2.6 * flicker, 1);
    }
    for (const p of this.liftPlumes) {
      p.visible = v.liftOn;
      if (v.liftOn) p.scale.set(1.2, 1.7 * flicker, 1.2);
    }
    for (const a of this.attPuffs) {
      const on = v.attitude[a.axis] === a.sign;
      a.mesh.visible = on;
      if (on) a.mesh.scale.setScalar(flicker);
    }

    const glowOn = v.fans && v.mode !== 'wrecked' && v.mode !== 'air';
    (this.underglow.material as THREE.MeshBasicMaterial).opacity = glowOn ? 0.45 + Math.sin(this.t * 30) * 0.05 : 0;
    this.lightBar.color.setHex(v.mode === 'wrecked' && Math.sin(this.t * 12) <= 0 ? 0x4a1014 : 0xff1c28);
  }
}
