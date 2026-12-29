import { HorrorPacingState, PlayerSnapshot, RadarSize } from '../types';
import { BuiltLevel } from '../world/LevelBuilder';
import { RadarDisplay } from './RadarDisplay';

export interface TouchControlCallbacks {
  onJoystickMove: (right: number, forward: number) => void;
  onLookDelta: (dx: number, dy: number) => void;
  onToggleSprint: () => boolean;
  onToggleCrouch: () => boolean;
  onInteract: () => void;
  onCycleBeam: () => void;
  onUseBattery: () => void;
  onPause: () => void;
  onUserGesture?: () => void;
}

function bindMobileTap(el: HTMLElement | null, fn: () => void): void {
  if (!el) return;
  let handledByPointer = false;

  if (typeof window !== 'undefined' && 'PointerEvent' in window) {
    el.addEventListener('pointerdown', (e: PointerEvent) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      handledByPointer = true;
      fn();
    });
  } else {
    el.addEventListener(
      'touchstart',
      (e: TouchEvent) => {
        e.preventDefault();
        e.stopPropagation();
        handledByPointer = true;
        fn();
      },
      { passive: false }
    );
  }

  el.addEventListener('click', (e: MouseEvent) => {
    e.stopPropagation();
    if (handledByPointer) {
      handledByPointer = false;
      e.preventDefault();
      return;
    }
    // Preserve keyboard activation (Enter/Space on focused button has detail === 0)
    if (e.detail === 0) {
      e.preventDefault();
      fn();
    }
  });
}

export class HUD {
  private root: HTMLElement;
  private levelEl!: HTMLElement;
  private objEl!: HTMLElement;
  private pacingEl: HTMLElement | null = null;
  private batteryBar!: HTMLElement;
  private batteryText!: HTMLElement;
  private rangeText!: HTMLElement;
  private staminaBar!: HTMLElement;
  private healthEl!: HTMLElement;
  private promptEl!: HTMLElement;
  private subtitleEl!: HTMLElement;
  private scareFlashEl!: HTMLElement;
  private blackoutEl: HTMLElement | null = null;
  private lightFlashEl: HTMLElement | null = null;
  private radar: RadarDisplay | null = null;
  private pendingLevel: BuiltLevel | null = null;
  private radarEnabled = true;
  private radarSize: RadarSize = 'medium';

  private touchEnabled = false;
  private touchCallbacks: TouchControlCallbacks | null = null;
  private touchRootEl: HTMLElement | null = null;
  private touchUseBtn: HTMLButtonElement | null = null;
  private touchRunBtn: HTMLButtonElement | null = null;
  private touchCrouchBtn: HTMLButtonElement | null = null;
  private touchBeamBtn: HTMLButtonElement | null = null;
  private touchCellBtn: HTMLButtonElement | null = null;
  private touchPauseBtn: HTMLButtonElement | null = null;
  private joystickCleanup: (() => void) | null = null;

  private lastObjText = '';
  private lastBatteryPct = -1;
  private lastSpare = -1;
  private lastRangeLabel = '';
  private lastStaminaPct = -1;
  private lastHealth = -1;
  private lastPromptText: string | null = '__init__';
  private lastStanceText = '';
  private lastTouchRun = false;
  private lastTouchCrouch = false;

  private subtitleTimeout = 0;
  private isTestMode = false;

  constructor(root: HTMLElement) {
    this.root = root;
  }

  setTouchCallbacks(callbacks: TouchControlCallbacks): void {
    this.touchCallbacks = callbacks;
  }

  setTouchEnabled(enabled: boolean): void {
    if (this.touchEnabled === enabled && this.touchRootEl) {
      this.touchRootEl.classList.toggle('active', enabled);
      this.root.classList.toggle('has-touch-ui', enabled);
      return;
    }
    this.touchEnabled = enabled;
    this.root.classList.toggle('has-touch-ui', enabled);
    if (this.touchRootEl) {
      this.touchRootEl.classList.toggle('active', enabled);
    }
    if (!enabled) {
      this.touchCallbacks?.onJoystickMove(0, 0);
    }
  }

  isTouchEnabled(): boolean {
    return this.touchEnabled;
  }

  setRadarConfig(enabled: boolean, size: RadarSize): void {
    this.radarEnabled = enabled;
    this.radarSize = size;
    this.radar?.setConfig(enabled, size);
  }

  setRadarLevel(level: BuiltLevel): void {
    this.pendingLevel = level;
    this.radar?.setLevel(level);
  }

  mountInGame(
    levelName: string,
    isTestMode = false,
    isInspectSafeMode = false,
    inspectBadgeText?: string
  ): void {
    this.joystickCleanup?.();
    this.joystickCleanup = null;

    this.isTestMode = isTestMode;
    this.lastObjText = '';
    this.lastBatteryPct = -1;
    this.lastSpare = -1;
    this.lastRangeLabel = '';
    this.lastStaminaPct = -1;
    this.lastHealth = -1;
    this.lastPromptText = '__init__';
    this.lastStanceText = '';
    this.lastTouchRun = false;
    this.lastTouchCrouch = false;

    const badgeLabel = inspectBadgeText ?? 'TEMP INSPECT MODE • NO DEATH / NO JUMPSCARE';
    this.root.classList.toggle('has-touch-ui', this.touchEnabled);
    this.root.innerHTML = `
      <div class="vignette"></div>
      <div class="scare-flash" id="scare-flash"></div>
      <div class="crosshair"></div>

      <div class="${isTestMode ? 'panel hud-top-left' : 'hud-minimal-top'}">
        <div class="hud-level-title" id="hud-level">${levelName}</div>
        <div class="hud-objective" id="hud-objective">Junctions: 0 / 3</div>
        ${isTestMode ? '<div class="hud-pacing-tag" id="hud-pacing">EXPLORATION</div>' : ''}
        ${
          isInspectSafeMode
            ? `<div class="hud-inspect-badge" id="hud-inspect-badge">${badgeLabel}</div>`
            : ''
        }
      </div>

      <div class="hud-radar" id="hud-radar"></div>

      <div class="${isTestMode ? 'panel hud-bottom-left' : 'hud-minimal-bottom'}">
        <div class="bar-row">
          <div class="bar-label">
            <span>FLASHLIGHT${isTestMode ? ' (<span id="hud-range">BALANCED</span>)' : ' • <span id="hud-range">BALANCED</span>'}</span>
            <span id="hud-battery-text">100% • 1 SPARE</span>
          </div>
          <div class="bar-track">
            <div class="bar-fill battery" id="hud-battery-bar" style="width: 100%"></div>
          </div>
        </div>
        <div class="bar-row">
          <div class="bar-label">
            <span>STAMINA</span>
            ${isTestMode ? '<span id="hud-stance">STAND</span>' : ''}
          </div>
          <div class="bar-track">
            <div class="bar-fill stamina" id="hud-stamina-bar" style="width: 100%"></div>
          </div>
        </div>
        <div class="hud-health" id="hud-health"></div>
      </div>

      ${
        isTestMode
          ? `<div class="panel hud-controls">
        Move • Click/Drag Look<br/>
        Sprint • Crouch • Interact<br/>
        R Beam Range • B Battery • Pause
      </div>`
          : ''
      }

      <div class="touch-controls ${this.touchEnabled ? 'active' : ''}" id="touch-controls">
        <div class="touch-look-pad" id="touch-look-pad" aria-hidden="true"></div>
        <button class="touch-pause-btn" id="touch-pause-btn" type="button" aria-label="Pause Game">|| PAUSE</button>
        <div class="touch-joystick-pad" id="touch-joystick-pad" aria-label="Movement Joystick">
          <div class="touch-joystick-base" id="touch-joystick-base">
            <div class="touch-joystick-ring"></div>
            <div class="touch-joystick-knob" id="touch-joystick-knob"></div>
            <span class="touch-joystick-tag">MOVE</span>
          </div>
        </div>
        <div class="touch-actions" id="touch-actions">
          <button class="touch-btn touch-btn-use" id="touch-use-btn" type="button">USE</button>
          <button class="touch-btn" id="touch-run-btn" type="button">RUN</button>
          <button class="touch-btn" id="touch-crouch-btn" type="button">CROUCH</button>
          <button class="touch-btn" id="touch-beam-btn" type="button">BEAM</button>
          <button class="touch-btn" id="touch-cell-btn" type="button">CELL x1</button>
        </div>
      </div>

      <div class="prompt-banner" id="hud-prompt" style="display: none"></div>
      <div class="subtitle-banner" id="hud-subtitle" style="display: none"></div>
      <div class="hud-blackout" id="hud-blackout"></div>
      <div class="hud-lightflash" id="hud-lightflash"></div>
    `;

    this.levelEl = this.root.querySelector('#hud-level')!;
    this.objEl = this.root.querySelector('#hud-objective')!;
    this.pacingEl = this.root.querySelector('#hud-pacing');
    this.batteryBar = this.root.querySelector('#hud-battery-bar')!;
    this.batteryText = this.root.querySelector('#hud-battery-text')!;
    this.rangeText = this.root.querySelector('#hud-range')!;
    this.staminaBar = this.root.querySelector('#hud-stamina-bar')!;
    this.healthEl = this.root.querySelector('#hud-health')!;
    this.promptEl = this.root.querySelector('#hud-prompt')!;
    this.subtitleEl = this.root.querySelector('#hud-subtitle')!;
    this.scareFlashEl = this.root.querySelector('#scare-flash')!;
    this.blackoutEl = this.root.querySelector('#hud-blackout');
    this.lightFlashEl = this.root.querySelector('#hud-lightflash');

    this.touchRootEl = this.root.querySelector('#touch-controls');
    this.touchUseBtn = this.root.querySelector('#touch-use-btn');
    this.touchRunBtn = this.root.querySelector('#touch-run-btn');
    this.touchCrouchBtn = this.root.querySelector('#touch-crouch-btn');
    this.touchBeamBtn = this.root.querySelector('#touch-beam-btn');
    this.touchCellBtn = this.root.querySelector('#touch-cell-btn');
    this.touchPauseBtn = this.root.querySelector('#touch-pause-btn');

    this.setupTouchControls();

    const radarEl = this.root.querySelector('#hud-radar') as HTMLElement | null;
    if (radarEl) {
      this.radar = new RadarDisplay(radarEl);
      this.radar.setConfig(this.radarEnabled, this.radarSize);
      this.radar.setTestModeOffset(isTestMode);
      if (this.pendingLevel) {
        this.radar.setLevel(this.pendingLevel);
      }
    }
  }

  private setupTouchControls(): void {
    const joyPad = this.root.querySelector('#touch-joystick-pad') as HTMLElement | null;
    const joyBase = this.root.querySelector('#touch-joystick-base') as HTMLElement | null;
    const joyKnob = this.root.querySelector('#touch-joystick-knob') as HTMLElement | null;
    const lookPad = this.root.querySelector('#touch-look-pad') as HTMLElement | null;

    bindMobileTap(this.touchUseBtn, () => {
      this.touchCallbacks?.onUserGesture?.();
      this.touchCallbacks?.onInteract();
    });
    bindMobileTap(this.promptEl, () => {
      if (!this.touchEnabled) return;
      this.touchCallbacks?.onUserGesture?.();
      this.touchCallbacks?.onInteract();
    });
    bindMobileTap(this.touchRunBtn, () => {
      this.touchCallbacks?.onUserGesture?.();
      if (!this.touchCallbacks) return;
      const active = this.touchCallbacks.onToggleSprint();
      this.syncTouchToggleButtons(active, false);
    });
    bindMobileTap(this.touchCrouchBtn, () => {
      this.touchCallbacks?.onUserGesture?.();
      if (!this.touchCallbacks) return;
      const active = this.touchCallbacks.onToggleCrouch();
      if (active) this.syncTouchToggleButtons(false, true);
      else this.syncTouchToggleButtons(this.lastTouchRun, false);
    });
    bindMobileTap(this.touchBeamBtn, () => {
      this.touchCallbacks?.onUserGesture?.();
      this.touchCallbacks?.onCycleBeam();
    });
    bindMobileTap(this.touchCellBtn, () => {
      this.touchCallbacks?.onUserGesture?.();
      this.touchCallbacks?.onUseBattery();
    });
    bindMobileTap(this.touchPauseBtn, () => {
      this.touchCallbacks?.onUserGesture?.();
      this.touchCallbacks?.onPause();
    });

    let joyPointerId: number | null = null;
    let lookPointerId: number | null = null;
    let lastLookX = 0;
    let lastLookY = 0;

    const updateJoystickFromPoint = (clientX: number, clientY: number) => {
      if (!joyBase || !joyKnob) return;
      const rect = joyBase.getBoundingClientRect();
      const cx = rect.left + rect.width * 0.5;
      const cy = rect.top + rect.height * 0.5;
      const maxR = Math.max(24, rect.width * 0.42);
      let dx = clientX - cx;
      let dy = clientY - cy;
      const dist = Math.hypot(dx, dy);
      if (dist > maxR) {
        dx = (dx / dist) * maxR;
        dy = (dy / dist) * maxR;
      }
      joyKnob.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)`;
      // Forward is up (-dy), right is +dx
      this.touchCallbacks?.onJoystickMove(dx / maxR, -dy / maxR);
    };

    const resetJoystick = () => {
      joyPointerId = null;
      if (joyKnob) {
        joyKnob.style.transform = 'translate3d(0px, 0px, 0)';
      }
      joyBase?.classList.remove('active');
      this.touchCallbacks?.onJoystickMove(0, 0);
    };

    const onJoyDown = (e: PointerEvent) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      this.touchCallbacks?.onUserGesture?.();
      if (joyPointerId !== null) return;
      joyPointerId = e.pointerId;
      joyBase?.classList.add('active');
      try {
        joyPad?.setPointerCapture?.(e.pointerId);
      } catch {
        // ignore capture errors
      }
      updateJoystickFromPoint(e.clientX, e.clientY);
    };

    const onLookDown = (e: PointerEvent) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      this.touchCallbacks?.onUserGesture?.();
      if (lookPointerId !== null) return;
      lookPointerId = e.pointerId;
      lastLookX = e.clientX;
      lastLookY = e.clientY;
      try {
        lookPad?.setPointerCapture?.(e.pointerId);
      } catch {
        // ignore capture errors
      }
    };

    const onGlobalPointerMove = (e: PointerEvent) => {
      if (e.pointerId === joyPointerId) {
        e.preventDefault();
        updateJoystickFromPoint(e.clientX, e.clientY);
      } else if (e.pointerId === lookPointerId) {
        e.preventDefault();
        const dx = e.clientX - lastLookX;
        const dy = e.clientY - lastLookY;
        lastLookX = e.clientX;
        lastLookY = e.clientY;
        this.touchCallbacks?.onLookDelta(dx, dy);
      }
    };

    const onGlobalPointerEnd = (e: PointerEvent) => {
      if (e.pointerId === joyPointerId) {
        try {
          if (joyPad?.hasPointerCapture?.(e.pointerId)) {
            joyPad.releasePointerCapture(e.pointerId);
          }
        } catch {
          // ignore
        }
        resetJoystick();
      } else if (e.pointerId === lookPointerId) {
        lookPointerId = null;
        try {
          if (lookPad?.hasPointerCapture?.(e.pointerId)) {
            lookPad.releasePointerCapture(e.pointerId);
          }
        } catch {
          // ignore
        }
      }
    };

    const onWindowBlur = () => {
      lookPointerId = null;
      resetJoystick();
    };

    joyPad?.addEventListener('pointerdown', onJoyDown);
    lookPad?.addEventListener('pointerdown', onLookDown);
    window.addEventListener('pointermove', onGlobalPointerMove, { passive: false });
    window.addEventListener('pointerup', onGlobalPointerEnd);
    window.addEventListener('pointercancel', onGlobalPointerEnd);
    window.addEventListener('blur', onWindowBlur);

    this.joystickCleanup = () => {
      joyPad?.removeEventListener('pointerdown', onJoyDown);
      lookPad?.removeEventListener('pointerdown', onLookDown);
      window.removeEventListener('pointermove', onGlobalPointerMove);
      window.removeEventListener('pointerup', onGlobalPointerEnd);
      window.removeEventListener('pointercancel', onGlobalPointerEnd);
      window.removeEventListener('blur', onWindowBlur);
    };
  }

  private syncTouchToggleButtons(sprinting: boolean, crouching: boolean): void {
    this.lastTouchRun = sprinting;
    this.lastTouchCrouch = crouching;
    if (this.touchRunBtn) {
      this.touchRunBtn.classList.toggle('active', sprinting);
      this.touchRunBtn.textContent = sprinting ? 'RUN ON' : 'RUN';
    }
    if (this.touchCrouchBtn) {
      this.touchCrouchBtn.classList.toggle('active', crouching);
      this.touchCrouchBtn.textContent = crouching ? 'CROUCH ON' : 'CROUCH';
    }
  }

  update(
    snap: PlayerSnapshot,
    pacing: HorrorPacingState,
    rangeLabel: string,
    promptText: string | null,
    touchSprintWanted?: boolean,
    touchCrouchWanted?: boolean
  ): void {
    if (!this.batteryBar) return;

    let baseObj: string;
    if (snap.fusesCollected >= snap.fusesRequired) {
      baseObj = 'Power Online — Reach Transition Lift';
    } else if (this.pendingLevel && this.pendingLevel.floorCount > 1) {
      let upLeft = 0;
      let downLeft = 0;
      for (const item of this.pendingLevel.collectibles) {
        if (!item.collected && item.kind === 'fuse') {
          if ((item.floor ?? 0) === 1) upLeft++;
          else downLeft++;
        }
      }
      baseObj = `Junctions: ${snap.fusesCollected} / ${snap.fusesRequired} (F2: ${upLeft} • F1: ${downLeft})`;
    } else {
      baseObj = `Junctions: ${snap.fusesCollected} / ${snap.fusesRequired}`;
    }
    const extras: string[] = [];
    if (snap.hasKeycard) extras.push('Keycard');
    if (snap.notesFound > 0) extras.push(`Logs: ${snap.notesFound}`);
    const objStr = extras.length > 0 ? `${baseObj} • ${extras.join(' • ')}` : baseObj;
    if (objStr !== this.lastObjText) {
      this.lastObjText = objStr;
      this.objEl.textContent = objStr;
    }

    if (this.pacingEl) {
      this.pacingEl.textContent = pacing;
      this.pacingEl.className = `hud-pacing-tag ${
        pacing === 'CHASE' ? 'chase' : pacing === 'STALKING' ? 'stalking' : ''
      }`;
    }

    const pct = Math.round(snap.battery);
    const effectiveRange = pct <= 0 ? 'RESERVE BEAM' : rangeLabel;
    if (pct !== this.lastBatteryPct || snap.spareBatteries !== this.lastSpare) {
      this.lastBatteryPct = pct;
      this.batteryBar.style.width = `${pct}%`;
      this.batteryBar.classList.toggle('low', pct < 20);
      this.batteryText.textContent = `${pct}% • ${snap.spareBatteries} SPARE`;
    }
    if (effectiveRange !== this.lastRangeLabel) {
      this.lastRangeLabel = effectiveRange;
      this.rangeText.textContent = effectiveRange;
    }

    const staminaPct = Math.round(snap.stamina);
    if (staminaPct !== this.lastStaminaPct) {
      this.lastStaminaPct = staminaPct;
      this.staminaBar.style.width = `${staminaPct}%`;
    }

    if (this.isTestMode) {
      const stanceEl = this.root.querySelector('#hud-stance');
      const stance = snap.isCrouching
        ? 'CROUCH'
        : snap.isSprinting
        ? 'SPRINT'
        : snap.inSafeRoom
        ? 'SAFE ROOM'
        : 'WALK';
      if (stanceEl && stance !== this.lastStanceText) {
        this.lastStanceText = stance;
        stanceEl.textContent = stance;
      }
    }

    const healthState = snap.health > 0 ? 1 : 0;
    if (healthState !== this.lastHealth) {
      this.lastHealth = healthState;
      this.healthEl.innerHTML = `<span>LIFE</span><span class="health-pip ${
        healthState > 0 ? '' : 'lost'
      }"></span><span class="life-status">${healthState > 0 ? '1 / 1' : '0 / 1'}</span>`;
    }

    this.radar?.update(snap.position.x, snap.position.y, snap.position.z, snap.yaw);

    if (promptText !== this.lastPromptText) {
      this.lastPromptText = promptText;
      if (promptText) {
        this.promptEl.style.display = 'block';
        this.promptEl.textContent = promptText;
        if (this.touchUseBtn) {
          this.touchUseBtn.classList.add('ready');
        }
      } else {
        this.promptEl.style.display = 'none';
        if (this.touchUseBtn) {
          this.touchUseBtn.classList.remove('ready');
        }
      }
    }

    if (this.touchEnabled) {
      const runState = touchSprintWanted ?? snap.isSprinting;
      const crouchState = touchCrouchWanted ?? snap.isCrouching;
      if (runState !== this.lastTouchRun || crouchState !== this.lastTouchCrouch) {
        this.syncTouchToggleButtons(runState, crouchState);
      }
      if (this.touchBeamBtn) {
        const beamShort = rangeLabel.includes('SHORT')
          ? 'BEAM: NEAR'
          : rangeLabel.includes('FAR')
          ? 'BEAM: FAR'
          : 'BEAM: MID';
        if (this.touchBeamBtn.textContent !== beamShort) {
          this.touchBeamBtn.textContent = beamShort;
        }
      }
      if (this.touchCellBtn && snap.spareBatteries !== this.lastSpare) {
        this.touchCellBtn.textContent = `CELL x${snap.spareBatteries}`;
        this.touchCellBtn.disabled = snap.spareBatteries <= 0;
      }
    }
    this.lastSpare = snap.spareBatteries;
  }

  setLevelTitle(title: string): void {
    if (this.levelEl) this.levelEl.textContent = title;
  }

  showSubtitle(text: string, durationMs = 2600): void {
    if (!this.subtitleEl) return;
    this.subtitleEl.textContent = text;
    this.subtitleEl.style.display = 'block';
    window.clearTimeout(this.subtitleTimeout);
    this.subtitleTimeout = window.setTimeout(() => {
      if (this.subtitleEl) this.subtitleEl.style.display = 'none';
    }, durationMs);
  }

  showLoreModal(category: string, title: string, body: string): void {
    if (document.pointerLockElement) {
      document.exitPointerLock?.();
    }
    this.root.querySelector('#lore-modal')?.remove();
    const modal = document.createElement('div');
    modal.id = 'lore-modal';
    modal.className = 'panel interactive';
    modal.style.cssText =
      'position:fixed; top:50%; left:50%; transform:translate(-50%,-50%); width:min(440px,90vw); max-height:84dvh; overflow-y:auto; padding:20px 22px; z-index:25; border-color:rgba(218,200,130,0.55);';
    modal.innerHTML = `
      <div style="font-size:10px; letter-spacing:0.14em; color:#cbb978; margin-bottom:4px;">${category}</div>
      <div style="font-size:16px; font-weight:700; color:#ece6cf; margin-bottom:10px;">${title}</div>
      <p style="font-size:13px; line-height:1.55; color:#c8ccb8; margin-bottom:14px;">${body}</p>
      <button class="btn" id="close-lore-btn">CLOSE [E / TAP]</button>
    `;
    this.root.appendChild(modal);
    const close = () => modal.remove();
    bindMobileTap(modal.querySelector('#close-lore-btn') as HTMLElement | null, close);
    window.setTimeout(() => {
      const onKey = (ev: KeyboardEvent) => {
        if (ev.repeat) return;
        if (ev.code === 'KeyE' || ev.code === 'Escape') {
          window.removeEventListener('keydown', onKey);
          close();
        }
      };
      window.addEventListener('keydown', onKey);
    }, 160);
  }

  triggerScareFlash(durationMs = 220): void {
    if (!this.scareFlashEl) return;
    this.scareFlashEl.classList.add('active');
    window.setTimeout(() => {
      this.scareFlashEl?.classList.remove('active');
    }, durationMs);
  }

  triggerBlackout(durationMs = 550): void {
    if (!this.blackoutEl) return;
    this.blackoutEl.classList.add('active');
    window.setTimeout(() => {
      this.blackoutEl?.classList.remove('active');
    }, durationMs);
  }

  triggerLightFlash(durationMs = 120): void {
    if (!this.lightFlashEl) return;
    this.lightFlashEl.classList.add('active');
    window.setTimeout(() => {
      this.lightFlashEl?.classList.remove('active');
    }, durationMs);
  }
}
