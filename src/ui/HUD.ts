import { getBlockDef, PALETTE_ITEMS } from '../core/Blocks';
import { GameSettings, HotbarItem, QualityPreset, RaycastHit } from '../types';

export interface HUDCallbacks {
  onPlay: (freshWorld: boolean) => void;
  onResume: () => void;
  onSelectSlot: (idx: number) => void;
  onEquipItem: (item: HotbarItem) => void;
  onUpdateSettings: (patch: Partial<GameSettings>) => void;
  onToggleRain: () => void;
  onAdvanceTime: () => void;
  onSaveWorld: () => void;
  onSpawnFlood: () => void;
  onSpawnEruption: () => void;
  onTeleportVista: () => void;
  onNewWorld: () => void;
  onModalStateChange: (anyOpen: boolean) => void;
}

export class HUDController {
  private readonly cb: HUDCallbacks;

  private readonly titleScreen = document.getElementById('title-screen')!;
  private readonly loadingStatus = document.getElementById('loading-status')!;
  private readonly loadingFill = document.getElementById('loading-fill')!;
  private readonly loadingText = document.getElementById('loading-text')!;
  private readonly startButtons = document.getElementById('start-buttons')!;

  private readonly hudTop = document.getElementById('hud-top')!;
  private readonly crosshair = document.getElementById('crosshair')!;
  private readonly hotbarEl = document.getElementById('hotbar')!;
  private readonly touchControls = document.getElementById('touch-controls')!;
  private readonly immersionEl = document.getElementById('immersion-overlay')!;
  private readonly toastEl = document.getElementById('toast-banner')!;
  private readonly targetChip = document.getElementById('target-chip')!;

  private readonly statFps = document.getElementById('stat-fps')!;
  private readonly statCoords = document.getElementById('stat-coords')!;
  private readonly statFluid = document.getElementById('stat-fluid')!;
  private readonly statTime = document.getElementById('stat-time')!;
  private readonly btnWeather = document.getElementById('btn-weather')!;

  private readonly paletteModal = document.getElementById('palette-modal')!;
  private readonly paletteGrid = document.getElementById('palette-grid')!;
  private readonly settingsModal = document.getElementById('settings-modal')!;

  private readonly optQuality = document.getElementById('opt-quality') as HTMLSelectElement;
  private readonly optTime = document.getElementById('opt-time') as HTMLInputElement;
  private readonly optTimeLabel = document.getElementById('opt-time-label')!;
  private readonly optDayCycle = document.getElementById('opt-daycycle') as HTMLInputElement;
  private readonly optFluidSpeed = document.getElementById('opt-fluid-speed') as HTMLSelectElement;
  private readonly optAudio = document.getElementById('opt-audio') as HTMLInputElement;
  private readonly optTouch = document.getElementById('opt-touch') as HTMLInputElement;
  private readonly optSens = document.getElementById('opt-sens') as HTMLInputElement;

  private toastTimer: number | null = null;
  private inGame = false;
  private paletteOpen = false;
  private settingsOpen = false;

  constructor(cb: HUDCallbacks) {
    this.cb = cb;
    this.buildPaletteGrid();
    this.bindEvents();
  }

  get isAnyModalOpen(): boolean {
    return !this.inGame || this.paletteOpen || this.settingsOpen;
  }

  setLoadingProgress(ratio: number, text: string): void {
    this.loadingFill.style.width = `${Math.max(5, Math.min(100, Math.round(ratio * 100)))}%`;
    this.loadingText.textContent = text;
  }

  markReady(hasExistingSave: boolean): void {
    this.loadingStatus.classList.add('hidden');
    this.startButtons.classList.remove('hidden');
    const playBtn = document.getElementById('btn-play');
    if (playBtn) {
      playBtn.textContent = hasExistingSave ? '▶️ Continuar Mundo Salvo' : '🚀 Entrar no Mundo';
    }
  }

  enterGame(touchEnabled: boolean): void {
    this.inGame = true;
    this.paletteOpen = false;
    this.settingsOpen = false;
    this.titleScreen.classList.add('hidden');
    this.paletteModal.classList.add('hidden');
    this.settingsModal.classList.add('hidden');
    this.hudTop.classList.remove('hidden');
    this.crosshair.classList.remove('hidden');
    this.hotbarEl.classList.remove('hidden');
    this.touchControls.classList.toggle('hidden', !touchEnabled);
    this.cb.onModalStateChange(false);
  }

  togglePalette(): void {
    if (!this.inGame) return;
    this.settingsOpen = false;
    this.settingsModal.classList.add('hidden');
    this.paletteOpen = !this.paletteOpen;
    this.paletteModal.classList.toggle('hidden', !this.paletteOpen);
    this.syncModalVisibility();
  }

  toggleSettings(): void {
    if (!this.inGame) return;
    this.paletteOpen = false;
    this.paletteModal.classList.add('hidden');
    this.settingsOpen = !this.settingsOpen;
    this.settingsModal.classList.toggle('hidden', !this.settingsOpen);
    this.syncModalVisibility();
  }

  closeAllModals(): void {
    this.paletteOpen = false;
    this.settingsOpen = false;
    this.paletteModal.classList.add('hidden');
    this.settingsModal.classList.add('hidden');
    this.syncModalVisibility();
  }

  private syncModalVisibility(): void {
    const anyOpen = this.isAnyModalOpen;
    this.touchControls.classList.toggle('hidden', anyOpen || !this.optTouch.checked);
    this.cb.onModalStateChange(anyOpen);
  }

  renderHotbar(items: HotbarItem[], selectedIndex: number): void {
    this.hotbarEl.innerHTML = '';
    items.forEach((item, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `hotbar-slot${idx === selectedIndex ? ' selected' : ''}`;
      btn.title = `${idx + 1}: ${item.label}`;
      btn.innerHTML = `
        <span class="slot-num">${idx + 1}</span>
        <span class="slot-icon">${item.icon}</span>
        <span class="slot-label">${item.label}</span>
        <span class="slot-swatch" style="background:${item.color}"></span>
      `;
      btn.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        this.cb.onSelectSlot(idx);
      });
      this.hotbarEl.appendChild(btn);
    });
  }

  syncSettings(s: GameSettings): void {
    this.optQuality.value = s.quality;
    this.optTime.value = s.timeOfDay.toFixed(1);
    this.optTimeLabel.textContent = formatClock(s.timeOfDay);
    this.optDayCycle.checked = s.autoDayCycle;
    this.optFluidSpeed.value = String(s.fluidSpeed);
    this.optAudio.checked = s.audioEnabled;
    this.optTouch.checked = s.touchControls;
    this.optSens.value = s.sensitivity.toFixed(1);
    this.btnWeather.classList.toggle('active', s.raining);
    this.btnWeather.textContent = s.raining ? '⛈️ Chovendo' : '🌧️ Chuva';
    if (this.inGame && !this.isAnyModalOpen) {
      this.touchControls.classList.toggle('hidden', !s.touchControls);
    }
  }

  updateStats(
    fps: number,
    px: number,
    py: number,
    pz: number,
    activeFluids: number,
    timeOfDay: number,
    flying: boolean
  ): void {
    this.statFps.textContent = `${Math.round(fps)} FPS`;
    this.statCoords.textContent = `${Math.floor(px)}, ${Math.floor(py)}, ${Math.floor(pz)}${flying ? ' 🕊️' : ''}`;
    this.statFluid.textContent = `${activeFluids} fluidos`;
    const clock = formatClock(timeOfDay);
    this.statTime.textContent = clock;
    if (!this.settingsOpen) {
      this.optTime.value = timeOfDay.toFixed(1);
      this.optTimeLabel.textContent = clock;
    }
  }

  updateTargetChip(hit: RaycastHit | null, activeItem: HotbarItem): void {
    if (!this.inGame || this.isAnyModalOpen) {
      this.targetChip.classList.add('hidden');
      return;
    }
    if (hit) {
      const def = getBlockDef(hit.blockId);
      this.targetChip.textContent = `${activeItem.icon} ${activeItem.label}  •  Alvo: ${def.icon} ${def.name}`;
      this.targetChip.classList.remove('hidden');
    } else {
      this.targetChip.textContent = `${activeItem.icon} ${activeItem.label}`;
      this.targetChip.classList.remove('hidden');
    }
  }

  setImmersion(mode: 'none' | 'water' | 'lava'): void {
    this.immersionEl.classList.remove('water', 'lava', 'hidden');
    if (mode === 'none') {
      this.immersionEl.classList.add('hidden');
    } else {
      this.immersionEl.classList.add(mode);
    }
  }

  showToast(message: string, durationMs = 2400): void {
    this.toastEl.textContent = message;
    this.toastEl.classList.remove('hidden');
    if (this.toastTimer !== null) {
      window.clearTimeout(this.toastTimer);
    }
    this.toastTimer = window.setTimeout(() => {
      this.toastEl.classList.add('hidden');
      this.toastTimer = null;
    }, durationMs);
  }

  private buildPaletteGrid(): void {
    this.paletteGrid.innerHTML = '';
    for (const item of PALETTE_ITEMS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'palette-item';
      btn.innerHTML = `
        <div class="palette-swatch" style="background:${item.color}">${item.icon}</div>
        <span class="palette-name">${item.label}</span>
      `;
      btn.addEventListener('click', () => {
        this.cb.onEquipItem(item);
        this.closeAllModals();
      });
      this.paletteGrid.appendChild(btn);
    }
  }

  private bindEvents(): void {
    document.getElementById('btn-play')?.addEventListener('click', () => this.cb.onPlay(false));
    document.getElementById('btn-play-fresh')?.addEventListener('click', () => this.cb.onPlay(true));
    document.getElementById('btn-resume')?.addEventListener('click', () => {
      this.closeAllModals();
      this.cb.onResume();
    });

    document.getElementById('btn-close-palette')?.addEventListener('click', () => {
      this.closeAllModals();
      this.cb.onResume();
    });
    document.getElementById('btn-close-settings')?.addEventListener('click', () => {
      this.closeAllModals();
      this.cb.onResume();
    });

    this.btnWeather.addEventListener('click', () => this.cb.onToggleRain());
    document.getElementById('btn-time')?.addEventListener('click', () => this.cb.onAdvanceTime());
    document.getElementById('btn-palette')?.addEventListener('click', () => this.togglePalette());
    document.getElementById('btn-save')?.addEventListener('click', () => this.cb.onSaveWorld());
    document.getElementById('btn-menu')?.addEventListener('click', () => this.toggleSettings());

    this.optQuality.addEventListener('change', () => {
      this.cb.onUpdateSettings({ quality: this.optQuality.value as QualityPreset });
    });
    this.optTime.addEventListener('input', () => {
      const v = Number(this.optTime.value);
      this.optTimeLabel.textContent = formatClock(v);
      this.cb.onUpdateSettings({ timeOfDay: v });
    });
    this.optDayCycle.addEventListener('change', () => {
      this.cb.onUpdateSettings({ autoDayCycle: this.optDayCycle.checked });
    });
    this.optFluidSpeed.addEventListener('change', () => {
      this.cb.onUpdateSettings({ fluidSpeed: Number(this.optFluidSpeed.value) });
    });
    this.optAudio.addEventListener('change', () => {
      this.cb.onUpdateSettings({ audioEnabled: this.optAudio.checked });
    });
    this.optTouch.addEventListener('change', () => {
      this.cb.onUpdateSettings({ touchControls: this.optTouch.checked });
    });
    this.optSens.addEventListener('input', () => {
      this.cb.onUpdateSettings({ sensitivity: Number(this.optSens.value) });
    });

    document.getElementById('btn-spawn-flood')?.addEventListener('click', () => {
      this.closeAllModals();
      this.cb.onSpawnFlood();
      this.cb.onResume();
    });
    document.getElementById('btn-spawn-eruption')?.addEventListener('click', () => {
      this.closeAllModals();
      this.cb.onSpawnEruption();
      this.cb.onResume();
    });
    document.getElementById('btn-teleport-vista')?.addEventListener('click', () => {
      this.closeAllModals();
      this.cb.onTeleportVista();
      this.cb.onResume();
    });
    document.getElementById('btn-new-world')?.addEventListener('click', () => {
      this.closeAllModals();
      this.cb.onNewWorld();
    });
  }

  dispose(): void {
    if (this.toastTimer !== null) {
      window.clearTimeout(this.toastTimer);
    }
  }
}

function formatClock(hoursFloat: number): string {
  const norm = ((hoursFloat % 24) + 24) % 24;
  const h = Math.floor(norm);
  const m = Math.floor((norm - h) * 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}
