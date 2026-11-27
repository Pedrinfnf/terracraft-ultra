import { GameSettings, HotbarItem, QualityPreset, WorldSaveV1 } from '../types';
import { DEFAULT_HOTBAR } from './Blocks';

export const SAVE_STORAGE_KEY = 'terracraft_ultra_save_v1';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function getDefaultSettings(isTouchDevice = false): GameSettings {
  return {
    quality: isTouchDevice ? 'medium' : 'high',
    timeOfDay: 10.2,
    autoDayCycle: true,
    fluidSpeed: 1,
    audioEnabled: true,
    touchControls: isTouchDevice,
    sensitivity: 1.0,
    raining: false,
  };
}

export class SaveManager {
  private readonly storage: StorageLike | null;

  constructor(storage?: StorageLike | null) {
    if (storage !== undefined) {
      this.storage = storage;
    } else if (typeof window !== 'undefined' && window.localStorage) {
      this.storage = window.localStorage;
    } else {
      this.storage = null;
    }
  }

  save(data: WorldSaveV1): { ok: boolean; error?: string } {
    if (!this.storage) return { ok: false, error: 'Storage indisponível neste ambiente.' };
    try {
      const json = JSON.stringify(data);
      this.storage.setItem(SAVE_STORAGE_KEY, json);
      return { ok: true };
    } catch (err) {
      // Fallback: if storage quota exceeded due to huge fluid deltas, persist blocks + settings without fluid deltas
      try {
        const trimmed: WorldSaveV1 = {
          ...data,
          chunks: data.chunks.map((c) => ({
            cx: c.cx,
            cz: c.cz,
            blocks: c.blocks,
            fluids: [],
          })),
        };
        this.storage.setItem(SAVE_STORAGE_KEY, JSON.stringify(trimmed));
        return { ok: true, error: 'Salvo em modo compacto (cota de armazenamento reduzida).' };
      } catch (innerErr) {
        return {
          ok: false,
          error: innerErr instanceof Error ? innerErr.message : String(err),
        };
      }
    }
  }

  load(isTouchDevice = false): WorldSaveV1 | null {
    if (!this.storage) return null;
    try {
      const raw = this.storage.getItem(SAVE_STORAGE_KEY);
      if (!raw) return null;
      const parsed: unknown = JSON.parse(raw);
      return validateSave(parsed, isTouchDevice);
    } catch {
      return null;
    }
  }

  clear(): void {
    try {
      this.storage?.removeItem(SAVE_STORAGE_KEY);
    } catch {
      // Ignore storage access failures during reset
    }
  }
}

function validateSave(raw: unknown, isTouchDevice: boolean): WorldSaveV1 | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (obj.version !== 1) return null;
  if (typeof obj.seed !== 'number' || !Number.isFinite(obj.seed)) return null;

  const p = obj.player as Record<string, unknown> | undefined;
  if (
    !p ||
    typeof p.x !== 'number' ||
    typeof p.y !== 'number' ||
    typeof p.z !== 'number' ||
    !Number.isFinite(p.x) ||
    !Number.isFinite(p.y) ||
    !Number.isFinite(p.z)
  ) {
    return null;
  }

  const defaults = getDefaultSettings(isTouchDevice);
  const rawSettings = (obj.settings ?? {}) as Record<string, unknown>;
  const validQualities: QualityPreset[] = ['low', 'medium', 'high', 'ultra'];
  const quality = validQualities.includes(rawSettings.quality as QualityPreset)
    ? (rawSettings.quality as QualityPreset)
    : defaults.quality;

  const settings: GameSettings = {
    quality,
    timeOfDay:
      typeof rawSettings.timeOfDay === 'number' && Number.isFinite(rawSettings.timeOfDay)
        ? ((rawSettings.timeOfDay % 24) + 24) % 24
        : defaults.timeOfDay,
    autoDayCycle:
      typeof rawSettings.autoDayCycle === 'boolean'
        ? rawSettings.autoDayCycle
        : defaults.autoDayCycle,
    fluidSpeed:
      typeof rawSettings.fluidSpeed === 'number' &&
      rawSettings.fluidSpeed >= 0.25 &&
      rawSettings.fluidSpeed <= 4
        ? rawSettings.fluidSpeed
        : defaults.fluidSpeed,
    audioEnabled:
      typeof rawSettings.audioEnabled === 'boolean'
        ? rawSettings.audioEnabled
        : defaults.audioEnabled,
    touchControls:
      typeof rawSettings.touchControls === 'boolean'
        ? rawSettings.touchControls
        : defaults.touchControls,
    sensitivity:
      typeof rawSettings.sensitivity === 'number' &&
      rawSettings.sensitivity >= 0.2 &&
      rawSettings.sensitivity <= 3.5
        ? rawSettings.sensitivity
        : defaults.sensitivity,
    raining: typeof rawSettings.raining === 'boolean' ? rawSettings.raining : false,
  };

  const hotbar: HotbarItem[] =
    Array.isArray(obj.hotbar) && obj.hotbar.length === 9
      ? (obj.hotbar as HotbarItem[])
      : DEFAULT_HOTBAR.slice();

  const chunks = Array.isArray(obj.chunks)
    ? obj.chunks.filter(
        (c): c is WorldSaveV1['chunks'][number] =>
          !!c &&
          typeof c === 'object' &&
          typeof (c as Record<string, unknown>).cx === 'number' &&
          typeof (c as Record<string, unknown>).cz === 'number' &&
          Array.isArray((c as Record<string, unknown>).blocks) &&
          Array.isArray((c as Record<string, unknown>).fluids)
      )
    : [];

  return {
    version: 1,
    savedAt: typeof obj.savedAt === 'number' ? obj.savedAt : Date.now(),
    seed: obj.seed | 0,
    player: {
      x: p.x,
      y: p.y,
      z: p.z,
      yaw: typeof p.yaw === 'number' && Number.isFinite(p.yaw) ? p.yaw : 0,
      pitch: typeof p.pitch === 'number' && Number.isFinite(p.pitch) ? p.pitch : 0,
      flying: typeof p.flying === 'boolean' ? p.flying : false,
    },
    selectedSlot:
      typeof obj.selectedSlot === 'number' && obj.selectedSlot >= 0 && obj.selectedSlot < 9
        ? obj.selectedSlot | 0
        : 0,
    hotbar,
    settings,
    chunks,
  };
}
