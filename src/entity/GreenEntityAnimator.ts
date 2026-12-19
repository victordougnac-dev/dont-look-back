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

interface FrozenPoseSnapshot {
  pelvisX: number;
  pelvisY: number;
  pelvisRotY: number;
  pelvisRotZ: number;
  spineX: number;
  spineZ: number;
  chestX: number;
  chestY: number;
  chestZ: number;
  lShX: number;
  lShY: number;
  lShZ: number;
  lElbX: number;
  lWrX: number;
  lWrZ: number;
  rShX: number;
  rShY: number;
  rShZ: number;
  rElbX: number;
  rWrX: number;
  rWrZ: number;
  lHipX: number;
  lHipY: number;
  lHipZ: number;
  lKneeX: number;
  lAnkleX: number;
  lAnkleZ: number;
  rHipX: number;
  rHipY: number;
  rHipZ: number;
  rKneeX: number;
  rAnkleX: number;
  rAnkleZ: number;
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
  private customHeadPitch: number | null = null;
  private customPeekLean: number | null = null;

  private headTiltTimer = 1.6;
  private headTiltTarget = 0;

  // For THE STARE: head/neck turns toward player relative to entity body yaw
  private stareRelativeYaw = 0;
  private stareRelativePitch = 0;
  private frozenPose: FrozenPoseSnapshot | null = null;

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

  setCustomHeadPitch(pitchRad: number | null): void {
    this.customHeadPitch = pitchRad;
  }

  setCustomPeekLean(leanRad: number | null): void {
    this.customPeekLean = leanRad === null ? null : THREE.MathUtils.clamp(leanRad, -0.65, 0.65);
  }

  setState(next: EntityAnimState, freezeCurrentPose = false): void {
    if (this.state === next) return;
    const prev = this.state;
    this.state = next;
    this.stateTime = 0;

    if (next === 'DANCE' && prev !== 'STARE') {
      this.danceVariation = (this.danceVariation + 1) % 3;
    }

    if (next === 'STARE' && freezeCurrentPose) {
      const rig = this.model.rig;
      this.frozenPose = {
        pelvisX: rig.pelvis.position.x,
        pelvisY: rig.pelvis.position.y,
        pelvisRotY: rig.pelvis.rotation.y,
        pelvisRotZ: rig.pelvis.rotation.z,
        spineX: rig.spine.rotation.x,
        spineZ: rig.spine.rotation.z,
        chestX: rig.chest.rotation.x,
        chestY: rig.chest.rotation.y,
        chestZ: rig.chest.rotation.z,
        lShX: rig.leftArm.shoulder.rotation.x,
        lShY: rig.leftArm.shoulder.rotation.y,
        lShZ: rig.leftArm.shoulder.rotation.z,
        lElbX: rig.leftArm.elbow.rotation.x,
        lWrX: rig.leftArm.wrist.rotation.x,
        lWrZ: rig.leftArm.wrist.rotation.z,
        rShX: rig.rightArm.shoulder.rotation.x,
        rShY: rig.rightArm.shoulder.rotation.y,
        rShZ: rig.rightArm.shoulder.rotation.z,
        rElbX: rig.rightArm.elbow.rotation.x,
        rWrX: rig.rightArm.wrist.rotation.x,
        rWrZ: rig.rightArm.wrist.rotation.z,
        lHipX: rig.leftLeg.hip.rotation.x,
        lHipY: rig.leftLeg.hip.rotation.y,
        lHipZ: rig.leftLeg.hip.rotation.z,
        lKneeX: rig.leftLeg.knee.rotation.x,
        lAnkleX: rig.leftLeg.ankle.rotation.x,
        lAnkleZ: rig.leftLeg.ankle.rotation.z,
        rHipX: rig.rightLeg.hip.rotation.x,
        rHipY: rig.rightLeg.hip.rotation.y,
        rHipZ: rig.rightLeg.hip.rotation.z,
        rKneeX: rig.rightLeg.knee.rotation.x,
        rAnkleX: rig.rightLeg.ankle.rotation.x,
        rAnkleZ: rig.rightLeg.ankle.rotation.z,
      };
    } else if (next !== 'STARE') {
      this.frozenPose = null;
      this.customHeadTilt = null;
      this.customHeadPitch = null;
      this.customJawOverride = null;
      if (next !== 'HEAD_TILT') {
        this.customPeekLean = null;
      }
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
    this.customHeadPitch = null;
    this.customPeekLean = null;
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
    let lWristX = 0;
    let lWristZ = 0;

    let rShoulderX = 0.08;
    let rShoulderY = -0.08;
    let rShoulderZ = 0.22; // positive = outward (+X)
    let rElbowX = -0.24;
    let rWristX = 0;
    let rWristZ = 0;

    let lHipX = -0.24;
    let lHipY = 0;
    let lHipZ = -0.06; // negative = outward (-X)
    let lKneeX = 0.46;
    let lAnkleX = -0.22;
    let lAnkleZ = 0;

    let rHipX = -0.24;
    let rHipY = 0;
    let rHipZ = 0.06; // positive = outward (+X)
    let rKneeX = 0.46;
    let rAnkleX = -0.22;
    let rAnkleZ = 0;

    let jawTarget = 0;
    let blendSpeed = 8.5;

    switch (this.state) {
      case 'IDLE': {
        blendSpeed = 6.0;
        const breath = Math.sin(t * 1.45);
        pelvisY = 1.11 + breath * 0.008;
        spineRotX = 0.1 + breath * 0.015;
        spineRotZ = 0.025 + Math.sin(t * 0.7) * 0.02;
        chestRotX = 0.06 + breath * 0.02;
        headRotZ = this.headTiltTarget * 0.78 + 0.04;
        headRotX = -0.05 + breath * 0.015;

        lShoulderX = 0.12 + Math.sin(t * 0.9) * 0.025;
        rShoulderX = 0.08 - Math.sin(t * 0.9) * 0.025;
        lShoulderZ = -0.28;
        rShoulderZ = 0.25;
        lElbowX = -0.32;
        rElbowX = -0.22;

        lHipX = -0.29;
        lHipZ = -0.075;
        lKneeX = 0.56;
        lAnkleX = -0.26;

        rHipX = -0.24;
        rHipZ = 0.075;
        rKneeX = 0.48;
        rAnkleX = -0.24;
        jawTarget = 0.14;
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
        if (this.customPeekLean !== null) {
          pelvisX = -this.customPeekLean * 0.24;
          spineRotZ = this.customPeekLean * 0.58;
          chestRotZ = this.customPeekLean * 0.52;
          neckRotZ = this.customPeekLean * 0.26;
          headRotZ = -this.customPeekLean * 0.22;
        }

        lShoulderZ = -0.27;
        rShoulderZ = 0.27;
        lElbowX = -0.28;
        rElbowX = -0.24;
        lHipX = -0.28;
        lKneeX = 0.54;
        rHipX = -0.28;
        rKneeX = 0.54;
        jawTarget = 0.16;
        break;
      }

      case 'STARE': {
        // Freeze ENTIRE body pose (pelvis, spine, chest, arms, wrists, legs, ankles) while ONLY neck & head turn toward camera
        blendSpeed = this.frozenPose ? 18.0 : 10.5;
        const breath = Math.sin(t * 0.85) * 0.004;

        if (this.frozenPose) {
          pelvisX = this.frozenPose.pelvisX;
          pelvisY = this.frozenPose.pelvisY + breath;
          pelvisRotY = this.frozenPose.pelvisRotY;
          pelvisRotZ = this.frozenPose.pelvisRotZ;
          spineRotX = this.frozenPose.spineX;
          spineRotZ = this.frozenPose.spineZ;
          chestRotX = this.frozenPose.chestX;
          chestRotY = this.frozenPose.chestY;
          chestRotZ = this.frozenPose.chestZ;
          lShoulderX = this.frozenPose.lShX;
          lShoulderY = this.frozenPose.lShY;
          lShoulderZ = this.frozenPose.lShZ;
          lElbowX = this.frozenPose.lElbX;
          lWristX = this.frozenPose.lWrX;
          lWristZ = this.frozenPose.lWrZ;
          rShoulderX = this.frozenPose.rShX;
          rShoulderY = this.frozenPose.rShY;
          rShoulderZ = this.frozenPose.rShZ;
          rElbowX = this.frozenPose.rElbX;
          rWristX = this.frozenPose.rWrX;
          rWristZ = this.frozenPose.rWrZ;
          lHipX = this.frozenPose.lHipX;
          lHipY = this.frozenPose.lHipY;
          lHipZ = this.frozenPose.lHipZ;
          lKneeX = this.frozenPose.lKneeX;
          lAnkleX = this.frozenPose.lAnkleX;
          lAnkleZ = this.frozenPose.lAnkleZ;
          rHipX = this.frozenPose.rHipX;
          rHipY = this.frozenPose.rHipY;
          rHipZ = this.frozenPose.rHipZ;
          rKneeX = this.frozenPose.rKneeX;
          rAnkleX = this.frozenPose.rAnkleX;
          rAnkleZ = this.frozenPose.rAnkleZ;
        } else {
          pelvisY = 1.11 + breath;
          spineRotX = 0.06;
          if (this.customPeekLean !== null) {
            pelvisX = -this.customPeekLean * 0.25;
            spineRotZ = this.customPeekLean * 0.6;
            chestRotZ = this.customPeekLean * 0.52;
          }
          lShoulderZ = -0.29;
          rShoulderZ = 0.27;
          lElbowX = -0.34;
          rElbowX = -0.24;
          lHipX = -0.26;
          lHipZ = -0.08;
          lKneeX = 0.5;
          lAnkleX = -0.24;
          rHipX = -0.26;
          rHipZ = 0.08;
          rKneeX = 0.5;
          rAnkleX = -0.24;
        }

        // Rotate ONLY neck & head smoothly toward player without snapping torso or legs
        const nodPitch = this.customHeadPitch ?? 0;
        neckRotY = this.stareRelativeYaw * 0.62;
        headRotY = this.stareRelativeYaw * 0.38;
        neckRotX = -0.04 + this.stareRelativePitch * 0.45 + nodPitch * 0.45;
        headRotX = this.stareRelativePitch * 0.55 + nodPitch * 0.65;
        if (this.customHeadTilt !== null) {
          neckRotZ = this.customHeadTilt * 0.42;
          headRotZ = this.customHeadTilt * 0.65;
        } else if (this.customPeekLean !== null) {
          neckRotZ = this.customPeekLean * 0.22;
          headRotZ = -this.customPeekLean * 0.18;
        } else if (this.stateTime > 1.4 && Math.abs(nodPitch) < 0.02) {
          headRotZ = Math.sin((this.stateTime - 1.4) * 1.4) * 0.22;
        }

        jawTarget = this.customJawOverride !== null ? this.customJawOverride : 0.14;
        break;
      }

      case 'DANCE': {
        // Synced to the uploaded Dame Tu Cosita video/screenshot moves (~109 BPM):
        // Phrase A: Raised wavy arms at shoulder height (download_2.webp)
        // Phrase B: Sideways hip-thrust lean-back with palm-up trailing arm & camera-locked head (232023.png / download.webp)
        // Phrase C: High-knee step bounce with lowered arms (232008.png)
        blendSpeed = 8.0 + 8.5 * this.danceTempo;
        const prevDanceTime = this.danceTime;
        this.danceTime += clampedDt * this.danceTempo;
        const cycle = 8.8; // 16 beats
        const u = (this.danceTime % cycle) / cycle;

        if (Math.floor(this.danceTime / cycle) !== Math.floor(prevDanceTime / cycle)) {
          this.danceVariation = (this.danceVariation + 1) % 3;
        }

        const beat = this.danceTime * ((Math.PI * 2) / 0.55); // 1 cycle per beat
        const halfBeat = beat * 0.5;
        const quarterBeat = beat * 0.25;

        const wSide = smoothstep(0.24, 0.34, u) * (1 - smoothstep(0.62, 0.72, u));
        const wKnee = smoothstep(0.62, 0.72, u) * (1 - smoothstep(0.90, 0.98, u));
        const wHands = Math.max(0, 1 - wSide - wKnee);
        const sideSign = this.danceVariation === 1 ? -1 : 1;

        const bounce = 0.5 - 0.5 * Math.cos(beat);
        const weight = Math.sin(halfBeat);
        const leftLoad = 0.5 * (1 - weight);
        const rightLoad = 0.5 * (1 + weight);

        // Pelvis & torso: big sideways twist + hip-thrust lean-back in Phrase B, rhythmic sway in A & C
        const twistB = sideSign * (0.58 + Math.sin(beat) * 0.08);
        pelvisX = weight * (0.11 + wSide * 0.04);
        pelvisRotZ = -weight * (0.14 + wSide * 0.05) + Math.sin(beat) * 0.04;
        pelvisRotY = wHands * Math.cos(halfBeat) * 0.22 + wSide * twistB + wKnee * Math.cos(halfBeat) * 0.32;

        spineRotZ = weight * 0.1;
        chestRotZ = weight * 0.09;
        chestRotY = wHands * (-pelvisRotY * 0.85) + wSide * (-twistB * 0.18) + wKnee * (-pelvisRotY * 0.45);
        // Lean torso back slightly for the iconic hip-thrust curve (232023.png)
        spineRotX = wHands * (0.04 + bounce * 0.08) + wSide * (-0.14 + bounce * 0.08) + wKnee * (0.05 + bounce * 0.08);
        chestRotX = wHands * (0.04 + bounce * 0.07) + wSide * (-0.08 + bounce * 0.06) + wKnee * (0.04 + bounce * 0.07);

        // Counter-rotate neck & head so his grinning face ALWAYS locks toward the camera!
        const totalBodyYaw = pelvisRotY + chestRotY;
        neckRotY = -totalBodyYaw * 0.58;
        headRotY = -totalBodyYaw * 0.42 + wHands * Math.sin(quarterBeat) * 0.08;
        neckRotX = -0.04 - spineRotX * 0.45;
        neckRotZ = weight * 0.04;
        headRotX = -0.04 - chestRotX * 0.45 + bounce * 0.06;
        headRotZ = weight * 0.08 + Math.sin(halfBeat + 0.4) * 0.05;

        // Legs: Phrase A/B deep bent-knee groove, Phrase C high-knee alternating step (232008.png)
        const baseBend = 0.34 + bounce * 0.24 + wSide * 0.14;
        const stepOffL = Math.max(0, weight) * (0.14 + bounce * 0.08) + wKnee * Math.max(0, weight) * 0.48;
        const stepOffR = Math.max(0, -weight) * (0.14 + bounce * 0.08) + wKnee * Math.max(0, -weight) * 0.48;

        lHipX = -(baseBend + stepOffL);
        lHipZ = -0.15 - weight * 0.08;
        lHipY = -0.06 + weight * 0.08;
        lKneeX = baseBend * 2.0 + stepOffL * 1.95;
        lAnkleX = -(baseBend + stepOffL * 0.55);
        lAnkleZ = -(pelvisRotZ + lHipZ) * leftLoad;

        rHipX = -(baseBend + stepOffR);
        rHipZ = 0.15 - weight * 0.08;
        rHipY = 0.06 + weight * 0.08;
        rKneeX = baseBend * 2.0 + stepOffR * 1.95;
        rAnkleX = -(baseBend + stepOffR * 0.55);
        rAnkleZ = -(pelvisRotZ + rHipZ) * rightLoad;

        const stanceHipX = weight >= 0 ? rHipX : lHipX;
        const stanceKneeX = weight >= 0 ? rKneeX : lKneeX;
        const stanceHipZ = weight >= 0 ? rHipZ : lHipZ;
        const legDrop =
          0.62 * Math.cos(stanceHipX) + 0.63 * Math.cos(stanceHipX + stanceKneeX);
        pelvisY = 0.064 + legDrop * Math.cos(pelvisRotZ + stanceHipZ * 0.45);

        // Phrase A: Raised hands at shoulder/head height waving side-to-side (download_2.webp)
        const wave = Math.sin(beat);
        const aLShX = -0.82 + wave * 0.16;
        const aLShY = -0.22;
        const aLShZ = -0.68 - bounce * 0.12;
        const aLElbX = -1.28 - wave * 0.18;

        const aRShX = -0.82 - wave * 0.16;
        const aRShY = 0.22;
        const aRShZ = 0.68 + bounce * 0.12;
        const aRElbX = -1.28 + wave * 0.18;

        // Phrase B: Sideways hip-thrust with low 90-degree bent palm-up arm (232023.png / download.webp)
        const bLShX = 0.18 + Math.sin(beat) * 0.12;
        const bLShY = -0.18;
        const bLShZ = -0.44;
        const bLElbX = -1.28 + bounce * 0.14;

        const bRShX = 0.24 - Math.sin(beat) * 0.12;
        const bRShY = 0.22;
        const bRShZ = 0.42;
        const bRElbX = -0.92 + bounce * 0.14;

        // Phrase C: Arms dropped low outside hips during high-knee step (232008.png)
        const cLShX = 0.22 + weight * 0.18;
        const cLShY = -0.14;
        const cLShZ = -0.36;
        const cLElbX = -0.62 + bounce * 0.14;

        const cRShX = 0.22 - weight * 0.18;
        const cRShY = 0.14;
        const cRShZ = 0.36;
        const cRElbX = -0.62 + bounce * 0.14;

        lShoulderX = wHands * aLShX + wSide * bLShX + wKnee * cLShX;
        lShoulderY = wHands * aLShY + wSide * bLShY + wKnee * cLShY;
        lShoulderZ = wHands * aLShZ + wSide * bLShZ + wKnee * cLShZ;
        lElbowX = wHands * aLElbX + wSide * bLElbX + wKnee * cLElbX;
        lWristX = wHands * (Math.sin(beat + 0.5) * 0.26) + wSide * (-0.95) + wKnee * (-0.75);
        lWristZ = wHands * (Math.cos(halfBeat) * 0.22);

        rShoulderX = wHands * aRShX + wSide * bRShX + wKnee * cRShX;
        rShoulderY = wHands * aRShY + wSide * bRShY + wKnee * cRShY;
        rShoulderZ = wHands * aRShZ + wSide * bRShZ + wKnee * cRShZ;
        rElbowX = wHands * aRElbX + wSide * bRElbX + wKnee * cRElbX;
        rWristX = wHands * (-Math.sin(beat + 0.5) * 0.26) + wSide * (-0.95) + wKnee * (-0.75);
        rWristZ = wHands * (-Math.cos(halfBeat) * 0.22);

        // Open cheerful D-smile while dancing (teeth stay hidden at horrorMorph=0)
        jawTarget = 0.26 + bounce * 0.12;
        break;
      }

      case 'SNEAK': {
        blendSpeed = 9.5;
        const c = t * 3.1;
        const stride = Math.sin(c) + 0.24 * Math.sin(c * 2.0);
        const opp = Math.sin(c + Math.PI + 0.18) + 0.24 * Math.sin((c + Math.PI) * 2.0);

        pelvisY = 0.94 + Math.abs(Math.sin(c)) * 0.045;
        pelvisRotY = Math.cos(c) * 0.16;
        pelvisRotZ = Math.sin(c) * 0.075;

        spineRotX = 0.28;
        spineRotZ = Math.sin(c * 0.5) * 0.05;
        chestRotX = 0.24;
        chestRotY = -pelvisRotY * 0.68;
        neckRotX = -0.24;
        headRotX = -0.18;
        headRotZ = this.headTiltTarget * 0.9 + Math.sin(t * 0.7) * 0.06;

        // Long asymmetric bent arms outside knees & torso
        lShoulderX = 0.34 + opp * 0.26;
        rShoulderX = 0.44 + stride * 0.22;
        lShoulderZ = -0.36;
        rShoulderZ = 0.34;
        lElbowX = -0.52;
        rElbowX = -0.34;

        lHipX = -0.60 + stride * 0.44;
        lHipZ = -0.10;
        lKneeX = 1.02 + Math.max(0, -stride) * 0.35;
        lAnkleX = -0.38;

        rHipX = -0.60 + opp * 0.44;
        rHipZ = 0.10;
        rKneeX = 1.02 + Math.max(0, -opp) * 0.35;
        rAnkleX = -0.38;
        break;
      }

      case 'ALIEN_RUN':
      case 'CHASE': {
        const isChase = this.state === 'CHASE';
        blendSpeed = 20.0;
        // Support very fast cinematic charge speeds cleanly without joint-spinning distortion
        const speedFactor = THREE.MathUtils.clamp(
          this.moveSpeed <= 12
            ? this.moveSpeed / 4.6
            : 2.6 + (this.moveSpeed - 12) / 34,
          0.85,
          3.8
        );
        this.runPhase += clampedDt * (isChase ? 11.4 : 9.8) * speedFactor;
        const run = this.runPhase;

        // Asymmetric biologically unnatural stride rhythm
        const strideL = Math.sin(run) + 0.18 * Math.sin(run * 2.0);
        const strideR = Math.sin(run + Math.PI + 0.34) + 0.18 * Math.sin((run + 0.34) * 2.0);

        // Subtle torso bob & lateral weave
        const bob = Math.abs(Math.sin(run));
        pelvisY = (isChase ? 0.96 : 1.00) + bob * 0.095;
        pelvisRotY = Math.cos(run) * 0.26;
        pelvisRotZ = Math.sin(run) * 0.105;

        // Unusual forward-skewed alien lean, uneven shoulders, and counter-twisting torso
        spineRotX = isChase ? 0.36 : 0.27;
        spineRotZ = Math.sin(run * 0.5) * 0.125 - 0.04;
        chestRotX = isChase ? 0.24 : 0.19;
        chestRotY = -pelvisRotY * 0.78 + Math.sin(run * 0.5) * 0.16;
        chestRotZ = -pelvisRotZ * 0.52 + 0.09 + Math.sin(run * 0.5 + 0.6) * 0.06;

        // Slightly tilted, unsettling unstable head that stays directed toward the player
        neckRotX = -(spineRotX + chestRotX) * 0.72 + Math.sin(run * 1.5) * 0.05;
        neckRotY = -chestRotY * 0.78;
        neckRotZ = -(spineRotZ + chestRotZ) * 0.65 + 0.09;
        headRotX = -0.15 + Math.cos(run * 2.0) * 0.055;
        headRotY = -pelvisRotY * 0.24 + Math.sin(run * 0.5) * 0.06;
        headRotZ = -0.14 + Math.sin(run * 1.5 + 0.4) * 0.11;

        // Arms stay strictly OUTSIDE torso with bent elbows, asymmetric angles, and odd wrist/hand twists
        lShoulderX = -0.26 + strideR * 0.88;
        lShoulderY = -0.30;
        lShoulderZ = -0.52 - Math.abs(strideR) * 0.24;
        lElbowX = -1.12 + Math.sin(run + 0.6) * 0.36;
        lWristX = 0.24 + Math.sin(run * 1.5) * 0.26;
        lWristZ = -0.22 + Math.cos(run) * 0.18;

        rShoulderX = -0.44 + strideL * 0.78;
        rShoulderY = 0.32;
        rShoulderZ = 0.56 + Math.abs(strideL) * 0.24;
        rElbowX = -0.84 - Math.cos(run * 1.5) * 0.36;
        rWristX = -0.18 + Math.cos(run * 1.5 + 0.7) * 0.28;
        rWristZ = 0.26 - Math.sin(run) * 0.18;

        // Long irregular bent-knee strides, grounded feet, never crossing
        lHipX = -0.46 + strideL * 0.92;
        lHipZ = -0.11;
        lKneeX = 0.74 + Math.max(0, -strideL) * 0.90;
        lAnkleX = -0.26 - Math.max(0, strideL) * 0.12;

        rHipX = -0.46 + strideR * 0.94;
        rHipZ = 0.11;
        rKneeX = 0.74 + Math.max(0, -strideR) * 0.92;
        rAnkleX = -0.26 - Math.max(0, strideR) * 0.12;

        jawTarget = isChase ? 0.72 + Math.sin(run * 2) * 0.1 : 0.38 + Math.sin(run * 2) * 0.08;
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
    rig.leftArm.wrist.rotation.x = damp(rig.leftArm.wrist.rotation.x, lWristX, blendSpeed, clampedDt);
    rig.leftArm.wrist.rotation.z = damp(rig.leftArm.wrist.rotation.z, lWristZ, blendSpeed, clampedDt);

    rig.rightArm.shoulder.rotation.x = damp(rig.rightArm.shoulder.rotation.x, rShoulderX, blendSpeed, clampedDt);
    rig.rightArm.shoulder.rotation.y = damp(rig.rightArm.shoulder.rotation.y, rShoulderY, blendSpeed, clampedDt);
    rig.rightArm.shoulder.rotation.z = damp(rig.rightArm.shoulder.rotation.z, rShoulderZ, blendSpeed, clampedDt);
    rig.rightArm.elbow.rotation.x = damp(rig.rightArm.elbow.rotation.x, rElbowX, blendSpeed, clampedDt);
    rig.rightArm.wrist.rotation.x = damp(rig.rightArm.wrist.rotation.x, rWristX, blendSpeed, clampedDt);
    rig.rightArm.wrist.rotation.z = damp(rig.rightArm.wrist.rotation.z, rWristZ, blendSpeed, clampedDt);

    rig.leftLeg.hip.rotation.x = damp(rig.leftLeg.hip.rotation.x, lHipX, blendSpeed, clampedDt);
    rig.leftLeg.hip.rotation.y = damp(rig.leftLeg.hip.rotation.y, lHipY, blendSpeed, clampedDt);
    rig.leftLeg.hip.rotation.z = damp(rig.leftLeg.hip.rotation.z, lHipZ, blendSpeed, clampedDt);
    rig.leftLeg.knee.rotation.x = damp(rig.leftLeg.knee.rotation.x, lKneeX, blendSpeed, clampedDt);
    rig.leftLeg.ankle.rotation.x = damp(rig.leftLeg.ankle.rotation.x, lAnkleX, blendSpeed, clampedDt);
    rig.leftLeg.ankle.rotation.z = damp(rig.leftLeg.ankle.rotation.z, lAnkleZ, blendSpeed, clampedDt);

    rig.rightLeg.hip.rotation.x = damp(rig.rightLeg.hip.rotation.x, rHipX, blendSpeed, clampedDt);
    rig.rightLeg.hip.rotation.y = damp(rig.rightLeg.hip.rotation.y, rHipY, blendSpeed, clampedDt);
    rig.rightLeg.hip.rotation.z = damp(rig.rightLeg.hip.rotation.z, rHipZ, blendSpeed, clampedDt);
    rig.rightLeg.knee.rotation.x = damp(rig.rightLeg.knee.rotation.x, rKneeX, blendSpeed, clampedDt);
    rig.rightLeg.ankle.rotation.x = damp(rig.rightLeg.ankle.rotation.x, rAnkleX, blendSpeed, clampedDt);
    rig.rightLeg.ankle.rotation.z = damp(rig.rightLeg.ankle.rotation.z, rAnkleZ, blendSpeed, clampedDt);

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

          // Check distance to head/face so wrists/hands never occlude or clip the eyes/cheeks
          this.tmpChestLocal.copy(this.tmpPos);
          rig.head.worldToLocal(this.tmpChestLocal);
          const headDist = Math.hypot(
            this.tmpChestLocal.x,
            this.tmpChestLocal.y - 0.1,
            this.tmpChestLocal.z
          );
          if (headDist < 0.34) {
            violated = true;
          }
        }

        if (!violated) break;
        // Push shoulder abduction outward (negative Z for left, positive Z for right)
        arm.shoulder.rotation.z = THREE.MathUtils.clamp(
          arm.shoulder.rotation.z + side * 0.18,
          side === -1 ? -1.75 : 0.2,
          side === -1 ? -0.2 : 1.75
        );
        arm.shoulder.updateMatrixWorld(true);
      }
    }
  }
}
