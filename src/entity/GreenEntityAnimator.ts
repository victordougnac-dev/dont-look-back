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
  pelvisZ: number;
  pelvisRotY: number;
  pelvisRotZ: number;
  spineX: number;
  spineY: number;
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
  private danceTravelRange = 0.55;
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

  setDanceRange(range: number): void {
    this.danceTravelRange = THREE.MathUtils.clamp(range, 0, 2.2);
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
        pelvisZ: rig.pelvis.position.z,
        pelvisRotY: rig.pelvis.rotation.y,
        pelvisRotZ: rig.pelvis.rotation.z,
        spineX: rig.spine.rotation.x,
        spineY: rig.spine.rotation.y,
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
    let pelvisZ = 0;
    let pelvisRotX = 0;
    let pelvisRotY = 0;
    let pelvisRotZ = 0;
    let danceFingerSplay = 0;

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
        blendSpeed = 6.5;
        const breath = Math.sin(t * 1.5);
        const breathLag = Math.sin(t * 1.5 - 0.35);
        const sway = Math.sin(t * 0.75); // exact 2:1 harmonic with breathing
        pelvisX = sway * 0.018;
        pelvisRotZ = -sway * 0.025;
        spineRotX = 0.09 + breath * 0.016;
        spineRotZ = sway * 0.035;
        chestRotX = 0.05 + breathLag * 0.02;
        chestRotZ = sway * 0.025;
        headRotZ = this.headTiltTarget * 0.78 + sway * 0.04;
        headRotX = -0.05 + breathLag * 0.015;

        lShoulderX = 0.1 + breath * 0.022 + sway * 0.02;
        rShoulderX = 0.1 + breath * 0.022 - sway * 0.02;
        lShoulderZ = -0.28 - breath * 0.015;
        rShoulderZ = 0.27 + breath * 0.015;
        lElbowX = -0.32 - breathLag * 0.035;
        rElbowX = -0.26 - breathLag * 0.035;
        lWristX = breathLag * 0.04;
        rWristX = breathLag * 0.04;

        lHipX = -0.27 + sway * 0.025;
        lHipZ = -0.08;
        lKneeX = 0.54 - sway * 0.04;
        lAnkleX = -0.26 + sway * 0.015;

        rHipX = -0.27 - sway * 0.025;
        rHipZ = 0.08;
        rKneeX = 0.54 + sway * 0.04;
        rAnkleX = -0.26 - sway * 0.015;

        const legL = 0.57 * Math.cos(lHipX) + 0.54 * Math.cos(lHipX + lKneeX);
        const legR = 0.57 * Math.cos(rHipX) + 0.54 * Math.cos(rHipX + rKneeX);
        const domLeg = 0.5 * (legL + legR + Math.sqrt((legL - legR) * (legL - legR) + 0.001));
        pelvisY = 0.07 + domLeg * Math.cos(pelvisRotZ * 0.65) + breath * 0.005;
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
          pelvisZ = this.frozenPose.pelvisZ;
          pelvisRotY = this.frozenPose.pelvisRotY;
          pelvisRotZ = this.frozenPose.pelvisRotZ;
          spineRotX = this.frozenPose.spineX;
          spineRotY = this.frozenPose.spineY;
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

        // Rotate ONLY neck & head smoothly toward player (compensating for frozen sideways torso yaw)
        const nodPitch = this.customHeadPitch ?? 0;
        const bodyYawOffset = this.frozenPose
          ? this.frozenPose.pelvisRotY + this.frozenPose.spineY + this.frozenPose.chestY
          : 0;
        const localTargetYaw = THREE.MathUtils.clamp(
          this.stareRelativeYaw - bodyYawOffset,
          -1.65,
          1.65
        );
        neckRotY = THREE.MathUtils.clamp(localTargetYaw * 0.58, -0.95, 0.95);
        headRotY = THREE.MathUtils.clamp(localTargetYaw * 0.42, -0.7, 0.7);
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
        // Frame-accurate 120-frame / 8.0s OGC.gif choreography (533.3ms per beat):
        // - F00..F50 (0.00->3.40s): Left-profile hip-thrust groove in place (near leg lifts high, S-curve back arch, palms flat behind hips)
        // - F51..F59 (3.40->4.00s): Arms reach forward-splayed -> symmetric front hang pose (F57) -> right-profile pivot
        // - F60..F115 (4.00->7.64s): Right-profile hip-thrust groove (head drops profile F60..F96, lifts back to cam F97..F115)
        // - F116..F119 (7.64->8.00s): Return front sweep with open mouth & splayed fingers into F00 loop
        blendSpeed = 30.0 + 18.0 * this.danceTempo;
        const prevDanceTime = this.danceTime;
        this.danceTime += clampedDt * this.danceTempo;
        const cycle = 8.0;
        const u = (this.danceTime % cycle) / cycle;

        if (Math.floor(this.danceTime / cycle) !== Math.floor(prevDanceTime / cycle)) {
          this.danceVariation = (this.danceVariation + 1) % 3;
        }

        const beatPhase = this.danceTime / 0.5333;
        const beat = beatPhase * Math.PI * 2;
        const beatIdx = Math.floor(beatPhase) % 15;
        const tuck = Math.pow(0.5 + 0.5 * Math.cos(beat), 1.45);
        const thrust = Math.pow(0.5 - 0.5 * Math.cos(beat), 1.2);

        // 0 = facing screen-LEFT (F00..F50), 1 = facing screen-RIGHT (F60..F115)
        const rightFacing = smoothstep(0.425, 0.5, u) * (1 - smoothstep(0.952, 1.0, u));
        const bodyYaw = THREE.MathUtils.lerp(-0.98, 0.98, rightFacing);

        // Big chest-high arm reach sweeps (F51..F55 & F116..F119) + dead-front open-palm hang (F57)
        const reachA = Math.sin(Math.PI * smoothstep(0.412, 0.472, u));
        const reachB = Math.sin(Math.PI * smoothstep(0.942, 1.0, u));
        const sweepArm = Math.min(1, reachA + reachB);
        const hangFront = Math.sin(Math.PI * smoothstep(0.456, 0.504, u));
        const turnBlend = Math.min(1, sweepArm + hangFront);
        danceFingerSplay = Math.min(1, sweepArm + hangFront * 0.95);

        const grooveWeight = Math.max(0, 1 - turnBlend);
        const hipPush = (0.24 * thrust - 0.04 * tuck) * grooveWeight;
        const swayX = this.danceTravelRange > 0 ? Math.sin(u * Math.PI * 2) * this.danceTravelRange : 0;

        pelvisRotY = bodyYaw * 0.88;
        chestRotY = bodyYaw * 0.12;
        pelvisX = Math.sin(bodyYaw) * hipPush + swayX;
        pelvisZ = Math.cos(bodyYaw) * hipPush;
        const sCurvePelvis = 0.16 * thrust * grooveWeight;
        pelvisRotX = sCurvePelvis;
        pelvisRotZ = Math.sin(beat * 0.5) * 0.04 * grooveWeight;

        // S-curve back arch during every forward hip thrust (F04, F12, F20, F68...)
        spineRotX = (0.04 * tuck - 0.44 * thrust) * grooveWeight + 0.16 * sweepArm;
        chestRotX = (0.02 * tuck - 0.28 * thrust) * grooveWeight + 0.10 * sweepArm;
        spineRotZ = 0;
        chestRotZ = 0;

        // Head gaze: F00..F50 looks directly at camera; F60..F96 drops into profile; F97..F115 lifts back to camera
        const lookDownRight =
          smoothstep(0.495, 0.535, u) * (1 - smoothstep(0.81, 0.875, u));
        const slowdownBias = this.danceTempo < 0.72 ? 0.55 : 0;
        const camLock = Math.max(0.22, 1 - Math.max(lookDownRight * 0.82, slowdownBias));

        neckRotY = -bodyYaw * 0.56 * camLock;
        headRotY = -bodyYaw * 0.44 * camLock;
        neckRotX = (-spineRotX * 0.46 + lookDownRight * 0.24 - 0.04 * sweepArm) * (1 - hangFront);
        headRotX = (-chestRotX * 0.42 + lookDownRight * 0.28 - (1 - lookDownRight) * 0.05) * (1 - hangFront);
        neckRotZ = rightFacing * 0.04 * (1 - lookDownRight) * (1 - hangFront);
        headRotZ = ((rightFacing ? 0.08 : -0.06) * (1 - lookDownRight) + thrust * 0.04) * (1 - hangFront);

        // Camera-side (near) leg ALWAYS lifts high in front (rightLeg when facing left, leftLeg when facing right!)
        const leadHipX =
          (-0.56 - 0.78 * tuck - 0.08 * thrust) * grooveWeight - sCurvePelvis - 0.28 * sweepArm - 0.24 * hangFront;
        const leadKneeX =
          (0.96 + 0.90 * tuck + 0.20 * thrust) * grooveWeight + 0.52 * sweepArm + 0.48 * hangFront;
        const leadAnkleX =
          (-0.40 - 0.12 * tuck - 0.12 * thrust) * grooveWeight - 0.22 * sweepArm - 0.24 * hangFront;

        const trailHipX =
          (-0.20 + 0.36 * thrust) * grooveWeight - sCurvePelvis - 0.24 * sweepArm - 0.24 * hangFront;
        const trailKneeX =
          (0.42 + 0.36 * thrust) * grooveWeight + 0.46 * sweepArm + 0.48 * hangFront;
        const trailAnkleX =
          (-0.22 - 0.60 * thrust) * grooveWeight - 0.20 * sweepArm - 0.24 * hangFront;

        rHipX = THREE.MathUtils.lerp(leadHipX, trailHipX, rightFacing);
        rKneeX = THREE.MathUtils.lerp(leadKneeX, trailKneeX, rightFacing);
        rAnkleX = THREE.MathUtils.lerp(leadAnkleX, trailAnkleX, rightFacing);
        rHipZ = 0.11 + 0.05 * hangFront;
        rHipY = 0.06;

        lHipX = THREE.MathUtils.lerp(trailHipX, leadHipX, rightFacing);
        lKneeX = THREE.MathUtils.lerp(trailKneeX, leadKneeX, rightFacing);
        lAnkleX = THREE.MathUtils.lerp(trailAnkleX, leadAnkleX, rightFacing);
        lHipZ = -0.11 - 0.05 * hangFront;
        lHipY = -0.06;

        const legReachL = 0.57 * Math.cos(lHipX) + 0.54 * Math.cos(lHipX + lKneeX);
        const legReachR = 0.57 * Math.cos(rHipX) + 0.54 * Math.cos(rHipX + rKneeX);
        const stanceReach =
          0.5 * (legReachL + legReachR + Math.sqrt((legReachL - legReachR) * (legReachL - legReachR) + 0.0016));
        pelvisY = 0.05 + stanceReach * Math.cos(pelvisRotZ * 0.7);

        // Signature arms — computed in WORLD pitch and converted to chest-local so torso arch NEVER cancels arm swing:
        // - Groove tuck (F00): arms pull vertical alongside ribs/hips (+0.05 rad world, elbow -0.28)
        // - Groove thrust (F04): arms whip far back behind butt (+0.86 rad world -> +1.42 chest-local!), palms flat up
        // - Turnaround reach (F51..F55, F116..F119): both arms swing up to chest/face height (-1.52 rad world!)
        // - Dead-front pose (F57): arms hang cleanly wide-beside hips with splayed open palms
        const chestWorldPitch = pelvisRotX + spineRotX + chestRotX;
        const grooveWorldArmX = THREE.MathUtils.lerp(0.05, 0.86, thrust);
        const armAsym = Math.sin(beat) * 0.14;
        const lBackShX = grooveWorldArmX + armAsym - chestWorldPitch;
        const rBackShX = grooveWorldArmX - armAsym - chestWorldPitch;
        const backElbX = THREE.MathUtils.lerp(-0.28, -0.14, thrust);
        const backWrX = THREE.MathUtils.lerp(0.68, 1.34, thrust);

        const reachStagger = Math.sin(u * Math.PI * 24) * 0.16;
        const lFrontShX = -1.52 - reachStagger - chestWorldPitch;
        const rFrontShX = -1.52 + reachStagger - chestWorldPitch;
        const frontElbX = -0.58;
        const frontWrX = -0.18;

        const hangShX = 0.06 - chestWorldPitch * 0.35;
        const hangElbX = -0.14;
        const hangWrX = 0.06;

        const wG = grooveWeight;
        const wR = sweepArm;
        const wH = hangFront;
        const wNorm = Math.max(0.001, wG + wR + wH);

        lShoulderX = (lBackShX * wG + lFrontShX * wR + hangShX * wH) / wNorm;
        lShoulderY = (-0.16 * wG + 0.34 * wR - 0.06 * wH) / wNorm;
        lShoulderZ = ((-0.24 - 0.16 * thrust) * wG - 0.48 * wR - 0.32 * wH) / wNorm;
        lElbowX = (backElbX * wG + frontElbX * wR + hangElbX * wH) / wNorm;
        lWristX = (backWrX * wG + frontWrX * wR + hangWrX * wH) / wNorm;
        lWristZ = (-0.08 * wG - 0.22 * wR - 0.06 * wH) / wNorm;

        rShoulderX = (rBackShX * wG + rFrontShX * wR + hangShX * wH) / wNorm;
        rShoulderY = (0.16 * wG - 0.34 * wR + 0.06 * wH) / wNorm;
        rShoulderZ = ((0.24 + 0.16 * thrust) * wG + 0.48 * wR + 0.32 * wH) / wNorm;
        rElbowX = (backElbX * wG + frontElbX * wR + hangElbX * wH) / wNorm;
        rWristX = (backWrX * wG + frontWrX * wR + hangWrX * wH) / wNorm;
        rWristZ = (0.08 * wG + 0.22 * wR + 0.06 * wH) / wNorm;

        // Singing mouth opens on alternating beats & reach sweep, then closes to calm smile on F57 front hang
        const singingBeat =
          beatIdx === 1 ||
          beatIdx === 2 ||
          beatIdx === 4 ||
          beatIdx === 5 ||
          beatIdx === 7 ||
          beatIdx === 13 ||
          beatIdx === 14;
        jawTarget = hangFront > 0.45 ? 0.04 : sweepArm > 0.35 ? 0.56 : singingBeat ? 0.52 : 0.04;
        break;
      }

      case 'SNEAK': {
        blendSpeed = 10.0;
        const c = t * 3.1;
        const strideL = Math.sin(c) + 0.16 * Math.sin(c * 2.0);
        const strideR = Math.sin(c + Math.PI) + 0.16 * Math.sin((c + Math.PI) * 2.0);
        const followL = Math.sin(c - 0.35);
        const followR = Math.sin(c + Math.PI - 0.35);
        const bounce = 0.5 - 0.5 * Math.cos(c * 2.0);

        pelvisRotY = Math.cos(c) * 0.14;
        pelvisRotZ = Math.sin(c) * 0.065;

        spineRotX = 0.27 + bounce * 0.03;
        spineRotZ = -Math.sin(c) * 0.05;
        chestRotX = 0.22 + bounce * 0.03;
        chestRotY = -pelvisRotY * 0.72;
        neckRotX = -(spineRotX + chestRotX) * 0.5;
        neckRotY = -chestRotY * 0.5;
        headRotX = -0.16;
        headRotY = -pelvisRotY * 0.3;
        headRotZ = this.headTiltTarget * 0.85;

        // Contralateral low stalking arms synced cleanly to legs
        lShoulderX = 0.32 + strideR * 0.26;
        lShoulderZ = -0.35 - bounce * 0.03;
        lElbowX = -0.52 + followR * 0.12;
        lWristX = followR * 0.12;

        rShoulderX = 0.38 + strideL * 0.24;
        rShoulderZ = 0.34 + bounce * 0.03;
        rElbowX = -0.4 + followL * 0.12;
        rWristX = followL * 0.12;

        lHipX = -0.56 + strideL * 0.42;
        lHipZ = -0.1;
        lKneeX = 0.96 + Math.max(0, -strideL) * 0.34;
        lAnkleX = -0.38;

        rHipX = -0.56 + strideR * 0.42;
        rHipZ = 0.1;
        rKneeX = 0.96 + Math.max(0, -strideR) * 0.34;
        rAnkleX = -0.38;

        const legL = 0.57 * Math.cos(lHipX) + 0.54 * Math.cos(lHipX + lKneeX);
        const legR = 0.57 * Math.cos(rHipX) + 0.54 * Math.cos(rHipX + rKneeX);
        const domLeg = 0.5 * (legL + legR + Math.sqrt((legL - legR) * (legL - legR) + 0.0014));
        pelvisY = 0.07 + domLeg * Math.cos(pelvisRotZ * 0.65);
        break;
      }

      case 'ALIEN_RUN':
      case 'CHASE': {
        const isChase = this.state === 'CHASE';
        blendSpeed = 20.0;
        const speedFactor = THREE.MathUtils.clamp(
          this.moveSpeed <= 12
            ? this.moveSpeed / 4.6
            : 2.6 + (this.moveSpeed - 12) / 34,
          0.85,
          3.8
        );
        this.runPhase += clampedDt * (isChase ? 11.4 : 9.8) * speedFactor;
        const run = this.runPhase;

        // Unified fundamental stride cycle with clean follow-through (no conflicting 0.5x/1.5x drift!)
        const strideL = Math.sin(run) + 0.15 * Math.sin(run * 2.0);
        const strideR = Math.sin(run + Math.PI) + 0.15 * Math.sin((run + Math.PI) * 2.0);
        const armFollowL = Math.sin(run + Math.PI - 0.38);
        const armFollowR = Math.sin(run - 0.38);
        const wristFollowL = Math.sin(run + Math.PI - 0.72);
        const wristFollowR = Math.sin(run - 0.72);
        const bounce = 0.5 - 0.5 * Math.cos(run * 2.0);

        pelvisX = Math.sin(run) * 0.04;
        pelvisRotY = Math.cos(run) * 0.28;
        pelvisRotZ = Math.sin(run) * 0.095;

        // Cohesive forward predator lean + exact counter-twist in spine/chest
        spineRotX = (isChase ? 0.34 : 0.25) + bounce * 0.05;
        spineRotZ = -Math.sin(run) * 0.06 - 0.025;
        chestRotX = (isChase ? 0.22 : 0.17) + bounce * 0.04;
        chestRotY = -pelvisRotY * 0.82;
        chestRotZ = -pelvisRotZ * 0.45 + 0.05;

        // Neck & head stabilize predator gaze smoothly forward toward target
        neckRotX = -(spineRotX + chestRotX) * 0.74;
        neckRotY = -chestRotY * 0.75;
        neckRotZ = -(spineRotZ + chestRotZ) * 0.65 + 0.06;
        headRotX = -0.14 + bounce * 0.04;
        headRotY = -pelvisRotY * 0.24;
        headRotZ = -0.09 - Math.sin(run - 0.25) * 0.06;

        // Contralateral arms locked to opposite legs with smooth elbow/wrist whip
        lShoulderX = -0.3 + strideR * 0.86;
        lShoulderY = -0.26;
        lShoulderZ = -0.52 - Math.max(0, strideR) * 0.18;
        lElbowX = -1.1 + armFollowL * 0.34;
        lWristX = 0.18 + wristFollowL * 0.22;
        lWristZ = -0.18 + Math.cos(run) * 0.12;

        rShoulderX = -0.4 + strideL * 0.82;
        rShoulderY = 0.28;
        rShoulderZ = 0.56 + Math.max(0, strideL) * 0.18;
        rElbowX = -0.9 + armFollowR * 0.34;
        rWristX = -0.12 + wristFollowR * 0.22;
        rWristZ = 0.2 - Math.cos(run) * 0.12;

        // Long predatory strides with grounded stance reach
        lHipX = -0.44 + strideL * 0.88;
        lHipZ = -0.11;
        lKneeX = 0.72 + Math.max(0, -strideL) * 0.84;
        lAnkleX = -0.26 - Math.max(0, strideL) * 0.12;

        rHipX = -0.44 + strideR * 0.88;
        rHipZ = 0.11;
        rKneeX = 0.72 + Math.max(0, -strideR) * 0.84;
        rAnkleX = -0.26 - Math.max(0, strideR) * 0.12;

        const legL = 0.57 * Math.cos(lHipX) + 0.54 * Math.cos(lHipX + lKneeX);
        const legR = 0.57 * Math.cos(rHipX) + 0.54 * Math.cos(rHipX + rKneeX);
        const domLeg = 0.5 * (legL + legR + Math.sqrt((legL - legR) * (legL - legR) + 0.0018));
        pelvisY = 0.07 + domLeg * Math.cos(pelvisRotZ * 0.65) + bounce * 0.055;

        jawTarget = isChase ? 0.72 + bounce * 0.14 : 0.38 + bounce * 0.1;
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
    rig.pelvis.position.z = damp(rig.pelvis.position.z, pelvisZ, blendSpeed, clampedDt);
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

    // Subtle curled alien fingers synchronized smoothly (opening wide during turnaround sweeps)
    const fingerBaseCurl =
      this.state === 'ALIEN_RUN' || this.state === 'CHASE'
        ? 0.34
        : this.state === 'DANCE'
          ? THREE.MathUtils.lerp(0.18, -0.14, danceFingerSplay)
          : 0.14;
    for (let i = 0; i < rig.leftArm.fingers.length; i++) {
      rig.leftArm.fingers[i].rotation.x = fingerBaseCurl + Math.sin(t * 2.4 + i * 0.45) * 0.08;
    }
    for (let i = 0; i < rig.rightArm.fingers.length; i++) {
      rig.rightArm.fingers[i].rotation.x = fingerBaseCurl + Math.sin(t * 2.4 + i * 0.45 + 0.3) * 0.08;
    }

    // Enforce smooth proportional torso/hip clearance so arms never pop or clip
    this.enforceBodyClearance();

    this.jawOpen = damp(
      this.jawOpen,
      jawTarget,
      this.state === 'JUMPSCARE' ? 22 : this.customJawOverride !== null ? 4.2 : 10,
      clampedDt
    );
    this.model.setJawOpen(this.jawOpen);
    this.model.updateEyeGaze(eyeTargetWorldPos);
    this.model.updateShadowVoid(clampedDt);
  }

  /**
   * Smooth proportional joint-space clearance solver (no discrete step snaps).
   */
  private enforceBodyClearance(): void {
    const rig = this.model.rig;
    rig.root.updateMatrixWorld(true);

    const arms: [typeof rig.leftArm, -1 | 1][] = [
      [rig.leftArm, -1],
      [rig.rightArm, 1],
    ];

    for (const [arm, side] of arms) {
      for (let iter = 0; iter < 3; iter++) {
        let maxDeficit = 0;
        const checkpoints = [arm.elbow, arm.wrist];

        for (const joint of checkpoints) {
          joint.getWorldPosition(this.tmpPos);

          this.tmpChestLocal.copy(this.tmpPos);
          rig.chest.worldToLocal(this.tmpChestLocal);
          if (this.tmpChestLocal.y > -0.35 && this.tmpChestLocal.y < 0.32) {
            const radial = Math.hypot(this.tmpChestLocal.x, this.tmpChestLocal.z);
            const minClear = 0.2;
            if (radial < minClear) {
              maxDeficit = Math.max(maxDeficit, minClear - radial);
            }
            if (this.tmpChestLocal.x * side < 0.04) {
              maxDeficit = Math.max(maxDeficit, 0.04 - this.tmpChestLocal.x * side);
            }
          }

          this.tmpPelvisLocal.copy(this.tmpPos);
          rig.pelvis.worldToLocal(this.tmpPelvisLocal);
          if (this.tmpPelvisLocal.y > -0.25 && this.tmpPelvisLocal.y < 0.35) {
            const radial = Math.hypot(this.tmpPelvisLocal.x, this.tmpPelvisLocal.z);
            const minClear = 0.18;
            if (radial < minClear) {
              maxDeficit = Math.max(maxDeficit, minClear - radial);
            }
          }

          this.tmpChestLocal.copy(this.tmpPos);
          rig.head.worldToLocal(this.tmpChestLocal);
          const headDist = Math.hypot(
            this.tmpChestLocal.x,
            this.tmpChestLocal.y - 0.1,
            this.tmpChestLocal.z
          );
          if (headDist < 0.33) {
            maxDeficit = Math.max(maxDeficit, 0.33 - headDist);
          }
        }

        if (maxDeficit <= 0.002) break;
        const push = THREE.MathUtils.clamp(maxDeficit * 1.15, 0.015, 0.14);
        arm.shoulder.rotation.z = THREE.MathUtils.clamp(
          arm.shoulder.rotation.z + side * push,
          side === -1 ? -1.75 : 0.2,
          side === -1 ? -0.2 : 1.75
        );
        arm.shoulder.updateMatrixWorld(true);
      }
    }
  }
}
