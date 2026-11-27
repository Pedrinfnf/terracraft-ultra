import * as THREE from 'three';
import { BlockId, CHUNK_HEIGHT, QualityPreset } from '../types';
import { World } from '../core/World';
import { SharedFluidUniforms } from './FluidShaders';

/**
 * Physically inspired Rayleigh/Mie atmospheric sky dome with sun/moon discs,
 * twinkling starfield, drifting volumetric-style clouds, dynamic shadow-casting
 * sun/moon lighting, and pooled flickering lava/glowstone point lights.
 */
export class SkySystem {
  readonly skyMesh: THREE.Mesh;
  readonly sunLight: THREE.DirectionalLight;
  readonly hemiLight: THREE.HemisphereLight;
  readonly ambientLight: THREE.AmbientLight;
  readonly lavaLights: THREE.PointLight[] = [];

  private readonly skyUniforms: {
    uSunDir: { value: THREE.Vector3 };
    uTime: { value: number };
    uZenithColor: { value: THREE.Color };
    uHorizonColor: { value: THREE.Color };
    uSunColor: { value: THREE.Color };
    uNightFactor: { value: number };
    uRainFactor: { value: number };
  };

  private lavaScanTimer = 0;

  constructor(scene: THREE.Scene, quality: QualityPreset) {
    this.skyUniforms = {
      uSunDir: { value: new THREE.Vector3(0.45, 0.78, -0.42).normalize() },
      uTime: { value: 0 },
      uZenithColor: { value: new THREE.Color('#2364b8') },
      uHorizonColor: { value: new THREE.Color('#a4d7f5') },
      uSunColor: { value: new THREE.Color('#fff4d8') },
      uNightFactor: { value: 0 },
      uRainFactor: { value: 0 },
    };

    const skyGeom = new THREE.SphereGeometry(280, 32, 20);
    const skyMat = new THREE.ShaderMaterial({
      uniforms: this.skyUniforms,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform vec3 uSunDir;
        uniform float uTime;
        uniform vec3 uZenithColor;
        uniform vec3 uHorizonColor;
        uniform vec3 uSunColor;
        uniform float uNightFactor;
        uniform float uRainFactor;

        varying vec3 vDir;

        float hash21(vec2 p) {
          p = fract(p * vec2(127.1, 311.7));
          p += dot(p, p + 34.5);
          return fract(p.x * p.y);
        }

        float noise2(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          vec2 u = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
            mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
            u.y
          );
        }

        float fbm(vec2 p) {
          float s = 0.0;
          float a = 0.52;
          for (int i = 0; i < 4; i++) {
            s += a * noise2(p);
            p = p * 2.08 + vec2(13.1, 7.7);
            a *= 0.48;
          }
          return s;
        }

        void main() {
          vec3 dir = normalize(vDir);
          float h = clamp(dir.y, 0.0, 1.0);

          // Rayleigh vertical atmospheric gradient
          vec3 col = mix(uHorizonColor, uZenithColor, pow(h, 0.58));
          // Darken subtly below horizon
          if (dir.y < 0.0) {
            col = mix(uHorizonColor, uHorizonColor * 0.45, clamp(-dir.y * 3.0, 0.0, 1.0));
          }

          // Mie forward solar glow & crisp Sun disc
          vec3 sunD = normalize(uSunDir);
          float sunDot = max(dot(dir, sunD), 0.0);
          float sunDisc = smoothstep(0.9985, 0.9994, sunDot) * (1.0 - uRainFactor * 0.8);
          float sunHalo = pow(sunDot, 16.0) * 0.48 + pow(sunDot, 140.0) * 0.75;
          float sunVis = smoothstep(-0.12, 0.08, sunD.y);
          col += uSunColor * (sunHalo * (1.0 - uRainFactor * 0.65) + sunDisc * 2.6) * sunVis;

          // Moon disc opposite the sun
          float moonDot = max(dot(dir, -sunD), 0.0);
          float moonDisc = smoothstep(0.9988, 0.9995, moonDot) * uNightFactor * (1.0 - uRainFactor * 0.8);
          float moonHalo = pow(moonDot, 48.0) * 0.22 * uNightFactor;
          col += vec3(0.75, 0.85, 1.0) * (moonDisc * 1.4 + moonHalo);

          // Crisp starfield at night
          if (uNightFactor > 0.05 && dir.y > 0.04) {
            vec2 starCell = floor((dir.xz / (dir.y + 0.35)) * 130.0);
            float starRnd = hash21(starCell);
            if (starRnd > 0.992) {
              float twinkle = 0.6 + 0.4 * sin(uTime * 3.2 + starRnd * 80.0);
              col += vec3(0.85, 0.92, 1.0) * twinkle * uNightFactor * smoothstep(0.04, 0.25, dir.y) * (1.0 - uRainFactor);
            }
          }

          // Layered procedural sunlit clouds
          if (dir.y > 0.03) {
            vec2 cloudUV = (dir.xz / (dir.y + 0.22)) * 1.15 + vec2(uTime * 0.012, uTime * 0.005);
            float c = fbm(cloudUV);
            float coverage = mix(0.54, 0.34, uRainFactor);
            float cloudAlpha = smoothstep(coverage, coverage + 0.24, c) * smoothstep(0.03, 0.22, dir.y);
            vec3 cloudBright = mix(vec3(0.98, 0.99, 1.0), uSunColor, 0.35) * mix(1.0, 0.16, uNightFactor);
            vec3 cloudStorm = vec3(0.32, 0.37, 0.44) * mix(1.0, 0.25, uNightFactor);
            vec3 cloudCol = mix(cloudBright, cloudStorm, uRainFactor);
            // Warm silver-lining near the sun
            cloudCol += uSunColor * pow(sunDot, 10.0) * 0.35 * sunVis * (1.0 - uRainFactor * 0.5);
            col = mix(col, cloudCol, cloudAlpha * 0.82);
          }

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });

    this.skyMesh = new THREE.Mesh(skyGeom, skyMat);
    this.skyMesh.frustumCulled = false;
    this.skyMesh.renderOrder = -10;
    scene.add(this.skyMesh);

    this.sunLight = new THREE.DirectionalLight('#fff5e0', 2.4);
    this.sunLight.castShadow = quality !== 'low';
    this.configureShadows(quality);
    scene.add(this.sunLight);
    scene.add(this.sunLight.target);

    this.hemiLight = new THREE.HemisphereLight('#8ecaff', '#3c4d32', 0.85);
    scene.add(this.hemiLight);

    this.ambientLight = new THREE.AmbientLight('#8aa4c2', 0.28);
    scene.add(this.ambientLight);

    // Pooled dynamic orange flickering firelights for nearby lava cascades & glowstone
    const numLights = quality === 'low' ? 2 : 4;
    for (let i = 0; i < numLights; i++) {
      const pt = new THREE.PointLight('#ff6414', 0, 18, 1.6);
      pt.castShadow = false;
      scene.add(pt);
      this.lavaLights.push(pt);
    }
  }

  configureShadows(quality: QualityPreset): void {
    const enabled = quality !== 'low';
    this.sunLight.castShadow = enabled;
    const mapSize = quality === 'ultra' ? 2048 : quality === 'high' ? 1536 : 1024;
    if (this.sunLight.shadow.mapSize.width !== mapSize) {
      this.sunLight.shadow.mapSize.set(mapSize, mapSize);
      if (this.sunLight.shadow.map) {
        this.sunLight.shadow.map.dispose();
        this.sunLight.shadow.map = null;
      }
    }
    const d = quality === 'ultra' ? 62 : quality === 'high' ? 52 : 38;
    const cam = this.sunLight.shadow.camera;
    cam.left = -d;
    cam.right = d;
    cam.top = d;
    cam.bottom = -d;
    cam.near = 4;
    cam.far = 180;
    cam.updateProjectionMatrix();
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.035;
  }

  update(
    dt: number,
    elapsed: number,
    timeOfDay: number,
    raining: boolean,
    playerPos: THREE.Vector3,
    world: World,
    fluidUniforms: SharedFluidUniforms,
    sceneFog: THREE.Fog
  ): void {
    this.skyMesh.position.copy(playerPos);
    this.skyUniforms.uTime.value = elapsed;

    // Smoothly blend rain cloud cover
    const targetRain = raining ? 1.0 : 0.0;
    this.skyUniforms.uRainFactor.value += (targetRain - this.skyUniforms.uRainFactor.value) * Math.min(1, dt * 2.5);
    const rainF = this.skyUniforms.uRainFactor.value;

    // Solar orbit angle: 6:00 sunrise, 12:00 zenith, 18:00 sunset, 0:00 midnight
    const sunAngle = ((timeOfDay - 6) / 24) * Math.PI * 2;
    const sunY = Math.sin(sunAngle);
    const sunX = Math.cos(sunAngle) * 0.85;
    const sunZ = -0.45;
    const sunDir = this.skyUniforms.uSunDir.value.set(sunX, sunY, sunZ).normalize();

    const dayFactor = THREE.MathUtils.smoothstep(sunY, -0.15, 0.22);
    const sunsetFactor =
      Math.exp(-Math.pow((sunY - 0.04) / 0.16, 2)) * (1 - rainF * 0.65);
    const nightFactor = 1.0 - dayFactor;
    this.skyUniforms.uNightFactor.value = nightFactor;

    // Atmospheric palette interpolation
    const zenithDay = new THREE.Color('#1f63b8');
    const zenithNight = new THREE.Color('#050a18');
    const zenithRain = new THREE.Color('#3b4856');
    const horizonDay = new THREE.Color('#9dd2f4');
    const horizonSunset = new THREE.Color('#ff894c');
    const horizonNight = new THREE.Color('#101c34');
    const horizonRain = new THREE.Color('#647482');

    const zenith = zenithNight.clone().lerp(zenithDay, dayFactor).lerp(zenithRain, rainF * 0.72);
    const horizon = horizonNight
      .clone()
      .lerp(horizonDay, dayFactor)
      .lerp(horizonSunset, sunsetFactor * 0.85)
      .lerp(horizonRain, rainF * 0.75);

    const sunCol = new THREE.Color('#9ab8ff')
      .lerp(new THREE.Color('#fff5df'), dayFactor)
      .lerp(new THREE.Color('#ff8a3d'), sunsetFactor * 0.82);

    this.skyUniforms.uZenithColor.value.copy(zenith);
    this.skyUniforms.uHorizonColor.value.copy(horizon);
    this.skyUniforms.uSunColor.value.copy(sunCol);

    // Shadow-casting key light tracks either sun (day) or moon (night) with texel snapping!
    const lightDir = sunY >= -0.05 ? sunDir : sunDir.clone().negate();
    const snapX = Math.round(playerPos.x * 0.5) * 2;
    const snapZ = Math.round(playerPos.z * 0.5) * 2;
    const snapY = Math.round(playerPos.y * 0.5) * 2;
    this.sunLight.target.position.set(snapX, snapY, snapZ);
    this.sunLight.position.set(
      snapX + lightDir.x * 80,
      snapY + Math.max(12, lightDir.y * 80),
      snapZ + lightDir.z * 80
    );
    this.sunLight.color.copy(sunCol);
    this.sunLight.intensity =
      (sunY >= -0.05 ? 0.35 + dayFactor * 2.35 : 0.42) * (1 - rainF * 0.48);

    this.hemiLight.color.copy(horizon);
    this.hemiLight.groundColor.set('#2b241c').lerp(new THREE.Color('#4a4332'), dayFactor);
    this.hemiLight.intensity = (0.32 + dayFactor * 0.62) * (1 - rainF * 0.22);
    this.ambientLight.intensity = 0.22 + nightFactor * 0.14;

    // Sync shared fog & fluid shader uniforms
    sceneFog.color.copy(horizon);
    fluidUniforms.uTime.value = elapsed;
    fluidUniforms.uSunDir.value.copy(sunDir);
    fluidUniforms.uSunColor.value.copy(sunCol);
    fluidUniforms.uSkyHorizon.value.copy(horizon);
    fluidUniforms.uSkyZenith.value.copy(zenith);
    fluidUniforms.uFogColor.value.copy(horizon);
    fluidUniforms.uFogNear.value = sceneFog.near;
    fluidUniforms.uFogFar.value = sceneFog.far;
    fluidUniforms.uDayFactor.value = dayFactor * (1 - rainF * 0.35);

    // Periodically scan nearest glowing lava/magma/glowstone clusters to place warm dynamic firelights
    this.lavaScanTimer -= dt;
    if (this.lavaScanTimer <= 0) {
      this.lavaScanTimer = 0.35;
      this.updateDynamicEmissiveLights(playerPos, world);
    }

    // Subtle organic fire flicker
    for (let i = 0; i < this.lavaLights.length; i++) {
      const pt = this.lavaLights[i];
      if (pt.userData.baseIntensity > 0) {
        const flicker = 0.88 + 0.14 * Math.sin(elapsed * 7.5 + i * 2.1) + 0.06 * Math.cos(elapsed * 13.0 + i);
        pt.intensity = (pt.userData.baseIntensity as number) * flicker;
      }
    }
  }

  private updateDynamicEmissiveLights(playerPos: THREE.Vector3, world: World): void {
    const candidates: Array<{ x: number; y: number; z: number; distSq: number; color: number; intensity: number }> = [];
    const px = Math.floor(playerPos.x);
    const py = Math.floor(playerPos.y);
    const pz = Math.floor(playerPos.z);

    // Sparse stride-2 scan within 22 blocks for fast mobile-safe lava light placement
    for (let dy = -12; dy <= 14; dy += 2) {
      const y = py + dy;
      if (y < 1 || y >= CHUNK_HEIGHT - 1) continue;
      for (let dz = -22; dz <= 22; dz += 2) {
        for (let dx = -22; dx <= 22; dx += 2) {
          const x = px + dx;
          const z = pz + dz;
          if (!world.isChunkLoadedAt(x, z)) continue;
          const lava = world.getLava(x, y, z);
          if (lava > 50) {
            const d2 = dx * dx + dy * dy + dz * dz;
            candidates.push({ x: x + 0.5, y: y + 1.3, z: z + 0.5, distSq: d2, color: 0xff5a12, intensity: 4.2 });
            continue;
          }
          const bid = world.getBlock(x, y, z);
          if (bid === BlockId.GLOWSTONE) {
            const d2 = dx * dx + dy * dy + dz * dz;
            candidates.push({ x: x + 0.5, y: y + 0.5, z: z + 0.5, distSq: d2, color: 0xffd272, intensity: 3.4 });
          } else if (bid === BlockId.MAGMA_ROCK) {
            const d2 = dx * dx + dy * dy + dz * dz;
            candidates.push({ x: x + 0.5, y: y + 1.1, z: z + 0.5, distSq: d2, color: 0xff480e, intensity: 2.2 });
          }
        }
      }
    }

    candidates.sort((a, b) => a.distSq - b.distSq);

    const chosen: typeof candidates = [];
    for (let i = 0; i < candidates.length && chosen.length < this.lavaLights.length; i++) {
      const c = candidates[i];
      // Space lights at least 6 blocks apart so illumination covers a wide lava river!
      let tooClose = false;
      for (let j = 0; j < chosen.length; j++) {
        const dx = chosen[j].x - c.x;
        const dy = chosen[j].y - c.y;
        const dz = chosen[j].z - c.z;
        if (dx * dx + dy * dy + dz * dz < 36) {
          tooClose = true;
          break;
        }
      }
      if (!tooClose) chosen.push(c);
    }

    for (let i = 0; i < this.lavaLights.length; i++) {
      const pt = this.lavaLights[i];
      if (i < chosen.length) {
        const c = chosen[i];
        pt.position.set(c.x, c.y, c.z);
        pt.color.setHex(c.color);
        pt.userData.baseIntensity = c.intensity;
        pt.intensity = c.intensity;
      } else {
        pt.userData.baseIntensity = 0;
        pt.intensity = 0;
      }
    }
  }

  dispose(): void {
    this.skyMesh.geometry.dispose();
    (this.skyMesh.material as THREE.Material).dispose();
    if (this.sunLight.shadow.map) {
      this.sunLight.shadow.map.dispose();
    }
  }
}
