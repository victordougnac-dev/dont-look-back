import * as THREE from 'three';
import { GraphicsQuality } from '../types';
import { ProceduralTextures } from '../world/ProceduralTextures';
import { GreenEntityModel } from '../entity/GreenEntityModel';
import { GreenEntityAnimator } from '../entity/GreenEntityAnimator';
import { AudioEngine } from '../systems/AudioEngine';
import danceSheet0Url from '../assets/dance_sheet_0.webp';
import danceSheet1Url from '../assets/dance_sheet_1.webp';

export class IntroSequence {
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  private entityModel: GreenEntityModel;
  private animator: GreenEntityAnimator;
  private overlay: HTMLDivElement;
  private gifCanvas: HTMLCanvasElement;
  private gifCtx: CanvasRenderingContext2D | null;
  private gifSheets: HTMLImageElement[] = [];
  private gifLastDrawnFrame = -1;
  private gifElapsed = 0;
  private blackEl: HTMLDivElement;
  private flashEl: HTMLDivElement;
  private titleEl: HTMLDivElement;
  private briefingEl: HTMLDivElement;
  private skipEl: HTMLDivElement | null = null;
  private audioHintEl: HTMLDivElement | null = null;
  private briefingStep: 0 | 1 | 2 = 0;

  private nearLight: THREE.PointLight;
  private farLight: THREE.PointLight;
  private corridorEndLight: THREE.PointLight;
  private elapsed = 0;
  private finished = false;
  private triggeredFaceChange = false;
  private triggeredFlashBlackout = false;
  private triggeredEmptyReturn = false;
  private triggeredSecondApp = false;
  private triggeredSecondCharge = false;
  private triggeredSecondShriek = false;
  private triggeredHardBlack = false;
  private triggeredWakeSound = false;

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

    const makeCreepyWord = (word: string, extraClass = '') => {
      const chars = word
        .split('')
        .map((ch, i) => {
          const seed = word.charCodeAt(i) * 17 + i * 11;
          const dy = (((seed % 7) - 3) * 1.6).toFixed(1);
          const rot = (((seed % 9) - 4) * 1.05).toFixed(2);
          const sy = (0.92 + (seed % 5) * 0.055).toFixed(2);
          const op = (0.9 + (seed % 3) * 0.03).toFixed(2);
          const hasDrip = seed % 2 === 0 || ch === '?' || ch === 'H' || ch === 'M';
          const dripH = 22 + (seed % 34);
          const dripLeft = 18 + (seed % 54);
          const dripDelay = ((seed % 11) * 0.14).toFixed(2);
          const hasSecondDrip = seed % 5 === 0 || ch === '?';
          const drip2H = 14 + ((seed * 3) % 24);
          const drip2Left = 62 - (seed % 32);
          const dripHtml = hasDrip
            ? `<span class="t-drip" style="left:${dripLeft}%;--drip-h:${dripH}px;--drip-delay:${dripDelay}s"></span>` +
              `<span class="t-drop" style="left:${dripLeft}%;--drip-h:${dripH}px;--drip-delay:${dripDelay}s"></span>` +
              (hasSecondDrip
                ? `<span class="t-drip t-drip-thin" style="left:${drip2Left}%;--drip-h:${drip2H}px;--drip-delay:${(Number(dripDelay) + 0.55).toFixed(2)}s"></span>`
                : '')
            : '';
          return `<span class="t-ch" style="--dy:${dy}px;--rot:${rot}deg;--sy:${sy};--op:${op}"><span class="t-glyph">${ch}</span>${dripHtml}</span>`;
        })
        .join('');
      return `<span class="t-word ${extraClass}">${chars}</span>`;
    };

    // Overlay layers: black curtain, sharp light flash, distressed blood-dripping horror title
    this.overlay = document.createElement('div');
    this.overlay.className = 'intro-overlay';
    this.overlay.innerHTML = `
      <svg width="0" height="0" style="position:absolute;pointer-events:none;" aria-hidden="true">
        <defs>
          <filter id="dlb-horror-erode" x="-12%" y="-25%" width="124%" height="160%">
            <feTurbulence type="fractalNoise" baseFrequency="0.055 0.12" numOctaves="2" seed="13" result="noise" />
            <feDisplacementMap in="SourceGraphic" in2="noise" scale="3.1" xChannelSelector="R" yChannelSelector="G" />
          </filter>
        </defs>
      </svg>
      <canvas id="intro-gif-canvas" width="960" height="540" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;background:#000;opacity:1;pointer-events:none;transform-origin:center center;"></canvas>
      <div class="intro-black" id="intro-black"></div>
      <div class="intro-flash" id="intro-flash"></div>
      <div class="intro-vignette"></div>
      <div class="intro-title intro-title-creepy" id="intro-title" aria-hidden="true">
        ${makeCreepyWord('WHAT', 't-drift-a')}
        ${makeCreepyWord('HAPPENED', 't-odd t-drift-b')}
        ${makeCreepyWord('TO', 't-drift-c')}
        ${makeCreepyWord('HIM?', 't-odd2 t-drift-d')}
      </div>
      <div class="intro-briefing" id="intro-briefing"></div>
    `;

    this.gifCanvas = this.overlay.querySelector('#intro-gif-canvas') as HTMLCanvasElement;
    this.gifCtx = this.gifCanvas.getContext('2d');
    for (const url of [danceSheet0Url, danceSheet1Url]) {
      const img = new Image();
      img.decoding = 'async';
      img.src = url;
      this.gifSheets.push(img);
    }
    this.blackEl = this.overlay.querySelector('#intro-black') as HTMLDivElement;
    this.flashEl = this.overlay.querySelector('#intro-flash') as HTMLDivElement;
    this.titleEl = this.overlay.querySelector('#intro-title') as HTMLDivElement;
    this.briefingEl = this.overlay.querySelector('#intro-briefing') as HTMLDivElement;
    this.renderBriefingSlide();

    if (this.allowSkip) {
      this.skipEl = document.createElement('div');
      this.skipEl.className = 'intro-skip';
      this.skipEl.style.pointerEvents = 'auto';
      this.skipEl.style.cursor = 'pointer';
      this.skipEl.style.display = 'none';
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
      if (this.briefingStep < 2) {
        if ((e.code === 'Space' || e.code === 'Enter') && !e.repeat) {
          e.preventDefault();
          this.advanceBriefing();
        } else if (this.allowSkip && e.code === 'Escape') {
          e.preventDefault();
          this.finish(true);
        }
        return;
      }
      if (this.allowSkip && (e.code === 'Escape' || e.code === 'Space')) {
        e.preventDefault();
        this.finish(true);
      }
    };

    window.addEventListener('pointerdown', this.pointerHandler);
    window.addEventListener('keydown', this.keyHandler);
  }

  private renderBriefingSlide(): void {
    if (this.briefingStep === 0) {
      this.briefingEl.innerHTML = `
        <div class="briefing-card">
          <div class="briefing-step-badge">SURVIVAL BRIEFING • 1 / 2</div>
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
              <!-- Dark office corridor wall & floor -->
              <rect x="0" y="0" width="560" height="202" fill="url(#b-wall)" />
              <rect x="0" y="202" width="560" height="48" fill="#0c100c" />
              <line x1="0" y1="202" x2="560" y2="202" stroke="#36402f" stroke-width="2" />
              <ellipse cx="265" cy="122" rx="190" ry="118" fill="url(#b-beam)" />

              <!-- Pedestal & Junction Box matching LevelBuilder.ts -->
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

              <!-- Breaker Lever (red/orange handle) -->
              <rect x="252" y="88" width="16" height="34" rx="2" fill="#1e2326" />
              <rect x="254" y="96" width="12" height="26" rx="2.5" fill="#d94e34" stroke="#2a0f0a" stroke-width="1.5" />
              <rect x="250" y="114" width="20" height="7" rx="2" fill="#ff8c24" />

              <!-- Interaction callout arrow & [E] badge -->
              <path d="M322 110 C342 108, 344 82, 326 76" fill="none" stroke="#ff9c3b" stroke-width="2.5" stroke-dasharray="5 3" />
              <polygon points="322,74 331,71 329,81" fill="#ff9c3b" />
              <rect x="336" y="84" width="168" height="58" rx="6" fill="rgba(16, 22, 16, 0.92)" stroke="#ff8c24" stroke-width="1.5" />
              <rect x="348" y="97" width="28" height="28" rx="4" fill="#ff8c24" />
              <text x="362" y="117" text-anchor="middle" fill="#140c04" font-family="monospace" font-size="16" font-weight="900">E</text>
              <text x="386" y="108" fill="#ffe1bd" font-family="sans-serif" font-size="11.5" font-weight="700">POWER JUNCTION</text>
              <text x="386" y="124" fill="#9fc490" font-family="sans-serif" font-size="10.5">Press [E] to switch ON</text>

              <!-- Status transition pill -->
              <rect x="52" y="86" width="142" height="44" rx="5" fill="rgba(14, 18, 14, 0.9)" stroke="rgba(140, 170, 130, 0.35)" stroke-width="1.2" />
              <circle cx="72" cy="101" r="4.5" fill="#e6452e" />
              <text x="84" y="105" fill="#e8b6ae" font-family="monospace" font-size="10.5" font-weight="700">RED = OFF</text>
              <circle cx="72" cy="119" r="4.5" fill="#5ee68a" />
              <text x="84" y="123" fill="#b7f4c9" font-family="monospace" font-size="10.5" font-weight="700">GREEN = ON</text>
            </svg>
          </div>
          <p class="briefing-desc">
            To escape each level, find these wall-mounted <strong>Power Junction</strong> boxes and press <strong>[E]</strong> to flip the switch <strong>ON</strong>.
          </p>
          <p class="briefing-sub">
            Turn on all Power Junctions in the sector to unlock the Exit Elevator.
          </p>
          <div class="briefing-footer">
            <button class="briefing-space-btn" id="briefing-next-btn">PRESS [SPACE] TO CONTINUE →</button>
          </div>
        </div>
      `;
    } else {
      this.briefingEl.innerHTML = `
        <div class="briefing-card">
          <div class="briefing-step-badge">SURVIVAL BRIEFING • 2 / 2</div>
          <h2 class="briefing-title">THE ORANGE DOTS ON YOUR MAP</h2>
          <div class="briefing-visual">
            <svg viewBox="0 0 560 250" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="NAV RADAR showing orange dots for Power Junctions">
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
              <!-- Exit Elevator -->
              <rect x="192" y="152" width="14" height="14" fill="#5ee68a" stroke="#d7ffe4" stroke-width="1.3" />

              <!-- Player FOV cone & white arrow -->
              <polygon points="140,123 116,74 164,74" fill="rgba(225, 240, 212, 0.18)" />
              <polygon points="140,114 134,129 140,125 146,129" fill="#ffffff" />

              <!-- Orange Objective Dots (#ff8c24) + pulsing ring -->
              <circle cx="190" cy="74" r="10" fill="none" stroke="#ff8c24" stroke-width="1.8" class="briefing-ping" />
              <circle cx="190" cy="74" r="6" fill="#ff8c24" />
              <circle cx="108" cy="172" r="6" fill="#ff8c24" />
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

              <rect x="276" y="40" width="252" height="72" rx="6" fill="rgba(28, 18, 10, 0.92)" stroke="#ff8c24" stroke-width="1.6" />
              <circle cx="297" cy="66" r="7" fill="#ff8c24" />
              <text x="313" y="69" fill="#ffbe78" font-family="sans-serif" font-size="13" font-weight="800">ORANGE DOTS = OBJECTIVES</text>
              <text x="292" y="88" fill="#d9e0d3" font-family="sans-serif" font-size="11">These are the Power Junctions</text>
              <text x="292" y="102" fill="#d9e0d3" font-family="sans-serif" font-size="11">you must walk to and turn ON.</text>

              <!-- Extra radar key card -->
              <rect x="276" y="128" width="252" height="84" rx="6" fill="rgba(12, 17, 13, 0.92)" stroke="rgba(130, 155, 125, 0.35)" stroke-width="1.2" />
              <rect x="292" y="146" width="10" height="10" fill="#5ee68a" stroke="#d7ffe4" stroke-width="1" />
              <text x="310" y="155" fill="#bdf4cc" font-family="sans-serif" font-size="11" font-weight="700">GREEN SQUARE = EXIT ELEVATOR</text>
              <polygon points="297,172 292,184 297,181 302,184" fill="#ffffff" />
              <text x="310" y="182" fill="#dfe6da" font-family="sans-serif" font-size="11">WHITE ARROW = YOUR POSITION</text>
              <text x="292" y="201" fill="#e58c8c" font-family="sans-serif" font-size="9.4" font-weight="700">WARNING: Monster NEVER shows on radar.</text>
            </svg>
          </div>
          <p class="briefing-desc">
            Follow the <strong>ORANGE DOTS</strong> on your <strong>NAV RADAR</strong> map to locate every Power Junction you need to turn on.
          </p>
          <p class="briefing-sub">
            Once all orange dots are cleared, head to the green EXIT square to escape.
          </p>
          <div class="briefing-footer">
            <button class="briefing-space-btn" id="briefing-next-btn">PRESS [SPACE] TO START →</button>
          </div>
        </div>
      `;
    }

    this.briefingEl
      .querySelector('#briefing-next-btn')
      ?.addEventListener('click', (e) => {
        e.stopPropagation();
        this.audio.initOnUserGesture();
        this.advanceBriefing();
      });
  }

  private advanceBriefing(): void {
    if (this.briefingStep === 0) {
      this.briefingStep = 1;
      this.renderBriefingSlide();
      return;
    }
    if (this.briefingStep === 1) {
      this.briefingStep = 2;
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
    if (this.finished || this.briefingStep < 2) return;
    this.elapsed += dt;
    const t = this.elapsed;

    // Unified smooth camera dolly (settles cleanly at t=9.6s and holds rock-steady through head turn)
    if (t < 13.4) {
      const u = THREE.MathUtils.clamp((t - 1.4) / 8.2, 0, 1);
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

    // PART 1 (0.0 -> 10.2s): Black screen + quiet sound -> upscaled GIPHY dance -> deliberate gradual slowdown
    if (t < 10.2) {
      const fadeIn = THREE.MathUtils.clamp((t - 1.3) / 1.7, 0, 1);
      this.blackEl.style.opacity = String(1 - fadeIn);
      this.flashEl.style.opacity = '0';
      this.gifCanvas.style.opacity = '1';
      this.entityModel.rig.root.visible = false;

      let gifTempo = 1.0;
      const distToCam = Math.abs(-12.4 - this.camera.position.z);
      if (t < 2.2) {
        gifTempo = 1.0;
        this.audio.updateIntroAudio('hum', dt, distToCam, 1.0);
      } else if (t < 6.8) {
        gifTempo = 1.0;
        this.audio.updateIntroAudio('dance', dt, distToCam, 1.0);
      } else {
        const slowP = (t - 6.8) / 3.4;
        gifTempo = THREE.MathUtils.lerp(1.0, 0.14, Math.pow(slowP, 1.15));
        this.audio.updateIntroAudio('dance', dt, distToCam, gifTempo);
      }

      this.gifElapsed += dt * gifTempo;
      const frameIdx = Math.floor((this.gifElapsed / 3.64) * 52) % 52;
      if (frameIdx !== this.gifLastDrawnFrame && this.gifCtx) {
        const sheetIdx = frameIdx < 26 ? 0 : 1;
        const sheet = this.gifSheets[sheetIdx];
        if (sheet && sheet.complete && sheet.naturalWidth > 0) {
          const localIdx = frameIdx % 26;
          const sx = (localIdx % 4) * 960;
          const sy = Math.floor(localIdx / 4) * 540;
          this.gifCtx.drawImage(sheet, sx, sy, 960, 540, 0, 0, 960, 540);
          this.gifLastDrawnFrame = frameIdx;
        }
      }

      const zoomP = THREE.MathUtils.clamp((t - 1.3) / 8.9, 0, 1);
      const scale = THREE.MathUtils.lerp(1.0, 1.1, zoomP);
      const slowDark = t > 6.8 ? THREE.MathUtils.clamp((t - 6.8) / 3.4, 0, 1) : 0;
      const bright = THREE.MathUtils.lerp(1.0, 0.72, slowDark);
      const contrast = THREE.MathUtils.lerp(1.0, 1.14, slowDark);
      this.gifCanvas.style.transform = `scale(${scale.toFixed(4)})`;
      this.gifCanvas.style.filter = `brightness(${bright.toFixed(3)}) contrast(${contrast.toFixed(3)})`;
    }
    // PART 2 (10.2 -> 13.4s): Camera locked still; creature rotates face toward camera, mouth grows HUGE & turns terrifying
    else if (t < 13.4) {
      const p = (t - 10.2) / 3.2;
      const cutFade = Math.max(0, 1 - (t - 10.2) / 0.16);
      this.blackEl.style.opacity = String(cutFade);
      this.flashEl.style.opacity = '0';

      if (!this.triggeredFaceChange) {
        this.triggeredFaceChange = true;
        this.gifCanvas.style.opacity = '0';
        this.entityModel.rig.root.visible = true;
        this.entityModel.rig.root.rotation.y = -0.24;
        this.entityModel.setHorrorMorph(0.15);
        this.farLight.color.setHex(0xe8eec6);
        this.farLight.intensity = 6.2;
        this.farLight.position.set(0, 2.75, -10.8);
        this.animator.setState('STARE', false);
        this.audio.playIntroMusicCut();
      }

      const headTurnT = 1 - Math.pow(1 - Math.min(1, p / 0.48), 2.2);
      this.animator.setStareTargetAngle(0.24 * headTurnT, 0);

      // Smoothly transform into terrifying horror version as the face rotates toward the viewer
      const morphT = Math.min(1, Math.max(0, (p - 0.08) / 0.62));
      const morphEase = morphT * morphT * (3 - 2 * morphT);
      this.entityModel.setHorrorMorph(morphEase);

      this.farLight.color.setHex(0xe8eec6).lerp(new THREE.Color(0x9fb88a), morphEase);
      this.farLight.intensity = THREE.MathUtils.lerp(6.2, 4.7, morphEase);

      // Coordinated unnatural head tilt & massive jaw/mouth expansion
      const tiltT = Math.min(1, Math.max(0, (p - 0.12) / 0.55));
      const tiltEase = tiltT * tiltT * (3 - 2 * tiltT);
      this.animator.setCustomHeadTilt(THREE.MathUtils.lerp(0, -0.36, tiltEase));

      const jawT = Math.min(1, Math.max(0, (p - 0.12) / 0.55));
      const jawEase = jawT * jawT * (3 - 2 * jawT);
      this.animator.setCustomJaw(THREE.MathUtils.lerp(0.24, 1.0, jawEase));

      this.audio.updateIntroAudio(
        'face_change',
        dt,
        Math.abs(-12.4 - this.camera.position.z)
      );
    }
    // PART 3 (13.4 -> 17.6s): Sharp light flash -> blackout -> alien vanishes cleanly -> "WHAT HAPPENED TO HIM?"
    else if (t < 17.6) {
      const p = t - 13.4;

      if (!this.triggeredFlashBlackout) {
        this.triggeredFlashBlackout = true;
        this.audio.playIntroFlashBang();
      }

      if (p < 0.16) {
        const flashAmt = 1 - p / 0.16;
        this.flashEl.style.opacity = String(0.95 * flashAmt);
        this.blackEl.style.opacity = String(Math.min(1, p / 0.12));
      } else if (p < 0.95) {
        this.flashEl.style.opacity = '0';
        this.blackEl.style.opacity = '1';
        this.entityModel.rig.root.visible = false;
        this.audio.updateIntroAudio('black', dt, 10);
      } else {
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
    // PART 4 (17.6 -> 21.04s): 1.0s distant corridor stare -> 0.44s ultra-fast charge -> hard blackout cut right before impact (2.0s)
    else if (t < 21.04) {
      const p4 = t - 17.6;

      if (p4 < 1.0) {
        // 1.0s still corridor silhouette staring directly down the corridor
        if (!this.triggeredSecondApp) {
          this.triggeredSecondApp = true;
          this.titleEl.style.opacity = '0';
          this.titleEl.classList.remove('visible');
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
    window.removeEventListener('pointerdown', this.pointerHandler);
    window.removeEventListener('keydown', this.keyHandler);
    if (this.overlay.parentElement) {
      this.overlay.parentElement.removeChild(this.overlay);
    }
    this.entityModel.dispose();
  }
}
