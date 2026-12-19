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
  // Reference-inspired pear-domed alien skull turned horrifying:
  // completely continuous smooth mesh with NO vertex cliffs/tears,
  // prominent brow domes, large orbital cradles, forward-sloping snout,
  // and a smooth concave recessed mouth pocket
  const geo = new THREE.SphereGeometry(0.184, 30, 24);
  const pos = geo.attributes.position;

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    y *= 1.24;

    if (y > 0.025) {
      const topT = Math.min(1, (y - 0.025) / 0.2);
      x *= 1.0 + Math.sin(topT * Math.PI * 0.72) * 0.22 - Math.pow(topT, 2.2) * 0.12;
      z *= 1.0 + topT * 0.1;
      if (z < -0.02) {
        z -= topT * 0.018;
      }
    } else {
      const lowT = Math.min(1, (-y + 0.025) / 0.2);
      if (z < 0.015) {
        x *= 1.0 - lowT * 0.36;
      } else {
        x *= 1.0 - lowT * 0.18;
      }
      z *= 1.0 - lowT * 0.1;
    }

    // Keep back/side jaw walls continuous down around jaw hinges so no background leaks through
    if (y < -0.135) {
      y = -0.135 + (y + 0.135) * 0.22;
    }

    if (z > 0.015) {
      const absX = Math.abs(x);

      // 1. Wide orbital cradles keeping the giant eyes prominent
      const eyeDx = (absX - 0.068) / 0.056;
      const eyeDy = (y - 0.038) / 0.048;
      const eyeDistSq = eyeDx * eyeDx + eyeDy * eyeDy;
      if (eyeDistSq < 1.45) {
        z -= Math.exp(-eyeDistSq * 1.6) * 0.024;
      }

      // 2. Prominent rounded upper brow domes framing the giant eyes
      const browDx = (absX - 0.066) / 0.06;
      const browDy = (y - 0.094) / 0.028;
      const browDistSq = browDx * browDx + browDy * browDy;
      if (browDistSq < 1.55) {
        z += Math.exp(-browDistSq * 1.65) * 0.026;
      }

      // 3. Broad smooth forward-sloping alien snout / muzzle bridge
      const snoutDx = absX / 0.054;
      const snoutDy = (y + 0.012) / 0.056;
      const snoutSq = snoutDx * snoutDx + snoutDy * snoutDy;
      if (snoutSq < 2.2) {
        const snoutLift = Math.exp(-snoutSq * 1.18);
        const lowerBridge = 0.7 + 0.3 * Math.max(0, 1 - Math.abs(y + 0.022) / 0.044);
        z += snoutLift * lowerBridge * 0.045;
        const nosDx = (absX - 0.015) / 0.0065;
        const nosDy = (y + 0.032) / 0.0075;
        const nosSq = nosDx * nosDx + nosDy * nosDy;
        if (nosSq < 1.3) {
          z -= Math.exp(-nosSq * 1.8) * 0.008;
        }
      }

      // 4. Smooth cheekbones around the wide smile
      const cheekDx = (absX - 0.098) / 0.044;
      const cheekDy = (y + 0.01) / 0.034;
      const cheekSq = cheekDx * cheekDx + cheekDy * cheekDy;
      if (cheekSq < 1.55) {
        const cLift = Math.exp(-cheekSq * 1.6);
        z += cLift * 0.016;
        x += Math.sign(x) * cLift * 0.008;
      }

      // 5. Smooth, tear-free concave mouth pocket rounding gently into cheeks at corners
      const mT = Math.max(0, 1 - absX / 0.114);
      const smileCurveY = -0.058 + Math.pow(1 - mT, 1.65) * 0.032;
      if (mT > 0.02) {
        const distBelow = smileCurveY - y;
        if (distBelow > 0) {
          const pocket = Math.min(1, distBelow / 0.044) * Math.pow(Math.min(1, mT * 1.9), 1.35);
          const frontFactor = Math.min(1, Math.max(0, (z - 0.02) / 0.06));
          const recess = pocket * frontFactor;
          z -= recess * 0.088;
          y += recess * 0.01;
        } else if (absX < 0.11) {
          const lipDist = (y - smileCurveY) / 0.014;
          if (lipDist >= 0 && lipDist < 1.3) {
            z += Math.exp(-lipDist * lipDist * 2.1) * 0.008 * mT;
          }
        }
      }
    }

    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

function createCoherentJawGeometry(): THREE.BufferGeometry {
  // Clean wide-hinged slender mandible matched snugly beneath the snout
  const geo = new THREE.SphereGeometry(0.088, 22, 16);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    x *= 1.15;
    y *= 0.54;
    z *= 1.24;

    if (z > 0.012) {
      const chinT = Math.min(1, (z - 0.012) / 0.094);
      x *= 1.0 - chinT * 0.34;
    }
    if (y > 0.004) {
      const centerT = Math.max(0, 1 - Math.abs(x) / 0.09);
      y = 0.004 + (y - 0.004) * (0.28 - centerT * 0.2);
    }
    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

function createSculptedChestGeometry(radialSegs: number): THREE.BufferGeometry {
  // Organic skinny chest with rounded shoulder taper and subtle rib contours (no flat top cap shelf)
  const geo = new THREE.CylinderGeometry(0.124, 0.058, 0.28, radialSegs + 4, 14);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    x *= 1.14;
    z *= 0.72;

    // Taper upper shoulder edge smoothly into collarbones/neck
    if (y > 0.1) {
      const topT = Math.min(1, (y - 0.1) / 0.04);
      const shrink = 1.0 - topT * 0.32;
      x *= shrink;
      z *= shrink;
    }

    // Subtle organic rib ripples across upper/mid front chest
    if (z > 0.01 && y > -0.09 && y < 0.095) {
      const ribWave = Math.sin((y + 0.09) * 82) * 0.0045;
      const frontFade = Math.min(1, z / 0.05);
      z += ribWave * frontFade;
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
    const eyeTex = ProceduralTextures.getEntityEyeTexture();

    const skinMaterial = new THREE.MeshStandardMaterial({
      map: skinTex,
      bumpMap: skinBump,
      bumpScale: quality !== 'low' ? 0.036 : 0,
      color: new THREE.Color(0x9ae44e),
      roughness: 0.44,
      metalness: 0.04,
    });

    const faceMaterial = new THREE.MeshStandardMaterial({
      map: faceTex,
      bumpMap: faceBump,
      bumpScale: quality !== 'low' ? 0.042 : 0,
      color: new THREE.Color(0x9ee852),
      roughness: 0.42,
      metalness: 0.04,
    });

    const darkSocketMat = new THREE.MeshStandardMaterial({
      color: 0x0b1406,
      roughness: 0.72,
      metalness: 0.02,
    });

    // Huge staring bloodshot horror eye material matching the reference's huge eye silhouette
    const eyeMat = new THREE.MeshStandardMaterial({
      map: eyeTex,
      color: 0xffffff,
      roughness: 0.04,
      metalness: 0.12,
      emissive: 0x161410,
      emissiveIntensity: 0.22,
    });

    const catchlightMat = new THREE.MeshBasicMaterial({
      color: 0xe6f0df,
      transparent: true,
      opacity: 0.52,
    });
    this.catchlightMat = catchlightMat;

    const mouthVoidMat = new THREE.MeshBasicMaterial({
      color: 0x020202,
    });

    const toothMat = new THREE.MeshStandardMaterial({
      color: 0xc2bc9e,
      roughness: 0.34,
      metalness: 0.04,
    });

    const allFadeMaterials: THREE.Material[] = [
      skinMaterial,
      faceMaterial,
      darkSocketMat,
      eyeMat,
      catchlightMat,
      mouthVoidMat,
      toothMat,
    ];

    const root = new THREE.Group();
    root.name = 'TheGreenEntity';
    root.scale.set(1.13, 1.13, 1.13);

    const pelvis = new THREE.Group();
    pelvis.position.set(0, 1.18, 0);
    root.add(pelvis);

    const pelvisMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.084, 0.066, 0.14, segs),
      skinMaterial
    );
    pelvisMesh.scale.set(1.18, 1, 0.78);
    pelvis.add(pelvisMesh);

    const spine = new THREE.Group();
    spine.position.set(0, 0.06, 0);
    pelvis.add(spine);

    const waistMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.058, 0.052, 0.27, segs),
      skinMaterial
    );
    waistMesh.position.set(0, 0.135, 0);
    waistMesh.scale.set(1.1, 1, 0.72);
    spine.add(waistMesh);

    const chest = new THREE.Group();
    chest.position.set(0, 0.26, 0);
    spine.add(chest);

    const chestMesh = new THREE.Mesh(
      createSculptedChestGeometry(segs),
      skinMaterial
    );
    chestMesh.position.set(0, 0.14, 0);
    chest.add(chestMesh);

    const collarMesh = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.03, 0.33, 4, segs),
      skinMaterial
    );
    collarMesh.rotation.z = Math.PI / 2;
    collarMesh.position.set(0, 0.26, 0);
    chest.add(collarMesh);

    const neck = new THREE.Group();
    neck.position.set(0, 0.275, 0.014);
    neck.rotation.order = 'YXZ';
    chest.add(neck);

    const neckMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.041, 0.054, 0.135, segs + 2),
      skinMaterial
    );
    neckMesh.position.set(0, 0.064, 0);
    neck.add(neckMesh);

    const head = new THREE.Group();
    head.position.set(0, 0.122, 0.016);
    head.rotation.order = 'YXZ';
    head.scale.set(1.16, 1.18, 1.22);
    neck.add(head);

    // Unified seamless sculpted skull mesh
    const skullMesh = new THREE.Mesh(createCoherentSkullGeometry(), faceMaterial);
    skullMesh.position.set(0, 0.105, 0);
    head.add(skullMesh);

    // Solid pitch-black inner oral vault recessed STRICTLY BEHIND the dental arc (z_max = 0.086 < 0.104 teeth)
    const innerMouthBackdrop = new THREE.Mesh(
      new THREE.SphereGeometry(0.11, 16, 12),
      mouthVoidMat
    );
    innerMouthBackdrop.scale.set(0.88, 0.72, 0.56);
    innerMouthBackdrop.position.set(0, 0.044, 0.025);
    head.add(innerMouthBackdrop);

    const browPivot = new THREE.Group();
    browPivot.position.set(0, 0.195, 0.155);
    head.add(browPivot);

    // Huge staring bloodshot eyes with dilated black pupils matching the reference photo's iconic silhouette
    const buildEye = (side: -1 | 1): THREE.Group => {
      const eyePivot = new THREE.Group();
      eyePivot.position.set(side * 0.068, 0.144, 0.128);
      eyePivot.rotation.z = side * 0.12;
      eyePivot.rotation.y = side * 0.15;
      head.add(eyePivot);

      const eyeball = new THREE.Mesh(
        new THREE.SphereGeometry(0.052, 18, 16),
        eyeMat
      );
      eyeball.scale.set(1.06, 1.14, 0.84);
      eyePivot.add(eyeball);

      const lidRim = new THREE.Mesh(
        new THREE.TorusGeometry(0.051, 0.005, 6, 16),
        darkSocketMat
      );
      lidRim.scale.set(1.07, 1.16, 0.5);
      lidRim.position.set(0, 0, 0.007);
      eyePivot.add(lidRim);

      const glintMain = new THREE.Mesh(
        new THREE.SphereGeometry(0.0068, 6, 6),
        catchlightMat
      );
      glintMain.position.set(-0.013, 0.016, 0.042);
      eyePivot.add(glintMain);

      return eyePivot;
    };

    const leftEyePivot = buildEye(-1);
    const rightEyePivot = buildEye(1);

    // Subtle sharp upper teeth gleaming right in front of innerMouthBackdrop
    const toothGeo = new THREE.ConeGeometry(0.0036, 0.018, 4);
    for (let i = -6; i <= 6; i++) {
      const angle = (i / 6.3) * 0.9;
      const tooth = new THREE.Mesh(toothGeo, toothMat);
      tooth.rotation.x = Math.PI * 0.94;
      const jitter = ((Math.abs(i * 37) % 5) - 2) * 0.0011;
      tooth.scale.y = 0.72 + ((Math.abs(i * 19) % 4) * 0.16);
      tooth.position.set(
        Math.sin(angle) * 0.072,
        0.048 + Math.abs(i) * 0.0026 + jitter,
        0.104 - (1 - Math.cos(angle)) * 0.036
      );
      head.add(tooth);
    }

    // Coherent articulated Lower Jaw sitting flush beneath the snout with zero corner gaps
    const jawPivot = new THREE.Group();
    jawPivot.position.set(0, 0.042, 0.012);
    head.add(jawPivot);

    const jawBlackInterior = new THREE.Mesh(
      new THREE.SphereGeometry(0.066, 12, 8),
      mouthVoidMat
    );
    jawBlackInterior.scale.set(0.95, 0.34, 0.68);
    jawBlackInterior.position.set(0, -0.004, 0.048);
    jawPivot.add(jawBlackInterior);

    const lowerJawMesh = new THREE.Mesh(createCoherentJawGeometry(), skinMaterial);
    lowerJawMesh.position.set(0, -0.032, 0.058);
    jawPivot.add(lowerJawMesh);

    for (let i = -6; i <= 6; i++) {
      const angle = (i / 6.3) * 0.88;
      const tooth = new THREE.Mesh(toothGeo, toothMat);
      tooth.rotation.x = -0.08;
      tooth.scale.y = 0.66 + ((Math.abs(i * 23) % 4) * 0.15);
      tooth.position.set(
        Math.sin(angle) * 0.068,
        -0.002 + Math.abs(i) * 0.0024,
        0.098 - (1 - Math.cos(angle)) * 0.034
      );
      jawPivot.add(tooth);
    }

    // Ultra-long skinny arms with bulbous alien joints & long 4-fingered hands matching reference
    const buildArm = (side: -1 | 1): ArmRig => {
      const shoulder = new THREE.Group();
      shoulder.position.set(side * 0.195, 0.258, 0);
      shoulder.rotation.order = 'ZYX';
      chest.add(shoulder);

      const shoulderJoint = new THREE.Mesh(
        new THREE.SphereGeometry(0.035, 7, 6),
        skinMaterial
      );
      shoulder.add(shoulderJoint);

      const upperArmLen = 0.48;
      const upperArm = new THREE.Mesh(
        createTaperedLimb(0.028, 0.021, upperArmLen, segs),
        skinMaterial
      );
      shoulder.add(upperArm);

      const elbow = new THREE.Group();
      elbow.position.set(0, -upperArmLen, 0);
      elbow.rotation.order = 'ZYX';
      shoulder.add(elbow);

      const elbowJoint = new THREE.Mesh(
        new THREE.SphereGeometry(0.025, 6, 6),
        skinMaterial
      );
      elbow.add(elbowJoint);

      const forearmLen = 0.53;
      const forearm = new THREE.Mesh(
        createTaperedLimb(0.022, 0.016, forearmLen, segs),
        skinMaterial
      );
      elbow.add(forearm);

      const wrist = new THREE.Group();
      wrist.position.set(0, -forearmLen, 0);
      wrist.rotation.order = 'ZYX';
      elbow.add(wrist);

      const palm = new THREE.Mesh(
        new THREE.BoxGeometry(0.044, 0.096, 0.019),
        skinMaterial
      );
      palm.position.set(0, -0.046, 0);
      wrist.add(palm);

      const fingers: THREE.Group[] = [];
      const fingerOffsets = [-0.018, -0.005, 0.008, 0.022];
      const fingerLengths = [0.138, 0.165, 0.148, 0.108];
      for (let f = 0; f < 4; f++) {
        const fingerGroup = new THREE.Group();
        const isThumb = f === 3;
        fingerGroup.position.set(
          isThumb ? side * -0.024 : fingerOffsets[f] * side,
          isThumb ? -0.044 : -0.09,
          isThumb ? 0.012 : 0
        );
        if (isThumb) {
          fingerGroup.rotation.z = side * -0.5;
        } else {
          fingerGroup.rotation.z = (f - 1) * side * 0.11;
        }
        const seg1 = new THREE.Mesh(
          createTaperedLimb(0.0072, 0.0052, fingerLengths[f] * 0.58, 5),
          skinMaterial
        );
        seg1.rotation.x = 0.16;
        fingerGroup.add(seg1);

        const seg2 = new THREE.Mesh(
          createTaperedLimb(0.0052, 0.003, fingerLengths[f] * 0.48, 5),
          skinMaterial
        );
        seg2.position.set(0, -fingerLengths[f] * 0.56, 0.012);
        seg2.rotation.x = 0.36;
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
      this.rig.leftEyePivot.rotation.set(0, -0.15, -0.12);
      this.rig.rightEyePivot.rotation.set(0, 0.15, 0.12);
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
        new THREE.Euler(pitch, yaw + side * 0.15, side * 0.12, 'YXZ')
      );
      eye.quaternion.slerp(this.eyeQuat, 0.28);
    }
  }

  setJawOpen(amount: number): void {
    const clamped = THREE.MathUtils.clamp(amount, 0, 1);
    this.rig.jawPivot.rotation.x = clamped * 0.78;
    this.rig.jawPivot.position.y = 0.042;
    this.rig.browPivot.position.y = 0.195 - clamped * 0.012;
    this.rig.browPivot.rotation.x = clamped * 0.22;
    this.rig.head.scale.set(1.16, 1.18, 1.22);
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
      mat.opacity = mat === this.catchlightMat ? 0.42 * clamped : clamped;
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
