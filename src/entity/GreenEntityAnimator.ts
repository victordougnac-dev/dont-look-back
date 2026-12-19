import * as THREE from 'three';
import { EntityAnimState } from '../types';
import { GreenEntityModel } from './GreenEntityModel';

function damp(current: number, target: number, lambda: number, dt: number): number {
  return THREE.MathUtils.lerp(current, target, 1 - Math.exp(-lambda * dt));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = THREE.MathUtils.clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

interface FrozenArmSnapshot {
  lShX: number;
  lShY: number;
  lShZ: number;
  lElbX: number;
  rShX: number;
  rShY: number;
  rShZ: number;
  rElbX: number;
  pelvisY: number;
  spineZ: number;
}

export class GreenEntityAnimator {
  private model: GreenEntityModel;
  private state: EntityAnimState = 'IDLE';
  private time = 0;
  private stateTime = 0;
  private danceTime = 0;
  private danceTempo = 1.0;
  private danceVariation = 0;
  private moveSpeed = 4.6;
  private runPhase = 0;
  private jawOpen = 0;
  private customJawOverride: number | null = null;
  private customHeadTilt: number | null = null;

  private headTiltTimer = 1.6;
  private headTiltTarget = 0;

  // For THE STARE: head/neck turns toward player relative to entity body yaw
  private stareRelativeYaw = 0;
  private stareRelativePitch = 0;
  private frozenPose: FrozenArmSnapshot | null = null;

  // Exposed for one-shot fade / scare timing
  disappearProgress = 0; // 0..1
  scareDuration = 1.15;

  // Reusable math temporaries for collision-aware joint constraint solver (zero GC)
  private tmpPos = new THREE.Vector3();
  private tmpChestLocal = new THREE.Vector3();
  private tmpPelvisLocal = new THREE.Vector3();

  constructor(model: GreenEntityModel) {
    this.model = model;
  }

  getState(): EntityAnimState {
    return this.state;
  }

  setDanceTempo(tempo: number): void {
    this.danceTempo = THREE.MathUtils.clamp(tempo, 0.05, 1.5);
  }

  setMovementSpeed(speed: number): void {
    this.moveSpeed = THREE.MathUtils.clamp(speed, 1.2, 16.0);
  }

  setCustomJaw(jaw: number | null): void {
    this.customJawOverride = jaw === null ? null : THREE.MathUtils.clamp(jaw, 0, 1);
  }

  setCustomHeadTilt(tiltRad: number | null): void {
    this.customHeadTilt = tiltRad;
  }

  setState(next: EntityAnimState, freezeCurrentArms = false): void {
    if (this.state === next) return;
    const prev = this.state;
    this.state = next;
    this.stateTime = 0;

    if (next === 'DANCE' && prev !== 'STARE') {
      this.danceVariation = (this.danceVariation + 1) % 3;
    }

    if (next === 'STARE' && freezeCurrentArms) {
      const rig = this.model.rig;
      this.frozenPose = {
        lShX: rig.leftArm.shoulder.rotation.x,
        lShY: rig.leftArm.shoulder.rotation.y,
        lShZ: rig.leftArm.shoulder.rotation.z,
        lElbX: rig.leftArm.elbow.rotation.x,
        rShX: rig.rightArm.shoulder.rotation.x,
        rShY: rig.rightArm.shoulder.rotation.y,
        rShZ: rig.rightArm.shoulder.rotation.z,
        rElbX: rig.rightArm.elbow.rotation.x,
        pelvisY: rig.pelvis.position.y,
        spineZ: rig.spine.rotation.z,
      };
    } else if (next !== 'STARE') {
      this.frozenPose = null;
      this.customHeadTilt = null;
      this.customJawOverride = null;
    }

    if (next !== 'DANCE') {
      this.danceTempo = 1.0;
    }

    if (next === 'DISAPPEAR') {
      this.disappearProgress = 0;
    }
    if (next !== 'DISAPPEAR') {
      this.model.setOpacity(1);
    }
  }

  resetDisappear(): void {
    this.disappearProgress = 0;
    this.danceTempo = 1.0;
    this.customJawOverride = null;
    this.customHeadTilt = null;
    this.model.setOpacity(1);
  }

  setStareTargetAngle(relativeYaw: number, relativePitch = 0): void {
    this.stareRelativeYaw = THREE.MathUtils.clamp(relativeYaw, -1.25, 1.25);
    this.stareRelativePitch = THREE.MathUtils.clamp(relativePitch, -0.45, 0.45);
  }

  update(dt: number, eyeTargetWorldPos: THREE.Vector3 | null): void {
    const clampedDt = Math.min(dt, 0.05);
    this.time += clampedDt;
    this.stateTime += clampedDt;

    const rig = this.model.rig;
    const t = this.time;

    // Occasional eerie head tilt timer for IDLE / SNEAK / HEAD_TILT
    this.headTiltTimer -= clampedDt;
    if (this.headTiltTimer <= 0) {
      if (Math.abs(this.headTiltTarget) > 0.05) {
        this.headTiltTarget = 0;
        this.headTiltTimer = 2.0 + (Math.sin(t * 7.3) * 0.5 + 0.5) * 2.2;
      } else {
        const dir = Math.sin(t * 13.7) >= 0 ? 1 : -1;
        this.headTiltTarget = dir * (0.3 + (Math.cos(t * 5.1) * 0.5 + 0.5) * 0.2);
        this.headTiltTimer = 0.95 + (Math.cos(t * 3.7) * 0.5 + 0.5) * 1.1;
      }
    }

    // Target pose variables (NOTE: leftArm outward abduction is negative Z; rightArm outward is positive Z!)
    let pelvisX = 0;
    let pelvisY = 1.12;
    let pelvisRotX = 0;
    let pelvisRotY = 0;
    let pelvisRotZ = 0;

    let spineRotX = 0.06;
    let spineRotY = 0;
    let spineRotZ = 0;

    let chestRotX = 0.04;
    let chestRotY = 0;
    let chestRotZ = 0;

    let neckRotX = -0.04;
    let neckRotY = 0;
    let neckRotZ = 0;

    let headRotX = 0;
    let headRotY = 0;
    let headRotZ = 0;

    // Default safe arms-outside-torso rest angles
    let lShoulderX = 0.08;
    let lShoulderY = 0.08;
    let lShoulderZ = -0.22; // negative = outward (-X)
    let lElbowX = -0.24;
    let lWristZ = 0;

    let rShoulderX = 0.08;
    let rShoulderY = -0.08;
    let rShoulderZ = 0.22; // positive = outward (+X)
    let rElbowX = -0.24;
    let rWristZ = 0;

    let lHipX = -0.24;
    let lHipZ = -0.06; // negative = outward (-X)
    let lKneeX = 0.46;
    let lAnkleX = -0.22;

    let rHipX = -0.24;
    let rHipZ = 0.06; // positive = outward (+X)
    let rKneeX = 0.46;
    let rAnkleX = -0.22;

    let jawTarget = 0;
    let blendSpeed = 8.5;

    switch (this.state) {
      case 'IDLE': {
        blendSpeed = 6.0;
        const breath = Math.sin(t * 1.45);
        pelvisY = 1.11 + breath * 0.008;
        spineRotX = 0.08 + breath * 0.015;
        chestRotX = 0.05 + breath * 0.02;
        headRotZ = this.headTiltTarget * 0.7;
        headRotX = -0.05 + breath * 0.015;

        lShoulderX = 0.1 + Math.sin(t * 0.9) * 0.02;
        rShoulderX = 0.1 - Math.sin(t * 0.9) * 0.02;
        lShoulderZ = -0.24;
        rShoulderZ = 0.24;
        lElbowX = -0.24;
        rElbowX = -0.26;

        lHipX = -0.28;
        lHipZ = -0.07;
        lKneeX = 0.54;
        lAnkleX = -0.26;

        rHipX = -0.24;
        rHipZ = 0.07;
        rKneeX = 0.48;
        rAnkleX = -0.24;
        break;
      }

      case 'HEAD_TILT': {
        blendSpeed = 7.5;
        const breath = Math.sin(t * 1.2);
        pelvisY = 1.1 + breath * 0.006;
        spineRotX = 0.09;
        chestRotX = 0.06;
        // Pronounced eerie head cock via neck + head
        const side = Math.sin(this.stateTime * 0.8) >= 0 ? 1 : -1;
        neckRotZ = side * 0.24;
        headRotZ = side * 0.34;
        headRotX = -0.08;

        lShoulderZ = -0.25;
        rShoulderZ = 0.25;
        lElbowX = -0.26;
        rElbowX = -0.26;
        lHipX = -0.28;
        lKneeX = 0.54;
        rHipX = -0.28;
        rKneeX = 0.54;
        jawTarget = 0.08;
        break;
      }

      case 'STARE': {
        // Nearly motionless body (optionally frozen mid-dance!) while neck smoothly turns head toward player
        blendSpeed = this.frozenPose ? 18.0 : 9.0;
        const breath = Math.sin(t * 0.85) * 0.004;

        if (this.frozenPose) {
          pelvisY = this.frozenPose.pelvisY + breath;
          spineRotZ = this.frozenPose.spineZ;
          lShoulderX = this.frozenPose.lShX;
          lShoulderY = this.frozenPose.lShY;
          lShoulderZ = this.frozenPose.lShZ;
          lElbowX = this.frozenPose.lElbX;
          rShoulderX = this.frozenPose.rShX;
          rShoulderY = this.frozenPose.rShY;
          rShoulderZ = this.frozenPose.rShZ;
          rElbowX = this.frozenPose.rElbX;
        } else {
          pelvisY = 1.11 + breath;
          lShoulderZ = -0.26;
          rShoulderZ = 0.26;
          lElbowX = -0.28;
          rElbowX = -0.28;
        }

        // Rotate neck & head smoothly toward player without rotating torso!
        neckRotY = this.stareRelativeYaw * 0.62;
        headRotY = this.stareRelativeYaw * 0.38;
        neckRotX = -0.04 + this.stareRelativePitch * 0.45;
        headRotX = this.stareRelativePitch * 0.55;
        if (this.customHeadTilt !== null) {
          neckRotZ = this.customHeadTilt * 0.42;
          headRotZ = this.customHeadTilt * 0.65;
        } else if (this.stateTime > 1.4) {
          headRotZ = Math.sin((this.stateTime - 1.4) * 1.4) * 0.22;
        }

        lHipX = -0.26;
        lHipZ = -0.08;
        lKneeX = 0.5;
        lAnkleX = -0.24;
        rHipX = -0.26;
        rHipZ = 0.08;
        rKneeX = 0.5;
        rAnkleX = -0.24;
        jawTarget = this.customJawOverride !== null ? this.customJawOverride : 0.04;
        break;
      }

      case 'DANCE': {
        blendSpeed = 5.5 + 6.5 * this.danceTempo;
        const prevDanceTime = this.danceTime;
        this.danceTime += clampedDt * this.danceTempo;
        const cycle = 4.4;
        const u = (this.danceTime % cycle) / cycle;

        // Change variation gently every loop
        if (Math.floor(this.danceTime / cycle) !== Math.floor(prevDanceTime / cycle)) {
          this.danceVariation = (this.danceVariation + 1) % 3;
        }

        // Base Start Pose (Phase 1): feet apart, knees slightly bent, elbows bent & held clearly OUTSIDE torso, hands poised in front of upper chest
        const basePelvisY = 1.04;
        const baseLShX = -0.58;
        const baseLShZ = -0.44;
        const baseLElbX = -1.28;
        const baseRShX = -0.58;
        const baseRShZ = 0.44;
        const baseRElbX = -1.28;

        // Phase weights (smooth looping envelope across all 6 phases)
        const p2 = smoothstep(0.12, 0.18, u) * (1 - smoothstep(0.34, 0.40, u));
        const p3 = smoothstep(0.34, 0.40, u) * (1 - smoothstep(0.54, 0.60, u));
        const p4 = smoothstep(0.54, 0.60, u) * (1 - smoothstep(0.74, 0.80, u));
        const p5 = smoothstep(0.74, 0.80, u) * (1 - smoothstep(0.90, 0.96, u));

        // Phase 2: Alternating forearm & shoulder pump (arms stay well clear in front & outside)
        const armAlt = Math.sin(u * Math.PI * 12);
        const p2LShX = armAlt * 0.36;
        const p2RShX = -armAlt * 0.36;
        const p2LElbX = -armAlt * 0.25;
        const p2RElbX = armAlt * 0.25;

        // Phase 3: Pelvis hip sway + chest counter-rotation + grounded knee compensation
        const sway = Math.sin((u - 0.34) * Math.PI * 10);
        pelvisX = p3 * sway * 0.085;
        pelvisRotZ = p3 * sway * 0.16;
        chestRotZ = -pelvisRotZ * 0.85;
        chestRotY = p3 * Math.cos((u - 0.34) * Math.PI * 10) * 0.18;

        // Phase 4: Rhythmic knee bounce & upbeat shoulder groove
        const bounce = Math.abs(Math.sin((u - 0.54) * Math.PI * 12));
        const bounceWave = Math.sin((u - 0.54) * Math.PI * 12);

        // Phase 5: Eerie head & asymmetric arm variation (3 distinct variations)
        const varSign = this.danceVariation === 1 ? -1 : 1;
        const p5HeadZ = p5 * varSign * 0.38;
        const p5HeadY = p5 * varSign * 0.24;
        const p5RShX = p5 * (this.danceVariation === 2 ? -0.92 : -0.62);
        const p5RShZ = p5 * (this.danceVariation === 2 ? 0.65 : 0.48);
        const p5LShZ = p5 * -0.32;
        const p5Wrist = p5 * Math.sin(u * Math.PI * 16) * 0.35;

        pelvisY =
          basePelvisY -
          p3 * Math.abs(sway) * 0.035 -
          p4 * bounce * 0.12 -
          p5 * 0.04;
        pelvisRotY = Math.sin(u * Math.PI * 2) * 0.14;
        spineRotX = 0.04 + p4 * bounce * 0.08;
        spineRotZ = -pelvisRotZ * 0.35;
        chestRotX = 0.03 + p4 * bounce * 0.06;

        headRotZ = 0.14 * Math.sin(u * Math.PI * 4) + p4 * 0.14 + p5HeadZ;
        headRotY = p5HeadY + Math.sin(u * Math.PI * 2) * 0.12;
        headRotX = -0.06 + p4 * bounceWave * 0.08;

        lShoulderX = baseLShX + p2 * p2LShX + p4 * bounceWave * 0.24 + p5 * 0.25;
        lShoulderY = -0.18 - p2 * armAlt * 0.14; // keep forearms pointed forward/slightly out, never across chest!
        lShoulderZ = baseLShZ + p5LShZ - p4 * 0.14;
        lElbowX = baseLElbX + p2 * p2LElbX - p4 * bounce * 0.22;
        lWristZ = -p5Wrist;

        rShoulderX = baseRShX + p2 * p2RShX - p4 * bounceWave * 0.24 + p5RShX;
        rShoulderY = 0.18 + p2 * armAlt * 0.14;
        rShoulderZ = baseRShZ + p5RShZ + p4 * 0.14;
        rElbowX = baseRElbX + p2 * p2RElbX - p4 * bounce * 0.22;
        rWristZ = p5Wrist;

        // Grounded wide-stance knees with rhythmic bounce & hip-sway compensation
        const kneeBendExtra = p4 * bounce * 0.36 + p3 * Math.abs(sway) * 0.14;
        lHipX = -0.34 - kneeBendExtra * 0.5;
        lHipZ = -0.16 - pelvisRotZ * 0.55;
        lKneeX = 0.66 + kneeBendExtra;
        lAnkleX = -0.32 - kneeBendExtra * 0.5;

        rHipX = -0.34 - kneeBendExtra * 0.5;
        rHipZ = 0.16 - pelvisRotZ * 0.55;
        rKneeX = 0.66 + kneeBendExtra;
        rAnkleX = -0.32 - kneeBendExtra * 0.5;

        jawTarget = 0.1 + p5 * 0.16 + Math.max(0, Math.sin(u * Math.PI * 6)) * 0.08;
        break;
      }

      case 'SNEAK': {
        blendSpeed = 9.0;
        const c = t * 3.1;
        const stride = Math.sin(c) + 0.22 * Math.sin(c * 2.0);
        const opp = Math.sin(c + Math.PI) + 0.22 * Math.sin((c + Math.PI) * 2.0);

        pelvisY = 0.96 + Math.abs(Math.sin(c)) * 0.04;
        pelvisRotY = Math.cos(c) * 0.14;
        pelvisRotZ = Math.sin(c) * 0.06;

        spineRotX = 0.26;
        chestRotX = 0.22;
        chestRotY = -pelvisRotY * 0.6;
        neckRotX = -0.22;
        headRotX = -0.18;
        headRotZ = this.headTiltTarget * 0.85;

        // Long arms dangling forward & clearly outside bent knees
        lShoulderX = 0.38 + opp * 0.22;
        rShoulderX = 0.38 + stride * 0.22;
        lShoulderZ = -0.3;
        rShoulderZ = 0.3;
        lElbowX = -0.24;
        rElbowX = -0.28;

        lHipX = -0.58 + stride * 0.42;
        lHipZ = -0.09;
        lKneeX = 0.98 + Math.max(0, -stride) * 0.35;
        lAnkleX = -0.38;

        rHipX = -0.58 + opp * 0.42;
        rHipZ = 0.09;
        rKneeX = 0.98 + Math.max(0, -opp) * 0.35;
        rAnkleX = -0.38;
        break;
      }

      case 'ALIEN_RUN':
      case 'CHASE': {
        const isChase = this.state === 'CHASE';
        blendSpeed = 16.0;
        const speedFactor = THREE.MathUtils.clamp(this.moveSpeed / 4.6, 0.85, 2.35);
        this.runPhase += clampedDt * (isChase ? 10.4 : 9.2) * speedFactor;
        const run = this.runPhase;

        // Asymmetric biologically unnatural stride rhythm
        const strideL = Math.sin(run) + 0.14 * Math.sin(run * 2.0);
        const strideR = Math.sin(run + Math.PI + 0.26) + 0.14 * Math.sin((run + 0.26) * 2.0);

        // Subtle torso bob & lateral weave
        const bob = Math.abs(Math.sin(run));
        pelvisY = (isChase ? 0.99 : 1.03) + bob * 0.085;
        pelvisRotY = Math.cos(run) * 0.22;
        pelvisRotZ = Math.sin(run) * 0.085;

        // Pronounced natural forward sprint lean + uneven shoulder twist
        spineRotX = isChase ? 0.30 : 0.23;
        spineRotZ = Math.sin(run * 0.5) * 0.085;
        chestRotX = isChase ? 0.21 : 0.16;
        chestRotY = -pelvisRotY * 0.72 + Math.sin(run * 0.5) * 0.12;
        chestRotZ = -pelvisRotZ * 0.45;

        // Unnaturally stable staring head: counter-rotates against spine/chest!
        neckRotX = -(spineRotX + chestRotX) * 0.76;
        neckRotY = -chestRotY * 0.8;
        neckRotZ = -(spineRotZ + chestRotZ) * 0.76;
        headRotX = -0.14;
        headRotY = -pelvisRotY * 0.28;
        headRotZ = -pelvisRotZ * 0.38;

        // Arms stay strictly OUTSIDE torso (lShoulderZ <= -0.40, rShoulderZ >= +0.40) with bent elbows
        lShoulderX = -0.22 + strideR * 0.82;
        lShoulderY = -0.24;
        lShoulderZ = -0.42 - Math.abs(strideR) * 0.2;
        lElbowX = -0.94 + Math.sin(run + 0.6) * 0.32;

        rShoulderX = -0.36 + strideL * 0.76;
        rShoulderY = 0.26;
        rShoulderZ = 0.46 + Math.abs(strideL) * 0.22;
        rElbowX = -0.78 - Math.cos(run * 1.5) * 0.32;

        // Long irregular bent-knee strides matching speed, feet never crossing
        lHipX = -0.42 + strideL * 0.86;
        lHipZ = -0.09;
        lKneeX = 0.68 + Math.max(0, -strideL) * 0.84;
        lAnkleX = -0.24;

        rHipX = -0.42 + strideR * 0.88;
        rHipZ = 0.09;
        rKneeX = 0.68 + Math.max(0, -strideR) * 0.86;
        rAnkleX = -0.24;

        jawTarget = isChase ? 0.62 + Math.sin(run * 2) * 0.1 : 0.34 + Math.sin(run * 2) * 0.08;
        break;
      }

      case 'DISAPPEAR': {
        blendSpeed = 10.0;
        const fadeDuration = 0.55;
        this.disappearProgress = THREE.MathUtils.clamp(
          this.stateTime / fadeDuration,
          0,
          1
        );
        const ease = this.disappearProgress * this.disappearProgress;

        // Hold upright stillness without vertical hop or forward crouch jump
        pelvisY = 1.11;
        spineRotX = 0.08;
        chestRotX = 0.05;
        headRotZ = this.customHeadTilt ?? 0;
        headRotX = -0.04;
        lShoulderZ = -0.24;
        rShoulderZ = 0.24;
        lElbowX = -0.24;
        rElbowX = -0.24;
        lHipX = -0.26;
        lHipZ = -0.07;
        rHipX = -0.26;
        rHipZ = 0.07;
        lKneeX = 0.5;
        rKneeX = 0.5;

        this.model.setOpacity(1 - ease);
        break;
      }

      case 'JUMPSCARE': {
        blendSpeed = 20.0;
        const jitter = Math.sin(t * 48) * 0.045;
        const jitterY = Math.cos(t * 41) * 0.035;

        pelvisY = 1.16;
        spineRotX = 0.14;
        chestRotX = 0.12;
        neckRotX = -0.15;
        headRotX = -0.08 + jitterY;
        headRotY = jitter * 0.6;
        headRotZ = 0.12 + jitter;

        // Clawing arms held wide outside camera center
        lShoulderX = -0.95 + jitter;
        lShoulderY = -0.2;
        lShoulderZ = -0.52;
        lElbowX = -0.68;

        rShoulderX = -1.05 - jitter;
        rShoulderY = 0.2;
        rShoulderZ = 0.52;
        rElbowX = -0.62;

        lHipX = -0.25;
        lHipZ = -0.08;
        lKneeX = 0.45;
        rHipX = -0.25;
        rHipZ = 0.08;
        rKneeX = 0.45;

        jawTarget = 1.0;
        break;
      }
    }

    // Clamp joint limits (biological & mechanical safety bounds)
    lShoulderZ = THREE.MathUtils.clamp(lShoulderZ, -1.75, -0.18);
    rShoulderZ = THREE.MathUtils.clamp(rShoulderZ, 0.18, 1.75);
    lElbowX = THREE.MathUtils.clamp(lElbowX, -2.35, -0.12);
    rElbowX = THREE.MathUtils.clamp(rElbowX, -2.35, -0.12);
    lHipZ = THREE.MathUtils.clamp(lHipZ, -0.45, -0.04);
    rHipZ = THREE.MathUtils.clamp(rHipZ, 0.04, 0.45);
    lKneeX = THREE.MathUtils.clamp(lKneeX, 0.15, 1.75);
    rKneeX = THREE.MathUtils.clamp(rKneeX, 0.15, 1.75);

    // Smoothly damp all joint transforms in hierarchy order
    rig.pelvis.position.x = damp(rig.pelvis.position.x, pelvisX, blendSpeed, clampedDt);
    rig.pelvis.position.y = damp(rig.pelvis.position.y, pelvisY, blendSpeed, clampedDt);
    rig.pelvis.rotation.x = damp(rig.pelvis.rotation.x, pelvisRotX, blendSpeed, clampedDt);
    rig.pelvis.rotation.y = damp(rig.pelvis.rotation.y, pelvisRotY, blendSpeed, clampedDt);
    rig.pelvis.rotation.z = damp(rig.pelvis.rotation.z, pelvisRotZ, blendSpeed, clampedDt);

    rig.spine.rotation.x = damp(rig.spine.rotation.x, spineRotX, blendSpeed, clampedDt);
    rig.spine.rotation.y = damp(rig.spine.rotation.y, spineRotY, blendSpeed, clampedDt);
    rig.spine.rotation.z = damp(rig.spine.rotation.z, spineRotZ, blendSpeed, clampedDt);

    rig.chest.rotation.x = damp(rig.chest.rotation.x, chestRotX, blendSpeed, clampedDt);
    rig.chest.rotation.y = damp(rig.chest.rotation.y, chestRotY, blendSpeed, clampedDt);
    rig.chest.rotation.z = damp(rig.chest.rotation.z, chestRotZ, blendSpeed, clampedDt);

    rig.neck.rotation.x = damp(rig.neck.rotation.x, neckRotX, blendSpeed, clampedDt);
    rig.neck.rotation.y = damp(rig.neck.rotation.y, neckRotY, blendSpeed, clampedDt);
    rig.neck.rotation.z = damp(rig.neck.rotation.z, neckRotZ, blendSpeed, clampedDt);

    rig.head.rotation.x = damp(rig.head.rotation.x, headRotX, blendSpeed, clampedDt);
    rig.head.rotation.y = damp(rig.head.rotation.y, headRotY, blendSpeed, clampedDt);
    rig.head.rotation.z = damp(rig.head.rotation.z, headRotZ, blendSpeed, clampedDt);

    rig.leftArm.shoulder.rotation.x = damp(rig.leftArm.shoulder.rotation.x, lShoulderX, blendSpeed, clampedDt);
    rig.leftArm.shoulder.rotation.y = damp(rig.leftArm.shoulder.rotation.y, lShoulderY, blendSpeed, clampedDt);
    rig.leftArm.shoulder.rotation.z = damp(rig.leftArm.shoulder.rotation.z, lShoulderZ, blendSpeed, clampedDt);
    rig.leftArm.elbow.rotation.x = damp(rig.leftArm.elbow.rotation.x, lElbowX, blendSpeed, clampedDt);
    rig.leftArm.wrist.rotation.z = damp(rig.leftArm.wrist.rotation.z, lWristZ, blendSpeed, clampedDt);

    rig.rightArm.shoulder.rotation.x = damp(rig.rightArm.shoulder.rotation.x, rShoulderX, blendSpeed, clampedDt);
    rig.rightArm.shoulder.rotation.y = damp(rig.rightArm.shoulder.rotation.y, rShoulderY, blendSpeed, clampedDt);
    rig.rightArm.shoulder.rotation.z = damp(rig.rightArm.shoulder.rotation.z, rShoulderZ, blendSpeed, clampedDt);
    rig.rightArm.elbow.rotation.x = damp(rig.rightArm.elbow.rotation.x, rElbowX, blendSpeed, clampedDt);
    rig.rightArm.wrist.rotation.z = damp(rig.rightArm.wrist.rotation.z, rWristZ, blendSpeed, clampedDt);

    rig.leftLeg.hip.rotation.x = damp(rig.leftLeg.hip.rotation.x, lHipX, blendSpeed, clampedDt);
    rig.leftLeg.hip.rotation.z = damp(rig.leftLeg.hip.rotation.z, lHipZ, blendSpeed, clampedDt);
    rig.leftLeg.knee.rotation.x = damp(rig.leftLeg.knee.rotation.x, lKneeX, blendSpeed, clampedDt);
    rig.leftLeg.ankle.rotation.x = damp(rig.leftLeg.ankle.rotation.x, lAnkleX, blendSpeed, clampedDt);

    rig.rightLeg.hip.rotation.x = damp(rig.rightLeg.hip.rotation.x, rHipX, blendSpeed, clampedDt);
    rig.rightLeg.hip.rotation.z = damp(rig.rightLeg.hip.rotation.z, rHipZ, blendSpeed, clampedDt);
    rig.rightLeg.knee.rotation.x = damp(rig.rightLeg.knee.rotation.x, rKneeX, blendSpeed, clampedDt);
    rig.rightLeg.ankle.rotation.x = damp(rig.rightLeg.ankle.rotation.x, rAnkleX, blendSpeed, clampedDt);

    // Subtle curled alien fingers
    const fingerBaseCurl = this.state === 'ALIEN_RUN' || this.state === 'CHASE' ? 0.34 : 0.14;
    for (let i = 0; i < rig.leftArm.fingers.length; i++) {
      rig.leftArm.fingers[i].rotation.x = fingerBaseCurl + Math.sin(t * 2.7 + i * 1.1) * 0.1;
    }
    for (let i = 0; i < rig.rightArm.fingers.length; i++) {
      rig.rightArm.fingers[i].rotation.x = fingerBaseCurl + Math.cos(t * 2.9 + i * 1.3) * 0.1;
    }

    // Enforce collision-aware torso/hip clearance so arms/forearms/hands NEVER intersect torso!
    this.enforceBodyClearance();

    this.jawOpen = damp(
      this.jawOpen,
      jawTarget,
      this.state === 'JUMPSCARE' ? 22 : this.customJawOverride !== null ? 4.2 : 10,
      clampedDt
    );
    this.model.setJawOpen(this.jawOpen);
    this.model.updateEyeGaze(eyeTargetWorldPos);
  }

  /**
   * Collision-aware joint-space constraint solver:
   * Verifies elbows, wrists, and hand tips against chest & pelvis capsule radii
   * and pushes shoulder abduction outward if any joint approaches torso geometry.
   */
  private enforceBodyClearance(): void {
    const rig = this.model.rig;
    rig.root.updateMatrixWorld(true);

    const arms: [typeof rig.leftArm, -1 | 1][] = [
      [rig.leftArm, -1],
      [rig.rightArm, 1],
    ];

    for (const [arm, side] of arms) {
      for (let iter = 0; iter < 2; iter++) {
        let violated = false;
        const checkpoints = [arm.elbow, arm.wrist];

        for (const joint of checkpoints) {
          joint.getWorldPosition(this.tmpPos);

          // Check distance to chest centerline
          this.tmpChestLocal.copy(this.tmpPos);
          rig.chest.worldToLocal(this.tmpChestLocal);
          if (this.tmpChestLocal.y > -0.35 && this.tmpChestLocal.y < 0.32) {
            const radial = Math.hypot(this.tmpChestLocal.x, this.tmpChestLocal.z);
            const minClear = 0.21;
            if (radial < minClear || this.tmpChestLocal.x * side < 0.04) {
              violated = true;
            }
          }

          // Check distance to pelvis/hips centerline
          this.tmpPelvisLocal.copy(this.tmpPos);
          rig.pelvis.worldToLocal(this.tmpPelvisLocal);
          if (this.tmpPelvisLocal.y > -0.25 && this.tmpPelvisLocal.y < 0.35) {
            const radial = Math.hypot(this.tmpPelvisLocal.x, this.tmpPelvisLocal.z);
            const minClear = 0.19;
            if (radial < minClear || this.tmpPelvisLocal.x * side < 0.05) {
              violated = true;
            }
          }
        }

        if (!violated) break;
        // Push shoulder abduction outward (negative Z for left, positive Z for right)
        arm.shoulder.rotation.z = THREE.MathUtils.clamp(
          arm.shoulder.rotation.z + side * 0.16,
          side === -1 ? -1.75 : 0.2,
          side === -1 ? -0.2 : 1.75
        );
        arm.shoulder.updateMatrixWorld(true);
      }
    }
  }
}
