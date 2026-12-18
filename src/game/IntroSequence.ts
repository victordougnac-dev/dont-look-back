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
  private blackEl: HTMLDivElement;
  private flashEl: HTMLDivElement;
  private titleEl: HTMLDivElement;
  private skipEl: HTMLDivElement | null = null;
  private audioHintEl: HTMLDivElement | null = null;

  private nearLight: THREE.PointLight;
  private farLight: THREE.PointLight;
  private corridorEndLight: THREE.PointLight;
  private elapsed = 0;
  private finished = false;
  private triggeredFaceChange = false;
  private triggeredFlashBlackout = false;
  private triggeredEmptyReturn = false;
  private triggeredSecondApp = false;
  private triggeredHardBlack = false;
  private triggeredWakeSound = false;
  private neckStartYaw = 0.36;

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
    this.scene.background = new THREE.Color(0x0a0a06);
    this.scene.fog = new THREE.FogExp2(0x16150a, 0.042);

    this.camera = new THREE.PerspectiveCamera(
      62,
      window.innerWidth / window.innerHeight,
      0.1,
      60
    );
    this.camera.position.set(0, 1.48, -0.8);
    this.camera.lookAt(0, 1.18, -12.5);

    // Wide yellowed liminal atrium opening into a long distant corridor
    const wallTex = ProceduralTextures.getWallTexture(0x8e864e, 0);
    wallTex.repeat.set(14, 1);
    const wallBump = quality !== 'low' ? ProceduralTextures.getWallBumpMap() : null;
    if (wallBump) wallBump.repeat.set(14, 1);

    const wallMat = new THREE.MeshStandardMaterial({
      map: wallTex,
      bumpMap: wallBump,
      bumpScale: 0.03,
      roughness: 0.88,
      metalness: 0.04,
    });

    const floorTex = ProceduralTextures.getFloorTexture(0x4b4836);
    floorTex.repeat.set(4, 14);
    const floorMat = new THREE.MeshStandardMaterial({
      map: floorTex,
      roughness: 0.86,
      metalness: 0.05,
    });

    const ceilTex = ProceduralTextures.getCeilingTexture(0x635f42);
    ceilTex.repeat.set(4, 14);
    const ceilMat = new THREE.MeshStandardMaterial({
      map: ceilTex,
      roughness: 0.92,
      metalness: 0.02,
    });

    const totalLen = 38;
    const wideWidth = 7.4;
    const wallHeight = 3.5;

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(wideWidth, totalLen),
      floorMat
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(0, 0, -totalLen / 2 + 2);
    this.scene.add(floor);

    const ceiling = new THREE.Mesh(
      new THREE.PlaneGeometry(wideWidth, totalLen),
      ceilMat
    );
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.set(0, wallHeight, -totalLen / 2 + 2);
    this.scene.add(ceiling);

    // Wide hall side walls (Part 1 wide liminal room) + corridor narrowing pillars ahead
    const wallGeo = new THREE.PlaneGeometry(totalLen, wallHeight);
    const leftWall = new THREE.Mesh(wallGeo, wallMat);
    leftWall.rotation.y = Math.PI / 2;
    leftWall.position.set(-wideWidth / 2, wallHeight / 2, -totalLen / 2 + 2);
    this.scene.add(leftWall);

    const rightWall = new THREE.Mesh(wallGeo, wallMat);
    rightWall.rotation.y = -Math.PI / 2;
    rightWall.position.set(wideWidth / 2, wallHeight / 2, -totalLen / 2 + 2);
    this.scene.add(rightWall);

    const endWall = new THREE.Mesh(
      new THREE.PlaneGeometry(wideWidth, wallHeight),
      wallMat
    );
    endWall.position.set(0, wallHeight / 2, -totalLen + 2);
    this.scene.add(endWall);

    // Liminal structural pillars framing the wide room & long corridor depth
    const pillarGeo = new THREE.BoxGeometry(0.65, wallHeight, 0.65);
    for (const pz of [-6, -11, -16, -22, -28]) {
      for (const px of [-2.4, 2.4]) {
        const p = new THREE.Mesh(pillarGeo, wallMat);
        p.position.set(px, wallHeight / 2, pz);
        this.scene.add(p);
      }
    }

    // Overhead fluorescent light panels
    const fixtureMat = new THREE.MeshStandardMaterial({
      color: 0xd8dec5,
      emissive: 0xcbd49e,
      emissiveIntensity: 0.85,
      roughness: 0.35,
    });
    const fixtureGeo = new THREE.BoxGeometry(1.15, 0.06, 0.3);
    for (const fz of [-4, -12, -20, -28]) {
      const fix = new THREE.Mesh(fixtureGeo, fixtureMat);
      fix.position.set(0, wallHeight - 0.03, fz);
      this.scene.add(fix);
    }

    this.scene.add(new THREE.AmbientLight(0x2a2917, 0.65));

    this.nearLight = new THREE.PointLight(0xd9d29c, 2.4, 15, 1.45);
    this.nearLight.position.set(0, 3.05, -4.5);
    this.scene.add(this.nearLight);

    this.farLight = new THREE.PointLight(0xdce4ad, 5.2, 16, 1.3);
    this.farLight.position.set(0, 3.05, -11.4);
    this.scene.add(this.farLight);

    this.corridorEndLight = new THREE.PointLight(0xcdd9a2, 0.0, 22, 1.2);
    this.corridorEndLight.position.set(0, 3.05, -23.0);
    this.scene.add(this.corridorEndLight);

    // Complete Green Entity visible in wide liminal shot
    this.entityModel = new GreenEntityModel(quality);
    this.entityModel.rig.root.position.set(0, 0, -12.4);
    this.entityModel.rig.root.rotation.y = 0;
    this.entityModel.setOpacity(1);
    this.scene.add(this.entityModel.rig.root);

    this.animator = new GreenEntityAnimator(this.entityModel);
    this.animator.setState('DANCE');
    this.animator.setDanceTempo(1.0);

    // Overlay layers: black curtain, sharp light flash, distressed moving horror title
    this.overlay = document.createElement('div');
    this.overlay.className = 'intro-overlay';
    this.overlay.innerHTML = `
      <div class="intro-black" id="intro-black"></div>
      <div class="intro-flash" id="intro-flash"></div>
      <div class="intro-vignette"></div>
      <div class="intro-title intro-title-creepy" id="intro-title" aria-hidden="true">
        <span class="t-word t-drift-a">WHAT</span>
        <span class="t-word t-odd t-drift-b">HAPPENED</span>
        <span class="t-word t-drift-c">TO</span>
        <span class="t-word t-odd2 t-drift-d">HIM?</span>
      </div>
    `;

    this.blackEl = this.overlay.querySelector('#intro-black') as HTMLDivElement;
    this.flashEl = this.overlay.querySelector('#intro-flash') as HTMLDivElement;
    this.titleEl = this.overlay.querySelector('#intro-title') as HTMLDivElement;

    if (this.allowSkip) {
      this.skipEl = document.createElement('div');
      this.skipEl.className = 'intro-skip';
      this.skipEl.style.pointerEvents = 'auto';
      this.skipEl.style.cursor = 'pointer';
      this.skipEl.textContent = 'SKIP OPENING (ESC / SPACE)';
      this.skipEl.addEventListener('click', (e) => {
        e.stopPropagation();
        this.audio.initOnUserGesture();
        this.finish(true);
      });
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

    // PART 1 (0.0 -> 10.2s): Black screen + quiet sound -> wide shot dance -> deliberate gradual slowdown
    if (t < 10.2) {
      const fadeIn = THREE.MathUtils.clamp((t - 1.3) / 1.7, 0, 1);
      this.blackEl.style.opacity = String(1 - fadeIn);
      this.flashEl.style.opacity = '0';
      this.entityModel.rig.root.visible = true;

      // Wide establishing shot gliding slowly forward while keeping full body visible
      const glide = THREE.MathUtils.clamp((t - 1.5) / 8.5, 0, 1);
      const camZ = THREE.MathUtils.lerp(-0.8, -5.2, glide);
      this.camera.fov = THREE.MathUtils.lerp(64, 56, glide);
      this.camera.updateProjectionMatrix();
      this.camera.position.set(0, 1.44, camZ);
      this.camera.lookAt(0, 1.18, -12.4);

      if (t < 2.2) {
        this.animator.setDanceTempo(1.0);
        this.audio.updateIntroAudio('hum', dt, 11.5, 1.0);
      } else if (t < 6.8) {
        // Normal bouncy tempo during first phrases
        this.animator.setDanceTempo(1.0);
        this.audio.updateIntroAudio('dance', dt, Math.abs(-12.4 - camZ), 1.0);
      } else {
        // Deliberate, unsettling slowdown in both animation and music
        const slowP = (t - 6.8) / 3.4;
        const tempo = THREE.MathUtils.lerp(1.0, 0.14, Math.pow(slowP, 1.15));
        this.animator.setDanceTempo(tempo);
        this.audio.updateIntroAudio('dance', dt, Math.abs(-12.4 - camZ), tempo);
      }
    }
    // PART 2 (10.2 -> 13.4s): Stops dancing, unnatural head tilt, turns eyes to camera, mouth widens revealing teeth
    else if (t < 13.4) {
      const p = (t - 10.2) / 3.2;
      this.blackEl.style.opacity = '0';
      this.flashEl.style.opacity = '0';

      if (!this.triggeredFaceChange) {
        this.triggeredFaceChange = true;
        this.neckStartYaw = this.entityModel.rig.neck.rotation.y || 0.28;
        // Turn torso slightly aside so slow neck-only turn toward viewer feels wrong
        this.entityModel.rig.root.rotation.y = -0.32;
        this.animator.setState('STARE', true);
        this.audio.playIntroMusicCut();
      }

      // Camera pushes closer toward upper torso/face while keeping entire creature silhouette legible
      const camZ = THREE.MathUtils.lerp(-5.2, -7.8, Math.min(1, p * 0.85));
      this.camera.fov = THREE.MathUtils.lerp(56, 50, p);
      this.camera.updateProjectionMatrix();
      this.camera.position.set(0, 1.54, camZ);
      this.camera.lookAt(0, 1.58, -12.4);

      const headTurnT = 1 - Math.pow(1 - Math.min(1, p / 0.45), 2.2);
      const neckTarget = THREE.MathUtils.lerp(this.neckStartYaw, 0.32, headTurnT);
      this.entityModel.rig.neck.rotation.y = neckTarget;

      // Unnatural sideways head tilt + gradually widening jaw
      const tilt = THREE.MathUtils.lerp(0, -0.44, Math.min(1, Math.max(0, (p - 0.1) / 0.55)));
      this.animator.setCustomHeadTilt(tilt);
      const jawWiden = THREE.MathUtils.lerp(0.05, 0.96, Math.min(1, Math.max(0, (p - 0.18) / 0.5)));
      this.animator.setCustomJaw(jawWiden);

      this.audio.updateIntroAudio('face_change', dt, Math.abs(-12.4 - camZ));
    }
    // PART 3 (13.4 -> 17.6s): Sharp light flash -> blackout -> alien vanishes cleanly -> empty return -> "WHAT HAPPENED TO HIM?"
    else if (t < 17.6) {
      const p = t - 13.4;

      if (!this.triggeredFlashBlackout) {
        this.triggeredFlashBlackout = true;
        this.audio.playIntroFlashBang();
      }

      if (p < 0.16) {
        // Sudden sharp light flash
        const flashAmt = 1 - p / 0.16;
        this.flashEl.style.opacity = String(0.95 * flashAmt);
        this.blackEl.style.opacity = String(Math.min(1, p / 0.12));
      } else if (p < 0.95) {
        // Complete blackout while entity disappears cleanly (no visible fade/teleport)
        this.flashEl.style.opacity = '0';
        this.blackEl.style.opacity = '1';
        this.entityModel.rig.root.visible = false;
        this.audio.updateIntroAudio('black', dt, 10);
      } else {
        // Light returns on empty room, displaying distressed "WHAT HAPPENED TO HIM?"
        if (!this.triggeredEmptyReturn) {
          this.triggeredEmptyReturn = true;
          this.entityModel.rig.root.visible = false;
          this.titleEl.classList.add('visible');
        }
        const textT = (p - 0.95) / 3.25;
        this.flashEl.style.opacity = '0';
        this.blackEl.style.opacity = String(Math.min(0.78, 0.35 + textT * 0.35));
        this.farLight.intensity = 3.2 + Math.sin(t * 23) * 0.4;
        const flick =
          (textT > 0.22 && textT < 0.27) || (textT > 0.68 && textT < 0.72)
            ? 0.28
            : 0.95;
        const fadeOut = textT > 0.8 ? (1 - textT) / 0.2 : 1;
        this.titleEl.style.opacity = String(
          Math.max(0, (textT < 0.12 ? textT / 0.12 : fadeOut) * flick)
        );
        this.audio.updateIntroAudio('title', dt, 10);
      }
    }
    // PART 4 (17.6 -> 20.05s): Distant corridor silhouette for ~0.4s, then exact 2.0-second total blackout
    else if (t < 20.05) {
      const p4 = t - 17.6;

      if (p4 < 0.42) {
        // ~0.4s distant corridor appearance showing full silhouette far away
        if (!this.triggeredSecondApp) {
          this.triggeredSecondApp = true;
          this.titleEl.style.opacity = '0';
          this.titleEl.classList.remove('visible');
          this.blackEl.style.opacity = '0';
          this.flashEl.style.opacity = '0';

          this.entityModel.rig.root.visible = true;
          this.entityModel.rig.root.position.set(0, 0, -23.5);
          this.entityModel.rig.root.rotation.y = 0;
          this.entityModel.rig.neck.rotation.y = 0;
          this.animator.setCustomHeadTilt(-0.3);
          this.animator.setCustomJaw(0.92);
          this.animator.setState('STARE', false);

          this.camera.fov = 58;
          this.camera.updateProjectionMatrix();
          this.camera.position.set(0, 1.48, -3.5);
          this.camera.lookAt(0, 1.25, -23.5);

          this.nearLight.intensity = 0.8;
          this.farLight.intensity = 1.6;
          this.corridorEndLight.intensity = 7.5;
          this.audio.playIntroSting();
        }
        this.audio.updateIntroAudio('corridor_flash', dt, 20);
      } else {
        // Exact 2.0-second complete blackout (18.02s -> 20.02s), zero other images or transition fades
        if (!this.triggeredHardBlack) {
          this.triggeredHardBlack = true;
          this.blackEl.style.transition = 'none';
          this.blackEl.style.opacity = '1';
          this.titleEl.style.opacity = '0';
          this.entityModel.rig.root.visible = false;
        }
        this.audio.updateIntroAudio('black', dt, 20);
      }
    }
    // PART 5 (20.05s+): Wake-up sound & floor wake-up inside THE INFINITE OFFICES
    else {
      if (!this.triggeredWakeSound) {
        this.triggeredWakeSound = true;
        this.audio.playWakeUpSound();
      }
      this.finish(false);
      return;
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
