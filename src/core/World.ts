import {
  BlockId,
  CHUNK_HEIGHT,
  CHUNK_SIZE,
  ChunkDeltaV1,
  FLUID_MAX,
  FluidSample,
  RaycastHit,
} from '../types';
import { isBlockSolid } from './Blocks';
import { Chunk, chunkKey, localIndex } from './Chunk';
import { FluidEngine, FluidWorldAccessor } from './FluidEngine';
import { SHOWCASE_EMITTERS, WorldGen } from './WorldGen';

export function worldToChunk(v: number): number {
  return Math.floor(v / CHUNK_SIZE);
}

export function worldToLocal(v: number): number {
  return ((v % CHUNK_SIZE) + CHUNK_SIZE) % CHUNK_SIZE;
}

export class World implements FluidWorldAccessor {
  readonly seed: number;
  readonly gen: WorldGen;
  readonly fluidEngine: FluidEngine;
  readonly chunks = new Map<string, Chunk>();

  /** Saved deltas for chunks that might not currently be loaded */
  private readonly pendingDeltas = new Map<string, ChunkDeltaV1>();

  constructor(seed: number) {
    this.seed = seed;
    this.gen = new WorldGen(seed);
    this.fluidEngine = new FluidEngine();
    this.fluidEngine.setEmitters(SHOWCASE_EMITTERS);
  }

  getChunk(cx: number, cz: number): Chunk | undefined {
    return this.chunks.get(chunkKey(cx, cz));
  }

  isChunkLoadedAt(wx: number, wz: number): boolean {
    return this.chunks.has(chunkKey(worldToChunk(wx), worldToChunk(wz)));
  }

  ensureChunk(cx: number, cz: number): Chunk {
    const key = chunkKey(cx, cz);
    const existing = this.chunks.get(key);
    if (existing) return existing;

    const chunk = new Chunk(cx, cz);
    this.gen.generateChunk(chunk);

    // Apply any persisted user deltas for this chunk
    const delta = this.pendingDeltas.get(key);
    if (delta) {
      for (let i = 0; i + 1 < delta.blocks.length; i += 2) {
        const idx = delta.blocks[i];
        const bid = delta.blocks[i + 1] as BlockId;
        const y = idx >> 8;
        const lz = (idx >> 4) & 15;
        const lx = idx & 15;
        chunk.setBlock(lx, y, lz, bid, true);
      }
      for (let i = 0; i + 3 < delta.fluids.length; i += 4) {
        const idx = delta.fluids[i];
        const w = delta.fluids[i + 1];
        const l = delta.fluids[i + 2];
        const t = delta.fluids[i + 3];
        const y = idx >> 8;
        const lz = (idx >> 4) & 15;
        const lx = idx & 15;
        chunk.setWater(lx, y, lz, w, true);
        chunk.setLava(lx, y, lz, l, t, true);
      }
      this.pendingDeltas.delete(key);
    }

    this.chunks.set(key, chunk);

    // Wake edge fluid cells & surface fluids near cliffs/spillways so waterfalls start flowing immediately
    const baseX = cx * CHUNK_SIZE;
    const baseZ = cz * CHUNK_SIZE;
    if (chunk.fluidCellCount > 0) {
      for (let y = 1; y < CHUNK_HEIGHT - 1; y++) {
        for (let lz = 0; lz < CHUNK_SIZE; lz++) {
          for (let lx = 0; lx < CHUNK_SIZE; lx++) {
            const idx = localIndex(lx, y, lz);
            const w = chunk.water[idx];
            const l = chunk.lava[idx];
            if (w > 0 || l > 0) {
              // Wake elevated fluids (waterfalls, volcano caldera) and non-full fluid cells
              if (y > 16 || w < FLUID_MAX || l > 0) {
                this.fluidEngine.wakeCell(baseX + lx, y, baseZ + lz);
              }
            }
          }
        }
      }
    }

    // Mark adjacent chunks dirty so boundary faces cull properly
    this.markChunkNeighborsDirty(cx, cz);

    return chunk;
  }

  unloadChunk(cx: number, cz: number): Chunk | undefined {
    const key = chunkKey(cx, cz);
    const chunk = this.chunks.get(key);
    if (!chunk) return undefined;

    // Preserve any user modifications before unloading
    if (chunk.modifiedBlocks.size > 0 || chunk.modifiedFluids.size > 0) {
      this.pendingDeltas.set(key, this.serializeChunkDelta(chunk));
    }

    this.chunks.delete(key);
    return chunk;
  }

  private markChunkNeighborsDirty(cx: number, cz: number): void {
    const dirs = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ];
    for (let i = 0; i < dirs.length; i++) {
      const nc = this.chunks.get(chunkKey(cx + dirs[i][0], cz + dirs[i][1]));
      if (nc) {
        nc.dirtySolid = true;
        nc.dirtyFluid = true;
      }
    }
  }

  getBlock(wx: number, wy: number, wz: number): BlockId {
    if (wy < 0 || wy >= CHUNK_HEIGHT) return BlockId.AIR;
    const chunk = this.chunks.get(chunkKey(worldToChunk(wx), worldToChunk(wz)));
    if (!chunk) return BlockId.AIR;
    return chunk.getBlock(worldToLocal(wx), wy, worldToLocal(wz));
  }

  setBlock(wx: number, wy: number, wz: number, id: BlockId, trackMod = true): void {
    if (wy < 1 || wy >= CHUNK_HEIGHT - 1) return;
    const cx = worldToChunk(wx);
    const cz = worldToChunk(wz);
    const chunk = this.chunks.get(chunkKey(cx, cz));
    if (!chunk) return;

    const lx = worldToLocal(wx);
    const lz = worldToLocal(wz);
    chunk.setBlock(lx, wy, lz, id, trackMod);

    // Placing a solid block displaces fluid inside that cell
    if (isBlockSolid(id)) {
      if (chunk.getWater(lx, wy, lz) > 0) chunk.setWater(lx, wy, lz, 0, trackMod);
      if (chunk.getLava(lx, wy, lz) > 0) chunk.setLava(lx, wy, lz, 0, 0, trackMod);
    }

    // Mark neighbor chunks dirty when editing on chunk borders
    if (lx === 0) this.markSolidAndFluidDirty(cx - 1, cz);
    if (lx === CHUNK_SIZE - 1) this.markSolidAndFluidDirty(cx + 1, cz);
    if (lz === 0) this.markSolidAndFluidDirty(cx, cz - 1);
    if (lz === CHUNK_SIZE - 1) this.markSolidAndFluidDirty(cx, cz + 1);

    // Wake surrounding fluid cells (digging under a lake immediately triggers dam break!)
    this.fluidEngine.wakeNeighborhood(wx, wy, wz);
    this.fluidEngine.wakeCell(wx, wy + 1, wz);
    this.fluidEngine.wakeCell(wx, wy - 1, wz);
  }

  private markSolidAndFluidDirty(cx: number, cz: number): void {
    const c = this.chunks.get(chunkKey(cx, cz));
    if (c) {
      c.dirtySolid = true;
      c.dirtyFluid = true;
    }
  }

  getWater(wx: number, wy: number, wz: number): number {
    if (wy < 0 || wy >= CHUNK_HEIGHT) return 0;
    const chunk = this.chunks.get(chunkKey(worldToChunk(wx), worldToChunk(wz)));
    if (!chunk) return 0;
    return chunk.getWater(worldToLocal(wx), wy, worldToLocal(wz));
  }

  setWater(wx: number, wy: number, wz: number, amount: number, trackMod = true): void {
    if (wy < 1 || wy >= CHUNK_HEIGHT - 1) return;
    const cx = worldToChunk(wx);
    const cz = worldToChunk(wz);
    const chunk = this.chunks.get(chunkKey(cx, cz));
    if (!chunk) return;
    const lx = worldToLocal(wx);
    const lz = worldToLocal(wz);
    if (isBlockSolid(chunk.getBlock(lx, wy, lz))) return;
    chunk.setWater(lx, wy, lz, amount, trackMod);
    this.markFluidDirtyNeighbors(wx, wz);
  }

  addWater(wx: number, wy: number, wz: number, delta: number, trackMod = true): void {
    const cur = this.getWater(wx, wy, wz);
    this.setWater(wx, wy, wz, Math.min(FLUID_MAX, cur + delta), trackMod);
    this.fluidEngine.wakeNeighborhood(wx, wy, wz);
  }

  getLava(wx: number, wy: number, wz: number): number {
    if (wy < 0 || wy >= CHUNK_HEIGHT) return 0;
    const chunk = this.chunks.get(chunkKey(worldToChunk(wx), worldToChunk(wz)));
    if (!chunk) return 0;
    return chunk.getLava(worldToLocal(wx), wy, worldToLocal(wz));
  }

  setLava(
    wx: number,
    wy: number,
    wz: number,
    amount: number,
    temp?: number,
    trackMod = true
  ): void {
    if (wy < 1 || wy >= CHUNK_HEIGHT - 1) return;
    const cx = worldToChunk(wx);
    const cz = worldToChunk(wz);
    const chunk = this.chunks.get(chunkKey(cx, cz));
    if (!chunk) return;
    const lx = worldToLocal(wx);
    const lz = worldToLocal(wz);
    if (isBlockSolid(chunk.getBlock(lx, wy, lz))) return;
    chunk.setLava(lx, wy, lz, amount, temp, trackMod);
    this.markFluidDirtyNeighbors(wx, wz);
  }

  addLava(wx: number, wy: number, wz: number, delta: number, temp = 255, trackMod = true): void {
    const cur = this.getLava(wx, wy, wz);
    this.setLava(wx, wy, wz, Math.min(FLUID_MAX, cur + delta), temp, trackMod);
    this.fluidEngine.wakeNeighborhood(wx, wy, wz);
  }

  getLavaTemp(wx: number, wy: number, wz: number): number {
    if (wy < 0 || wy >= CHUNK_HEIGHT) return 0;
    const chunk = this.chunks.get(chunkKey(worldToChunk(wx), worldToChunk(wz)));
    if (!chunk) return 0;
    return chunk.getLavaTemp(worldToLocal(wx), wy, worldToLocal(wz));
  }

  setFlow(wx: number, wy: number, wz: number, fx: number, fy: number, fz: number): void {
    if (wy < 0 || wy >= CHUNK_HEIGHT) return;
    const chunk = this.chunks.get(chunkKey(worldToChunk(wx), worldToChunk(wz)));
    if (!chunk) return;
    chunk.setFlow(worldToLocal(wx), wy, worldToLocal(wz), fx, fy, fz);
  }

  markFluidDirtyNeighbors(wx: number, wz: number): void {
    const cx = worldToChunk(wx);
    const cz = worldToChunk(wz);
    const lx = worldToLocal(wx);
    const lz = worldToLocal(wz);
    if (lx === 0) {
      const c = this.chunks.get(chunkKey(cx - 1, cz));
      if (c) c.dirtyFluid = true;
    } else if (lx === CHUNK_SIZE - 1) {
      const c = this.chunks.get(chunkKey(cx + 1, cz));
      if (c) c.dirtyFluid = true;
    }
    if (lz === 0) {
      const c = this.chunks.get(chunkKey(cx, cz - 1));
      if (c) c.dirtyFluid = true;
    } else if (lz === CHUNK_SIZE - 1) {
      const c = this.chunks.get(chunkKey(cx, cz + 1));
      if (c) c.dirtyFluid = true;
    }
  }

  sampleFluid(wx: number, wy: number, wz: number): FluidSample {
    const ix = Math.floor(wx);
    const iy = Math.floor(wy);
    const iz = Math.floor(wz);
    if (iy < 0 || iy >= CHUNK_HEIGHT) {
      return { water: 0, lava: 0, flowX: 0, flowY: 0, flowZ: 0, lavaTemp: 0 };
    }
    const chunk = this.chunks.get(chunkKey(worldToChunk(ix), worldToChunk(iz)));
    if (!chunk) {
      return { water: 0, lava: 0, flowX: 0, flowY: 0, flowZ: 0, lavaTemp: 0 };
    }
    const idx = localIndex(worldToLocal(ix), iy, worldToLocal(iz));
    return {
      water: chunk.water[idx] / FLUID_MAX,
      lava: chunk.lava[idx] / FLUID_MAX,
      flowX: chunk.flowX[idx] / 127,
      flowY: chunk.flowY[idx] / 127,
      flowZ: chunk.flowZ[idx] / 127,
      lavaTemp: chunk.lavaTemp[idx] / 255,
    };
  }

  /**
   * 3D Amanatides-Woo DDA Voxel Raycast for crisp block targeting.
   */
  raycast(
    ox: number,
    oy: number,
    oz: number,
    dx: number,
    dy: number,
    dz: number,
    maxDist = 8.0
  ): RaycastHit | null {
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-6) return null;
    dx /= len;
    dy /= len;
    dz /= len;

    let bx = Math.floor(ox);
    let by = Math.floor(oy);
    let bz = Math.floor(oz);

    const stepX = dx > 0 ? 1 : dx < 0 ? -1 : 0;
    const stepY = dy > 0 ? 1 : dy < 0 ? -1 : 0;
    const stepZ = dz > 0 ? 1 : dz < 0 ? -1 : 0;

    const tDeltaX = stepX !== 0 ? Math.abs(1 / dx) : Number.POSITIVE_INFINITY;
    const tDeltaY = stepY !== 0 ? Math.abs(1 / dy) : Number.POSITIVE_INFINITY;
    const tDeltaZ = stepZ !== 0 ? Math.abs(1 / dz) : Number.POSITIVE_INFINITY;

    let tMaxX =
      stepX > 0
        ? (bx + 1 - ox) * tDeltaX
        : stepX < 0
          ? (ox - bx) * tDeltaX
          : Number.POSITIVE_INFINITY;
    let tMaxY =
      stepY > 0
        ? (by + 1 - oy) * tDeltaY
        : stepY < 0
          ? (oy - by) * tDeltaY
          : Number.POSITIVE_INFINITY;
    let tMaxZ =
      stepZ > 0
        ? (bz + 1 - oz) * tDeltaZ
        : stepZ < 0
          ? (oz - bz) * tDeltaZ
          : Number.POSITIVE_INFINITY;

    let nx = 0;
    let ny = 0;
    let nz = 0;
    let t = 0;

    for (let step = 0; step < 96; step++) {
      if (t > maxDist) return null;

      if (by >= 0 && by < CHUNK_HEIGHT) {
        const blockId = this.getBlock(bx, by, bz);
        if (isBlockSolid(blockId) && step > 0) {
          return { bx, by, bz, nx, ny, nz, blockId, distance: t };
        }
      }

      if (tMaxX < tMaxY) {
        if (tMaxX < tMaxZ) {
          bx += stepX;
          t = tMaxX;
          tMaxX += tDeltaX;
          nx = -stepX;
          ny = 0;
          nz = 0;
        } else {
          bz += stepZ;
          t = tMaxZ;
          tMaxZ += tDeltaZ;
          nx = 0;
          ny = 0;
          nz = -stepZ;
        }
      } else {
        if (tMaxY < tMaxZ) {
          by += stepY;
          t = tMaxY;
          tMaxY += tDeltaY;
          nx = 0;
          ny = -stepY;
          nz = 0;
        } else {
          bz += stepZ;
          t = tMaxZ;
          tMaxZ += tDeltaZ;
          nx = 0;
          ny = 0;
          nz = -stepZ;
        }
      }
    }

    return null;
  }

  /**
   * Blasts a realistic crater in terrain (great for breaking dams & volcano walls!).
   * Returns list of blasted block positions + blockIds for debris particles.
   */
  detonateCrater(
    cx: number,
    cy: number,
    cz: number,
    radius = 3.4
  ): Array<{ x: number; y: number; z: number; blockId: BlockId }> {
    const destroyed: Array<{ x: number; y: number; z: number; blockId: BlockId }> = [];
    const rCeil = Math.ceil(radius);
    for (let dy = -rCeil; dy <= rCeil; dy++) {
      for (let dz = -rCeil; dz <= rCeil; dz++) {
        for (let dx = -rCeil; dx <= rCeil; dx++) {
          const dist = Math.hypot(dx, dy * 1.1, dz);
          if (dist > radius) continue;
          const x = cx + dx;
          const y = cy + dy;
          const z = cz + dz;
          if (y <= 1 || y >= CHUNK_HEIGHT - 1) continue;
          const bid = this.getBlock(x, y, z);
          if (bid === BlockId.AIR || bid === BlockId.OBSIDIAN) continue;
          this.setBlock(x, y, z, BlockId.AIR, true);
          destroyed.push({ x, y, z, blockId: bid });
        }
      }
    }

    // Wake a wide fluid perimeter so nearby reservoirs immediately burst through!
    for (let dy = -rCeil - 1; dy <= rCeil + 2; dy++) {
      for (let dz = -rCeil - 1; dz <= rCeil + 1; dz++) {
        for (let dx = -rCeil - 1; dx <= rCeil + 1; dx++) {
          this.fluidEngine.wakeCell(cx + dx, cy + dy, cz + dz);
        }
      }
    }

    return destroyed;
  }

  /**
   * Drains fluids in a small radius (Sponge tool).
   */
  drainFluidsInRadius(cx: number, cy: number, cz: number, radius = 2): number {
    let drained = 0;
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dz = -radius; dz <= radius; dz++) {
        for (let dx = -radius; dx <= radius; dx++) {
          const x = cx + dx;
          const y = cy + dy;
          const z = cz + dz;
          const w = this.getWater(x, y, z);
          const l = this.getLava(x, y, z);
          if (w > 0) {
            this.setWater(x, y, z, 0, true);
            drained += w;
          }
          if (l > 0) {
            this.setLava(x, y, z, 0, 0, true);
            drained += l;
          }
          if (w > 0 || l > 0) {
            this.fluidEngine.wakeNeighborhood(x, y, z);
          }
        }
      }
    }
    return drained;
  }

  /**
   * Spawns a dramatic water surge or lava eruption burst at a world coordinate.
   */
  spawnFluidBurst(cx: number, cy: number, cz: number, kind: 'water' | 'lava', radius = 2): void {
    for (let dy = 0; dy <= 2; dy++) {
      for (let dz = -radius; dz <= radius; dz++) {
        for (let dx = -radius; dx <= radius; dx++) {
          if (dx * dx + dz * dz > radius * radius + 1) continue;
          const x = cx + dx;
          const y = cy + dy;
          const z = cz + dz;
          if (y < 2 || y >= CHUNK_HEIGHT - 2) continue;
          if (isBlockSolid(this.getBlock(x, y, z))) continue;
          if (kind === 'water') {
            this.addWater(x, y, z, 230, true);
          } else {
            this.addLava(x, y, z, 235, 255, true);
          }
        }
      }
    }
  }

  /**
   * Adds realistic rain droplets onto exposed terrain surfaces near the player.
   */
  applyRainTick(centerX: number, centerZ: number, droplets = 14): void {
    for (let i = 0; i < droplets; i++) {
      const rx = Math.floor(centerX + (Math.random() - 0.5) * 34);
      const rz = Math.floor(centerZ + (Math.random() - 0.5) * 34);
      if (!this.isChunkLoadedAt(rx, rz)) continue;
      for (let y = CHUNK_HEIGHT - 2; y >= 2; y--) {
        if (isBlockSolid(this.getBlock(rx, y, rz))) {
          const targetY = y + 1;
          if (targetY < CHUNK_HEIGHT - 1 && this.getWater(rx, targetY, rz) < 160) {
            this.addWater(rx, targetY, rz, 28, false);
          }
          break;
        }
      }
    }
  }

  loadDeltas(deltas: ChunkDeltaV1[]): void {
    this.pendingDeltas.clear();
    for (let i = 0; i < deltas.length; i++) {
      const d = deltas[i];
      this.pendingDeltas.set(chunkKey(d.cx, d.cz), d);
    }
  }

  exportDeltas(): ChunkDeltaV1[] {
    const out: ChunkDeltaV1[] = [];
    for (const d of this.pendingDeltas.values()) {
      out.push(d);
    }
    for (const chunk of this.chunks.values()) {
      if (chunk.modifiedBlocks.size > 0 || chunk.modifiedFluids.size > 0) {
        out.push(this.serializeChunkDelta(chunk));
      }
    }
    return out;
  }

  private serializeChunkDelta(chunk: Chunk): ChunkDeltaV1 {
    const blocks: number[] = [];
    for (const idx of chunk.modifiedBlocks) {
      blocks.push(idx, chunk.blocks[idx]);
    }
    const fluids: number[] = [];
    for (const idx of chunk.modifiedFluids) {
      fluids.push(idx, chunk.water[idx], chunk.lava[idx], chunk.lavaTemp[idx]);
    }
    return { cx: chunk.cx, cz: chunk.cz, blocks, fluids };
  }
}
