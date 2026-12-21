import * as THREE from 'three';
import { EntityAnimState, GraphicsQuality } from '../types';
import { GreenEntityModel } from './GreenEntityModel';
import { GreenEntityAnimator } from './GreenEntityAnimator';
import { ProceduralTextures } from '../world/ProceduralTextures';

export class EntityShowcase {
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private renderer: THREE.WebGLRenderer;
  private entityModel: GreenEntityModel;
  private animator: GreenEntityAnimator;
  private flashlight: THREE.SpotLight;
  private flashlightTarget: THREE.Object3D;
  private flickerLight: THREE.PointLight;
  private flickerTubeMat: THREE.MeshStandardMaterial;

  private orbitYaw = 0.25;
  private orbitDist = 3.2;
  private orbitHeight = 1.35;
  private isDragging = false;
  private lastMouseX = 0;
  private lastMouseY = 0;
  private animId = 0;
  private lastTime = performance.now();
  private disposed = false;

  constructor(
    canvas: HTMLCanvasElement,
    uiRoot: HTMLElement,
    quality: GraphicsQuality = 'medium',
    onExit?: () => void
  ) {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x030404);
    this.scene.fog = new THREE.FogExp2(0x040605, 0.12);

    this.camera = new THREE.PerspectiveCamera(
      55,
      window.innerWidth / window.innerHeight,
      0.1,
      40
    );

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: quality !== 'low',
      powerPreference: 'high-performance',
    });
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.setPixelRatio(
      Math.min(window.devicePixelRatio, quality === 'low' ? 1 : quality === 'medium' ? 1.25 : 1.75)
    );
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.1;

    // Dark corridor test chamber
    const ambient = new THREE.AmbientLight(0x1b241b, 0.55);
    this.scene.add(ambient);

    const floorGeo = new THREE.PlaneGeometry(14, 14);
    const floorTex = ProceduralTextures.getFloorTexture(0x282b26);
    floorTex.repeat.set(6, 6);
    const floorMat = new THREE.MeshStandardMaterial({
      map: floorTex,
      roughness: 0.85,
      metalness: 0.05,
    });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    this.scene.add(floor);

    // Back wall to give creepy corridor framing
    const wallTex = ProceduralTextures.getWallTexture(0x32362d);
    wallTex.repeat.set(4, 1);
    const wallMat = new THREE.MeshStandardMaterial({
      map: wallTex,
      roughness: 0.9,
    });
    const backWall = new THREE.Mesh(new THREE.BoxGeometry(12, 3.6, 0.3), wallMat);
    backWall.position.set(0, 1.8, -5.5);
    this.scene.add(backWall);

    // Overhead flickering fluorescent fixture
    this.flickerTubeMat = new THREE.MeshStandardMaterial({
      color: 0xd8ead0,
      emissive: 0xc2e6b8,
      emissiveIntensity: 1.5,
    });
    const tube = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.06, 0.16), this.flickerTubeMat);
    tube.position.set(0, 3.25, -0.4);
    this.scene.add(tube);

    this.flickerLight = new THREE.PointLight(0xcbe8bc, 2.6, 9, 1.8);
    this.flickerLight.position.set(0, 3.1, -0.4);
    this.scene.add(this.flickerLight);

    // Directional flashlight mounted to camera view
    this.flashlight = new THREE.SpotLight(0xf6f8e8, 5.5, 16, Math.PI / 5.5, 0.55, 1.4);
    this.flashlightTarget = new THREE.Object3D();
    this.scene.add(this.flashlightTarget);
    this.flashlight.target = this.flashlightTarget;
    this.scene.add(this.flashlight);

    // Instantiate The Green Entity
    this.entityModel = new GreenEntityModel(quality);
    this.animator = new GreenEntityAnimator(this.entityModel);
    this.animator.setDanceRange(1.15);
    this.scene.add(this.entityModel.rig.root);

    this.buildUI(uiRoot, onExit);
    this.bindInput(canvas);
    this.animate();
  }

  private buildUI(uiRoot: HTMLElement, onExit?: () => void): void {
    const states: EntityAnimState[] = [
      'IDLE',
      'DANCE',
      'STARE',
      'HEAD_TILT',
      'SNEAK',
      'ALIEN_RUN',
      'CHASE',
      'DISAPPEAR',
      'JUMPSCARE',
    ];

    uiRoot.innerHTML = `
      <div class="vignette"></div>
      <div class="panel showcase-header interactive">
        <h2>THE GREEN ENTITY — LAB</h2>
        <p>Drag to orbit • Scroll to zoom • Compare GIF ALIEN vs NIGHTMARE MONSTER and inspect walking DANCE + zero torso clipping.</p>
      </div>
      <div class="panel showcase-bar interactive">
        ${states
          .map(
            (s, i) =>
              `<button class="btn ${i === 0 ? 'active' : ''}" data-anim="${s}">${s}</button>`
          )
          .join('')}
        <button class="btn" data-morph="0" style="border-color:rgba(130,220,70,0.55);color:#b9ef7b;">GIF ALIEN</button>
        <button class="btn active" data-morph="1" style="border-color:rgba(220,70,70,0.55);color:#e48888;">MONSTER</button>
        <button class="btn" data-cam="front">FRONT</button>
        <button class="btn" data-cam="side">SIDE</button>
        <button class="btn" data-cam="back">BACK</button>
        <button class="btn" data-cam="face">CLOSE-UP FACE</button>
        ${onExit ? `<button class="btn danger" id="exit-showcase">BACK TO MENU</button>` : ''}
      </div>
    `;

    const morphButtons = uiRoot.querySelectorAll<HTMLButtonElement>('[data-morph]');
    morphButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = Number(btn.dataset.morph || '1');
        this.entityModel.setHorrorMorph(val);
        morphButtons.forEach((b) => b.classList.toggle('active', b === btn));
      });
    });

    const animButtons = uiRoot.querySelectorAll<HTMLButtonElement>('[data-anim]');
    animButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const anim = btn.dataset.anim as EntityAnimState;
        const wasDance = this.animator.getState() === 'DANCE';
        this.animator.resetDisappear();
        this.animator.setState(anim, anim === 'STARE' && wasDance);
        animButtons.forEach((b) => b.classList.toggle('active', b === btn));
      });
    });

    uiRoot.querySelector('[data-cam="face"]')?.addEventListener('click', () => {
      this.orbitDist = 0.92;
      this.orbitHeight = 2.1;
      this.orbitYaw = 0.08;
    });

    uiRoot.querySelector('[data-cam="front"]')?.addEventListener('click', () => {
      this.orbitDist = 3.2;
      this.orbitHeight = 1.35;
      this.orbitYaw = 0.12;
    });

    uiRoot.querySelector('[data-cam="side"]')?.addEventListener('click', () => {
      this.orbitDist = 3.2;
      this.orbitHeight = 1.35;
      this.orbitYaw = Math.PI / 2;
    });

    uiRoot.querySelector('[data-cam="back"]')?.addEventListener('click', () => {
      this.orbitDist = 3.2;
      this.orbitHeight = 1.35;
      this.orbitYaw = Math.PI;
    });

    if (onExit) {
      uiRoot.querySelector('#exit-showcase')?.addEventListener('click', () => {
        this.dispose();
        onExit();
      });
    }
  }

  private onPointerDown = (e: PointerEvent): void => {
    this.isDragging = true;
    this.lastMouseX = e.clientX;
    this.lastMouseY = e.clientY;
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (!this.isDragging) return;
    const dx = e.clientX - this.lastMouseX;
    const dy = e.clientY - this.lastMouseY;
    this.lastMouseX = e.clientX;
    this.lastMouseY = e.clientY;
    this.orbitYaw -= dx * 0.008;
    this.orbitHeight = THREE.MathUtils.clamp(this.orbitHeight + dy * 0.005, 0.5, 2.5);
  };

  private onPointerUp = (): void => {
    this.isDragging = false;
  };

  private onWheel = (e: WheelEvent): void => {
    this.orbitDist = THREE.MathUtils.clamp(this.orbitDist + e.deltaY * 0.0025, 0.85, 7.0);
  };

  private onResize = (): void => {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
  };

  private bindInput(canvas: HTMLCanvasElement): void {
    canvas.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    canvas.addEventListener('wheel', this.onWheel, { passive: true });
    window.addEventListener('resize', this.onResize);
  }

  private animate = (): void => {
    if (this.disposed) return;
    this.animId = requestAnimationFrame(this.animate);

    const now = performance.now();
    const dt = (now - this.lastTime) / 1000;
    this.lastTime = now;

    // Subtle overhead fluorescent flicker
    const t = now * 0.001;
    const flick = Math.sin(t * 23) * Math.sin(t * 7.1) > 0.78 ? 0.35 : 1.0;
    this.flickerLight.intensity = 2.6 * flick;
    this.flickerTubeMat.emissiveIntensity = 1.5 * flick;

    // Position orbit camera
    const lookY = this.orbitDist < 1.5 ? 2.1 : 1.2;
    this.camera.position.set(
      Math.sin(this.orbitYaw) * this.orbitDist,
      this.orbitHeight,
      Math.cos(this.orbitYaw) * this.orbitDist
    );
    this.camera.lookAt(0, lookY, 0);

    // Aim flashlight from camera toward entity
    this.flashlight.position.copy(this.camera.position);
    this.flashlightTarget.position.set(0, lookY, 0);

    if (this.animator.getState() === 'STARE') {
      this.animator.setStareTargetAngle(Math.atan2(this.camera.position.x, this.camera.position.z));
    }

    this.animator.update(dt, this.camera.position);
    this.renderer.render(this.scene, this.camera);
  };

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.animId);
    const canvas = this.renderer.domElement;
    canvas.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    canvas.removeEventListener('wheel', this.onWheel);
    window.removeEventListener('resize', this.onResize);
    this.entityModel.dispose();
    this.renderer.dispose();
  }
}
