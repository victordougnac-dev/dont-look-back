import * as THREE from 'three';
import {
  ChaseStyle,
  CollectibleSpawn,
  EntityAnimState,
  GameSaveData,
  GraphicsQuality,
  HorrorPacingState,
  KeybindAction,
  PlayerSnapshot,
  RadarSize,
  ScareEventType,
  TouchControlsMode,
} from '../types';
import { LEVELS, TEST_ROOM } from '../world/LevelData';
import { BuiltLevel, LockedDoorRef, buildLevel } from '../world/LevelBuilder';
import { FlashlightSystem } from '../systems/FlashlightSystem';
import { AudioEngine, FootstepSurface } from '../systems/AudioEngine';
import { PlayerController } from './PlayerController';
import { HUD } from '../ui/HUD';
import { EntityShowcase } from '../entity/EntityShowcase';
import { GreenEntityAI } from '../entity/GreenEntityAI';
import { GreenEntityModel } from '../entity/GreenEntityModel';
import { ScareDirector } from '../systems/ScareDirector';
import { SaveSystem, formatKeyCode } from './SaveSystem';
import { IntroSequence } from './IntroSequence';
import { crazyGames } from '../services/CrazyGamesService';
import {
  EncounterMemoryState,
  createEncounterMemory,
} from '../systems/DynamicHorrorDirector';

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
    directJumpscare?: boolean;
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
  hud: HUD,
  sharedMemory?: EncounterMemoryState
) => ActiveDirectorHooks;

const TEMP_INSPECT_ENABLED = false;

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
  private encounterMemory: EncounterMemoryState = createEncounterMemory();

  private quality: GraphicsQuality = 'medium';
  private selectedLevel = 1;
  private isTestModeSession = false;
  private isInspectSafeMode = false;
  private isElevatorPreviewMode = false;
  private inspectSafeInTestMode = TEMP_INSPECT_ENABLED;
  private currentLevel: BuiltLevel | null = null;
  private flashlight: FlashlightSystem | null = null;
  private directorHooks: ActiveDirectorHooks | null = null;
  private directorFactory: DirectorFactory | null = null;

  private pacing: HorrorPacingState = 'EXPLORATION';
  private fusesCollected = 0;
  private hasKeycard = false;
  private notesFound = 0;
  private mode:
    | 'intro'
    | 'waking'
    | 'menu'
    | 'playing'
    | 'paused'
    | 'won'
    | 'jumpscare'
    | 'caught'
    | 'elevator'
    | 'ending'
    | 'showcase' = 'menu';
  private showcase: EntityShowcase | null = null;
  private intro: IntroSequence | null = null;
  private wakeTimer = 0;
  private wakeCurtain: HTMLDivElement | null = null;

  // Elevator open -> walk in -> lock inside -> monster corridor ambush -> descend -> arrive state
  private elevatorPhase:
    | 'none'
    | 'door_opening'
    | 'door_open'
    | 'closing_ambush'
    | 'descending'
    | 'arriving' = 'none';
  private exitDoorProgress = 0;
  private arrivalDoorProgress = 1;
  private elevatorTimer = 0;
  private elevatorAmbushStartX = 0;
  private elevatorAmbushShrieked = false;
  private elevatorDoorsSlammed = false;
  private elevatorArrivalOpened = false;
  private elevatorAdRequested = false;
  private elevatorCurtain: HTMLDivElement | null = null;
  private elevatorLight: THREE.PointLight | null = null;

  // Final surface-elevator typewriter + jumpscare ending state
  private endingPhase:
    | 'none'
    | 'hold_black'
    | 'typing'
    | 'line_pause'
    | 'pre_scare'
    | 'jumpscare'
    | 'out_black' = 'none';
  private endingTimer = 0;
  private endingOverlay: HTMLDivElement | null = null;
  private endingLineEls: HTMLDivElement[] = [];
  private endingCursorEl: HTMLSpanElement | null = null;
  private endingLineIdx = 0;
  private endingCharIdx = 0;
  private endingCharDelay = 0;
  private endingLight: THREE.PointLight | null = null;

  // Keybind capture UI state (active only in Settings)
  private listeningKeyAction: KeybindAction | null = null;
  private pendingConflict: {
    action: KeybindAction;
    newCode: string;
    conflictingAction: KeybindAction;
  } | null = null;
  private keybindCaptureHandler: ((e: KeyboardEvent) => void) | null = null;

  // Full-screen jumpscare & death transition state
  private jumpscareTimer = 0;
  private jumpscareDuration = 1.15;
  private jumpscareVariant = 0;
  private jumpscareLight: THREE.PointLight | null = null;
  private jumpscareStartYaw = 0;
  private jumpscareTargetYaw = 0;
  private jumpscareStartPitch = 0;
  private jumpscareAutoTurn = false;
  private jumpscareStartDist = 2.25;
  private deathBlackoutCurtain: HTMLDivElement | null = null;
  private deathBlackoutTimeout = 0;

  // CrazyGames ad, orientation lock & touch device state
  private adPaused = false;
  private orientationPaused = false;
  private playerDisabledByOrientation = false;
  private orientationOverlay: HTMLDivElement | null = null;
  private detectedTouchDevice = false;
  private platformMuteUnsub: (() => void) | null = null;

  // Quiet audio timer after mid-chase disappearance
  private quietAfterDisappearTimer = 0;
  private lastSnapshot: PlayerSnapshot | null = null;
  private manualAnimOverride: EntityAnimState | null = null;
  private testPanelOpen = typeof window !== 'undefined' ? window.innerWidth >= 560 : true;

  private animId = 0;
  private lastTime = performance.now();
  private damageInvulnTimer = 0;

  constructor(
    canvas: HTMLCanvasElement,
    uiRoot: HTMLElement,
    directorFactory?: DirectorFactory,
    options?: {
      startInTestMode?: boolean;
      startAtFinalElevatorTest?: boolean;
      disablePointerLock?: boolean;
      startOnMenu?: boolean;
      allowTestModeButton?: boolean;
    }
  ) {
    this.canvas = canvas;
    this.uiRoot = uiRoot;
    this.directorFactory = directorFactory ?? null;
    this.saveData = SaveSystem.load();
    this.quality = this.saveData.quality;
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
    this.hud.setRadarConfig(this.saveData.radarEnabled, this.saveData.radarSize);

    this.player = new PlayerController(canvas, {
      disablePointerLock: options?.disablePointerLock,
      keybinds: this.saveData.keybinds,
      mouseSensitivity: this.saveData.mouseSensitivity,
      onInteract: () => this.handleInteract(),
      onCycleFlashlightRange: (dir) => this.handleCycleRange(dir),
      onUseBattery: () => this.handleUseBattery(),
      onFootstep: (sprinting, crouching, onStairs) => {
        const id = this.currentLevel?.definition.id ?? 1;
        const surface: FootstepSurface =
          id === 1
            ? 'office'
            : id === 2
            ? 'wet_tile'
            : id === 3
            ? 'tile'
            : id === 5
            ? 'metal'
            : 'concrete';
        this.audio.playFootstep(sprinting, crouching, surface, onStairs);
      },
      onPause: () => this.togglePause(),
    });

    this.hud.setTouchCallbacks({
      onJoystickMove: (r, f) => this.player.setTouchJoystick(r, f),
      onLookDelta: (dx, dy) => this.player.addLookDelta(dx, dy),
      onToggleSprint: () => this.player.setTouchSprint(!this.player.getTouchSprint()),
      onToggleCrouch: () => this.player.setTouchCrouch(!this.player.getTouchCrouch()),
      onInteract: () => this.player.triggerInteract(),
      onCycleBeam: () => this.player.triggerCycleFlashlightRange(),
      onUseBattery: () => this.player.triggerUseBattery(),
      onPause: () => this.togglePause(),
      onUserGesture: () => this.audio.initOnUserGesture(),
    });

    if (typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches) {
      this.detectedTouchDevice = true;
    }
    this.syncTouchControlsMode();
    this.syncOrientationLock();

    window.addEventListener('resize', this.onResize);
    window.addEventListener('orientationchange', this.onResize);
    window.screen?.orientation?.addEventListener?.('change', this.onResize);
    window.addEventListener('keydown', this.onPauseKeyDown);
    window.addEventListener('pointerdown', this.onGlobalPointerDown, true);
    window.addEventListener('touchend', this.onGlobalAudioUnlock, true);
    window.addEventListener('click', this.onGlobalAudioUnlock, true);
    window.addEventListener('keydown', this.onGlobalAudioUnlock, true);
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    canvas.addEventListener('contextmenu', this.onPreventContextMenu);
    uiRoot.addEventListener('contextmenu', this.onPreventContextMenu);

    void this.initCrazyGames();

    const urlSearch = typeof window !== 'undefined' ? window.location.search : '';
    const urlTest = urlSearch.includes('test=1');
    const urlFinalElevatorTest = urlSearch.includes('elevatorTest=5');
    if (options?.startAtFinalElevatorTest || urlFinalElevatorTest) {
      this.isTestModeSession = false;
      this.isInspectSafeMode = true;
      this.isElevatorPreviewMode = true;
      this.startLevel(5, false, false, true);
    } else if (options?.startInTestMode || urlTest) {
      this.isTestModeSession = true;
      this.isInspectSafeMode = TEMP_INSPECT_ENABLED && this.inspectSafeInTestMode;
      this.startLevel(0);
    } else {
      // Landing on Play / Settings lets first tap unlock mobile audio cleanly
      this.showMainMenu();
    }

    (window as unknown as Record<string, unknown>).__DLB_PERF__ = () => ({
      mode: this.mode,
      quality: this.quality,
      levelId: this.currentLevel?.definition.id ?? null,
      calls: this.renderer.info.render.calls,
      triangles: this.renderer.info.render.triangles,
      geometries: this.renderer.info.memory.geometries,
      textures: this.renderer.info.memory.textures,
    });
    this.loop();
  }

  private async initCrazyGames(): Promise<void> {
    await crazyGames.init();
    crazyGames.loadingStart();

    // Sync cloud save data if CrazyGames SDK loaded saved data
    const prevMode = this.mode;
    const latestSave = SaveSystem.load();
    this.saveData = latestSave;
    this.quality = latestSave.quality;
    this.applyQuality(this.quality);
    this.audio.setVolumes(
      latestSave.masterVolume,
      latestSave.musicVolume,
      latestSave.sfxVolume
    );
    this.player.setKeybinds(latestSave.keybinds);
    this.player.setMouseSensitivity(latestSave.mouseSensitivity);
    this.hud.setRadarConfig(latestSave.radarEnabled, latestSave.radarSize);

    this.platformMuteUnsub = crazyGames.onPlatformMuteChange((muted) => {
      this.audio.setSdkMuted(muted);
      const muteBtn = this.uiRoot.querySelector('#toggle-mute-btn');
      if (muteBtn) {
        muteBtn.textContent = this.audio.isSdkMuted()
          ? 'SOUND: MUTED (PLATFORM)'
          : this.audio.muted
          ? 'SOUND: OFF'
          : 'SOUND: ON';
      }
    });

    if (crazyGames.isMobileOrTablet()) {
      this.detectedTouchDevice = true;
    }
    this.syncTouchControlsMode();
    this.syncOrientationLock();

    const pct = Math.round((this.saveData.completedLevels.length / LEVELS.length) * 100);
    crazyGames.reportCompletion(pct);

    if (prevMode === 'menu') {
      this.showMainMenu('main');
    }
    crazyGames.loadingStop();
  }

  private resolveTouchEnabled(): boolean {
    if (this.saveData.touchControls === 'on') return true;
    if (this.saveData.touchControls === 'off') return false;
    return this.detectedTouchDevice || crazyGames.isMobileOrTablet();
  }

  private syncTouchControlsMode(): void {
    const enabled = this.resolveTouchEnabled();
    this.hud.setTouchEnabled(enabled);
    this.player.setTouchInputMode(enabled);
  }

  private isTouchOrMobileViewport(): boolean {
    if (typeof window === 'undefined') return false;
    if (this.detectedTouchDevice || crazyGames.isMobileOrTablet()) return true;
    if (window.matchMedia?.('(pointer: coarse)').matches) return true;
    const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
    if (/Android|iPhone|iPad|iPod|Mobile|Tablet/i.test(ua)) return true;
    return Math.min(window.innerWidth, window.innerHeight) <= 540;
  }

  private shouldEnforceLandscape(): boolean {
    if (typeof window === 'undefined') return false;
    return this.isTouchOrMobileViewport() && window.innerHeight > window.innerWidth;
  }

  private syncOrientationLock(): void {
    const shouldPause = this.shouldEnforceLandscape();
    if (shouldPause === this.orientationPaused) return;
    this.orientationPaused = shouldPause;
    this.audio.setOrientationPaused(shouldPause);

    if (shouldPause) {
      if (this.mode === 'playing') {
        this.player.setEnabled(false);
        this.playerDisabledByOrientation = true;
        crazyGames.gameplayStop();
      }
      if (!this.orientationOverlay && typeof document !== 'undefined' && document.body) {
        const el = document.createElement('div');
        el.id = 'orientation-lock-overlay';
        el.className = 'orientation-lock-overlay';
        el.innerHTML = `
          <div class="orientation-lock-card">
            <div class="orientation-lock-badge">LANDSCAPE ONLY</div>
            <svg class="orientation-lock-icon" viewBox="0 0 64 64" fill="none" aria-hidden="true">
              <rect x="20" y="10" width="24" height="44" rx="4" stroke="currentColor" stroke-width="2.8" />
              <circle cx="32" cy="48" r="2" fill="currentColor" />
              <path d="M12 28C10 19 16 10 25 8" stroke="#ff9c3b" stroke-width="2.5" stroke-linecap="round" />
              <path d="M22 5L26 8L22 11" stroke="#ff9c3b" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
            <h2 class="orientation-lock-title">ROTATE YOUR DEVICE</h2>
            <p class="orientation-lock-desc">
              <strong>DON'T LOOK BACK</strong> can only be played in landscape mode.
            </p>
            <p class="orientation-lock-sub">
              Your game is paused — turn your screen horizontally to continue right where you left off.
            </p>
          </div>
        `;
        document.body.appendChild(el);
        this.orientationOverlay = el;
      }
    } else {
      if (this.orientationOverlay) {
        this.orientationOverlay.remove();
        this.orientationOverlay = null;
      }
      this.lastTime = performance.now();
      if (this.playerDisabledByOrientation) {
        this.playerDisabledByOrientation = false;
        if (this.mode === 'playing') {
          this.player.setEnabled(true);
          crazyGames.gameplayStart();
        }
      }
    }
  }

  private onGlobalPointerDown = (e: PointerEvent): void => {
    this.audio.initOnUserGesture(e.pointerType !== 'touch');
    if (e.pointerType === 'touch' && !this.detectedTouchDevice) {
      this.detectedTouchDevice = true;
      this.syncTouchControlsMode();
      this.syncOrientationLock();
    }
  };

  private onGlobalAudioUnlock = (): void => {
    this.audio.initOnUserGesture(true);
  };

  private onVisibilityChange = (): void => {
    this.audio.setVisibilityMuted(document.hidden);
  };

  private onPreventContextMenu = (e: Event): void => {
    e.preventDefault();
  };

  setDirectorFactory(factory: DirectorFactory): void {
    this.directorFactory = factory;
  }

  private applyQuality(quality: GraphicsQuality): void {
    this.quality = quality;
    const maxDpr = quality === 'low' ? 1 : quality === 'medium' ? 1.25 : 1.75;
    this.camera.far = quality === 'low' ? 34 : quality === 'medium' ? 46 : 56;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, maxDpr));
    this.renderer.shadowMap.enabled = quality === 'high';
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.25;
  }

  private onPauseKeyDown = (e: KeyboardEvent): void => {
    if ((this.mode !== 'playing' && this.mode !== 'paused') || e.repeat) return;
    const kb = this.saveData.keybinds;
    const isBoundOther = (code: string) =>
      (Object.keys(kb) as KeybindAction[]).some((a) => a !== 'pause' && kb[a] === code);
    if (
      e.code === kb.pause ||
      (e.code === 'Escape' && !isBoundOther('Escape')) ||
      (e.code === 'KeyP' && !isBoundOther('KeyP'))
    ) {
      e.preventDefault();
      this.togglePause();
    }
  };

  private onResize = (): void => {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.intro?.onResize(window.innerWidth, window.innerHeight);
    this.applyQuality(this.quality);
    this.syncOrientationLock();
  };

  private startIntro(startSector1After: boolean): void {
    this.cleanupLevel();
    this.uiRoot.innerHTML = '';
    this.mode = 'intro';
    this.isTestModeSession = false;
    this.player.setEnabled(false);
    if (document.pointerLockElement) {
      document.exitPointerLock?.();
    }

    // Opening animation cannot be skipped
    const allowSkip = false;
    this.intro = new IntroSequence(
      this.uiRoot,
      this.audio,
      this.quality,
      allowSkip,
      () => {
        this.intro = null;
        this.saveData = SaveSystem.markIntroSeen(this.saveData);
        if (startSector1After) {
          this.saveData = SaveSystem.markStartedGame(this.saveData, 1);
          this.startLevel(1, true);
        } else {
          this.showMainMenu();
        }
      }
    );
  }

  showMainMenu(tab: 'main' | 'settings' = 'main', fadeInFromBlack = false): void {
    if (this.keybindCaptureHandler) {
      window.removeEventListener('keydown', this.keybindCaptureHandler, true);
      this.keybindCaptureHandler = null;
    }
    if (tab !== 'settings') {
      this.listeningKeyAction = null;
      this.pendingConflict = null;
    }
    this.cleanupLevel();
    crazyGames.gameplayStop();
    crazyGames.clearContext();
    this.mode = 'menu';
    this.isTestModeSession = false;
    this.isInspectSafeMode = false;
    this.isElevatorPreviewMode = false;
    this.player.setEnabled(false);
    if (document.pointerLockElement) {
      document.exitPointerLock?.();
    }

    const resumeLvl =
      this.saveData.hasStartedGame && this.saveData.currentSector > 1
        ? Math.min(5, this.saveData.currentSector)
        : 1;
    const resumeDef = LEVELS.find((l) => l.id === resumeLvl) ?? LEVELS[0];
    const completedCount = this.saveData.completedLevels.length;

    let bodyHtml = '';
    if (tab === 'main') {
      bodyHtml = `
        <div class="horror-nav">
          <button class="horror-btn primary" id="menu-play">
            <span>PLAY</span>
            <span class="horror-btn-sub">SECTOR ${resumeLvl} • ${resumeDef.name}</span>
          </button>
          <button class="horror-btn" id="menu-settings">
            <span>SETTINGS</span>
            <span class="horror-btn-sub">${this.quality.toUpperCase()} • AUDIO • CONTROLS</span>
          </button>
        </div>
        <div class="horror-progress-line">
          ${
            completedCount > 0
              ? `Archive Progress: ${completedCount}/5 Sectors Cleared`
              : 'Headphones recommended. Lower your lights.'
          }
        </div>
      `;
    } else if (tab === 'settings') {
      const actionLabels: [KeybindAction, string][] = [
        ['moveForward', 'Move Forward'],
        ['moveBackward', 'Move Backward'],
        ['moveLeft', 'Move Left'],
        ['moveRight', 'Move Right'],
        ['sprint', 'Sprint'],
        ['crouch', 'Crouch'],
        ['interact', 'Interact'],
        ['pause', 'Pause'],
      ];
      const conflictHtml = this.pendingConflict
        ? (() => {
            const targetLabel =
              actionLabels.find(([k]) => k === this.pendingConflict!.action)?.[1] ??
              this.pendingConflict!.action;
            const otherLabel =
              actionLabels.find(([k]) => k === this.pendingConflict!.conflictingAction)?.[1] ??
              this.pendingConflict!.conflictingAction;
            return `
              <div class="keybind-conflict-box" id="keybind-conflict-box">
                <div><strong>KEY CONFLICT:</strong> <code>${formatKeyCode(
                  this.pendingConflict!.newCode
                )}</code> is already assigned to <strong>${otherLabel}</strong>. Resolve for <strong>${targetLabel}</strong>:</div>
                <div class="keybind-conflict-actions">
                  <button class="btn" id="conflict-swap-btn" style="font-size:10px; padding:4px 8px;">SWAP KEYS</button>
                  <button class="btn" id="conflict-overwrite-btn" style="font-size:10px; padding:4px 8px;">UNBIND OTHER</button>
                  <button class="btn" id="conflict-cancel-btn" style="font-size:10px; padding:4px 8px;">CANCEL</button>
                </div>
              </div>
            `;
          })()
        : '';

      const soundLabel = this.audio.isSdkMuted()
        ? 'SOUND: MUTED (PLATFORM)'
        : this.audio.muted
        ? 'SOUND: OFF'
        : 'SOUND: ON';

      bodyHtml = `
        <div class="horror-subcard">
          <div class="settings-scroll">
            <div class="menu-section-label">GRAPHICS QUALITY (CHROMEBOOK READY)</div>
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

            <div class="menu-section-label">NAVIGATION RADAR</div>
            <div class="menu-row" style="align-items:center; justify-content:space-between; flex-wrap:wrap; gap:8px;">
              <button class="btn ${this.saveData.radarEnabled ? 'active' : ''}" id="radar-toggle-btn" style="font-size:11px;">
                RADAR: ${this.saveData.radarEnabled ? 'ON' : 'OFF'}
              </button>
              <div style="display:flex; gap:6px;">
                ${(['small', 'medium', 'large'] as RadarSize[])
                  .map(
                    (sz) =>
                      `<button class="btn ${
                        sz === this.saveData.radarSize ? 'active' : ''
                      }" data-radar-size="${sz}" style="font-size:11px;">${sz.toUpperCase()}</button>`
                  )
                  .join('')}
              </div>
            </div>

            <div class="menu-section-label">TOUCHSCREEN CONTROLS</div>
            <div class="menu-row" id="touch-mode-buttons">
              ${(['auto', 'on', 'off'] as TouchControlsMode[])
                .map(
                  (tm) =>
                    `<button class="btn ${
                      tm === this.saveData.touchControls ? 'active' : ''
                    }" data-touch-mode="${tm}" style="font-size:11px;">${tm.toUpperCase()}</button>`
                )
                .join('')}
            </div>

            <div class="menu-section-label">LOOK SENSITIVITY</div>
            <div style="display:flex; align-items:center; gap:10px; font-size:11px; color:#aab4a4;">
              <input id="mouse-sens" type="range" min="35" max="240" value="${Math.round(
                this.saveData.mouseSensitivity * 100
              )}" style="flex:1;"/>
              <span id="mouse-sens-val" style="min-width:44px; text-align:right; color:#dbe6cd;">${this.saveData.mouseSensitivity.toFixed(
                2
              )}x</span>
            </div>

            <div class="menu-section-label">AUDIO</div>
            <div style="display:grid; grid-template-columns:1fr 1fr 1fr; gap:10px; font-size:11px; color:#aab4a4;">
              <label>Master <input id="vol-master" type="range" min="0" max="100" value="${Math.round(this.saveData.masterVolume * 100)}" style="width:100%"/></label>
              <label>Music <input id="vol-music" type="range" min="0" max="100" value="${Math.round(this.saveData.musicVolume * 100)}" style="width:100%"/></label>
              <label>SFX <input id="vol-sfx" type="range" min="0" max="100" value="${Math.round(this.saveData.sfxVolume * 100)}" style="width:100%"/></label>
            </div>
            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:6px;">
              <button class="btn" id="toggle-mute-btn" style="font-size:11px;" ${
                this.audio.isSdkMuted() ? 'disabled' : ''
              }>${soundLabel}</button>
              <span style="font-size:10px; color:rgba(170,178,164,0.72);">Flashlight: Always On (R Range • B Spare)</span>
            </div>

            <div style="display:flex; justify-content:space-between; align-items:center; margin-top:2px;">
              <div class="menu-section-label" style="margin:0;">CONTROLS / KEYBINDS</div>
              <button class="btn" id="restore-keybinds-btn" style="font-size:10px; padding:4px 8px;">RESTORE DEFAULTS</button>
            </div>
            <div class="keybind-grid" id="keybind-grid">
              ${actionLabels
                .map(([action, label]) => {
                  const isListening = this.listeningKeyAction === action;
                  const code = this.saveData.keybinds[action];
                  const isUnbound = !code;
                  return `
                    <div class="keybind-row">
                      <span>${label}</span>
                      <button class="keybind-btn ${isListening ? 'listening' : ''} ${
                    isUnbound ? 'conflict' : ''
                  }" data-keybind-action="${action}">
                        ${isListening ? 'PRESS KEY...' : formatKeyCode(code)}
                      </button>
                    </div>
                  `;
                })
                .join('')}
            </div>
            ${conflictHtml}

            <div style="display:flex; justify-content:space-between; align-items:center; margin-top:4px; padding-top:8px; border-top:1px solid rgba(160,175,155,0.14);">
              <span style="font-size:10px; color:rgba(170,178,164,0.72);">Saved Sector: ${resumeLvl}/5 • Clears: ${completedCount}/5</span>
              <button class="btn danger" id="reset-progress-btn" style="font-size:10px; padding:4px 9px;">RESET PROGRESS</button>
            </div>
          </div>
          <button class="horror-btn" id="menu-back"><span>BACK</span></button>
        </div>
      `;
    }

    this.uiRoot.innerHTML = `
      <div class="horror-menu-backdrop">
        <div class="horror-menu-shell">
          <div>
            <div class="horror-brand-kicker">SUB-LEVEL INCIDENT REPORT // 03:14</div>
            <div class="horror-title">DON'T LOOK BACK</div>
            <p class="horror-tagline">
              Power the emergency breakers. Trust nothing behind you. Do not assume it disappeared.
            </p>
          </div>
          ${bodyHtml}
        </div>
      </div>
    `;

    if (fadeInFromBlack) {
      const fadeCurtain = document.createElement('div');
      fadeCurtain.className = 'menu-fade-curtain';
      this.uiRoot.appendChild(fadeCurtain);
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          fadeCurtain.style.opacity = '0';
        });
      });
      window.setTimeout(() => {
        fadeCurtain.remove();
      }, 1580);
    }

    this.uiRoot.querySelector('#menu-play')?.addEventListener('click', () => {
      this.audio.initOnUserGesture();
      this.isInspectSafeMode = false;
      this.isElevatorPreviewMode = false;
      this.encounterMemory = createEncounterMemory();
      if (!this.saveData.introSeen) {
        this.startIntro(true);
      } else {
        this.saveData = SaveSystem.markStartedGame(this.saveData, resumeLvl);
        this.startLevel(resumeLvl, resumeLvl === 1);
      }
    });

    this.uiRoot.querySelector('#menu-settings')?.addEventListener('click', () => {
      this.audio.initOnUserGesture();
      this.showMainMenu('settings');
    });

    this.uiRoot.querySelector('#menu-back')?.addEventListener('click', () => {
      this.showMainMenu('main');
    });

    this.uiRoot.querySelectorAll<HTMLButtonElement>('[data-quality]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const q = btn.dataset.quality as GraphicsQuality;
        this.applyQuality(q);
        this.saveData = { ...this.saveData, quality: q };
        SaveSystem.save(this.saveData);
        this.uiRoot
          .querySelectorAll('[data-quality]')
          .forEach((b) => b.classList.toggle('active', b === btn));
      });
    });

    this.uiRoot.querySelector('#radar-toggle-btn')?.addEventListener('click', () => {
      const next = !this.saveData.radarEnabled;
      this.saveData = { ...this.saveData, radarEnabled: next };
      SaveSystem.save(this.saveData);
      this.hud.setRadarConfig(this.saveData.radarEnabled, this.saveData.radarSize);
      this.showMainMenu('settings');
    });

    this.uiRoot.querySelectorAll<HTMLButtonElement>('[data-radar-size]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const sz = btn.dataset.radarSize as RadarSize;
        this.saveData = { ...this.saveData, radarSize: sz };
        SaveSystem.save(this.saveData);
        this.hud.setRadarConfig(this.saveData.radarEnabled, this.saveData.radarSize);
        this.uiRoot
          .querySelectorAll('[data-radar-size]')
          .forEach((b) => b.classList.toggle('active', b === btn));
      });
    });

    this.uiRoot.querySelectorAll<HTMLButtonElement>('[data-touch-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tm = btn.dataset.touchMode as TouchControlsMode;
        this.saveData = { ...this.saveData, touchControls: tm };
        SaveSystem.save(this.saveData);
        this.syncTouchControlsMode();
        this.uiRoot
          .querySelectorAll('[data-touch-mode]')
          .forEach((b) => b.classList.toggle('active', b === btn));
      });
    });

    const sensInput = this.uiRoot.querySelector('#mouse-sens') as HTMLInputElement | null;
    const sensValEl = this.uiRoot.querySelector('#mouse-sens-val');
    sensInput?.addEventListener('input', () => {
      const val = Math.max(0.35, Math.min(2.4, Number(sensInput.value) / 100));
      this.saveData = { ...this.saveData, mouseSensitivity: val };
      SaveSystem.save(this.saveData);
      this.player.setMouseSensitivity(val);
      if (sensValEl) sensValEl.textContent = `${val.toFixed(2)}x`;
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

    const muteBtn = this.uiRoot.querySelector('#toggle-mute-btn');
    muteBtn?.addEventListener('click', () => {
      this.audio.initOnUserGesture();
      if (this.audio.isSdkMuted()) return;
      this.audio.setMuted(!this.audio.muted);
      if (muteBtn) muteBtn.textContent = this.audio.muted ? 'SOUND: OFF' : 'SOUND: ON';
    });

    this.uiRoot.querySelector('#restore-keybinds-btn')?.addEventListener('click', () => {
      this.listeningKeyAction = null;
      this.pendingConflict = null;
      this.saveData = SaveSystem.resetKeybinds(this.saveData);
      this.player.setKeybinds(this.saveData.keybinds);
      this.showMainMenu('settings');
    });

    this.uiRoot.querySelector('#reset-progress-btn')?.addEventListener('click', () => {
      this.saveData = SaveSystem.resetProgress(this.saveData);
      this.showMainMenu('settings');
    });

    this.uiRoot.querySelectorAll<HTMLButtonElement>('[data-keybind-action]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.listeningKeyAction = btn.dataset.keybindAction as KeybindAction;
        this.pendingConflict = null;
        this.showMainMenu('settings');
      });
    });

    this.uiRoot.querySelector('#conflict-swap-btn')?.addEventListener('click', () => {
      if (!this.pendingConflict) return;
      const { action, newCode, conflictingAction } = this.pendingConflict;
      const prevCode = this.saveData.keybinds[action];
      const nextMap = {
        ...this.saveData.keybinds,
        [action]: newCode,
        [conflictingAction]: prevCode,
      };
      this.pendingConflict = null;
      this.saveData = { ...this.saveData, keybinds: nextMap };
      SaveSystem.save(this.saveData);
      this.player.setKeybinds(this.saveData.keybinds);
      this.showMainMenu('settings');
    });

    this.uiRoot.querySelector('#conflict-overwrite-btn')?.addEventListener('click', () => {
      if (!this.pendingConflict) return;
      const { action, newCode, conflictingAction } = this.pendingConflict;
      const nextMap = {
        ...this.saveData.keybinds,
        [action]: newCode,
        [conflictingAction]: '',
      };
      this.pendingConflict = null;
      this.saveData = { ...this.saveData, keybinds: nextMap };
      SaveSystem.save(this.saveData);
      this.player.setKeybinds(this.saveData.keybinds);
      this.showMainMenu('settings');
    });

    this.uiRoot.querySelector('#conflict-cancel-btn')?.addEventListener('click', () => {
      this.pendingConflict = null;
      this.showMainMenu('settings');
    });

    if (tab === 'settings' && this.listeningKeyAction) {
      this.keybindCaptureHandler = (e: KeyboardEvent) => {
        e.preventDefault();
        e.stopPropagation();
        const code = e.code;
        const targetAction = this.listeningKeyAction;
        if (!targetAction) return;

        if (code === 'Escape' && targetAction !== 'pause') {
          this.listeningKeyAction = null;
          this.showMainMenu('settings');
          return;
        }

        const existingConflict = (
          Object.entries(this.saveData.keybinds) as [KeybindAction, string][]
        ).find(([act, boundCode]) => act !== targetAction && boundCode === code);

        this.listeningKeyAction = null;
        if (existingConflict) {
          this.pendingConflict = {
            action: targetAction,
            newCode: code,
            conflictingAction: existingConflict[0],
          };
          this.showMainMenu('settings');
          return;
        }

        const nextMap = { ...this.saveData.keybinds, [targetAction]: code };
        this.saveData = { ...this.saveData, keybinds: nextMap };
        SaveSystem.save(this.saveData);
        this.player.setKeybinds(this.saveData.keybinds);
        this.showMainMenu('settings');
      };
      window.addEventListener('keydown', this.keybindCaptureHandler, true);
    }
  }

  private openShowcase(): void {
    this.cleanupLevel();
    this.mode = 'showcase';
    this.player.setEnabled(false);
    this.showcase = new EntityShowcase(this.canvas, this.uiRoot, this.quality, () => {
      this.showcase = null;
      this.applyQuality(this.quality);
      this.startLevel(0);
    });
  }

  startLevel(
    levelId: number,
    wakeFromFloor = false,
    fromElevator = false,
    spawnAtExitElevator = false
  ): void {
    this.cleanupLevel();
    const def =
      levelId === 0 ? TEST_ROOM : LEVELS.find((l) => l.id === levelId) ?? LEVELS[0];
    if (levelId > 0) {
      this.selectedLevel = def.id;
      if (!this.isTestModeSession && !this.isInspectSafeMode) {
        this.saveData = SaveSystem.markStartedGame(this.saveData, def.id);
      }
    }

    const testSession = this.isTestModeSession || levelId === 0;
    if (testSession && TEMP_INSPECT_ENABLED) {
      this.isInspectSafeMode = this.inspectSafeInTestMode;
    }

    this.currentLevel = buildLevel(def, this.scene, this.quality);
    this.flashlight = new FlashlightSystem(this.scene, this.quality);
    this.fusesCollected = 0;
    this.hasKeycard = false;
    this.notesFound = 0;
    this.pacing = 'EXPLORATION';
    this.damageInvulnTimer = 0;
    this.quietAfterDisappearTimer = 0;
    this.manualAnimOverride = null;

    this.elevatorPhase = 'none';
    this.exitDoorProgress = 0;
    this.arrivalDoorProgress = fromElevator ? 0 : 1;
    this.elevatorTimer = 0;
    this.elevatorArrivalOpened = false;
    this.elevatorAdRequested = false;
    this.currentLevel.setExitDoorOpen(0);
    this.currentLevel.setExitLockedInside(false);
    this.currentLevel.setArrivalDoorOpen(fromElevator ? 0 : 1);

    this.player.spawn(this.currentLevel.spawnPosition, -Math.PI / 2);
    if (spawnAtExitElevator && !fromElevator) {
      this.fusesCollected = def.requiredFuses;
      for (const c of this.currentLevel.collectibles) {
        if (c.kind === 'fuse' && !c.collected) {
          c.collected = true;
          this.currentLevel.setFuseActivatedVisual(c);
        }
      }
      this.currentLevel.setExitUnlockedVisual(true);
      const exitSpawn = this.currentLevel.exitPosition.clone();
      exitSpawn.x = this.currentLevel.exitDoorX - 1.15;
      this.player.spawn(exitSpawn, -Math.PI / 2);
    }
    this.canvas.focus();

    if (this.directorFactory) {
      this.directorHooks = this.directorFactory(
        this.scene,
        this.currentLevel,
        this.quality,
        this.audio,
        this.hud,
        this.encounterMemory
      );
      if (this.directorHooks) {
        this.directorHooks.getDirector().setInspectSafeMode(this.isInspectSafeMode);
        if (levelId === 0) {
          const ai = this.directorHooks.getAI();
          ai.position.copy(this.currentLevel.gridToWorld(4, 1, 0));
          ai.setState('OBSERVE');
        }
      }
    }

    this.hud.setRadarConfig(this.saveData.radarEnabled, this.saveData.radarSize);
    this.hud.setRadarLevel(this.currentLevel);
    const badgeLabel = this.isElevatorPreviewMode
      ? 'TEMP ELEVATOR TEST • IMMORTAL • QUESTS DONE'
      : undefined;
    this.syncTouchControlsMode();
    this.hud.mountInGame(def.name, testSession, this.isInspectSafeMode, badgeLabel);
    if (def.id > 0) {
      crazyGames.setSectorContext(def.id, def.name);
    }
    if (testSession) {
      this.mountTestControlsBar();
      if (!fromElevator) {
        this.hud.showSubtitle(def.subtitle, 3200);
      }
    } else if (this.isElevatorPreviewMode && !fromElevator) {
      const interactKey = formatKeyCode(this.saveData.keybinds.interact);
      this.hud.showSubtitle(
        `TEMP ELEVATOR TEST — ${def.name} (Immortal • All quests done — Press [${interactKey}] to open lift)`,
        3800
      );
    } else if (this.isInspectSafeMode && !fromElevator) {
      this.hud.showSubtitle(
        `TEMP INSPECT MODE — ${def.name} (No death / No jumpscares)`,
        3400
      );
    }

    if (fromElevator) {
      this.mode = 'elevator';
      this.elevatorPhase = 'arriving';
      this.elevatorTimer = 0;
      this.player.setEnabled(true);
      this.camera.position.set(this.player.position.x, this.player.position.y, this.player.position.z);
      this.camera.rotation.set(0, this.player.yaw, 0, 'YXZ');
      const curtain = document.createElement('div');
      curtain.className = 'wake-curtain';
      curtain.style.transition = 'opacity 0.45s ease-out';
      curtain.style.opacity = '1';
      this.uiRoot.appendChild(curtain);
      this.elevatorCurtain = curtain;
    } else if (wakeFromFloor && !testSession) {
      this.mode = 'waking';
      this.wakeTimer = 0;
      this.player.setEnabled(false);
      this.camera.position.set(
        this.player.position.x,
        this.currentLevel.spawnPosition.y + 0.28,
        this.player.position.z
      );
      this.camera.rotation.set(-0.24, this.player.yaw, 0.26, 'YXZ');
      const curtain = document.createElement('div');
      curtain.className = 'wake-curtain';
      this.uiRoot.appendChild(curtain);
      this.wakeCurtain = curtain;
      requestAnimationFrame(() => {
        curtain.style.opacity = '0';
      });
    } else {
      this.player.setEnabled(true);
      this.mode = 'playing';
      crazyGames.gameplayStart();
    }
  }

  private mountTestControlsBar(): void {
    const panel = document.createElement('div');
    panel.className = 'panel interactive';
    panel.id = 'test-mode-panel';
    panel.style.cssText =
      'position:fixed; top:14px; right:14px; width:min(272px, calc(100vw - 28px)); max-height:calc(100vh - 96px); overflow-y:auto; padding:10px 12px; z-index:15;';
    const activeLvl = this.currentLevel?.definition.id ?? 0;
    panel.innerHTML = `
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">
        <span style="font-size:11px; font-weight:700; letter-spacing:0.1em; color:#9ed95e;">ANTIGRAVITY TEST ROOM</span>
        <button class="btn" id="tm-toggle" style="padding:2px 7px; font-size:10px;">${this.testPanelOpen ? 'HIDE' : 'SHOW'}</button>
      </div>
      <div id="tm-telemetry" style="font-size:10px; color:#9fb09d; margin-bottom:2px; font-family:monospace;">AI: -- • Anim: -- • --m</div>
      <div id="tm-director" style="font-size:9px; color:#cbbd82; margin-bottom:6px; font-family:monospace;">Stress: Calm (10) • Mem: 0</div>
      <div id="tm-body" style="display:${this.testPanelOpen ? 'flex' : 'none'}; flex-direction:column; gap:8px;">
        <div class="menu-section-label" style="margin:0;">Switch Room / Level</div>
        <div style="display:flex; flex-wrap:wrap; gap:4px;">
          <button class="btn ${activeLvl === 0 ? 'active' : ''}" data-tm-lvl="0" style="padding:3px 6px; font-size:10px;">TEST</button>
          <button class="btn ${activeLvl === 1 ? 'active' : ''}" data-tm-lvl="1" style="padding:3px 6px; font-size:10px;">L1 OFF</button>
          <button class="btn ${activeLvl === 2 ? 'active' : ''}" data-tm-lvl="2" style="padding:3px 6px; font-size:10px;">L2 POOL</button>
          <button class="btn ${activeLvl === 3 ? 'active' : ''}" data-tm-lvl="3" style="padding:3px 6px; font-size:10px;">L3 MALL</button>
          <button class="btn ${activeLvl === 4 ? 'active' : ''}" data-tm-lvl="4" style="padding:3px 6px; font-size:10px;">L4 UNDER</button>
          <button class="btn ${activeLvl === 5 ? 'active' : ''}" data-tm-lvl="5" style="padding:3px 6px; font-size:10px;">L5 LAST</button>
          <button class="btn" id="tm-lab" style="padding:3px 6px; font-size:10px;">LAB</button>
        </div>

        <div class="menu-section-label" style="margin:0;">Playstyle Stress &amp; Director</div>
        <div style="display:flex; flex-wrap:wrap; gap:4px;">
          <button class="btn" data-tm-stress="10" style="padding:3px 6px; font-size:10px;">Calm</button>
          <button class="btn" data-tm-stress="34" style="padding:3px 6px; font-size:10px;">Alert</button>
          <button class="btn" data-tm-stress="60" style="padding:3px 6px; font-size:10px;">Nervous</button>
          <button class="btn" data-tm-stress="84" style="padding:3px 6px; font-size:10px;">Panicked</button>
          <button class="btn" id="tm-dir-decide" style="padding:3px 6px; font-size:10px; border-color:rgba(160,210,120,0.45);">Auto Decide</button>
          <button class="btn" id="tm-dir-reset" style="padding:3px 6px; font-size:10px;">Reset Mem</button>
        </div>

        <div class="menu-section-label" style="margin:0;">Scare &amp; Corner Peeking</div>
        <div style="display:grid; grid-template-columns:1fr 1fr; gap:4px;">
          <button class="btn" data-tm-scare="CORRIDOR_CHARGE" style="padding:4px 5px; font-size:10px; border-color:rgba(210,120,70,0.45);">Enc A: Charge</button>
          <button class="btn" data-tm-scare="DISAPPEARING_FIGURE" style="padding:4px 5px; font-size:10px; border-color:rgba(160,210,120,0.4);">Enc B: Blackout</button>
          <button class="btn" data-tm-scare="UNEXPECTED_CROSSING" style="padding:4px 5px; font-size:10px; border-color:rgba(160,210,120,0.4);">Enc C: Crossing</button>
          <button class="btn" data-tm-scare="THE_HEAD_NOD" style="padding:4px 5px; font-size:10px; border-color:rgba(210,120,70,0.45);">Enc D: Head Nod</button>
          <button class="btn" data-tm-scare="THE_OBSERVER" style="padding:4px 5px; font-size:10px; border-color:rgba(160,210,120,0.4);">Enc E: Observer</button>
          <button class="btn" data-tm-scare="THE_HEAD_TURN" style="padding:4px 5px; font-size:10px;">Head Turn</button>
          <button class="btn" data-tm-scare="THE_PEEKER" style="padding:4px 5px; font-size:10px;">The Peeker</button>
          <button class="btn" data-tm-scare="PEEKER_DISTANT" style="padding:4px 5px; font-size:10px;">Peek A: Distant</button>
          <button class="btn" data-tm-scare="PEEKER_MISSING_OBSERVER" style="padding:4px 5px; font-size:10px;">Peek B: Missing</button>
          <button class="btn" data-tm-scare="PEEKER_CORNER_CHARGE" style="padding:4px 5px; font-size:10px; border-color:rgba(210,120,70,0.45);">Peek C: Charge</button>
          <button class="btn" data-tm-scare="CORNER_AMBUSH" style="padding:4px 5px; font-size:10px; border-color:rgba(210,120,70,0.45);">Corner Ambush</button>
          <button class="btn" data-tm-scare="CORNER_AMBUSH_FEINT" style="padding:4px 5px; font-size:10px; border-color:rgba(220,165,70,0.5);">Corner Feint</button>
          <button class="btn" data-tm-scare="PEEKER_FALSE_DISAPPEAR" style="padding:4px 5px; font-size:10px;">Peek D: False</button>
          <button class="btn" data-tm-scare="SUDDEN_CLOSE" style="padding:4px 5px; font-size:10px; border-color:rgba(220,165,70,0.5);">Close Non-Lethal</button>
          <button class="btn" data-tm-scare="CORNER_APPEARANCE" style="padding:4px 5px; font-size:10px;">Corner Appear</button>
          <button class="btn" data-tm-scare="BEHIND_YOU" style="padding:4px 5px; font-size:10px;">Behind You</button>
          <button class="btn" data-tm-scare="FALSE_SAFE_ROOM" style="padding:4px 5px; font-size:10px;">False Safe</button>
          <button class="btn" id="tm-dance-stare" style="padding:4px 5px; font-size:10px;">Dance → Stare</button>
        </div>

        <div class="menu-section-label" style="margin:0;">Chase Styles (5 Modes)</div>
        <div style="display:flex; flex-wrap:wrap; gap:4px;">
          <button class="btn danger" data-tm-chase="DIRECT_CHARGE" style="padding:3px 6px; font-size:10px;">Direct</button>
          <button class="btn danger" data-tm-chase="LONG_CORRIDOR_HUNT" style="padding:3px 6px; font-size:10px;">Corridor</button>
          <button class="btn danger" data-tm-chase="CORNER_AMBUSH" style="padding:3px 6px; font-size:10px;">Ambush</button>
          <button class="btn danger" data-tm-chase="SILENT_PURSUIT" style="padding:3px 6px; font-size:10px;">Silent</button>
          <button class="btn danger" data-tm-chase="FAKE_ESCAPE" style="padding:3px 6px; font-size:10px;">Fake Esc</button>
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
        ${
          TEMP_INSPECT_ENABLED
            ? `<div style="display:flex; gap:4px;">
          <button class="btn ${this.inspectSafeInTestMode ? 'active' : ''}" id="tm-inspect-safe" style="flex:1; padding:4px 5px; font-size:10px; border-color:rgba(110,210,130,0.48);">Temp Inspect (No Death/Scare): ${
                this.inspectSafeInTestMode ? 'ON' : 'OFF'
              }</button>
        </div>`
            : ''
        }
        <div style="display:flex; gap:4px;">
          <button class="btn" id="tm-warp-stairs" style="flex:1; padding:4px 5px; font-size:10px;">Stairs Down</button>
          <button class="btn" id="tm-warp-exit" style="flex:1; padding:4px 5px; font-size:10px;">Power &amp; Exit</button>
          <button class="btn" id="tm-warp-x" style="flex:1; padding:4px 5px; font-size:10px;">Secret X</button>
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

    panel.querySelectorAll<HTMLButtonElement>('[data-tm-stress]').forEach((b) => {
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        if (!this.directorHooks) return;
        const val = Number(b.dataset.tmStress);
        this.directorHooks.getDirector().stressSystem.forceScoreForTesting(val);
        this.hud.showSubtitle(
          `DEV Stress set -> ${this.directorHooks.getDirector().getStressSnapshot().level}`,
          1400
        );
      });
    });

    panel.querySelector('#tm-dir-decide')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.audio.initOnUserGesture();
      if (!this.directorHooks || !this.lastSnapshot || !this.flashlight) return;
      const dir = this.directorHooks.getDirector();
      const dec = dir.dynamicDirector.selectEncounter({
        stress: dir.getStressSnapshot(),
        player: this.lastSnapshot,
        levelId: this.currentLevel?.definition.id ?? 0,
        allowedScares: this.currentLevel?.definition.tuning.allowedScares ?? [],
        perTypeCooldown: new Map(),
        isDark: dir.isPlayerInDarkness(this.lastSnapshot, this.flashlight),
        pacing: this.pacing,
        entityDistance: dir.getAI().position.distanceTo(this.lastSnapshot.position),
        hasActiveChase: false,
        hasActiveScare: false,
      });
      if (dec.type) {
        dir.triggerManualScare(dec.type, this.lastSnapshot, this.flashlight);
      }
      this.hud.showSubtitle(`Director: ${dec.reason}`, 2200);
    });

    panel.querySelector('#tm-dir-reset')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.encounterMemory = createEncounterMemory();
      if (this.currentLevel) {
        this.startLevel(this.currentLevel.definition.id);
      }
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

    panel.querySelectorAll<HTMLButtonElement>('[data-tm-chase]').forEach((b) => {
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        this.audio.initOnUserGesture();
        if (!this.directorHooks || !this.lastSnapshot || !this.flashlight) return;
        this.manualAnimOverride = null;
        setAnimActive('AUTO');
        const style = b.dataset.tmChase as ChaseStyle;
        this.directorHooks
          .getDirector()
          .triggerManualChase(style, this.lastSnapshot, this.flashlight);
        this.hud.showSubtitle(`Chase Style: ${style.replace(/_/g, ' ')}`, 1800);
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
            const playerFloor = this.currentLevel.getFloorFromGroundY(this.player.groundY);
            const pos = this.lastSnapshot.position
              .clone()
              .addScaledVector(this.lastSnapshot.forward, 4.2);
            pos.y = this.currentLevel.getGroundHeight(
              pos.x,
              pos.z,
              playerFloor * this.currentLevel.floorElevation
            );
            this.currentLevel.resolveCircleCollision(pos, 0.45, playerFloor);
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

    const inspectBtn = panel.querySelector('#tm-inspect-safe') as HTMLButtonElement | null;
    inspectBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.inspectSafeInTestMode = !this.inspectSafeInTestMode;
      this.isInspectSafeMode = this.inspectSafeInTestMode;
      inspectBtn.classList.toggle('active', this.isInspectSafeMode);
      inspectBtn.textContent = `Temp Inspect (No Death/Scare): ${
        this.isInspectSafeMode ? 'ON' : 'OFF'
      }`;
      this.directorHooks?.getDirector().setInspectSafeMode(this.isInspectSafeMode);
      if (this.currentLevel) {
        const badge = this.uiRoot.querySelector('#hud-inspect-badge') as HTMLElement | null;
        if (badge) {
          badge.style.display = this.isInspectSafeMode ? 'inline-block' : 'none';
        }
      }
      this.hud.showSubtitle(
        this.isInspectSafeMode
          ? 'Temp Inspect ON: Deaths and jumpscares disabled'
          : 'Temp Inspect OFF: Normal chases and jumpscares active',
        1800
      );
    });

    panel.querySelector('#tm-warp-stairs')?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!this.currentLevel) return;
      if (this.currentLevel.stairs.length === 0) {
        this.hud.showSubtitle('No stairs in this sector (switch to L2 POOL or L5 LAST).', 2000);
        return;
      }
      const st = this.currentLevel.stairs[0];
      const dest = this.currentLevel.cellToWorld(st.topCell);
      const yawDown = Math.atan2(-st.dx, -st.dz);
      this.player.spawn(dest, yawDown);
      this.hud.showSubtitle('DEV: Facing Stairwell Down to Lower Floor.', 2000);
    });

    panel.querySelector('#tm-warp-exit')?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!this.currentLevel) return;
      this.fusesCollected = this.currentLevel.definition.requiredFuses;
      this.currentLevel.setExitUnlockedVisual(true);
      const dest = this.currentLevel.exitPosition.clone();
      dest.x = this.currentLevel.exitDoorX - 1.15;
      this.player.spawn(dest, -Math.PI / 2);
      this.hud.showSubtitle('DEV: Breakers powered — facing Exit Elevator.', 2000);
    });

    panel.querySelector('#tm-warp-x')?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!this.currentLevel) return;
      const secret = this.currentLevel.collectibles.find((c) => c.kind === 'secret_console');
      if (!secret) {
        this.hud.showSubtitle('No Secret Terminal X in this sector (switch to L5 LAST).', 2000);
        return;
      }
      const dest = secret.position.clone();
      dest.z += 1.35;
      this.player.spawn(dest, 0);
      this.hud.showSubtitle('DEV: Warped to Containment Terminal X.', 2000);
    });
  }

  private cleanupLevel(): void {
    this.audio.stopElevatorRideHum();
    if (this.deathBlackoutTimeout) {
      window.clearTimeout(this.deathBlackoutTimeout);
      this.deathBlackoutTimeout = 0;
    }
    if (this.deathBlackoutCurtain) {
      this.deathBlackoutCurtain.remove();
      this.deathBlackoutCurtain = null;
    }
    if (this.intro) {
      this.intro.dispose();
      this.intro = null;
    }
    if (this.wakeCurtain) {
      this.wakeCurtain.remove();
      this.wakeCurtain = null;
    }
    if (this.elevatorCurtain) {
      this.elevatorCurtain.remove();
      this.elevatorCurtain = null;
    }
    if (this.elevatorLight) {
      this.scene.remove(this.elevatorLight);
      this.elevatorLight.dispose();
      this.elevatorLight = null;
    }
    if (this.endingOverlay) {
      this.endingOverlay.remove();
      this.endingOverlay = null;
    }
    this.endingLineEls = [];
    this.endingCursorEl = null;
    this.endingPhase = 'none';
    if (this.endingLight) {
      this.scene.remove(this.endingLight);
      this.endingLight.dispose();
      this.endingLight = null;
    }
    if (this.jumpscareLight) {
      this.scene.remove(this.jumpscareLight);
      this.jumpscareLight.dispose();
      this.jumpscareLight = null;
    }
    this.camera.rotation.set(0, 0, 0);
    if (this.camera.fov !== 68) {
      this.camera.fov = 68;
      this.camera.updateProjectionMatrix();
    }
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
    if (this.adPaused || this.orientationPaused) return;
    if (document.getElementById('lore-modal')) return;
    if (this.mode === 'playing') {
      this.mode = 'paused';
      this.player.setEnabled(false);
      crazyGames.gameplayStop();
      const overlay = document.createElement('div');
      overlay.className = 'menu-overlay interactive';
      overlay.id = 'pause-overlay';
      overlay.innerHTML = `
        <div class="horror-subcard" style="width:min(380px,90vw); padding:24px;">
          <div class="menu-section-label">PAUSED</div>
          <div class="horror-title" style="font-size:24px;">${this.currentLevel?.definition.name ?? ''}</div>
          <div class="horror-nav" style="margin-top:4px;">
            <button class="horror-btn primary" id="resume-btn"><span>RESUME</span></button>
            <button class="horror-btn" id="restart-btn"><span>RESTART SECTOR</span></button>
            <button class="horror-btn" id="quit-btn"><span>MAIN MENU</span></button>
          </div>
        </div>
      `;
      this.uiRoot.appendChild(overlay);
      overlay.querySelector('#resume-btn')?.addEventListener('click', () => {
        overlay.remove();
        this.mode = 'playing';
        this.player.setEnabled(true);
        crazyGames.gameplayStart();
      });
      overlay.querySelector('#restart-btn')?.addEventListener('click', () => {
        overlay.remove();
        this.startLevel(
          this.currentLevel?.definition.id ?? this.selectedLevel,
          false,
          false,
          this.isElevatorPreviewMode
        );
      });
      overlay.querySelector('#quit-btn')?.addEventListener('click', () => {
        overlay.remove();
        this.showMainMenu();
      });
    } else if (this.mode === 'paused') {
      this.uiRoot.querySelector('#pause-overlay')?.remove();
      this.mode = 'playing';
      this.player.setEnabled(true);
      crazyGames.gameplayStart();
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
    const py = this.player.groundY;
    const pz = this.player.position.z;

    for (const c of this.currentLevel.collectibles) {
      if (c.collected) continue;
      if (Math.abs(c.position.y - py) > 2.2) continue;
      const dist = Math.hypot(c.position.x - px, c.position.z - pz);
      const maxDist = c.kind === 'secret_console' ? 2.5 : 2.1;
      if (dist < maxDist) {
        return { collectible: c };
      }
    }

    for (const d of this.currentLevel.lockedDoors) {
      if (d.unlocked) continue;
      if (Math.abs(d.position.y - py) > 2.2) continue;
      const dist = Math.hypot(d.position.x - px, d.position.z - pz);
      if (dist < 2.4) {
        return { lockedDoor: d };
      }
    }

    const exitDist = Math.hypot(
      this.currentLevel.exitDoorX - px,
      this.currentLevel.exitPosition.z - pz
    );
    if (
      Math.abs(this.currentLevel.exitPosition.y - py) < 2.2 &&
      exitDist < 2.35 &&
      this.elevatorPhase === 'none'
    ) {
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
        this.hud.showSubtitle('Battery cell stored.', 1400);
      } else if (c.kind === 'keycard') {
        c.collected = true;
        if (c.mesh) c.mesh.visible = false;
        this.hasKeycard = true;
        this.audio.playPickup('battery');
        this.hud.showSubtitle('Security keycard taken.', 1800);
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
      } else if (c.kind === 'secret_console') {
        c.collected = true;
        this.audio.playPickup('fuse');
        this.saveData = SaveSystem.recordNote(
          this.saveData,
          'SECRET: Containment Override [X]'
        );
        this.handleLevelWin(true);
      } else {
        c.collected = true;
        this.fusesCollected++;
        this.currentLevel.setFuseActivatedVisual(c);
        this.audio.playPickup('fuse');
        if (this.fusesCollected >= this.currentLevel.definition.requiredFuses) {
          this.currentLevel.setExitUnlockedVisual(true);
          this.hud.showSubtitle(
            'Power restored. Reach the transition lift.',
            2600
          );
        } else {
          this.hud.showSubtitle(
            `Junction engaged (${this.fusesCollected}/${this.currentLevel.definition.requiredFuses}).`,
            1500
          );
        }
      }
    } else if (target.lockedDoor) {
      if (this.hasKeycard) {
        this.currentLevel.unlockDoor(target.lockedDoor);
        this.audio.playPickup('fuse');
        this.hud.showSubtitle('Maintenance door unlocked.', 1600);
      } else {
        this.hud.showSubtitle('Locked — security keycard required.', 1800);
      }
    } else if (target.atExit) {
      if (this.fusesCollected >= this.currentLevel.definition.requiredFuses) {
        if (this.elevatorPhase === 'none') {
          this.elevatorPhase = 'door_opening';
          this.audio.playElevatorDing();
          this.audio.playElevatorDoors(true);
          this.hud.showSubtitle('Elevator open — step inside.', 2400);
        }
      } else {
        this.hud.showSubtitle(
          `Power offline — ${
            this.currentLevel.definition.requiredFuses - this.fusesCollected
          } junction(s) remaining.`,
          1800
        );
      }
    }
  }

  private handleLevelWin(isSecretEnding = false): void {
    this.mode = 'won';
    this.elevatorPhase = 'none';
    this.audio.stopElevatorRideHum();
    if (this.elevatorCurtain) {
      this.elevatorCurtain.remove();
      this.elevatorCurtain = null;
    }
    this.player.setEnabled(false);

    const lvlId = this.currentLevel?.definition.id ?? this.selectedLevel;
    if (!this.isTestModeSession && !this.isInspectSafeMode && lvlId > 0) {
      this.saveData = SaveSystem.markLevelCompleted(this.saveData, lvlId);
    }

    const nextDef = lvlId > 0 && lvlId < LEVELS.length ? LEVELS.find((l) => l.id === lvlId + 1) : undefined;
    const hasNext = Boolean(nextDef) && !isSecretEnding;

    const sectionLabel = isSecretEnding
      ? 'ALTERNATE ENDING UNLOCKED'
      : lvlId === 0
      ? 'SIMULATION COMPLETE'
      : `SECTOR ${lvlId} CLEARED`;

    const titleText = isSecretEnding
      ? 'SECRET ENDING — THE LAST DANCE'
      : hasNext
      ? `ELEVATOR TO SECTOR ${lvlId + 1}`
      : lvlId === 0
      ? 'SESSION ENDED'
      : 'THE SURFACE';

    const bodyText = isSecretEnding
      ? 'You triggered Containment Terminal X. The backstage lights die one by one, locking the rehearsal floor forever—and ending the dance beneath the building.'
      : hasNext && nextDef
      ? `You restored power in ${this.currentLevel?.definition.name} and boarded the transition lift toward ${nextDef.name}. Your progress has been saved.`
      : lvlId === 0
      ? 'All sandbox objectives verified.'
      : 'Main Ending — You rode the Surface Lift out of Floor 00 into cold morning air. Yet behind the closing elevator grate, two black eyes still caught the light.';

    const overlay = document.createElement('div');
    overlay.className = 'menu-overlay interactive';
    overlay.innerHTML = `
      <div class="horror-subcard" style="width:min(480px,92vw); padding:28px;">
        <div class="menu-section-label">${sectionLabel}</div>
        <div class="horror-title" style="font-size:26px;">
          ${titleText}
        </div>
        <p class="menu-sub" style="margin:0; line-height:1.55;">
          ${bodyText}
        </p>
        <div class="menu-actions" style="margin-top:10px;">
          ${
            hasNext && nextDef
              ? `<button class="horror-btn primary" id="next-lvl-btn"><span>CONTINUE TO SECTOR ${
                  lvlId + 1
                } — ${nextDef.name}</span></button>`
              : ''
          }
          <button class="horror-btn" id="menu-btn"><span>MAIN MENU</span></button>
        </div>
      </div>
    `;
    this.uiRoot.appendChild(overlay);

    overlay.querySelector('#next-lvl-btn')?.addEventListener('click', () => {
      this.startLevel(lvlId + 1, false);
    });
    overlay.querySelector('#menu-btn')?.addEventListener('click', () => {
      this.showMainMenu();
    });
  }

  private static readonly ENDING_STORY: ReadonlyArray<{
    text: string;
    style: 'lead' | 'story' | 'but' | 'creepy';
    charDelay: number;
    pauseAfter: number;
  }> = [
    {
      text: 'You made it out alive.',
      style: 'lead',
      charDelay: 0.04,
      pauseAfter: 0.72,
    },
    {
      text: 'The surface lift finally stopped, and cold morning air filled the empty stairwell.',
      style: 'story',
      charDelay: 0.027,
      pauseAfter: 0.62,
    },
    {
      text: 'Weeks passed. You changed your locks, kept every lamp burning through the night, and stopped answering the door.',
      style: 'story',
      charDelay: 0.024,
      pauseAfter: 0.68,
    },
    {
      text: 'For days, you tried to forget the damp yellow halls, the flooded stairs, and the footsteps that never belonged to you.',
      style: 'story',
      charDelay: 0.024,
      pauseAfter: 0.68,
    },
    {
      text: 'You told yourself whatever lived in Sub-Level 00 was still sealed below—trapped behind rusted steel and dead breakers.',
      style: 'story',
      charDelay: 0.025,
      pauseAfter: 0.85,
    },
    {
      text: 'But tonight, the hallway bulb outside your room began to flicker in three-beat intervals.',
      style: 'but',
      charDelay: 0.029,
      pauseAfter: 0.75,
    },
    {
      text: 'A tall silhouette paused beyond the frosted glass, tilted its head, and hummed a familiar tune right outside your door.',
      style: 'but',
      charDelay: 0.028,
      pauseAfter: 0.95,
    },
    {
      text: "Don't look back.",
      style: 'creepy',
      charDelay: 0.068,
      pauseAfter: 0.9,
    },
  ];

  private startFinalEndingSequence(): void {
    this.mode = 'ending';
    this.elevatorPhase = 'none';
    this.audio.stopElevatorRideHum();
    crazyGames.gameplayStop();
    crazyGames.reportCompletion(100);
    crazyGames.happytime();
    this.player.setEnabled(false);
    if (document.pointerLockElement) {
      document.exitPointerLock?.();
    }

    const curtain = document.createElement('div');
    curtain.className = 'ending-curtain';
    curtain.id = 'ending-curtain';
    const linesHtml = GameEngine.ENDING_STORY.map(
      (entry, idx) => `<div class="ending-line ${entry.style}" id="ending-line-${idx}"></div>`
    ).join('');
    curtain.innerHTML = `
      <div class="ending-typewriter-box">
        ${linesHtml}
      </div>
    `;
    this.uiRoot.appendChild(curtain);
    this.endingOverlay = curtain;

    if (this.elevatorCurtain) {
      this.elevatorCurtain.remove();
      this.elevatorCurtain = null;
    }

    this.endingLineEls = GameEngine.ENDING_STORY.map(
      (_, idx) => curtain.querySelector(`#ending-line-${idx}`) as HTMLDivElement
    );
    const cursor = document.createElement('span');
    cursor.className = 'ending-cursor';
    this.endingCursorEl = cursor;

    this.endingPhase = 'hold_black';
    this.endingTimer = 0;
    this.endingLineIdx = 0;
    this.endingCharIdx = 0;
    this.endingCharDelay = 0.05;
  }

  private updateEndingSequence(dt: number): void {
    this.endingTimer += dt;

    if (this.endingPhase === 'hold_black') {
      if (this.endingTimer >= 0.65) {
        this.endingPhase = 'typing';
        this.endingTimer = 0;
        this.endingLineIdx = 0;
        this.endingCharIdx = 0;
        this.endingCharDelay = 0.04;
        if (this.endingLineEls[0] && this.endingCursorEl) {
          this.endingLineEls[0].appendChild(this.endingCursorEl);
        }
      }
      return;
    }

    if (this.endingPhase === 'typing') {
      this.endingCharDelay -= dt;
      while (this.endingCharDelay <= 0 && this.endingPhase === 'typing') {
        const entry = GameEngine.ENDING_STORY[this.endingLineIdx];
        const el = this.endingLineEls[this.endingLineIdx];
        if (!entry || !el) {
          this.endingPhase = 'pre_scare';
          this.endingTimer = 0;
          break;
        }
        const ch = entry.text[this.endingCharIdx];
        this.endingCharIdx++;

        const textNode = document.createTextNode(ch);
        if (this.endingCursorEl && this.endingCursorEl.parentElement === el) {
          el.insertBefore(textNode, this.endingCursorEl);
        } else {
          el.appendChild(textNode);
        }

        if (ch !== ' ') {
          this.audio.playTypewriterKey(false);
        }

        if (this.endingCharIdx >= entry.text.length) {
          if (this.endingLineIdx < GameEngine.ENDING_STORY.length - 1) {
            this.endingPhase = 'line_pause';
            this.endingTimer = 0;
          } else {
            this.endingPhase = 'pre_scare';
            this.endingTimer = 0;
          }
          break;
        }

        const punctuationPause = ch === '.' ? 0.12 : ch === ',' || ch === '—' ? 0.08 : 0;
        this.endingCharDelay += entry.charDelay + Math.random() * 0.018 + punctuationPause;
      }
      return;
    }

    if (this.endingPhase === 'line_pause') {
      const waitSec = GameEngine.ENDING_STORY[this.endingLineIdx]?.pauseAfter ?? 0.85;
      if (this.endingTimer >= waitSec) {
        this.endingLineIdx++;
        this.endingCharIdx = 0;
        this.endingCharDelay = 0.12;
        this.endingPhase = 'typing';
        this.endingTimer = 0;
        this.audio.playTypewriterKey(true);
        const nextEl = this.endingLineEls[this.endingLineIdx];
        if (nextEl && this.endingCursorEl) {
          nextEl.appendChild(this.endingCursorEl);
        }
      }
      return;
    }

    if (this.endingPhase === 'pre_scare') {
      const waitSec = GameEngine.ENDING_STORY[this.endingLineIdx]?.pauseAfter ?? 0.85;
      if (this.endingTimer >= waitSec) {
        this.endingPhase = 'jumpscare';
        this.endingTimer = 0;
        if (this.endingOverlay) {
          this.endingOverlay.style.display = 'none';
        }
        this.scene.background = new THREE.Color(0x000000);
        this.scene.fog = new THREE.FogExp2(0x000000, 0.34);
        this.camera.fov = 54;
        this.camera.updateProjectionMatrix();
        this.camera.position.set(0, 62, 0);
        this.camera.rotation.set(0.04, 0, 0, 'YXZ');

        if (this.endingLight) {
          this.scene.remove(this.endingLight);
          this.endingLight.dispose();
        }
        this.endingLight = new THREE.PointLight(0xbfe8a6, 8.2, 6.2, 1.0);
        this.endingLight.position.set(0, 62.08, -0.24);
        this.scene.add(this.endingLight);

        if (this.directorHooks) {
          const ai = this.directorHooks.getAI();
          ai.isScriptedOverride = true;
          ai.model.rig.root.visible = true;
          ai.model.setOpacity(1);
          ai.model.setHorrorMorph(1);
          ai.animator.resetDisappear();
          ai.animator.setState('JUMPSCARE');
        }
        this.hud.triggerScareFlash(280);
        this.audio.playJumpscareRoar(2);
      }
      return;
    }

    if (this.endingPhase === 'jumpscare') {
      const duration = 0.78;
      const t = Math.min(1, this.endingTimer / duration);
      const lunge = 1 - Math.pow(1 - Math.min(1, t * 6.5), 3);
      const dist = THREE.MathUtils.lerp(2.45, 0.82, lunge);

      this.camera.position.set(0, 62, 0);
      const shakeAmp = Math.max(0, 1 - t) * 0.042;
      this.camera.rotation.set(
        0.04 + Math.cos(this.endingTimer * 54) * shakeAmp * 0.5,
        0,
        Math.sin(this.endingTimer * 62) * shakeAmp,
        'YXZ'
      );
      this.camera.updateMatrixWorld();

      if (this.directorHooks) {
        const ai = this.directorHooks.getAI();
        const model = this.directorHooks.getEntityModel();
        ai.position.set(0, 62 - 2.14, -dist);
        ai.yaw = 0;
        model.rig.root.position.copy(ai.position);
        model.rig.root.rotation.y = 0;
        ai.animator.update(dt, this.camera.position);
      }

      if (this.endingTimer >= duration) {
        this.endingPhase = 'out_black';
        this.endingTimer = 0;
        if (this.endingOverlay) {
          this.endingOverlay.innerHTML = '';
          this.endingOverlay.style.display = 'flex';
        }
        if (this.endingLight) {
          this.scene.remove(this.endingLight);
          this.endingLight.dispose();
          this.endingLight = null;
        }
      }
      return;
    }

    if (this.endingPhase === 'out_black') {
      if (this.endingTimer >= 2.0) {
        this.showMainMenu('main', true);
      }
    }
  }

  private startFullScreenJumpscare(forcedVariant?: number, fromCharge = false): void {
    if (this.isInspectSafeMode) {
      this.hud.showSubtitle('Inspect Safe Mode: Jumpscare disabled', 1400);
      return;
    }
    if (!this.directorHooks || this.mode === 'jumpscare' || this.mode === 'caught') return;
    this.mode = 'jumpscare';
    crazyGames.gameplayStop();
    this.jumpscareTimer = 0;
    this.jumpscareDuration = 1.15;
    this.jumpscareVariant =
      forcedVariant ?? (fromCharge ? 0 : Math.floor(Math.random() * 3));

    this.player.setEnabled(false);
    if (document.pointerLockElement) {
      document.exitPointerLock?.();
    }

    const ai = this.directorHooks.getAI();
    const recordLvlId =
      forcedVariant === undefined ? this.currentLevel?.definition.id : undefined;
    this.directorHooks.getDirector().dynamicDirector.recordJumpscareOccurred(recordLvlId);
    ai.isScriptedOverride = true;
    ai.model.setOpacity(1);
    ai.animator.resetDisappear();
    ai.animator.setState('JUMPSCARE');

    // Capture player gaze and compute automatic camera whip toward the attacking monster's face
    this.jumpscareStartYaw = this.player.yaw;
    this.jumpscareStartPitch = this.player.pitch;
    const dx = ai.position.x - this.camera.position.x;
    const dz = ai.position.z - this.camera.position.z;
    const horizDist = Math.hypot(dx, dz);
    if (forcedVariant === undefined && horizDist > 0.25 && horizDist < 8.5) {
      this.jumpscareAutoTurn = true;
      this.jumpscareTargetYaw = Math.atan2(-dx, -dz);
      this.jumpscareStartDist = THREE.MathUtils.clamp(horizDist, 1.32, 2.35);
    } else {
      this.jumpscareAutoTurn = false;
      this.jumpscareTargetYaw = this.player.yaw;
      this.jumpscareStartDist = 2.32;
    }

    // Dedicated close-up scare light balanced so mottled green pores & black eyes read without white blowout
    this.jumpscareLight = new THREE.PointLight(0xbfe6a8, 7.2, 5.8, 1.0);
    this.scene.add(this.jumpscareLight);

    // Balanced portrait FOV avoids wide-angle distortion while keeping full larger head, neck & upper shoulders framed
    this.camera.fov = 56;
    this.camera.updateProjectionMatrix();

    // Seamless handoff distance when lunging directly out of a corridor charge
    this.jumpscareVariant = fromCharge ? -1 : this.jumpscareVariant;

    this.hud.triggerScareFlash(380);
    this.audio.playJumpscareRoar(Math.max(0, this.jumpscareVariant));
  }

  private updateFullScreenJumpscare(dt: number): void {
    if (!this.directorHooks) return;
    this.jumpscareTimer += dt;

    const t = Math.min(1, this.jumpscareTimer / this.jumpscareDuration);
    const lunge = 1 - Math.pow(1 - Math.min(1, t * 5.8), 3);

    // Very fast, smooth automatic camera rotation toward the monster's face
    let currentYaw = this.jumpscareStartYaw;
    if (this.jumpscareAutoTurn) {
      const turnEase = 1 - Math.pow(1 - Math.min(1, this.jumpscareTimer / 0.14), 3);
      let yawDelta =
        ((this.jumpscareTargetYaw - this.jumpscareStartYaw + Math.PI) % (Math.PI * 2)) -
        Math.PI;
      if (yawDelta < -Math.PI) yawDelta += Math.PI * 2;
      currentYaw = this.jumpscareStartYaw + yawDelta * turnEase;
      this.player.yaw = currentYaw;
    }

    // Smoothly aim pitch toward face height before extracting camera basis vectors
    const basePitch = THREE.MathUtils.lerp(
      this.jumpscareStartPitch,
      0.05,
      Math.min(1, t * 7.8)
    );
    this.camera.rotation.set(basePitch, currentYaw, 0, 'YXZ');
    this.camera.updateMatrixWorld();

    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion);

    let startDist = this.jumpscareStartDist;
    let endDist = 0.96;
    // Center camera at eye/cheek height of 1.13x entity (~2.14m) so full head, eyes, teeth, neck & shoulders fit cleanly
    let yShift = -2.14;
    let xOffset = 0;
    let headRoll = 0;

    if (this.jumpscareVariant === 1) {
      // Corner lunge from left with subtle unnatural head tilt
      if (!this.jumpscareAutoTurn) startDist = 2.38;
      endDist = 0.95;
      xOffset = (1 - lunge) * -0.26 + 0.02;
      headRoll = 0.2;
      yShift = -2.13;
    } else if (this.jumpscareVariant === 2) {
      // Low rise directly into view
      if (!this.jumpscareAutoTurn) startDist = 2.34;
      endDist = 0.98;
      yShift = THREE.MathUtils.lerp(-2.42, -2.14, lunge);
      headRoll = -0.16;
    }

    const dist = THREE.MathUtils.lerp(startDist, endDist, lunge);

    const ai = this.directorHooks.getAI();
    const model = this.directorHooks.getEntityModel();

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
        .addScaledVector(forward, 0.24);
      this.jumpscareLight.position.y += 0.08;
    }

    // Sharp initial camera shake impact that settles enough to read the expression clearly
    const shakeAmp = Math.max(0, 1 - t * 1.15) * 0.032;
    this.camera.rotation.z = Math.sin(this.jumpscareTimer * 56) * shakeAmp;
    this.camera.rotation.x = basePitch + Math.cos(this.jumpscareTimer * 48) * shakeAmp * 0.55;

    if (this.jumpscareTimer >= this.jumpscareDuration) {
      this.finishJumpscareToGameOver();
    }
  }

  private finishJumpscareToGameOver(): void {
    if (this.directorHooks && this.currentLevel) {
      const ai = this.directorHooks.getAI();
      const gY = this.currentLevel.getGroundHeight(ai.position.x, ai.position.z, ai.position.y);
      ai.position.y = gY;
      ai.model.rig.root.position.y = gY;
    }
    if (this.jumpscareLight) {
      this.scene.remove(this.jumpscareLight);
      this.jumpscareLight.dispose();
      this.jumpscareLight = null;
    }
    this.camera.rotation.z = 0;
    if (this.camera.fov !== 68) {
      this.camera.fov = 68;
      this.camera.updateProjectionMatrix();
    }
    this.mode = 'caught';
    this.player.setEnabled(false);

    const restartLevelId = this.currentLevel?.definition.id ?? this.selectedLevel;
    const levelTitle = this.currentLevel?.definition.name ?? 'the dark';
    if (!this.isTestModeSession && !this.isInspectSafeMode) {
      this.saveData = SaveSystem.incrementDeathCount(this.saveData);
    }
    const triggerDeathAd =
      !this.isTestModeSession &&
      !this.isInspectSafeMode &&
      this.saveData.deathCount > 0 &&
      this.saveData.deathCount % 5 === 0;

    // Brief solid blackout cut after the scare; every 5th death triggers a CrazyGames midgame ad break
    const blackCurtain = document.createElement('div');
    blackCurtain.className = 'ending-curtain';
    blackCurtain.style.zIndex = '47';
    this.uiRoot.appendChild(blackCurtain);
    this.deathBlackoutCurtain = blackCurtain;

    const showGameOverCard = () => {
      if (this.mode !== 'caught') return;
      if (this.deathBlackoutCurtain) {
        this.deathBlackoutCurtain.remove();
        this.deathBlackoutCurtain = null;
      }

      const overlay = document.createElement('div');
      overlay.className = 'menu-overlay interactive';
      overlay.innerHTML = `
        <div class="horror-subcard" style="width:min(440px,90vw); padding:26px; border-color:rgba(165,55,48,0.45);">
          <div class="menu-section-label" style="color:#a8554f;">SIGNAL LOST</div>
          <div class="horror-title" style="font-size:30px; color:#d26862;">GAME OVER</div>
          <p class="menu-sub" style="margin:0;">
            The Green Entity caught you in <strong>${levelTitle}</strong>.<br/>
            Retrying will restart this sector while keeping your cleared progress.
          </p>
          <div class="menu-actions" style="margin-top:6px;">
            <button class="horror-btn primary" id="retry-btn"><span>RETRY ${restartLevelId === 0 ? 'TEST ROOM' : `SECTOR ${restartLevelId}`}</span></button>
            <button class="horror-btn" id="menu-btn"><span>MAIN MENU</span></button>
          </div>
        </div>
      `;
      this.uiRoot.appendChild(overlay);
      overlay.querySelector('#retry-btn')?.addEventListener('click', () => {
        this.audio.initOnUserGesture();
        this.startLevel(restartLevelId, false);
      });
      overlay.querySelector('#menu-btn')?.addEventListener('click', () => {
        this.audio.initOnUserGesture();
        this.showMainMenu();
      });
    };

    this.deathBlackoutTimeout = window.setTimeout(() => {
      this.deathBlackoutTimeout = 0;
      if (this.mode !== 'caught') return;
      if (triggerDeathAd) {
        crazyGames.requestMidgameAd({
          onAdStart: () => {
            this.adPaused = true;
            this.audio.setAdMuted(true);
            this.player.setEnabled(false);
          },
          onAdEnd: () => {
            this.adPaused = false;
            this.audio.setAdMuted(false);
            this.lastTime = performance.now();
            showGameOverCard();
          },
        });
      } else {
        showGameOverCard();
      }
    }, 550);
  }

  private handleCaught(directJumpscare = false): void {
    if (this.isInspectSafeMode) return;
    this.damageInvulnTimer = 2.6;
    this.player.health = 0;
    this.startFullScreenJumpscare(undefined, directJumpscare);
  }

  private beginElevatorAmbush(): void {
    if (!this.currentLevel) return;
    this.mode = 'elevator';
    this.elevatorPhase = 'closing_ambush';
    this.elevatorTimer = 0;
    this.elevatorDoorsSlammed = false;
    this.elevatorAmbushShrieked = false;
    this.exitDoorProgress = 1;
    this.currentLevel.setExitDoorOpen(1);
    this.currentLevel.setExitLockedInside(true);
    // Keep full movement & free camera look unlocked inside the elevator cab
    this.player.setEnabled(true);

    const cabCenterZ = this.currentLevel.exitPosition.z;
    const exitY = this.currentLevel.exitPosition.y;
    const origin = new THREE.Vector3(this.currentLevel.exitDoorX - 0.6, exitY + 1.4, cabCenterZ);
    let bestX = this.currentLevel.exitDoorX - 4.2;
    for (const offset of [10.5, 8.5, 6.8, 5.2, 3.8]) {
      const candX = this.currentLevel.exitDoorX - offset;
      const cell = this.currentLevel.worldToGrid(new THREE.Vector3(candX, exitY, cabCenterZ), 0);
      if (!this.currentLevel.isBlockedCell(cell.gx, cell.gz, 0)) {
        if (
          this.currentLevel.hasLineOfSight(
            origin,
            new THREE.Vector3(candX, exitY + 1.4, cabCenterZ)
          )
        ) {
          bestX = candX;
          break;
        }
      }
    }
    this.elevatorAmbushStartX = bestX;

    if (this.elevatorLight) {
      this.scene.remove(this.elevatorLight);
      this.elevatorLight.dispose();
    }
    this.elevatorLight = new THREE.PointLight(0xd9ebe0, 1.7, 16, 1.5);
    this.elevatorLight.position.set(this.currentLevel.exitDoorX - 2.4, exitY + 2.55, cabCenterZ);
    this.scene.add(this.elevatorLight);

    const skipElevatorAmbush = this.isInspectSafeMode && !this.isElevatorPreviewMode;
    if (this.directorHooks) {
      const ai = this.directorHooks.getAI();
      if (skipElevatorAmbush) {
        ai.model.rig.root.visible = false;
      } else {
        ai.isScriptedOverride = true;
        ai.animator.resetDisappear();
        ai.model.setHorrorMorph(0.9);
        ai.model.setOpacity(1);
        ai.model.rig.root.visible = true;
        ai.position.set(this.elevatorAmbushStartX, exitY, cabCenterZ);
        ai.yaw = Math.PI / 2;
        ai.model.rig.root.position.copy(ai.position);
        ai.model.rig.root.rotation.y = ai.yaw;
        ai.animator.setState('STARE', false);
        ai.animator.update(0.016, this.camera.position);
      }
    }

    if (!skipElevatorAmbush) {
      this.audio.playAppearanceCue('still');
    }
    if (this.lastSnapshot && this.flashlight) {
      this.hud.update(this.lastSnapshot, this.pacing, this.flashlight.getRangeLabel(), null);
    }
    this.hud.showSubtitle('Door closing...', 1100);
  }

  private updateElevatorSequence(dt: number): void {
    if (!this.currentLevel) return;
    this.elevatorTimer += dt;
    const t = this.elevatorTimer;
    const cabCenterZ = this.currentLevel.exitPosition.z;
    const exitY = this.currentLevel.exitPosition.y;

    if (this.flashlight) {
      this.player.update(dt, this.camera, this.currentLevel);
      this.flashlight.update(dt, this.camera);
      const activeFloor = this.currentLevel.getFloorFromGroundY(this.player.groundY);
      const gridCell = this.currentLevel.worldToGrid(this.player.position, activeFloor);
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
        inSafeRoom: this.currentLevel.isSafeCell(gridCell.gx, gridCell.gz, gridCell.floor),
        behaviorSignals: this.player.getBehaviorSignals(),
      };
      this.lastSnapshot = snapshot;
      this.hud.update(snapshot, this.pacing, this.flashlight.getRangeLabel(), null);
    }

    if (this.elevatorPhase === 'closing_ambush') {
      if (t >= 1.82 && t < 2.22) {
        const amp = (1 - (t - 1.82) / 0.4) * 0.024;
        this.camera.rotation.z = Math.sin(t * 58) * amp;
        this.camera.rotation.x += Math.cos(t * 49) * amp * 0.45;
      } else {
        this.camera.rotation.z = 0;
      }

      // Start hydraulic door close shortly after entering
      if (t >= 0.22 && !this.elevatorDoorsSlammed) {
        if (t - dt < 0.22) {
          this.audio.playElevatorDoors(false);
        }
        const closeP = Math.min(1, (t - 0.22) / 1.6);
        this.exitDoorProgress = Math.max(0, 1 - closeP);
        this.currentLevel.setExitDoorOpen(this.exitDoorProgress);
      }

      if (t >= 1.82 && !this.elevatorDoorsSlammed) {
        this.elevatorDoorsSlammed = true;
        this.exitDoorProgress = 0;
        this.currentLevel.setExitDoorOpen(0);
        this.audio.playElevatorSlam();
      }

      // Update alien standing then charging right up to the closing gap (skipped only in non-elevator Inspect Safe Mode)
      if (this.directorHooks) {
        const ai = this.directorHooks.getAI();
        const skipElevatorAmbush = this.isInspectSafeMode && !this.isElevatorPreviewMode;
        if (skipElevatorAmbush) {
          ai.model.rig.root.visible = false;
        } else if (t < 0.42) {
          ai.animator.setState('STARE', false);
          ai.animator.update(dt, this.camera.position);
        } else if (t < 1.88) {
          if (t - dt < 0.42) {
            ai.animator.setState('CHASE', false);
            ai.animator.setMovementSpeed(16.5);
            this.audio.playChaseStart();
            this.audio.playChargeRush();
          }
          const runP = Math.min(1, (t - 0.42) / 1.32);
          const accel = Math.pow(runP, 1.15);
          const stopX = this.currentLevel.exitDoorX - 0.56;
          ai.position.x = THREE.MathUtils.lerp(this.elevatorAmbushStartX, stopX, accel);
          ai.position.z = cabCenterZ;
          ai.position.y = exitY;
          ai.yaw = Math.PI / 2;
          ai.model.rig.root.position.copy(ai.position);
          ai.model.rig.root.rotation.y = ai.yaw;
          if (runP > 0.78) {
            ai.animator.setState('JUMPSCARE', false);
            ai.model.setHorrorMorph(1);
            if (!this.elevatorAmbushShrieked) {
              this.elevatorAmbushShrieked = true;
              this.audio.playIntroJumpShriek();
            }
          }
          ai.animator.update(dt, this.camera.position);
        } else {
          ai.model.rig.root.visible = false;
        }
      }

      if (this.elevatorLight) {
        this.elevatorLight.intensity = t > 1.82 ? 0.5 : 1.5 + Math.sin(t * 26) * 0.45;
      }
      this.currentLevel.updateLights(dt, this.player.position, t > 0.3 && t < 1.85 ? 0.55 : 0);

      if (t >= 2.25) {
        this.camera.rotation.z = 0;
        this.elevatorPhase = 'descending';
        this.elevatorTimer = 0;
        if (this.elevatorLight) {
          this.scene.remove(this.elevatorLight);
          this.elevatorLight.dispose();
          this.elevatorLight = null;
        }
        this.audio.startElevatorRideHum();
        this.hud.showSubtitle('Descending...', 2200);
        const curtain = document.createElement('div');
        curtain.className = 'wake-curtain';
        curtain.style.transition = 'opacity 0.65s ease-in';
        curtain.style.opacity = '0';
        this.uiRoot.appendChild(curtain);
        this.elevatorCurtain = curtain;
      }
      return;
    }

    if (this.elevatorPhase === 'descending') {
      const vibY = Math.sin(t * 42) * 0.008 + Math.sin(t * 19) * 0.004;
      const vibZ = Math.cos(t * 31) * 0.0025;
      this.camera.position.y += vibY;
      this.camera.rotation.z = vibZ;
      this.currentLevel.updateLights(dt, this.player.position, 0.15);

      if (t >= 1.65 && this.elevatorCurtain) {
        this.elevatorCurtain.style.opacity = '1';
      }
      if (t >= 2.38 && !this.elevatorAdRequested) {
        this.elevatorAdRequested = true;
        this.camera.rotation.z = 0;
        this.audio.stopElevatorRideHum();
        crazyGames.gameplayStop();
        const lvlId = this.currentLevel.definition.id;
        if (lvlId >= 1 && lvlId < LEVELS.length) {
          if (!this.isTestModeSession && !this.isInspectSafeMode) {
            this.saveData = SaveSystem.markLevelCompleted(this.saveData, lvlId);
            crazyGames.reportCompletion(Math.round((lvlId / LEVELS.length) * 100));
            crazyGames.happytime();
          }
          crazyGames.requestMidgameAd({
            onAdStart: () => {
              this.adPaused = true;
              this.audio.setAdMuted(true);
              this.player.setEnabled(false);
            },
            onAdEnd: () => {
              this.adPaused = false;
              this.audio.setAdMuted(false);
              this.lastTime = performance.now();
              this.startLevel(lvlId + 1, false, true);
            },
          });
        } else if (lvlId >= LEVELS.length) {
          if (!this.isTestModeSession && !this.isInspectSafeMode) {
            this.saveData = SaveSystem.markLevelCompleted(this.saveData, lvlId);
          }
          this.startFinalEndingSequence();
        } else {
          this.handleLevelWin(false);
        }
      }
      return;
    }

    if (this.elevatorPhase === 'arriving') {
      this.camera.rotation.z = 0;
      this.currentLevel.updateLights(dt, this.player.position, 0);

      if (this.elevatorCurtain && t >= 0.05) {
        this.elevatorCurtain.style.opacity = '0';
      }
      if (t >= 0.45 && !this.elevatorArrivalOpened) {
        this.elevatorArrivalOpened = true;
        this.audio.playElevatorDing();
        this.audio.playElevatorDoors(true);
      }
      if (t >= 0.45) {
        this.arrivalDoorProgress = Math.min(1, (t - 0.45) / 0.9);
        this.currentLevel.setArrivalDoorOpen(this.arrivalDoorProgress);
      }
      if (t >= 1.45) {
        this.elevatorCurtain?.remove();
        this.elevatorCurtain = null;
        this.arrivalDoorProgress = 1;
        this.currentLevel.setArrivalDoorOpen(1);
        this.elevatorPhase = 'none';
        this.mode = 'playing';
        this.player.setEnabled(true);
        crazyGames.gameplayStart();
        this.hud.showSubtitle(this.currentLevel.definition.subtitle, 3200);
      }
    }
  }

  private loop = (): void => {
    this.animId = requestAnimationFrame(this.loop);
    if (this.mode === 'showcase') return;
    if (this.adPaused || this.orientationPaused) {
      this.lastTime = performance.now();
      return;
    }

    const now = performance.now();
    const dt = Math.min((now - this.lastTime) / 1000, 0.05);
    this.lastTime = now;

    if (this.mode === 'intro' && this.intro) {
      this.intro.update(dt);
      if (this.intro) {
        this.renderer.render(this.intro.scene, this.intro.camera);
      }
      return;
    }

    if (this.mode === 'waking' && this.currentLevel) {
      this.wakeTimer += dt;
      const p = Math.min(1, this.wakeTimer / 2.2);
      const ease = 1 - Math.pow(1 - p, 3);
      const standY =
        this.currentLevel.spawnPosition.y + THREE.MathUtils.lerp(0.28, 1.62, ease);
      const pitch = THREE.MathUtils.lerp(-0.24, 0, ease);
      const roll = THREE.MathUtils.lerp(0.26, 0, ease);
      this.camera.position.set(this.player.position.x, standY, this.player.position.z);
      this.camera.rotation.set(pitch, this.player.yaw, roll, 'YXZ');
      this.flashlight?.update(dt, this.camera);
      this.currentLevel.updateLights(dt, this.player.position, 0);
      this.renderer.render(this.scene, this.camera);
      if (p >= 1) {
        this.wakeCurtain?.remove();
        this.wakeCurtain = null;
        this.camera.rotation.z = 0;
        this.mode = 'playing';
        this.player.setEnabled(true);
        crazyGames.gameplayStart();
      }
      return;
    }

    if (this.mode === 'elevator' && this.currentLevel) {
      this.updateElevatorSequence(dt);
      this.renderer.render(this.scene, this.camera);
      return;
    }

    if (this.mode === 'ending') {
      this.updateEndingSequence(dt);
      this.renderer.render(this.scene, this.camera);
      return;
    }

    if (this.mode === 'jumpscare') {
      this.updateFullScreenJumpscare(dt);
      this.renderer.render(this.scene, this.camera);
      return;
    }

    if (this.mode === 'playing' && this.currentLevel && this.flashlight) {
      this.player.update(dt, this.camera, this.currentLevel);
      this.flashlight.update(dt, this.camera);

      if (this.elevatorPhase === 'door_opening') {
        this.exitDoorProgress = Math.min(1, this.exitDoorProgress + dt / 0.85);
        this.currentLevel.setExitDoorOpen(this.exitDoorProgress);
        if (this.exitDoorProgress >= 1) {
          this.elevatorPhase = 'door_open';
        }
      }
      if (
        (this.elevatorPhase === 'door_opening' || this.elevatorPhase === 'door_open') &&
        Math.abs(this.player.groundY - this.currentLevel.exitPosition.y) < 1.8 &&
        this.player.position.x > this.currentLevel.exitDoorX + 0.22
      ) {
        this.beginElevatorAmbush();
        this.renderer.render(this.scene, this.camera);
        return;
      }

      const activeFloor = this.currentLevel.getFloorFromGroundY(this.player.groundY);
      const gridCell = this.currentLevel.worldToGrid(this.player.position, activeFloor);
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
        inSafeRoom: this.currentLevel.isSafeCell(gridCell.gx, gridCell.gz, gridCell.floor),
        behaviorSignals: this.player.getBehaviorSignals(),
      };
      this.lastSnapshot = snapshot;

      let flickerBoost = 0;
      let entityDistance = 99;
      let caught = false;
      let directJumpscare = false;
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
          directJumpscare = Boolean(res.directJumpscare);
        }

        const animState = ai.animator.getState();
        isDancing = animState === 'DANCE';
        isStaring = animState === 'STARE';

        const telEl = this.uiRoot.querySelector('#tm-telemetry');
        if (telEl) {
          const chaseTag = ai.aiState === 'CHASE' ? ` (${ai.chaseStyle})` : '';
          telEl.textContent = `AI: ${ai.aiState}${chaseTag} • Anim: ${animState} • ${entityDistance.toFixed(1)}m`;
        }
        const dirEl = this.uiRoot.querySelector('#tm-director');
        if (dirEl) {
          const dir = this.directorHooks.getDirector();
          const st = dir.getStressSnapshot();
          const mem = dir.dynamicDirector.getMemory();
          const m = mem.metrics;
          const lvl = this.currentLevel.definition.id;
          const dCount = dir.dynamicDirector.getLevelDeathCount(lvl);
          const dTarget = dir.dynamicDirector.getLevelDeathTarget(lvl);
          dirEl.textContent = `Stress: ${st.level} (${Math.round(st.score)}) • Mem: ${mem.records.length} • S:${m.distantSightings} C:${m.cornerEncounters} H:${m.chases} NL:${m.nonLethalJumpscares} L:${m.lethalJumpscares} D:${dCount}/${dTarget} • ${dir.getDirectorSummary()}`;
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

      if (!this.isInspectSafeMode) {
        if (directJumpscare) {
          this.handleCaught(true);
        } else if (this.damageInvulnTimer > 0) {
          this.damageInvulnTimer -= dt;
        } else if (caught) {
          this.handleCaught(true);
        }
      }

      const interactKey = formatKeyCode(this.saveData.keybinds.interact);
      const target = this.findNearbyInteractable();
      let prompt: string | null = null;
      if (target.collectible) {
        if (target.collectible.kind === 'battery')
          prompt = `[${interactKey}] Pick up Battery`;
        else if (target.collectible.kind === 'keycard')
          prompt = `[${interactKey}] Pick up Security Keycard`;
        else if (target.collectible.kind === 'lore')
          prompt = `[${interactKey}] Read ${target.collectible.loreTitle ?? 'Document'}`;
        else if (target.collectible.kind === 'secret_console')
          prompt = `[${interactKey}] Override Containment Lock (Secret)`;
        else prompt = `[${interactKey}] Activate Power Breaker`;
      } else if (target.lockedDoor) {
        prompt = this.hasKeycard
          ? `[${interactKey}] Unlock Maintenance Door`
          : 'LOCKED — Needs Security Keycard';
      } else if (target.atExit) {
        prompt =
          this.fusesCollected >= this.currentLevel.definition.requiredFuses
            ? `[${interactKey}] Open ${this.currentLevel.definition.nextSectorLabel ?? 'Exit Elevator'}`
            : `ELEVATOR LOCKED (${this.fusesCollected}/${this.currentLevel.definition.requiredFuses} Breakers)`;
      } else if (this.elevatorPhase === 'door_opening' || this.elevatorPhase === 'door_open') {
        prompt = 'Walk inside the elevator';
      }

      this.hud.update(
        snapshot,
        this.pacing,
        this.flashlight.getRangeLabel(),
        prompt,
        this.player.getTouchSprint(),
        this.player.getTouchCrouch()
      );
    }

    this.renderer.render(this.scene, this.camera);
  };

  dispose(): void {
    cancelAnimationFrame(this.animId);
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('orientationchange', this.onResize);
    window.screen?.orientation?.removeEventListener?.('change', this.onResize);
    window.removeEventListener('keydown', this.onPauseKeyDown);
    window.removeEventListener('pointerdown', this.onGlobalPointerDown, true);
    window.removeEventListener('touchend', this.onGlobalAudioUnlock, true);
    window.removeEventListener('click', this.onGlobalAudioUnlock, true);
    window.removeEventListener('keydown', this.onGlobalAudioUnlock, true);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.canvas.removeEventListener('contextmenu', this.onPreventContextMenu);
    this.uiRoot.removeEventListener('contextmenu', this.onPreventContextMenu);
    this.orientationOverlay?.remove();
    this.orientationOverlay = null;
    this.platformMuteUnsub?.();
    this.platformMuteUnsub = null;
    crazyGames.dispose();
    this.showcase?.dispose();
    this.cleanupLevel();
    this.player.dispose();
    this.audio.dispose();
    this.renderer.dispose();
  }
}
