import { SoundGroup } from '../types';

/**
 * 100% Procedural WebAudio Sound Engine:
 * - Zero external audio files (instant load, zero 404s)
 * - Continuous spatial rushing water stream & deep volcanic lava rumble
 * - Boiling steam sizzle when water meets lava
 * - Material-specific block break/place & footsteps
 * - Splash & TNT shockwave explosion
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private waterGain: GainNode | null = null;
  private waterFilter: BiquadFilterNode | null = null;
  private lavaGain: GainNode | null = null;

  private enabled = true;
  private unlocked = false;
  private lastHissAt = 0;

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(enabled ? 0.55 : 0.0, this.ctx.currentTime, 0.06);
    }
  }

  unlock(): void {
    if (this.unlocked) {
      if (this.ctx?.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    try {
      const ctx = new AudioCtx();
      this.ctx = ctx;

      const master = ctx.createGain();
      master.gain.value = this.enabled ? 0.55 : 0.0;
      master.connect(ctx.destination);
      this.masterGain = master;

      // Generate 2 seconds of smooth pink/white noise buffer for reuse
      const sampleRate = ctx.sampleRate;
      const len = sampleRate * 2;
      const buf = ctx.createBuffer(1, len, sampleRate);
      const data = buf.getChannelData(0);
      let b0 = 0, b1 = 0, b2 = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.997 * b0 + white * 0.029;
        b1 = 0.985 * b1 + white * 0.032;
        b2 = 0.95 * b2 + white * 0.048;
        data[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + white * 0.14) * 0.85));
      }
      this.noiseBuffer = buf;

      // Ambient rushing water loop
      const waterSrc = ctx.createBufferSource();
      waterSrc.buffer = buf;
      waterSrc.loop = true;
      const wFilter = ctx.createBiquadFilter();
      wFilter.type = 'bandpass';
      wFilter.frequency.value = 820;
      wFilter.Q.value = 0.7;
      const wGain = ctx.createGain();
      wGain.gain.value = 0;
      waterSrc.connect(wFilter).connect(wGain).connect(master);
      waterSrc.start();
      this.waterFilter = wFilter;
      this.waterGain = wGain;

      // Ambient volcanic magma rumble loop
      const lavaSrc = ctx.createBufferSource();
      lavaSrc.buffer = buf;
      lavaSrc.loop = true;
      const lFilter = ctx.createBiquadFilter();
      lFilter.type = 'lowpass';
      lFilter.frequency.value = 145;
      lFilter.Q.value = 2.2;
      const lGain = ctx.createGain();
      lGain.gain.value = 0;
      lavaSrc.connect(lFilter).connect(lGain).connect(master);
      lavaSrc.start();
      this.lavaGain = lGain;

      this.unlocked = true;
      if (ctx.state === 'suspended') {
        void ctx.resume();
      }
    } catch {
      // AudioContext blocked or unsupported
    }
  }

  /**
   * Smoothly modulates continuous ambient water stream & volcanic rumble based on player proximity.
   */
  updateAmbience(waterIntensity: number, lavaIntensity: number, underwater: boolean, raining: boolean): void {
    if (!this.ctx || !this.waterGain || !this.waterFilter || !this.lavaGain) return;
    const now = this.ctx.currentTime;
    const rainBoost = raining ? 0.16 : 0;
    const targetWater = Math.min(0.45, waterIntensity * 0.36 + rainBoost + (underwater ? 0.18 : 0));
    const targetCutoff = underwater ? 260 : raining ? 1350 : 750 + waterIntensity * 600;
    this.waterGain.gain.setTargetAtTime(targetWater, now, 0.14);
    this.waterFilter.frequency.setTargetAtTime(targetCutoff, now, 0.14);

    const targetLava = Math.min(0.42, lavaIntensity * 0.4);
    this.lavaGain.gain.setTargetAtTime(targetLava, now, 0.18);
  }

  playBlock(group: SoundGroup, isBreak: boolean): void {
    if (!this.enabled || !this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    const pitchJitter = 0.88 + Math.random() * 0.24;
    let freq = 600;
    let dur = isBreak ? 0.14 : 0.1;

    switch (group) {
      case 'grass':
      case 'snow':
        filter.type = 'bandpass';
        freq = (isBreak ? 950 : 760) * pitchJitter;
        break;
      case 'sand':
        filter.type = 'highpass';
        freq = 1650 * pitchJitter;
        break;
      case 'wood':
        filter.type = 'bandpass';
        freq = (isBreak ? 420 : 340) * pitchJitter;
        filter.Q.value = 3.0;
        break;
      case 'glass':
        filter.type = 'highpass';
        freq = 2800 * pitchJitter;
        dur = 0.18;
        this.playTone(1450 * pitchJitter, 1880 * pitchJitter, 0.13, 0.12, 'triangle');
        break;
      case 'metal':
        filter.type = 'bandpass';
        freq = 1200 * pitchJitter;
        this.playTone(540 * pitchJitter, 420 * pitchJitter, 0.12, 0.1, 'sine');
        break;
      case 'stone':
      default:
        filter.type = 'lowpass';
        freq = (isBreak ? 680 : 520) * pitchJitter;
        break;
    }

    filter.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(isBreak ? 0.28 : 0.22, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);

    src.connect(filter).connect(gain).connect(this.masterGain);
    src.start(now, Math.random() * 1.2, dur);
  }

  playFootstep(group: SoundGroup): void {
    if (!this.enabled || !this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = (group === 'stone' ? 520 : group === 'sand' ? 1400 : 820) * (0.9 + Math.random() * 0.2);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
    src.connect(filter).connect(gain).connect(this.masterGain);
    src.start(now, Math.random() * 1.4, 0.08);
  }

  playSplash(): void {
    if (!this.enabled || !this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1100, now);
    filter.frequency.exponentialRampToValueAtTime(340, now + 0.28);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.32, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
    src.connect(filter).connect(gain).connect(this.masterGain);
    src.start(now, Math.random(), 0.32);
  }

  playSteamHiss(): void {
    if (!this.enabled || !this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const nowMs = performance.now();
    if (nowMs - this.lastHissAt < 110) return; // Rate-limit rapid chain solidifications
    this.lastHissAt = nowMs;

    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.setValueAtTime(2400 + Math.random() * 800, now);
    filter.frequency.exponentialRampToValueAtTime(900, now + 0.38);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.28, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.4);
    src.connect(filter).connect(gain).connect(this.masterGain);
    src.start(now, Math.random() * 0.9, 0.42);
  }

  playExplosion(): void {
    if (!this.enabled || !this.ctx || !this.masterGain || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    // Deep sub-bass boom
    this.playTone(135, 28, 0.55, 0.48, 'sine');

    // Filtered noise blast wave
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1100, now);
    filter.frequency.exponentialRampToValueAtTime(95, now + 0.65);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.5, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.68);
    src.connect(filter).connect(gain).connect(this.masterGain);
    src.start(now, 0, 0.7);
  }

  private playTone(
    f0: number,
    f1: number,
    dur: number,
    vol: number,
    type: OscillatorType
  ): void {
    if (!this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(f0, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, f1), now + dur);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(vol, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
    osc.connect(gain).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  dispose(): void {
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
