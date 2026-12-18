import * as THREE from 'three';
import { EntityAnimState } from '../types';
import { GreenEntityModel } from './GreenEntityModel';

function damp(current: number, target: number, lambda: number, dt: number): number {
  return THREE.MathUtils.lerp(current, target, 1 - Math.exp(-lambda * dt));
}

export class GreenEntityAnimator {
  private model: GreenEntityModel;
  private state: EntityAnimState = 'IDLE';
  private time = 0;
  private stateTime = 0;
  private jawOpen = 0;
  private headTiltTimer = 1.5;
  private headTiltTarget = 0;

  // Exposed so Scare/Disappear callers know when a one-shot animation completed
  disappearProgress = 0; // 0..1
  scareDuration = 1.15;

  constructor(model: GreenEntityModel) {
    this.model = model;
  }

  getState(): EntityAnimState {
    return this.state;
  }

  setState(next: EntityAnimState): void {
    if (this.state === next) return;
    this.state = next;
    this.stateTime = 0;
    if (next === 'DISAPPEAR') {
      this.disappearProgress = 0;
    }
    if (next !== 'DISAPPEAR') {
      this.model.setOpacity(1);
    }
  }

  resetDisappear(): void {
    this.disappearProgress = 0;
    this.model.setOpacity(1);
  }

  update(dt: number, eyeTargetWorldPos: THREE.Vector3 | null): void {
    const clampedDt = Math.min(dt, 0.05);
    this.time += clampedDt;
    this.stateTime += clampedDt;

    const rig = this.model.rig;
    const t = this.time;

    // Occasional eerie head tilt timer for IDLE / SNEAK
    this.headTiltTimer -= clampedDt;
    if (this.headTiltTimer <= 0) {
      if (Math.abs(this.headTiltTarget) > 0.05) {
        this.headTiltTarget = 0;
        this.headTiltTimer = 2.2 + ((Math.sin(t * 7.3) * 0.5 + 0.5) * 2.4);
      } else {
        const dir = Math.sin(t * 13.7) >= 0 ? 1 : -1;
        this.headTiltTarget = dir * (0.28 + (Math.cos(t * 5.1) * 0.5 + 0.5) * 0.18);
        this.headTiltTimer = 0.9 + ((Math.cos(t * 3.7) * 0.5 + 0.5) * 1.1);
      }
    }

    // Target pose variables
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

    let neckRotX = -0.05;
    let neckRotY = 0;
    let neckRotZ = 0;

    let headRotX = 0;
    let headRotY = 0;
    let headRotZ = 0;

    let lShoulderX = 0.08;
    let lShoulderY = 0;
    let lShoulderZ = 0.1;
    let lElbowX = -0.18;

    let rShoulderX = 0.08;
    let rShoulderY = 0;
    let rShoulderZ = -0.1;
    let rElbowX = -0.18;

    let lHipX = -0.22;
    let lHipZ = 0.04;
    let lKneeX = 0.42;
    let lAnkleX = -0.2;

    let rHipX = -0.22;
    let rHipZ = -0.04;
    let rKneeX = 0.42;
    let rAnkleX = -0.2;

    let jawTarget = 0;
    let blendSpeed = 8.5;

    switch (this.state) {
      case 'IDLE': {
        blendSpeed = 6.0;
        const breath = Math.sin(t * 1.45);
        pelvisY = 1.11 + breath * 0.008;
        spineRotX = 0.08 + breath * 0.015;
        chestRotX = 0.05 + breath * 0.02;
        headRotZ = this.headTiltTarget;
        headRotX = -0.06 + breath * 0.015;

        // Slight creepy bent-knee stance, arms hanging very low
        lShoulderX = 0.12 + Math.sin(t * 0.9) * 0.02;
        rShoulderX = 0.12 - Math.sin(t * 0.9) * 0.02;
        lShoulderZ = 0.12;
        rShoulderZ = -0.12;
        lElbowX = -0.22;
        rElbowX = -0.25;

        lHipX = -0.28;
        lKneeX = 0.54;
        lAnkleX = -0.26;
        rHipX = -0.24;
        rKneeX = 0.48;
        rAnkleX = -0.24;
        break;
      }

      case 'SNEAK': {
        blendSpeed = 9.0;
        // Uneven, wrong-feeling slow stalk cadence
        const c = t * 3.1;
        const stride = Math.sin(c) + 0.22 * Math.sin(c * 2.0);
        const opp = Math.sin(c + Math.PI) + 0.22 * Math.sin((c + Math.PI) * 2.0);

        pelvisY = 0.96 + Math.abs(Math.sin(c)) * 0.04;
        pelvisRotY = Math.cos(c) * 0.14;
        pelvisRotZ = Math.sin(c) * 0.06;

        // Deep creepy forward hunch, long arms dangling toward floor
        spineRotX = 0.26;
        chestRotX = 0.22;
        chestRotY = -pelvisRotY * 0.6;
        neckRotX = -0.22;
        headRotX = -0.18;
        headRotZ = this.headTiltTarget * 0.85;

        lShoulderX = 0.42 + opp * 0.22;
        rShoulderX = 0.42 + stride * 0.22;
        lShoulderZ = 0.15;
        rShoulderZ = -0.15;
        lElbowX = -0.18;
        rElbowX = -0.22;

        // Bent-knee sneak stride
        lHipX = -0.58 + stride * 0.42;
        lKneeX = 0.98 + Math.max(0, -stride) * 0.35;
        lAnkleX = -0.38;

        rHipX = -0.58 + opp * 0.42;
        rKneeX = 0.98 + Math.max(0, -opp) * 0.35;
        rAnkleX = -0.38;
        break;
      }

      case 'DANCE': {
        blendSpeed = 10.0;
        // Reference-inspired uncanny crooked dance silhouette: off-beat & eerie
        const beat = t * 4.4;
        const off = t * 2.65;
        const twitch = Math.sin(t * 11.3) * 0.04;

        pelvisY = 1.02 + Math.sin(beat * 2) * 0.07;
        pelvisRotY = Math.sin(off) * 0.35;
        pelvisRotZ = Math.cos(beat) * 0.14;

        spineRotX = 0.04 + Math.sin(off * 1.5) * 0.1;
        spineRotZ = -Math.cos(beat) * 0.18;
        chestRotY = -Math.sin(off) * 0.28;
        chestRotZ = Math.sin(beat * 0.5) * 0.14;

        // Cocked head, smiling wide, eerie rhythm
        headRotZ = 0.34 * Math.sin(off * 0.9) + twitch;
        headRotY = Math.sin(beat * 0.5) * 0.2;
        headRotX = -0.1 + Math.sin(beat) * 0.08;

        // Asymmetrical iconic crooked dance arms (like reference image!)
        rShoulderX = -1.25 + Math.sin(beat) * 0.28;
        rShoulderZ = -0.58 + Math.cos(off) * 0.18;
        rElbowX = -1.15 + Math.sin(beat * 1.5) * 0.25;

        lShoulderX = 0.45 + Math.cos(beat) * 0.35;
        lShoulderZ = 0.48 + Math.sin(off) * 0.22;
        lElbowX = -0.62 - Math.cos(beat) * 0.25;

        // Bent-knee alternating prance
        const stepL = Math.max(0, Math.sin(beat));
        const stepR = Math.max(0, -Math.sin(beat));
        lHipX = -0.35 - stepL * 0.52;
        lHipZ = 0.12;
        lKneeX = 0.68 + stepL * 0.65;
        lAnkleX = -0.25;

        rHipX = -0.35 - stepR * 0.52;
        rHipZ = -0.12;
        rKneeX = 0.68 + stepR * 0.65;
        rAnkleX = -0.25;

        jawTarget = 0.12 + Math.max(0, Math.sin(off)) * 0.14;
        break;
      }

      case 'SPRINT': {
        blendSpeed = 14.5; // Snap quickly from stillness into running!
        const run = t * 9.8;
        const asym = Math.sin(run * 0.5) * 0.12;
        const strideL = Math.sin(run);
        const strideR = Math.sin(run + Math.PI + 0.18); // slightly irregular stride

        pelvisY = 1.04 + Math.abs(Math.sin(run)) * 0.09;
        pelvisRotY = Math.cos(run) * 0.24;
        pelvisRotZ = Math.sin(run) * 0.08;

        spineRotX = 0.24;
        chestRotX = 0.18;
        chestRotY = -pelvisRotY * 0.75 + asym;

        // Head remains unnaturally stable while body thrashes below!
        neckRotX = -0.26;
        neckRotY = -chestRotY * 0.7;
        headRotX = -0.14;
        headRotY = -pelvisRotY * 0.25;
        headRotZ = -pelvisRotZ * 0.6;

        // Asymmetrical pumping/flailing long arms
        lShoulderX = 0.1 + strideR * 0.95;
        lShoulderZ = 0.28 + Math.abs(strideR) * 0.14;
        lElbowX = -0.85 + Math.sin(run) * 0.3;

        rShoulderX = -0.15 + strideL * 0.85;
        rShoulderZ = -0.38 - Math.abs(strideL) * 0.18;
        rElbowX = -0.45 - Math.cos(run) * 0.35;

        // Long irregular strides
        lHipX = -0.38 + strideL * 0.85;
        lKneeX = 0.65 + Math.max(0, -strideL) * 0.85;
        lAnkleX = -0.22;

        rHipX = -0.38 + strideR * 0.88;
        rKneeX = 0.65 + Math.max(0, -strideR) * 0.88;
        rAnkleX = -0.22;

        jawTarget = 0.38 + Math.sin(run * 2) * 0.08;
        break;
      }

      case 'DISAPPEAR': {
        blendSpeed = 12.0;
        const fadeDuration = 0.65;
        this.disappearProgress = THREE.MathUtils.clamp(
          this.stateTime / fadeDuration,
          0,
          1
        );
        const ease = this.disappearProgress * this.disappearProgress;

        // Recoils/sinks back into darkness with unnatural head cock
        pelvisY = 1.11 - ease * 0.34;
        spineRotX = 0.12 + ease * 0.25;
        headRotZ = 0.42;
        headRotX = -0.15;
        lShoulderZ = 0.25 + ease * 0.3;
        rShoulderZ = -0.25 - ease * 0.3;
        lHipX = -0.35 - ease * 0.4;
        rHipX = -0.35 - ease * 0.4;
        lKneeX = 0.68 + ease * 0.65;
        rKneeX = 0.68 + ease * 0.65;

        this.model.setOpacity(1 - ease);
        break;
      }

      case 'SCARE': {
        blendSpeed = 20.0;
        // Lunges forward, wide gaping jaw, clawing arms, shivering face
        const jitter = Math.sin(t * 48) * 0.045;
        const jitterY = Math.cos(t * 41) * 0.035;

        pelvisY = 1.16;
        spineRotX = 0.14;
        chestRotX = 0.12;
        neckRotX = -0.15;
        headRotX = -0.08 + jitterY;
        headRotY = jitter * 0.6;
        headRotZ = 0.12 + jitter;

        lShoulderX = -0.95 + jitter;
        lShoulderZ = 0.42;
        lElbowX = -0.65;

        rShoulderX = -1.05 - jitter;
        rShoulderZ = -0.42;
        rElbowX = -0.58;

        lHipX = -0.25;
        lKneeX = 0.45;
        rHipX = -0.25;
        rKneeX = 0.45;

        jawTarget = 1.0;
        break;
      }
    }

    // Smoothly damp all joint transforms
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

    rig.leftArm.shoulder.rotation.x = damp(
      rig.leftArm.shoulder.rotation.x,
      lShoulderX,
      blendSpeed,
      clampedDt
    );
    rig.leftArm.shoulder.rotation.y = damp(
      rig.leftArm.shoulder.rotation.y,
      lShoulderY,
      blendSpeed,
      clampedDt
    );
    rig.leftArm.shoulder.rotation.z = damp(
      rig.leftArm.shoulder.rotation.z,
      lShoulderZ,
      blendSpeed,
      clampedDt
    );
    rig.leftArm.elbow.rotation.x = damp(
      rig.leftArm.elbow.rotation.x,
      lElbowX,
      blendSpeed,
      clampedDt
    );

    rig.rightArm.shoulder.rotation.x = damp(
      rig.rightArm.shoulder.rotation.x,
      rShoulderX,
      blendSpeed,
      clampedDt
    );
    rig.rightArm.shoulder.rotation.y = damp(
      rig.rightArm.shoulder.rotation.y,
      rShoulderY,
      blendSpeed,
      clampedDt
    );
    rig.rightArm.shoulder.rotation.z = damp(
      rig.rightArm.shoulder.rotation.z,
      rShoulderZ,
      blendSpeed,
      clampedDt
    );
    rig.rightArm.elbow.rotation.x = damp(
      rig.rightArm.elbow.rotation.x,
      rElbowX,
      blendSpeed,
      clampedDt
    );

    rig.leftLeg.hip.rotation.x = damp(rig.leftLeg.hip.rotation.x, lHipX, blendSpeed, clampedDt);
    rig.leftLeg.hip.rotation.z = damp(rig.leftLeg.hip.rotation.z, lHipZ, blendSpeed, clampedDt);
    rig.leftLeg.knee.rotation.x = damp(rig.leftLeg.knee.rotation.x, lKneeX, blendSpeed, clampedDt);
    rig.leftLeg.ankle.rotation.x = damp(
      rig.leftLeg.ankle.rotation.x,
      lAnkleX,
      blendSpeed,
      clampedDt
    );

    rig.rightLeg.hip.rotation.x = damp(rig.rightLeg.hip.rotation.x, rHipX, blendSpeed, clampedDt);
    rig.rightLeg.hip.rotation.z = damp(rig.rightLeg.hip.rotation.z, rHipZ, blendSpeed, clampedDt);
    rig.rightLeg.knee.rotation.x = damp(
      rig.rightLeg.knee.rotation.x,
      rKneeX,
      blendSpeed,
      clampedDt
    );
    rig.rightLeg.ankle.rotation.x = damp(
      rig.rightLeg.ankle.rotation.x,
      rAnkleX,
      blendSpeed,
      clampedDt
    );

    // Subtle creepy finger twitching
    for (let i = 0; i < rig.leftArm.fingers.length; i++) {
      const f = rig.leftArm.fingers[i];
      f.rotation.x = Math.sin(t * 2.7 + i * 1.1) * 0.12;
    }
    for (let i = 0; i < rig.rightArm.fingers.length; i++) {
      const f = rig.rightArm.fingers[i];
      f.rotation.x = Math.cos(t * 2.9 + i * 1.3) * 0.12;
    }

    this.jawOpen = damp(this.jawOpen, jawTarget, this.state === 'SCARE' ? 22 : 10, clampedDt);
    this.model.setJawOpen(this.jawOpen);
    this.model.updateEyeGaze(eyeTargetWorldPos);
  }
}
