import * as THREE from 'three';
import { ATLAS_COLS, ATLAS_ROWS, getBlockDef, isBlockOpaque, isBlockSolid } from '../core/Blocks';
import { Chunk, localIndex } from '../core/Chunk';
import { World } from '../core/World';
import { BlockId, CHUNK_HEIGHT, CHUNK_SIZE, FLUID_MAX } from '../types';

export interface SolidChunkGeometries {
  opaque: THREE.BufferGeometry | null;
  transparent: THREE.BufferGeometry | null;
}

export interface FluidChunkGeometries {
  water: THREE.BufferGeometry | null;
  lava: THREE.BufferGeometry | null;
}

interface FaceSpec {
  dir: [number, number, number];
  corners: [
    [number, number, number],
    [number, number, number],
    [number, number, number],
    [number, number, number],
  ];
  uAxis: [number, number, number];
  vAxis: [number, number, number];
  uvs: [[number, number], [number, number], [number, number], [number, number]];
  faceKind: 'top' | 'bottom' | 'side';
  shade: number;
}

/**
 * Six axis-aligned faces with outward CCW winding (flipY = false UVs).
 */
const FACES: ReadonlyArray<FaceSpec> = [
  // +Y (Top)
  {
    dir: [0, 1, 0],
    corners: [
      [0, 1, 1],
      [1, 1, 1],
      [1, 1, 0],
      [0, 1, 0],
    ],
    uAxis: [1, 0, 0],
    vAxis: [0, 0, -1],
    uvs: [
      [0, 1],
      [1, 1],
      [1, 0],
      [0, 0],
    ],
    faceKind: 'top',
    shade: 1.0,
  },
  // -Y (Bottom)
  {
    dir: [0, -1, 0],
    corners: [
      [0, 0, 0],
      [1, 0, 0],
      [1, 0, 1],
      [0, 0, 1],
    ],
    uAxis: [1, 0, 0],
    vAxis: [0, 0, 1],
    uvs: [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
    ],
    faceKind: 'bottom',
    shade: 0.62,
  },
  // +X (East)
  {
    dir: [1, 0, 0],
    corners: [
      [1, 0, 1],
      [1, 0, 0],
      [1, 1, 0],
      [1, 1, 1],
    ],
    uAxis: [0, 0, -1],
    vAxis: [0, 1, 0],
    uvs: [
      [0, 1],
      [1, 1],
      [1, 0],
      [0, 0],
    ],
    faceKind: 'side',
    shade: 0.86,
  },
  // -X (West)
  {
    dir: [-1, 0, 0],
    corners: [
      [0, 0, 0],
      [0, 0, 1],
      [0, 1, 1],
      [0, 1, 0],
    ],
    uAxis: [0, 0, 1],
    vAxis: [0, 1, 0],
    uvs: [
      [0, 1],
      [1, 1],
      [1, 0],
      [0, 0],
    ],
    faceKind: 'side',
    shade: 0.84,
  },
  // +Z (South)
  {
    dir: [0, 0, 1],
    corners: [
      [0, 0, 1],
      [1, 0, 1],
      [1, 1, 1],
      [0, 1, 1],
    ],
    uAxis: [1, 0, 0],
    vAxis: [0, 1, 0],
    uvs: [
      [0, 1],
      [1, 1],
      [1, 0],
      [0, 0],
    ],
    faceKind: 'side',
    shade: 0.92,
  },
  // -Z (North)
  {
    dir: [0, 0, -1],
    corners: [
      [1, 0, 0],
      [0, 0, 0],
      [0, 1, 0],
      [1, 1, 0],
    ],
    uAxis: [-1, 0, 0],
    vAxis: [0, 1, 0],
    uvs: [
      [0, 1],
      [1, 1],
      [1, 0],
      [0, 0],
    ],
    faceKind: 'side',
    shade: 0.78,
  },
];

// UV inset padding inside each 128x128 atlas cell prevents mipmap edge bleed
const UV_PAD_X = 2.0 / (ATLAS_COLS * 128);
const UV_PAD_Y = 2.0 / (ATLAS_ROWS * 128);
const TILE_U = 1 / ATLAS_COLS;
const TILE_V = 1 / ATLAS_ROWS;

interface SolidAccumulator {
  pos: number[];
  norm: number[];
  uv: number[];
  color: number[];
  indices: number[];
}

function createSolidAcc(): SolidAccumulator {
  return { pos: [], norm: [], uv: [], color: [], indices: [] };
}

function finalizeSolidAcc(acc: SolidAccumulator): THREE.BufferGeometry | null {
  if (acc.indices.length === 0) return null;
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(acc.pos, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(acc.norm, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(acc.uv, 2));
  geom.setAttribute('color', new THREE.Float32BufferAttribute(acc.color, 3));
  geom.setIndex(acc.indices);
  geom.computeBoundingSphere();
  return geom;
}

/**
 * Builds culled solid + transparent block geometries with smooth 4-neighbor Voxel Ambient Occlusion
 * and diagonal quad flipping for zero AO shading seams.
 */
export function buildSolidChunkMesh(world: World, chunk: Chunk): SolidChunkGeometries {
  const opaqueAcc = createSolidAcc();
  const transAcc = createSolidAcc();
  const baseX = chunk.cx * CHUNK_SIZE;
  const baseZ = chunk.cz * CHUNK_SIZE;

  const isOccluder = (wx: number, wy: number, wz: number): boolean => {
    if (wy < 0 || wy >= CHUNK_HEIGHT) return false;
    return isBlockOpaque(world.getBlock(wx, wy, wz));
  };

  for (let y = 0; y < CHUNK_HEIGHT; y++) {
    for (let lz = 0; lz < CHUNK_SIZE; lz++) {
      const wz = baseZ + lz;
      for (let lx = 0; lx < CHUNK_SIZE; lx++) {
        const blockId = chunk.blocks[localIndex(lx, y, lz)] as BlockId;
        if (blockId === BlockId.AIR) continue;

        const def = getBlockDef(blockId);
        const acc = def.transparent ? transAcc : opaqueAcc;
        const wx = baseX + lx;

        // Subtle organic spatial hue micro-variation so large fields look natural
        const micro = (((wx * 73856093) ^ (y * 19349663) ^ (wz * 83492791)) & 15) / 15;
        const microTint = 0.95 + micro * 0.08;

        for (let f = 0; f < FACES.length; f++) {
          const face = FACES[f];
          const nx = wx + face.dir[0];
          const ny = y + face.dir[1];
          const nz = wz + face.dir[2];

          const neighbor = world.getBlock(nx, ny, nz);
          if (def.opaque) {
            if (isBlockOpaque(neighbor)) continue;
          } else {
            // Transparent blocks (glass/leaves): cull against same block or opaque neighbor
            if (neighbor === blockId || isBlockOpaque(neighbor)) continue;
          }

          const tileId =
            face.faceKind === 'top'
              ? def.tiles.top
              : face.faceKind === 'bottom'
                ? def.tiles.bottom
                : def.tiles.side;
          const col = tileId % ATLAS_COLS;
          const row = Math.floor(tileId / ATLAS_COLS);
          const u0 = col * TILE_U + UV_PAD_X;
          const u1 = (col + 1) * TILE_U - UV_PAD_X;
          const v0 = row * TILE_V + UV_PAD_Y;
          const v1 = (row + 1) * TILE_V - UV_PAD_Y;

          const vStart = acc.pos.length / 3;
          const aoVals: [number, number, number, number] = [1, 1, 1, 1];

          // Compute per-vertex 4-neighbor Voxel Ambient Occlusion
          for (let c = 0; c < 4; c++) {
            const corner = face.corners[c];
            acc.pos.push(wx + corner[0], y + corner[1], wz + corner[2]);
            acc.norm.push(face.dir[0], face.dir[1], face.dir[2]);

            const uFlag = face.uvs[c][0];
            const vFlag = face.uvs[c][1];
            acc.uv.push(uFlag === 0 ? u0 : u1, vFlag === 0 ? v0 : v1);

            let ao = 1.0;
            if (def.opaque) {
              // Corner tangent signs relative to block center (-1 or +1 along uAxis & vAxis)
              const su =
                (corner[0] - 0.5) * face.uAxis[0] +
                  (corner[1] - 0.5) * face.uAxis[1] +
                  (corner[2] - 0.5) * face.uAxis[2] >
                0
                  ? 1
                  : -1;
              const sv =
                (corner[0] - 0.5) * face.vAxis[0] +
                  (corner[1] - 0.5) * face.vAxis[1] +
                  (corner[2] - 0.5) * face.vAxis[2] >
                0
                  ? 1
                  : -1;

              const side1 = isOccluder(
                nx + face.uAxis[0] * su,
                ny + face.uAxis[1] * su,
                nz + face.uAxis[2] * su
              )
                ? 1
                : 0;
              const side2 = isOccluder(
                nx + face.vAxis[0] * sv,
                ny + face.vAxis[1] * sv,
                nz + face.vAxis[2] * sv
              )
                ? 1
                : 0;
              const diag =
                side1 && side2
                  ? 1
                  : isOccluder(
                        nx + face.uAxis[0] * su + face.vAxis[0] * sv,
                        ny + face.uAxis[1] * su + face.vAxis[1] * sv,
                        nz + face.uAxis[2] * su + face.vAxis[2] * sv
                      )
                    ? 1
                    : 0;

              const occ = side1 + side2 + diag; // 0..3
              ao = occ === 0 ? 1.0 : occ === 1 ? 0.8 : occ === 2 ? 0.62 : 0.45;
            }

            aoVals[c] = ao;

            // Slight wet darkening on blocks touching water!
            const wet =
              world.getWater(nx, ny, nz) > 12 ||
              (face.faceKind === 'side' && world.getWater(nx, Math.max(0, ny - 1), nz) > 80);
            const wetFactor = wet ? 0.78 : 1.0;

            const shade = face.shade * ao * microTint * wetFactor;
            acc.color.push(shade, shade, shade);
          }

          // Anisotropic quad triangulation prevents diagonal AO pinching
          if (aoVals[0] + aoVals[2] > aoVals[1] + aoVals[3]) {
            acc.indices.push(vStart, vStart + 1, vStart + 2, vStart, vStart + 2, vStart + 3);
          } else {
            acc.indices.push(vStart + 1, vStart + 2, vStart + 3, vStart + 1, vStart + 3, vStart);
          }
        }
      }
    }
  }

  return {
    opaque: finalizeSolidAcc(opaqueAcc),
    transparent: finalizeSolidAcc(transAcc),
  };
}

interface FluidAccumulator {
  pos: number[];
  norm: number[];
  flow: number[]; // vec3: flowX, flowY, flowZ
  meta: number[]; // vec2: depth(water) or temp(lava), foamEdge/isSide
  indices: number[];
}

function createFluidAcc(): FluidAccumulator {
  return { pos: [], norm: [], flow: [], meta: [], indices: [] };
}

function finalizeFluidAcc(acc: FluidAccumulator): THREE.BufferGeometry | null {
  if (acc.indices.length === 0) return null;
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(acc.pos, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(acc.norm, 3));
  geom.setAttribute('aFlow', new THREE.Float32BufferAttribute(acc.flow, 3));
  geom.setAttribute('aMeta', new THREE.Float32BufferAttribute(acc.meta, 2));
  geom.setIndex(acc.indices);
  geom.computeBoundingSphere();
  return geom;
}

/**
 * Builds smooth, continuous interpolated surfaces for Water and Lava (no ugly stepped voxel stairs!)
 * including waterfall/lavafall side curtains, real velocity attributes, column depth, and shoreline foam hints.
 */
export function buildFluidChunkMesh(world: World, chunk: Chunk): FluidChunkGeometries {
  if (chunk.fluidCellCount === 0) {
    return { water: null, lava: null };
  }

  const waterAcc = createFluidAcc();
  const lavaAcc = createFluidAcc();
  const baseX = chunk.cx * CHUNK_SIZE;
  const baseZ = chunk.cz * CHUNK_SIZE;

  const getLevel = (kind: 'water' | 'lava', wx: number, wy: number, wz: number): number =>
    kind === 'water' ? world.getWater(wx, wy, wz) : world.getLava(wx, wy, wz);

  /**
   * Computes smooth corner surface height in [0.06..1.0] by averaging up to 4 neighboring fluid columns.
   */
  const computeCornerHeight = (
    kind: 'water' | 'lava',
    wx: number,
    wy: number,
    wz: number,
    cxOff: number,
    czOff: number
  ): number => {
    let sum = 0;
    let count = 0;
    let hasUpper = false;

    for (let dz = -1; dz <= 0; dz++) {
      for (let dx = -1; dx <= 0; dx++) {
        const sx = wx + cxOff + dx;
        const sz = wz + czOff + dz;
        if (wy + 1 < CHUNK_HEIGHT && getLevel(kind, sx, wy + 1, sz) > 8) {
          hasUpper = true;
          break;
        }
        const lvl = getLevel(kind, sx, wy, sz);
        if (lvl > 0) {
          // Map 1..255 -> 0.08..0.96 (gentle slight depression on flat open lake)
          sum += 0.08 + (lvl / FLUID_MAX) * 0.88;
          count++;
        } else if (!isBlockSolid(world.getBlock(sx, wy, sz))) {
          // Open air next to fluid -> gently taper edge unless it's a waterfall drop
          const lowerFluid = wy > 1 && getLevel(kind, sx, wy - 1, sz) > 0;
          sum += lowerFluid ? 0.05 : 0.03;
          count += 0.45;
        }
      }
      if (hasUpper) break;
    }

    if (hasUpper) return 1.0;
    return count > 0 ? Math.max(0.06, Math.min(0.98, sum / count)) : 0.12;
  };

  const emitFluidCell = (
    acc: FluidAccumulator,
    kind: 'water' | 'lava',
    wx: number,
    y: number,
    wz: number,
    lvl: number,
    fx: number,
    fy: number,
    fz: number,
    lavaTemp: number
  ) => {
    const aboveSame = y + 1 < CHUNK_HEIGHT && getLevel(kind, wx, y + 1, wz) > 6;

    // Corner heights for smooth sloped surface:
    // c0=(0,1), c1=(1,1), c2=(1,0), c3=(0,0) matching +Y CCW winding
    const h00 = aboveSame ? 1.0 : computeCornerHeight(kind, wx, y, wz, 0, 0);
    const h10 = aboveSame ? 1.0 : computeCornerHeight(kind, wx, y, wz, 1, 0);
    const h11 = aboveSame ? 1.0 : computeCornerHeight(kind, wx, y, wz, 1, 1);
    const h01 = aboveSame ? 1.0 : computeCornerHeight(kind, wx, y, wz, 0, 1);

    // Measure water column depth (1..8 blocks) for Beer-Lambert depth absorption
    let meta0 = lavaTemp / 255;
    if (kind === 'water') {
      let depth = lvl / FLUID_MAX;
      for (let dy = 1; dy <= 7 && y - dy >= 0; dy++) {
        const bw = world.getWater(wx, y - dy, wz);
        if (bw > 0) depth += bw / FLUID_MAX;
        else break;
      }
      meta0 = Math.min(8.0, depth);
    }

    // Detect shoreline/wall proximity for natural coastal foam rings
    let wallContact = 0;
    if (
      isBlockSolid(world.getBlock(wx + 1, y, wz)) ||
      isBlockSolid(world.getBlock(wx - 1, y, wz)) ||
      isBlockSolid(world.getBlock(wx, y, wz + 1)) ||
      isBlockSolid(world.getBlock(wx, y, wz - 1))
    ) {
      wallContact = 1.0;
    }

    // 1. Top surface quad (only if cell above doesn't hold the same fluid)
    if (!aboveSame) {
      // Compute smooth analytic normal of the sloped fluid surface
      const nx = (h00 + h01) * 0.5 - (h10 + h11) * 0.5;
      const nz = (h00 + h10) * 0.5 - (h01 + h11) * 0.5;
      const ny = 1.0;
      const invLen = 1 / Math.hypot(nx, ny, nz);
      const snx = nx * invLen;
      const sny = ny * invLen;
      const snz = nz * invLen;

      const vStart = acc.pos.length / 3;
      const verts: [number, number, number][] = [
        [wx, y + h01, wz + 1],
        [wx + 1, y + h11, wz + 1],
        [wx + 1, y + h10, wz],
        [wx, y + h00, wz],
      ];

      for (let i = 0; i < 4; i++) {
        acc.pos.push(verts[i][0], verts[i][1], verts[i][2]);
        acc.norm.push(snx, sny, snz);
        acc.flow.push(fx, fy, fz);
        acc.meta.push(meta0, wallContact);
      }
      acc.indices.push(vStart, vStart + 1, vStart + 2, vStart, vStart + 2, vStart + 3);
    }

    // 2. Side curtain faces (waterfalls, lava cascades, glass-tank walls, wave steps)
    const sideSpecs: ReadonlyArray<{
      dx: number;
      dz: number;
      nx: number;
      nz: number;
      x0: number;
      z0: number;
      x1: number;
      z1: number;
      topH0: number;
      topH1: number;
    }> = [
      { dx: 1, dz: 0, nx: 1, nz: 0, x0: 1, z0: 1, x1: 1, z1: 0, topH0: h11, topH1: h10 },
      { dx: -1, dz: 0, nx: -1, nz: 0, x0: 0, z0: 0, x1: 0, z1: 1, topH0: h00, topH1: h01 },
      { dx: 0, dz: 1, nx: 0, nz: 1, x0: 0, z0: 1, x1: 1, z1: 1, topH0: h01, topH1: h11 },
      { dx: 0, dz: -1, nx: 0, nz: -1, x0: 1, z0: 0, x1: 0, z1: 0, topH0: h10, topH1: h00 },
    ];

    for (let s = 0; s < 4; s++) {
      const sp = sideSpecs[s];
      const nBlock = world.getBlock(wx + sp.dx, y, wz + sp.dz);
      if (isBlockOpaque(nBlock)) continue;

      const nLvl = getLevel(kind, wx + sp.dx, y, wz + sp.dz);
      if (nLvl >= lvl - 10 && nLvl > 20) continue;

      const botH = nLvl > 0 ? 0.06 + (nLvl / FLUID_MAX) * 0.85 : 0.0;
      if (Math.max(sp.topH0, sp.topH1) <= botH + 0.02) continue;

      const vStart = acc.pos.length / 3;
      // Side curtains are vertical cascades -> boost downward velocity for rushing waterfall foam!
      const sideFy = fy < -0.1 ? fy : -0.85;
      const verts: [number, number, number][] = [
        [wx + sp.x0, y + botH, wz + sp.z0],
        [wx + sp.x1, y + botH, wz + sp.z1],
        [wx + sp.x1, y + Math.max(botH, sp.topH1), wz + sp.z1],
        [wx + sp.x0, y + Math.max(botH, sp.topH0), wz + sp.z0],
      ];

      for (let i = 0; i < 4; i++) {
        acc.pos.push(verts[i][0], verts[i][1], verts[i][2]);
        acc.norm.push(sp.nx, 0, sp.nz);
        acc.flow.push(fx, sideFy, fz);
        acc.meta.push(meta0, 1.4); // > 1.0 signals side curtain / waterfall foam boost
      }
      acc.indices.push(vStart, vStart + 1, vStart + 2, vStart, vStart + 2, vStart + 3);
    }
  };

  for (let y = 1; y < CHUNK_HEIGHT - 1; y++) {
    for (let lz = 0; lz < CHUNK_SIZE; lz++) {
      const wz = baseZ + lz;
      for (let lx = 0; lx < CHUNK_SIZE; lx++) {
        const idx = localIndex(lx, y, lz);
        const w = chunk.water[idx];
        const l = chunk.lava[idx];
        if (w === 0 && l === 0) continue;

        const wx = baseX + lx;
        const fx = chunk.flowX[idx] / 127;
        const fy = chunk.flowY[idx] / 127;
        const fz = chunk.flowZ[idx] / 127;

        if (w > 0) {
          emitFluidCell(waterAcc, 'water', wx, y, wz, w, fx, fy, fz, 0);
        }
        if (l > 0) {
          emitFluidCell(lavaAcc, 'lava', wx, y, wz, l, fx, fy, fz, chunk.lavaTemp[idx]);
        }
      }
    }
  }

  return {
    water: finalizeFluidAcc(waterAcc),
    lava: finalizeFluidAcc(lavaAcc),
  };
}
