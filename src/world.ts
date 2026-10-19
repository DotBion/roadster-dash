import * as THREE from 'three';
import { RampPath } from './track';
import type { Collider } from './vehicle';

export interface Spawn {
  name: string;
  pos: THREE.Vector3;
  yaw: number;
}

export interface World {
  ramps: RampPath[];
  bigRamp: RampPath;
  colliders: Collider[];
  spawns: Spawn[];
  lineupZone: THREE.Box3;
  sun: THREE.DirectionalLight;
  broadcastCams: THREE.Vector3[];
}

function canvasTex(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, srgb = true) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  const tex = new THREE.CanvasTexture(c);
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function noise(g: CanvasRenderingContext2D, w: number, h: number, base: [number, number, number], amp: number, count: number) {
  g.fillStyle = `rgb(${base.join(',')})`;
  g.fillRect(0, 0, w, h);
  for (let i = 0; i < count; i++) {
    const v = (Math.random() - 0.5) * amp;
    g.fillStyle = `rgba(${base.map((b) => Math.max(0, Math.min(255, b + v))).join(',')},0.6)`;
    const s = Math.random() * 3 + 1;
    g.fillRect(Math.random() * w, Math.random() * h, s, s);
  }
}

function beam(a: THREE.Vector3, b: THREE.Vector3, t: number, mat: THREE.Material) {
  const len = a.distanceTo(b);
  const m = new THREE.Mesh(new THREE.BoxGeometry(t, len, t), mat);
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
  m.castShadow = true;
  return m;
}

function label(text: string, scale = 1) {
  const tex = canvasTex(512, 128, (g) => {
    g.fillStyle = 'rgba(10,12,16,0.72)';
    g.beginPath();
    g.roundRect(8, 16, 496, 96, 20);
    g.fill();
    g.fillStyle = '#fff';
    g.font = '600 56px system-ui, -apple-system, Segoe UI, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, 256, 66);
  });
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthWrite: false, transparent: true }));
  s.scale.set(4 * scale, 1 * scale, 1);
  return s;
}

/** Profile polygon (z, y) closed down to the ground, extruded across the ramp width. */
function solidFill(ramp: RampPath, fromS: number, toS: number, mat: THREE.Material) {
  const shape = new THREE.Shape();
  const pts = ramp.samples.filter((s) => s.s >= fromS && s.s <= toS);
  const thick = 0.6;
  const first = pts[0];
  shape.moveTo(first.z, 0);
  for (const p of pts) shape.lineTo(p.z + Math.sin(p.theta) * thick, Math.max(0, p.y - Math.cos(p.theta) * thick));
  const last = pts[pts.length - 1];
  shape.lineTo(last.z + Math.sin(last.theta) * thick, 0);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, { depth: ramp.width, bevelEnabled: false });
  geo.rotateY(-Math.PI / 2);
  geo.translate(ramp.width / 2, 0, 0);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.copy(ramp.origin);
  mesh.quaternion.copy(ramp.quat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function buildCar(
  spec: { length: number; width: number; height: number; color: number; kind: 'sedan' | 'suv' | 'truck' | 'semi' | 'cab' },
): THREE.Group {
  const g = new THREE.Group();
  const paint = new THREE.MeshPhysicalMaterial({ color: spec.color, metalness: 0.6, roughness: 0.32, clearcoat: 0.8 });
  const glass = new THREE.MeshPhysicalMaterial({ color: 0x0b0e14, metalness: 0.3, roughness: 0.08 });
  const tire = new THREE.MeshStandardMaterial({ color: 0x0d0d0f, roughness: 0.9 });
  const { length: L, width: W, height: H } = spec;
  const add = (m: THREE.Mesh) => {
    m.castShadow = true;
    m.receiveShadow = true;
    g.add(m);
    return m;
  };

  const extrude = (pts: [number, number][], w: number, mat: THREE.Material, x = 0) => {
    const shape = new THREE.Shape();
    shape.moveTo(pts[0][0], pts[0][1]);
    for (const p of pts.slice(1)) shape.lineTo(p[0], p[1]);
    shape.closePath();
    const geo = new THREE.ExtrudeGeometry(shape, { depth: w, bevelEnabled: true, bevelSize: 0.04, bevelThickness: 0.04, bevelSegments: 1 });
    geo.translate(0, 0, -w / 2);
    const m = add(new THREE.Mesh(geo, mat));
    m.position.z = x;
    return m;
  };

  const wheelR = spec.kind === 'semi' ? 0.55 : spec.kind === 'truck' ? 0.45 : 0.36;
  if (spec.kind === 'truck') {
    extrude(
      [
        [-L / 2, 0.45],
        [-L / 2, 1.15],
        [-0.2, H],
        [L / 2, 1.05],
        [L / 2, 0.45],
      ],
      W,
      paint,
    );
    extrude(
      [
        [-0.9, 1.45],
        [-0.2, H - 0.05],
        [1.6, 1.25],
      ],
      W + 0.02,
      glass,
    );
  } else if (spec.kind === 'semi') {
    add(new THREE.Mesh(new THREE.BoxGeometry(3.2, 3.2, W), paint)).position.set(L / 2 - 1.8, 2.15, 0);
    extrude(
      [
        [L / 2 - 3.4, 2.6],
        [L / 2 - 1.2, 4.0],
        [L / 2 - 0.1, 2.3],
        [L / 2 - 0.1, 1.9],
      ],
      W - 0.1,
      glass,
    );
    add(new THREE.Mesh(new THREE.BoxGeometry(L - 1, 0.5, W - 0.3), new THREE.MeshStandardMaterial({ color: 0x222428 }))).position.set(
      -0.3,
      0.95,
      0,
    );
    add(new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, 0.2, 24), new THREE.MeshStandardMaterial({ color: 0x333 }))).position.set(-1.8, 1.3, 0);
  } else {
    const roofH = H;
    const beltH = spec.kind === 'suv' ? 0.95 : 0.85;
    extrude(
      [
        [-L / 2, 0.35],
        [-L / 2 + 0.05, beltH],
        [L / 2 - 0.4, beltH - 0.1],
        [L / 2, 0.55],
        [L / 2 - 0.1, 0.3],
      ],
      W,
      paint,
    );
    const cabinPts: [number, number][] =
      spec.kind === 'cab'
        ? [
            [-L / 2 + 0.4, beltH],
            [-L / 2 + 1.0, roofH],
            [L / 2 - 1.3, roofH],
            [L / 2 - 0.5, beltH - 0.08],
          ]
        : [
            [-L / 2 + 0.3, beltH],
            [-L / 2 + 1.2, roofH],
            [0.5, roofH],
            [L / 2 - 1.1, beltH - 0.06],
          ];
    extrude(cabinPts, W - 0.25, glass);
  }

  const axles = spec.kind === 'semi' ? [L / 2 - 1.2, -L / 2 + 1.6, -L / 2 + 0.4] : [L / 2 - 0.85, -L / 2 + 0.85];
  const tg = new THREE.CylinderGeometry(wheelR, wheelR, 0.32, 20);
  tg.rotateX(Math.PI / 2);
  for (const ax of axles) {
    for (const s of [-1, 1]) {
      const w = add(new THREE.Mesh(tg, tire));
      w.position.set(ax, wheelR, s * (W / 2 - 0.12));
    }
  }
  return g;
}

export function buildWorld(scene: THREE.Scene): World {
  const colliders: Collider[] = [];

  // Sky dome with a West Texas dusk gradient.
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      top: { value: new THREE.Color(0x0d1b3a) },
      mid: { value: new THREE.Color(0x4a5d8c) },
      horizon: { value: new THREE.Color(0xf2a76b) },
      sunDir: { value: new THREE.Vector3(-0.6, 0.18, 0.78).normalize() },
    },
    vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `uniform vec3 top; uniform vec3 mid; uniform vec3 horizon; uniform vec3 sunDir; varying vec3 vDir;
      void main(){
        float h = clamp(vDir.y, -0.2, 1.0);
        vec3 col = mix(horizon, mid, smoothstep(0.0, 0.25, h));
        col = mix(col, top, smoothstep(0.2, 0.9, h));
        float sun = max(dot(normalize(vDir), sunDir), 0.0);
        col += vec3(1.0,0.6,0.3) * pow(sun, 64.0) * 1.6 + vec3(1.0,0.5,0.25) * pow(sun, 6.0) * 0.25;
        if (vDir.y < 0.0) col = mix(horizon, vec3(0.35,0.25,0.2), smoothstep(0.0,-0.2,vDir.y));
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1800, 32, 16), skyMat);
  sky.frustumCulled = false;
  scene.add(sky);
  scene.fog = new THREE.Fog(0xb28a78, 250, 1500);

  const hemi = new THREE.HemisphereLight(0xa9c2ff, 0x5a4334, 1.1);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xffd2a8, 2.6);
  sun.position.set(-60, 40, 80);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const sc = sun.shadow.camera;
  sc.left = -70;
  sc.right = 70;
  sc.top = 70;
  sc.bottom = -70;
  sc.near = 1;
  sc.far = 300;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.04;
  scene.add(sun);
  scene.add(sun.target);

  // Ground: concrete pad.
  const groundTex = canvasTex(512, 512, (g) => {
    noise(g, 512, 512, [128, 118, 106], 40, 9000);
    g.strokeStyle = 'rgba(60,55,50,0.35)';
    g.lineWidth = 2;
    for (let i = 0; i <= 512; i += 128) {
      g.beginPath();
      g.moveTo(i, 0);
      g.lineTo(i, 512);
      g.moveTo(0, i);
      g.lineTo(512, i);
      g.stroke();
    }
  });
  groundTex.wrapS = groundTex.wrapT = THREE.RepeatWrapping;
  groundTex.repeat.set(220, 220);
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(3600, 3600),
    new THREE.MeshStandardMaterial({ map: groundTex, roughness: 0.95 }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  const asphaltTex = canvasTex(256, 1024, (g) => {
    noise(g, 256, 1024, [44, 45, 48], 22, 6000);
    g.fillStyle = 'rgba(255,255,255,0.85)';
    g.fillRect(8, 0, 6, 1024);
    g.fillRect(242, 0, 6, 1024);
    for (let y = 0; y < 1024; y += 128) g.fillRect(124, y, 8, 64);
  });
  asphaltTex.wrapS = asphaltTex.wrapT = THREE.RepeatWrapping;
  const strip = (x: number, z0: number, z1: number, w: number) => {
    const t = asphaltTex.clone();
    t.repeat.set(1, (z1 - z0) / 40);
    t.needsUpdate = true;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, z1 - z0), new THREE.MeshStandardMaterial({ map: t, roughness: 0.85 }));
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, 0.015, (z0 + z1) / 2);
    m.receiveShadow = true;
    scene.add(m);
  };
  strip(0, -260, 0, 12);
  strip(120, -280, -30, 10);

  const decal = (text: string, x: number, z: number, size = 10) => {
    const tex = canvasTex(1024, 256, (g) => {
      g.fillStyle = 'rgba(255,255,255,0.9)';
      g.font = '800 170px system-ui, -apple-system, Segoe UI, sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(text, 512, 130);
    });
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(size, size / 4),
      new THREE.MeshStandardMaterial({ map: tex, transparent: true, roughness: 0.9, depthWrite: false }),
    );
    m.rotation.x = -Math.PI / 2;
    m.rotation.z = Math.PI;
    m.position.set(x, 0.03, z);
    scene.add(m);
  };
  decal('THE RAMP', 0, -100, 10);
  decal('KICKFLIP', 120, -120, 9);

  const landingPad = new THREE.Mesh(
    new THREE.CircleGeometry(30, 48),
    new THREE.MeshStandardMaterial({
      map: canvasTex(512, 512, (g) => {
        noise(g, 512, 512, [58, 60, 66], 20, 4000);
        g.strokeStyle = 'rgba(255,255,255,0.9)';
        g.lineWidth = 10;
        g.beginPath();
        g.arc(256, 256, 236, 0, Math.PI * 2);
        g.stroke();
        g.strokeStyle = 'rgba(232,33,39,0.95)';
        g.lineWidth = 22;
        g.beginPath();
        g.arc(256, 256, 150, 0, Math.PI * 2);
        g.stroke();
        g.fillStyle = 'rgba(255,255,255,0.92)';
        g.font = '800 120px system-ui, sans-serif';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText('LZ', 256, 262);
      }),
      roughness: 0.85,
    }),
  );
  landingPad.rotation.x = -Math.PI / 2;
  landingPad.position.set(120, 0.02, 55);
  landingPad.receiveShadow = true;
  scene.add(landingPad);

  // ---- The Ramp ----
  const deckTex = canvasTex(512, 512, (g) => {
    noise(g, 512, 512, [36, 37, 41], 18, 5000);
    g.fillStyle = '#f4f4f4';
    g.fillRect(14, 0, 10, 512);
    g.fillRect(488, 0, 10, 512);
    g.fillStyle = 'rgba(255,255,255,0.75)';
    g.fillRect(250, 0, 12, 230);
    g.fillStyle = 'rgba(232,33,39,0.9)';
    for (let y = 300; y < 512; y += 70) {
      g.beginPath();
      g.moveTo(150, y + 40);
      g.lineTo(256, y);
      g.lineTo(362, y + 40);
      g.lineTo(362, y + 58);
      g.lineTo(256, y + 18);
      g.lineTo(150, y + 58);
      g.closePath();
      g.fill();
    }
  });
  deckTex.wrapS = deckTex.wrapT = THREE.RepeatWrapping;
  const deckMat = new THREE.MeshStandardMaterial({ map: deckTex, roughness: 0.8, side: THREE.DoubleSide });
  const steel = new THREE.MeshStandardMaterial({ color: 0x6d737c, metalness: 0.7, roughness: 0.45, side: THREE.DoubleSide });
  const darkSteel = new THREE.MeshStandardMaterial({ color: 0x2b2f36, metalness: 0.6, roughness: 0.5 });
  const curbMat = new THREE.MeshStandardMaterial({ color: 0xd8262d, roughness: 0.5, side: THREE.DoubleSide });

  const W = 9;
  const hw = W / 2;
  const bigRamp = new RampPath(
    'the ramp',
    [
      { type: 'line', length: 40 },
      { type: 'arc', radius: 16, angle: Math.PI / 2 },
      { type: 'line', length: 18 },
      { type: 'arc', radius: 11, angle: Math.PI / 2 },
      { type: 'line', length: 6 },
    ],
    new THREE.Vector3(0, 0, 0),
    0,
    W,
  );
  scene.add(bigRamp.buildMesh(deckMat, steel, curbMat));
  scene.add(solidFill(bigRamp, 40, 40 + 16 * (Math.PI / 2) + 0.2, darkSteel));

  const tower = new THREE.Group();
  const tx = hw + 0.8;
  const tz0 = 56.8;
  const tz1 = 63;
  const topY = 48;
  for (const x of [-tx, tx]) {
    for (const z of [tz0, tz1]) tower.add(beam(new THREE.Vector3(x, 0, z), new THREE.Vector3(x, topY, z), 0.6, steel));
    tower.add(beam(new THREE.Vector3(x, 0, 36), new THREE.Vector3(x, topY, 36), 0.5, steel));
    tower.add(beam(new THREE.Vector3(x, topY, 36), new THREE.Vector3(x, topY, tz1), 0.7, steel));
    for (let y = 0; y < topY; y += 8) {
      tower.add(beam(new THREE.Vector3(x, y, tz0), new THREE.Vector3(x, y + 8, tz1), 0.25, steel));
      tower.add(beam(new THREE.Vector3(x, y + 8, tz0), new THREE.Vector3(x, y + 8, tz1), 0.3, steel));
    }
  }
  for (let y = 8; y <= topY; y += 8) {
    tower.add(beam(new THREE.Vector3(-tx, y, tz1), new THREE.Vector3(tx, y, tz1), 0.3, steel));
    tower.add(beam(new THREE.Vector3(-tx, y, tz0), new THREE.Vector3(tx, y, tz0), 0.3, steel));
  }
  tower.add(beam(new THREE.Vector3(-tx, topY, 36), new THREE.Vector3(tx, topY, 36), 0.5, steel));
  // Back bracing behind the vertical wall section.
  for (const smp of bigRamp.samples) {
    if (smp.s < 64 || smp.s > 82 || Math.round(smp.s * 2) % 6 !== 0) continue;
    tower.add(beam(new THREE.Vector3(-hw, smp.y, smp.z + 0.6), new THREE.Vector3(-hw, smp.y, tz0), 0.25, darkSteel));
    tower.add(beam(new THREE.Vector3(hw, smp.y, smp.z + 0.6), new THREE.Vector3(hw, smp.y, tz0), 0.25, darkSteel));
  }
  // Hangers from the gantry down to the overhead arc and the inverted lip.
  for (const smp of bigRamp.samples) {
    if (smp.s < 82 || Math.round(smp.s * 2) % 5 !== 0) continue;
    const by = smp.y - Math.cos(smp.theta) * 0.6;
    const bz = smp.z + Math.sin(smp.theta) * 0.6;
    for (const x of [-hw, hw]) tower.add(beam(new THREE.Vector3(x, by, bz), new THREE.Vector3(Math.sign(x) * tx, topY, bz), 0.2, darkSteel));
  }
  scene.add(tower);

  const banner = new THREE.Mesh(
    new THREE.PlaneGeometry(16, 2.6),
    new THREE.MeshStandardMaterial({
      map: canvasTex(1024, 168, (g) => {
        g.fillStyle = '#0d0f13';
        g.fillRect(0, 0, 1024, 168);
        g.fillStyle = '#e82127';
        g.fillRect(0, 150, 1024, 18);
        g.fillStyle = '#fff';
        g.font = '800 104px system-ui, -apple-system, Segoe UI, sans-serif';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText('R O A D S T E R', 512, 78);
      }),
      emissive: 0xffffff,
      emissiveIntensity: 0.25,
      emissiveMap: null,
    }),
  );
  banner.position.set(0, topY + 1.6, 35.6);
  banner.rotation.y = Math.PI;
  scene.add(banner);

  colliders.push({ box: new THREE.Box3(new THREE.Vector3(-tx - 0.6, 0, tz0 - 0.5), new THREE.Vector3(tx + 0.6, topY + 1, tz1 + 0.5)), label: 'ramp tower' });
  for (const x of [-tx, tx]) {
    colliders.push({ box: new THREE.Box3(new THREE.Vector3(x - 0.3, 0, 35.7), new THREE.Vector3(x + 0.3, topY, 36.3)), label: 'gantry leg' });
  }
  colliders.push({
    box: new THREE.Box3(new THREE.Vector3(-hw - 0.6, 0, bigRamp.flatLength + 3), new THREE.Vector3(hw + 0.6, 17, tz1)),
    label: 'side of the ramp',
    groundOnly: true,
  });

  // ---- Launch line for the rolling-start, thruster-only lineup jump ----
  const launchTex = canvasTex(512, 256, (g) => {
    g.clearRect(0, 0, 512, 256);
    g.fillStyle = 'rgba(232,33,39,0.95)';
    g.fillRect(0, 0, 512, 34);
    g.fillRect(0, 222, 512, 34);
    for (let x = 0; x < 512; x += 64) {
      g.fillStyle = (x / 64) % 2 === 0 ? 'rgba(255,255,255,0.92)' : 'rgba(20,20,22,0.92)';
      g.fillRect(x, 40, 64, 30);
    }
    g.fillStyle = 'rgba(255,255,255,0.95)';
    g.font = '800 92px system-ui, -apple-system, Segoe UI, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('LIFT  ▲  SPACE', 256, 150);
  });
  const launchLine = new THREE.Mesh(
    new THREE.PlaneGeometry(10, 5),
    new THREE.MeshStandardMaterial({ map: launchTex, transparent: true, roughness: 0.85, depthWrite: false }),
  );
  launchLine.rotation.x = -Math.PI / 2;
  launchLine.rotation.z = Math.PI;
  launchLine.position.set(120, 0.03, -58);
  scene.add(launchLine);

  // ---- The lineup, parked side by side across the landing path ----
  const lineup = [
    { name: 'MODAL 3', label: 'Modal 3', length: 4.7, width: 1.85, height: 1.44, color: 0xa3111a, kind: 'sedan' as const },
    { name: 'MODAL WHY', label: 'Modal Why', length: 4.75, width: 1.92, height: 1.62, color: 0xeeeeee, kind: 'suv' as const },
    { name: 'CYBERWEDGE', label: 'Cyberwedge', length: 5.68, width: 2.2, height: 1.79, color: 0xb9bcc0, kind: 'truck' as const },
    { name: 'SEMI-SERIOUS', label: 'Semi-Serious truck', length: 7.2, width: 2.5, height: 4.0, color: 0xf3f3f3, kind: 'semi' as const },
    { name: 'ROBOCAB', label: 'Robocab', length: 4.2, width: 1.9, height: 1.4, color: 0xc8a96a, kind: 'cab' as const },
  ];
  let z = -28;
  const zoneMin = z;
  for (const spec of lineup) {
    const car = buildCar(spec);
    const cz = z + spec.width / 2;
    car.position.set(120, 0, cz);
    car.rotation.y = spec.kind === 'semi' ? Math.PI : 0;
    scene.add(car);
    const tag = label(spec.name, 0.8);
    tag.position.set(120 + (spec.kind === 'semi' ? -6 : -5), spec.height + 0.8, cz);
    scene.add(tag);
    colliders.push({
      box: new THREE.Box3(new THREE.Vector3(120 - spec.length / 2, 0, cz - spec.width / 2), new THREE.Vector3(120 + spec.length / 2, spec.height, cz + spec.width / 2)),
      label: spec.label,
    });
    z += spec.width + 1.1;
  }
  const lineupZone = new THREE.Box3(new THREE.Vector3(120 - 4.5, 0, zoneMin), new THREE.Vector3(120 + 4.5, 4.2, z));

  // ---- Crowd stands ----
  const standMat = new THREE.MeshStandardMaterial({ color: 0x3a3f48, roughness: 0.8 });
  const crowdGeo = new THREE.BoxGeometry(0.45, 1.1, 0.35);
  const crowdMat = new THREE.MeshStandardMaterial({ roughness: 0.9 });
  const palette = [0x1c1c1c, 0x2d3a5a, 0xe8e8e8, 0x8a2b2b, 0x5a6b4a, 0xb8a27a, 0x404040, 0x6b2e5a];
  const stands = (x: number, z0: number, z1: number, facing: number) => {
    const tiers = 6;
    const count = Math.floor((z1 - z0) / 0.7) * tiers;
    const crowd = new THREE.InstancedMesh(crowdGeo, crowdMat, count);
    const m = new THREE.Matrix4();
    const col = new THREE.Color();
    let i = 0;
    for (let t = 0; t < tiers; t++) {
      const step = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.8 * (t + 1), z1 - z0), standMat);
      const sx = x - facing * t * 1.6;
      step.position.set(sx, 0.4 * (t + 1), (z0 + z1) / 2);
      step.receiveShadow = true;
      step.castShadow = true;
      scene.add(step);
      for (let zz = z0 + 0.4; zz < z1 - 0.3 && i < count; zz += 0.7) {
        if (Math.random() < 0.18) continue;
        m.makeRotationY(facing > 0 ? Math.PI / 2 : -Math.PI / 2);
        m.setPosition(sx + (Math.random() - 0.5) * 0.4, 0.8 * (t + 1) + 0.55, zz + (Math.random() - 0.5) * 0.2);
        crowd.setMatrixAt(i, m);
        crowd.setColorAt(i, col.setHex(palette[Math.floor(Math.random() * palette.length)]));
        i++;
      }
    }
    crowd.count = i;
    crowd.castShadow = true;
    scene.add(crowd);
    colliders.push({
      box: new THREE.Box3(
        new THREE.Vector3(Math.min(x, x - facing * tiers * 1.6) - 0.8, 0, z0),
        new THREE.Vector3(Math.max(x, x - facing * tiers * 1.6) + 0.8, tiers * 0.8 + 1.5, z1),
      ),
      label: 'crowd barrier',
    });
  };
  stands(-30, -70, 30, 1);
  stands(30, -40, 20, -1);
  stands(150, -50, 10, -1);

  // ---- Floodlight towers ----
  const lampMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff3dd, emissiveIntensity: 4 });
  for (const [x, zz] of [
    [-24, -80],
    [-24, 50],
    [24, 70],
    [90, -90],
    [155, 40],
    [80, 30],
  ]) {
    scene.add(beam(new THREE.Vector3(x, 0, zz), new THREE.Vector3(x, 30, zz), 0.6, darkSteel));
    const head = new THREE.Mesh(new THREE.BoxGeometry(3.2, 1.6, 0.4), lampMat);
    head.position.set(x, 30.5, zz);
    head.lookAt(x > 60 ? 120 : 0, 0, zz > 0 ? 20 : -20);
    scene.add(head);
    colliders.push({ box: new THREE.Box3(new THREE.Vector3(x - 0.5, 0, zz - 0.5), new THREE.Vector3(x + 0.5, 31, zz + 0.5)), label: 'floodlight mast' });
  }
  const fill = new THREE.PointLight(0xfff0dd, 900, 140, 1.6);
  fill.position.set(-10, 40, 30);
  scene.add(fill);

  // ---- Distant scenery: a rocket on the pad and low mesas ----
  const rocket = new THREE.Group();
  const ss = new THREE.MeshStandardMaterial({ color: 0xc9ccd2, metalness: 0.9, roughness: 0.35 });
  const booster = new THREE.Mesh(new THREE.CylinderGeometry(4.5, 4.5, 70, 32), ss);
  booster.position.y = 35 + 20;
  const ship = new THREE.Mesh(new THREE.CylinderGeometry(4.5, 4.5, 50, 32), ss);
  ship.position.y = 70 + 25 + 20;
  const nose = new THREE.Mesh(new THREE.ConeGeometry(4.5, 12, 32), ss);
  nose.position.y = 70 + 50 + 6 + 20;
  const mount = new THREE.Mesh(new THREE.CylinderGeometry(9, 11, 20, 24), darkSteel);
  mount.position.y = 10;
  const towerSS = new THREE.Mesh(new THREE.BoxGeometry(10, 150, 10), darkSteel);
  towerSS.position.set(16, 75, 0);
  rocket.add(booster, ship, nose, mount, towerSS);
  rocket.position.set(-320, 0, 420);
  scene.add(rocket);

  const mesaMat = new THREE.MeshStandardMaterial({ color: 0x7a5a48, roughness: 1, flatShading: true });
  for (let i = 0; i < 26; i++) {
    const a = (i / 26) * Math.PI * 2 + Math.random() * 0.2;
    const r = 900 + Math.random() * 300;
    const mesa = new THREE.Mesh(new THREE.CylinderGeometry(40 + Math.random() * 80, 90 + Math.random() * 120, 20 + Math.random() * 50, 7), mesaMat);
    mesa.position.set(Math.cos(a) * r, 8, Math.sin(a) * r);
    scene.add(mesa);
  }

  const spawns: Spawn[] = [
    { name: 'The Ramp', pos: new THREE.Vector3(0, 0, -150), yaw: 0 },
    { name: 'The Kickflip', pos: new THREE.Vector3(120, 0, -170), yaw: 0 },
  ];

  const broadcastCams = [
    new THREE.Vector3(-26, 9, -20),
    new THREE.Vector3(-26, 16, 46),
    new THREE.Vector3(26, 22, 20),
    new THREE.Vector3(150, 7, -55),
    new THREE.Vector3(150, 9, 0),
    new THREE.Vector3(-14, 3, -130),
    new THREE.Vector3(108, 3, -140),
    new THREE.Vector3(146, 8, 60),
  ];

  return { ramps: [bigRamp], bigRamp, colliders, spawns, lineupZone, sun, broadcastCams };
}
