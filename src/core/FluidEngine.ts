import { BlockId, CHUNK_HEIGHT, FLUID_MAX, FluidReactionEvent } from '../types';
import { isBlockSolid } from './Blocks';
import { NaturalEmitter } from './WorldGen';

/**
 * Decoupled interface for accessing voxels & fluid cells from the fluid physics solver.
 * Allows headless deterministic unit testing without Three.js or DOM.
 */
export interface FluidWorldAccessor {
  isChunkLoadedAt(wx: number, wz: number): boolean;
  getBlock(wx: number, wy: number, wz: number): BlockId;
  setBlock(wx: number, wy: number, wz: number, id: BlockId, trackMod?: boolean): void;
  getWater(wx: number, wy: number, wz: number): number;
  setWater(wx: number, wy: number, wz: number, amount: number, trackMod?: boolean): void;
  getLava(wx: number, wy: number, wz: number): number;
  setLava(
    wx: number,
    wy: number,
    wz: number,
    amount: number,
    temp?: number,
    trackMod?: boolean
  ): void;
  getLavaTemp(wx: number, wy: number, wz: number): number;
  setFlow(wx: number, wy: number, wz: number, fx: number, fy: number, fz: number): void;
  markFluidDirtyNeighbors(wx: number, wz: number): void;
}

const COORD_OFFSET = 32768;
const COORD_STRIDE = 65536;

export function packFluidKey(x: number, y: number, z: number): number {
  return ((x + COORD_OFFSET) * COORD_STRIDE + (z + COORD_OFFSET)) * CHUNK_HEIGHT + y;
}

export function unpackFluidKey(key: number): [number, number, number] {
  const y = key % CHUNK_HEIGHT;
  const rem = (key - y) / CHUNK_HEIGHT;
  const zOff = rem % COORD_STRIDE;
  const xOff = (rem - zOff) / COORD_STRIDE;
  return [xOff - COORD_OFFSET, y, zOff - COORD_OFFSET];
}

const CARDINAL_DIRS: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

const SIX_DIRS: ReadonlyArray<readonly [number, number, number]> = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
];

export interface FluidStepConfig {
  maxCellsPerTick?: number;
  enableEvaporation?: boolean;
  trackModifications?: boolean;
}

/**
 * True continuous-volume 3D cellular fluid & magma physics engine:
 * - Strict mass/volume conservation (water 0..255, lava 0..255)
 * - Gravity waterfalls with downward acceleration & velocity recording
 * - Hydrostatic head & communicating-vessels pressure flow (dam breaks drain lakes realistically!)
 * - Temperature-dependent lava viscosity & gradual cooling crust
 * - Thermodynamic Water + Lava collisions -> Obsidian / Basalt + Steam Plumes
 */
export class FluidEngine {
  private activeCells = new Set<number>();
  private nextActive = new Set<number>();
  private tickCount = 0;
  private emitters: NaturalEmitter[] = [];

  /** Recent thermodynamic / splash events consumed by ParticleSystem & AudioEngine */
  readonly reactionQueue: FluidReactionEvent[] = [];

  get activeCount(): number {
    return this.activeCells.size;
  }

  setEmitters(emitters: ReadonlyArray<NaturalEmitter>): void {
    this.emitters = emitters.map((e) => ({ ...e }));
  }

  clear(): void {
    this.activeCells.clear();
    this.nextActive.clear();
    this.reactionQueue.length = 0;
  }

  wakeCell(wx: number, wy: number, wz: number): void {
    if (wy < 1 || wy >= CHUNK_HEIGHT - 1) return;
    this.activeCells.add(packFluidKey(wx, wy, wz));
  }

  wakeNeighborhood(wx: number, wy: number, wz: number): void {
    this.wakeCell(wx, wy, wz);
    for (let i = 0; i < SIX_DIRS.length; i++) {
      const [dx, dy, dz] = SIX_DIRS[i];
      this.wakeCell(wx + dx, wy + dy, wz + dz);
    }
  }

  drainReactions(): FluidReactionEvent[] {
    if (this.reactionQueue.length === 0) return [];
    const out = this.reactionQueue.slice();
    this.reactionQueue.length = 0;
    return out;
  }

  /**
   * Advances fluid physics by one fixed simulation tick.
   * Returns number of cells processed.
   */
  step(world: FluidWorldAccessor, config: FluidStepConfig = {}): number {
    const maxCells = config.maxCellsPerTick ?? 2600;
    const enableEvap = config.enableEvaporation ?? true;
    const trackMod = config.trackModifications ?? false;

    this.tickCount++;

    // 1. Gently feed natural springs / volcano vents if not plugged by player blocks
    for (let i = 0; i < this.emitters.length; i++) {
      const em = this.emitters[i];
      if (!world.isChunkLoadedAt(em.x, em.z)) continue;
      if (isBlockSolid(world.getBlock(em.x, em.y, em.z))) continue;

      if (em.kind === 'water') {
        const cur = world.getWater(em.x, em.y, em.z);
        if (cur < em.targetLevel) {
          world.setWater(em.x, em.y, em.z, Math.min(em.targetLevel, cur + em.rate), false);
          this.wakeNeighborhood(em.x, em.y, em.z);
        }
      } else {
        const cur = world.getLava(em.x, em.y, em.z);
        if (cur < em.targetLevel) {
          world.setLava(em.x, em.y, em.z, Math.min(em.targetLevel, cur + em.rate), 255, false);
          this.wakeNeighborhood(em.x, em.y, em.z);
        }
      }
    }

    if (this.activeCells.size === 0) return 0;

    // Collect cells to process this tick (budget-capped to preserve 60fps on mobile)
    const batch: number[] = [];
    const leftover: number[] = [];
    let count = 0;
    for (const key of this.activeCells) {
      if (count < maxCells) {
        batch.push(key);
        count++;
      } else {
        leftover.push(key);
      }
    }

    this.activeCells.clear();
    for (let i = 0; i < leftover.length; i++) {
      this.nextActive.add(leftover[i]);
    }

    // Rotate cardinal scan order every tick so fluid spreads symmetrically
    const dirOffset = this.tickCount & 3;

    for (let i = 0; i < batch.length; i++) {
      const [x, y, z] = unpackFluidKey(batch[i]);
      if (y < 1 || y >= CHUNK_HEIGHT - 1) continue;
      if (!world.isChunkLoadedAt(x, z)) continue;

      if (isBlockSolid(world.getBlock(x, y, z))) {
        if (world.getWater(x, y, z) > 0) world.setWater(x, y, z, 0, trackMod);
        if (world.getLava(x, y, z) > 0) world.setLava(x, y, z, 0, 0, trackMod);
        continue;
      }

      const w = world.getWater(x, y, z);
      const l = world.getLava(x, y, z);

      if (w === 0 && l === 0) continue;

      // Same-cell collision between water and lava
      if (w > 0 && l > 0) {
        this.resolveWaterLavaCollision(world, x, y, z, x, y, z, trackMod);
        continue;
      }

      if (w > 0) {
        this.stepWaterCell(world, x, y, z, w, dirOffset, enableEvap, trackMod);
      } else if (l > 0) {
        // Lava runs at full viscosity cadence every tick, scaled by internal temperature
        this.stepLavaCell(world, x, y, z, l, dirOffset, trackMod);
      }
    }

    // Swap active sets
    const temp = this.activeCells;
    this.activeCells = this.nextActive;
    this.nextActive = temp;
    this.nextActive.clear();

    return batch.length;
  }

  private queueWake(wx: number, wy: number, wz: number): void {
    if (wy < 1 || wy >= CHUNK_HEIGHT - 1) return;
    this.nextActive.add(packFluidKey(wx, wy, wz));
  }

  private queueWakeNeighborhood(wx: number, wy: number, wz: number): void {
    this.queueWake(wx, wy, wz);
    for (let i = 0; i < SIX_DIRS.length; i++) {
      const [dx, dy, dz] = SIX_DIRS[i];
      this.queueWake(wx + dx, wy + dy, wz + dz);
    }
  }

  private stepWaterCell(
    world: FluidWorldAccessor,
    x: number,
    y: number,
    z: number,
    initialW: number,
    dirOffset: number,
    enableEvap: boolean,
    trackMod: boolean
  ): void {
    let w = initialW;
    let moved = false;
    let vx = 0;
    let vy = 0;
    let vz = 0;

    // 1. Check adjacent lava reactions first
    for (let d = 0; d < SIX_DIRS.length; d++) {
      const [dx, dy, dz] = SIX_DIRS[d];
      const nx = x + dx;
      const ny = y + dy;
      const nz = z + dz;
      if (ny < 1 || ny >= CHUNK_HEIGHT || !world.isChunkLoadedAt(nx, nz)) continue;
      if (world.getLava(nx, ny, nz) > 0) {
        this.resolveWaterLavaCollision(world, x, y, z, nx, ny, nz, trackMod);
        return;
      }
    }

    // 2. Gravity downward flow (real waterfall acceleration)
    const belowY = y - 1;
    if (belowY >= 1 && !isBlockSolid(world.getBlock(x, belowY, z))) {
      const belowLava = world.getLava(x, belowY, z);
      if (belowLava > 0) {
        this.resolveWaterLavaCollision(world, x, y, z, x, belowY, z, trackMod);
        return;
      }

      const belowW = world.getWater(x, belowY, z);
      const room = FLUID_MAX - belowW;
      if (room > 0) {
        const transfer = Math.min(w, room, 175);
        w -= transfer;
        world.setWater(x, y, z, w, trackMod);
        world.setWater(x, belowY, z, belowW + transfer, trackMod);
        world.markFluidDirtyNeighbors(x, z);

        // Emit splash if waterfall hits a water surface or solid ground below
        if (transfer > 45 && belowW < 180 && belowY > 1 && isBlockSolid(world.getBlock(x, belowY - 1, z))) {
          if ((this.tickCount + x + z) % 5 === 0 && this.reactionQueue.length < 48) {
            this.reactionQueue.push({ x, y: belowY, z, kind: 'splash' });
          }
        }

        vy = -120;
        world.setFlow(x, belowY, z, 0, -125, 0);
        this.queueWakeNeighborhood(x, y, z);
        this.queueWakeNeighborhood(x, belowY, z);
        moved = true;
      }
    }

    if (w === 0) {
      world.setFlow(x, y, z, 0, 0, 0);
      return;
    }

    // 3. Hydrostatic head pressure (water column above boosts sideways outflow at dam breaches!)
    const aboveW = y + 1 < CHUNK_HEIGHT ? world.getWater(x, y + 1, z) : 0;
    const pressureHead = aboveW > 20 ? Math.min(180, (aboveW * 0.7) | 0) : 0;

    // 4. Lateral equalization (strictly conserves volume!)
    const effectiveH = w + pressureHead;
    for (let k = 0; k < 4 && w > 1; k++) {
      const [dx, dz] = CARDINAL_DIRS[(k + dirOffset) & 3];
      const nx = x + dx;
      const nz = z + dz;
      if (!world.isChunkLoadedAt(nx, nz)) continue;
      if (isBlockSolid(world.getBlock(nx, y, nz))) continue;

      if (world.getLava(nx, y, nz) > 0) {
        this.resolveWaterLavaCollision(world, x, y, z, nx, y, nz, trackMod);
        return;
      }

      const nw = world.getWater(nx, y, nz);
      if (nw >= FLUID_MAX) continue;

      // Check if neighbor has a drop-off directly beneath it -> natural waterfall pull
      const neighborDrop =
        y > 1 && !isBlockSolid(world.getBlock(nx, y - 1, nz)) && world.getWater(nx, y - 1, nz) < 220;
      const dropBias = neighborDrop ? 28 : 0;

      const diff = effectiveH + dropBias - nw;
      if (diff >= 2) {
        // Transfer at most 24% of diff (bounded by available mass & neighbor room) -> unconditionally stable!
        let flow = Math.floor(diff * 0.24);
        if (flow < 1) flow = 1;
        // Without pressure head, never invert height order between self and neighbor
        if (pressureHead === 0 && !neighborDrop) {
          const maxEqualize = Math.floor((w - nw) * 0.5);
          if (maxEqualize <= 0) continue;
          if (flow > maxEqualize) flow = maxEqualize;
        }
        const room = FLUID_MAX - nw;
        if (flow > room) flow = room;
        if (flow > w) flow = w;

        if (flow > 0) {
          w -= flow;
          const nextNw = nw + flow;
          world.setWater(x, y, z, w, trackMod);
          world.setWater(nx, y, nz, nextNw, trackMod);
          world.markFluidDirtyNeighbors(x, z);
          world.markFluidDirtyNeighbors(nx, nz);

          const speedPush = Math.min(120, flow * 2 + (neighborDrop ? 35 : 0));
          vx += dx * speedPush;
          vz += dz * speedPush;
          world.setFlow(nx, y, nz, dx * speedPush, neighborDrop ? -45 : 0, dz * speedPush);

          this.queueWakeNeighborhood(x, y, z);
          this.queueWakeNeighborhood(nx, y, nz);
          moved = true;
        }
      }
    }

    // 5. Micro-film evaporation so 1-2 unit leftover droplets dry naturally
    if (enableEvap && !moved && w <= 2 && aboveW === 0) {
      let hasHigherNeighbor = false;
      for (let k = 0; k < 4; k++) {
        const [dx, dz] = CARDINAL_DIRS[k];
        if (world.isChunkLoadedAt(x + dx, z + dz) && world.getWater(x + dx, y, z + dz) > 4) {
          hasHigherNeighbor = true;
          break;
        }
      }
      if (!hasHigherNeighbor) {
        world.setWater(x, y, z, 0, trackMod);
        world.markFluidDirtyNeighbors(x, z);
        return;
      }
    }

    world.setFlow(x, y, z, vx, vy, vz);
    if (moved) {
      this.queueWake(x, y, z);
    }
  }

  private stepLavaCell(
    world: FluidWorldAccessor,
    x: number,
    y: number,
    z: number,
    initialL: number,
    dirOffset: number,
    trackMod: boolean
  ): void {
    let l = initialL;
    let temp = world.getLavaTemp(x, y, z);
    if (temp === 0) temp = 230;

    // 1. Check adjacent water reactions first
    for (let d = 0; d < SIX_DIRS.length; d++) {
      const [dx, dy, dz] = SIX_DIRS[d];
      const nx = x + dx;
      const ny = y + dy;
      const nz = z + dz;
      if (ny < 1 || ny >= CHUNK_HEIGHT || !world.isChunkLoadedAt(nx, nz)) continue;
      if (world.getWater(nx, ny, nz) > 0) {
        this.resolveWaterLavaCollision(world, nx, ny, nz, x, y, z, trackMod);
        return;
      }
    }

    // 2. Thermal diffusion & gradual cooling of thin exposed lava
    let maxNeighborTemp = temp;
    let lavaNeighbors = 0;
    for (let d = 0; d < SIX_DIRS.length; d++) {
      const [dx, dy, dz] = SIX_DIRS[d];
      const nx = x + dx;
      const ny = y + dy;
      const nz = z + dz;
      if (ny < 1 || ny >= CHUNK_HEIGHT || !world.isChunkLoadedAt(nx, nz)) continue;
      if (world.getLava(nx, ny, nz) > 0) {
        lavaNeighbors++;
        const nt = world.getLavaTemp(nx, ny, nz);
        if (nt > maxNeighborTemp) maxNeighborTemp = nt;
      }
    }

    if (maxNeighborTemp > temp + 12) {
      temp = Math.min(255, temp + 4);
    } else if (l < 150 && lavaNeighbors <= 2 && (this.tickCount & 3) === 0) {
      temp = Math.max(55, temp - 2);
    }

    // Viscosity throttle: cooler lava moves on fewer ticks & transfers slower
    const tempNorm = temp / 255; // ~0.22..1.0
    if (temp < 130 && (this.tickCount & 1) === 1) {
      world.setLava(x, y, z, l, temp, trackMod);
      this.queueWake(x, y, z);
      return;
    }

    let moved = false;
    let vx = 0;
    let vy = 0;
    let vz = 0;

    // 3. Viscous gravity fall (noticeably slower & heavier than water!)
    const belowY = y - 1;
    if (belowY >= 1 && !isBlockSolid(world.getBlock(x, belowY, z))) {
      if (world.getWater(x, belowY, z) > 0) {
        this.resolveWaterLavaCollision(world, x, belowY, z, x, y, z, trackMod);
        return;
      }
      const belowL = world.getLava(x, belowY, z);
      const room = FLUID_MAX - belowL;
      if (room > 0) {
        const maxFall = Math.round(35 + tempNorm * 55); // 47..90 vs water's 175!
        const transfer = Math.min(l, room, maxFall);
        l -= transfer;
        const belowT = belowL > 0 ? Math.max(world.getLavaTemp(x, belowY, z), temp - 2) : temp;
        world.setLava(x, y, z, l, temp, trackMod);
        world.setLava(x, belowY, z, belowL + transfer, belowT, trackMod);
        world.markFluidDirtyNeighbors(x, z);

        vy = -65;
        world.setFlow(x, belowY, z, 0, -70, 0);
        this.queueWakeNeighborhood(x, y, z);
        this.queueWakeNeighborhood(x, belowY, z);
        moved = true;
      }
    }

    if (l === 0) {
      world.setFlow(x, y, z, 0, 0, 0);
      return;
    }

    // 4. Viscous lateral spreading (piles up thicker front than water!)
    const surfaceTension = Math.round(14 - tempNorm * 9); // 5 when white-hot, 12 when cool
    const flowRate = 0.055 + tempNorm * 0.095; // 0.075..0.15 vs water's 0.24
    const aboveL = y + 1 < CHUNK_HEIGHT ? world.getLava(x, y + 1, z) : 0;
    const pressureHead = aboveL > 40 ? Math.min(90, (aboveL * 0.35) | 0) : 0;

    for (let k = 0; k < 4 && l > surfaceTension; k++) {
      const [dx, dz] = CARDINAL_DIRS[(k + dirOffset) & 3];
      const nx = x + dx;
      const nz = z + dz;
      if (!world.isChunkLoadedAt(nx, nz)) continue;
      if (isBlockSolid(world.getBlock(nx, y, nz))) continue;

      if (world.getWater(nx, y, nz) > 0) {
        this.resolveWaterLavaCollision(world, nx, y, nz, x, y, z, trackMod);
        return;
      }

      const nl = world.getLava(nx, y, nz);
      if (nl >= FLUID_MAX) continue;

      const diff = l + pressureHead - nl;
      if (diff >= surfaceTension) {
        let flow = Math.floor(diff * flowRate);
        if (flow < 1) flow = 1;
        if (pressureHead === 0) {
          const maxEq = Math.floor((l - nl) * 0.42);
          if (maxEq <= 0) continue;
          if (flow > maxEq) flow = maxEq;
        }
        const room = FLUID_MAX - nl;
        if (flow > room) flow = room;
        if (flow > l) flow = l;

        if (flow > 0) {
          l -= flow;
          const nextNl = nl + flow;
          const nextTemp = Math.max(55, temp - 3);
          world.setLava(x, y, z, l, temp, trackMod);
          world.setLava(nx, y, nz, nextNl, nextTemp, trackMod);
          world.markFluidDirtyNeighbors(x, z);
          world.markFluidDirtyNeighbors(nx, nz);

          const speedPush = Math.min(70, flow * 2);
          vx += dx * speedPush;
          vz += dz * speedPush;
          world.setFlow(nx, y, nz, dx * speedPush, 0, dz * speedPush);

          this.queueWakeNeighborhood(x, y, z);
          this.queueWakeNeighborhood(nx, y, nz);
          moved = true;
        }
      }
    }

    world.setLava(x, y, z, l, temp, trackMod);
    world.setFlow(x, y, z, vx, vy, vz);
    if (moved) {
      this.queueWake(x, y, z);
    }
  }

  /**
   * Real thermodynamic water + lava interaction:
   * - High-volume molten lava solidifies into Obsidian
   * - Moderate flowing lava solidifies into Volcanic Basalt (or Cobblestone when very shallow)
   * - Evaporates water into rising boiling steam plumes + ember sparks!
   */
  private resolveWaterLavaCollision(
    world: FluidWorldAccessor,
    wx: number,
    wy: number,
    wz: number,
    lx: number,
    ly: number,
    lz: number,
    trackMod: boolean
  ): void {
    const waterAmt = world.getWater(wx, wy, wz);
    const lavaAmt = world.getLava(lx, ly, lz);
    const lavaT = world.getLavaTemp(lx, ly, lz);

    if (waterAmt === 0 || lavaAmt === 0) return;

    // Determine volcanic rock formed based on lava volume & thermal energy
    const formedBlock: BlockId =
      lavaAmt >= 185 && lavaT >= 200
        ? BlockId.OBSIDIAN
        : lavaAmt >= 75
          ? BlockId.BASALT
          : BlockId.COBBLESTONE;

    // Solidify the lava cell into rock
    world.setLava(lx, ly, lz, 0, 0, trackMod);
    if (wx === lx && wy === ly && wz === lz) {
      world.setWater(wx, wy, wz, 0, trackMod);
    } else {
      // Evaporate proportional water into steam
      const evap = Math.min(waterAmt, Math.max(70, Math.floor(lavaAmt * 0.65)));
      world.setWater(wx, wy, wz, waterAmt - evap, trackMod);
    }

    world.setBlock(lx, ly, lz, formedBlock, trackMod);
    world.markFluidDirtyNeighbors(lx, lz);
    world.markFluidDirtyNeighbors(wx, wz);

    // Cool neighboring lava cells slightly from thermal shock
    for (let d = 0; d < SIX_DIRS.length; d++) {
      const [dx, dy, dz] = SIX_DIRS[d];
      const nx = lx + dx;
      const ny = ly + dy;
      const nz = lz + dz;
      if (ny < 1 || ny >= CHUNK_HEIGHT || !world.isChunkLoadedAt(nx, nz)) continue;
      const nl = world.getLava(nx, ny, nz);
      if (nl > 0) {
        const nt = Math.max(50, world.getLavaTemp(nx, ny, nz) - 35);
        world.setLava(nx, ny, nz, nl, nt, trackMod);
      }
    }

    this.queueWakeNeighborhood(lx, ly, lz);
    this.queueWakeNeighborhood(wx, wy, wz);

    if (this.reactionQueue.length < 64) {
      this.reactionQueue.push({
        x: lx,
        y: ly,
        z: lz,
        kind: formedBlock === BlockId.OBSIDIAN ? 'obsidian' : 'basalt',
      });
      this.reactionQueue.push({
        x: wx,
        y: wy,
        z: wz,
        kind: 'steam',
      });
    }
  }
}
