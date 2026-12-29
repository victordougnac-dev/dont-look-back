import * as THREE from 'three';
import { GraphicsQuality } from '../types';
import { ProceduralTextures } from '../world/ProceduralTextures';
import { GreenEntityModel } from '../entity/GreenEntityModel';
import { GreenEntityAnimator } from '../entity/GreenEntityAnimator';
import { AudioEngine } from '../systems/AudioEngine';
import danceSheet0Url from '../assets/dance_sheet_0.webp';
import danceSheet1Url from '../assets/dance_sheet_1.webp';
import danceSheet2Url from '../assets/dance_sheet_2.webp';
import danceSheet3Url from '../assets/dance_sheet_3.webp';
import casePhotoUrl from '../assets/case_photo.webp';
import casePhotoScaryUrl from '../assets/case_photo_scary.webp';

export class IntroSequence {
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  private entityModel: GreenEntityModel;
  private animator: GreenEntityAnimator;
  private overlay: HTMLDivElement;
  private paintingStageEl: HTMLDivElement;
  private gifCanvas: HTMLCanvasElement;
  private gifCtx: CanvasRenderingContext2D | null;
  private gifSheets: HTMLImageElement[] = [];
  private gifLastDrawnFrame = -1;
  private gifElapsed = 0;
  private blackEl: HTMLDivElement;
  private flashEl: HTMLDivElement;
  private caseBgEl: HTMLDivElement;
  private casePhotoBaseEl: HTMLImageElement;
  private casePhotoScaryEl: HTMLImageElement;
  private titleEl: HTMLDivElement;
  private briefingEl: HTMLDivElement;
  private skipEl: HTMLDivElement | null = null;
  private audioHintEl: HTMLDivElement | null = null;
  private briefingStep: 0 | 1 | 2 | 3 = 0;
  private lastBriefingAdvanceMs = 0;

  private nearLight: THREE.PointLight;
  private farLight: THREE.PointLight;
  private corridorEndLight: THREE.PointLight;
  private elapsed = 0;
  private finished = false;
  private triggeredFlashBlackout = false;
  private triggeredEmptyReturn = false;
  private triggeredSecondApp = false;
  private triggeredSecondCharge = false;
  private triggeredSecondShriek = false;
  private triggeredHardBlack = false;
  private triggeredWakeSound = false;

  private keyHandler: (e: KeyboardEvent) => void;
  private pointerHandler: (e: Event) => void;

  constructor(
    private uiRoot: HTMLElement,
    private audio: AudioEngine,
    quality: GraphicsQuality,
    _allowSkip: boolean,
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

    this.scene.add(new THREE.AmbientLight(0x3a3b24, 0.88));

    this.nearLight = new THREE.PointLight(0xd9d29c, 2.4, 15, 1.45);
    this.nearLight.position.set(0, 3.05, -4.5);
    this.scene.add(this.nearLight);

    this.farLight = new THREE.PointLight(0xeef5ca, 6.8, 18, 1.2);
    this.farLight.position.set(0, 3.05, -11.4);
    this.scene.add(this.farLight);

    this.corridorEndLight = new THREE.PointLight(0xcdd9a2, 0.0, 22, 1.2);
    this.corridorEndLight.position.set(0, 3.05, -23.0);
    this.scene.add(this.corridorEndLight);

    // Complete Green Entity visible in wide liminal shot (starts in friendly original look)
    this.entityModel = new GreenEntityModel(quality);
    this.entityModel.setHorrorMorph(0);
    this.entityModel.rig.root.position.set(0, 0, -12.4);
    this.entityModel.rig.root.rotation.y = 0;
    this.entityModel.setOpacity(1);
    this.scene.add(this.entityModel.rig.root);

    this.animator = new GreenEntityAnimator(this.entityModel);
    this.animator.setState('DANCE');
    this.animator.setDanceTempo(1.0);
    this.animator.setDanceRange(0);

    // Overlay layers: old-painting GIF stage, black curtain, faint detective case photo, strict title
    this.overlay = document.createElement('div');
    this.overlay.className = 'intro-overlay';
    this.overlay.innerHTML = `
      <div class="intro-painting-stage" id="intro-painting-stage">
        <div class="intro-painting-box">
          <canvas id="intro-gif-canvas" class="intro-painting-canvas" width="864" height="486"></canvas>
          <div class="intro-painting-grain"></div>
          <div class="intro-painting-vignette"></div>
        </div>
      </div>
      <div class="intro-black" id="intro-black"></div>
      <div class="intro-flash" id="intro-flash"></div>
      <div class="intro-case-bg" id="intro-case-bg" aria-hidden="true">
        <img class="intro-case-img intro-case-img-base" id="intro-case-base" src="${casePhotoUrl}" alt="" decoding="async" />
        <img class="intro-case-img intro-case-img-scary" id="intro-case-scary" src="${casePhotoScaryUrl}" alt="" decoding="async" />
        <div class="intro-case-veil"></div>
      </div>
      <div class="intro-vignette"></div>
      <div class="intro-title intro-title-casefile" id="intro-title" aria-hidden="true">
        <span class="casefile-line">WHAT HAPPENED TO HIM?</span>
      </div>
      <div class="intro-briefing" id="intro-briefing"></div>
    `;

    this.paintingStageEl = this.overlay.querySelector('#intro-painting-stage') as HTMLDivElement;
    this.gifCanvas = this.overlay.querySelector('#intro-gif-canvas') as HTMLCanvasElement;
    this.gifCtx = this.gifCanvas.getContext('2d');
    for (const url of [danceSheet0Url, danceSheet1Url, danceSheet2Url, danceSheet3Url]) {
      const img = new Image();
      img.decoding = 'async';
      img.src = url;
      this.gifSheets.push(img);
    }
    this.blackEl = this.overlay.querySelector('#intro-black') as HTMLDivElement;
    this.flashEl = this.overlay.querySelector('#intro-flash') as HTMLDivElement;
    this.caseBgEl = this.overlay.querySelector('#intro-case-bg') as HTMLDivElement;
    this.casePhotoBaseEl = this.overlay.querySelector('#intro-case-base') as HTMLImageElement;
    this.casePhotoScaryEl = this.overlay.querySelector('#intro-case-scary') as HTMLImageElement;
    this.titleEl = this.overlay.querySelector('#intro-title') as HTMLDivElement;
    this.briefingEl = this.overlay.querySelector('#intro-briefing') as HTMLDivElement;
    this.renderBriefingSlide();

    this.audioHintEl = document.createElement('div');
    this.audioHintEl.className = 'intro-audio-hint';
    this.audioHintEl.textContent = 'Tap or click anywhere to enable sound';
    this.overlay.appendChild(this.audioHintEl);

    this.uiRoot.appendChild(this.overlay);

    this.pointerHandler = (e: Event) => {
      const pe = typeof PointerEvent !== 'undefined' && e instanceof PointerEvent ? e : null;
      const allowBless = !pe || pe.pointerType !== 'touch';
      this.audio.initOnUserGesture(allowBless);
      if (allowBless && this.briefingStep >= 3 && this.elapsed < 9.2) {
        this.audio.armIntroDanceOnGesture();
      }
      if (
        this.audioHintEl &&
        (this.audio.isRunning() || this.audio.isIntroFallbackActive() || this.briefingStep > 0)
      ) {
        this.audioHintEl.style.opacity = '0';
      }
    };

    this.keyHandler = (e: KeyboardEvent) => {
      this.audio.initOnUserGesture(true);
      if (this.audioHintEl) {
        this.audioHintEl.style.opacity = '0';
      }
      if (this.briefingStep < 3) {
        if ((e.code === 'Space' || e.code === 'Enter') && !e.repeat) {
          e.preventDefault();
          this.advanceBriefing();
        }
        return;
      }
    };

    window.addEventListener('pointerdown', this.pointerHandler, { passive: true });
    window.addEventListener('touchend', this.pointerHandler, { passive: true });
    window.addEventListener('click', this.pointerHandler);
    window.addEventListener('keydown', this.keyHandler);
  }

  private renderBriefingSlide(): void {
    if (this.briefingStep === 0) {
      this.briefingEl.innerHTML = `
        <div class="briefing-card">
          <div class="briefing-step-badge">SURVIVAL BRIEFING • 1 / 3</div>
          <h2 class="briefing-title">WHAT YOU NEED TO TURN ON</h2>
          <div class="briefing-visual">
            <svg viewBox="0 0 560 250" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Power Junction Breaker Box">
              <defs>
                <radialGradient id="b-beam" cx="50%" cy="50%" r="55%">
                  <stop offset="0%" stop-color="#dfe8c4" stop-opacity="0.22" />
                  <stop offset="65%" stop-color="#9fb085" stop-opacity="0.06" />
                  <stop offset="100%" stop-color="#050705" stop-opacity="0" />
                </radialGradient>
                <linearGradient id="b-wall" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stop-color="#22271b" />
                  <stop offset="100%" stop-color="#11150e" />
                </linearGradient>
                <linearGradient id="b-steel" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stop-color="#6e767b" />
                  <stop offset="100%" stop-color="#3c4347" />
                </linearGradient>
              </defs>
              <!-- Dark corridor wall & floor -->
              <rect x="0" y="0" width="560" height="202" fill="url(#b-wall)" />
              <rect x="0" y="202" width="560" height="48" fill="#0c100c" />
              <line x1="0" y1="202" x2="560" y2="202" stroke="#36402f" stroke-width="2" />
              <ellipse cx="265" cy="122" rx="190" ry="118" fill="url(#b-beam)" />

              <!-- Pedestal & Power Junction Box matching LevelBuilder.ts -->
              <rect x="249" y="152" width="22" height="58" rx="3" fill="#464d52" stroke="#22282b" stroke-width="2" />
              <rect x="239" y="204" width="42" height="8" rx="2" fill="#32383c" />
              <rect x="218" y="42" width="84" height="114" rx="5" fill="url(#b-steel)" stroke="#23282b" stroke-width="2.5" />
              <rect x="225" y="49" width="70" height="100" rx="3" fill="#4a5156" stroke="#2b3135" stroke-width="1.5" />

              <!-- Hazard stripe -->
              <rect x="228" y="133" width="64" height="10" fill="#8f5c1a" opacity="0.85" />
              <path d="M234 133 l8 10 M248 133 l8 10 M262 133 l8 10 M276 133 l8 10" stroke="#181814" stroke-width="3" />

              <!-- Red indicator LED (OFF / Needs activation) -->
              <circle cx="260" cy="68" r="14" fill="#ff3b24" opacity="0.24" />
              <circle cx="260" cy="68" r="6.5" fill="#e6452e" stroke="#52140c" stroke-width="1.5" />
              <circle cx="258" cy="66" r="2" fill="#ffb8ac" />

              <!-- Breaker Lever -->
              <rect x="252" y="88" width="16" height="34" rx="2" fill="#1e2326" />
              <rect x="254" y="96" width="12" height="26" rx="2.5" fill="#d94e34" stroke="#2a0f0a" stroke-width="1.5" />
              <rect x="250" y="114" width="20" height="7" rx="2" fill="#ff8c24" />

              <!-- Interaction callout arrow & [E] badge -->
              <path d="M322 110 C342 108, 344 82, 326 76" fill="none" stroke="#ff9c3b" stroke-width="2.5" stroke-dasharray="5 3" />
              <polygon points="322,74 331,71 329,81" fill="#ff9c3b" />
              <rect x="336" y="84" width="174" height="58" rx="6" fill="rgba(16, 22, 16, 0.92)" stroke="#ff8c24" stroke-width="1.5" />
              <rect x="348" y="97" width="28" height="28" rx="4" fill="#ff8c24" />
              <text x="362" y="117" text-anchor="middle" fill="#140c04" font-family="monospace" font-size="16" font-weight="900">E</text>
              <text x="386" y="108" fill="#ffe1bd" font-family="sans-serif" font-size="11.5" font-weight="700">POWER BREAKER</text>
              <text x="386" y="124" fill="#9fc490" font-family="sans-serif" font-size="10.5">Press [E] to activate</text>

              <!-- Status transition pill -->
              <rect x="48" y="82" width="148" height="52" rx="5" fill="rgba(14, 18, 14, 0.9)" stroke="rgba(140, 170, 130, 0.35)" stroke-width="1.2" />
              <circle cx="68" cy="100" r="4.5" fill="#e6452e" />
              <text x="80" y="104" fill="#e8b6ae" font-family="monospace" font-size="10.5" font-weight="700">RED = OFF</text>
              <circle cx="68" cy="120" r="4.5" fill="#5ee68a" />
              <text x="80" y="124" fill="#b7f4c9" font-family="monospace" font-size="10.5" font-weight="700">GREEN = ON</text>
            </svg>
          </div>
          <p class="briefing-desc">
            To escape each level, find these pedestal-mounted <strong>Power Breakers</strong> and press <strong>[E]</strong> to switch them <strong>ON</strong>.
          </p>
          <p class="briefing-sub">
            When all breakers are ON, press [E] at the Exit Elevator to open its doors and step inside.
          </p>
          <div class="briefing-footer">
            <button class="briefing-space-btn" id="briefing-next-btn">PRESS [SPACE] TO CONTINUE →</button>
          </div>
        </div>
      `;
    } else if (this.briefingStep === 1) {
      this.briefingEl.innerHTML = `
        <div class="briefing-card">
          <div class="briefing-step-badge">SURVIVAL BRIEFING • 2 / 3</div>
          <h2 class="briefing-title">THE ORANGE DOTS ON YOUR MAP</h2>
          <div class="briefing-visual">
            <svg viewBox="0 0 560 250" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="NAV RADAR showing orange dots for Power Breakers">
              <!-- Radar Panel Replica -->
              <rect x="34" y="14" width="212" height="222" rx="7" fill="#060a08" stroke="rgba(130, 165, 130, 0.45)" stroke-width="1.5" />
              <text x="48" y="33" fill="#9fb997" font-family="monospace" font-size="11" font-weight="700" letter-spacing="2">NAV RADAR</text>
              <text x="232" y="33" text-anchor="end" fill="#7c9678" font-family="monospace" font-size="11" font-weight="700">N</text>

              <!-- Radar Inner Canvas -->
              <rect x="46" y="42" width="188" height="162" rx="4" fill="#040706" stroke="rgba(125, 165, 125, 0.25)" stroke-width="1" />
              <circle cx="140" cy="123" r="24" fill="none" stroke="rgba(125, 165, 125, 0.16)" stroke-width="1" />
              <circle cx="140" cy="123" r="48" fill="none" stroke="rgba(125, 165, 125, 0.16)" stroke-width="1" />
              <circle cx="140" cy="123" r="74" fill="none" stroke="rgba(125, 165, 125, 0.16)" stroke-width="1" />

              <!-- Corridor & room blocks matching RadarDisplay.ts -->
              <path d="M64 60 H212 V88 H162 V146 H212 V174 H122 V190 H94 V146 H64 V118 H122 V88 H64 Z" fill="rgba(46, 62, 50, 0.62)" stroke="rgba(148, 178, 146, 0.4)" stroke-width="1.2" />
              <!-- Safe Room -->
              <rect x="66" y="120" width="24" height="24" fill="rgba(42, 112, 86, 0.6)" stroke="rgba(116, 218, 172, 0.85)" stroke-width="1.2" />
              <!-- Locked Door -->
              <rect x="148" y="156" width="8" height="8" fill="#e6a84c" />
              <!-- Exit Elevator -->
              <rect x="192" y="152" width="14" height="14" fill="#5ee68a" stroke="#d7ffe4" stroke-width="1.3" />

              <!-- Player FOV cone & white arrow -->
              <polygon points="140,123 116,74 164,74" fill="rgba(225, 240, 212, 0.18)" />
              <polygon points="140,114 134,129 140,125 146,129" fill="#ffffff" />

              <!-- Orange Objective Dots (#ff8c24) + pulsing ring -->
              <circle cx="190" cy="74" r="10" fill="none" stroke="#ff8c24" stroke-width="1.8" class="briefing-ping" />
              <circle cx="190" cy="74" r="6" fill="#ff8c24" />
              <circle cx="108" cy="172" r="6" fill="#ff8c24" />
              <!-- Cyan Keycard dot -->
              <circle cx="78" cy="74" r="4.5" fill="#64d8f2" />
              <!-- Edge orange dot showing faraway objective -->
              <circle cx="52" cy="84" r="4.5" fill="rgba(255, 140, 36, 0.92)" />

              <!-- Radar legend row -->
              <circle cx="52" cy="220" r="3.5" fill="#ff8c24" />
              <text x="59" y="223" fill="#ffbc75" font-family="monospace" font-size="8.5" font-weight="700">OBJ</text>
              <rect x="88" y="216.5" width="6" height="6" fill="#e6a84c" />
              <text x="97" y="223" fill="#a2b49f" font-family="monospace" font-size="8.5">DOOR</text>
              <rect x="132" y="216.5" width="6" height="6" fill="#74daac" />
              <text x="141" y="223" fill="#a2b49f" font-family="monospace" font-size="8.5">SAFE</text>
              <rect x="176" y="216.5" width="6" height="6" fill="#5ee68a" />
              <text x="185" y="223" fill="#a2b49f" font-family="monospace" font-size="8.5">EXIT</text>

              <!-- Callout arrow pointing directly to the orange dot -->
              <path d="M276 74 L204 74" stroke="#ff9c3b" stroke-width="2.5" stroke-dasharray="5 3" />
              <polygon points="199,74 209,69 209,79" fill="#ff9c3b" />

              <rect x="276" y="32" width="256" height="76" rx="6" fill="rgba(28, 18, 10, 0.92)" stroke="#ff8c24" stroke-width="1.6" />
              <circle cx="297" cy="58" r="7" fill="#ff8c24" />
              <text x="313" y="61" fill="#ffbe78" font-family="sans-serif" font-size="13" font-weight="800">ORANGE DOTS = BREAKERS</text>
              <text x="292" y="80" fill="#d9e0d3" font-family="sans-serif" font-size="11">Power Breakers you must turn ON.</text>
              <text x="292" y="96" fill="#9fc4db" font-family="sans-serif" font-size="10.2">Cyan dot = Security Keycard for amber doors.</text>

              <!-- Extra radar key card -->
              <rect x="276" y="120" width="256" height="98" rx="6" fill="rgba(12, 17, 13, 0.92)" stroke="rgba(130, 155, 125, 0.35)" stroke-width="1.2" />
              <rect x="292" y="136" width="10" height="10" fill="#5ee68a" stroke="#d7ffe4" stroke-width="1" />
              <text x="310" y="145" fill="#bdf4cc" font-family="sans-serif" font-size="10.8" font-weight="700">GREEN EXIT = WALK-IN ELEVATOR</text>
              <polygon points="297,160 292,172 297,169 302,172" fill="#ffffff" />
              <text x="310" y="170" fill="#dfe6da" font-family="sans-serif" font-size="10.5">WHITE ARROW = YOU • FLASHLIGHT ALWAYS ON</text>
              <text x="292" y="188" fill="#a9c0a2" font-family="sans-serif" font-size="9.6">[R] Beam Range • [B] Spare Battery</text>
              <text x="292" y="206" fill="#e58c8c" font-family="sans-serif" font-size="9.6" font-weight="700">WARNING: Monster NEVER shows on radar.</text>
            </svg>
          </div>
          <p class="briefing-desc">
            Follow the <strong>ORANGE DOTS</strong> on your permanent <strong>NAV RADAR</strong> map to locate every Power Breaker. Your flashlight stays ON automatically.
          </p>
          <p class="briefing-sub">
            Once all breakers are ON, go to the green EXIT square, press [E] to open the elevator doors, and walk inside.
          </p>
          <div class="briefing-footer">
            <button class="briefing-space-btn" id="briefing-next-btn">PRESS [SPACE] TO CONTINUE →</button>
          </div>
        </div>
      `;
    } else {
      this.briefingEl.innerHTML = `
        <div class="briefing-card" style="border-color:rgba(116, 218, 172, 0.42);">
          <div class="briefing-step-badge" style="color:#74daac; border-color:rgba(116,218,172,0.45); background:rgba(61,145,139,0.16);">SURVIVAL BRIEFING • 3 / 3</div>
          <h2 class="briefing-title">SAFE ROOMS — YOUR SHELTER</h2>
          <div class="briefing-visual">
            <svg viewBox="0 0 560 250" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Safe Room sign, cool teal lighting, and SAFE radar marker">
              <defs>
                <radialGradient id="s-glow" cx="50%" cy="45%" r="58%">
                  <stop offset="0%" stop-color="#a3dad5" stop-opacity="0.34" />
                  <stop offset="65%" stop-color="#3d918b" stop-opacity="0.12" />
                  <stop offset="100%" stop-color="#050807" stop-opacity="0" />
                </radialGradient>
                <linearGradient id="s-corridor" x1="0" y1="0" x2="1" y2="0">
                  <stop offset="0%" stop-color="#070907" />
                  <stop offset="100%" stop-color="#13211e" />
                </linearGradient>
              </defs>

              <!-- Left Panel: In-game Safe Zone doorway view -->
              <rect x="16" y="16" width="262" height="218" rx="7" fill="url(#s-corridor)" stroke="rgba(116, 218, 172, 0.42)" stroke-width="1.4" />
              <!-- Dark outer corridor half (left) -->
              <rect x="17" y="17" width="96" height="172" fill="#060806" />
              <!-- Lit Safe Room interior (right) -->
              <rect x="113" y="24" width="164" height="165" fill="#132926" />
              <ellipse cx="195" cy="108" rx="95" ry="90" fill="url(#s-glow)" />
              <!-- Cool cyan ceiling tube -->
              <rect x="162" y="30" width="66" height="7" rx="3" fill="#d9f2ef" />
              <!-- Safe room floor patch (teal-slate) -->
              <polygon points="113,189 277,189 277,233 96,233" fill="#214642" stroke="#3d918b" stroke-width="1.4" />
              <rect x="17" y="189" width="96" height="44" fill="#0c0f0c" />

              <!-- Glowing SAFE ZONE wall sign (#3d918b) matching LevelBuilder.ts -->
              <rect x="148" y="48" width="94" height="26" rx="3" fill="#173835" stroke="#74daac" stroke-width="1.6" />
              <text x="195" y="65" text-anchor="middle" fill="#dcfaf3" font-family="monospace" font-size="11.5" font-weight="800" letter-spacing="1.2">SAFE ZONE</text>

              <!-- Threshold boundary line -->
              <line x1="113" y1="24" x2="113" y2="233" stroke="#74daac" stroke-width="2" stroke-dasharray="5 4" />

              <!-- Green Entity silhouette stopped outside in the dark -->
              <circle cx="58" cy="116" r="13" fill="#2f6620" stroke="#183410" stroke-width="1.2" />
              <circle cx="53" cy="114" r="2.6" fill="#050505" />
              <circle cx="63" cy="114" r="2.6" fill="#050505" />
              <path d="M51 122 Q58 127 65 122" fill="none" stroke="#080a08" stroke-width="2.2" />
              <rect x="52" y="129" width="12" height="36" rx="4" fill="#2b5d1e" />
              <line x1="52" y1="133" x2="42" y2="165" stroke="#2b5d1e" stroke-width="4" stroke-linecap="round" />
              <line x1="64" y1="133" x2="74" y2="165" stroke="#2b5d1e" stroke-width="4" stroke-linecap="round" />
              <line x1="55" y1="165" x2="53" y2="195" stroke="#2b5d1e" stroke-width="4.5" stroke-linecap="round" />
              <line x1="61" y1="165" x2="64" y2="195" stroke="#2b5d1e" stroke-width="4.5" stroke-linecap="round" />
              <!-- Blocked barrier icon on boundary -->
              <circle cx="96" cy="138" r="11" fill="rgba(165, 45, 45, 0.28)" stroke="#e56d6d" stroke-width="1.8" />
              <line x1="89" y1="131" x2="103" y2="145" stroke="#e56d6d" stroke-width="2" />
              <text x="64" y="216" text-anchor="middle" fill="#db8b8b" font-family="monospace" font-size="8.8" font-weight="700">CHASES STOP HERE</text>

              <!-- Right Panel: Radar SAFE indicator + Survival rules -->
              <rect x="294" y="16" width="250" height="94" rx="6" fill="rgba(12, 26, 22, 0.94)" stroke="#74daac" stroke-width="1.5" />
              <!-- Mini Radar square showing SAFE room -->
              <rect x="308" y="30" width="66" height="66" rx="4" fill="#040706" stroke="rgba(125, 165, 125, 0.3)" stroke-width="1" />
              <rect x="316" y="40" width="20" height="44" fill="rgba(46, 62, 50, 0.62)" />
              <rect x="336" y="44" width="28" height="28" fill="rgba(42, 112, 86, 0.65)" stroke="#74daac" stroke-width="1.6" />
              <text x="350" y="61" text-anchor="middle" fill="#dcfaf3" font-family="monospace" font-size="8" font-weight="800">SAFE</text>
              <polygon points="332,58 322,53 324,58 322,63" fill="#ffffff" opacity="0.95" />

              <text x="386" y="45" fill="#74daac" font-family="sans-serif" font-size="12" font-weight="800">TEAL SAFE ROOMS</text>
              <text x="386" y="63" fill="#d9e8e2" font-family="sans-serif" font-size="10.4">Marked SAFE on radar</text>
              <text x="386" y="79" fill="#d9e8e2" font-family="sans-serif" font-size="10.4">with teal floors &amp; signs.</text>
              <text x="386" y="95" fill="#9cd8cb" font-family="sans-serif" font-size="10">Look for steady cyan light.</text>

              <rect x="294" y="122" width="250" height="112" rx="6" fill="rgba(10, 15, 13, 0.94)" stroke="rgba(116, 218, 172, 0.32)" stroke-width="1.2" />
              <text x="310" y="144" fill="#b7f4df" font-family="sans-serif" font-size="11.2" font-weight="700">WHY SAFE ROOMS MATTER:</text>
              <text x="310" y="164" fill="#d6ded9" font-family="sans-serif" font-size="10.5">• Stops active chases when you enter</text>
              <text x="310" y="182" fill="#d6ded9" font-family="sans-serif" font-size="10.5">• Recover stamina &amp; check NAV RADAR</text>
              <text x="310" y="200" fill="#d6ded9" font-family="sans-serif" font-size="10.5">• One life per attempt — only lethal</text>
              <text x="318" y="215" fill="#e6a6a6" font-family="sans-serif" font-size="10.2">jumpscare attacks end your run</text>
            </svg>
          </div>
          <p class="briefing-desc">
            Watch for cool-lit rooms with glowing <strong>SAFE ZONE</strong> signs and teal <strong>SAFE</strong> squares on your radar. Active chases stop once you step inside.
          </p>
          <p class="briefing-sub">
            Use Safe Rooms to recover stamina and plan your route — you have only ONE LIFE per attempt.
          </p>
          <div class="briefing-footer">
            <button class="briefing-space-btn" id="briefing-next-btn" style="border-color:rgba(116,218,172,0.7); background:rgba(61,145,139,0.24); color:#d8fff2;">TAP OR PRESS [SPACE] TO START →</button>
          </div>
        </div>
      `;
    }

    (document.activeElement as HTMLElement | null)?.blur?.();
    const btn = this.briefingEl.querySelector('#briefing-next-btn') as HTMLButtonElement | null;
    if (btn) {
      let handledTouch = false;
      const triggerAdvance = (e: Event) => {
        e.preventDefault();
        e.stopPropagation();
        btn.blur();
        this.audio.initOnUserGesture();
        this.advanceBriefing();
      };
      btn.addEventListener('touchend', (e) => {
        handledTouch = true;
        triggerAdvance(e);
      });
      btn.addEventListener('click', (e) => {
        if (handledTouch) {
          handledTouch = false;
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        triggerAdvance(e);
      });
    }
  }

  private advanceBriefing(): void {
    const now = performance.now();
    if (now - this.lastBriefingAdvanceMs < 220) return;
    this.lastBriefingAdvanceMs = now;

    if (this.briefingStep === 0) {
      this.briefingStep = 1;
      this.renderBriefingSlide();
      return;
    }
    if (this.briefingStep === 1) {
      this.briefingStep = 2;
      this.renderBriefingSlide();
      return;
    }
    if (this.briefingStep === 2) {
      this.audio.armIntroDanceOnGesture();
      this.briefingStep = 3;
      this.briefingEl.classList.add('hidden');
      if (this.skipEl) {
        this.skipEl.style.display = 'block';
      }
    }
  }

  onResize(width: number, height: number): void {
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  update(dt: number): void {
    if (this.finished || this.briefingStep < 3) return;
    this.elapsed += dt;
    const t = this.elapsed;

    // Unified smooth camera dolly (holds rock-steady into Part 2)
    if (t < 11.2) {
      const u = THREE.MathUtils.clamp((t - 0.8) / 8.4, 0, 1);
      const s = 0.5 - 0.5 * Math.cos(Math.PI * u);
      const camY = THREE.MathUtils.lerp(1.46, 1.52, s);
      const camZ = THREE.MathUtils.lerp(-0.8, -6.8, s);
      const lookY = THREE.MathUtils.lerp(1.22, 1.50, s);
      const fov = THREE.MathUtils.lerp(62, 51, s);

      if (Math.abs(this.camera.fov - fov) > 0.01) {
        this.camera.fov = fov;
        this.camera.updateProjectionMatrix();
      }
      this.camera.position.set(0, camY, camZ);
      this.camera.lookAt(0, lookY, -12.4);
    }

    // PART 1 (0.0 -> 9.2s): Black screen -> old-painting GIF dance -> slows down from halfway and cuts before dragging
    if (t < 9.2) {
      const fadeIn = THREE.MathUtils.clamp((t - 0.8) / 1.3, 0, 1);
      this.blackEl.style.opacity = String(1 - fadeIn);
      this.flashEl.style.opacity = '0';
      this.paintingStageEl.style.opacity = '1';
      this.entityModel.rig.root.visible = false;

      let gifTempo = 1.0;
      const distToCam = Math.abs(-12.4 - this.camera.position.z);
      if (t < 0.8) {
        gifTempo = 0;
        this.audio.updateIntroAudio('hum', dt, distToCam, 1.0);
      } else if (t < 2.0) {
        gifTempo = 1.0;
        this.audio.updateIntroAudio('hum', dt, distToCam, 1.0);
        this.audio.updateIntroDanceTrack(this.gifElapsed, gifTempo, Math.max(0.05, fadeIn));
      } else if (t < 4.8) {
        // 0.8 -> 4.8s = first 4.0s (halfway through the 7.99s GIF) at normal speed
        gifTempo = 1.0;
        this.audio.updateIntroAudio('dance', dt, distToCam, 1.0);
        this.audio.updateIntroDanceTrack(this.gifElapsed, gifTempo, 1.0);
      } else {
        // From halfway (~frame 60), smoothly tone down to 0.22x over 4.4s and cut to black around ~frame 100
        const slowP = THREE.MathUtils.clamp((t - 4.8) / 4.4, 0, 1);
        const easeSlow = 0.5 - 0.5 * Math.cos(Math.PI * slowP);
        gifTempo = THREE.MathUtils.lerp(1.0, 0.22, easeSlow);
        this.audio.updateIntroAudio('dance', dt, distToCam, gifTempo);
        this.audio.updateIntroDanceTrack(this.gifElapsed, gifTempo, 1.0);
      }

      if (gifTempo > 0) {
        this.gifElapsed = Math.min(7.989, this.gifElapsed + dt * gifTempo);
      }
      const frameIdx = Math.min(119, Math.floor((this.gifElapsed / 7.99) * 120));
      if (frameIdx !== this.gifLastDrawnFrame && this.gifCtx) {
        const sheetIdx = Math.floor(frameIdx / 30);
        const sheet = this.gifSheets[sheetIdx];
        if (sheet && sheet.complete && sheet.naturalWidth > 0) {
          const localIdx = frameIdx % 30;
          const sx = (localIdx % 4) * 864;
          const sy = Math.floor(localIdx / 4) * 486;
          this.gifCtx.drawImage(sheet, sx, sy, 864, 486, 0, 0, 864, 486);
          this.gifLastDrawnFrame = frameIdx;
        }
      }

      const zoomP = THREE.MathUtils.clamp((t - 0.8) / 8.4, 0, 1);
      const scale = THREE.MathUtils.lerp(1.0, 1.08, zoomP);
      const slowDark = t > 4.8 ? THREE.MathUtils.clamp((t - 4.8) / 4.4, 0, 1) : 0;
      const sepiaAmt = THREE.MathUtils.lerp(0.36, 0.56, slowDark);
      const bright = THREE.MathUtils.lerp(0.88, 0.58, slowDark);
      const contrast = THREE.MathUtils.lerp(1.12, 1.22, slowDark);
      const sat = THREE.MathUtils.lerp(0.82, 0.64, slowDark);
      this.gifCanvas.style.transform = `scale(${scale.toFixed(4)})`;
      this.gifCanvas.style.filter = `sepia(${sepiaAmt.toFixed(3)}) brightness(${bright.toFixed(3)}) contrast(${contrast.toFixed(3)}) saturate(${sat.toFixed(3)})`;
    }
    // PART 2 (9.2 -> 14.2s): Pitch black -> strict unsolved-case "WHAT HAPPENED TO HIM?" over faint escalating horror portrait
    else if (t < 14.2) {
      const p = t - 9.2;

      if (!this.triggeredFlashBlackout) {
        this.triggeredFlashBlackout = true;
        this.paintingStageEl.style.opacity = '0';
        this.caseBgEl.style.opacity = '0';
        this.entityModel.rig.root.visible = false;
        this.audio.playIntroMusicCut();
        this.audio.playBlackoutCut();
      }

      this.flashEl.style.opacity = '0';
      this.blackEl.style.opacity = '1';

      if (p < 1.2) {
        this.caseBgEl.style.opacity = '0';
        this.audio.updateIntroAudio('black', dt, 10);
      } else {
        if (!this.triggeredEmptyReturn) {
          this.triggeredEmptyReturn = true;
          this.titleEl.classList.add('visible');
        }
        const textT = THREE.MathUtils.clamp((p - 1.2) / 3.8, 0, 1);
        const fadeInTitle = textT < 0.12 ? textT / 0.12 : 1;
        const fadeOut = textT > 0.85 ? (1 - textT) / 0.15 : 1;
        const env = Math.max(0, Math.min(fadeInTitle, fadeOut));
        const subtleFlick =
          (textT > 0.34 && textT < 0.36) || (textT > 0.72 && textT < 0.745)
            ? 0.82
            : 1.0;

        this.titleEl.style.opacity = String(env * subtleFlick);

        // Faint background photo fades in behind text and turns progressively scarier
        const scaryP = THREE.MathUtils.clamp((textT - 0.1) / 0.74, 0, 1);
        const bgOpacity = THREE.MathUtils.lerp(0.18, 0.5, scaryP) * env * subtleFlick;
        const bgScale = THREE.MathUtils.lerp(0.96, 1.12, textT);
        const bgBright = THREE.MathUtils.lerp(0.95, 0.84, scaryP);
        const bgContrast = THREE.MathUtils.lerp(1.08, 1.46, scaryP);

        this.caseBgEl.style.opacity = String(bgOpacity);
        this.caseBgEl.style.filter = `brightness(${bgBright.toFixed(3)}) contrast(${bgContrast.toFixed(3)})`;
        this.casePhotoBaseEl.style.transform = `scale(${bgScale.toFixed(4)})`;
        this.casePhotoBaseEl.style.opacity = String(1 - scaryP * 0.72);
        this.casePhotoScaryEl.style.transform = `scale(${bgScale.toFixed(4)})`;
        this.casePhotoScaryEl.style.opacity = String(scaryP);

        this.audio.updateIntroAudio('title', dt, 10);
      }
    }
    // PART 3 (14.2 -> 17.64s): Continues as usual — 1.0s distant corridor stare -> 0.44s charge -> 2.0s hard blackout
    else if (t < 17.64) {
      const p4 = t - 14.2;

      if (p4 < 1.0) {
        // 1.0s still corridor silhouette staring directly down the corridor
        if (!this.triggeredSecondApp) {
          this.triggeredSecondApp = true;
          this.titleEl.style.opacity = '0';
          this.titleEl.classList.remove('visible');
          this.caseBgEl.style.opacity = '0';
          this.blackEl.style.opacity = '0';
          this.flashEl.style.opacity = '0';

          this.entityModel.setHorrorMorph(1);
          this.entityModel.rig.root.visible = true;
          this.entityModel.rig.root.position.set(0, 0, -23.5);
          this.entityModel.rig.root.rotation.y = 0;
          this.animator.setStareTargetAngle(0, 0);
          this.animator.setCustomHeadTilt(0);
          this.animator.setCustomJaw(0.18);
          this.animator.setState('STARE', false);

          this.camera.fov = 56;
          this.camera.updateProjectionMatrix();
          this.camera.position.set(0, 1.48, -3.5);
          this.camera.lookAt(0, 1.25, -23.5);

          this.nearLight.intensity = 1.2;
          this.farLight.intensity = 2.2;
          this.corridorEndLight.intensity = 7.5;
          this.audio.playIntroSting();
        }
        // Keep completely still during the 1.0s corridor reveal
        this.animator.setStareTargetAngle(0, 0);
        this.audio.updateIntroAudio('corridor_flash', dt, 20);
      } else if (p4 < 1.44) {
        // 0.44s ultra-fast direct charge straight at the screen, cutting to black right before impact!
        if (!this.triggeredSecondCharge) {
          this.triggeredSecondCharge = true;
          this.animator.setCustomHeadTilt(null);
          this.animator.setCustomJaw(null);
          this.animator.setMovementSpeed(16.0);
          this.animator.setState('CHASE', false);
          this.nearLight.intensity = 3.8;
          this.farLight.intensity = 3.4;
          this.audio.playChaseStart();
          this.audio.playChargeRush();
        }

        const u = THREE.MathUtils.clamp((p4 - 1.0) / 0.44, 0, 1);
        const chargeEase = Math.pow(u, 1.75);
        const entityZ = THREE.MathUtils.lerp(-23.5, -4.65, chargeEase);
        this.entityModel.rig.root.position.set(0, 0, entityZ);

        // Transition into wide-mouthed clawing jumpscare lunge + piercing shriek right before blackout
        if (u > 0.72 && !this.triggeredSecondShriek) {
          this.triggeredSecondShriek = true;
          this.audio.playIntroJumpShriek();
        }
        if (u > 0.78) {
          this.animator.setState('JUMPSCARE', false);
        }

        const jitter = u * 0.032;
        const camX = Math.sin(t * 64) * jitter;
        const camY = 1.48 + Math.cos(t * 53) * jitter * 0.75;
        const lookY = THREE.MathUtils.lerp(1.36, 1.84, Math.pow(u, 1.35));
        this.camera.fov = THREE.MathUtils.lerp(56, 68, u);
        this.camera.updateProjectionMatrix();
        this.camera.position.set(camX, camY, -3.5);
        this.camera.lookAt(0, lookY, entityZ);

        this.audio.updateIntroAudio('corridor_flash', dt, Math.max(1.2, Math.abs(entityZ - -3.5)));
      } else {
        // Exact 2.0-second complete blackout right before the scare hits (19.04s -> 21.04s)
        if (!this.triggeredHardBlack) {
          this.triggeredHardBlack = true;
          this.blackEl.style.transition = 'none';
          this.blackEl.style.opacity = '1';
          this.titleEl.style.opacity = '0';
          this.entityModel.rig.root.visible = false;
          this.audio.playBlackoutCut();
        }
        this.audio.updateIntroAudio('black', dt, 20);
      }
    }
    // PART 5 (21.04s+): Wake-up sound & floor wake-up inside THE INFINITE OFFICES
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
    this.audio.stopIntroDanceTrack(false);
    window.removeEventListener('pointerdown', this.pointerHandler);
    window.removeEventListener('touchend', this.pointerHandler);
    window.removeEventListener('click', this.pointerHandler);
    window.removeEventListener('keydown', this.keyHandler);
    if (this.overlay.parentElement) {
      this.overlay.parentElement.removeChild(this.overlay);
    }
    this.entityModel.dispose();
  }
}
