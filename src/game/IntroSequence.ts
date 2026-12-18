import * as THREE from 'three';
import { GraphicsQuality } from '../types';
import { ProceduralTextures } from '../world/ProceduralTextures';
import { GreenEntityModel } from '../entity/GreenEntityModel';
import { GreenEntityAnimator } from '../entity/GreenEntityAnimator';
import { AudioEngine } from '../systems/AudioEngine';

export class IntroSequence {
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  private entityModel: GreenEntityModel;
  private animator: GreenEntityAnimator;
  private overlay: HTMLDivElement;
  private titleEl: HTMLDivElement;
  private skipEl: HTMLDivElement | null = null;
  private audioHintEl: HTMLDivElement | null = null;

  private farLight: THREE.PointLight;
  private midLight: THREE.PointLight;
  private elapsed = 0;
  private finished = false;
  private triggeredCut = false;
  private triggeredTitle = false;
  private triggeredSting = false;
  private triggeredWake = false;
  private neckStartYaw = 0.42;

  private keyHandler: (e: KeyboardEvent) => void;
  private pointerHandler: () => void;

  constructor(
    private uiRoot: HTMLElement,
    private audio: AudioEngine,
    quality: GraphicsQuality,
    private allowSkip: boolean,
    private onComplete: (skipped: boolean) => void
  ) {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0b0b06);
    this.scene.fog = new THREE.FogExp2(0x16150b, 0.055);

    this.camera = new THREE.PerspectiveCamera(
      58,
      window.innerWidth / window.innerHeight,
      0.1,
      45
    );
    this.camera.position.set(0, 1.48, -2.0);
    this.camera.lookAt(0, 1.24, -15.5);

    // Yellowed liminal office corridor matching Level 1
    const wallTex = ProceduralTextures.getWallTexture(0x8e864e, 0);
    wallTex.repeat.set(9, 1);
    const wallBump = quality !== 'low' ? ProceduralTextures.getWallBumpMap() : null;
    if (wallBump) wallBump.repeat.set(9, 1);

    const wallMat = new THREE.MeshStandardMaterial({
      map: wallTex,
      bumpMap: wallBump,
      bumpScale: 0.03,
      roughness: 0.88,
      metalness: 0.04,
    });

    const floorTex = ProceduralTextures.getFloorTexture(0x4b4836);
    floorTex.repeat.set(2, 10);
    const floorMat = new THREE.MeshStandardMaterial({
      map: floorTex,
      roughness: 0.85,
      metalness: 0.05,
    });

    const ceilTex = ProceduralTextures.getCeilingTexture(0x635f42);
    ceilTex.repeat.set(2, 10);
    const ceilMat = new THREE.MeshStandardMaterial({
      map: ceilTex,
      roughness: 0.92,
      metalness: 0.02,
    });

    const corridorLen = 30;
    const corridorWidth = 3.6;
    const wallHeight = 3.3;

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(corridorWidth, corridorLen),
      floorMat
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(0, 0, -corridorLen / 2 + 2);
    this.scene.add(floor);

    const ceiling = new THREE.Mesh(
      new THREE.PlaneGeometry(corridorWidth, corridorLen),
      ceilMat
    );
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.set(0, wallHeight, -corridorLen / 2 + 2);
    this.scene.add(ceiling);

    const wallGeo = new THREE.PlaneGeometry(corridorLen, wallHeight);
    const leftWall = new THREE.Mesh(wallGeo, wallMat);
    leftWall.rotation.y = Math.PI / 2;
    leftWall.position.set(-corridorWidth / 2, wallHeight / 2, -corridorLen / 2 + 2);
    this.scene.add(leftWall);

    const rightWall = new THREE.Mesh(wallGeo, wallMat);
    rightWall.rotation.y = -Math.PI / 2;
    rightWall.position.set(corridorWidth / 2, wallHeight / 2, -corridorLen / 2 + 2);
    this.scene.add(rightWall);

    const endWall = new THREE.Mesh(
      new THREE.PlaneGeometry(corridorWidth, wallHeight),
      wallMat
    );
    endWall.position.set(0, wallHeight / 2, -corridorLen + 2);
    this.scene.add(endWall);

    // Ceiling fluorescent light panels down the yellow corridor
    const fixtureMat = new THREE.MeshStandardMaterial({
      color: 0xd8dec5,
      emissive: 0xcbd49e,
      emissiveIntensity: 0.85,
      roughness: 0.35,
    });
    const fixtureGeo = new THREE.BoxGeometry(0.95, 0.06, 0.28);
    for (const fz of [-4, -9.5, -15.2, -21]) {
      const fix = new THREE.Mesh(fixtureGeo, fixtureMat);
      fix.position.set(0, wallHeight - 0.03, fz);
      this.scene.add(fix);
    }

    const ambient = new THREE.AmbientLight(0x282716, 0.65);
    this.scene.add(ambient);

    this.midLight = new THREE.PointLight(0xd9d29c, 2.2, 13, 1.5);
    this.midLight.position.set(0, 2.95, -5.5);
    this.scene.add(this.midLight);

    // Dedicated light revealing the Green Entity cleanly at the far end of the corridor
    this.farLight = new THREE.PointLight(0xd8e0aa, 0.2, 15, 1.35);
    this.farLight.position.set(0, 2.9, -14.8);
    this.scene.add(this.farLight);

    this.entityModel = new GreenEntityModel(quality);
    this.entityModel.rig.root.position.set(0, 0, -15.6);
    this.entityModel.rig.root.rotation.y = 0;
    this.entityModel.setOpacity(0);
    this.scene.add(this.entityModel.rig.root);

    this.animator = new GreenEntityAnimator(this.entityModel);
    this.animator.setState('IDLE');

    // Cinematic black fade / distressed title overlay
    this.overlay = document.createElement('div');
    this.overlay.className = 'intro-overlay';
    this.overlay.innerHTML = `
      <div class="intro-black" id="intro-black"></div>
      <div class="intro-vignette"></div>
      <div class="intro-title" id="intro-title" aria-hidden="true">
        <span class="t-word">WHAT</span>
        <span class="t-word t-odd">HAPPENED</span>
        <span class="t-word">TO</span>
        <span class="t-word t-odd2">HIM?</span>
      </div>
    `;

    this.titleEl = this.overlay.querySelector('#intro-title') as HTMLDivElement;

    if (this.allowSkip) {
      this.skipEl = document.createElement('div');
      this.skipEl.className = 'intro-skip';
      this.skipEl.textContent = 'ESC / SPACE TO SKIP';
      this.overlay.appendChild(this.skipEl);
    }

    this.audioHintEl = document.createElement('div');
    this.audioHintEl.className = 'intro-audio-hint';
    this.audioHintEl.textContent = 'Click anywhere to enable sound';
    this.overlay.appendChild(this.audioHintEl);

    this.uiRoot.appendChild(this.overlay);

    this.pointerHandler = () => {
      this.audio.initOnUserGesture();
      if (this.audioHintEl) {
        this.audioHintEl.style.opacity = '0';
      }
    };

    this.keyHandler = (e: KeyboardEvent) => {
      this.audio.initOnUserGesture();
      if (this.audioHintEl) {
        this.audioHintEl.style.opacity = '0';
      }
      if (this.allowSkip && (e.code === 'Escape' || e.code === 'Space')) {
        e.preventDefault();
        this.finish(true);
      }
    };

    window.addEventListener('pointerdown', this.pointerHandler);
    window.addEventListener('keydown', this.keyHandler);
  }

  onResize(width: number, height: number): void {
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  update(dt: number): void {
    if (this.finished) return;
    this.elapsed += dt;
    const t = this.elapsed;

    const blackEl = this.overlay.querySelector('#intro-black') as HTMLDivElement;

    // SCENE 1: 0.0 -> 3.0s | Black screen + electrical hum -> fade into empty yellow corridor
    if (t < 3.0) {
      const fadeProgress = Math.max(0, Math.min(1, (t - 1.15) / 1.75));
      blackEl.style.opacity = String(1 - fadeProgress);
      this.camera.position.set(0, 1.48, THREE.MathUtils.lerp(-1.5, -2.5, t / 3.0));
      this.camera.lookAt(0, 1.24, -15.6);
      this.farLight.intensity = 0.25 + Math.sin(t * 17) * 0.08;
      this.entityModel.setOpacity(0);
      this.audio.updateIntroAudio(t < 1.3 ? 'hum' : 'corridor', dt, 13);
    }
    // SCENE 2: 3.0 -> 4.9s | Far fluorescent illuminates the original Green Entity standing in corridor
    else if (t < 4.9) {
      const p = (t - 3.0) / 1.9;
      blackEl.style.opacity = '0';
      const flicker =
        p < 0.25
          ? (Math.sin(t * 42) > 0 ? 4.8 : 0.7)
          : 5.2;
      this.farLight.intensity = flicker;
      this.entityModel.setOpacity(Math.min(1, p * 3.5));
      this.camera.position.set(0, 1.48, THREE.MathUtils.lerp(-2.5, -4.6, p));
      this.camera.lookAt(0, 1.26, -15.6);
      this.audio.updateIntroAudio('corridor', dt, 11);
    }
    // SCENE 3: 4.9 -> 9.8s | Signature 6-phase alien dance down the yellow corridor
    else if (t < 9.8) {
      const p = (t - 4.9) / 4.9;
      blackEl.style.opacity = '0';
      this.farLight.intensity = 5.4 + Math.sin(t * 8.5) * 0.25;
      this.entityModel.setOpacity(1);
      if (this.animator.getState() !== 'DANCE') {
        this.animator.setState('DANCE');
      }
      const camZ = THREE.MathUtils.lerp(-4.6, -8.3, p);
      this.camera.position.set(Math.sin(p * Math.PI) * 0.08, 1.44, camZ);
      this.camera.lookAt(0, 1.24, -15.6);
      const dist = Math.abs(-15.6 - camZ);
      this.audio.updateIntroAudio('dance', dt, dist);
    }
    // SCENE 4: 9.8 -> 12.6s | Sudden mid-dance FREEZE, music cuts out, head turns slowly toward camera
    else if (t < 12.6) {
      const p = (t - 9.8) / 2.8;
      if (!this.triggeredCut) {
        this.triggeredCut = true;
        // Turn body slightly aside first so the slow neck-only head turn into direct eye contact reads clearly
        this.neckStartYaw = this.entityModel.rig.neck.rotation.y || 0.45;
        this.entityModel.rig.root.rotation.y = -0.34;
        this.animator.setState('STARE', true);
        this.audio.playIntroMusicCut();
      }
      this.farLight.intensity = 4.5;
      const camZ = THREE.MathUtils.lerp(-8.3, -9.2, p);
      this.camera.position.set(0, 1.48, camZ);
      this.camera.lookAt(0, 1.56, -15.6);
      // Smoothly turn ONLY the neck toward the viewer (+0.34 cancels root's -0.34 body angle)
      const headTurn = 1 - Math.pow(1 - Math.min(1, p / 0.52), 2.4);
      this.entityModel.rig.neck.rotation.y = THREE.MathUtils.lerp(
        this.neckStartYaw,
        0.34,
        headTurn
      );
      this.entityModel.rig.head.rotation.z = THREE.MathUtils.lerp(0, -0.14, Math.max(0, (p - 0.45) / 0.55));
      this.audio.updateIntroAudio('freeze', dt, 6.4);
    }
    // SCENE 5: 12.6 -> 15.6s | Distressed horror title: "WHAT HAPPENED TO HIM?" with subtle flicker
    else if (t < 15.6) {
      const p = (t - 12.6) / 3.0;
      if (!this.triggeredTitle) {
        this.triggeredTitle = true;
        this.titleEl.classList.add('visible');
      }
      blackEl.style.opacity = String(Math.min(0.95, 0.35 + p * 0.85));
      // Brief filmic text flicker
      const flick =
        (p > 0.18 && p < 0.23) || (p > 0.62 && p < 0.66)
          ? 0.32
          : 0.92 + Math.sin(t * 31) * 0.05;
      this.titleEl.style.opacity = String(
        p < 0.15 ? p / 0.15 : p > 0.85 ? (1 - p) / 0.15 : flick
      );
      this.audio.updateIntroAudio('title', dt, 6);
    }
    // SCENE 6: 15.6 -> 17.6s | Sudden unsettling sting -> hard black -> subtle waking-up transition
    else {
      if (!this.triggeredSting) {
        this.triggeredSting = true;
        this.titleEl.classList.remove('visible');
        this.titleEl.style.opacity = '0';
        blackEl.style.opacity = '1';
        this.audio.playIntroSting();
      }
      this.audio.updateIntroAudio('black', dt, 10);
      if (t >= 16.5 && !this.triggeredWake) {
        this.triggeredWake = true;
        this.audio.playWakeUpSound();
      }
      if (t >= 17.35) {
        this.finish(false);
        return;
      }
    }

    this.animator.update(dt, this.camera.position);
  }

  private finish(skipped: boolean): void {
    if (this.finished) return;
    this.finished = true;
    this.dispose();
    this.onComplete(skipped);
  }

  dispose(): void {
    window.removeEventListener('pointerdown', this.pointerHandler);
    window.removeEventListener('keydown', this.keyHandler);
    if (this.overlay.parentElement) {
      this.overlay.parentElement.removeChild(this.overlay);
    }
    this.entityModel.dispose();
  }
}
