import * as THREE from 'three';
import { ATLAS_COLS, ATLAS_ROWS, TILE } from '../core/Blocks';
import { SeededNoise } from '../core/Noise';

export const TILE_SIZE = 128;
export const ATLAS_WIDTH = ATLAS_COLS * TILE_SIZE; // 1024
export const ATLAS_HEIGHT = ATLAS_ROWS * TILE_SIZE; // 512

export interface PBRAtlasBundle {
  albedoMap: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  emissiveMap: THREE.CanvasTexture;
  dispose: () => void;
}

interface TileBuffers {
  albedo: Uint8ClampedArray;
  height: Float32Array;
  roughness: Uint8ClampedArray;
  emissive: Uint8ClampedArray;
}

/**
 * Synthesizes a 1024x512 multi-channel procedural PBR atlas (Albedo, Sobel Normal,
 * Roughness, and Emissive) with 128x128 high-detail realistic textures per block face.
 */
export function buildProceduralPBRAtlas(seed = 1337): PBRAtlasBundle {
  const noise = new SeededNoise(seed);
  const fineNoise = new SeededNoise(seed ^ 0x9e3779b9);

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = ATLAS_WIDTH;
  albedoCanvas.height = ATLAS_HEIGHT;
  const albedoCtx = albedoCanvas.getContext('2d')!;
  const albedoImg = albedoCtx.createImageData(ATLAS_WIDTH, ATLAS_HEIGHT);

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = ATLAS_WIDTH;
  roughCanvas.height = ATLAS_HEIGHT;
  const roughCtx = roughCanvas.getContext('2d')!;
  const roughImg = roughCtx.createImageData(ATLAS_WIDTH, ATLAS_HEIGHT);

  const emissiveCanvas = document.createElement('canvas');
  emissiveCanvas.width = ATLAS_WIDTH;
  emissiveCanvas.height = ATLAS_HEIGHT;
  const emissiveCtx = emissiveCanvas.getContext('2d')!;
  const emissiveImg = emissiveCtx.createImageData(ATLAS_WIDTH, ATLAS_HEIGHT);

  const heightAtlas = new Float32Array(ATLAS_WIDTH * ATLAS_HEIGHT);

  const buffers: TileBuffers = {
    albedo: new Uint8ClampedArray(TILE_SIZE * TILE_SIZE * 4),
    height: new Float32Array(TILE_SIZE * TILE_SIZE),
    roughness: new Uint8ClampedArray(TILE_SIZE * TILE_SIZE * 4),
    emissive: new Uint8ClampedArray(TILE_SIZE * TILE_SIZE * 4),
  };

  const renderTile = (tileId: number, generator: (x: number, y: number, idx: number, p: number) => void) => {
    buffers.albedo.fill(0);
    buffers.height.fill(0.5);
    buffers.roughness.fill(210);
    buffers.emissive.fill(0);

    for (let y = 0; y < TILE_SIZE; y++) {
      for (let x = 0; x < TILE_SIZE; x++) {
        const idx = y * TILE_SIZE + x;
        const p = idx * 4;
        buffers.albedo[p + 3] = 255;
        buffers.roughness[p + 3] = 255;
        buffers.emissive[p + 3] = 255;
        generator(x, y, idx, p);
      }
    }

    const col = tileId % ATLAS_COLS;
    const row = Math.floor(tileId / ATLAS_COLS);
    const ox = col * TILE_SIZE;
    const oy = row * TILE_SIZE;

    for (let y = 0; y < TILE_SIZE; y++) {
      for (let x = 0; x < TILE_SIZE; x++) {
        const srcIdx = y * TILE_SIZE + x;
        const srcP = srcIdx * 4;
        const dstIdx = (oy + y) * ATLAS_WIDTH + (ox + x);
        const dstP = dstIdx * 4;

        albedoImg.data[dstP] = buffers.albedo[srcP];
        albedoImg.data[dstP + 1] = buffers.albedo[srcP + 1];
        albedoImg.data[dstP + 2] = buffers.albedo[srcP + 2];
        albedoImg.data[dstP + 3] = buffers.albedo[srcP + 3];

        roughImg.data[dstP] = buffers.roughness[srcP];
        roughImg.data[dstP + 1] = buffers.roughness[srcP + 1];
        roughImg.data[dstP + 2] = buffers.roughness[srcP + 2];
        roughImg.data[dstP + 3] = 255;

        emissiveImg.data[dstP] = buffers.emissive[srcP];
        emissiveImg.data[dstP + 1] = buffers.emissive[srcP + 1];
        emissiveImg.data[dstP + 2] = buffers.emissive[srcP + 2];
        emissiveImg.data[dstP + 3] = 255;

        heightAtlas[dstIdx] = buffers.height[srcIdx];
      }
    }
  };

  const setPixel = (
    idx: number,
    p: number,
    r: number,
    g: number,
    b: number,
    h: number,
    rough: number,
    a = 255,
    er = 0,
    eg = 0,
    eb = 0
  ) => {
    buffers.albedo[p] = clampByte(r);
    buffers.albedo[p + 1] = clampByte(g);
    buffers.albedo[p + 2] = clampByte(b);
    buffers.albedo[p + 3] = clampByte(a);
    buffers.height[idx] = h;
    const rg = clampByte(rough);
    buffers.roughness[p] = rg;
    buffers.roughness[p + 1] = rg;
    buffers.roughness[p + 2] = rg;
    buffers.emissive[p] = clampByte(er);
    buffers.emissive[p + 1] = clampByte(eg);
    buffers.emissive[p + 2] = clampByte(eb);
  };

  // Helper tileable fbm using periodic domain warp
  const tileFbm = (x: number, y: number, scale: number, seedOff: number) => {
    const u = (x / TILE_SIZE) * Math.PI * 2;
    const v = (y / TILE_SIZE) * Math.PI * 2;
    const nx = Math.cos(u) * scale + seedOff;
    const ny = Math.sin(u) * scale + seedOff * 0.7;
    const nz = Math.cos(v) * scale - seedOff * 0.5;
    const nw = Math.sin(v) * scale;
    return (
      noise.noise3D(nx, ny, nz) * 0.65 +
      fineNoise.noise3D(nx * 2.1 + nw, ny * 2.1, nz * 2.1) * 0.35
    );
  };

  // 0: GRASS_TOP — Lush layered natural grass blades + clover highlights
  renderTile(TILE.GRASS_TOP, (x, y, idx, p) => {
    const macro = tileFbm(x, y, 1.3, 1.1);
    const blades = fineNoise.noise2D(x * 0.38, y * 0.14);
    const micro = fineNoise.noise2D(x * 0.75 + 17, y * 0.75 - 9);
    const v = macro * 0.45 + blades * 0.35 + micro * 0.2;
    const r = 64 + v * 36 + (blades > 0.55 ? 16 : 0);
    const g = 132 + v * 46 + (blades > 0.55 ? 20 : 0);
    const b = 46 + v * 20;
    setPixel(idx, p, r, g, b, 0.5 + v * 0.38, 222 - blades * 20);
  });

  // 1: GRASS_SIDE — Rich soil base with overhanging organic grass blades & roots
  renderTile(TILE.GRASS_SIDE, (x, y, idx, p) => {
    const edgeNoise = noise.noise2D(x * 0.14, 4.2) * 14 + fineNoise.noise2D(x * 0.42, 9.1) * 6;
    const turfDepth = 26 + edgeNoise;
    if (y < turfDepth) {
      const shade = 1 - (y / Math.max(1, turfDepth)) * 0.24;
      const blade = fineNoise.noise2D(x * 0.45, y * 0.18);
      const r = (62 + blade * 28) * shade;
      const g = (130 + blade * 40) * shade;
      const b = (44 + blade * 18) * shade;
      setPixel(idx, p, r, g, b, 0.68 + blade * 0.25, 220);
    } else {
      const soil = tileFbm(x, y, 1.8, 3.7);
      const pebble = fineNoise.noise2D(x * 0.28 + 31, y * 0.28 + 11);
      const shadowBand = y < turfDepth + 7 ? 0.76 : 1.0;
      const isPebble = pebble > 0.68;
      const r = (isPebble ? 118 : 108 + soil * 30) * shadowBand;
      const g = (isPebble ? 108 : 76 + soil * 22) * shadowBand;
      const b = (isPebble ? 96 : 52 + soil * 16) * shadowBand;
      setPixel(idx, p, r, g, b, isPebble ? 0.72 : 0.44 + soil * 0.25, isPebble ? 185 : 235);
    }
  });

  // 2: DIRT — Moist rich soil with tiny stones and root speckles
  renderTile(TILE.DIRT, (x, y, idx, p) => {
    const soil = tileFbm(x, y, 1.9, 5.2);
    const grain = fineNoise.noise2D(x * 0.45, y * 0.45);
    const pebble = fineNoise.noise2D(x * 0.22 + 12, y * 0.22 - 8);
    const isPebble = pebble > 0.7;
    const r = isPebble ? 124 + grain * 18 : 106 + soil * 28 + grain * 12;
    const g = isPebble ? 114 + grain * 16 : 74 + soil * 20 + grain * 9;
    const b = isPebble ? 102 + grain * 14 : 50 + soil * 14 + grain * 7;
    setPixel(idx, p, r, g, b, isPebble ? 0.74 : 0.45 + soil * 0.28, isPebble ? 180 : 238);
  });

  // 3: STONE — Stratified natural granite/andesite with micro-cracks
  renderTile(TILE.STONE, (x, y, idx, p) => {
    const strata = tileFbm(x, y * 1.6, 1.5, 8.1);
    const crack = Math.abs(noise.noise2D(x * 0.09 + strata * 1.4, y * 0.09));
    const speck = fineNoise.noise2D(x * 0.55, y * 0.55);
    const isCrack = crack < 0.045;
    const base = isCrack ? 72 : 124 + strata * 26 + speck * 14;
    setPixel(idx, p, base * 0.98, base * 1.0, base * 1.04, isCrack ? 0.18 : 0.54 + strata * 0.22, isCrack ? 245 : 195 + speck * 25);
  });

  // 4: COBBLESTONE — Fitted weathered river stones with recessed mortar
  renderTile(TILE.COBBLESTONE, (x, y, idx, p) => {
    const cellX = (x % 32) / 32;
    const rowOff = Math.floor(y / 32) % 2 === 0 ? 0 : 0.5;
    const cx = ((x / 32 + rowOff) % 1) - 0.5;
    const cy = ((y / 32) % 1) - 0.5;
    const warp = fineNoise.noise2D(x * 0.15, y * 0.15) * 0.08;
    const edge = Math.max(Math.abs(cx + warp), Math.abs(cy - warp));
    const mortar = edge > 0.43;
    const tone = noise.noise2D(Math.floor(x / 32 + rowOff) * 3.1, Math.floor(y / 32) * 3.1);
    const grit = fineNoise.noise2D(x * 0.4, y * 0.4) * 14;
    const base = mortar ? 66 + grit * 0.5 : 112 + tone * 26 + grit + (0.45 - edge) * 35;
    const tint = cellX > 0.5 ? 1.02 : 0.97;
    setPixel(idx, p, base * tint, base, base * 1.03, mortar ? 0.14 : 0.72 - edge * 0.5, mortar ? 245 : 195);
  });

  // 5: SAND — Wind-rippled beach sand with subtle sparkling quartz grains
  renderTile(TILE.SAND, (x, y, idx, p) => {
    const ripple = Math.sin((y * 0.24 + noise.noise2D(x * 0.05, y * 0.05) * 2.2)) * 0.5 + 0.5;
    const grain = fineNoise.noise2D(x * 0.85, y * 0.85);
    const glint = grain > 0.76 ? 26 : 0;
    const r = 212 + ripple * 16 + grain * 12 + glint;
    const g = 192 + ripple * 14 + grain * 10 + glint;
    const b = 142 + ripple * 10 + grain * 8 + glint * 0.8;
    setPixel(idx, p, r, g, b, 0.42 + ripple * 0.22 + grain * 0.08, glint > 0 ? 90 : 218);
  });

  // 6: SNOW — Crisp alpine snow with soft drifts & ice crystal shimmer
  renderTile(TILE.SNOW, (x, y, idx, p) => {
    const drift = tileFbm(x, y, 1.2, 12.4);
    const crystal = fineNoise.noise2D(x * 0.9, y * 0.9);
    const sparkle = crystal > 0.78 ? 18 : 0;
    const r = 230 + drift * 16 + sparkle;
    const g = 238 + drift * 13 + sparkle;
    const b = 248 + drift * 8 + sparkle;
    setPixel(idx, p, r, g, b, 0.52 + drift * 0.22, sparkle > 0 ? 75 : 210);
  });

  // 7: OAK_LOG_SIDE — Deep vertical oak bark fissures
  renderTile(TILE.OAK_LOG_SIDE, (x, y, idx, p) => {
    const ridge = noise.noise2D(x * 0.22, y * 0.045);
    const groove = Math.sin(x * 0.42 + ridge * 3.2) * 0.5 + 0.5;
    const fiber = fineNoise.noise2D(x * 0.5, y * 0.14);
    const base = 0.55 + groove * 0.45 + fiber * 0.12;
    setPixel(idx, p, 108 * base, 76 * base, 46 * base, 0.25 + groove * 0.65, 232);
  });

  // 8: OAK_LOG_TOP — Concentric growth rings & outer bark rim
  renderTile(TILE.OAK_LOG_TOP, (x, y, idx, p) => {
    const dx = x - TILE_SIZE * 0.5;
    const dy = y - TILE_SIZE * 0.5;
    const dist = Math.hypot(dx, dy) / (TILE_SIZE * 0.5);
    const wobble = noise.noise2D(x * 0.08, y * 0.08) * 0.06;
    const d = dist + wobble;
    if (d > 0.86) {
      const b = 0.75 + fineNoise.noise2D(x * 0.3, y * 0.3) * 0.25;
      setPixel(idx, p, 88 * b, 62 * b, 38 * b, 0.3, 238);
    } else {
      const rings = Math.sin(d * 34) * 0.5 + 0.5;
      const shade = 0.78 + rings * 0.26;
      setPixel(idx, p, 178 * shade, 138 * shade, 86 * shade, 0.52 + rings * 0.14, 210);
    }
  });

  // 9: OAK_LEAVES — Layered botanical foliage with realistic dark dappled depth
  renderTile(TILE.OAK_LEAVES, (x, y, idx, p) => {
    const cluster = tileFbm(x, y, 2.2, 16.5);
    const leaf = fineNoise.noise2D(x * 0.26, y * 0.26);
    const alpha = cluster + leaf * 0.45 < -0.42 ? 0 : 255;
    const bright = 0.72 + (leaf * 0.5 + 0.5) * 0.55;
    setPixel(idx, p, 44 * bright, 114 * bright, 36 * bright, 0.5 + leaf * 0.35, 224, alpha);
  });

  // 10: OAK_PLANKS — Precision timber planks with woodgrain & seam bevels
  renderTile(TILE.OAK_PLANKS, (x, y, idx, p) => {
    const plankRow = Math.floor(y / 32);
    const localY = y % 32;
    const seamX = (x + plankRow * 48) % 128;
    const isSeam = localY === 0 || localY === 31 || seamX === 0;
    const grain = noise.noise2D(x * 0.05 + plankRow * 4.3, y * 0.28) * 18;
    const plankShade = 0.92 + ((plankRow * 37) % 5) * 0.035;
    const f = isSeam ? 0.52 : plankShade;
    setPixel(
      idx,
      p,
      (176 + grain) * f,
      (132 + grain * 0.8) * f,
      (82 + grain * 0.55) * f,
      isSeam ? 0.15 : 0.62 + grain * 0.005,
      isSeam ? 245 : 185
    );
  });

  // 11: BASALT_SIDE — Dark volcanic columnar basalt
  renderTile(TILE.BASALT_SIDE, (x, y, idx, p) => {
    const col = Math.sin(x * 0.25 + noise.noise2D(x * 0.07, y * 0.05) * 1.5) * 0.5 + 0.5;
    const pore = fineNoise.noise2D(x * 0.45, y * 0.35);
    const v = 42 + col * 24 + pore * 14;
    setPixel(idx, p, v * 0.98, v * 1.0, v * 1.06, 0.32 + col * 0.48 + pore * 0.12, 205);
  });

  // 12: BASALT_TOP — Fractured dark volcanic rock cap
  renderTile(TILE.BASALT_TOP, (x, y, idx, p) => {
    const n = tileFbm(x, y, 2.0, 21.3);
    const crack = Math.abs(noise.noise2D(x * 0.12, y * 0.12));
    const v = crack < 0.055 ? 28 : 50 + n * 20;
    setPixel(idx, p, v, v * 1.02, v * 1.08, crack < 0.055 ? 0.12 : 0.55 + n * 0.25, 202);
  });

  // 13: OBSIDIAN — Deep volcanic glass with violet-indigo conchoidal reflections
  renderTile(TILE.OBSIDIAN, (x, y, idx, p) => {
    const fracture = Math.abs(noise.noise2D(x * 0.11, y * 0.11));
    const sheen = fineNoise.noise2D(x * 0.22 + 5, y * 0.22 - 7);
    const ridge = fracture < 0.12 ? 1.0 : 0.0;
    const r = 22 + sheen * 16 + ridge * 32;
    const g = 14 + sheen * 10 + ridge * 16;
    const b = 36 + sheen * 24 + ridge * 58;
    setPixel(idx, p, r, g, b, 0.5 + ridge * 0.32 + sheen * 0.14, 58 + fracture * 65);
  });

  // 14: MAGMA_ROCK — Charred basalt split open by glowing molten magma veins!
  renderTile(TILE.MAGMA_ROCK, (x, y, idx, p) => {
    const warpX = noise.noise2D(x * 0.08, y * 0.08) * 10;
    const warpY = fineNoise.noise2D(x * 0.08 + 20, y * 0.08 - 10) * 10;
    const vein = Math.abs(noise.noise2D((x + warpX) * 0.095, (y + warpY) * 0.095));
    if (vein < 0.14) {
      const heat = 1 - vein / 0.14;
      const r = 220 + heat * 35;
      const g = 75 + heat * 165;
      const b = 10 + heat * 80;
      setPixel(idx, p, r, g, b, 0.2 + heat * 0.1, 120, 255, r, g * 0.85, b * 0.45);
    } else {
      const n = fineNoise.noise2D(x * 0.35, y * 0.35);
      const c = 38 + n * 16;
      setPixel(idx, p, c * 1.15, c * 0.92, c * 0.88, 0.72 + n * 0.15, 225);
    }
  });

  // 15: GLASS — Crystal-clear tempered architectural glass with bevelled frame & gleam
  renderTile(TILE.GLASS, (x, y, idx, p) => {
    const border = x < 6 || x >= TILE_SIZE - 6 || y < 6 || y >= TILE_SIZE - 6;
    const diag = Math.abs(x - y) < 12 || Math.abs(x - y - 28) < 6;
    if (border) {
      setPixel(idx, p, 195, 230, 245, 0.82, 45, 220);
    } else if (diag && x > 14 && x < 70) {
      setPixel(idx, p, 228, 246, 255, 0.56, 25, 115);
    } else {
      setPixel(idx, p, 175, 228, 245, 0.5, 20, 48);
    }
  });

  // 16: GLOWSTONE — Warm crystalline amber lamp facets (full emissive!)
  renderTile(TILE.GLOWSTONE, (x, y, idx, p) => {
    const crystal = tileFbm(x, y, 2.4, 33.1);
    const facet = Math.abs(fineNoise.noise2D(x * 0.18, y * 0.18));
    const core = 0.65 + (1 - facet) * 0.35;
    const r = 245 * core + crystal * 15;
    const g = 198 * core + crystal * 18;
    const b = 96 * core + crystal * 14;
    setPixel(idx, p, r, g, b, 0.55 + (1 - facet) * 0.35, 95, 255, r * 0.95, g * 0.78, b * 0.38);
  });

  // 17: BRICK — Realistic terracotta masonry bricks with mortar
  renderTile(TILE.BRICK, (x, y, idx, p) => {
    const row = Math.floor(y / 32);
    const ly = y % 32;
    const lx = (x + (row % 2) * 32) % 64;
    const mortar = ly < 4 || lx < 4;
    if (mortar) {
      const g = 178 + fineNoise.noise2D(x * 0.5, y * 0.5) * 16;
      setPixel(idx, p, g, g * 0.98, g * 0.92, 0.18, 245);
    } else {
      const vary = noise.noise2D(Math.floor((x + (row % 2) * 32) / 64) * 2.1, row * 2.7);
      const tex = fineNoise.noise2D(x * 0.42, y * 0.42) * 14;
      setPixel(idx, p, 162 + vary * 24 + tex, 76 + vary * 14 + tex * 0.6, 58 + vary * 10 + tex * 0.4, 0.74, 215);
    }
  });

  // Helper for realistic mineral ores embedded in granite
  const renderOre = (
    tileId: number,
    oreR: number,
    oreG: number,
    oreB: number,
    emissiveBoost: number,
    seedOff: number
  ) => {
    renderTile(tileId, (x, y, idx, p) => {
      const strata = tileFbm(x, y * 1.6, 1.5, 8.1);
      const speck = fineNoise.noise2D(x * 0.55, y * 0.55);
      const vein = fineNoise.noise2D(x * 0.14 + seedOff, y * 0.14 - seedOff);
      if (vein > 0.52) {
        const shine = (vein - 0.52) / 0.48;
        const r = oreR * (0.8 + shine * 0.4);
        const g = oreG * (0.8 + shine * 0.4);
        const b = oreB * (0.8 + shine * 0.4);
        setPixel(
          idx,
          p,
          r,
          g,
          b,
          0.78 + shine * 0.18,
          55,
          255,
          r * emissiveBoost,
          g * emissiveBoost,
          b * emissiveBoost
        );
      } else {
        const base = 122 + strata * 26 + speck * 14;
        setPixel(idx, p, base * 0.98, base, base * 1.04, 0.5 + strata * 0.2, 200);
      }
    });
  };

  renderOre(TILE.IRON_ORE, 208, 178, 152, 0.0, 11.4);
  renderOre(TILE.GOLD_ORE, 245, 204, 56, 0.22, 27.8);
  renderOre(TILE.DIAMOND_ORE, 74, 236, 248, 0.42, 41.2);

  // 21: TNT_SIDE — Red dynamite sticks bundled with crisp white band
  renderTile(TILE.TNT_SIDE, (x, y, idx, p) => {
    const band = y >= 42 && y <= 86;
    const stickSeam = x % 16 === 0;
    const grain = fineNoise.noise2D(x * 0.4, y * 0.4) * 12;
    if (band) {
      const darkStripe = y < 48 || y > 80;
      const v = darkStripe ? 42 : 228 + grain * 0.5;
      setPixel(idx, p, v, v, v, darkStripe ? 0.55 : 0.72, 200);
    } else {
      const shade = stickSeam ? 0.55 : 0.9 + Math.sin(((x % 16) / 16) * Math.PI) * 0.18;
      setPixel(idx, p, (205 + grain) * shade, (48 + grain * 0.4) * shade, (38 + grain * 0.3) * shade, stickSeam ? 0.2 : 0.65, 190);
    }
  });

  // 22: TNT_TOP — Bundled fuse tops
  renderTile(TILE.TNT_TOP, (x, y, idx, p) => {
    const cx = (x % 32) - 16;
    const cy = (y % 32) - 16;
    const d = Math.hypot(cx, cy);
    if (d < 4) setPixel(idx, p, 52, 46, 40, 0.85, 220);
    else if (d < 13) setPixel(idx, p, 194, 48, 36, 0.62, 190);
    else setPixel(idx, p, 72, 34, 26, 0.22, 235);
  });

  // 23: MOSSY_STONE — Wet mossy canyon rock
  renderTile(TILE.MOSSY_STONE, (x, y, idx, p) => {
    const strata = tileFbm(x, y * 1.4, 1.5, 8.1);
    const moss = tileFbm(x, y, 1.7, 52.3);
    const speck = fineNoise.noise2D(x * 0.55, y * 0.55);
    if (moss > 0.08) {
      const m = (moss - 0.08) / 0.92;
      setPixel(idx, p, 58 + m * 22 + speck * 12, 108 + m * 36 + speck * 16, 48 + m * 14, 0.65 + m * 0.22, 228);
    } else {
      const base = 114 + strata * 24 + speck * 12;
      setPixel(idx, p, base * 0.96, base * 1.0, base * 1.02, 0.48 + strata * 0.22, 200);
    }
  });

  // 24: PINE_LOG_SIDE — Darker alpine spruce bark
  renderTile(TILE.PINE_LOG_SIDE, (x, y, idx, p) => {
    const ridge = noise.noise2D(x * 0.24, y * 0.05);
    const groove = Math.sin(x * 0.46 + ridge * 3.0) * 0.5 + 0.5;
    const base = 0.5 + groove * 0.48;
    setPixel(idx, p, 76 * base, 52 * base, 34 * base, 0.25 + groove * 0.68, 236);
  });

  // 25: PINE_LEAVES — Deep evergreen pine needles
  renderTile(TILE.PINE_LEAVES, (x, y, idx, p) => {
    const cluster = tileFbm(x, y, 2.5, 61.8);
    const needle = fineNoise.noise2D(x * 0.45, y * 0.22);
    const alpha = cluster + needle * 0.4 < -0.46 ? 0 : 255;
    const bright = 0.72 + (needle * 0.5 + 0.5) * 0.45;
    setPixel(idx, p, 26 * bright, 86 * bright, 48 * bright, 0.48 + needle * 0.35, 226, alpha);
  });

  albedoCtx.putImageData(albedoImg, 0, 0);
  roughCtx.putImageData(roughImg, 0, 0);
  emissiveCtx.putImageData(emissiveImg, 0, 0);

  // Build tangent-space Sobel normal map strictly clamped within each tile boundary
  const normalCanvas = document.createElement('canvas');
  normalCanvas.width = ATLAS_WIDTH;
  normalCanvas.height = ATLAS_HEIGHT;
  const normalCtx = normalCanvas.getContext('2d')!;
  const normalImg = normalCtx.createImageData(ATLAS_WIDTH, ATLAS_HEIGHT);
  const strength = 2.6;

  for (let row = 0; row < ATLAS_ROWS; row++) {
    for (let col = 0; col < ATLAS_COLS; col++) {
      const ox = col * TILE_SIZE;
      const oy = row * TILE_SIZE;
      for (let ly = 0; ly < TILE_SIZE; ly++) {
        const y0 = oy + Math.max(0, ly - 1);
        const y1 = oy + ly;
        const y2 = oy + Math.min(TILE_SIZE - 1, ly + 1);
        for (let lx = 0; lx < TILE_SIZE; lx++) {
          const x0 = ox + Math.max(0, lx - 1);
          const x1 = ox + lx;
          const x2 = ox + Math.min(TILE_SIZE - 1, lx + 1);

          const tl = heightAtlas[y0 * ATLAS_WIDTH + x0];
          const tc = heightAtlas[y0 * ATLAS_WIDTH + x1];
          const tr = heightAtlas[y0 * ATLAS_WIDTH + x2];
          const ml = heightAtlas[y1 * ATLAS_WIDTH + x0];
          const mr = heightAtlas[y1 * ATLAS_WIDTH + x2];
          const bl = heightAtlas[y2 * ATLAS_WIDTH + x0];
          const bc = heightAtlas[y2 * ATLAS_WIDTH + x1];
          const br = heightAtlas[y2 * ATLAS_WIDTH + x2];

          const dx = (tr + 2 * mr + br - (tl + 2 * ml + bl)) * strength;
          const dy = (bl + 2 * bc + br - (tl + 2 * tc + tr)) * strength;
          const dz = 1.0;
          const invLen = 1 / Math.hypot(dx, dy, dz);

          const dstP = (y1 * ATLAS_WIDTH + x1) * 4;
          normalImg.data[dstP] = clampByte((-dx * invLen * 0.5 + 0.5) * 255);
          normalImg.data[dstP + 1] = clampByte((-dy * invLen * 0.5 + 0.5) * 255);
          normalImg.data[dstP + 2] = clampByte((dz * invLen * 0.5 + 0.5) * 255);
          normalImg.data[dstP + 3] = 255;
        }
      }
    }
  }
  normalCtx.putImageData(normalImg, 0, 0);

  const makeTex = (canvas: HTMLCanvasElement, srgb: boolean): THREE.CanvasTexture => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.flipY = false;
    tex.needsUpdate = true;
    return tex;
  };

  const albedoMap = makeTex(albedoCanvas, true);
  const normalMap = makeTex(normalCanvas, false);
  const roughnessMap = makeTex(roughCanvas, false);
  const emissiveMap = makeTex(emissiveCanvas, true);

  return {
    albedoMap,
    normalMap,
    roughnessMap,
    emissiveMap,
    dispose: () => {
      albedoMap.dispose();
      normalMap.dispose();
      roughnessMap.dispose();
      emissiveMap.dispose();
    },
  };
}

function clampByte(v: number): number {
  return v <= 0 ? 0 : v >= 255 ? 255 : v | 0;
}
