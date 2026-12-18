import * as THREE from 'three';
import {
  CollectibleSpawn,
  EntityAnimState,
  GraphicsQuality,
  HorrorPacingState,
  LevelDefinition,
  PlayerSnapshot,
  ScareEventType,
} from './types';
import { LEVELS, TEST_ROOM } from './world/LevelData';
import { BuiltLevel, buildLevel } from './world/LevelBuilder';
import { FlashlightSystem } from './systems/FlashlightSystem';
import { AudioEngine } from './systems/AudioEngine';
import { PlayerController } from './game/PlayerController';
import { GreenEntityModel } from './entity/GreenEntityModel';
import { GreenEntityAI } from './entity/GreenEntityAI';
import { ScareDirector } from './systems/ScareDirector';
import { EntityShowcase } from './entity/EntityShowcase';

class TestRoomApp {
  private canvas: HTMLCanvasElement;
  private uiRoot: HTMLElement;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private renderer: THREE.WebGLRenderer;
  private audio = new AudioEngine();
  private player: PlayerController;

  private quality: GraphicsQuality = 'medium';
  private currentDef: LevelDefinition = TEST_ROOM;
  private level: BuiltLevel | null = null;
  private flashlight: FlashlightSystem | null = null;
  private entityModel: GreenEntityModel | null = null;
  private entityAI: GreenEntityAI | null = null;
  private director: ScareDirector | null = null;
  private showcase: EntityShowcase | null = null;

  private mode: 'world' | 'showcase' = 'world';
  private fusesCollected = 0;
  private pacing: HorrorPacingState = 'EXPLORATION';
  private lastSnapshot: PlayerSnapshot | null = null;
  private manualAnim: EntityAnimState | null = null;
  private panelOpen = true;
  private subtitleTimeout = 0;
  private lastTime = performance.now();

  constructor() {
    this.canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
    this.uiRoot = document.getElementById('ui-root') as HTMLElement;

    this.camera = new THREE.PerspectiveCamera(
      68,
      window.innerWidth / window.innerHeight,
      0.1,
      55
    );

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.applyQuality(this.quality);

    this.player = new PlayerController(this.canvas, {
      disablePointerLock: true,
      onInteract: () => this.handleInteract(),
      onToggleFlashlight: () => this.toggleFlashlight(),
      onCycleFlashlightRange: (dir) => this.cycleRange(dir),
      onUseBattery: () => this.useBattery(),
      onFootstep: (s, c) => this.audio.playFootstep(s, c),
    });

    window.addEventListener('resize', () => {
      this.camera.aspect = window.innerWidth / window.innerHeight;
      this.camera.updateProjectionMatrix();
      this.applyQuality(this.quality);
    });

    this.loadWorld(TEST_ROOM);
    this.loop();
  }

  private applyQuality(q: GraphicsQuality): void {
    this.quality = q;
    const maxDpr = q === 'low' ? 1 : q === 'medium' ? 1.25 : 1.75;
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, maxDpr));
    this.renderer.shadowMap.enabled = q === 'high';
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.25;
  }

  private cleanup(): void {
    if (this.showcase) {
      this.showcase.dispose();
      this.showcase = null;
    }
    if (this.entityModel) {
      this.scene.remove(this.entityModel.rig.root);
      this.entityModel.dispose();
      this.entityModel = null;
    }
    this.entityAI = null;
    this.director = null;
    if (this.flashlight) {
      this.flashlight.dispose(this.scene);
      this.flashlight = null;
    }
    if (this.level) {
      this.level.dispose();
      this.level = null;
    }
  }

  private loadWorld(def: LevelDefinition): void {
    this.cleanup();
    this.mode = 'world';
    this.currentDef = def;
    this.manualAnim = null;
    this.fusesCollected = 0;
    this.pacing = 'EXPLORATION';

    this.level = buildLevel(def, this.scene, this.quality);
    this.flashlight = new FlashlightSystem(this.scene, this.quality);

    this.entityModel = new GreenEntityModel(this.quality);
    this.scene.add(this.entityModel.rig.root);
    this.entityAI = new GreenEntityAI(this.entityModel, this.level, this.audio);

    const hudStub = {
      showSubtitle: (t: string, ms = 2400) => this.showToast(t, ms),
      triggerScareFlash: (ms = 220) => this.flashScreen(ms),
    } as unknown as import('./ui/HUD').HUD;

    this.director = new ScareDirector(this.entityAI, this.level, this.audio, hudStub);

    // Place entity visibly down the initial corridor in Test Room so user sees it right away
    if (def.id === 0) {
      this.entityAI.position.copy(this.level.gridToWorld(4, 1, 0));
      this.entityAI.setState('OBSERVE');
    }

    this.player.spawn(this.level.spawnPosition, -Math.PI / 2);
    this.player.setEnabled(true);
    this.canvas.focus();
    this.mountUI();
    this.showToast(def.subtitle, 3200);
  }

  private openCreatureLab(): void {
    this.cleanup();
    this.mode = 'showcase';
    this.player.setEnabled(false);
    this.showcase = new EntityShowcase(this.canvas, this.uiRoot, this.quality, () => {
      this.applyQuality(this.quality);
      this.loadWorld(TEST_ROOM);
    });
  }

  private mountUI(): void {
    this.uiRoot.innerHTML = `
      <div class="vignette"></div>
      <div class="scare-flash" id="tr-flash"></div>
      <div class="crosshair"></div>

      <div class="panel hud-top-left" style="max-width: 280px;">
        <div class="hud-level-title" id="tr-title">${this.currentDef.name}</div>
        <div class="hud-objective" id="tr-obj">Breakers: 0 / ${this.currentDef.requiredFuses}</div>
        <div class="hud-pacing-tag" id="tr-pacing">EXPLORATION</div>
        <div style="font-size: 11px; color: #96a494; margin-top: 6px; line-height: 1.45;" id="tr-telemetry">
          AI: OBSERVE • Anim: IDLE • Dist: --m
        </div>
      </div>

      <div class="panel hud-bottom-left" style="min-width: 230px;">
        <div class="bar-row">
          <div class="bar-label">
            <span>FLASHLIGHT (<span id="tr-range">BALANCED</span>)</span>
            <span id="tr-bat">100% • 1 SPARE</span>
          </div>
          <div class="bar-track"><div class="bar-fill battery" id="tr-bat-bar" style="width:100%"></div></div>
        </div>
        <div class="bar-row">
          <div class="bar-label">
            <span>STAMINA</span>
            <span id="tr-stance">WALK</span>
          </div>
          <div class="bar-track"><div class="bar-fill stamina" id="tr-stam-bar" style="width:100%"></div></div>
        </div>
        <div style="font-size: 10px; color: #839182; margin-top: 2px;">
          Drag canvas / Q,Z to look • WASD move • Shift sprint • C crouch • E interact • F light • R range • B battery
        </div>
      </div>

      <div class="panel interactive" id="tr-panel" style="position:fixed; top:14px; right:14px; width:272px; max-height:calc(100vh - 28px); overflow-y:auto; padding:10px 12px;">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
          <span style="font-size:12px; font-weight:700; letter-spacing:0.1em; color:#9ed95e;">ANTIGRAVITY TEST ROOM</span>
          <button class="btn" id="tr-toggle-panel" style="padding:3px 8px; font-size:11px;">HIDE</button>
        </div>

        <div id="tr-panel-body" style="display:flex; flex-direction:column; gap:10px;">
          <div>
            <div class="menu-section-label">Space / Level</div>
            <div style="display:flex; flex-wrap:wrap; gap:4px;">
              <button class="btn ${this.currentDef.id === 0 ? 'active' : ''}" data-lvl="0" style="padding:4px 8px; font-size:11px;">TEST ROOM</button>
              <button class="btn" id="tr-lab-btn" style="padding:4px 8px; font-size:11px;">CREATURE LAB</button>
              ${LEVELS.map(
                (l) =>
                  `<button class="btn ${this.currentDef.id === l.id ? 'active' : ''}" data-lvl="${l.id}" style="padding:4px 7px; font-size:11px;">L${l.id}</button>`
              ).join('')}
            </div>
          </div>

          <div>
            <div class="menu-section-label">Trigger Scare Events</div>
            <div style="display:grid; grid-template-columns:1fr 1fr; gap:4px;">
              <button class="btn" data-scare="QUICK_CROSSING" style="padding:5px 6px; font-size:11px;">Quick Crossing</button>
              <button class="btn" data-scare="THE_PEEKER" style="padding:5px 6px; font-size:11px;">The Peeker</button>
              <button class="btn" data-scare="BEHIND_YOU" style="padding:5px 6px; font-size:11px;">Behind You</button>
              <button class="btn" data-scare="THE_FLICKER" style="padding:5px 6px; font-size:11px;">The Flicker</button>
              <button class="btn" data-scare="FALSE_SAFE_ROOM" style="padding:5px 6px; font-size:11px;">False Safe Room</button>
              <button class="btn" data-scare="DISTANT_OBSERVATION" style="padding:5px 6px; font-size:11px;">Distant Dance</button>
              <button class="btn" data-scare="SUDDEN_CLOSE" style="padding:5px 6px; font-size:11px;">Sudden Close</button>
              <button class="btn danger" data-scare="CHASE_INITIATION" style="padding:5px 6px; font-size:11px;">Start Chase</button>
            </div>
          </div>

          <div>
            <div class="menu-section-label">Entity Animation / AI</div>
            <div style="display:flex; flex-wrap:wrap; gap:4px;">
              <button class="btn active" data-anim="AUTO" style="padding:4px 7px; font-size:11px;">AUTO AI</button>
              <button class="btn" data-anim="IDLE" style="padding:4px 7px; font-size:11px;">IDLE</button>
              <button class="btn" data-anim="SNEAK" style="padding:4px 7px; font-size:11px;">SNEAK</button>
              <button class="btn" data-anim="DANCE" style="padding:4px 7px; font-size:11px;">DANCE</button>
              <button class="btn" data-anim="SPRINT" style="padding:4px 7px; font-size:11px;">SPRINT</button>
              <button class="btn" data-anim="SCARE" style="padding:4px 7px; font-size:11px;">SCARE</button>
              <button class="btn" data-anim="DISAPPEAR" style="padding:4px 7px; font-size:11px;">FADE</button>
            </div>
          </div>

          <div>
            <div class="menu-section-label">Flashlight & Quality</div>
            <div style="display:flex; flex-wrap:wrap; gap:4px;">
              <button class="btn" id="tr-range-btn" style="padding:4px 8px; font-size:11px;">Range (R)</button>
              <button class="btn" id="tr-refill-btn" style="padding:4px 8px; font-size:11px;">Refill 100%</button>
              <button class="btn" id="tr-sound-btn" style="padding:4px 8px; font-size:11px;">${this.audio.muted ? 'Sound OFF' : 'Sound ON'}</button>
              ${(['low', 'medium', 'high'] as GraphicsQuality[])
                .map(
                  (q) =>
                    `<button class="btn ${this.quality === q ? 'active' : ''}" data-qual="${q}" style="padding:4px 7px; font-size:11px;">${q.toUpperCase()}</button>`
                )
                .join('')}
            </div>
          </div>
        </div>
      </div>

      <div class="prompt-banner" id="tr-prompt" style="display:none"></div>
      <div class="subtitle-banner" id="tr-toast" style="display:none"></div>
    `;

    const body = this.uiRoot.querySelector('#tr-panel-body') as HTMLElement;
    const toggleBtn = this.uiRoot.querySelector('#tr-toggle-panel') as HTMLButtonElement;
    toggleBtn.addEventListener('click', () => {
      this.panelOpen = !this.panelOpen;
      body.style.display = this.panelOpen ? 'flex' : 'none';
      toggleBtn.textContent = this.panelOpen ? 'HIDE' : 'SHOW';
    });

    this.uiRoot.querySelector('#tr-lab-btn')?.addEventListener('click', () => {
      this.audio.initOnUserGesture();
      this.openCreatureLab();
    });

    this.uiRoot.querySelectorAll<HTMLButtonElement>('[data-lvl]').forEach((b) => {
      b.addEventListener('click', () => {
        this.audio.initOnUserGesture();
        const id = Number(b.dataset.lvl);
        const def = id === 0 ? TEST_ROOM : LEVELS.find((l) => l.id === id) ?? TEST_ROOM;
        this.loadWorld(def);
      });
    });

    this.uiRoot.querySelectorAll<HTMLButtonElement>('[data-scare]').forEach((b) => {
      b.addEventListener('click', () => {
        this.audio.initOnUserGesture();
        if (!this.director || !this.lastSnapshot || !this.flashlight) return;
        this.manualAnim = null;
        const type = b.dataset.scare as ScareEventType;
        this.director.triggerManualScare(type, this.lastSnapshot, this.flashlight);
        this.showToast(`Triggered: ${type.replace(/_/g, ' ')}`, 1800);
      });
    });

    const animBtns = this.uiRoot.querySelectorAll<HTMLButtonElement>('[data-anim]');
    animBtns.forEach((b) => {
      b.addEventListener('click', () => {
        this.audio.initOnUserGesture();
        if (!this.entityAI || !this.lastSnapshot || !this.level) return;
        animBtns.forEach((x) => x.classList.toggle('active', x === b));
        const val = b.dataset.anim!;
        if (val === 'AUTO') {
          this.manualAnim = null;
          this.entityAI.isScriptedOverride = false;
          this.entityAI.model.setOpacity(1);
          this.entityAI.animator.resetDisappear();
          this.entityAI.setState('PATROL');
          this.showToast('Entity returned to Autonomous AI', 1600);
        } else {
          const anim = val as EntityAnimState;
          this.manualAnim = anim;
          this.entityAI.isScriptedOverride = true;
          this.entityAI.model.setOpacity(1);
          this.entityAI.animator.resetDisappear();
          // Place cleanly 4.5m in front of player so animation is clearly visible
          const pos = this.lastSnapshot.position
            .clone()
            .addScaledVector(this.lastSnapshot.forward, anim === 'SCARE' ? 2.2 : 4.5);
          pos.y = 0;
          this.level.resolveCircleCollision(pos, 0.45);
          this.entityAI.position.copy(pos);
          this.entityAI.yaw = Math.atan2(
            this.lastSnapshot.position.x - pos.x,
            this.lastSnapshot.position.z - pos.z
          );
          this.entityAI.animator.setState(anim);
          this.showToast(`Previewing animation: ${anim}`, 1500);
        }
      });
    });

    this.uiRoot.querySelector('#tr-range-btn')?.addEventListener('click', () => {
      this.audio.initOnUserGesture();
      this.cycleRange(1);
    });

    this.uiRoot.querySelector('#tr-refill-btn')?.addEventListener('click', () => {
      this.audio.initOnUserGesture();
      if (!this.flashlight) return;
      this.flashlight.battery = 100;
      this.flashlight.spareBatteries = Math.max(2, this.flashlight.spareBatteries);
      this.flashlight.isOn = true;
      this.audio.playPickup('battery');
      this.showToast('Flashlight recharged to 100%', 1300);
    });

    const soundBtn = this.uiRoot.querySelector('#tr-sound-btn');
    soundBtn?.addEventListener('click', () => {
      this.audio.initOnUserGesture();
      this.audio.setMuted(!this.audio.muted);
      if (soundBtn) soundBtn.textContent = this.audio.muted ? 'Sound OFF' : 'Sound ON';
    });

    this.uiRoot.querySelectorAll<HTMLButtonElement>('[data-qual]').forEach((b) => {
      b.addEventListener('click', () => {
        this.applyQuality(b.dataset.qual as GraphicsQuality);
        this.loadWorld(this.currentDef);
      });
    });
  }

  private toggleFlashlight(): void {
    if (!this.flashlight) return;
    this.audio.initOnUserGesture();
    this.flashlight.toggle();
    this.audio.playFlashlightClick();
  }

  private cycleRange(dir: 1 | -1): void {
    if (!this.flashlight) return;
    this.flashlight.cycleRange(dir);
    this.audio.playFlashlightClick();
    this.showToast(`Beam: ${this.flashlight.getRangeLabel()}`, 1200);
  }

  private useBattery(): void {
    if (!this.flashlight) return;
    if (this.flashlight.useSpareBattery()) {
      this.audio.playPickup('battery');
      this.showToast('Used spare battery (+60%)', 1400);
    }
  }

  private findNearby(): { collectible?: CollectibleSpawn; atExit?: boolean } {
    if (!this.level) return {};
    const px = this.player.position.x;
    const pz = this.player.position.z;
    for (const c of this.level.collectibles) {
      if (!c.collected && Math.hypot(c.position.x - px, c.position.z - pz) < 2.2) {
        return { collectible: c };
      }
    }
    if (Math.hypot(this.level.exitPosition.x - px, this.level.exitPosition.z - pz) < 2.3) {
      return { atExit: true };
    }
    return {};
  }

  private handleInteract(): void {
    if (!this.level || !this.flashlight) return;
    this.audio.initOnUserGesture();
    const target = this.findNearby();
    if (target.collectible) {
      const c = target.collectible;
      c.collected = true;
      if (c.kind === 'battery') {
        if (c.mesh) c.mesh.visible = false;
        this.flashlight.addSpareBattery(1);
        this.audio.playPickup('battery');
        this.showToast('Picked up Battery!', 1500);
      } else {
        this.fusesCollected++;
        this.level.setFuseActivatedVisual(c);
        this.audio.playPickup('fuse');
        if (this.fusesCollected >= this.currentDef.requiredFuses) {
          this.level.setExitUnlockedVisual(true);
          this.showToast('EXIT UNLOCKED!', 2200);
        } else {
          this.showToast(`Breaker ${this.fusesCollected}/${this.currentDef.requiredFuses}`, 1600);
        }
      }
    } else if (target.atExit) {
      if (this.fusesCollected >= this.currentDef.requiredFuses) {
        this.showToast('Sector Cleared! Resetting Test Room...', 2000);
        this.loadWorld(this.currentDef);
      } else {
        this.showToast('Power the breaker first!', 1600);
      }
    }
  }

  private showToast(text: string, ms = 2200): void {
    const el = this.uiRoot.querySelector('#tr-toast') as HTMLElement | null;
    if (!el) return;
    el.textContent = text;
    el.style.display = 'block';
    window.clearTimeout(this.subtitleTimeout);
    this.subtitleTimeout = window.setTimeout(() => {
      el.style.display = 'none';
    }, ms);
  }

  private flashScreen(ms = 220): void {
    const el = this.uiRoot.querySelector('#tr-flash');
    if (!el) return;
    el.classList.add('active');
    window.setTimeout(() => el.classList.remove('active'), ms);
  }

  private loop = (): void => {
    requestAnimationFrame(this.loop);
    if (this.mode === 'showcase') return;

    const now = performance.now();
    const dt = Math.min((now - this.lastTime) / 1000, 0.05);
    this.lastTime = now;

    if (this.level && this.flashlight && this.entityAI && this.director) {
      this.player.update(dt, this.camera, this.level);
      this.flashlight.update(dt, this.camera);

      for (const c of this.level.collectibles) {
        if (!c.collected && c.kind === 'battery' && c.mesh) {
          c.mesh.rotation.y += dt * 1.4;
          c.mesh.position.y = 0.32 + Math.sin(now * 0.003 + c.position.x) * 0.04;
        }
      }

      const cell = this.level.worldToGrid(this.player.position);
      const snap: PlayerSnapshot = {
        position: this.player.position.clone(),
        yaw: this.player.yaw,
        forward: this.player.getForward(),
        isMoving: this.player.isMoving,
        isSprinting: this.player.isSprinting,
        isCrouching: this.player.isCrouching,
        noiseLevel: this.player.noiseLevel,
        flashlightOn: this.flashlight.isOn,
        flashlightRange: this.flashlight.rangeMode,
        battery: this.flashlight.battery,
        spareBatteries: this.flashlight.spareBatteries,
        stamina: this.player.stamina,
        health: 3,
        fusesCollected: this.fusesCollected,
        fusesRequired: this.currentDef.requiredFuses,
        inSafeRoom: this.level.isSafeCell(cell.gx, cell.gz),
      };
      this.lastSnapshot = snap;

      let dist = 99;
      let flickerBoost = 0;

      if (this.manualAnim) {
        const res = this.entityAI.update(dt, snap, this.camera.position);
        dist = res.distanceToPlayer;
      } else {
        const res = this.director.update(dt, snap, this.flashlight, this.camera);
        this.pacing = res.pacing;
        dist = res.entityDistance;
        flickerBoost = res.flickerBoost;
        if (res.caughtPlayer) {
          this.flashScreen(340);
          this.showToast('Entity caught you (Test Room invulnerable)!', 1800);
        }
      }

      this.level.updateLights(dt, this.player.position, flickerBoost);
      this.audio.updateAtmosphere(this.pacing, dist);

      // Update HUD DOM
      const objEl = this.uiRoot.querySelector('#tr-obj');
      if (objEl) {
        objEl.textContent =
          this.fusesCollected >= this.currentDef.requiredFuses
            ? 'EXIT UNLOCKED — Reach Exit Door!'
            : `Breakers: ${this.fusesCollected} / ${this.currentDef.requiredFuses}`;
      }
      const pacingEl = this.uiRoot.querySelector('#tr-pacing');
      if (pacingEl) {
        pacingEl.textContent = this.pacing;
        pacingEl.className = `hud-pacing-tag ${
          this.pacing === 'CHASE' ? 'chase' : this.pacing === 'STALKING' ? 'stalking' : ''
        }`;
      }
      const telEl = this.uiRoot.querySelector('#tr-telemetry');
      if (telEl) {
        telEl.textContent = `AI: ${this.entityAI.aiState} • Anim: ${this.entityAI.animator.getState()} • Dist: ${dist.toFixed(1)}m`;
      }
      const batBar = this.uiRoot.querySelector('#tr-bat-bar') as HTMLElement | null;
      const batText = this.uiRoot.querySelector('#tr-bat');
      const rangeEl = this.uiRoot.querySelector('#tr-range');
      if (batBar && batText && rangeEl) {
        const pct = Math.round(snap.battery);
        batBar.style.width = `${pct}%`;
        batBar.classList.toggle('low', pct < 20);
        batText.textContent = `${pct}% • ${snap.spareBatteries} SPARE`;
        rangeEl.textContent = snap.flashlightOn ? this.flashlight.getRangeLabel() : 'OFF';
      }
      const stamBar = this.uiRoot.querySelector('#tr-stam-bar') as HTMLElement | null;
      if (stamBar) stamBar.style.width = `${Math.round(snap.stamina)}%`;
      const stanceEl = this.uiRoot.querySelector('#tr-stance');
      if (stanceEl) {
        stanceEl.textContent = snap.isCrouching
          ? 'CROUCH'
          : snap.isSprinting
          ? 'SPRINT'
          : snap.inSafeRoom
          ? 'SAFE ROOM'
          : 'WALK';
      }
      const promptEl = this.uiRoot.querySelector('#tr-prompt') as HTMLElement | null;
      if (promptEl) {
        const near = this.findNearby();
        if (near.collectible) {
          promptEl.style.display = 'block';
          promptEl.textContent =
            near.collectible.kind === 'battery'
              ? '[E] Pick up Battery'
              : '[E] Activate Power Breaker';
        } else if (near.atExit) {
          promptEl.style.display = 'block';
          promptEl.textContent =
            this.fusesCollected >= this.currentDef.requiredFuses
              ? '[E] Exit Test Room'
              : 'EXIT LOCKED (Activate Breaker)';
        } else {
          promptEl.style.display = 'none';
        }
      }
    }

    this.renderer.render(this.scene, this.camera);
  };
}

new TestRoomApp();
