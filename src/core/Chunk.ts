import { BlockId, CHUNK_HEIGHT, CHUNK_SIZE } from '../types';

export const CHUNK_VOLUME = CHUNK_SIZE * CHUNK_HEIGHT * CHUNK_SIZE;

export function chunkKey(cx: number, cz: number): string {
  return `${cx},${cz}`;
}

export function localIndex(lx: number, y: number, lz: number): number {
  return (y << 8) | (lz << 4) | lx;
}

export class Chunk {
  readonly cx: number;
  readonly cz: number;
  readonly key: string;

  /** Solid block IDs */
  readonly blocks = new Uint8Array(CHUNK_VOLUME);

  /** Continuous water volume per voxel: 0..255 (255 = full block) */
  readonly water = new Uint8Array(CHUNK_VOLUME);

  /** Continuous lava volume per voxel: 0..255 (255 = full block) */
  readonly lava = new Uint8Array(CHUNK_VOLUME);

  /** Lava thermal state: 0..255 (255 = 1250°C molten core, 40 = cooling viscous crust) */
  readonly lavaTemp = new Uint8Array(CHUNK_VOLUME);

  /** Smoothed fluid velocity vectors (-127..127 -> -1..1) */
  readonly flowX = new Int8Array(CHUNK_VOLUME);
  readonly flowY = new Int8Array(CHUNK_VOLUME);
  readonly flowZ = new Int8Array(CHUNK_VOLUME);

  /** Dirty flags for remeshing */
  dirtySolid = true;
  dirtyFluid = true;

  /** Count of cells holding any water or lava (fast skip when 0) */
  fluidCellCount = 0;

  /** Track modified block & fluid indices for delta persistence */
  readonly modifiedBlocks = new Set<number>();
  readonly modifiedFluids = new Set<number>();

  constructor(cx: number, cz: number) {
    this.cx = cx;
    this.cz = cz;
    this.key = chunkKey(cx, cz);
  }

  getBlock(lx: number, y: number, lz: number): BlockId {
    if (y < 0 || y >= CHUNK_HEIGHT) return BlockId.AIR;
    return this.blocks[localIndex(lx, y, lz)] as BlockId;
  }

  setBlock(lx: number, y: number, lz: number, id: BlockId, trackMod = false): void {
    if (y < 0 || y >= CHUNK_HEIGHT) return;
    const idx = localIndex(lx, y, lz);
    if (this.blocks[idx] !== id) {
      this.blocks[idx] = id;
      this.dirtySolid = true;
      if (trackMod) this.modifiedBlocks.add(idx);
    }
  }

  getWater(lx: number, y: number, lz: number): number {
    if (y < 0 || y >= CHUNK_HEIGHT) return 0;
    return this.water[localIndex(lx, y, lz)];
  }

  setWater(lx: number, y: number, lz: number, amount: number, trackMod = false): void {
    if (y < 0 || y >= CHUNK_HEIGHT) return;
    const clamped = amount <= 0 ? 0 : amount >= 255 ? 255 : amount | 0;
    const idx = localIndex(lx, y, lz);
    const prevW = this.water[idx];
    if (prevW === clamped) return;

    const hadFluid = prevW > 0 || this.lava[idx] > 0;
    this.water[idx] = clamped;
    const hasFluid = clamped > 0 || this.lava[idx] > 0;
    if (!hadFluid && hasFluid) this.fluidCellCount++;
    else if (hadFluid && !hasFluid) this.fluidCellCount = Math.max(0, this.fluidCellCount - 1);

    if (clamped === 0 && this.lava[idx] === 0) {
      this.flowX[idx] = 0;
      this.flowY[idx] = 0;
      this.flowZ[idx] = 0;
    }

    this.dirtyFluid = true;
    if (trackMod) this.modifiedFluids.add(idx);
  }

  getLava(lx: number, y: number, lz: number): number {
    if (y < 0 || y >= CHUNK_HEIGHT) return 0;
    return this.lava[localIndex(lx, y, lz)];
  }

  setLava(
    lx: number,
    y: number,
    lz: number,
    amount: number,
    temp?: number,
    trackMod = false
  ): void {
    if (y < 0 || y >= CHUNK_HEIGHT) return;
    const clamped = amount <= 0 ? 0 : amount >= 255 ? 255 : amount | 0;
    const idx = localIndex(lx, y, lz);
    const prevL = this.lava[idx];
    const nextTemp =
      clamped === 0
        ? 0
        : temp !== undefined
          ? Math.max(0, Math.min(255, temp | 0))
          : prevL === 0
            ? 240
            : this.lavaTemp[idx];

    if (prevL === clamped && this.lavaTemp[idx] === nextTemp) return;

    const hadFluid = this.water[idx] > 0 || prevL > 0;
    this.lava[idx] = clamped;
    this.lavaTemp[idx] = nextTemp;
    const hasFluid = this.water[idx] > 0 || clamped > 0;
    if (!hadFluid && hasFluid) this.fluidCellCount++;
    else if (hadFluid && !hasFluid) this.fluidCellCount = Math.max(0, this.fluidCellCount - 1);

    if (clamped === 0 && this.water[idx] === 0) {
      this.flowX[idx] = 0;
      this.flowY[idx] = 0;
      this.flowZ[idx] = 0;
    }

    this.dirtyFluid = true;
    if (trackMod) this.modifiedFluids.add(idx);
  }

  getLavaTemp(lx: number, y: number, lz: number): number {
    if (y < 0 || y >= CHUNK_HEIGHT) return 0;
    return this.lavaTemp[localIndex(lx, y, lz)];
  }

  setFlow(lx: number, y: number, lz: number, fx: number, fy: number, fz: number): void {
    if (y < 0 || y >= CHUNK_HEIGHT) return;
    const idx = localIndex(lx, y, lz);
    this.flowX[idx] = Math.max(-127, Math.min(127, fx | 0));
    this.flowY[idx] = Math.max(-127, Math.min(127, fy | 0));
    this.flowZ[idx] = Math.max(-127, Math.min(127, fz | 0));
  }
}
