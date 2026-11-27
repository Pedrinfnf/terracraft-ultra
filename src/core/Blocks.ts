import { BlockId, HotbarItem, SoundGroup } from '../types';

export interface BlockDef {
  id: BlockId;
  name: string;
  solid: boolean;
  opaque: boolean;
  transparent: boolean;
  emissive: number;
  soundGroup: SoundGroup;
  tiles: {
    top: number;
    side: number;
    bottom: number;
  };
  previewColor: string;
  icon: string;
}

/**
 * Tile indices inside our 8x4 procedural PBR texture atlas (32 slots, 128x128 each).
 */
export const TILE = {
  GRASS_TOP: 0,
  GRASS_SIDE: 1,
  DIRT: 2,
  STONE: 3,
  COBBLESTONE: 4,
  SAND: 5,
  SNOW: 6,
  OAK_LOG_SIDE: 7,
  OAK_LOG_TOP: 8,
  OAK_LEAVES: 9,
  OAK_PLANKS: 10,
  BASALT_SIDE: 11,
  BASALT_TOP: 12,
  OBSIDIAN: 13,
  MAGMA_ROCK: 14,
  GLASS: 15,
  GLOWSTONE: 16,
  BRICK: 17,
  IRON_ORE: 18,
  GOLD_ORE: 19,
  DIAMOND_ORE: 20,
  TNT_SIDE: 21,
  TNT_TOP: 22,
  MOSSY_STONE: 23,
  PINE_LOG_SIDE: 24,
  PINE_LEAVES: 25,
} as const;

export const ATLAS_COLS = 8;
export const ATLAS_ROWS = 4;

export const BLOCK_DEFS: Record<BlockId, BlockDef> = {
  [BlockId.AIR]: {
    id: BlockId.AIR,
    name: 'Ar',
    solid: false,
    opaque: false,
    transparent: true,
    emissive: 0,
    soundGroup: 'grass',
    tiles: { top: 0, side: 0, bottom: 0 },
    previewColor: 'transparent',
    icon: '⬜',
  },
  [BlockId.GRASS]: {
    id: BlockId.GRASS,
    name: 'Grama Realista',
    solid: true,
    opaque: true,
    transparent: false,
    emissive: 0,
    soundGroup: 'grass',
    tiles: { top: TILE.GRASS_TOP, side: TILE.GRASS_SIDE, bottom: TILE.DIRT },
    previewColor: '#4c8f3c',
    icon: '🌿',
  },
  [BlockId.DIRT]: {
    id: BlockId.DIRT,
    name: 'Terra Úmida',
    solid: true,
    opaque: true,
    transparent: false,
    emissive: 0,
    soundGroup: 'grass',
    tiles: { top: TILE.DIRT, side: TILE.DIRT, bottom: TILE.DIRT },
    previewColor: '#6d4c33',
    icon: '🟫',
  },
  [BlockId.STONE]: {
    id: BlockId.STONE,
    name: 'Granito / Pedra',
    solid: true,
    opaque: true,
    transparent: false,
    emissive: 0,
    soundGroup: 'stone',
    tiles: { top: TILE.STONE, side: TILE.STONE, bottom: TILE.STONE },
    previewColor: '#7a7e85',
    icon: '🪨',
  },
  [BlockId.COBBLESTONE]: {
    id: BlockId.COBBLESTONE,
    name: 'Pedregulho',
    solid: true,
    opaque: true,
    transparent: false,
    emissive: 0,
    soundGroup: 'stone',
    tiles: { top: TILE.COBBLESTONE, side: TILE.COBBLESTONE, bottom: TILE.COBBLESTONE },
    previewColor: '#696c72',
    icon: '🧱',
  },
  [BlockId.SAND]: {
    id: BlockId.SAND,
    name: 'Areia Dourada',
    solid: true,
    opaque: true,
    transparent: false,
    emissive: 0,
    soundGroup: 'sand',
    tiles: { top: TILE.SAND, side: TILE.SAND, bottom: TILE.SAND },
    previewColor: '#d9c58f',
    icon: '🏖️',
  },
  [BlockId.SNOW]: {
    id: BlockId.SNOW,
    name: 'Neve Alpina',
    solid: true,
    opaque: true,
    transparent: false,
    emissive: 0,
    soundGroup: 'snow',
    tiles: { top: TILE.SNOW, side: TILE.SNOW, bottom: TILE.SNOW },
    previewColor: '#e8f1f8',
    icon: '❄️',
  },
  [BlockId.OAK_LOG]: {
    id: BlockId.OAK_LOG,
    name: 'Tronco de Carvalho',
    solid: true,
    opaque: true,
    transparent: false,
    emissive: 0,
    soundGroup: 'wood',
    tiles: { top: TILE.OAK_LOG_TOP, side: TILE.OAK_LOG_SIDE, bottom: TILE.OAK_LOG_TOP },
    previewColor: '#6b4a2b',
    icon: '🪵',
  },
  [BlockId.OAK_LEAVES]: {
    id: BlockId.OAK_LEAVES,
    name: 'Folhas de Carvalho',
    solid: true,
    opaque: false,
    transparent: true,
    emissive: 0,
    soundGroup: 'grass',
    tiles: { top: TILE.OAK_LEAVES, side: TILE.OAK_LEAVES, bottom: TILE.OAK_LEAVES },
    previewColor: '#37722c',
    icon: '🍃',
  },
  [BlockId.OAK_PLANKS]: {
    id: BlockId.OAK_PLANKS,
    name: 'Tábuas de Carvalho',
    solid: true,
    opaque: true,
    transparent: false,
    emissive: 0,
    soundGroup: 'wood',
    tiles: { top: TILE.OAK_PLANKS, side: TILE.OAK_PLANKS, bottom: TILE.OAK_PLANKS },
    previewColor: '#a67c4e',
    icon: '🪜',
  },
  [BlockId.BASALT]: {
    id: BlockId.BASALT,
    name: 'Basalto Vulcânico',
    solid: true,
    opaque: true,
    transparent: false,
    emissive: 0,
    soundGroup: 'stone',
    tiles: { top: TILE.BASALT_TOP, side: TILE.BASALT_SIDE, bottom: TILE.BASALT_TOP },
    previewColor: '#37393f',
    icon: '🌑',
  },
  [BlockId.OBSIDIAN]: {
    id: BlockId.OBSIDIAN,
    name: 'Obsidiana Vítrea',
    solid: true,
    opaque: true,
    transparent: false,
    emissive: 0,
    soundGroup: 'glass',
    tiles: { top: TILE.OBSIDIAN, side: TILE.OBSIDIAN, bottom: TILE.OBSIDIAN },
    previewColor: '#1d142c',
    icon: '🔮',
  },
  [BlockId.MAGMA_ROCK]: {
    id: BlockId.MAGMA_ROCK,
    name: 'Rocha de Magma',
    solid: true,
    opaque: true,
    transparent: false,
    emissive: 0.9,
    soundGroup: 'stone',
    tiles: { top: TILE.MAGMA_ROCK, side: TILE.MAGMA_ROCK, bottom: TILE.MAGMA_ROCK },
    previewColor: '#c44612',
    icon: '🔥',
  },
  [BlockId.GLASS]: {
    id: BlockId.GLASS,
    name: 'Vidro Temperado',
    solid: true,
    opaque: false,
    transparent: true,
    emissive: 0,
    soundGroup: 'glass',
    tiles: { top: TILE.GLASS, side: TILE.GLASS, bottom: TILE.GLASS },
    previewColor: '#9adbf0',
    icon: '🪟',
  },
  [BlockId.GLOWSTONE]: {
    id: BlockId.GLOWSTONE,
    name: 'Pedra Luminosa',
    solid: true,
    opaque: true,
    transparent: false,
    emissive: 1.0,
    soundGroup: 'glass',
    tiles: { top: TILE.GLOWSTONE, side: TILE.GLOWSTONE, bottom: TILE.GLOWSTONE },
    previewColor: '#f5cd64',
    icon: '💡',
  },
  [BlockId.BRICK]: {
    id: BlockId.BRICK,
    name: 'Tijolos Cerâmicos',
    solid: true,
    opaque: true,
    transparent: false,
    emissive: 0,
    soundGroup: 'stone',
    tiles: { top: TILE.BRICK, side: TILE.BRICK, bottom: TILE.BRICK },
    previewColor: '#9c4b39',
    icon: '🧱',
  },
  [BlockId.IRON_ORE]: {
    id: BlockId.IRON_ORE,
    name: 'Minério de Ferro',
    solid: true,
    opaque: true,
    transparent: false,
    emissive: 0,
    soundGroup: 'metal',
    tiles: { top: TILE.IRON_ORE, side: TILE.IRON_ORE, bottom: TILE.IRON_ORE },
    previewColor: '#b59985',
    icon: '⛏️',
  },
  [BlockId.GOLD_ORE]: {
    id: BlockId.GOLD_ORE,
    name: 'Minério de Ouro',
    solid: true,
    opaque: true,
    transparent: false,
    emissive: 0.15,
    soundGroup: 'metal',
    tiles: { top: TILE.GOLD_ORE, side: TILE.GOLD_ORE, bottom: TILE.GOLD_ORE },
    previewColor: '#e0b93f',
    icon: '🪙',
  },
  [BlockId.DIAMOND_ORE]: {
    id: BlockId.DIAMOND_ORE,
    name: 'Minério de Diamante',
    solid: true,
    opaque: true,
    transparent: false,
    emissive: 0.25,
    soundGroup: 'metal',
    tiles: { top: TILE.DIAMOND_ORE, side: TILE.DIAMOND_ORE, bottom: TILE.DIAMOND_ORE },
    previewColor: '#48dce8',
    icon: '💎',
  },
  [BlockId.TNT]: {
    id: BlockId.TNT,
    name: 'TNT Explosivo',
    solid: true,
    opaque: true,
    transparent: false,
    emissive: 0,
    soundGroup: 'wood',
    tiles: { top: TILE.TNT_TOP, side: TILE.TNT_SIDE, bottom: TILE.TNT_TOP },
    previewColor: '#c9362c',
    icon: '🧨',
  },
  [BlockId.MOSSY_STONE]: {
    id: BlockId.MOSSY_STONE,
    name: 'Pedra com Musgo',
    solid: true,
    opaque: true,
    transparent: false,
    emissive: 0,
    soundGroup: 'stone',
    tiles: { top: TILE.MOSSY_STONE, side: TILE.MOSSY_STONE, bottom: TILE.STONE },
    previewColor: '#567554',
    icon: '🪴',
  },
  [BlockId.PINE_LOG]: {
    id: BlockId.PINE_LOG,
    name: 'Tronco de Pinheiro',
    solid: true,
    opaque: true,
    transparent: false,
    emissive: 0,
    soundGroup: 'wood',
    tiles: { top: TILE.OAK_LOG_TOP, side: TILE.PINE_LOG_SIDE, bottom: TILE.OAK_LOG_TOP },
    previewColor: '#4a3220',
    icon: '🌲',
  },
  [BlockId.PINE_LEAVES]: {
    id: BlockId.PINE_LEAVES,
    name: 'Folhas de Pinheiro',
    solid: true,
    opaque: false,
    transparent: true,
    emissive: 0,
    soundGroup: 'grass',
    tiles: { top: TILE.PINE_LEAVES, side: TILE.PINE_LEAVES, bottom: TILE.PINE_LEAVES },
    previewColor: '#235232',
    icon: '🌲',
  },
};

export function isBlockSolid(id: BlockId): boolean {
  return BLOCK_DEFS[id]?.solid ?? false;
}

export function isBlockOpaque(id: BlockId): boolean {
  return BLOCK_DEFS[id]?.opaque ?? false;
}

export function getBlockDef(id: BlockId): BlockDef {
  return BLOCK_DEFS[id] ?? BLOCK_DEFS[BlockId.AIR];
}

export const DEFAULT_HOTBAR: HotbarItem[] = [
  { kind: 'tool', toolId: 'water_bucket', label: 'Água', icon: '💧', color: '#1ea3e8' },
  { kind: 'tool', toolId: 'lava_bucket', label: 'Lava', icon: '🌋', color: '#ff5514' },
  { kind: 'tool', toolId: 'tnt_charge', label: 'Dinamite', icon: '🧨', color: '#dc3528' },
  { kind: 'tool', toolId: 'sponge', label: 'Drenar', icon: '🧽', color: '#e6c547' },
  { kind: 'block', blockId: BlockId.GRASS, label: 'Grama', icon: '🌿', color: '#4c8f3c' },
  { kind: 'block', blockId: BlockId.STONE, label: 'Pedra', icon: '🪨', color: '#7a7e85' },
  { kind: 'block', blockId: BlockId.BASALT, label: 'Basalto', icon: '🌑', color: '#37393f' },
  { kind: 'block', blockId: BlockId.OAK_PLANKS, label: 'Madeira', icon: '🪜', color: '#a67c4e' },
  { kind: 'block', blockId: BlockId.GLASS, label: 'Vidro', icon: '🪟', color: '#9adbf0' },
];

export const PALETTE_ITEMS: HotbarItem[] = [
  { kind: 'tool', toolId: 'water_bucket', label: 'Balde de Água', icon: '💧', color: '#1ea3e8' },
  { kind: 'tool', toolId: 'lava_bucket', label: 'Balde de Lava', icon: '🌋', color: '#ff5514' },
  { kind: 'tool', toolId: 'tnt_charge', label: 'Explodir Cratera', icon: '🧨', color: '#dc3528' },
  { kind: 'tool', toolId: 'sponge', label: 'Esponja Drenante', icon: '🧽', color: '#e6c547' },
  ...Object.values(BLOCK_DEFS)
    .filter((b) => b.id !== BlockId.AIR)
    .map(
      (b): HotbarItem => ({
        kind: 'block',
        blockId: b.id,
        label: b.name,
        icon: b.icon,
        color: b.previewColor,
      })
    ),
];
