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
  private readonly lightBar: THREE.MeshStandardMaterial;
  private readonly body = new THREE.Group();
  private t = 0;

  constructor() {
    const paint = new THREE.MeshPhysicalMaterial({
      color: 0xd9dde2,
      metalness: 0.85,
      roughness: 0.28,
      clearcoat: 1,
      clearcoatRoughness: 0.08,
    });
    const glass = new THREE.MeshPhysicalMaterial({
      color: 0x0a0d12,
      metalness: 0.3,
      roughness: 0.05,
      clearcoat: 1,
    });
    const carbon = new THREE.MeshStandardMaterial({ color: 0x111317, metalness: 0.4, roughness: 0.55 });
    this.lightBar = new THREE.MeshStandardMaterial({ color: 0xff2030, emissive: 0xff1020, emissiveIntensity: 3 });
    const headlight = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xe8f2ff, emissiveIntensity: 2.5 });
    const nozzleMat = new THREE.MeshStandardMaterial({ color: 0x9a8f80, metalness: 1, roughness: 0.3 });

    this.root.add(this.body);

    const bodyGeo = sideExtrude(
      [
        [-2.22, 0.3],
        [-2.26, 0.82],
        [-1.55, 0.9],
        [-1.1, 0.93],
        [1.05, 0.86],
        [1.9, 0.63],
        [2.28, 0.43],
        [2.22, 0.24],
        [1.7, 0.18],
        [-1.75, 0.18],
      ],
      2.0,
    );
    const bodyMesh = new THREE.Mesh(bodyGeo, paint);
    bodyMesh.castShadow = true;
    this.body.add(bodyMesh);

    const canopy = new THREE.Mesh(
      sideExtrude(
        [
          [-1.45, 0.9],
          [-0.65, 1.2],
          [0.2, 1.22],
          [1.1, 0.86],
        ],
        1.42,
        0.06,
      ),
      glass,
    );
    canopy.castShadow = true;
    this.body.add(canopy);

    // Angular rear haunches inspired by the SR-71 surfacing.
    for (const sx of [-1, 1]) {
      const haunch = new THREE.Mesh(
        sideExtrude(
          [
            [-2.2, 0.82],
            [-1.6, 1.0],
            [-0.6, 0.98],
            [0.2, 0.88],
            [-0.2, 0.82],
          ],
          0.3,
          0.03,
        ),
        paint,
      );
      haunch.position.x = sx * 0.82;
      haunch.castShadow = true;
      this.body.add(haunch);

      const intake = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.32, 0.9), carbon);
      intake.position.set(sx * 1.0, 0.52, -0.55);
      intake.rotation.x = -0.12;
      this.body.add(intake);
    }

    const diffuser = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.38, 0.4), carbon);
    diffuser.position.set(0, 0.36, -2.08);
    this.body.add(diffuser);

    const bar = new THREE.Mesh(new THREE.BoxGeometry(1.86, 0.045, 0.05), this.lightBar);
    bar.position.set(0, 0.78, -2.25);
    this.body.add(bar);

    const plate = new THREE.Mesh(
      new THREE.PlaneGeometry(0.42, 0.14),
      new THREE.MeshStandardMaterial({ map: this.plateTexture(), roughness: 0.6 }),
    );
    plate.position.set(0, 0.62, -2.255);
    plate.rotation.y = Math.PI;
    this.body.add(plate);

    const head = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.035, 0.05), headlight);
    head.position.set(0, 0.5, 2.25);
    head.rotation.x = 0.5;
    this.body.add(head);

    // Rear wing with endplates.
    const wing = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.05, 0.42), paint);
    wing.position.set(0, 1.22, -1.95);
    wing.rotation.x = 0.08;
    wing.castShadow = true;
    this.body.add(wing);
    for (const sx of [-1, 1]) {
      const plateEnd = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.3, 0.5), paint);
      plateEnd.position.set(sx * 1.05, 1.12, -1.95);
      this.body.add(plateEnd);
      const strut = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.36, 0.08), carbon);
      strut.position.set(sx * 0.45, 1.02, -1.9);
      strut.rotation.x = -0.25;
      this.body.add(strut);
    }

    const plumeMat = new THREE.MeshBasicMaterial({
      map: plumeTexture(),
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const plumeGeo = new THREE.ConeGeometry(0.16, 1, 16, 1, true);
    plumeGeo.translate(0, 0.5, 0);

    for (const x of [-0.72, -0.24, 0.24, 0.72]) {
      const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.09, 0.12, 16, 1, true), nozzleMat);
      nozzle.rotation.x = Math.PI / 2;
      nozzle.position.set(x, 0.38, -2.3);
      this.body.add(nozzle);

      const plume = new THREE.Mesh(plumeGeo, plumeMat);
      plume.rotation.x = -Math.PI / 2;
      plume.position.set(x, 0.38, -2.34);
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
    const rimMat = new THREE.MeshStandardMaterial({ color: 0x1a1b1f, metalness: 0.8, roughness: 0.35 });
    const rimAccent = new THREE.MeshStandardMaterial({ color: 0xb3121d, metalness: 0.4, roughness: 0.4 });
    const tireGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.32, 28);
    tireGeo.rotateZ(Math.PI / 2);
    const rimGeo = new THREE.CylinderGeometry(0.27, 0.27, 0.34, 6);
    rimGeo.rotateZ(Math.PI / 2);
    const accentGeo = new THREE.TorusGeometry(0.2, 0.03, 6, 24);
    accentGeo.rotateY(Math.PI / 2);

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
      wheel.add(new THREE.Mesh(rimGeo, rimMat));
      const accent = new THREE.Mesh(accentGeo, rimAccent);
      accent.position.x = Math.sign(x) * 0.17;
      wheel.add(accent);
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
    this.lightBar.emissiveIntensity = v.mode === 'wrecked' ? (Math.sin(this.t * 12) > 0 ? 4 : 0.3) : 3;
  }
}
