import { HorrorPacingState, PlayerSnapshot, RadarSize } from '../types';
import { BuiltLevel } from '../world/LevelBuilder';
import { RadarDisplay } from './RadarDisplay';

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

  private subtitleTimeout = 0;
  private isTestMode = false;

  constructor(root: HTMLElement) {
    this.root = root;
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
    this.isTestMode = isTestMode;
    const badgeLabel = inspectBadgeText ?? 'TEMP INSPECT MODE • NO DEATH / NO JUMPSCARE';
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

  update(
    snap: PlayerSnapshot,
    pacing: HorrorPacingState,
    rangeLabel: string,
    promptText: string | null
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
    this.objEl.textContent = extras.length > 0 ? `${baseObj} • ${extras.join(' • ')}` : baseObj;

    if (this.pacingEl) {
      this.pacingEl.textContent = pacing;
      this.pacingEl.className = `hud-pacing-tag ${
        pacing === 'CHASE' ? 'chase' : pacing === 'STALKING' ? 'stalking' : ''
      }`;
    }

    const pct = Math.round(snap.battery);
    this.batteryBar.style.width = `${pct}%`;
    this.batteryBar.classList.toggle('low', pct < 20);
    this.rangeText.textContent = pct <= 0 ? 'RESERVE BEAM' : rangeLabel;
    this.batteryText.textContent = `${pct}% • ${snap.spareBatteries} SPARE`;

    this.staminaBar.style.width = `${Math.round(snap.stamina)}%`;
    if (this.isTestMode) {
      const stanceEl = this.root.querySelector('#hud-stance');
      if (stanceEl) {
        stanceEl.textContent = snap.isCrouching
          ? 'CROUCH'
          : snap.isSprinting
          ? 'SPRINT'
          : snap.inSafeRoom
          ? 'SAFE ROOM'
          : 'WALK';
      }
    }

    this.healthEl.innerHTML = `<span>LIFE</span><span class="health-pip ${
      snap.health > 0 ? '' : 'lost'
    }"></span><span class="life-status">${snap.health > 0 ? '1 / 1' : '0 / 1'}</span>`;

    this.radar?.update(snap.position.x, snap.position.y, snap.position.z, snap.yaw);

    if (promptText) {
      this.promptEl.style.display = 'block';
      this.promptEl.textContent = promptText;
    } else {
      this.promptEl.style.display = 'none';
    }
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
      'position:fixed; top:50%; left:50%; transform:translate(-50%,-50%); width:min(440px,90vw); padding:20px 22px; z-index:25; border-color:rgba(218,200,130,0.55);';
    modal.innerHTML = `
      <div style="font-size:10px; letter-spacing:0.14em; color:#cbb978; margin-bottom:4px;">${category}</div>
      <div style="font-size:16px; font-weight:700; color:#ece6cf; margin-bottom:10px;">${title}</div>
      <p style="font-size:13px; line-height:1.55; color:#c8ccb8; margin-bottom:14px;">${body}</p>
      <button class="btn" id="close-lore-btn">CLOSE [E / CLICK]</button>
    `;
    this.root.appendChild(modal);
    const close = () => modal.remove();
    modal.querySelector('#close-lore-btn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      close();
    });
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
