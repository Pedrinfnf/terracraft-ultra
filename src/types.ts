export const CHUNK_SIZE = 16;
export const CHUNK_HEIGHT = 64;
export const FLUID_MAX = 255;

export enum BlockId {
  AIR = 0,
  GRASS = 1,
  DIRT = 2,
  STONE = 3,
  COBBLESTONE = 4,
  SAND = 5,
  SNOW = 6,
  OAK_LOG = 7,
  OAK_LEAVES = 8,
  OAK_PLANKS = 9,
  BASALT = 10,
  OBSIDIAN = 11,
  MAGMA_ROCK = 12,
  GLASS = 13,
  GLOWSTONE = 14,
  BRICK = 15,
  IRON_ORE = 16,
  GOLD_ORE = 17,
  DIAMOND_ORE = 18,
  TNT = 19,
  MOSSY_STONE = 20,
  PINE_LOG = 21,
  PINE_LEAVES = 22,
}

export type SoundGroup =
  | 'grass'
  | 'stone'
  | 'wood'
  | 'sand'
  | 'glass'
  | 'snow'
  | 'metal';

export type ToolId = 'water_bucket' | 'lava_bucket' | 'tnt_charge' | 'sponge';

export type HotbarItem =
  | {
      kind: 'block';
      blockId: BlockId;
      label: string;
      icon: string;
      color: string;
    }
  | {
      kind: 'tool';
      toolId: ToolId;
      label: string;
      icon: string;
      color: string;
    };

export type QualityPreset = 'low' | 'medium' | 'high' | 'ultra';

export interface FluidReactionEvent {
  x: number;
  y: number;
  z: number;
  kind: 'obsidian' | 'basalt' | 'steam' | 'splash';
}

export interface RaycastHit {
  bx: number;
  by: number;
  bz: number;
  nx: number;
  ny: number;
  nz: number;
  blockId: BlockId;
  distance: number;
}

export interface FluidSample {
  water: number; // 0..1
  lava: number; // 0..1
  flowX: number; // -1..1
  flowY: number; // -1..1
  flowZ: number; // -1..1
  lavaTemp: number; // 0..1
}

export interface GameSettings {
  quality: QualityPreset;
  timeOfDay: number; // 0..24
  autoDayCycle: boolean;
  fluidSpeed: number; // 0.5 | 1 | 2
  audioEnabled: boolean;
  touchControls: boolean;
  sensitivity: number;
  raining: boolean;
}

export interface ChunkDeltaV1 {
  cx: number;
  cz: number;
  /** Encoded [localIdx, blockId] pairs for modified blocks */
  blocks: number[];
  /** Encoded [localIdx, water, lava, temp] tuples for modified fluids */
  fluids: number[];
}

export interface WorldSaveV1 {
  version: 1;
  savedAt: number;
  seed: number;
  player: {
    x: number;
    y: number;
    z: number;
    yaw: number;
    pitch: number;
    flying: boolean;
  };
  selectedSlot: number;
  hotbar: HotbarItem[];
  settings: GameSettings;
  chunks: ChunkDeltaV1[];
}

export interface InputState {
  forward: number; // -1..1
  strafe: number; // -1..1
  jump: boolean;
  sprint: boolean;
  crouch: boolean;
  breakHeld: boolean;
  useHeld: boolean;
  lookDeltaX: number;
  lookDeltaY: number;
}
