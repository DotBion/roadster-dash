import * as THREE from 'three';

interface Particle {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  size: number;
  color: THREE.Color;
  drag: number;
  gravity: number;
}

/** Lightweight CPU particle system for vapor plumes, dust and sparks. */
export class Particles {
  readonly points: THREE.Points;
  private readonly list: Particle[] = [];
  private readonly max: number;
  private readonly positions: Float32Array;
  private readonly colors: Float32Array;
  private readonly sizes: Float32Array;

  constructor(max = 2500) {
    this.max = max;
    this.positions = new Float32Array(max * 3);
    this.colors = new Float32Array(max * 4);
    this.sizes = new Float32Array(max);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(this.colors, 4));
    geo.setAttribute('size', new THREE.BufferAttribute(this.sizes, 1));
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d')!;
    const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.4, 'rgba(255,255,255,0.5)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { map: { value: new THREE.CanvasTexture(c) }, scale: { value: 600 } },
      vertexShader: `attribute float size; attribute vec4 color; varying vec4 vColor; uniform float scale;
        void main(){ vColor = color; vec4 mv = modelViewMatrix * vec4(position,1.0); gl_PointSize = size * scale / -mv.z; gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform sampler2D map; varying vec4 vColor;
        void main(){ vec4 t = texture2D(map, gl_PointCoord); gl_FragColor = vec4(vColor.rgb, vColor.a * t.a); if (gl_FragColor.a < 0.01) discard; }`,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
  }

  setScale(viewportHeight: number) {
    (this.points.material as THREE.ShaderMaterial).uniforms.scale.value = viewportHeight * 0.6;
  }

  emit(pos: THREE.Vector3, vel: THREE.Vector3, opts: { life: number; size: number; color: number; drag?: number; gravity?: number; spread?: number }) {
    if (this.list.length >= this.max) this.list.shift();
    const spread = opts.spread ?? 0;
    this.list.push({
      pos: pos.clone(),
      vel: vel.clone().add(new THREE.Vector3((Math.random() - 0.5) * spread, (Math.random() - 0.5) * spread, (Math.random() - 0.5) * spread)),
      life: opts.life * (0.7 + Math.random() * 0.6),
      maxLife: opts.life,
      size: opts.size,
      color: new THREE.Color(opts.color),
      drag: opts.drag ?? 1,
      gravity: opts.gravity ?? 0,
    });
  }

  burst(pos: THREE.Vector3, count: number, speed: number, color: number, size: number, life: number, gravity = -9.81) {
    for (let i = 0; i < count; i++) {
      const dir = new THREE.Vector3(Math.random() - 0.5, Math.random() * 0.8, Math.random() - 0.5).normalize();
      this.emit(pos, dir.multiplyScalar(speed * (0.3 + Math.random())), { life, size, color, drag: 1.5, gravity });
    }
  }

  update(dt: number) {
    for (let i = this.list.length - 1; i >= 0; i--) {
      const p = this.list[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.list.splice(i, 1);
        continue;
      }
      p.vel.multiplyScalar(Math.exp(-p.drag * dt));
      p.vel.y += p.gravity * dt;
      p.pos.addScaledVector(p.vel, dt);
      if (p.pos.y < 0.05) {
        p.pos.y = 0.05;
        p.vel.y = Math.abs(p.vel.y) * 0.2;
      }
    }
    const n = this.list.length;
    for (let i = 0; i < n; i++) {
      const p = this.list[i];
      const k = p.life / p.maxLife;
      this.positions.set([p.pos.x, p.pos.y, p.pos.z], i * 3);
      this.colors.set([p.color.r, p.color.g, p.color.b, Math.min(1, k * 1.4) * 0.85], i * 4);
      this.sizes[i] = p.size * (1.6 - k * 0.8);
    }
    const geo = this.points.geometry;
    geo.setDrawRange(0, n);
    geo.attributes.position.needsUpdate = true;
    geo.attributes.color.needsUpdate = true;
    geo.attributes.size.needsUpdate = true;
  }
}
