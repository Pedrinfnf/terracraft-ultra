import * as THREE from 'three';

const MAX_PARTICLES = 1800;

export type ParticleKind = 'steam' | 'ember' | 'splash' | 'debris' | 'rain';

/**
 * High-performance pooled GPU Points particle system (zero per-frame GC allocations).
 * Powers boiling water+lava steam clouds, rising volcanic embers, waterfall splashes,
 * mining/TNT debris, and dynamic rainstorms.
 */
export class ParticleSystem {
  readonly points: THREE.Points;
  private readonly geometry: THREE.BufferGeometry;
  private readonly material: THREE.ShaderMaterial;
  private readonly spriteTex: THREE.CanvasTexture;

  private readonly pos = new Float32Array(MAX_PARTICLES * 3);
  private readonly vel = new Float32Array(MAX_PARTICLES * 3);
  private readonly col = new Float32Array(MAX_PARTICLES * 3);
  private readonly size = new Float32Array(MAX_PARTICLES);
  private readonly alpha = new Float32Array(MAX_PARTICLES);
  private readonly life = new Float32Array(MAX_PARTICLES);
  private readonly maxLife = new Float32Array(MAX_PARTICLES);
  private readonly gravity = new Float32Array(MAX_PARTICLES);

  private cursor = 0;

  constructor(scene: THREE.Scene) {
    this.spriteTex = createSoftParticleTexture();

    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    this.geometry.setAttribute('aColor', new THREE.BufferAttribute(this.col, 3));
    this.geometry.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1));
    this.geometry.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1));

    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: this.spriteTex },
        uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
      },
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        attribute vec3 aColor;
        attribute float aSize;
        attribute float aAlpha;
        uniform float uPixelRatio;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vColor = aColor;
          vAlpha = aAlpha;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = clamp((aSize * 210.0 * uPixelRatio) / max(1.0, -mv.z), 1.5, 90.0);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        precision mediump float;
        uniform sampler2D uMap;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          if (vAlpha <= 0.01) discard;
          vec4 tex = texture2D(uMap, gl_PointCoord);
          float a = tex.a * vAlpha;
          if (a <= 0.01) discard;
          gl_FragColor = vec4(vColor * tex.rgb, a);
        }
      `,
    });

    this.points = new THREE.Points(this.geometry, this.material);
    this.points.frustumCulled = false;
    scene.add(this.points);
  }

  private allocIndex(): number {
    for (let tries = 0; tries < 24; tries++) {
      const idx = this.cursor;
      this.cursor = (this.cursor + 1) % MAX_PARTICLES;
      if (this.life[idx] <= 0) return idx;
    }
    const idx = this.cursor;
    this.cursor = (this.cursor + 1) % MAX_PARTICLES;
    return idx;
  }

  spawnSteam(x: number, y: number, z: number, count = 10): void {
    for (let i = 0; i < count; i++) {
      const idx = this.allocIndex();
      const p3 = idx * 3;
      this.pos[p3] = x + 0.5 + (Math.random() - 0.5) * 0.9;
      this.pos[p3 + 1] = y + 0.7 + Math.random() * 0.4;
      this.pos[p3 + 2] = z + 0.5 + (Math.random() - 0.5) * 0.9;

      this.vel[p3] = (Math.random() - 0.5) * 0.9;
      this.vel[p3 + 1] = 1.4 + Math.random() * 2.2;
      this.vel[p3 + 2] = (Math.random() - 0.5) * 0.9;

      const shade = 0.85 + Math.random() * 0.14;
      this.col[p3] = shade;
      this.col[p3 + 1] = shade;
      this.col[p3 + 2] = shade * 1.03;

      this.size[idx] = 0.65 + Math.random() * 0.85;
      this.maxLife[idx] = 1.1 + Math.random() * 1.3;
      this.life[idx] = this.maxLife[idx];
      this.alpha[idx] = 0.72;
      this.gravity[idx] = -0.35; // Rising steam buoyancy
    }
  }

  spawnEmber(x: number, y: number, z: number, count = 6): void {
    for (let i = 0; i < count; i++) {
      const idx = this.allocIndex();
      const p3 = idx * 3;
      this.pos[p3] = x + 0.5 + (Math.random() - 0.5) * 0.9;
      this.pos[p3 + 1] = y + 0.8 + Math.random() * 0.3;
      this.pos[p3 + 2] = z + 0.5 + (Math.random() - 0.5) * 0.9;

      this.vel[p3] = (Math.random() - 0.5) * 1.6;
      this.vel[p3 + 1] = 1.8 + Math.random() * 2.8;
      this.vel[p3 + 2] = (Math.random() - 0.5) * 1.6;

      this.col[p3] = 1.0;
      this.col[p3 + 1] = 0.42 + Math.random() * 0.5;
      this.col[p3 + 2] = 0.08;

      this.size[idx] = 0.18 + Math.random() * 0.22;
      this.maxLife[idx] = 0.9 + Math.random() * 1.1;
      this.life[idx] = this.maxLife[idx];
      this.alpha[idx] = 0.95;
      this.gravity[idx] = 1.2;
    }
  }

  spawnSplash(x: number, y: number, z: number, count = 8): void {
    for (let i = 0; i < count; i++) {
      const idx = this.allocIndex();
      const p3 = idx * 3;
      this.pos[p3] = x + 0.5 + (Math.random() - 0.5) * 0.8;
      this.pos[p3 + 1] = y + 0.55;
      this.pos[p3 + 2] = z + 0.5 + (Math.random() - 0.5) * 0.8;

      this.vel[p3] = (Math.random() - 0.5) * 2.4;
      this.vel[p3 + 1] = 1.5 + Math.random() * 2.4;
      this.vel[p3 + 2] = (Math.random() - 0.5) * 2.4;

      this.col[p3] = 0.78;
      this.col[p3 + 1] = 0.94;
      this.col[p3 + 2] = 1.0;

      this.size[idx] = 0.24 + Math.random() * 0.28;
      this.maxLife[idx] = 0.55 + Math.random() * 0.45;
      this.life[idx] = this.maxLife[idx];
      this.alpha[idx] = 0.85;
      this.gravity[idx] = 8.5;
    }
  }

  spawnBlockDebris(x: number, y: number, z: number, hexColor: string, count = 14): void {
    const color = new THREE.Color(hexColor || '#888888');
    for (let i = 0; i < count; i++) {
      const idx = this.allocIndex();
      const p3 = idx * 3;
      this.pos[p3] = x + 0.5 + (Math.random() - 0.5) * 0.75;
      this.pos[p3 + 1] = y + 0.5 + (Math.random() - 0.5) * 0.75;
      this.pos[p3 + 2] = z + 0.5 + (Math.random() - 0.5) * 0.75;

      this.vel[p3] = (Math.random() - 0.5) * 4.5;
      this.vel[p3 + 1] = 2.0 + Math.random() * 3.8;
      this.vel[p3 + 2] = (Math.random() - 0.5) * 4.5;

      const shade = 0.75 + Math.random() * 0.35;
      this.col[p3] = Math.min(1, color.r * shade);
      this.col[p3 + 1] = Math.min(1, color.g * shade);
      this.col[p3 + 2] = Math.min(1, color.b * shade);

      this.size[idx] = 0.22 + Math.random() * 0.22;
      this.maxLife[idx] = 0.55 + Math.random() * 0.55;
      this.life[idx] = this.maxLife[idx];
      this.alpha[idx] = 0.95;
      this.gravity[idx] = 13.0;
    }
  }

  spawnExplosion(x: number, y: number, z: number): void {
    this.spawnSteam(x, y + 0.5, z, 28);
    this.spawnEmber(x, y + 0.5, z, 36);
    this.spawnBlockDebris(x, y, z, '#5a5048', 26);
  }

  spawnRainAround(playerPos: THREE.Vector3, count = 18): void {
    for (let i = 0; i < count; i++) {
      const idx = this.allocIndex();
      const p3 = idx * 3;
      this.pos[p3] = playerPos.x + (Math.random() - 0.5) * 34;
      this.pos[p3 + 1] = playerPos.y + 10 + Math.random() * 14;
      this.pos[p3 + 2] = playerPos.z + (Math.random() - 0.5) * 34;

      this.vel[p3] = -0.8;
      this.vel[p3 + 1] = -18.0 - Math.random() * 4.0;
      this.vel[p3 + 2] = 0.4;

      this.col[p3] = 0.72;
      this.col[p3 + 1] = 0.86;
      this.col[p3 + 2] = 0.98;

      this.size[idx] = 0.16;
      this.maxLife[idx] = 0.95;
      this.life[idx] = this.maxLife[idx];
      this.alpha[idx] = 0.55;
      this.gravity[idx] = 2.0;
    }
  }

  update(dt: number): void {
    for (let i = 0; i < MAX_PARTICLES; i++) {
      const l = this.life[i];
      if (l <= 0) {
        this.alpha[i] = 0;
        continue;
      }

      const nextL = l - dt;
      this.life[i] = nextL;
      if (nextL <= 0) {
        this.alpha[i] = 0;
        continue;
      }

      const p3 = i * 3;
      this.vel[p3 + 1] -= this.gravity[i] * dt;
      // Gentle air drag on steam & embers
      if (this.gravity[i] < 2.0) {
        this.vel[p3] *= 0.985;
        this.vel[p3 + 2] *= 0.985;
        this.size[i] += dt * 0.35;
      }
      this.pos[p3] += this.vel[p3] * dt;
      this.pos[p3 + 1] += this.vel[p3 + 1] * dt;
      this.pos[p3 + 2] += this.vel[p3 + 2] * dt;

      const t = nextL / Math.max(0.001, this.maxLife[i]);
      this.alpha[i] = Math.min(0.95, t * 1.15);
    }

    (this.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (this.geometry.attributes.aColor as THREE.BufferAttribute).needsUpdate = true;
    (this.geometry.attributes.aSize as THREE.BufferAttribute).needsUpdate = true;
    (this.geometry.attributes.aAlpha as THREE.BufferAttribute).needsUpdate = true;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
    this.spriteTex.dispose();
  }
}

function createSoftParticleTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.45, 'rgba(255,255,255,0.82)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}
