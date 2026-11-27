import { describe, expect, it } from 'vitest';
import { BlockId, CHUNK_HEIGHT, FLUID_MAX } from '../types';
import { FluidEngine, FluidWorldAccessor, packFluidKey, unpackFluidKey } from '../core/FluidEngine';
import { Chunk } from '../core/Chunk';
import { World } from '../core/World';
import { SaveManager, StorageLike } from '../core/SaveManager';
import { buildFluidChunkMesh, buildSolidChunkMesh } from '../rendering/ChunkMesher';

/**
 * Lightweight isolated box world for deterministic fluid physics proofs.
 */
class MiniBoxWorld implements FluidWorldAccessor {
  readonly size = 16;
  readonly blocks = new Uint8Array(16 * CHUNK_HEIGHT * 16);
  readonly water = new Uint8Array(16 * CHUNK_HEIGHT * 16);
  readonly lava = new Uint8Array(16 * CHUNK_HEIGHT * 16);
  readonly temp = new Uint8Array(16 * CHUNK_HEIGHT * 16);

  private idx(x: number, y: number, z: number): number {
    return (y << 8) | (z << 4) | x;
  }

  private inBounds(x: number, y: number, z: number): boolean {
    return x >= 0 && x < this.size && z >= 0 && z < this.size && y >= 0 && y < CHUNK_HEIGHT;
  }

  isChunkLoadedAt(wx: number, wz: number): boolean {
    return wx >= 0 && wx < this.size && wz >= 0 && wz < this.size;
  }

  getBlock(wx: number, wy: number, wz: number): BlockId {
    if (!this.inBounds(wx, wy, wz)) return BlockId.STONE; // Sealed walls outside test box
    return this.blocks[this.idx(wx, wy, wz)] as BlockId;
  }

  setBlock(wx: number, wy: number, wz: number, id: BlockId): void {
    if (!this.inBounds(wx, wy, wz)) return;
    this.blocks[this.idx(wx, wy, wz)] = id;
  }

  getWater(wx: number, wy: number, wz: number): number {
    if (!this.inBounds(wx, wy, wz)) return 0;
    return this.water[this.idx(wx, wy, wz)];
  }

  setWater(wx: number, wy: number, wz: number, amount: number): void {
    if (!this.inBounds(wx, wy, wz)) return;
    this.water[this.idx(wx, wy, wz)] = Math.max(0, Math.min(255, amount | 0));
  }

  getLava(wx: number, wy: number, wz: number): number {
    if (!this.inBounds(wx, wy, wz)) return 0;
    return this.lava[this.idx(wx, wy, wz)];
  }

  setLava(wx: number, wy: number, wz: number, amount: number, t?: number): void {
    if (!this.inBounds(wx, wy, wz)) return;
    const i = this.idx(wx, wy, wz);
    this.lava[i] = Math.max(0, Math.min(255, amount | 0));
    if (t !== undefined) this.temp[i] = Math.max(0, Math.min(255, t | 0));
    else if (amount === 0) this.temp[i] = 0;
  }

  getLavaTemp(wx: number, wy: number, wz: number): number {
    if (!this.inBounds(wx, wy, wz)) return 0;
    return this.temp[this.idx(wx, wy, wz)];
  }

  setFlow(): void {
    // No-op in headless physics box
  }

  markFluidDirtyNeighbors(): void {
    // No-op
  }

  fillFloor(y: number): void {
    for (let z = 0; z < this.size; z++) {
      for (let x = 0; x < this.size; x++) {
        this.setBlock(x, y, z, BlockId.STONE);
      }
    }
  }

  totalWater(): number {
    let sum = 0;
    for (let i = 0; i < this.water.length; i++) sum += this.water[i];
    return sum;
  }

  totalLava(): number {
    let sum = 0;
    for (let i = 0; i < this.lava.length; i++) sum += this.lava[i];
    return sum;
  }
}

describe('FluidEngine — Real Continuous-Volume Water & Lava Physics', () => {
  it('packs and unpacks negative & positive 3D coordinates losslessly', () => {
    const samples: Array<[number, number, number]> = [
      [0, 0, 0],
      [-512, 31, 777],
      [1024, 63, -2048],
      [-1, 1, -1],
    ];
    for (const [x, y, z] of samples) {
      expect(unpackFluidKey(packFluidKey(x, y, z))).toEqual([x, y, z]);
    }
  });

  it('strictly conserves water mass during gravity fall and lateral spreading', () => {
    const box = new MiniBoxWorld();
    box.fillFloor(2);
    const engine = new FluidEngine();

    // Pour a 2x2x2 column of water floating above the floor (total = 8 * 240 = 1920 units)
    for (let y = 5; y <= 6; y++) {
      for (let z = 7; z <= 8; z++) {
        for (let x = 7; x <= 8; x++) {
          box.setWater(x, y, z, 240);
          engine.wakeCell(x, y, z);
        }
      }
    }
    const initialMass = box.totalWater();
    expect(initialMass).toBe(1920);

    for (let step = 0; step < 50; step++) {
      engine.step(box, { enableEvaporation: false });
    }

    // Conservation of mass: ZERO water created or lost!
    expect(box.totalWater()).toBe(initialMass);
    // Water must have fallen down to y=3 and spread horizontally across the floor!
    expect(box.getWater(7, 6, 7)).toBe(0);
    expect(box.getWater(7, 3, 7)).toBeGreaterThan(0);
    expect(box.getWater(5, 3, 7)).toBeGreaterThan(0);
    expect(box.getWater(9, 3, 8)).toBeGreaterThan(0);
  });

  it('drains an elevated reservoir realistically when a dam wall block is breached', () => {
    const box = new MiniBoxWorld();
    box.fillFloor(2);
    const engine = new FluidEngine();

    // Build a stone dam dividing x <= 5 (upper reservoir) from x >= 7 (dry lower canyon)
    for (let y = 3; y <= 6; y++) {
      for (let z = 0; z < 16; z++) {
        box.setBlock(6, y, z, BlockId.STONE);
      }
    }

    // Fill reservoir on left (x = 3..5, y = 3..5, z = 6..8)
    for (let y = 3; y <= 5; y++) {
      for (let z = 6; z <= 8; z++) {
        for (let x = 3; x <= 5; x++) {
          box.setWater(x, y, z, FLUID_MAX);
        }
      }
    }
    const beforeReservoirTop = box.getWater(4, 5, 7);
    expect(beforeReservoirTop).toBe(FLUID_MAX);

    // Breach the bottom of the dam at (6, 3, 7)!
    box.setBlock(6, 3, 7, BlockId.AIR);
    engine.wakeNeighborhood(6, 3, 7);
    engine.wakeNeighborhood(5, 3, 7);
    engine.wakeNeighborhood(5, 4, 7);
    engine.wakeNeighborhood(5, 5, 7);

    for (let step = 0; step < 45; step++) {
      engine.step(box, { enableEvaporation: false });
    }

    // Water must pour through the breach into the lower canyon AND lower the reservoir surface!
    expect(box.getWater(7, 3, 7)).toBeGreaterThan(20);
    expect(box.getWater(8, 3, 7)).toBeGreaterThan(0);
    expect(box.getWater(4, 5, 7)).toBeLessThan(beforeReservoirTop);
  });

  it('simulates higher viscosity for lava than water (slower lateral spread)', () => {
    const waterBox = new MiniBoxWorld();
    const lavaBox = new MiniBoxWorld();
    waterBox.fillFloor(2);
    lavaBox.fillFloor(2);

    const wEng = new FluidEngine();
    const lEng = new FluidEngine();

    waterBox.setWater(7, 3, 7, FLUID_MAX);
    wEng.wakeCell(7, 3, 7);

    lavaBox.setLava(7, 3, 7, FLUID_MAX, 160);
    lEng.wakeCell(7, 3, 7);

    for (let step = 0; step < 12; step++) {
      wEng.step(waterBox, { enableEvaporation: false });
      lEng.step(lavaBox, { enableEvaporation: false });
    }

    // Lava remains significantly thicker at the origin cell due to higher viscosity & surface tension
    expect(lavaBox.getLava(7, 3, 7)).toBeGreaterThan(waterBox.getWater(7, 3, 7));
    expect(lavaBox.totalLava()).toBe(FLUID_MAX);
  });

  it('solidifies colliding water + lava into Obsidian/Basalt and emits steam reactions', () => {
    const box = new MiniBoxWorld();
    box.fillFloor(2);
    const engine = new FluidEngine();

    // Hot deep lava cell adjacent to water cell
    box.setLava(7, 3, 7, 240, 250);
    box.setWater(8, 3, 7, 220);
    engine.wakeCell(7, 3, 7);
    engine.wakeCell(8, 3, 7);

    engine.step(box, { enableEvaporation: false });
    const reactions = engine.drainReactions();

    expect(box.getBlock(7, 3, 7)).toBe(BlockId.OBSIDIAN);
    expect(box.getLava(7, 3, 7)).toBe(0);
    expect(box.getWater(8, 3, 7)).toBeLessThan(220);
    expect(reactions.some((r) => r.kind === 'obsidian')).toBe(true);
    expect(reactions.some((r) => r.kind === 'steam')).toBe(true);
  });
});

describe('World, DDA Raycasting, ChunkMesher & SaveManager', () => {
  it('raycasts accurately onto exact block coordinates and hit normals', () => {
    const world = new World(4242);
    const chunk = world.ensureChunk(0, 0);
    // Clear an open testing corridor at y=45 and place a single target stone block at (5, 45, 5)
    for (let z = 1; z < 10; z++) {
      for (let x = 1; x < 10; x++) {
        chunk.setBlock(x, 45, z, BlockId.AIR);
      }
    }
    world.setBlock(5, 45, 5, BlockId.STONE, false);

    const hit = world.raycast(5.5, 45.5, 9.5, 0, 0, -1, 8.0);
    expect(hit).not.toBeNull();
    expect(hit!.bx).toBe(5);
    expect(hit!.by).toBe(45);
    expect(hit!.bz).toBe(5);
    expect(hit!.nx).toBe(0);
    expect(hit!.ny).toBe(0);
    expect(hit!.nz).toBe(1);
    expect(hit!.blockId).toBe(BlockId.STONE);
  });

  it('builds valid NaN-free solid and smooth fluid chunk geometries', () => {
    const world = new World(202604);
    // Load showcase chunks containing the alpine lake and volcano
    const waterChunk = world.ensureChunk(-1, -1);
    const volcanoChunk = world.ensureChunk(1, -1);
    world.ensureChunk(0, -1);

    const solid = buildSolidChunkMesh(world, waterChunk);
    expect(solid.opaque).not.toBeNull();
    const posArr = solid.opaque!.attributes.position.array;
    expect(posArr.length).toBeGreaterThan(0);
    for (let i = 0; i < posArr.length; i++) {
      expect(Number.isFinite(posArr[i])).toBe(true);
    }

    const wFluid = buildFluidChunkMesh(world, waterChunk);
    expect(wFluid.water).not.toBeNull();
    const wPos = wFluid.water!.attributes.position.array;
    expect(wPos.length).toBeGreaterThan(0);
    for (let i = 0; i < wPos.length; i++) {
      expect(Number.isFinite(wPos[i])).toBe(true);
    }

    const lFluid = buildFluidChunkMesh(world, volcanoChunk);
    expect(lFluid.lava).not.toBeNull();
    expect(lFluid.lava!.attributes.aFlow).toBeDefined();
    expect(lFluid.lava!.attributes.aMeta).toBeDefined();

    solid.opaque!.dispose();
    solid.transparent?.dispose();
    wFluid.water!.dispose();
    lFluid.lava!.dispose();
  });

  it('persists and restores world saves and recovers cleanly from corrupt JSON', () => {
    const mem = new Map<string, string>();
    const storage: StorageLike = {
      getItem: (k) => mem.get(k) ?? null,
      setItem: (k, v) => {
        mem.set(k, v);
      },
      removeItem: (k) => {
        mem.delete(k);
      },
    };
    const sm = new SaveManager(storage);

    const world = new World(777);
    world.ensureChunk(0, 0);
    world.setBlock(4, 30, 4, BlockId.DIAMOND_ORE, true);
    world.addWater(5, 31, 5, 200, true);

    const saveRes = sm.save({
      version: 1,
      savedAt: 123456,
      seed: 777,
      player: { x: 1, y: 28, z: 3, yaw: 0.5, pitch: -0.2, flying: true },
      selectedSlot: 2,
      hotbar: [],
      settings: {
        quality: 'ultra',
        timeOfDay: 14.5,
        autoDayCycle: false,
        fluidSpeed: 2,
        audioEnabled: true,
        touchControls: true,
        sensitivity: 1.2,
        raining: true,
      },
      chunks: world.exportDeltas(),
    });
    expect(saveRes.ok).toBe(true);

    const loaded = sm.load(false);
    expect(loaded).not.toBeNull();
    expect(loaded!.seed).toBe(777);
    expect(loaded!.player.flying).toBe(true);
    expect(loaded!.settings.quality).toBe('ultra');
    expect(loaded!.chunks.length).toBe(1);

    // Corrupt storage recovery test
    storage.setItem('terracraft_ultra_save_v1', '{broken-json');
    expect(sm.load(false)).toBeNull();
  });

  it('keeps chunk fluidCellCount consistent across water/lava mutations', () => {
    const c = new Chunk(0, 0);
    expect(c.fluidCellCount).toBe(0);
    c.setWater(2, 10, 2, 120);
    expect(c.fluidCellCount).toBe(1);
    c.setLava(2, 10, 2, 80, 255);
    expect(c.fluidCellCount).toBe(1);
    c.setWater(2, 10, 2, 0);
    expect(c.fluidCellCount).toBe(1);
    c.setLava(2, 10, 2, 0, 0);
    expect(c.fluidCellCount).toBe(0);
  });
});
