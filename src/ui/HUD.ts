import { HorrorPacingState, PlayerSnapshot } from '../types';

export class HUD {
  private root: HTMLElement;
  private levelEl!: HTMLElement;
  private objEl!: HTMLElement;
  private pacingEl!: HTMLElement;
  private batteryBar!: HTMLElement;
  private batteryText!: HTMLElement;
  private rangeText!: HTMLElement;
  private staminaBar!: HTMLElement;
  private healthEl!: HTMLElement;
  private promptEl!: HTMLElement;
  private subtitleEl!: HTMLElement;
  private scareFlashEl!: HTMLElement;

  private subtitleTimeout = 0;

  constructor(root: HTMLElement) {
    this.root = root;
  }

  mountInGame(levelName: string): void {
    this.root.innerHTML = `
      <div class="vignette"></div>
      <div class="scare-flash" id="scare-flash"></div>
      <div class="crosshair"></div>

      <div class="panel hud-top-left">
        <div class="hud-level-title" id="hud-level">${levelName}</div>
        <div class="hud-objective" id="hud-objective">Breakers: 0 / 3</div>
        <div class="hud-pacing-tag" id="hud-pacing">EXPLORATION</div>
      </div>

      <div class="panel hud-bottom-left">
        <div class="bar-row">
          <div class="bar-label">
            <span>FLASHLIGHT (<span id="hud-range">BALANCED</span>)</span>
            <span id="hud-battery-text">100% • 1 SPARE</span>
          </div>
          <div class="bar-track">
            <div class="bar-fill battery" id="hud-battery-bar" style="width: 100%"></div>
          </div>
        </div>
        <div class="bar-row">
          <div class="bar-label">
            <span>STAMINA</span>
            <span id="hud-stance">STAND</span>
          </div>
          <div class="bar-track">
            <div class="bar-fill stamina" id="hud-stamina-bar" style="width: 100%"></div>
          </div>
        </div>
        <div class="hud-health" id="hud-health"></div>
      </div>

      <div class="panel hud-controls">
        WASD Move • Click/Drag Look<br/>
        Shift Sprint • C Crouch • E Interact<br/>
        F Flashlight • R Range • B Use Battery • Esc Pause
      </div>

      <div class="prompt-banner" id="hud-prompt" style="display: none"></div>
      <div class="subtitle-banner" id="hud-subtitle" style="display: none"></div>
    `;

    this.levelEl = this.root.querySelector('#hud-level')!;
    this.objEl = this.root.querySelector('#hud-objective')!;
    this.pacingEl = this.root.querySelector('#hud-pacing')!;
    this.batteryBar = this.root.querySelector('#hud-battery-bar')!;
    this.batteryText = this.root.querySelector('#hud-battery-text')!;
    this.rangeText = this.root.querySelector('#hud-range')!;
    this.staminaBar = this.root.querySelector('#hud-stamina-bar')!;
    this.healthEl = this.root.querySelector('#hud-health')!;
    this.promptEl = this.root.querySelector('#hud-prompt')!;
    this.subtitleEl = this.root.querySelector('#hud-subtitle')!;
    this.scareFlashEl = this.root.querySelector('#scare-flash')!;
  }

  update(
    snap: PlayerSnapshot,
    pacing: HorrorPacingState,
    rangeLabel: string,
    promptText: string | null
  ): void {
    if (!this.batteryBar) return;

    this.objEl.textContent =
      snap.fusesCollected >= snap.fusesRequired
        ? 'All Breakers Powered — Reach the EXIT!'
        : `Power Breakers: ${snap.fusesCollected} / ${snap.fusesRequired}`;

    this.pacingEl.textContent = pacing;
    this.pacingEl.className = `hud-pacing-tag ${
      pacing === 'CHASE' ? 'chase' : pacing === 'STALKING' ? 'stalking' : ''
    }`;

    const pct = Math.round(snap.battery);
    this.batteryBar.style.width = `${pct}%`;
    this.batteryBar.classList.toggle('low', pct < 20);
    this.rangeText.textContent = snap.flashlightOn ? rangeLabel : 'OFF';
    this.batteryText.textContent = `${pct}% • ${snap.spareBatteries} SPARE`;

    this.staminaBar.style.width = `${Math.round(snap.stamina)}%`;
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

    let pips = '<span>CONDITION</span>';
    for (let i = 0; i < 3; i++) {
      pips += `<span class="health-pip ${i < snap.health ? '' : 'lost'}"></span>`;
    }
    this.healthEl.innerHTML = pips;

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

  triggerScareFlash(durationMs = 220): void {
    if (!this.scareFlashEl) return;
    this.scareFlashEl.classList.add('active');
    window.setTimeout(() => {
      this.scareFlashEl?.classList.remove('active');
    }, durationMs);
  }
}
