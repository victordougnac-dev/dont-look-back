import * as THREE from 'three';
import {
  CollectibleSpawn,
  GraphicsQuality,
  HorrorPacingState,
  PlayerSnapshot,
} from '../types';
import { LEVELS } from '../world/LevelData';
import { BuiltLevel, buildLevel } from '../world/LevelBuilder';
import { FlashlightSystem } from '../systems/FlashlightSystem';
import { AudioEngine } from '../systems/AudioEngine';
import { PlayerController } from './PlayerController';
import { HUD } from '../ui/HUD';
import { EntityShowcase } from '../entity/EntityShowcase';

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

  private quality: GraphicsQuality = 'medium';
  private selectedLevel = 1;
  private currentLevel: BuiltLevel | null = null;
  private flashlight: FlashlightSystem | null = null;
  private directorHooks: ActiveDirectorHooks | null = null;
  private directorFactory: DirectorFactory | null = null;

  private pacing: HorrorPacingState = 'EXPLORATION';
  private fusesCollected = 0;
  private mode: 'menu' | 'playing' | 'paused' | 'won' | 'caught' | 'showcase' = 'menu';
  private showcase: EntityShowcase | null = null;

  private animId = 0;
  private lastTime = performance.now();
  private damageInvulnTimer = 0;

  constructor(
    canvas: HTMLCanvasElement,
    uiRoot: HTMLElement,
    directorFactory?: DirectorFactory
  ) {
    this.canvas = canvas;
    this.uiRoot = uiRoot;
    this.directorFactory = directorFactory ?? null;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(
      68,
      window.innerWidth / window.innerHeight,
      0.1,
      55
    );

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.applyQuality(this.quality);

    this.audio = new AudioEngine();
    this.hud = new HUD(uiRoot);

    this.player = new PlayerController(canvas, {
      onInteract: () => this.handleInteract(),
      onToggleFlashlight: () => this.handleToggleFlashlight(),
      onCycleFlashlightRange: (dir) => this.handleCycleRange(dir),
      onUseBattery: () => this.handleUseBattery(),
      onFootstep: (sprinting, crouching) => this.audio.playFootstep(sprinting, crouching),
      onPause: () => this.togglePause(),
    });

    window.addEventListener('resize', this.onResize);
    this.showMainMenu();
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
    this.player.setEnabled(false);

    this.uiRoot.innerHTML = `
      <div class="menu-overlay interactive">
        <div class="panel menu-card">
          <div>
            <div class="menu-title">DON'T LOOK BACK</div>
            <p class="menu-sub">
              Explore dark liminal corridors, power the emergency breakers, manage your flashlight battery, and survive The Green Entity.
            </p>
          </div>

          <div>
            <div class="menu-section-label">Select Level</div>
            <div class="menu-row" id="level-buttons">
              ${LEVELS.map(
                (lvl) =>
                  `<button class="btn ${
                    lvl.id === this.selectedLevel ? 'active' : ''
                  }" data-level="${lvl.id}">LVL ${lvl.id}</button>`
              ).join('')}
            </div>
          </div>

          <div>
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

          <div class="menu-actions">
            <button class="btn primary" id="start-game-btn">ENTER CORRIDORS</button>
            <button class="btn" id="open-showcase-btn">CREATURE LAB</button>
            <button class="btn" id="toggle-mute-btn">${
              this.audio.muted ? 'SOUND: OFF' : 'SOUND: ON'
            }</button>
          </div>
        </div>
      </div>
    `;

    this.uiRoot.querySelectorAll<HTMLButtonElement>('[data-level]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.selectedLevel = Number(btn.dataset.level);
        this.uiRoot
          .querySelectorAll('[data-level]')
          .forEach((b) => b.classList.toggle('active', b === btn));
      });
    });

    this.uiRoot.querySelectorAll<HTMLButtonElement>('[data-quality]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.applyQuality(btn.dataset.quality as GraphicsQuality);
        this.uiRoot
          .querySelectorAll('[data-quality]')
          .forEach((b) => b.classList.toggle('active', b === btn));
      });
    });

    this.uiRoot.querySelector('#start-game-btn')?.addEventListener('click', () => {
      this.audio.initOnUserGesture();
      this.startLevel(this.selectedLevel);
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
    const def = LEVELS.find((l) => l.id === levelId) ?? LEVELS[0];
    this.selectedLevel = def.id;

    this.currentLevel = buildLevel(def, this.scene, this.quality);
    this.flashlight = new FlashlightSystem(this.scene, this.quality);
    this.fusesCollected = 0;
    this.pacing = 'EXPLORATION';
    this.damageInvulnTimer = 0;

    // Face down initial corridor (+X)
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
    }

    this.hud.mountInGame(def.name);
    this.hud.showSubtitle(def.subtitle, 3600);
    this.mode = 'playing';
  }

  private cleanupLevel(): void {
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
        this.startLevel(this.selectedLevel);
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
      c.collected = true;
      if (c.kind === 'battery') {
        if (c.mesh) c.mesh.visible = false;
        this.flashlight.addSpareBattery(1);
        this.audio.playPickup('battery');
        this.hud.showSubtitle('Picked up Battery (+1 spare / recharge).', 1700);
      } else {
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
    const hasNext = this.selectedLevel < LEVELS.length;

    const overlay = document.createElement('div');
    overlay.className = 'menu-overlay interactive';
    overlay.innerHTML = `
      <div class="panel menu-card" style="max-width: 440px;">
        <div class="menu-title" style="font-size: 26px;">
          ${hasNext ? 'SECTOR CLEARED' : 'YOU ESCAPED'}
        </div>
        <p class="menu-sub">
          ${
            hasNext
              ? `You survived ${this.currentLevel?.definition.name}. The deeper floors are darker.`
              : 'You survived all 5 sectors of DON\'T LOOK BACK.'
          }
        </p>
        <div class="menu-actions">
          ${
            hasNext
              ? `<button class="btn primary" id="next-lvl-btn">CONTINUE TO LEVEL ${
                  this.selectedLevel + 1
                }</button>`
              : ''
          }
          <button class="btn" id="menu-btn">MAIN MENU</button>
        </div>
      </div>
    `;
    this.uiRoot.appendChild(overlay);

    overlay.querySelector('#next-lvl-btn')?.addEventListener('click', () => {
      this.startLevel(this.selectedLevel + 1);
    });
    overlay.querySelector('#menu-btn')?.addEventListener('click', () => {
      this.showMainMenu();
    });
  }

  private handleCaught(): void {
    this.damageInvulnTimer = 2.6;
    this.player.health = Math.max(0, this.player.health - 1);
    this.hud.triggerScareFlash(360);
    this.audio.playScareSting(true);

    if (this.player.health > 0) {
      this.hud.showSubtitle('IT FOUND YOU — RUN!', 2200);
      return;
    }

    this.mode = 'caught';
    this.player.setEnabled(false);
    const overlay = document.createElement('div');
    overlay.className = 'menu-overlay interactive';
    overlay.innerHTML = `
      <div class="panel menu-card" style="max-width: 420px; border-color: rgba(210,70,60,0.45);">
        <div class="menu-title" style="font-size: 26px; color: #e26d66;">YOU LOOKED BACK</div>
        <p class="menu-sub">The Green Entity caught you in ${
          this.currentLevel?.definition.name ?? 'the dark'
        }.</p>
        <div class="menu-actions">
          <button class="btn primary" id="retry-btn">RETRY LEVEL</button>
          <button class="btn danger" id="menu-btn">MAIN MENU</button>
        </div>
      </div>
    `;
    this.uiRoot.appendChild(overlay);
    overlay.querySelector('#retry-btn')?.addEventListener('click', () => {
      this.startLevel(this.selectedLevel);
    });
    overlay.querySelector('#menu-btn')?.addEventListener('click', () => {
      this.showMainMenu();
    });
  }

  private loop = (): void => {
    this.animId = requestAnimationFrame(this.loop);
    if (this.mode === 'showcase') return;

    const now = performance.now();
    const dt = Math.min((now - this.lastTime) / 1000, 0.05);
    this.lastTime = now;

    if (this.mode === 'playing' && this.currentLevel && this.flashlight) {
      this.player.update(dt, this.camera, this.currentLevel);
      this.flashlight.update(dt, this.camera);

      // Animate uncollected battery spin/bob
      for (const c of this.currentLevel.collectibles) {
        if (!c.collected && c.kind === 'battery' && c.mesh) {
          c.mesh.rotation.y += dt * 1.4;
          c.mesh.position.y = 0.32 + Math.sin(now * 0.003 + c.position.x) * 0.04;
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
        inSafeRoom: this.currentLevel.isSafeCell(gridCell.gx, gridCell.gz),
      };

      let flickerBoost = 0;
      let entityDistance = 99;
      let caught = false;

      if (this.directorHooks) {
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

      this.currentLevel.updateLights(dt, this.player.position, flickerBoost);
      this.audio.updateAtmosphere(this.pacing, entityDistance);

      if (this.damageInvulnTimer > 0) {
        this.damageInvulnTimer -= dt;
      } else if (caught) {
        this.handleCaught();
      }

      // Nearby interaction prompt
      const target = this.findNearbyInteractable();
      let prompt: string | null = null;
      if (target.collectible) {
        prompt =
          target.collectible.kind === 'battery'
            ? '[E] Pick up Battery'
            : '[E] Activate Power Breaker';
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
