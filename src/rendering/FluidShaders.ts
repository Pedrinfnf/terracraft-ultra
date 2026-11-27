import * as THREE from 'three';

export interface SharedFluidUniforms {
  uTime: { value: number };
  uSunDir: { value: THREE.Vector3 };
  uSunColor: { value: THREE.Color };
  uSkyHorizon: { value: THREE.Color };
  uSkyZenith: { value: THREE.Color };
  uFogColor: { value: THREE.Color };
  uFogNear: { value: number };
  uFogFar: { value: number };
  uDayFactor: { value: number };
}

export function createSharedFluidUniforms(): SharedFluidUniforms {
  return {
    uTime: { value: 0 },
    uSunDir: { value: new THREE.Vector3(0.45, 0.78, -0.42).normalize() },
    uSunColor: { value: new THREE.Color('#fff5e0') },
    uSkyHorizon: { value: new THREE.Color('#9ed4f5') },
    uSkyZenith: { value: new THREE.Color('#2767b5') },
    uFogColor: { value: new THREE.Color('#a4d4ef') },
    uFogNear: { value: 42 },
    uFogFar: { value: 118 },
    uDayFactor: { value: 1.0 },
  };
}

/**
 * Ultra-Realistic Custom GLSL Water Shader:
 * - Gerstner-style flow-advected surface wave displacement
 * - Multi-octave analytical ripple normals (horizontal currents + vertical waterfall plunge!)
 * - Schlick Fresnel sky/sun reflection + GGX sun specular sparkle
 * - Beer-Lambert depth absorption (crystal turquoise shallows -> deep oceanic sapphire)
 * - Animated volumetric underwater caustics
 * - Velocity-driven & shoreline whitewater foam
 */
export function createWaterMaterial(uniforms: SharedFluidUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: uniforms as unknown as Record<string, THREE.IUniform>,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      attribute vec3 aFlow;
      attribute vec2 aMeta;

      uniform float uTime;

      varying vec3 vWorldPos;
      varying vec3 vNormal;
      varying vec3 vFlow;
      varying float vDepth;
      varying float vFoamHint;

      void main() {
        vec3 pos = position;
        float isCurtain = step(1.15, aMeta.y);
        float wallDamp = mix(1.0, 0.25, clamp(aMeta.y, 0.0, 1.0));
        float speed = length(aFlow.xz);

        // Multi-directional Gerstner-inspired wave displacement on free water surfaces
        if (isCurtain < 0.5) {
          vec2 flowDir = speed > 0.05 ? normalize(aFlow.xz) : vec2(0.7, 0.7);
          float p1 = dot(pos.xz, flowDir) * 2.1 - uTime * (2.6 + speed * 3.0);
          float p2 = dot(pos.xz, vec2(-flowDir.y, flowDir.x)) * 3.3 + uTime * 2.1;
          float p3 = (pos.x * 1.4 - pos.z * 1.9) + uTime * 1.7;
          float wave = (sin(p1) * 0.032 + cos(p2) * 0.02 + sin(p3) * 0.014) * wallDamp;
          pos.y += wave;
        } else {
          // Subtle rushing shimmer on vertical waterfalls
          pos += normal * (sin(pos.y * 5.0 + uTime * 10.0 + pos.x * 2.0) * 0.016);
        }

        vec4 worldPos = modelMatrix * vec4(pos, 1.0);
        vWorldPos = worldPos.xyz;
        vNormal = normalize(mat3(modelMatrix) * normal);
        vFlow = aFlow;
        vDepth = aMeta.x;
        vFoamHint = aMeta.y;

        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;

      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform vec3 uSkyHorizon;
      uniform vec3 uSkyZenith;
      uniform vec3 uFogColor;
      uniform float uFogNear;
      uniform float uFogFar;
      uniform float uDayFactor;

      varying vec3 vWorldPos;
      varying vec3 vNormal;
      varying vec3 vFlow;
      varying float vDepth;
      varying float vFoamHint;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float noise2(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        float a = hash21(i);
        float b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0));
        float d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
      }

      float fbm(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
        for (int i = 0; i < 4; i++) {
          v += a * noise2(p);
          p = rot * p * 2.05;
          a *= 0.5;
        }
        return v;
      }

      // Cellular underwater caustic shimmer pattern
      float caustics(vec2 p, float t) {
        float c1 = abs(sin(p.x * 2.3 + t * 1.4 + noise2(p * 1.6 + t * 0.4) * 3.0));
        float c2 = abs(sin(p.y * 2.5 - t * 1.2 + noise2(p * 1.8 - t * 0.5) * 3.0));
        float net = pow(1.0 - min(c1, c2), 4.0);
        return net;
      }

      void main() {
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 baseN = normalize(gl_FrontFacing ? vNormal : -vNormal);
        float isCurtain = step(1.15, vFoamHint);
        float horizSpeed = length(vFlow.xz);
        float fallSpeed = max(0.0, -vFlow.y);

        // Dual-layer advected UV coordinates (horizontal river flow OR downward waterfall plunge)
        vec2 uvBase = isCurtain > 0.5
          ? vec2(vWorldPos.x + vWorldPos.z, vWorldPos.y * 1.35)
          : vWorldPos.xz;

        vec2 flowVel = isCurtain > 0.5
          ? vec2(0.0, 2.8 + fallSpeed * 2.5)
          : (vFlow.xz * 2.4 + vec2(0.28, 0.18));

        vec2 pA = uvBase * 1.45 - flowVel * uTime;
        vec2 pB = uvBase * 2.85 + vec2(-flowVel.y, flowVel.x) * (uTime * 0.65) - flowVel * (uTime * 0.55);

        // Analytical finite-difference normal perturbation for crisp liquid facets
        float eps = 0.08;
        float h0 = fbm(pA) * 0.6 + fbm(pB) * 0.4;
        float hx = fbm(pA + vec2(eps, 0.0)) * 0.6 + fbm(pB + vec2(eps, 0.0)) * 0.4;
        float hy = fbm(pA + vec2(0.0, eps)) * 0.6 + fbm(pB + vec2(0.0, eps)) * 0.4;

        float waveStrength = mix(0.26, 0.42, clamp(horizSpeed + isCurtain, 0.0, 1.0));
        vec3 N;
        if (isCurtain > 0.5) {
          vec3 tangent = normalize(cross(vec3(0.0, 1.0, 0.0), baseN));
          N = normalize(baseN + tangent * ((h0 - hx) / eps) * waveStrength * 0.45 + vec3(0.0, (h0 - hy) / eps, 0.0) * waveStrength * 0.35);
        } else {
          N = normalize(baseN + vec3((h0 - hx) / eps, 0.0, (h0 - hy) / eps) * waveStrength);
        }

        // Physical Schlick Fresnel reflection (F0 = 0.02 for pure water)
        float NdotV = max(dot(N, V), 0.001);
        float fresnel = 0.02 + 0.98 * pow(1.0 - NdotV, 4.4);
        fresnel = clamp(fresnel, 0.04, 0.96);

        // Sky reflection color along reflected ray
        vec3 R = reflect(-V, N);
        float skyGrad = clamp(R.y * 0.65 + 0.25, 0.0, 1.0);
        vec3 skyRefl = mix(uSkyHorizon, uSkyZenith, pow(skyGrad, 0.7));

        // Beer-Lambert depth absorption (turquoise shallows -> rich alpine blue -> deep ocean)
        float depthNorm = clamp(vDepth / 6.0, 0.0, 1.0);
        vec3 shallowCol = vec3(0.14, 0.72, 0.74) * mix(0.28, 1.0, uDayFactor);
        vec3 midCol = vec3(0.04, 0.38, 0.58) * mix(0.22, 1.0, uDayFactor);
        vec3 deepCol = vec3(0.015, 0.13, 0.27) * mix(0.2, 1.0, uDayFactor);
        vec3 waterBody = mix(shallowCol, midCol, smoothstep(0.0, 0.42, depthNorm));
        waterBody = mix(waterBody, deepCol, smoothstep(0.35, 1.0, depthNorm));

        // Animated sunlight caustics visible in clear shallow & mid water
        float causticMask = (1.0 - depthNorm * 0.7) * max(0.15, uDayFactor) * (1.0 - isCurtain * 0.5);
        float cVal = caustics(uvBase * 1.15 - flowVel * (uTime * 0.35), uTime);
        waterBody += vec3(0.28, 0.78, 0.85) * cVal * causticMask * 0.36;

        // Combine refracted depth body + Fresnel sky reflection
        vec3 color = mix(waterBody, skyRefl, fresnel * 0.88);

        // Crisp sun/moon specular glitter (dual-lobe highlight)
        vec3 L = normalize(uSunDir);
        vec3 H = normalize(L + V);
        float NdotH = max(dot(N, H), 0.0);
        float specTight = pow(NdotH, 240.0) * 2.4;
        float specBroad = pow(NdotH, 28.0) * 0.28;
        float sunElev = smoothstep(-0.08, 0.18, L.y);
        color += uSunColor * (specTight + specBroad) * (0.25 + 0.95 * sunElev);

        // Dynamic whitewater foam (waterfalls, fast rapids, shoreline contact!)
        float foamNoise = fbm(uvBase * 4.2 - flowVel * (uTime * 1.4));
        float rushFoam = smoothstep(0.32, 0.78, horizSpeed * 0.95 + fallSpeed * 0.85 + isCurtain * 0.65);
        float shoreFoam = smoothstep(0.45, 0.95, clamp(vFoamHint, 0.0, 1.0)) * smoothstep(0.42, 0.72, foamNoise + 0.18);
        float foam = clamp(rushFoam * smoothstep(0.28, 0.68, foamNoise + isCurtain * 0.28) + shoreFoam * 0.55, 0.0, 0.92);
        vec3 foamColor = mix(vec3(0.55, 0.65, 0.75), vec3(0.96, 0.99, 1.0), uDayFactor);
        color = mix(color, foamColor, foam);

        // Transparency: shallow crystal water is translucent; deep, grazing, or foamy water turns denser
        float alpha = clamp(0.48 + depthNorm * 0.34 + fresnel * 0.32 + foam * 0.38, 0.52, 0.96);

        // Atmospheric distance fog
        float dist = distance(cameraPosition, vWorldPos);
        float fogFactor = smoothstep(uFogNear, uFogFar, dist);
        color = mix(color, uFogColor, fogFactor);
        alpha = mix(alpha, 0.98, fogFactor * 0.65);

        gl_FragColor = vec4(color, alpha);
      }
    `,
  });
}

/**
 * Ultra-Realistic Custom GLSL Molten Lava Shader:
 * - Slow viscous vertex billowing advected by real fluid velocity
 * - Domain-warped convectional magma rivers & cracked cooling basaltic crust
 * - Physical blackbody thermal gradient driven by real per-cell temperature from FluidEngine!
 * - Incandescent pulsating glow visible day & night
 */
export function createLavaMaterial(uniforms: SharedFluidUniforms): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: uniforms as unknown as Record<string, THREE.IUniform>,
    transparent: false,
    depthWrite: true,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      attribute vec3 aFlow;
      attribute vec2 aMeta;

      uniform float uTime;

      varying vec3 vWorldPos;
      varying vec3 vNormal;
      varying vec3 vFlow;
      varying float vTemp;
      varying float vCurtain;

      void main() {
        vec3 pos = position;
        float isCurtain = step(1.15, aMeta.y);
        if (isCurtain < 0.5) {
          float heave = sin(pos.x * 1.2 + uTime * 0.9) * cos(pos.z * 1.15 - uTime * 0.75) * 0.032;
          pos.y += heave;
        }

        vec4 worldPos = modelMatrix * vec4(pos, 1.0);
        vWorldPos = worldPos.xyz;
        vNormal = normalize(mat3(modelMatrix) * normal);
        vFlow = aFlow;
        vTemp = clamp(aMeta.x, 0.15, 1.0);
        vCurtain = isCurtain;

        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;

      uniform float uTime;
      uniform vec3 uFogColor;
      uniform float uFogNear;
      uniform float uFogFar;

      varying vec3 vWorldPos;
      varying vec3 vNormal;
      varying vec3 vFlow;
      varying float vTemp;
      varying float vCurtain;

      float hash21(vec2 p) {
        p = fract(p * vec2(234.34, 435.345));
        p += dot(p, p + 34.23);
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
        float v = 0.0;
        float a = 0.52;
        mat2 m = mat2(0.82, 0.57, -0.57, 0.82);
        for (int i = 0; i < 4; i++) {
          v += a * noise2(p);
          p = m * p * 2.02;
          a *= 0.48;
        }
        return v;
      }

      void main() {
        vec2 uv = vCurtain > 0.5
          ? vec2(vWorldPos.x + vWorldPos.z, vWorldPos.y * 1.15)
          : vWorldPos.xz;

        vec2 vel = vCurtain > 0.5
          ? vec2(0.0, 0.85)
          : (vFlow.xz * 0.7 + vec2(0.06, 0.05));

        // Domain-warped viscous convection cells
        vec2 p = uv * 0.85 - vel * (uTime * 0.65);
        vec2 warp = vec2(
          fbm(p + vec2(1.7, 9.2) + uTime * 0.14),
          fbm(p + vec2(8.3, 2.8) - uTime * 0.12)
        );
        float magmaNoise = fbm(p * 1.35 + warp * 2.1);

        // Glowing hot magma cracks between cooled basalt plates
        float cracks = 1.0 - abs(magmaNoise * 2.0 - 1.0);
        cracks = pow(clamp(cracks, 0.0, 1.0), 2.1);

        // Cell temperature + falling curtain boost keep active magma white-hot
        float flowHeat = clamp(length(vFlow) * 0.35 + vCurtain * 0.25, 0.0, 0.35);
        float pulse = 0.92 + 0.08 * sin(uTime * 2.6 + magmaNoise * 8.0);
        float heat = clamp((cracks * 0.92 + vTemp * 0.42 + flowHeat - 0.28) * pulse, 0.0, 1.0);

        // Blackbody thermal emission ramp: obsidian crust -> crimson -> molten orange -> white-yellow core
        vec3 crustCol = vec3(0.08, 0.04, 0.04);
        vec3 redCol = vec3(0.76, 0.09, 0.02);
        vec3 orangeCol = vec3(1.18, 0.40, 0.03);
        vec3 whiteHot = vec3(1.55, 1.32, 0.72);

        vec3 color = mix(crustCol, redCol, smoothstep(0.12, 0.40, heat));
        color = mix(color, orangeCol, smoothstep(0.38, 0.72, heat));
        color = mix(color, whiteHot, smoothstep(0.70, 0.97, heat));

        // Subtle dark crust rim shading so cooled lava domes show 3D relief
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 N = normalize(vNormal);
        float rim = pow(1.0 - max(dot(N, V), 0.0), 3.0);
        color += vec3(0.35, 0.08, 0.01) * rim * (1.0 - heat * 0.6);

        // Distance fog (lava cuts slightly through fog due to intense radiance)
        float dist = distance(cameraPosition, vWorldPos);
        float fogFactor = smoothstep(uFogNear, uFogFar * 1.15, dist) * 0.85;
        color = mix(color, uFogColor, fogFactor);

        gl_FragColor = vec4(color, 1.0);
      }
    `,
  });
}
