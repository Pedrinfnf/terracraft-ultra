import './ui/styles.css';
import * as THREE from 'three';
import { DEFAULT_HOTBAR, getBlockDef, isBlockSolid } from './core/Blocks';
import { getDefaultSettings, SaveManager } from './core/SaveManager';
import { World, worldToChunk } from './core/World';
import { SPAWN_POINT } from './core/WorldGen';
import { AudioEngine } from './gameplay/AudioEngine';
import { InputManager } from './gameplay/InputManager';
import { PlayerController } from './gameplay/PlayerController';
import { GameRenderer } from './rendering/Renderer';
import { BlockId, CHUNK_HEIGHT, GameSettings, HotbarItem, RaycastHit } from './types';
import { HUDController } from './ui/HUD';

const isLikelyTouchDevice =
  typeof window !== 'undefined' &&
  ('ontouchstart' in window || navigator.maxTouchPoints > 0);

class TerraCraftApp {
  private readonly saveManager = new SaveManager();
  private readonly audio = new AudioEngine();
  private readonly player = new PlayerController();
  private readonly renderer: GameRenderer;
  private readonly hud: HUDController;
  private readonly input: InputManager;

  private world: World;
  private settings: GameSettings;
  private hotbar: HotbarItem[] = DEFAULT_HOTBAR.slice();
  private selectedSlot = 0;

  private rafId: number | null = null;
  private lastFrameTime = performance.now();
  private elapsed = 0;
  private fluidAccum = 0;
  private holdBreakCooldown = 0;
  private holdUseCooldown = 0;
  private statsTimer = 0;
  private autoSaveTimer = 0;
  private ambientScanTimer = 0;
  private rainFluidTimer = 0;
  private fpsSmooth = 60;
  private currentHit: RaycastHit | null = null;
  private running = false;

  private readonly tmpEye = new THREE.Vector3();
  private readonly tmpDir = new THREE.Vector3();

  private readonly onResizeBound: () => void;
  private readonly onBeforeUnloadBound: () => void;

  constructor() {
    const canvas = document.getElementById('game-canvas') as HTMLCanvasElement | null;
    if (!canvas) {
      throw new Error('Canvas #game-canvas não encontrado no DOM.');
    }

    const existingSave = this.saveManager.load(isLikelyTouchDevice);
    this.settings = existingSave ? existingSave.settings : getDefaultSettings(isLikelyTouchDevice);
    this.hotbar = existingSave ? existingSave.hotbar : DEFAULT_HOTBAR.slice();
    this.selectedSlot = existingSave ? existingSave.selectedSlot : 0;

    this.world = new World(existingSave ? existingSave.seed : 202604);
    this.renderer = new GameRenderer(canvas, this.settings.quality);
    this.audio.setEnabled(this.settings.audioEnabled);

    this.hud = new HUDController({
      onPlay: (fresh) => this.startSession(fresh),
      onResume: () => this.input.requestPointerLock(),
      onSelectSlot: (idx) => this.selectSlot(idx),
      onEquipItem: (item) => {
        this.hotbar[this.selectedSlot] = item;
        this.hud.renderHotbar(this.hotbar, this.selectedSlot);
        this.hud.showToast(`Equipado: ${item.icon} ${item.label}`);
      },
      onUpdateSettings: (patch) => this.applySettings(patch),
      onToggleRain: () => this.applySettings({ raining: !this.settings.raining }),
      onAdvanceTime: () => this.applySettings({ timeOfDay: (this.settings.timeOfDay + 3) % 24 }),
      onSaveWorld: () => this.persistWorld(true),
      onSpawnFlood: () => this.triggerFluidDemo('water'),
      onSpawnEruption: () => this.triggerFluidDemo('lava'),
      onTeleportVista: () => {
        this.resetPlayerToVista();
        this.hud.showToast('🏔️ Teleportado para o Mirante do Vale!');
      },
      onNewWorld: () => this.rebuildWorld(Math.floor(Math.random() * 900000) + 10000, true),
      onModalStateChange: (open) => this.input.setModalOpen(open),
    });

    this.input = new InputManager(
      canvas,
      {
        onSelectSlot: (idx) => {
          if (idx === -1) this.selectSlot((this.selectedSlot + 1) % 9);
          else if (idx === -2) this.selectSlot((this.selectedSlot + 8) % 9);
          else this.selectSlot(idx);
        },
        onToggleFly: () => {
          this.player.flying = !this.player.flying;
          this.player.velocity.y = 0;
          this.hud.showToast(this.player.flying ? '🕊️ Modo Voo Ativado' : '🥾 Modo Caminhada');
        },
        onTogglePalette: () => this.hud.togglePalette(),
        onToggleMenu: () => this.hud.toggleSettings(),
        onToggleRain: () => this.applySettings({ raining: !this.settings.raining }),
        onAdvanceTime: () => this.applySettings({ timeOfDay: (this.settings.timeOfDay + 3) % 24 }),
        onPrimaryAction: () => this.performPrimaryAction(),
        onSecondaryAction: () => this.performSecondaryAction(),
        onFirstGesture: () => this.audio.unlock(),
      },
      this.settings.touchControls
    );

    this.hud.renderHotbar(this.hotbar, this.selectedSlot);
    this.hud.syncSettings(this.settings);

    if (existingSave) {
      this.world.loadDeltas(existingSave.chunks);
      this.player.position.set(existingSave.player.x, existingSave.player.y, existingSave.player.z);
      this.player.yaw = existingSave.player.yaw;
      this.player.pitch = existingSave.player.pitch;
      this.player.flying = existingSave.player.flying;
    } else {
      this.resetPlayerToVista();
    }

    this.onResizeBound = () => this.renderer.resize();
    this.onBeforeUnloadBound = () => {
      if (this.running) this.persistWorld(false);
    };
    window.addEventListener('resize', this.onResizeBound);
    window.addEventListener('beforeunload', this.onBeforeUnloadBound);

    void this.bootstrapInitialWorld(Boolean(existingSave));
  }

  private resetPlayerToVista(): void {
    const surface = this.world.gen.getSurfaceHeight(Math.floor(SPAWN_POINT.x), Math.floor(SPAWN_POINT.z)).height;
    this.player.position.set(SPAWN_POINT.x, Math.max(SPAWN_POINT.y, surface + 1.5), SPAWN_POINT.z);
    this.player.velocity.set(0, 0, 0);
    this.player.yaw = 0.04; // Facing North (-Z) straight toward waterfall & volcano!
    this.player.pitch = -0.22;
    this.player.flying = false;
  }

  private async bootstrapInitialWorld(hasExistingSave: boolean): Promise<void> {
    const r = Math.min(3, this.renderer.getQualityConfig().renderRadius);
    const pcx = worldToChunk(this.player.position.x);
    const pcz = worldToChunk(this.player.position.z);

    const coords: Array<[number, number]> = [];
    for (let dz = -r; dz <= r; dz++) {
      for (let dx = -r; dx <= r; dx++) {
        coords.push([pcx + dx, pcz + dz]);
      }
    }
    coords.sort((a, b) => Math.hypot(a[0] - pcx, a[1] - pcz) - Math.hypot(b[0] - pcx, b[1] - pcz));

    // Generate terrain chunks smoothly yielding to UI so the loading bar animates fluidly
    for (let i = 0; i < coords.length; i++) {
      const [cx, cz] = coords[i];
      this.world.ensureChunk(cx, cz);
      if (i % 6 === 5 || i === coords.length - 1) {
        this.hud.setLoadingProgress(
          0.12 + (i / coords.length) * 0.45,
          `Esculpindo terreno, lago alpino e vulcão (${i + 1}/${coords.length})...`
        );
        await nextMicroFrame();
      }
    }

    // Pre-simulate 20 fluid physics ticks so waterfall & volcanic lava river are already flowing on frame 1!
    this.hud.setLoadingProgress(0.66, 'Estabilizando física de água, cachoeira e magma...');
    await nextMicroFrame();
    for (let t = 0; t < 20; t++) {
      this.world.fluidEngine.step(this.world, { maxCellsPerTick: 3200, enableEvaporation: true });
    }
    this.world.fluidEngine.drainReactions();

    // Mesh initial chunks so the live 3D background renders behind the title screen!
    for (let i = 0; i < coords.length; i++) {
      const [cx, cz] = coords[i];
      const chunk = this.world.getChunk(cx, cz);
      if (chunk) {
        this.renderer.rebuildChunkSolid(this.world, chunk);
        this.renderer.rebuildChunkFluid(this.world, chunk);
      }
      if (i % 6 === 5 || i === coords.length - 1) {
        this.hud.setLoadingProgress(
          0.7 + (i / coords.length) * 0.28,
          `Compilando malhas PBR e superfícies fluidas (${i + 1}/${coords.length})...`
        );
        await nextMicroFrame();
      }
    }

    this.hud.setLoadingProgress(1, 'Pronto!');
    this.hud.markReady(hasExistingSave);

    // Start live render loop right away (scenic live backdrop on title screen!)
    this.running = true;
    this.lastFrameTime = performance.now();
    this.loop(this.lastFrameTime);
  }

  private startSession(freshWorld: boolean): void {
    this.audio.unlock();
    if (freshWorld) {
      this.saveManager.clear();
      const newSeed = Math.floor(Math.random() * 900000) + 10000;
      void this.rebuildWorld(newSeed, true);
      return;
    }
    this.hud.enterGame(this.settings.touchControls);
    this.input.requestPointerLock();
    this.hud.showToast('💧 Quebre a represa à esquerda ou misture água com o vulcão à direita!', 4200);
  }

  private async rebuildWorld(seed: number, enterImmediately: boolean): Promise<void> {
    this.saveManager.clear();
    this.renderer.clearAllChunks();
    this.world = new World(seed);
    this.resetPlayerToVista();

    const r = Math.min(3, this.renderer.getQualityConfig().renderRadius);
    const pcx = worldToChunk(this.player.position.x);
    const pcz = worldToChunk(this.player.position.z);

    for (let dz = -r; dz <= r; dz++) {
      for (let dx = -r; dx <= r; dx++) {
        this.world.ensureChunk(pcx + dx, pcz + dz);
      }
    }
    for (let t = 0; t < 20; t++) {
      this.world.fluidEngine.step(this.world, { maxCellsPerTick: 3200 });
    }
    this.world.fluidEngine.drainReactions();

    for (const chunk of this.world.chunks.values()) {
      this.renderer.rebuildChunkSolid(this.world, chunk);
      this.renderer.rebuildChunkFluid(this.world, chunk);
    }

    if (enterImmediately) {
      this.hud.enterGame(this.settings.touchControls);
      this.input.requestPointerLock();
      this.hud.showToast(`🌱 Novo mundo gerado (Seed ${seed})!`);
    }
  }

  private selectSlot(idx: number): void {
    this.selectedSlot = Math.max(0, Math.min(8, idx));
    this.hud.renderHotbar(this.hotbar, this.selectedSlot);
    const item = this.hotbar[this.selectedSlot];
    this.hud.showToast(`${item.icon} ${item.label}`, 1200);
  }

  private applySettings(patch: Partial<GameSettings>): void {
    this.settings = { ...this.settings, ...patch };
    if (patch.quality) {
      this.renderer.applyQuality(patch.quality);
    }
    if (patch.audioEnabled !== undefined) {
      this.audio.setEnabled(patch.audioEnabled);
    }
    if (patch.touchControls !== undefined) {
      this.input.setTouchEnabled(patch.touchControls);
    }
    this.hud.syncSettings(this.settings);
  }

  private persistWorld(showFeedback: boolean): void {
    const res = this.saveManager.save({
      version: 1,
      savedAt: Date.now(),
      seed: this.world.seed,
      player: {
        x: this.player.position.x,
        y: this.player.position.y,
        z: this.player.position.z,
        yaw: this.player.yaw,
        pitch: this.player.pitch,
        flying: this.player.flying,
      },
      selectedSlot: this.selectedSlot,
      hotbar: this.hotbar,
      settings: this.settings,
      chunks: this.world.exportDeltas(),
    });
    if (showFeedback) {
      if (res.ok) {
        this.hud.showToast(res.error ? `💾 ${res.error}` : '💾 Mundo salvo localmente!');
      } else {
        this.hud.showToast(`⚠️ Erro ao salvar: ${res.error ?? 'armazenamento cheio'}`);
      }
    }
  }

  private performPrimaryAction(): void {
    if (this.hud.isAnyModalOpen) return;
    const item = this.hotbar[this.selectedSlot];
    const hit = this.currentHit;

    // Sponge tool or Water/Lava bucket scoop with primary click
    if (item.kind === 'tool' && item.toolId === 'sponge') {
      const tx = hit ? hit.bx + hit.nx : Math.floor(this.player.position.x);
      const ty = hit ? hit.by + hit.ny : Math.floor(this.player.position.y + 1);
      const tz = hit ? hit.bz + hit.nz : Math.floor(this.player.position.z);
      const drained = this.world.drainFluidsInRadius(tx, ty, tz, 2);
      if (drained > 0) {
        this.audio.playSplash();
        this.renderer.particles.spawnSplash(tx, ty, tz, 10);
      }
      return;
    }

    if (!hit) return;
    if (hit.by <= 0) return; // Unbreakable bedrock base

    // Breaking a TNT block triggers an instant realistic crater blast!
    if (hit.blockId === BlockId.TNT) {
      this.explodeAt(hit.bx, hit.by, hit.bz);
      return;
    }

    const def = getBlockDef(hit.blockId);
    this.world.setBlock(hit.bx, hit.by, hit.bz, BlockId.AIR, true);
    this.renderer.particles.spawnBlockDebris(hit.bx, hit.by, hit.bz, def.previewColor, 14);
    this.audio.playBlock(def.soundGroup, true);
  }

  private performSecondaryAction(): void {
    if (this.hud.isAnyModalOpen) return;
    const item = this.hotbar[this.selectedSlot];
    const hit = this.currentHit;

    if (item.kind === 'tool') {
      if (item.toolId === 'tnt_charge') {
        if (!hit) return;
        this.explodeAt(hit.bx, hit.by, hit.bz);
        return;
      }

      if (item.toolId === 'sponge') {
        const tx = hit ? hit.bx + hit.nx : Math.floor(this.player.position.x);
        const ty = hit ? hit.by + hit.ny : Math.floor(this.player.position.y + 1);
        const tz = hit ? hit.bz + hit.nz : Math.floor(this.player.position.z);
        const drained = this.world.drainFluidsInRadius(tx, ty, tz, 3);
        if (drained > 0) {
          this.audio.playSplash();
          this.renderer.particles.spawnSplash(tx, ty, tz, 14);
          this.hud.showToast('🧽 Fluido drenado!', 1200);
        }
        return;
      }

      // Water Bucket or Lava Bucket: pours a continuous physical volume surge!
      let tx: number;
      let ty: number;
      let tz: number;
      if (hit) {
        tx = hit.bx + hit.nx;
        ty = hit.by + hit.ny;
        tz = hit.bz + hit.nz;
      } else {
        this.player.getEyePosition(this.tmpEye);
        this.player.getForwardVector(this.tmpDir);
        tx = Math.floor(this.tmpEye.x + this.tmpDir.x * 3.5);
        ty = Math.floor(this.tmpEye.y + this.tmpDir.y * 3.5);
        tz = Math.floor(this.tmpEye.z + this.tmpDir.z * 3.5);
      }

      if (ty < 1 || ty >= CHUNK_HEIGHT - 1 || isBlockSolid(this.world.getBlock(tx, ty, tz))) return;

      if (item.toolId === 'water_bucket') {
        this.world.addWater(tx, ty, tz, 245, true);
        this.renderer.particles.spawnSplash(tx, ty, tz, 8);
        this.audio.playSplash();
      } else if (item.toolId === 'lava_bucket') {
        this.world.addLava(tx, ty, tz, 245, 255, true);
        this.renderer.particles.spawnEmber(tx, ty, tz, 8);
        this.audio.playBlock('stone', false);
      }
      return;
    }

    // Standard block placement
    if (!hit) return;
    const px = hit.bx + hit.nx;
    const py = hit.by + hit.ny;
    const pz = hit.bz + hit.nz;
    if (py < 1 || py >= CHUNK_HEIGHT - 1) return;
    if (this.player.overlapsBlock(px, py, pz)) return;

    this.world.setBlock(px, py, pz, item.blockId, true);
    this.audio.playBlock(getBlockDef(item.blockId).soundGroup, false);
  }

  private explodeAt(bx: number, by: number, bz: number): void {
    const blasted = this.world.detonateCrater(bx, by, bz, 3.6);
    this.audio.playExplosion();
    this.renderer.particles.spawnExplosion(bx, by, bz);
    for (let i = 0; i < Math.min(8, blasted.length); i++) {
      const b = blasted[i];
      this.renderer.particles.spawnBlockDebris(b.x, b.y, b.z, getBlockDef(b.blockId).previewColor, 4);
    }
    this.hud.showToast('💥 Cratera detonada!', 1400);
  }

  private triggerFluidDemo(kind: 'water' | 'lava'): void {
    const hit = this.currentHit;
    this.player.getEyePosition(this.tmpEye);
    this.player.getForwardVector(this.tmpDir);

    const tx = hit ? hit.bx + hit.nx : Math.floor(this.tmpEye.x + this.tmpDir.x * 5);
    const ty = hit ? hit.by + hit.ny + 2 : Math.floor(this.tmpEye.y + 2);
    const tz = hit ? hit.bz + hit.nz : Math.floor(this.tmpEye.z + this.tmpDir.z * 5);

    this.world.spawnFluidBurst(tx, ty, tz, kind, 2);
    if (kind === 'water') {
      this.audio.playSplash();
      this.renderer.particles.spawnSplash(tx, ty, tz, 26);
      this.hud.showToast("🌊 Onda d'água lançada!");
    } else {
      this.audio.playExplosion();
      this.renderer.particles.spawnEmber(tx, ty, tz, 30);
      this.hud.showToast('🌋 Erupção de magma lançada!');
    }
  }

  private streamChunksAroundPlayer(): void {
    const radius = this.renderer.getQualityConfig().renderRadius;
    const pcx = worldToChunk(this.player.position.x);
    const pcz = worldToChunk(this.player.position.z);

    // Load at most 1 new chunk per frame to prevent stutter
    let loadedThisFrame = 0;
    outer: for (let ring = 0; ring <= radius; ring++) {
      for (let dz = -ring; dz <= ring; dz++) {
        for (let dx = -ring; dx <= ring; dx++) {
          if (Math.abs(dx) !== ring && Math.abs(dz) !== ring) continue;
          const cx = pcx + dx;
          const cz = pcz + dz;
          if (!this.world.getChunk(cx, cz)) {
            this.world.ensureChunk(cx, cz);
            loadedThisFrame++;
            if (loadedThisFrame >= 1) break outer;
          }
        }
      }
    }

    // Unload distant chunks and free GPU memory strictly
    const unloadDist = radius + 2;
    for (const chunk of Array.from(this.world.chunks.values())) {
      if (Math.abs(chunk.cx - pcx) > unloadDist || Math.abs(chunk.cz - pcz) > unloadDist) {
        this.world.unloadChunk(chunk.cx, chunk.cz);
        this.renderer.removeChunkMeshes(chunk.key);
      }
    }

    // Prioritize rebuilding dirty chunks closest to the player
    const dirtySolids: Array<{ chunk: ReturnType<World['ensureChunk']>; d2: number }> = [];
    const dirtyFluids: Array<{ chunk: ReturnType<World['ensureChunk']>; d2: number }> = [];

    for (const chunk of this.world.chunks.values()) {
      const dx = chunk.cx - pcx;
      const dz = chunk.cz - pcz;
      const d2 = dx * dx + dz * dz;
      if (chunk.dirtySolid) dirtySolids.push({ chunk, d2 });
      if (chunk.dirtyFluid) dirtyFluids.push({ chunk, d2 });
    }

    dirtySolids.sort((a, b) => a.d2 - b.d2);
    dirtyFluids.sort((a, b) => a.d2 - b.d2);

    const maxSolidRebuilds = 3;
    for (let i = 0; i < Math.min(maxSolidRebuilds, dirtySolids.length); i++) {
      this.renderer.rebuildChunkSolid(this.world, dirtySolids[i].chunk);
    }

    const maxFluidRebuilds = 6;
    for (let i = 0; i < Math.min(maxFluidRebuilds, dirtyFluids.length); i++) {
      this.renderer.rebuildChunkFluid(this.world, dirtyFluids[i].chunk);
    }
  }

  private processFluidReactions(): void {
    const reactions = this.world.fluidEngine.drainReactions();
    for (let i = 0; i < reactions.length; i++) {
      const ev = reactions[i];
      if (ev.kind === 'steam') {
        this.renderer.particles.spawnSteam(ev.x, ev.y, ev.z, 9);
        this.audio.playSteamHiss();
      } else if (ev.kind === 'obsidian' || ev.kind === 'basalt') {
        this.renderer.particles.spawnSteam(ev.x, ev.y, ev.z, 12);
        this.renderer.particles.spawnEmber(ev.x, ev.y, ev.z, 7);
        this.audio.playSteamHiss();
      } else if (ev.kind === 'splash') {
        this.renderer.particles.spawnSplash(ev.x, ev.y, ev.z, 5);
      }
    }
  }

  private sampleAmbientAudioAndEmbers(): void {
    const px = Math.floor(this.player.position.x);
    const py = Math.floor(this.player.position.y);
    const pz = Math.floor(this.player.position.z);

    let waterScore = 0;
    let lavaScore = 0;

    for (let dy = -6; dy <= 6; dy += 2) {
      const y = py + dy;
      if (y < 1 || y >= CHUNK_HEIGHT - 1) continue;
      for (let dz = -10; dz <= 10; dz += 2) {
        for (let dx = -10; dx <= 10; dx += 2) {
          const x = px + dx;
          const z = pz + dz;
          if (!this.world.isChunkLoadedAt(x, z)) continue;
          const w = this.world.getWater(x, y, z);
          if (w > 20) {
            const d = Math.max(1.5, Math.hypot(dx, dy, dz));
            waterScore += (w / 255) / d;
          }
          const l = this.world.getLava(x, y, z);
          if (l > 20) {
            const d = Math.max(1.5, Math.hypot(dx, dy, dz));
            lavaScore += (l / 255) / d;
            // Ambient glowing ember sparks drifting off active molten lava pools!
            if (Math.random() < 0.045) {
              this.renderer.particles.spawnEmber(x, y, z, 1);
            }
          }
        }
      }
    }

    this.audio.updateAmbience(
      Math.min(1, waterScore * 0.14),
      Math.min(1, lavaScore * 0.2),
      this.player.eyeImmersion === 'water',
      this.settings.raining
    );
  }

  private loop = (now: number): void => {
    if (!this.running) return;
    this.rafId = window.requestAnimationFrame(this.loop);

    const rawDt = (now - this.lastFrameTime) / 1000;
    this.lastFrameTime = now;
    const dt = Math.min(0.05, Math.max(0.001, rawDt));
    this.elapsed += dt;
    this.fpsSmooth = this.fpsSmooth * 0.9 + (1 / dt) * 0.1;

    // Gentle day/night cycle progression (full 24h cycle ~ 14 minutes)
    if (this.settings.autoDayCycle) {
      this.settings.timeOfDay = (this.settings.timeOfDay + dt * 0.028) % 24;
    }

    const modalOpen = this.hud.isAnyModalOpen;
    const input = this.input.consumeState();

    if (!modalOpen) {
      const pEvents = this.player.update(
        dt,
        input,
        this.world,
        this.renderer.camera,
        this.settings.sensitivity
      );
      if (pEvents.splashed) {
        this.audio.playSplash();
        this.renderer.particles.spawnSplash(
          this.player.position.x - 0.5,
          this.player.position.y,
          this.player.position.z - 0.5,
          14
        );
      }
      if (pEvents.steppedSound) {
        this.audio.playFootstep(pEvents.steppedSound);
      }

      // Raycast target block
      this.player.getEyePosition(this.tmpEye);
      this.player.getForwardVector(this.tmpDir);
      this.currentHit = this.world.raycast(
        this.tmpEye.x,
        this.tmpEye.y,
        this.tmpEye.z,
        this.tmpDir.x,
        this.tmpDir.y,
        this.tmpDir.z,
        8.5
      );
      this.renderer.updateTargetBox(this.currentHit);
      this.hud.updateTargetChip(this.currentHit, this.hotbar[this.selectedSlot]);

      // Continuous hold-to-break & hold-to-pour fluids
      if (input.breakHeld) {
        this.holdBreakCooldown -= dt;
        if (this.holdBreakCooldown <= 0) {
          this.performPrimaryAction();
          this.holdBreakCooldown = 0.23;
        }
      } else {
        this.holdBreakCooldown = 0.23;
      }

      if (input.useHeld) {
        const cur = this.hotbar[this.selectedSlot];
        const isFluidTool =
          cur.kind === 'tool' && (cur.toolId === 'water_bucket' || cur.toolId === 'lava_bucket' || cur.toolId === 'sponge');
        this.holdUseCooldown -= dt;
        if (this.holdUseCooldown <= 0) {
          this.performSecondaryAction();
          this.holdUseCooldown = isFluidTool ? 0.13 : 0.24;
        }
      } else {
        this.holdUseCooldown = 0.2;
      }
    } else {
      // Gentle scenic camera sway while title screen or pause menu is open
      const sway = Math.sin(this.elapsed * 0.22) * 0.08;
      this.renderer.camera.position.set(
        this.player.position.x,
        this.player.position.y + 1.54,
        this.player.position.z
      );
      this.renderer.camera.rotation.order = 'YXZ';
      this.renderer.camera.rotation.y = this.player.yaw + sway;
      this.renderer.camera.rotation.x = this.player.pitch;
      this.renderer.updateTargetBox(null);
    }

    // Fixed-timestep continuous-volume fluid physics (20 Hz scaled by fluidSpeed)
    const stepInterval = 0.05 / Math.max(0.25, this.settings.fluidSpeed);
    this.fluidAccum = Math.min(this.fluidAccum + dt, stepInterval * 3);
    const fluidBudget = this.renderer.getQualityConfig().fluidBudget;
    while (this.fluidAccum >= stepInterval) {
      this.world.fluidEngine.step(this.world, {
        maxCellsPerTick: fluidBudget,
        enableEvaporation: true,
        trackModifications: !modalOpen,
      });
      this.fluidAccum -= stepInterval;
    }
    this.processFluidReactions();

    // Dynamic rain storm: visual rain streaks + real surface water accumulation!
    if (this.settings.raining) {
      this.renderer.particles.spawnRainAround(this.player.position, 14);
      this.rainFluidTimer += dt;
      if (this.rainFluidTimer >= 0.45) {
        this.rainFluidTimer = 0;
        this.world.applyRainTick(this.player.position.x, this.player.position.z, 10);
      }
    }

    // Stream chunks & rebuild dirty solid/fluid meshes
    this.streamChunksAroundPlayer();

    // Update atmospheric sky, shadows, lava lights & immersion effects
    this.renderer.sky.update(
      dt,
      this.elapsed,
      this.settings.timeOfDay,
      this.settings.raining,
      this.player.position,
      this.world,
      this.renderer.fluidUniforms,
      this.renderer.fog
    );
    this.renderer.applyImmersionFog(this.player.eyeImmersion);
    this.hud.setImmersion(this.player.eyeImmersion);

    this.renderer.particles.update(dt);

    // Ambient soundscape + volcano embers scan (~4 Hz)
    this.ambientScanTimer += dt;
    if (this.ambientScanTimer >= 0.25) {
      this.ambientScanTimer = 0;
      this.sampleAmbientAudioAndEmbers();
    }

    // HUD telemetry refresh (~5 Hz)
    this.statsTimer += dt;
    if (this.statsTimer >= 0.2) {
      this.statsTimer = 0;
      this.hud.updateStats(
        this.fpsSmooth,
        this.player.position.x,
        this.player.position.y,
        this.player.position.z,
        this.world.fluidEngine.activeCount,
        this.settings.timeOfDay,
        this.player.flying
      );
    }

    // Periodic autosave every 45s while actively playing
    if (!modalOpen) {
      this.autoSaveTimer += dt;
      if (this.autoSaveTimer >= 45) {
        this.autoSaveTimer = 0;
        this.persistWorld(false);
      }
    }

    this.renderer.render();
  };

  dispose(): void {
    this.running = false;
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    window.removeEventListener('resize', this.onResizeBound);
    window.removeEventListener('beforeunload', this.onBeforeUnloadBound);
    this.input.dispose();
    this.hud.dispose();
    this.audio.dispose();
    this.renderer.dispose();
  }
}

function nextMicroFrame(): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, 16));
}

// Bootstrap cleanly once DOM is ready
const app = new TerraCraftApp();
if (import.meta.hot) {
  import.meta.hot.dispose(() => app.dispose());
}
