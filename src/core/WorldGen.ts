import { BlockId, CHUNK_HEIGHT, CHUNK_SIZE, FLUID_MAX } from '../types';
import { Chunk } from './Chunk';
import { hashCoords2D, hashCoords3D, SeededNoise } from './Noise';

export const SEA_LEVEL = 16;

export interface NaturalEmitter {
  x: number;
  y: number;
  z: number;
  kind: 'water' | 'lava';
  targetLevel: number;
  rate: number;
}

/**
 * Natural continuous springs that keep the alpine waterfall and volcano lava spillway
 * alive unless the player plugs them with solid blocks!
 */
export const SHOWCASE_EMITTERS: ReadonlyArray<NaturalEmitter> = [
  // Alpine mountain lake springs feeding the central waterfall
  { x: -15, y: 29, z: -6, kind: 'water', targetLevel: 245, rate: 28 },
  { x: -13, y: 29, z: -5, kind: 'water', targetLevel: 245, rate: 28 },
  // Active volcanic crater vents feeding the eastern molten basalt cascade
  { x: 17, y: 34, z: -10, kind: 'lava', targetLevel: 250, rate: 22 },
  { x: 16, y: 34, z: -9, kind: 'lava', targetLevel: 250, rate: 22 },
];

export const SPAWN_POINT = { x: 0.5, y: 27.2, z: 21.5 };

export class WorldGen {
  readonly seed: number;
  private readonly elevationNoise: SeededNoise;
  private readonly detailNoise: SeededNoise;
  private readonly biomeNoise: SeededNoise;
  private readonly caveNoise: SeededNoise;

  constructor(seed: number) {
    this.seed = seed;
    this.elevationNoise = new SeededNoise(seed ^ 0x1a2b3c4d);
    this.detailNoise = new SeededNoise(seed ^ 0x5e6f7a8b);
    this.biomeNoise = new SeededNoise(seed ^ 0x2c4d6e8f);
    this.caveNoise = new SeededNoise(seed ^ 0x7f3a91c5);
  }

  /**
   * Computes realistic multi-biome terrain height plus our guaranteed scenic showcase
   * around origin: Alpine Lake + Waterfall (West) + Sunlit Canyon (Center) + Active Volcano (East).
   */
  getSurfaceHeight(wx: number, wz: number): { height: number; biome: 'meadow' | 'alpine' | 'volcanic' | 'beach' } {
    // Base procedural multi-octave terrain
    const continental = this.elevationNoise.fbm2D(wx * 0.009, wz * 0.009, 4);
    const ridges = this.elevationNoise.ridged2D(wx * 0.015, wz * 0.015, 3);
    const fine = this.detailNoise.fbm2D(wx * 0.055, wz * 0.055, 3);
    const temp = this.biomeNoise.fbm2D(wx * 0.011 + 40, wz * 0.011 - 25, 3);

    let baseHeight = 18 + continental * 11 + Math.max(0, ridges - 0.35) * 18 + fine * 2.2;
    let biome: 'meadow' | 'alpine' | 'volcanic' | 'beach' = 'meadow';

    if (temp > 0.32 && ridges > 0.48) biome = 'volcanic';
    else if (baseHeight >= 31) biome = 'alpine';
    else if (baseHeight <= SEA_LEVEL + 2) biome = 'beach';

    // Blend showcase geography smoothly within radius 44 of origin so spawn is always jaw-dropping
    const distOrigin = Math.hypot(wx, wz);
    if (distOrigin < 46) {
      const showcaseWeight = smoothstep(46, 30, distOrigin);
      let target = 21 + fine * 1.4;

      // 1. Spawn Overlook Plateau (south, around x=0, z=21) -> elevation ~24
      const dSpawn = Math.hypot((wx - 0) * 0.85, (wz - 21) * 0.9);
      if (dSpawn < 13) {
        const w = smoothstep(13, 5, dSpawn);
        target = lerp(target, 24 + fine * 0.5, w);
      }

      // 2. Elevated Alpine Lake Plateau & Natural Dam (west, around x=-15, z=-5)
      const dLake = Math.hypot((wx + 15) * 0.9, (wz + 5) * 0.9);
      if (dLake < 14) {
        const rimW = smoothstep(14, 9, dLake);
        target = lerp(target, 31 + fine * 0.8, rimW);
        // Carve deep lake basin inside the elevated plateau
        if (dLake < 7.5) {
          const basinW = smoothstep(7.5, 3.0, dLake);
          target = lerp(target, 24.5, basinW);
        }
      }

      // 3. Natural Waterfall Spillway Notch from alpine lake into central canyon
      if (wx >= -10 && wx <= -3 && wz >= -7 && wz <= -3) {
        const notchFactor = smoothstep(2.4, 0.5, Math.abs(wz + 5));
        const slope = lerp(28.2, 16.0, clamp01((wx + 10) / 7));
        target = Math.min(target, lerp(target, slope, notchFactor));
      }

      // 4. Sunlit Central Canyon & River Basin (x=-4..9, z=-10..12)
      const dCanyonX = Math.abs(wx - 2.5);
      const dCanyonZ = Math.abs(wz - 0);
      if (dCanyonX < 10 && dCanyonZ < 15) {
        const cw = smoothstep(10, 4.5, dCanyonX) * smoothstep(15, 7, dCanyonZ);
        // Subtle dividing earthen ridge at x=6..7 so water & lava meet dramatically or when player digs!
        const ridgeBump = Math.exp(-Math.pow((wx - 7.0) / 1.8, 2)) * 2.6;
        target = lerp(target, 14.2 + ridgeBump + fine * 0.6, cw);
      }

      // 5. Active Volcanic Peak & Lava Caldera (east, around x=17, z=-10)
      const dVolcano = Math.hypot((wx - 17) * 0.9, (wz + 10) * 0.9);
      if (dVolcano < 16) {
        const coneW = smoothstep(16, 4.5, dVolcano);
        const coneHeight = 20 + coneW * 18.5 + fine * 1.1;
        target = Math.max(target, coneHeight);
        // Caldera crater depression at peak
        if (dVolcano < 5.4) {
          const craterW = smoothstep(5.4, 2.2, dVolcano);
          target = lerp(target, 30.5, craterW);
        }
        if (dVolcano < 13.5) {
          biome = 'volcanic';
        }
      }

      // 6. Volcanic Lava Spillway Channel flowing west-southwest into east canyon
      if (wx >= 7 && wx <= 15 && wz >= -10 && wz <= -3) {
        // Diagonal channel from (14, -9) to (8, -5)
        const expectedZ = -9 + ((14 - wx) / 6) * 4;
        const distCh = Math.abs(wz - expectedZ);
        if (distCh < 2.6) {
          const chW = smoothstep(2.6, 0.7, distCh);
          const slope = lerp(33.2, 16.5, clamp01((14 - wx) / 6.8));
          target = Math.min(target, lerp(target, slope, chW));
          biome = 'volcanic';
        }
      }

      baseHeight = lerp(baseHeight, target, showcaseWeight);
      if (dLake < 12 && baseHeight >= 28 && biome !== 'volcanic') biome = 'alpine';
    }

    const height = Math.max(4, Math.min(CHUNK_HEIGHT - 6, Math.round(baseHeight)));
    return { height, biome };
  }

  generateChunk(chunk: Chunk): void {
    const baseX = chunk.cx * CHUNK_SIZE;
    const baseZ = chunk.cz * CHUNK_SIZE;

    // Precompute 17x17 surface height & biome grid once (avoids 3x redundant noise calls for cliff slopes)
    const gridW = CHUNK_SIZE + 1;
    const surfaceHeights = new Int16Array(gridW * gridW);
    const surfaceBiomes: Array<'meadow' | 'alpine' | 'volcanic' | 'beach'> = new Array(
      CHUNK_SIZE * CHUNK_SIZE
    );

    for (let lz = 0; lz < gridW; lz++) {
      const wz = baseZ + lz;
      for (let lx = 0; lx < gridW; lx++) {
        const wx = baseX + lx;
        const { height, biome } = this.getSurfaceHeight(wx, wz);
        surfaceHeights[lz * gridW + lx] = height;
        if (lx < CHUNK_SIZE && lz < CHUNK_SIZE) {
          surfaceBiomes[lz * CHUNK_SIZE + lx] = biome;
        }
      }
    }

    // 1. Primary terrain + rock strata + caves + ores + initial lakes & volcano fluids
    for (let lz = 0; lz < CHUNK_SIZE; lz++) {
      const wz = baseZ + lz;
      for (let lx = 0; lx < CHUNK_SIZE; lx++) {
        const wx = baseX + lx;
        const height = surfaceHeights[lz * gridW + lx];
        const biome = surfaceBiomes[lz * CHUNK_SIZE + lx];
        const hEast = surfaceHeights[lz * gridW + lx + 1];
        const hSouth = surfaceHeights[(lz + 1) * gridW + lx];
        const isSteep = Math.abs(hEast - height) >= 3 || Math.abs(hSouth - height) >= 3;

        const distShowcaseWater = Math.hypot(wx + 15, wz + 5);
        const distShowcaseVolcano = Math.hypot(wx - 17, wz + 10);
        const allowCaves = distShowcaseWater > 12 && distShowcaseVolcano > 12;

        for (let y = 0; y <= height; y++) {
          // Solid bedrock base
          if (y === 0) {
            chunk.setBlock(lx, y, lz, BlockId.OBSIDIAN);
            continue;
          }

          // Short-circuited 3D Simplex cave carving (~4x faster while producing identical organic tunnels)
          if (allowCaves && y >= 4 && y <= height - 4) {
            const c1 = this.caveNoise.noise3D(wx * 0.065, y * 0.085, wz * 0.065);
            const c1Sq = c1 * c1;
            if (c1Sq < 0.032) {
              const c2 = this.caveNoise.noise3D(wx * 0.065 + 77, y * 0.085 - 31, wz * 0.065 + 19);
              if (c1Sq + c2 * c2 < 0.032) {
                if (y <= 5) {
                  chunk.setLava(lx, y, lz, 210, 235);
                }
                continue;
              }
            }
          }

          let block: BlockId = BlockId.STONE;

          if (y === height) {
            if (biome === 'volcanic') {
              const hotPatch = this.detailNoise.noise2D(wx * 0.19, wz * 0.19);
              block = hotPatch > 0.42 && y >= 25 ? BlockId.MAGMA_ROCK : BlockId.BASALT;
            } else if (height >= 35) {
              block = BlockId.SNOW;
            } else if (biome === 'beach' || height <= SEA_LEVEL + 1) {
              block = BlockId.SAND;
            } else {
              block = isSteep
                ? hashCoords2D(wx, wz, this.seed) > 0.55
                  ? BlockId.MOSSY_STONE
                  : BlockId.STONE
                : BlockId.GRASS;
            }
          } else if (y >= height - 3) {
            if (biome === 'volcanic') {
              block = BlockId.BASALT;
            } else if (biome === 'beach' || height <= SEA_LEVEL + 1) {
              block = BlockId.SAND;
            } else if (height >= 36) {
              block = BlockId.STONE;
            } else {
              block = BlockId.DIRT;
            }
          } else {
            // Subsurface strata & realistic clustered ore veins (fast spatial cluster hash)
            if (biome === 'volcanic' && y > height - 10) {
              block = BlockId.BASALT;
            } else {
              const oreCluster = hashCoords3D(wx >> 1, y >> 1, wz >> 1, this.seed ^ 0x517cc1b7);
              const oreJitter = hashCoords3D(wx, y, wz, this.seed ^ 0x9e3779b9);
              if (y <= 11 && oreCluster > 0.985 && oreJitter > 0.35) block = BlockId.DIAMOND_ORE;
              else if (y <= 18 && oreCluster > 0.968 && oreJitter > 0.38) block = BlockId.GOLD_ORE;
              else if (y <= 28 && oreCluster > 0.935 && oreJitter > 0.42) block = BlockId.IRON_ORE;
              else block = BlockId.STONE;
            }
          }

          chunk.setBlock(lx, y, lz, block);
        }

        // 2. Fill sea-level water in low-lying basins
        if (height < SEA_LEVEL) {
          for (let y = height + 1; y <= SEA_LEVEL; y++) {
            chunk.setWater(lx, y, lz, FLUID_MAX);
          }
        }

        // 3. Fill elevated Showcase Alpine Lake (west, x=-15, z=-5, water surface at y=29)
        const dLake = Math.hypot((wx + 15) * 0.9, (wz + 5) * 0.9);
        if (dLake < 6.8 && height < 29) {
          for (let y = height + 1; y <= 29; y++) {
            chunk.setWater(lx, y, lz, y === 29 ? 225 : FLUID_MAX);
          }
        }

        // 4. Fill Showcase Volcano Lava Caldera (east, x=17, z=-10, lava surface at y=34)
        const dCaldera = Math.hypot((wx - 17) * 0.9, (wz + 10) * 0.9);
        if (dCaldera < 4.3 && height < 34) {
          for (let y = height + 1; y <= 34; y++) {
            chunk.setLava(lx, y, lz, y === 34 ? 235 : FLUID_MAX, 255);
          }
        }
      }
    }

    // 5. Realistic procedural Oak & Alpine Pine trees (kept clear of spawn, lake, and volcano)
    for (let lz = 2; lz < CHUNK_SIZE - 2; lz++) {
      const wz = baseZ + lz;
      for (let lx = 2; lx < CHUNK_SIZE - 2; lx++) {
        const wx = baseX + lx;
        const h = surfaceHeights[lz * gridW + lx];
        const biome = surfaceBiomes[lz * CHUNK_SIZE + lx];

        if (biome === 'volcanic' || biome === 'beach') continue;
        if (h <= SEA_LEVEL + 2 || h >= 33) continue;
        if (chunk.getBlock(lx, h, lz) !== BlockId.GRASS) continue;
        if (chunk.getWater(lx, h + 1, lz) > 0 || chunk.getLava(lx, h + 1, lz) > 0) continue;

        // Keep spawn clearing open
        if (Math.hypot(wx - SPAWN_POINT.x, wz - SPAWN_POINT.z) < 6.5) continue;
        // Keep central canyon view corridor open
        if (Math.abs(wx - 2) < 9 && wz > -10 && wz < 16) continue;

        const r = hashCoords2D(wx, wz, this.seed ^ 0x44112233);
        const density = biome === 'alpine' ? 0.978 : 0.984;
        if (r < density) continue;

        const isPine = biome === 'alpine' || h >= 26;
        if (isPine) {
          this.placePineTree(chunk, lx, h + 1, lz, r);
        } else {
          this.placeOakTree(chunk, lx, h + 1, lz, r);
        }
      }
    }

    chunk.dirtySolid = true;
    chunk.dirtyFluid = true;
  }

  private placeOakTree(chunk: Chunk, lx: number, baseY: number, lz: number, rngVal: number): void {
    const trunkH = 4 + (Math.floor(rngVal * 1000) % 3);
    if (baseY + trunkH + 3 >= CHUNK_HEIGHT) return;

    for (let dy = 0; dy < trunkH; dy++) {
      chunk.setBlock(lx, baseY + dy, lz, BlockId.OAK_LOG);
    }

    const crownY = baseY + trunkH - 1;
    for (let dy = 0; dy <= 3; dy++) {
      const radius = dy === 3 ? 1 : dy === 0 ? 1 : 2;
      for (let dz = -radius; dz <= radius; dz++) {
        for (let dx = -radius; dx <= radius; dx++) {
          const nx = lx + dx;
          const nz = lz + dz;
          const ny = crownY + dy;
          if (nx < 0 || nx >= CHUNK_SIZE || nz < 0 || nz >= CHUNK_SIZE || ny >= CHUNK_HEIGHT) continue;
          if (Math.abs(dx) === radius && Math.abs(dz) === radius && (dy === 2 || dy === 3)) continue;
          if (chunk.getBlock(nx, ny, nz) === BlockId.AIR) {
            chunk.setBlock(nx, ny, nz, BlockId.OAK_LEAVES);
          }
        }
      }
    }
  }

  private placePineTree(chunk: Chunk, lx: number, baseY: number, lz: number, rngVal: number): void {
    const trunkH = 5 + (Math.floor(rngVal * 1000) % 3);
    if (baseY + trunkH + 3 >= CHUNK_HEIGHT) return;

    for (let dy = 0; dy < trunkH; dy++) {
      chunk.setBlock(lx, baseY + dy, lz, BlockId.PINE_LOG);
    }

    for (let layer = 0; layer < 4; layer++) {
      const y = baseY + trunkH - 3 + layer;
      const radius = layer === 0 ? 2 : layer === 1 ? 2 : layer === 2 ? 1 : 0;
      for (let dz = -radius; dz <= radius; dz++) {
        for (let dx = -radius; dx <= radius; dx++) {
          if (radius === 2 && Math.abs(dx) === 2 && Math.abs(dz) === 2) continue;
          const nx = lx + dx;
          const nz = lz + dz;
          if (nx < 0 || nx >= CHUNK_SIZE || nz < 0 || nz >= CHUNK_SIZE || y >= CHUNK_HEIGHT) continue;
          if (chunk.getBlock(nx, y, nz) === BlockId.AIR) {
            chunk.setBlock(nx, y, nz, BlockId.PINE_LEAVES);
          }
        }
      }
    }
    if (baseY + trunkH + 1 < CHUNK_HEIGHT) {
      chunk.setBlock(lx, baseY + trunkH + 1, lz, BlockId.PINE_LEAVES);
    }
  }
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}
