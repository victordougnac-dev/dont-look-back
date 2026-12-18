import * as THREE from 'three';
import { ProceduralTextures } from '../world/ProceduralTextures';
import { GraphicsQuality } from '../types';

export interface ArmRig {
  shoulder: THREE.Group;
  elbow: THREE.Group;
  wrist: THREE.Group;
  fingers: THREE.Group[];
}

export interface LegRig {
  hip: THREE.Group;
  knee: THREE.Group;
  ankle: THREE.Group;
}

export interface GreenEntityRig {
  root: THREE.Group;
  pelvis: THREE.Group;
  spine: THREE.Group;
  chest: THREE.Group;
  neck: THREE.Group;
  head: THREE.Group;
  browPivot: THREE.Group;
  jawPivot: THREE.Group;
  leftEyePivot: THREE.Group;
  rightEyePivot: THREE.Group;
  leftArm: ArmRig;
  rightArm: ArmRig;
  leftLeg: LegRig;
  rightLeg: LegRig;
  skinMaterial: THREE.MeshStandardMaterial;
  allFadeMaterials: THREE.Material[];
}

function createCoherentSkullGeometry(): THREE.BufferGeometry {
  // High-craft single-mesh alien skull: forehead, brow ridge, sunken eye sockets,
  // integrated nasal bridge, high cheekbones, and upper maxilla tapering to mouth arch
  const geo = new THREE.SphereGeometry(0.172, 28, 22);
  const pos = geo.attributes.position;

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    // Elongate head vertically and flatten back slightly toward neck transition
    y *= 1.3;

    if (y > 0.025) {
      // Bulbous alien forehead & cranium
      const topT = Math.min(1, (y - 0.025) / 0.19);
      x *= 1.0 + topT * 0.23;
      z *= 1.0 + topT * 0.14;
      if (z < -0.02) {
        z -= topT * 0.02;
      }
    } else {
      // Taper lower skull & back of head smoothly toward upper neck & jawline
      const lowT = Math.min(1, (-y + 0.025) / 0.19);
      x *= 1.0 - lowT * 0.36;
      z *= 1.0 - lowT * 0.14;
      z += lowT * 0.015;
    }

    // Clamp occipital back-bottom cleanly around top of neck
    if (y < -0.115) {
      y = -0.115 + (y + 0.115) * 0.2;
    }

    // Front face anatomical sculpting (z > 0.02)
    if (z > 0.02) {
      const absX = Math.abs(x);

      // 1. Sunken almond eye socket cavities (wider, deeper outer corner wrap)
      const eyeDx = (absX - 0.062) / 0.048;
      const eyeDy = (y - 0.032) / 0.036;
      const eyeDistSq = eyeDx * eyeDx + eyeDy * eyeDy;
      if (eyeDistSq < 1.55) {
        const depth = Math.exp(-eyeDistSq * 1.65);
        z -= depth * 0.036;
      }

      // 2. Subtle sculpted brow arch directly above eye sockets
      const browDy = (y - 0.074) / 0.022;
      const browDx = (absX - 0.056) / 0.054;
      const browDistSq = browDx * browDx + browDy * browDy;
      if (browDistSq < 1.5) {
        z += Math.exp(-browDistSq * 1.7) * 0.021;
      }

      // 3. Smoothly integrated subtle alien nasal bridge & tip (continuous Gaussian falloff)
      const noseDx = absX / 0.026;
      const noseDy = (y + 0.004) / 0.046;
      const noseSq = noseDx * noseDx + noseDy * noseDy;
      if (noseSq < 2.2) {
        const noseLift = Math.exp(-noseSq * 1.35);
        const tipBias = 0.65 + 0.35 * Math.max(0, 1 - Math.abs(y + 0.018) / 0.038);
        z += noseLift * tipBias * 0.022;
        const nosDx = (absX - 0.012) / 0.007;
        const nosDy = (y + 0.026) / 0.008;
        const nosSq = nosDx * nosDx + nosDy * nosDy;
        if (nosSq < 1.4) {
          z -= Math.exp(-nosSq * 1.8) * 0.009;
        }
      }

      // 4. Sculpted high cheekbones curving outward under the eyes
      const cheekDx = (absX - 0.086) / 0.04;
      const cheekDy = (y + 0.022) / 0.032;
      const cheekSq = cheekDx * cheekDx + cheekDy * cheekDy;
      if (cheekSq < 1.6) {
        const cLift = Math.exp(-cheekSq * 1.6);
        z += cLift * 0.016;
        x += Math.sign(x) * cLift * 0.008;
      }

      // 5. Gaunt hollow cheeks below cheekbones
      const hollowDx = (absX - 0.07) / 0.038;
      const hollowDy = (y + 0.062) / 0.03;
      const hollowSq = hollowDx * hollowDx + hollowDy * hollowDy;
      if (hollowSq < 1.5) {
        z -= Math.exp(-hollowSq * 1.7) * 0.014;
      }

      // 6. Terminate front upper face cleanly at the upper lip / palate arch
      // so there is NO solid green lower chin occluding the articulated jaw opening!
      const mT = Math.max(0, 1 - absX / 0.108);
      const smileCurveY = -0.064 + Math.pow(1 - mT, 1.45) * 0.028;
      const mouthZone = Math.min(1, Math.max(0, (z - 0.02) / 0.045));

      if (y < smileCurveY && mouthZone > 0) {
        // Fold lower front vertices up & back into the roof of the mouth
        const targetY = smileCurveY - 0.006;
        const targetZ = Math.min(z, 0.022);
        y = THREE.MathUtils.lerp(y, targetY, mouthZone);
        z = THREE.MathUtils.lerp(z, targetZ, mouthZone);
      } else if (absX < 0.1) {
        // Subtle sculpted upper-lip ridge right above the smile line
        const lipDist = (y - smileCurveY) / 0.012;
        if (lipDist >= 0 && lipDist < 1.3) {
          z += Math.exp(-lipDist * lipDist * 2.2) * 0.008 * mT;
        }
      }
    }

    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

function createCoherentJawGeometry(): THREE.BufferGeometry {
  // Integrated mandible + rounded alien chin + tapered jawline matched to maxilla
  const geo = new THREE.SphereGeometry(0.082, 20, 16);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    x *= 0.92;
    y *= 0.62;
    z *= 1.16;

    // Smoothly taper toward a narrow alien chin at front bottom
    if (z > 0.015) {
      const chinT = Math.min(1, (z - 0.015) / 0.085);
      x *= 1.0 - chinT * 0.28;
    }
    // Scoop top mouth shelf so lower teeth & oral floor sit inside the lower lip
    if (y > 0.006) {
      const centerT = Math.max(0, 1 - Math.abs(x) / 0.066);
      y = 0.006 + (y - 0.006) * (0.3 - centerT * 0.22);
    }
    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

function createTaperedLimb(
  topRadius: number,
  bottomRadius: number,
  length: number,
  radialSegments = 8
): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(topRadius, bottomRadius, length, radialSegments, 1);
  geo.translate(0, -length / 2, 0);
  return geo;
}

export class GreenEntityModel {
  readonly rig: GreenEntityRig;
  private tempVec = new THREE.Vector3();
  private tempLocal = new THREE.Vector3();
  private eyeQuat = new THREE.Quaternion();
  private currentOpacity = 1;
  private catchlightMat: THREE.MeshBasicMaterial;

  constructor(quality: GraphicsQuality = 'medium') {
    const segs = quality === 'low' ? 6 : 9;
    const skinTex = ProceduralTextures.getEntitySkin();
    const skinBump = quality !== 'low' ? ProceduralTextures.getEntityBump() : null;
    const faceTex = ProceduralTextures.getEntityFaceSkin();
    const faceBump = quality !== 'low' ? ProceduralTextures.getEntityFaceBump() : null;

    const skinMaterial = new THREE.MeshStandardMaterial({
      map: skinTex,
      bumpMap: skinBump,
      bumpScale: quality !== 'low' ? 0.022 : 0,
      color: new THREE.Color(0x9be655),
      roughness: 0.44,
      metalness: 0.05,
    });

    const faceMaterial = new THREE.MeshStandardMaterial({
      map: faceTex,
      bumpMap: faceBump,
      bumpScale: quality !== 'low' ? 0.025 : 0,
      color: new THREE.Color(0xa0ea5a),
      roughness: 0.42,
      metalness: 0.04,
    });

    const darkSocketMat = new THREE.MeshStandardMaterial({
      color: 0x0a1306,
      roughness: 0.78,
      metalness: 0.0,
    });

    const darkRedGumMat = new THREE.MeshStandardMaterial({
      color: 0x420e0e,
      roughness: 0.52,
      metalness: 0.05,
    });

    const eyeMat = new THREE.MeshStandardMaterial({
      color: 0x010102,
      roughness: 0.02,
      metalness: 0.3,
      emissive: 0x040705,
      emissiveIntensity: 0.22,
    });

    const catchlightMat = new THREE.MeshBasicMaterial({
      color: 0x9ab096,
      transparent: true,
      opacity: 0.36,
    });
    this.catchlightMat = catchlightMat;

    const mouthVoidMat = new THREE.MeshBasicMaterial({
      color: 0x020202,
    });

    const toothMat = new THREE.MeshStandardMaterial({
      color: 0xc5c0a3,
      roughness: 0.35,
      metalness: 0.06,
    });

    const allFadeMaterials: THREE.Material[] = [
      skinMaterial,
      faceMaterial,
      darkSocketMat,
      darkRedGumMat,
      eyeMat,
      catchlightMat,
      mouthVoidMat,
      toothMat,
    ];

    const root = new THREE.Group();
    root.name = 'TheGreenEntity';

    const pelvis = new THREE.Group();
    pelvis.position.set(0, 1.18, 0);
    root.add(pelvis);

    const pelvisMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.092, 0.072, 0.14, segs),
      skinMaterial
    );
    pelvisMesh.scale.set(1.25, 1, 0.82);
    pelvis.add(pelvisMesh);

    const spine = new THREE.Group();
    spine.position.set(0, 0.06, 0);
    pelvis.add(spine);

    const waistMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.068, 0.062, 0.27, segs),
      skinMaterial
    );
    waistMesh.position.set(0, 0.135, 0);
    waistMesh.scale.set(1.12, 1, 0.74);
    spine.add(waistMesh);

    const chest = new THREE.Group();
    chest.position.set(0, 0.26, 0);
    spine.add(chest);

    const chestMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.132, 0.068, 0.28, segs),
      skinMaterial
    );
    chestMesh.position.set(0, 0.14, 0);
    chestMesh.scale.set(1.15, 1, 0.72);
    chest.add(chestMesh);

    const collarMesh = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.03, 0.29, 4, segs),
      skinMaterial
    );
    collarMesh.rotation.z = Math.PI / 2;
    collarMesh.position.set(0, 0.26, 0);
    chest.add(collarMesh);

    const neck = new THREE.Group();
    neck.position.set(0, 0.28, 0.012);
    neck.rotation.order = 'YXZ';
    chest.add(neck);

    const neckMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.044, 0.056, 0.155, segs + 2),
      skinMaterial
    );
    neckMesh.position.set(0, 0.072, 0);
    neck.add(neckMesh);

    const head = new THREE.Group();
    head.position.set(0, 0.138, 0.014);
    head.rotation.order = 'YXZ';
    neck.add(head);

    // Unified sculpted skull mesh
    const skullMesh = new THREE.Mesh(createCoherentSkullGeometry(), faceMaterial);
    skullMesh.position.set(0, 0.105, 0);
    skullMesh.rotation.y = -Math.PI / 2; // align SphereGeometry U=0.5 UV seam with front (+Z)
    // Wait: SphereGeometry default front (+Z) is phi=PI/2, so check: rotating -PI/2 puts UV center at +Z!
    // Actually our vertex sculpting assumed +Z is front BEFORE rotation, so keep skullMesh unrotated and center UV via faceTexture offset!
    skullMesh.rotation.y = 0;
    head.add(skullMesh);

    // Subtle articulated brow fold (flush with skull surface)
    const browPivot = new THREE.Group();
    browPivot.position.set(0, 0.185, 0.145);
    head.add(browPivot);

    // Glossy black pupil-less eyes seated naturally inside the sculpted sockets
    const buildEye = (side: -1 | 1): THREE.Group => {
      const eyePivot = new THREE.Group();
      eyePivot.position.set(side * 0.062, 0.136, 0.116);
      eyePivot.rotation.z = side * 0.2;
      eyePivot.rotation.y = side * 0.12;
      head.add(eyePivot);

      const eyeball = new THREE.Mesh(
        new THREE.SphereGeometry(0.041, 14, 12),
        eyeMat
      );
      eyeball.scale.set(1.18, 0.8, 0.62);
      eyePivot.add(eyeball);

      // Subtle glossy cornea reflection glint
      const glint = new THREE.Mesh(
        new THREE.SphereGeometry(0.006, 6, 6),
        catchlightMat
      );
      glint.position.set(-0.011, 0.011, 0.024);
      eyePivot.add(glint);

      return eyePivot;
    };

    const leftEyePivot = buildEye(-1);
    const rightEyePivot = buildEye(1);

    // Deep pitch-black mouth interior cavity & gums visible cleanly whenever jaw opens
    const mouthCavity = new THREE.Mesh(
      new THREE.SphereGeometry(0.068, 14, 10),
      mouthVoidMat
    );
    mouthCavity.scale.set(1.06, 0.68, 0.62);
    mouthCavity.position.set(0, 0.018, 0.05);
    head.add(mouthCavity);

    const upperGum = new THREE.Mesh(
      new THREE.TorusGeometry(0.064, 0.0055, 6, 14, Math.PI),
      darkRedGumMat
    );
    upperGum.rotation.x = Math.PI;
    upperGum.position.set(0, 0.052, 0.101);
    upperGum.scale.set(0.92, 0.34, 0.56);
    head.add(upperGum);

    const toothGeo = new THREE.ConeGeometry(0.0044, 0.022, 4);
    for (let i = -5; i <= 5; i++) {
      const angle = (i / 5.3) * 1.05;
      const tooth = new THREE.Mesh(toothGeo, toothMat);
      tooth.rotation.x = Math.PI * 0.94;
      const jitter = ((Math.abs(i * 37) % 5) - 2) * 0.0012;
      tooth.scale.y = 0.8 + ((Math.abs(i * 19) % 4) * 0.18);
      tooth.position.set(
        Math.sin(angle) * 0.062,
        0.027 + Math.abs(i) * 0.0028 + jitter,
        0.108 - (1 - Math.cos(angle)) * 0.04
      );
      head.add(tooth);
    }

    // Coherent articulated Lower Jaw (smoothly opens from fixed smile to terrifying gaping maw)
    const jawPivot = new THREE.Group();
    jawPivot.position.set(0, 0.044, 0.026);
    head.add(jawPivot);

    const jawBlackInterior = new THREE.Mesh(
      new THREE.SphereGeometry(0.052, 12, 8),
      mouthVoidMat
    );
    jawBlackInterior.scale.set(0.95, 0.32, 0.8);
    jawBlackInterior.position.set(0, -0.008, 0.048);
    jawPivot.add(jawBlackInterior);

    // Lower jaw uses pore-matched skinMaterial so face-map eye/nose shadows never map onto the chin
    const lowerJawMesh = new THREE.Mesh(createCoherentJawGeometry(), skinMaterial);
    lowerJawMesh.position.set(0, -0.032, 0.048);
    jawPivot.add(lowerJawMesh);

    const lowerGum = new THREE.Mesh(
      new THREE.TorusGeometry(0.058, 0.0055, 6, 14, Math.PI),
      darkRedGumMat
    );
    lowerGum.rotation.x = Math.PI;
    lowerGum.position.set(0, 0.004, 0.084);
    lowerGum.scale.set(1.0, 0.3, 0.6);
    jawPivot.add(lowerGum);

    const lowerSmileLip = new THREE.Mesh(
      new THREE.TorusGeometry(0.061, 0.0055, 6, 14, Math.PI),
      skinMaterial
    );
    lowerSmileLip.rotation.x = Math.PI;
    lowerSmileLip.position.set(0, 0.0, 0.089);
    lowerSmileLip.scale.set(1.02, 0.32, 0.6);
    jawPivot.add(lowerSmileLip);

    for (let i = -5; i <= 5; i++) {
      const angle = (i / 5.3) * 0.98;
      const tooth = new THREE.Mesh(toothGeo, toothMat);
      tooth.rotation.x = -0.08;
      tooth.scale.y = 0.74 + ((Math.abs(i * 23) % 4) * 0.16);
      tooth.position.set(
        Math.sin(angle) * 0.054,
        -0.002 + Math.abs(i) * 0.0022,
        0.086 - (1 - Math.cos(angle)) * 0.036
      );
      jawPivot.add(tooth);
    }

    // Ultra-long arms with proper shoulder clearance and ZYX rotation order so abduction/flexion stay clean
    const buildArm = (side: -1 | 1): ArmRig => {
      const shoulder = new THREE.Group();
      // Slightly wider shoulder offset (0.195m) clears the 0.152m ribcage reliably
      shoulder.position.set(side * 0.195, 0.258, 0);
      shoulder.rotation.order = 'ZYX';
      chest.add(shoulder);

      const shoulderJoint = new THREE.Mesh(
        new THREE.SphereGeometry(0.036, 7, 6),
        skinMaterial
      );
      shoulder.add(shoulderJoint);

      const upperArmLen = 0.48;
      const upperArm = new THREE.Mesh(
        createTaperedLimb(0.03, 0.023, upperArmLen, segs),
        skinMaterial
      );
      shoulder.add(upperArm);

      const elbow = new THREE.Group();
      elbow.position.set(0, -upperArmLen, 0);
      elbow.rotation.order = 'ZYX';
      shoulder.add(elbow);

      const elbowJoint = new THREE.Mesh(
        new THREE.SphereGeometry(0.026, 6, 6),
        skinMaterial
      );
      elbow.add(elbowJoint);

      const forearmLen = 0.53;
      const forearm = new THREE.Mesh(
        createTaperedLimb(0.024, 0.017, forearmLen, segs),
        skinMaterial
      );
      elbow.add(forearm);

      const wrist = new THREE.Group();
      wrist.position.set(0, -forearmLen, 0);
      wrist.rotation.order = 'ZYX';
      elbow.add(wrist);

      const palm = new THREE.Mesh(
        new THREE.BoxGeometry(0.048, 0.098, 0.02),
        skinMaterial
      );
      palm.position.set(0, -0.046, 0);
      wrist.add(palm);

      const fingers: THREE.Group[] = [];
      const fingerOffsets = [-0.019, -0.006, 0.007, 0.022];
      const fingerLengths = [0.125, 0.15, 0.136, 0.098];
      for (let f = 0; f < 4; f++) {
        const fingerGroup = new THREE.Group();
        const isThumb = f === 3;
        fingerGroup.position.set(
          isThumb ? side * -0.025 : fingerOffsets[f] * side,
          isThumb ? -0.045 : -0.092,
          isThumb ? 0.012 : 0
        );
        if (isThumb) {
          fingerGroup.rotation.z = side * -0.48;
        } else {
          fingerGroup.rotation.z = (f - 1) * side * 0.09;
        }
        const seg1 = new THREE.Mesh(
          createTaperedLimb(0.0075, 0.005, fingerLengths[f] * 0.58, 5),
          skinMaterial
        );
        seg1.rotation.x = 0.18;
        fingerGroup.add(seg1);

        const seg2 = new THREE.Mesh(
          createTaperedLimb(0.005, 0.0022, fingerLengths[f] * 0.48, 5),
          skinMaterial
        );
        seg2.position.set(0, -fingerLengths[f] * 0.56, 0.012);
        seg2.rotation.x = 0.42;
        fingerGroup.add(seg2);

        wrist.add(fingerGroup);
        fingers.push(fingerGroup);
      }

      return { shoulder, elbow, wrist, fingers };
    };

    const leftArm = buildArm(-1);
    const rightArm = buildArm(1);

    const buildLeg = (side: -1 | 1): LegRig => {
      const hip = new THREE.Group();
      hip.position.set(side * 0.11, -0.03, 0);
      hip.rotation.order = 'ZYX';
      pelvis.add(hip);

      const thighLen = 0.62;
      const thigh = new THREE.Mesh(
        createTaperedLimb(0.052, 0.035, thighLen, segs),
        skinMaterial
      );
      hip.add(thigh);

      const knee = new THREE.Group();
      knee.position.set(0, -thighLen, 0);
      hip.add(knee);

      const kneeJoint = new THREE.Mesh(
        new THREE.SphereGeometry(0.038, 7, 6),
        skinMaterial
      );
      knee.add(kneeJoint);

      const shinLen = 0.63;
      const shin = new THREE.Mesh(
        createTaperedLimb(0.035, 0.022, shinLen, segs),
        skinMaterial
      );
      knee.add(shin);

      const ankle = new THREE.Group();
      ankle.position.set(0, -shinLen, 0);
      knee.add(ankle);

      const foot = new THREE.Mesh(
        new THREE.BoxGeometry(0.068, 0.038, 0.22),
        skinMaterial
      );
      foot.position.set(0, -0.015, 0.068);
      ankle.add(foot);

      return { hip, knee, ankle };
    };

    const leftLeg = buildLeg(-1);
    const rightLeg = buildLeg(1);

    root.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        obj.castShadow = true;
        obj.receiveShadow = false;
      }
    });

    this.rig = {
      root,
      pelvis,
      spine,
      chest,
      neck,
      head,
      browPivot,
      jawPivot,
      leftEyePivot,
      rightEyePivot,
      leftArm,
      rightArm,
      leftLeg,
      rightLeg,
      skinMaterial,
      allFadeMaterials,
    };
  }

  updateEyeGaze(targetWorldPos: THREE.Vector3 | null): void {
    if (!targetWorldPos) {
      this.rig.leftEyePivot.rotation.set(0, -0.14, -0.24);
      this.rig.rightEyePivot.rotation.set(0, 0.14, 0.24);
      return;
    }

    for (const [eye, side] of [
      [this.rig.leftEyePivot, -1],
      [this.rig.rightEyePivot, 1],
    ] as const) {
      this.rig.head.getWorldPosition(this.tempVec);
      this.tempLocal.copy(targetWorldPos);
      this.rig.head.worldToLocal(this.tempLocal);

      const dx = this.tempLocal.x - eye.position.x;
      const dy = this.tempLocal.y - eye.position.y;
      const dz = Math.max(0.1, this.tempLocal.z - eye.position.z);

      const yaw = THREE.MathUtils.clamp(Math.atan2(dx, dz), -0.45, 0.45);
      const pitch = THREE.MathUtils.clamp(-Math.atan2(dy, dz), -0.32, 0.32);

      this.eyeQuat.setFromEuler(
        new THREE.Euler(pitch, yaw + side * 0.14, side * 0.24, 'YXZ')
      );
      eye.quaternion.slerp(this.eyeQuat, 0.28);
    }
  }

  setJawOpen(amount: number): void {
    const clamped = THREE.MathUtils.clamp(amount, 0, 1);
    this.rig.jawPivot.rotation.x = clamped * 0.96;
    this.rig.jawPivot.position.y = 0.012 - clamped * 0.028;
    // Slight intimidating brow dip and head scale pop during jumpscare mouth open
    this.rig.browPivot.position.y = 0.195 - clamped * 0.018;
    this.rig.browPivot.rotation.x = clamped * 0.25;
    const headScale = 1 + clamped * 0.12;
    this.rig.head.scale.set(headScale, headScale, headScale);
  }

  setOpacity(alpha: number): void {
    const clamped = THREE.MathUtils.clamp(alpha, 0, 1);
    if (
      Math.abs(clamped - this.currentOpacity) < 0.005 &&
      !(clamped === 0 && this.rig.root.visible)
    ) {
      return;
    }
    this.currentOpacity = clamped;
    this.rig.root.visible = clamped > 0.02;
    const isTransparent = clamped < 0.99;

    for (const mat of this.rig.allFadeMaterials) {
      mat.transparent = isTransparent || mat === this.catchlightMat;
      mat.opacity = mat === this.catchlightMat ? 0.34 * clamped : clamped;
      mat.depthWrite = !isTransparent && mat !== this.catchlightMat;
    }
  }

  dispose(): void {
    this.rig.root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
    });
    for (const mat of this.rig.allFadeMaterials) {
      mat.dispose();
    }
  }
}
