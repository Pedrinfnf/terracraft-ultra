import { InputState } from '../types';

export interface InputCallbacks {
  onSelectSlot: (slot: number) => void;
  onToggleFly: () => void;
  onTogglePalette: () => void;
  onToggleMenu: () => void;
  onToggleRain: () => void;
  onAdvanceTime: () => void;
  onPrimaryAction: () => void;
  onSecondaryAction: () => void;
  onFirstGesture: () => void;
}

/**
 * Unified Desktop (PointerLock + Keyboard/Mouse) & Mobile Multi-Touch Input Controller.
 * Tracks individual pointer IDs so walking (left thumbstick), looking (right screen drag),
 * and tapping action buttons simultaneously never conflict or get stuck.
 */
export class InputManager {
  private readonly canvas: HTMLCanvasElement;
  private readonly callbacks: InputCallbacks;
  private readonly keys = new Set<string>();

  private pointerLocked = false;
  private modalOpen = true;
  private touchEnabled = false;

  // Mouse & touch look deltas accumulated between frames
  private lookDX = 0;
  private lookDY = 0;

  // Action holds
  private mouseLeftDown = false;
  private mouseRightDown = false;
  private touchBreakDown = false;
  private touchPlaceDown = false;
  private touchJumpDown = false;

  // Virtual joystick state
  private joyPointerId: number | null = null;
  private joyOriginX = 0;
  private joyOriginY = 0;
  private joyX = 0;
  private joyY = 0;
  private joyKnobEl: HTMLElement | null = null;

  // Right-side touch-drag camera look state
  private lookPointerId: number | null = null;
  private lastLookX = 0;
  private lastLookY = 0;

  // Double-tap Space to toggle fly
  private lastJumpTapAt = 0;

  private readonly cleanups: Array<() => void> = [];

  constructor(canvas: HTMLCanvasElement, callbacks: InputCallbacks, initialTouch: boolean) {
    this.canvas = canvas;
    this.callbacks = callbacks;
    this.touchEnabled = initialTouch;
    this.joyKnobEl = document.getElementById('joystick-knob');

    this.bindDesktopEvents();
    this.bindTouchEvents();
  }

  get isPointerLocked(): boolean {
    return this.pointerLocked;
  }

  setModalOpen(open: boolean): void {
    this.modalOpen = open;
    if (open) {
      this.resetHeldState();
      if (document.pointerLockElement === this.canvas) {
        document.exitPointerLock?.();
      }
    }
  }

  setTouchEnabled(enabled: boolean): void {
    this.touchEnabled = enabled;
    const touchEl = document.getElementById('touch-controls');
    if (touchEl) {
      touchEl.classList.toggle('hidden', !enabled || this.modalOpen);
    }
  }

  requestPointerLock(): void {
    if (this.touchEnabled || this.modalOpen) return;
    try {
      this.canvas.requestPointerLock?.();
    } catch {
      // Mobile browsers may not support Pointer Lock
    }
  }

  consumeState(): InputState {
    let forward = 0;
    let strafe = 0;

    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) forward += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) forward -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) strafe += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) strafe -= 1;

    // Blend virtual joystick input
    if (Math.abs(this.joyY) > 0.08) forward -= this.joyY;
    if (Math.abs(this.joyX) > 0.08) strafe += this.joyX;

    const autoTouchSprint = this.joyY < -0.82;

    const state: InputState = {
      forward: Math.max(-1, Math.min(1, forward)),
      strafe: Math.max(-1, Math.min(1, strafe)),
      jump: this.keys.has('Space') || this.touchJumpDown,
      sprint: this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || autoTouchSprint,
      crouch: this.keys.has('KeyC') || this.keys.has('ControlLeft'),
      breakHeld: this.mouseLeftDown || this.touchBreakDown,
      useHeld: this.mouseRightDown || this.touchPlaceDown,
      lookDeltaX: this.lookDX,
      lookDeltaY: this.lookDY,
    };

    this.lookDX = 0;
    this.lookDY = 0;
    return state;
  }

  private resetHeldState(): void {
    this.keys.clear();
    this.mouseLeftDown = false;
    this.mouseRightDown = false;
    this.touchBreakDown = false;
    this.touchPlaceDown = false;
    this.touchJumpDown = false;
    this.joyPointerId = null;
    this.lookPointerId = null;
    this.joyX = 0;
    this.joyY = 0;
    this.updateKnobVisual(0, 0);
  }

  private addListener<K extends keyof WindowEventMap>(
    target: Window,
    type: K,
    handler: (ev: WindowEventMap[K]) => void,
    options?: AddEventListenerOptions
  ): void;
  private addListener<K extends keyof DocumentEventMap>(
    target: Document,
    type: K,
    handler: (ev: DocumentEventMap[K]) => void,
    options?: AddEventListenerOptions
  ): void;
  private addListener<K extends keyof HTMLElementEventMap>(
    target: HTMLElement,
    type: K,
    handler: (ev: HTMLElementEventMap[K]) => void,
    options?: AddEventListenerOptions
  ): void;
  private addListener(
    target: EventTarget,
    type: string,
    handler: EventListener,
    options?: AddEventListenerOptions
  ): void {
    target.addEventListener(type, handler, options);
    this.cleanups.push(() => target.removeEventListener(type, handler, options));
  }

  private bindDesktopEvents(): void {
    this.addListener(document, 'pointerlockchange', () => {
      this.pointerLocked = document.pointerLockElement === this.canvas;
      if (!this.pointerLocked) {
        this.mouseLeftDown = false;
        this.mouseRightDown = false;
      }
    });

    this.addListener(window, 'blur', () => {
      this.resetHeldState();
    });

    this.addListener(window, 'keydown', (e: KeyboardEvent) => {
      this.callbacks.onFirstGesture();

      if (e.code === 'Escape') {
        if (!this.pointerLocked) {
          this.callbacks.onToggleMenu();
        }
        return;
      }

      if (e.code === 'KeyE') {
        e.preventDefault();
        this.callbacks.onTogglePalette();
        return;
      }

      if (this.modalOpen) return;

      if (e.code.startsWith('Digit') && e.code.length === 6) {
        const num = Number(e.code[5]);
        if (num >= 1 && num <= 9) {
          this.callbacks.onSelectSlot(num - 1);
          return;
        }
      }

      if (e.code === 'KeyF' && !e.repeat) {
        this.callbacks.onToggleFly();
        return;
      }
      if (e.code === 'KeyR' && !e.repeat) {
        this.callbacks.onToggleRain();
        return;
      }
      if (e.code === 'KeyT' && !e.repeat) {
        this.callbacks.onAdvanceTime();
        return;
      }
      if (e.code === 'Space' && !e.repeat) {
        const now = performance.now();
        if (now - this.lastJumpTapAt < 280) {
          this.callbacks.onToggleFly();
          this.lastJumpTapAt = 0;
        } else {
          this.lastJumpTapAt = now;
        }
      }

      this.keys.add(e.code);
    });

    this.addListener(window, 'keyup', (e: KeyboardEvent) => {
      this.keys.delete(e.code);
    });

    this.addListener(window, 'mousemove', (e: MouseEvent) => {
      if (this.modalOpen || !this.pointerLocked) return;
      this.lookDX += e.movementX * 0.0022;
      this.lookDY += e.movementY * 0.0022;
    });

    this.addListener(this.canvas, 'mousedown', (e: MouseEvent) => {
      if (this.modalOpen) return;
      this.callbacks.onFirstGesture();
      if (!this.pointerLocked && !this.touchEnabled) {
        this.requestPointerLock();
        return;
      }
      if (e.button === 0) {
        this.mouseLeftDown = true;
        this.callbacks.onPrimaryAction();
      } else if (e.button === 2) {
        this.mouseRightDown = true;
        this.callbacks.onSecondaryAction();
      }
    });

    this.addListener(window, 'mouseup', (e: MouseEvent) => {
      if (e.button === 0) this.mouseLeftDown = false;
      if (e.button === 2) this.mouseRightDown = false;
    });

    this.addListener(this.canvas, 'contextmenu', (e: MouseEvent) => {
      e.preventDefault();
    });

    this.addListener(
      window,
      'wheel',
      (e: WheelEvent) => {
        if (this.modalOpen) return;
        const delta = Math.sign(e.deltaY);
        if (delta !== 0) {
          this.callbacks.onSelectSlot(delta > 0 ? -1 : -2); // -1 = next, -2 = prev
        }
      },
      { passive: true }
    );
  }

  private bindTouchEvents(): void {
    const joyZone = document.getElementById('joystick-zone');
    const maxRadius = 46;

    if (joyZone) {
      this.addListener(
        joyZone,
        'pointerdown',
        (e: PointerEvent) => {
          if (this.modalOpen || this.joyPointerId !== null) return;
          e.preventDefault();
          this.callbacks.onFirstGesture();
          this.joyPointerId = e.pointerId;
          joyZone.setPointerCapture?.(e.pointerId);
          const rect = joyZone.getBoundingClientRect();
          this.joyOriginX = rect.left + rect.width * 0.5;
          this.joyOriginY = rect.top + rect.height * 0.5;
          this.updateJoystick(e.clientX, e.clientY, maxRadius);
        },
        { passive: false }
      );

      this.addListener(
        joyZone,
        'pointermove',
        (e: PointerEvent) => {
          if (e.pointerId !== this.joyPointerId) return;
          e.preventDefault();
          this.updateJoystick(e.clientX, e.clientY, maxRadius);
        },
        { passive: false }
      );

      const endJoy = (e: PointerEvent) => {
        if (e.pointerId !== this.joyPointerId) return;
        this.joyPointerId = null;
        this.joyX = 0;
        this.joyY = 0;
        this.updateKnobVisual(0, 0);
      };
      this.addListener(joyZone, 'pointerup', endJoy);
      this.addListener(joyZone, 'pointercancel', endJoy);
    }

    // Touch drag directly on canvas rotates camera smoothly
    this.addListener(
      this.canvas,
      'pointerdown',
      (e: PointerEvent) => {
        if (e.pointerType !== 'touch' || this.modalOpen) return;
        this.callbacks.onFirstGesture();
        if (this.lookPointerId === null) {
          this.lookPointerId = e.pointerId;
          this.lastLookX = e.clientX;
          this.lastLookY = e.clientY;
          this.canvas.setPointerCapture?.(e.pointerId);
        }
      },
      { passive: true }
    );

    this.addListener(
      this.canvas,
      'pointermove',
      (e: PointerEvent) => {
        if (e.pointerType !== 'touch' || e.pointerId !== this.lookPointerId || this.modalOpen) return;
        const dx = e.clientX - this.lastLookX;
        const dy = e.clientY - this.lastLookY;
        this.lastLookX = e.clientX;
        this.lastLookY = e.clientY;
        this.lookDX += dx * 0.0052;
        this.lookDY += dy * 0.0046;
      },
      { passive: true }
    );

    const endLook = (e: PointerEvent) => {
      if (e.pointerId === this.lookPointerId) {
        this.lookPointerId = null;
      }
    };
    this.addListener(this.canvas, 'pointerup', endLook);
    this.addListener(this.canvas, 'pointercancel', endLook);

    // Touch action buttons
    const bindHoldBtn = (
      id: string,
      onDown: () => void,
      onUp: () => void
    ) => {
      const el = document.getElementById(id);
      if (!el) return;
      this.addListener(
        el,
        'pointerdown',
        (e: PointerEvent) => {
          e.preventDefault();
          e.stopPropagation();
          this.callbacks.onFirstGesture();
          el.classList.add('active');
          onDown();
        },
        { passive: false }
      );
      const release = (e: PointerEvent) => {
        e.preventDefault();
        el.classList.remove('active');
        onUp();
      };
      this.addListener(el, 'pointerup', release, { passive: false });
      this.addListener(el, 'pointercancel', release, { passive: false });
      this.addListener(el, 'pointerleave', release, { passive: false });
    };

    bindHoldBtn(
      'touch-break',
      () => {
        this.touchBreakDown = true;
        this.callbacks.onPrimaryAction();
      },
      () => {
        this.touchBreakDown = false;
      }
    );

    bindHoldBtn(
      'touch-place',
      () => {
        this.touchPlaceDown = true;
        this.callbacks.onSecondaryAction();
      },
      () => {
        this.touchPlaceDown = false;
      }
    );

    bindHoldBtn(
      'touch-jump',
      () => {
        this.touchJumpDown = true;
      },
      () => {
        this.touchJumpDown = false;
      }
    );

    const flyBtn = document.getElementById('touch-fly');
    if (flyBtn) {
      this.addListener(
        flyBtn,
        'pointerdown',
        (e: PointerEvent) => {
          e.preventDefault();
          e.stopPropagation();
          this.callbacks.onFirstGesture();
          this.callbacks.onToggleFly();
        },
        { passive: false }
      );
    }
  }

  private updateJoystick(clientX: number, clientY: number, maxRadius: number): void {
    const dx = clientX - this.joyOriginX;
    const dy = clientY - this.joyOriginY;
    const dist = Math.hypot(dx, dy);
    const clamped = Math.min(dist, maxRadius);
    const angle = Math.atan2(dy, dx);
    const kx = Math.cos(angle) * clamped;
    const ky = Math.sin(angle) * clamped;
    this.joyX = kx / maxRadius;
    this.joyY = ky / maxRadius;
    this.updateKnobVisual(kx, ky);
  }

  private updateKnobVisual(kx: number, ky: number): void {
    if (this.joyKnobEl) {
      this.joyKnobEl.style.transform = `translate(${kx.toFixed(1)}px, ${ky.toFixed(1)}px)`;
    }
  }

  dispose(): void {
    for (let i = 0; i < this.cleanups.length; i++) {
      this.cleanups[i]();
    }
    this.cleanups.length = 0;
  }
}
