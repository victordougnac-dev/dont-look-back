import * as THREE from 'three';
import {
  CollectibleSpawn,
  EntityAnimState,
  GameSaveData,
  GraphicsQuality,
  HorrorPacingState,
  PlayerSnapshot,
  ScareEventType,
} from '../types';
import { LEVELS, TEST_ROOM } from '../world/LevelData';
import { BuiltLevel, LockedDoorRef, buildLevel } from '../world/LevelBuilder';
import { FlashlightSystem } from '../systems/FlashlightSystem';
import { AudioEngine } from '../systems/AudioEngine';
import { PlayerController } from './PlayerController';
import { HUD } from '../ui/HUD';
import { EntityShowcase } from '../entity/EntityShowcase';
import { GreenEntityAI } from '../entity/GreenEntityAI';
import { GreenEntityModel } from '../entity/GreenEntityModel';
import { ScareDirector } from '../systems/ScareDirector';
import { SaveSystem } from './SaveSystem';

export interface ActiveDirectorHooks {
  update: (
    dt: number,
    player: PlayerSnapshot,
    level: BuiltLevel,
    flashlight: FlashlightSystem,
    camera: THREE.PerspectiveCamera
  ) => {
    pacing: HorrorPacingState;
    entityDistance: number;
    flickerBoost: number;
    caughtPlayer: boolean;
  };
  getAI: () => GreenEntityAI;
  getDirector: () => ScareDirector;
  getEntityModel: () => GreenEntityModel;
  dispose: () => void;
}

export type DirectorFactory = (
  scene: THREE.Scene,
  level: BuiltLevel,
  quality: GraphicsQuality,
  audio: AudioEngine,
  hud: HUD
) => ActiveDirectorHooks;

export class GameEngine {
  private canvas: HTMLCanvasElement;
  private uiRoot: HTMLElement;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private renderer: THREE.WebGLRenderer;
  private audio: AudioEngine;
  private hud: HUD;
  private player: PlayerController;
  private saveData: GameSaveData;

  private quality: GraphicsQuality = 'medium';
  private selectedLevel = 1;
  private isTestModeSession = false;
  private currentLevel: BuiltLevel | null = null;
  private flashlight: FlashlightSystem | null = null;
  private directorHooks: ActiveDirectorHooks | null = null;
  private directorFactory: DirectorFactory | null = null;

  private pacing: HorrorPacingState = 'EXPLORATION';
  private fusesCollected = 0;
  private hasKeycard = false;
  private notesFound = 0;
  private mode:
    | 'menu'
    | 'playing'
    | 'paused'
    | 'won'
    | 'jumpscare'
    | 'caught'
    | 'showcase' = 'menu';
  private showcase: EntityShowcase | null = null;

  // Full-screen jumpscare state
  private jumpscareTimer = 0;
  private jumpscareDuration = 1.15;
  private jumpscareVariant = 0;
  private jumpscareLight: THREE.PointLight | null = null;

  // Quiet audio timer after mid-chase disappearance
  private quietAfterDisappearTimer = 0;
  private lastSnapshot: PlayerSnapshot | null = null;
  private manualAnimOverride: EntityAnimState | null = null;
  private testPanelOpen = true;

  private animId = 0;
  private lastTime = performance.now();
  private damageInvulnTimer = 0;

  constructor(
    canvas: HTMLCanvasElement,
    uiRoot: HTMLElement,
    directorFactory?: DirectorFactory,
    options?: { startInTestMode?: boolean; disablePointerLock?: boolean }
  ) {
    this.canvas = canvas;
    this.uiRoot = uiRoot;
    this.directorFactory = directorFactory ?? null;
    this.saveData = SaveSystem.load();
    this.selectedLevel = Math.min(5, this.saveData.highestUnlockedLevel);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(
      68,
      window.innerWidth / window.innerHeight,
      0.08,
      55
    );

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.applyQuality(this.quality);

    this.audio = new AudioEngine();
    this.audio.setVolumes(
      this.saveData.masterVolume,
      this.saveData.musicVolume,
      this.saveData.sfxVolume
    );
    this.hud = new HUD(uiRoot);

    this.player = new PlayerController(canvas, {
      disablePointerLock: options?.disablePointerLock,
      onInteract: () => this.handleInteract(),
      onToggleFlashlight: () => this.handleToggleFlashlight(),
      onCycleFlashlightRange: (dir) => this.handleCycleRange(dir),
      onUseBattery: () => this.handleUseBattery(),
      onFootstep: (sprinting, crouching) => this.audio.playFootstep(sprinting, crouching),
      onPause: () => this.togglePause(),
    });

    window.addEventListener('resize', this.onResize);
    if (options?.startInTestMode) {
      this.isTestModeSession = true;
      this.startLevel(0);
    } else {
      this.showMainMenu();
    }
    this.loop();
  }

  setDirectorFactory(factory: DirectorFactory): void {
    this.directorFactory = factory;
  }

  private applyQuality(quality: GraphicsQuality): void {
    this.quality = quality;
    const maxDpr = quality === 'low' ? 1 : quality === 'medium' ? 1.25 : 1.75;
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, maxDpr));
    this.renderer.shadowMap.enabled = quality === 'high';
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.25;
  }

  private onResize = (): void => {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.applyQuality(this.quality);
  };

  showMainMenu(): void {
    this.cleanupLevel();
    this.mode = 'menu';
    this.isTestModeSession = false;
    this.player.setEnabled(false);
    if (document.pointerLockElement) {
      document.exitPointerLock?.();
    }

    const completedCount = this.saveData.completedLevels.length;
    const notesCount = this.saveData.discoveredNotes.length;

    this.uiRoot.innerHTML = `
      <div class="menu-overlay interactive">
        <div class="panel menu-card" style="max-height:92vh; overflow-y:auto;">
          <div>
            <div class="menu-title">DON'T LOOK BACK</div>
            <p class="menu-sub">
              First-person psychological horror. Power the emergency breakers, read the recovered logs, and survive The Green Entity.
            </p>
          </div>

          <div style="padding:12px; border:1px solid rgba(134,204,72,0.28); border-radius:6px; background:rgba(16,24,15,0.55);">
            <div class="menu-section-label" style="color:#9ed95e;">PLAY MODE — CAMPAIGN (${completedCount}/5 SECTORS • ${notesCount} LOGS)</div>
            <div class="menu-row" id="level-buttons" style="margin-bottom:10px;">
              ${LEVELS.map((lvl) => {
                const unlocked = lvl.id <= this.saveData.highestUnlockedLevel;
                const done = this.saveData.completedLevels.includes(lvl.id);
                const label = `${done ? '✓ ' : unlocked ? '' : '🔒 '}LVL ${lvl.id}`;
                return `<button class="btn ${
                  lvl.id === this.selectedLevel ? 'active' : ''
                }" data-level="${lvl.id}" ${
                  unlocked ? '' : 'style="opacity:0.55;" title="Complete previous sector or use Unlock All"'
                }>${label}</button>`;
              }).join('')}
            </div>
            <div class="menu-actions">
              <button class="btn primary" id="start-play-btn">PLAY SECTOR ${this.selectedLevel}</button>
              <button class="btn" id="unlock-all-btn" style="font-size:11px;">UNLOCK ALL SECTORS</button>
            </div>
          </div>

          <div style="padding:12px; border:1px solid rgba(160,180,150,0.2); border-radius:6px; background:rgba(12,15,13,0.55);">
            <div class="menu-section-label">TEST MODE — DEVELOPMENT & SANDBOX</div>
            <div class="menu-actions">
              <button class="btn" id="start-test-btn">ENTER TEST ROOM</button>
              <button class="btn" id="open-showcase-btn">CREATURE LAB</button>
            </div>
          </div>

          <div style="display:flex; flex-direction:column; gap:8px;">
            <div class="menu-section-label">Graphics (Chromebook Optimization)</div>
            <div class="menu-row" id="quality-buttons">
              ${(['low', 'medium', 'high'] as GraphicsQuality[])
                .map(
                  (q) =>
                    `<button class="btn ${
                      q === this.quality ? 'active' : ''
                    }" data-quality="${q}">${q.toUpperCase()}</button>`
                )
                .join('')}
            </div>
          </div>

          <div style="display:flex; flex-direction:column; gap:6px;">
            <div class="menu-section-label">Audio Settings</div>
            <div style="display:grid; grid-template-columns:1fr 1fr 1fr; gap:8px; font-size:11px; color:#aab7a7;">
              <label>Master <input id="vol-master" type="range" min="0" max="100" value="${Math.round(this.saveData.masterVolume * 100)}" style="width:100%"/></label>
              <label>Music <input id="vol-music" type="range" min="0" max="100" value="${Math.round(this.saveData.musicVolume * 100)}" style="width:100%"/></label>
              <label>SFX <input id="vol-sfx" type="range" min="0" max="100" value="${Math.round(this.saveData.sfxVolume * 100)}" style="width:100%"/></label>
            </div>
            <div>
              <button class="btn" id="toggle-mute-btn" style="padding:5px 10px; font-size:12px;">${
                this.audio.muted ? 'SOUND: OFF' : 'SOUND: ON'
              }</button>
            </div>
          </div>
        </div>
      </div>
    `;

    this.uiRoot.querySelectorAll<HTMLButtonElement>('[data-level]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const lvlId = Number(btn.dataset.level);
        if (lvlId > this.saveData.highestUnlockedLevel) return;
        this.selectedLevel = lvlId;
        this.uiRoot
          .querySelectorAll('[data-level]')
          .forEach((b) => b.classList.toggle('active', b === btn));
        const playBtn = this.uiRoot.querySelector('#start-play-btn');
        if (playBtn) playBtn.textContent = `PLAY SECTOR ${this.selectedLevel}`;
      });
    });

    this.uiRoot.querySelector('#unlock-all-btn')?.addEventListener('click', () => {
      this.saveData = { ...this.saveData, highestUnlockedLevel: 5 };
      SaveSystem.save(this.saveData);
      this.showMainMenu();
    });

    this.uiRoot.querySelectorAll<HTMLButtonElement>('[data-quality]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.applyQuality(btn.dataset.quality as GraphicsQuality);
        this.uiRoot
          .querySelectorAll('[data-quality]')
          .forEach((b) => b.classList.toggle('active', b === btn));
      });
    });

    const updateVol = () => {
      const m = Number((this.uiRoot.querySelector('#vol-master') as HTMLInputElement).value) / 100;
      const mu = Number((this.uiRoot.querySelector('#vol-music') as HTMLInputElement).value) / 100;
      const s = Number((this.uiRoot.querySelector('#vol-sfx') as HTMLInputElement).value) / 100;
      this.saveData = { ...this.saveData, masterVolume: m, musicVolume: mu, sfxVolume: s };
      SaveSystem.save(this.saveData);
      this.audio.setVolumes(m, mu, s);
    };
    this.uiRoot.querySelector('#vol-master')?.addEventListener('input', updateVol);
    this.uiRoot.querySelector('#vol-music')?.addEventListener('input', updateVol);
    this.uiRoot.querySelector('#vol-sfx')?.addEventListener('input', updateVol);

    this.uiRoot.querySelector('#start-play-btn')?.addEventListener('click', () => {
      this.audio.initOnUserGesture();
      this.isTestModeSession = false;
      this.startLevel(this.selectedLevel);
    });

    this.uiRoot.querySelector('#start-test-btn')?.addEventListener('click', () => {
      this.audio.initOnUserGesture();
      this.isTestModeSession = true;
      this.startLevel(0);
    });

    this.uiRoot.querySelector('#open-showcase-btn')?.addEventListener('click', () => {
      this.openShowcase();
    });

    const muteBtn = this.uiRoot.querySelector('#toggle-mute-btn');
    muteBtn?.addEventListener('click', () => {
      this.audio.initOnUserGesture();
      this.audio.setMuted(!this.audio.muted);
      if (muteBtn) muteBtn.textContent = this.audio.muted ? 'SOUND: OFF' : 'SOUND: ON';
    });
  }

  private openShowcase(): void {
    this.cleanupLevel();
    this.mode = 'showcase';
    this.player.setEnabled(false);
    this.showcase = new EntityShowcase(this.canvas, this.uiRoot, this.quality, () => {
      this.showcase = null;
      this.applyQuality(this.quality);
      this.showMainMenu();
    });
  }

  startLevel(levelId: number): void {
    this.cleanupLevel();
    const def =
      levelId === 0 ? TEST_ROOM : LEVELS.find((l) => l.id === levelId) ?? LEVELS[0];
    if (levelId > 0) this.selectedLevel = def.id;

    this.currentLevel = buildLevel(def, this.scene, this.quality);
    this.flashlight = new FlashlightSystem(this.scene, this.quality);
    this.fusesCollected = 0;
    this.hasKeycard = false;
    this.notesFound = 0;
    this.pacing = 'EXPLORATION';
    this.damageInvulnTimer = 0;
    this.quietAfterDisappearTimer = 0;
    this.manualAnimOverride = null;

    this.player.spawn(this.currentLevel.spawnPosition, -Math.PI / 2);
    this.player.setEnabled(true);
    this.canvas.focus();

    if (this.directorFactory) {
      this.directorHooks = this.directorFactory(
        this.scene,
        this.currentLevel,
        this.quality,
        this.audio,
        this.hud
      );
      if (levelId === 0 && this.directorHooks) {
        const ai = this.directorHooks.getAI();
        ai.position.copy(this.currentLevel.gridToWorld(4, 1, 0));
        ai.setState('OBSERVE');
      }
    }

    this.hud.mountInGame(def.name);
    if (this.isTestModeSession || levelId === 0) {
      this.mountTestControlsBar();
    }
    this.hud.showSubtitle(def.subtitle, 3600);
    this.mode = 'playing';
  }

  private mountTestControlsBar(): void {
    const panel = document.createElement('div');
    panel.className = 'panel interactive';
    panel.id = 'test-mode-panel';
    panel.style.cssText =
      'position:fixed; top:14px; right:14px; width:276px; max-height:calc(100vh - 96px); overflow-y:auto; padding:10px 12px; z-index:15;';
    const activeLvl = this.currentLevel?.definition.id ?? 0;
    panel.innerHTML = `
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">
        <span style="font-size:11px; font-weight:700; letter-spacing:0.1em; color:#9ed95e;">ANTIGRAVITY TEST ROOM</span>
        <button class="btn" id="tm-toggle" style="padding:2px 7px; font-size:10px;">${this.testPanelOpen ? 'HIDE' : 'SHOW'}</button>
      </div>
      <div id="tm-telemetry" style="font-size:10px; color:#9fb09d; margin-bottom:6px; font-family:monospace;">AI: -- • Anim: -- • --m</div>
      <div id="tm-body" style="display:${this.testPanelOpen ? 'flex' : 'none'}; flex-direction:column; gap:8px;">
        <div class="menu-section-label" style="margin:0;">Switch Room / Level</div>
        <div style="display:flex; flex-wrap:wrap; gap:4px;">
          <button class="btn ${activeLvl === 0 ? 'active' : ''}" data-tm-lvl="0" style="padding:3px 6px; font-size:10px;">TEST</button>
          <button class="btn ${activeLvl === 1 ? 'active' : ''}" data-tm-lvl="1" style="padding:3px 6px; font-size:10px;">L1</button>
          <button class="btn ${activeLvl === 2 ? 'active' : ''}" data-tm-lvl="2" style="padding:3px 6px; font-size:10px;">L2 UNDER</button>
          <button class="btn ${activeLvl === 3 ? 'active' : ''}" data-tm-lvl="3" style="padding:3px 6px; font-size:10px;">L3</button>
          <button class="btn ${activeLvl === 4 ? 'active' : ''}" data-tm-lvl="4" style="padding:3px 6px; font-size:10px;">L4</button>
          <button class="btn ${activeLvl === 5 ? 'active' : ''}" data-tm-lvl="5" style="padding:3px 6px; font-size:10px;">L5</button>
          <button class="btn" id="tm-lab" style="padding:3px 6px; font-size:10px;">LAB</button>
        </div>

        <div class="menu-section-label" style="margin:0;">Scare & Corner Triggers</div>
        <div style="display:grid; grid-template-columns:1fr 1fr; gap:4px;">
          <button class="btn" data-tm-scare="CORNER_AMBUSH" style="padding:4px 5px; font-size:10px;">Corner Ambush</button>
          <button class="btn" data-tm-scare="CORNER_CROUCH" style="padding:4px 5px; font-size:10px;">Corner Crouch</button>
          <button class="btn" data-tm-scare="QUICK_CROSSING" style="padding:4px 5px; font-size:10px;">Quick Crossing</button>
          <button class="btn" data-tm-scare="THE_PEEKER" style="padding:4px 5px; font-size:10px;">The Peeker</button>
          <button class="btn" data-tm-scare="BEHIND_YOU" style="padding:4px 5px; font-size:10px;">Behind You</button>
          <button class="btn" data-tm-scare="THE_FLICKER" style="padding:4px 5px; font-size:10px;">The Flicker</button>
          <button class="btn" data-tm-scare="FALSE_SAFE_ROOM" style="padding:4px 5px; font-size:10px;">False Safe</button>
          <button class="btn" id="tm-dance-stare" style="padding:4px 5px; font-size:10px;">Dance → Stare</button>
          <button class="btn danger" data-tm-scare="CHASE_INITIATION" style="grid-column:span 2; padding:4px 5px; font-size:10px;">Start Look-Back Chase</button>
        </div>

        <div class="menu-section-label" style="margin:0;">Full-Screen Jumpscares</div>
        <div style="display:grid; grid-template-columns:1fr 1fr 1fr; gap:4px;">
          <button class="btn danger" data-tm-jump="0" style="padding:4px; font-size:10px;">Jump 1</button>
          <button class="btn danger" data-tm-jump="1" style="padding:4px; font-size:10px;">Jump 2</button>
          <button class="btn danger" data-tm-jump="2" style="padding:4px; font-size:10px;">Jump 3</button>
        </div>

        <div class="menu-section-label" style="margin:0;">Entity Animations (All 9 States)</div>
        <div style="display:flex; flex-wrap:wrap; gap:4px;">
          <button class="btn active" data-tm-anim="AUTO" style="padding:3px 6px; font-size:10px;">AUTO AI</button>
          <button class="btn" data-tm-anim="IDLE" style="padding:3px 6px; font-size:10px;">IDLE</button>
          <button class="btn" data-tm-anim="DANCE" style="padding:3px 6px; font-size:10px;">DANCE</button>
          <button class="btn" data-tm-anim="STARE" style="padding:3px 6px; font-size:10px;">STARE</button>
          <button class="btn" data-tm-anim="HEAD_TILT" style="padding:3px 6px; font-size:10px;">TILT</button>
          <button class="btn" data-tm-anim="SNEAK" style="padding:3px 6px; font-size:10px;">SNEAK</button>
          <button class="btn" data-tm-anim="ALIEN_RUN" style="padding:3px 6px; font-size:10px;">ALIEN_RUN</button>
          <button class="btn" data-tm-anim="CHASE" style="padding:3px 6px; font-size:10px;">CHASE</button>
          <button class="btn" data-tm-anim="DISAPPEAR" style="padding:3px 6px; font-size:10px;">FADE</button>
          <button class="btn" data-tm-anim="JUMPSCARE" style="padding:3px 6px; font-size:10px;">SCARE</button>
        </div>

        <div style="display:flex; gap:4px;">
          <button class="btn" id="tm-range" style="flex:1; padding:4px 5px; font-size:10px;">Beam (R)</button>
          <button class="btn" id="tm-refill" style="flex:1; padding:4px 5px; font-size:10px;">Refill 100%</button>
          <button class="btn" id="tm-menu" style="flex:1; padding:4px 5px; font-size:10px;">MENU</button>
        </div>
      </div>
    `;
    this.uiRoot.appendChild(panel);

    const body = panel.querySelector('#tm-body') as HTMLElement;
    const tBtn = panel.querySelector('#tm-toggle') as HTMLButtonElement;
    tBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.testPanelOpen = !this.testPanelOpen;
      body.style.display = this.testPanelOpen ? 'flex' : 'none';
      tBtn.textContent = this.testPanelOpen ? 'HIDE' : 'SHOW';
    });

    panel.querySelectorAll<HTMLButtonElement>('[data-tm-lvl]').forEach((b) => {
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        this.audio.initOnUserGesture();
        this.startLevel(Number(b.dataset.tmLvl));
      });
    });

    panel.querySelector('#tm-lab')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.audio.initOnUserGesture();
      this.openShowcase();
    });

    const animBtns = panel.querySelectorAll<HTMLButtonElement>('[data-tm-anim]');
    const setAnimActive = (key: string) => {
      animBtns.forEach((x) => x.classList.toggle('active', x.dataset.tmAnim === key));
    };

    panel.querySelector('#tm-dance-stare')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.audio.initOnUserGesture();
      if (!this.directorHooks || !this.lastSnapshot || !this.flashlight) return;
      this.manualAnimOverride = null;
      setAnimActive('AUTO');
      this.directorHooks
        .getDirector()
        .triggerManualScare('DISTANT_OBSERVATION', this.lastSnapshot, this.flashlight);
      this.hud.showSubtitle('Look straight at it while it dances to trigger THE STARE!', 2400);
    });

    panel.querySelectorAll<HTMLButtonElement>('[data-tm-scare]').forEach((b) => {
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        this.audio.initOnUserGesture();
        if (!this.directorHooks || !this.lastSnapshot || !this.flashlight) return;
        this.manualAnimOverride = null;
        setAnimActive('AUTO');
        const type = b.dataset.tmScare as ScareEventType;
        this.directorHooks
          .getDirector()
          .triggerManualScare(type, this.lastSnapshot, this.flashlight);
        this.hud.showSubtitle(`Test Trigger: ${type.replace(/_/g, ' ')}`, 1800);
      });
    });

    panel.querySelectorAll<HTMLButtonElement>('[data-tm-jump]').forEach((b) => {
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        this.audio.initOnUserGesture();
        this.startFullScreenJumpscare(Number(b.dataset.tmJump));
      });
    });

    animBtns.forEach((b) => {
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        this.audio.initOnUserGesture();
        if (!this.directorHooks || !this.lastSnapshot || !this.currentLevel) return;
        const val = b.dataset.tmAnim!;
        setAnimActive(val);
        const ai = this.directorHooks.getAI();
        if (val === 'AUTO') {
          this.manualAnimOverride = null;
          ai.isScriptedOverride = false;
          ai.model.setOpacity(1);
          ai.animator.resetDisappear();
          ai.setState('PATROL');
        } else {
          const anim = val as EntityAnimState;
          const freezeArms = anim === 'STARE' && ai.animator.getState() === 'DANCE';
          this.manualAnimOverride = anim;
          ai.isScriptedOverride = true;
          ai.model.setOpacity(1);
          ai.animator.resetDisappear();
          if (!freezeArms) {
            const pos = this.lastSnapshot.position
              .clone()
              .addScaledVector(this.lastSnapshot.forward, 4.2);
            pos.y = 0;
            this.currentLevel.resolveCircleCollision(pos, 0.45);
            ai.position.copy(pos);
            if (anim !== 'STARE') {
              ai.yaw = Math.atan2(
                this.lastSnapshot.position.x - pos.x,
                this.lastSnapshot.position.z - pos.z
              );
            }
          }
          if (anim === 'STARE') {
            ai.updateNeckStareAngle(this.lastSnapshot.position);
          }
          ai.animator.setState(anim, freezeArms);
        }
      });
    });

    panel.querySelector('#tm-range')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.audio.initOnUserGesture();
      this.handleCycleRange(1);
    });

    panel.querySelector('#tm-refill')?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!this.flashlight) return;
      this.flashlight.battery = 100;
      this.flashlight.spareBatteries = Math.max(2, this.flashlight.spareBatteries);
      this.flashlight.isOn = true;
      this.hud.showSubtitle('Battery recharged 100%', 1200);
    });

    panel.querySelector('#tm-menu')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.showMainMenu();
    });
  }

  private cleanupLevel(): void {
    if (this.jumpscareLight) {
      this.scene.remove(this.jumpscareLight);
      this.jumpscareLight.dispose();
      this.jumpscareLight = null;
    }
    this.camera.rotation.set(0, 0, 0);
    if (this.directorHooks) {
      this.directorHooks.dispose();
      this.directorHooks = null;
    }
    if (this.flashlight) {
      this.flashlight.dispose(this.scene);
      this.flashlight = null;
    }
    if (this.currentLevel) {
      this.currentLevel.dispose();
      this.currentLevel = null;
    }
  }

  private togglePause(): void {
    if (document.getElementById('lore-modal')) return;
    if (this.mode === 'playing') {
      this.mode = 'paused';
      this.player.setEnabled(false);
      const overlay = document.createElement('div');
      overlay.className = 'menu-overlay interactive';
      overlay.id = 'pause-overlay';
      overlay.innerHTML = `
        <div class="panel menu-card" style="max-width: 380px;">
          <div class="menu-title" style="font-size: 24px;">PAUSED</div>
          <p class="menu-sub">${this.currentLevel?.definition.name ?? ''}</p>
          <div class="menu-actions">
            <button class="btn primary" id="resume-btn">RESUME</button>
            <button class="btn" id="restart-btn">RESTART LEVEL</button>
            <button class="btn danger" id="quit-btn">MAIN MENU</button>
          </div>
        </div>
      `;
      this.uiRoot.appendChild(overlay);
      overlay.querySelector('#resume-btn')?.addEventListener('click', () => {
        overlay.remove();
        this.mode = 'playing';
        this.player.setEnabled(true);
      });
      overlay.querySelector('#restart-btn')?.addEventListener('click', () => {
        overlay.remove();
        this.startLevel(this.currentLevel?.definition.id ?? this.selectedLevel);
      });
      overlay.querySelector('#quit-btn')?.addEventListener('click', () => {
        overlay.remove();
        this.showMainMenu();
      });
    } else if (this.mode === 'paused') {
      this.uiRoot.querySelector('#pause-overlay')?.remove();
      this.mode = 'playing';
      this.player.setEnabled(true);
    }
  }

  private handleToggleFlashlight(): void {
    if (!this.flashlight) return;
    this.audio.initOnUserGesture();
    const ok = this.flashlight.toggle();
    this.audio.playFlashlightClick();
    if (!ok) {
      this.hud.showSubtitle('Battery depleted — find a spare battery.', 1800);
    }
  }

  private handleCycleRange(dir: 1 | -1): void {
    if (!this.flashlight) return;
    this.flashlight.cycleRange(dir);
    this.audio.playFlashlightClick();
    this.hud.showSubtitle(`Beam focus: ${this.flashlight.getRangeLabel()}`, 1200);
  }

  private handleUseBattery(): void {
    if (!this.flashlight) return;
    if (this.flashlight.useSpareBattery()) {
      this.audio.playPickup('battery');
      this.hud.showSubtitle('Loaded spare battery (+60%).', 1500);
    }
  }

  private findNearbyInteractable(): {
    collectible?: CollectibleSpawn;
    lockedDoor?: LockedDoorRef;
    atExit?: boolean;
  } {
    if (!this.currentLevel) return {};
    const px = this.player.position.x;
    const pz = this.player.position.z;

    for (const c of this.currentLevel.collectibles) {
      if (c.collected) continue;
      const dist = Math.hypot(c.position.x - px, c.position.z - pz);
      if (dist < 2.1) {
        return { collectible: c };
      }
    }

    for (const d of this.currentLevel.lockedDoors) {
      if (d.unlocked) continue;
      const dist = Math.hypot(d.position.x - px, d.position.z - pz);
      if (dist < 2.4) {
        return { lockedDoor: d };
      }
    }

    const exitDist = Math.hypot(
      this.currentLevel.exitPosition.x - px,
      this.currentLevel.exitPosition.z - pz
    );
    if (exitDist < 2.3) {
      return { atExit: true };
    }

    return {};
  }

  private handleInteract(): void {
    if (!this.currentLevel || !this.flashlight) return;
    this.audio.initOnUserGesture();
    const target = this.findNearbyInteractable();

    if (target.collectible) {
      const c = target.collectible;
      if (c.kind === 'battery') {
        c.collected = true;
        if (c.mesh) c.mesh.visible = false;
        this.flashlight.addSpareBattery(1);
        this.audio.playPickup('battery');
        this.hud.showSubtitle('Picked up Battery (+1 spare / recharge).', 1700);
      } else if (c.kind === 'keycard') {
        c.collected = true;
        if (c.mesh) c.mesh.visible = false;
        this.hasKeycard = true;
        this.audio.playPickup('battery');
        this.hud.showSubtitle('Picked up Maintenance Security Keycard.', 2400);
      } else if (c.kind === 'lore') {
        if (!c.collected) {
          c.collected = true;
          this.notesFound++;
          if (c.loreTitle) {
            this.saveData = SaveSystem.recordNote(this.saveData, c.loreTitle);
          }
        }
        this.audio.playPickup('battery');
        this.hud.showLoreModal(
          c.loreCategory ?? 'LOG',
          c.loreTitle ?? 'Recovered Note',
          c.loreBody ?? ''
        );
      } else {
        c.collected = true;
        this.fusesCollected++;
        this.currentLevel.setFuseActivatedVisual(c);
        this.audio.playPickup('fuse');
        if (this.fusesCollected >= this.currentLevel.definition.requiredFuses) {
          this.currentLevel.setExitUnlockedVisual(true);
          this.hud.showSubtitle('EXIT UNLOCKED! Make your way to the green EXIT sign.', 3200);
        } else {
          this.hud.showSubtitle(
            `Breaker powered (${this.fusesCollected}/${this.currentLevel.definition.requiredFuses}).`,
            1800
          );
        }
      }
    } else if (target.lockedDoor) {
      if (this.hasKeycard) {
        this.currentLevel.unlockDoor(target.lockedDoor);
        this.audio.playPickup('fuse');
        this.hud.showSubtitle('Maintenance Door unlocked with Keycard.', 2000);
      } else {
        this.hud.showSubtitle('Locked — requires Blue Security Keycard.', 2200);
      }
    } else if (target.atExit) {
      if (this.fusesCollected >= this.currentLevel.definition.requiredFuses) {
        this.handleLevelWin();
      } else {
        this.hud.showSubtitle(
          `Exit locked — power ${
            this.currentLevel.definition.requiredFuses - this.fusesCollected
          } more breaker(s).`,
          2000
        );
      }
    }
  }

  private handleLevelWin(): void {
    this.mode = 'won';
    this.player.setEnabled(false);

    const lvlId = this.currentLevel?.definition.id ?? this.selectedLevel;
    if (!this.isTestModeSession && lvlId > 0) {
      this.saveData = SaveSystem.markLevelCompleted(this.saveData, lvlId);
    }

    const hasNext = lvlId > 0 && lvlId < LEVELS.length;

    const overlay = document.createElement('div');
    overlay.className = 'menu-overlay interactive';
    overlay.innerHTML = `
      <div class="panel menu-card" style="max-width: 440px;">
        <div class="menu-title" style="font-size: 26px;">
          ${hasNext ? 'SECTOR CLEARED' : lvlId === 0 ? 'TEST COMPLETE' : 'YOU ESCAPED'}
        </div>
        <p class="menu-sub">
          ${
            hasNext
              ? `You survived ${this.currentLevel?.definition.name}. Progress saved.`
              : lvlId === 0
              ? 'Sandbox objectives complete.'
              : 'You survived all 5 sectors of DON\'T LOOK BACK and uncovered the facility archive.'
          }
        </p>
        <div class="menu-actions">
          ${
            hasNext
              ? `<button class="btn primary" id="next-lvl-btn">CONTINUE TO LEVEL ${
                  lvlId + 1
                }</button>`
              : ''
          }
          <button class="btn" id="menu-btn">MAIN MENU</button>
        </div>
      </div>
    `;
    this.uiRoot.appendChild(overlay);

    overlay.querySelector('#next-lvl-btn')?.addEventListener('click', () => {
      this.startLevel(lvlId + 1);
    });
    overlay.querySelector('#menu-btn')?.addEventListener('click', () => {
      this.showMainMenu();
    });
  }

  private startFullScreenJumpscare(forcedVariant?: number): void {
    if (!this.directorHooks || this.mode === 'jumpscare' || this.mode === 'caught') return;
    this.mode = 'jumpscare';
    this.jumpscareTimer = 0;
    this.jumpscareDuration = 1.15;
    this.jumpscareVariant = forcedVariant ?? Math.floor(Math.random() * 3);

    this.player.setEnabled(false);
    if (document.pointerLockElement) {
      document.exitPointerLock?.();
    }

    const ai = this.directorHooks.getAI();
    ai.isScriptedOverride = true;
    ai.model.setOpacity(1);
    ai.animator.resetDisappear();
    ai.animator.setState('JUMPSCARE');

    // Dedicated close-up scare light so face, glossy black eyes & jagged teeth fill the frame cleanly
    this.jumpscareLight = new THREE.PointLight(0xd9f2c2, 18, 4.5, 1.0);
    this.scene.add(this.jumpscareLight);

    this.hud.triggerScareFlash(420);
    this.audio.playJumpscareRoar(this.jumpscareVariant);
  }

  private updateFullScreenJumpscare(dt: number): void {
    if (!this.directorHooks) return;
    this.jumpscareTimer += dt;

    const t = Math.min(1, this.jumpscareTimer / this.jumpscareDuration);
    const lunge = 1 - Math.pow(1 - Math.min(1, t * 4.5), 3);

    // Position entity directly in front of camera so its face fills almost the whole screen
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion);

    const startDist = 1.45;
    const endDist = 0.43;
    const dist = THREE.MathUtils.lerp(startDist, endDist, lunge);

    const ai = this.directorHooks.getAI();
    const model = this.directorHooks.getEntityModel();

    // Head target is ~1.88m above root
    let yShift = -1.84;
    let xOffset = 0;
    let headRoll = 0;

    if (this.jumpscareVariant === 1) {
      // Tilted corner ambush lunge
      xOffset = (1 - lunge) * -0.25;
      headRoll = 0.38;
      yShift = -1.81;
    } else if (this.jumpscareVariant === 2) {
      // Low pounce upward into lens
      yShift = THREE.MathUtils.lerp(-2.22, -1.83, lunge);
      headRoll = -0.22;
    }

    ai.position
      .copy(this.camera.position)
      .addScaledVector(forward, dist)
      .addScaledVector(right, xOffset);
    ai.position.y = this.camera.position.y + yShift;

    ai.yaw = Math.atan2(
      this.camera.position.x - ai.position.x,
      this.camera.position.z - ai.position.z
    );

    model.rig.root.position.copy(ai.position);
    model.rig.root.rotation.y = ai.yaw;
    ai.animator.update(dt, this.camera.position);
    model.rig.head.rotation.z += headRoll;

    if (this.jumpscareLight) {
      this.jumpscareLight.position
        .copy(this.camera.position)
        .addScaledVector(forward, 0.12);
    }

    // Intense short camera shake impact
    const shakeAmp = (1 - t) * 0.085;
    this.camera.rotation.z = Math.sin(this.jumpscareTimer * 58) * shakeAmp;
    this.camera.rotation.x = this.player.pitch + Math.cos(this.jumpscareTimer * 49) * shakeAmp * 0.65;

    if (this.jumpscareTimer >= this.jumpscareDuration) {
      this.finishJumpscareToGameOver();
    }
  }

  private finishJumpscareToGameOver(): void {
    if (this.jumpscareLight) {
      this.scene.remove(this.jumpscareLight);
      this.jumpscareLight.dispose();
      this.jumpscareLight = null;
    }
    this.camera.rotation.z = 0;
    this.mode = 'caught';
    this.player.setEnabled(false);

    const restartLevelId = this.currentLevel?.definition.id ?? this.selectedLevel;
    const levelTitle = this.currentLevel?.definition.name ?? 'the dark';

    const overlay = document.createElement('div');
    overlay.className = 'menu-overlay interactive';
    overlay.innerHTML = `
      <div class="panel menu-card" style="max-width: 440px; border-color: rgba(210,70,60,0.5);">
        <div class="menu-title" style="font-size: 28px; color: #e26d66;">GAME OVER</div>
        <p class="menu-sub">
          The Green Entity caught you in <strong>${levelTitle}</strong>.<br/>
          Retrying will restart only this sector while keeping your completed progress.
        </p>
        <div class="menu-actions">
          <button class="btn primary" id="retry-btn">RETRY ${restartLevelId === 0 ? 'TEST ROOM' : `SECTOR ${restartLevelId}`}</button>
          <button class="btn danger" id="menu-btn">MAIN MENU</button>
        </div>
      </div>
    `;
    this.uiRoot.appendChild(overlay);
    overlay.querySelector('#retry-btn')?.addEventListener('click', () => {
      this.startLevel(restartLevelId);
    });
    overlay.querySelector('#menu-btn')?.addEventListener('click', () => {
      this.showMainMenu();
    });
  }

  private handleCaught(): void {
    this.damageInvulnTimer = 2.6;
    this.player.health = Math.max(0, this.player.health - 1);

    if (this.player.health > 0) {
      this.hud.triggerScareFlash(320);
      this.audio.playScareSting(true);
      this.hud.showSubtitle('IT GRAZED YOU — RUN!', 2200);
      return;
    }

    this.startFullScreenJumpscare();
  }

  private loop = (): void => {
    this.animId = requestAnimationFrame(this.loop);
    if (this.mode === 'showcase') return;

    const now = performance.now();
    const dt = Math.min((now - this.lastTime) / 1000, 0.05);
    this.lastTime = now;

    if (this.mode === 'jumpscare') {
      this.updateFullScreenJumpscare(dt);
      this.renderer.render(this.scene, this.camera);
      return;
    }

    if (this.mode === 'playing' && this.currentLevel && this.flashlight) {
      this.player.update(dt, this.camera, this.currentLevel);
      this.flashlight.update(dt, this.camera);

      for (const c of this.currentLevel.collectibles) {
        if (!c.collected && (c.kind === 'battery' || c.kind === 'keycard') && c.mesh) {
          c.mesh.rotation.y += dt * 1.4;
          c.mesh.position.y = 0.34 + Math.sin(now * 0.003 + c.position.x) * 0.04;
        }
      }

      const gridCell = this.currentLevel.worldToGrid(this.player.position);
      const snapshot: PlayerSnapshot = {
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
        health: this.player.health,
        fusesCollected: this.fusesCollected,
        fusesRequired: this.currentLevel.definition.requiredFuses,
        hasKeycard: this.hasKeycard,
        notesFound: this.notesFound,
        inSafeRoom: this.currentLevel.isSafeCell(gridCell.gx, gridCell.gz),
      };
      this.lastSnapshot = snapshot;

      let flickerBoost = 0;
      let entityDistance = 99;
      let caught = false;
      let isDancing = false;
      let isStaring = false;

      if (this.directorHooks) {
        const ai = this.directorHooks.getAI();
        if (this.manualAnimOverride) {
          const res = ai.update(dt, snapshot, this.camera.position);
          entityDistance = res.distanceToPlayer;
        } else {
          const res = this.directorHooks.update(
            dt,
            snapshot,
            this.currentLevel,
            this.flashlight,
            this.camera
          );
          this.pacing = res.pacing;
          entityDistance = res.entityDistance;
          flickerBoost = res.flickerBoost;
          caught = res.caughtPlayer;
        }

        const animState = ai.animator.getState();
        isDancing = animState === 'DANCE';
        isStaring = animState === 'STARE';

        const telEl = this.uiRoot.querySelector('#tm-telemetry');
        if (telEl) {
          telEl.textContent = `AI: ${ai.aiState} • Anim: ${animState} • ${entityDistance.toFixed(1)}m`;
        }

        if (ai.justVanishedQuietly) {
          ai.justVanishedQuietly = false;
          this.quietAfterDisappearTimer = 4.2;
        }
      }

      this.quietAfterDisappearTimer = Math.max(0, this.quietAfterDisappearTimer - dt);
      this.currentLevel.updateLights(dt, this.player.position, flickerBoost);
      this.audio.updateAtmosphere(
        this.pacing,
        entityDistance,
        this.quietAfterDisappearTimer > 0,
        dt,
        isDancing,
        isStaring
      );

      if (this.damageInvulnTimer > 0) {
        this.damageInvulnTimer -= dt;
      } else if (caught) {
        this.handleCaught();
      }

      const target = this.findNearbyInteractable();
      let prompt: string | null = null;
      if (target.collectible) {
        if (target.collectible.kind === 'battery') prompt = '[E] Pick up Battery';
        else if (target.collectible.kind === 'keycard')
          prompt = '[E] Pick up Security Keycard';
        else if (target.collectible.kind === 'lore')
          prompt = `[E] Read ${target.collectible.loreTitle ?? 'Document'}`;
        else prompt = '[E] Activate Power Breaker';
      } else if (target.lockedDoor) {
        prompt = this.hasKeycard
          ? '[E] Unlock Maintenance Door'
          : 'LOCKED — Needs Security Keycard';
      } else if (target.atExit) {
        prompt =
          this.fusesCollected >= this.currentLevel.definition.requiredFuses
            ? '[E] Escape Sector'
            : `EXIT LOCKED (${this.fusesCollected}/${this.currentLevel.definition.requiredFuses} Breakers)`;
      }

      this.hud.update(snapshot, this.pacing, this.flashlight.getRangeLabel(), prompt);
    }

    this.renderer.render(this.scene, this.camera);
  };

  dispose(): void {
    cancelAnimationFrame(this.animId);
    window.removeEventListener('resize', this.onResize);
    this.showcase?.dispose();
    this.cleanupLevel();
    this.player.dispose();
    this.audio.dispose();
    this.renderer.dispose();
  }
}
