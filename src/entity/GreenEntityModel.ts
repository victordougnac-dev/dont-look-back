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

function createDeformedSkullGeometry(): THREE.BufferGeometry {
  // Slightly oversized alien cranium tapering into narrow cheekbones & chin
  const geo = new THREE.SphereGeometry(0.168, 18, 16);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    y *= 1.28;

    // Bulbous cranium, gaunt cheeks, narrow chin
    if (y > 0.02) {
      const topFactor = Math.min(1, (y - 0.02) / 0.18);
      x *= 1.0 + topFactor * 0.24;
      z *= 1.0 + topFactor * 0.15;
    } else {
      const chinFactor = Math.min(1, (-y + 0.02) / 0.2);
      x *= 1.0 - chinFactor * 0.46;
      z *= 1.0 - chinFactor * 0.2;
      z += chinFactor * 0.028;
    }

    // Hollow cheeks below eyes
    if (z > 0.04 && y > -0.05 && y < 0.03 && Math.abs(x) > 0.05) {
      x *= 0.92;
      z -= 0.014;
    }

    // Deep sunken eye sockets
    if (z > 0.05 && y > -0.015 && y < 0.105 && Math.abs(x) > 0.02 && Math.abs(x) < 0.12) {
      z -= 0.026;
    }

    // Defined brow ridge
    if (z > 0.07 && y >= 0.09 && y <= 0.13 && Math.abs(x) < 0.115) {
      z += 0.018;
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

    const skinMaterial = new THREE.MeshStandardMaterial({
      map: skinTex,
      bumpMap: skinBump,
      bumpScale: quality !== 'low' ? 0.022 : 0,
      color: new THREE.Color(0x9be655),
      roughness: 0.44,
      metalness: 0.05,
    });

    const darkSocketMat = new THREE.MeshStandardMaterial({
      color: 0x091005,
      roughness: 0.85,
      metalness: 0.0,
    });

    // Subtle dark red inner-gum / mouth corner accent (no graphic gore)
    const darkRedGumMat = new THREE.MeshStandardMaterial({
      color: 0x3a0b0b,
      roughness: 0.55,
      metalness: 0.05,
    });

    // Completely black glossy eyes — no pupils/irises, clear specular sheen
    const eyeMat = new THREE.MeshStandardMaterial({
      color: 0x010102,
      roughness: 0.025,
      metalness: 0.28,
      emissive: 0x040705,
      emissiveIntensity: 0.25,
    });

    const catchlightMat = new THREE.MeshBasicMaterial({
      color: 0x8fa38c,
      transparent: true,
      opacity: 0.34,
    });
    this.catchlightMat = catchlightMat;

    const mouthVoidMat = new THREE.MeshBasicMaterial({
      color: 0x020202,
    });

    const toothMat = new THREE.MeshStandardMaterial({
      color: 0xc2bea0,
      roughness: 0.35,
      metalness: 0.06,
    });

    const allFadeMaterials: THREE.Material[] = [
      skinMaterial,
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
      new THREE.CylinderGeometry(0.04, 0.05, 0.145, segs),
      skinMaterial
    );
    neckMesh.position.set(0, 0.068, 0);
    neck.add(neckMesh);

    const head = new THREE.Group();
    head.position.set(0, 0.135, 0.015);
    head.rotation.order = 'YXZ';
    neck.add(head);

    const skullMesh = new THREE.Mesh(createDeformedSkullGeometry(), skinMaterial);
    skullMesh.position.set(0, 0.11, 0);
    head.add(skullMesh);

    // Subtle articulated brow ridge for smooth transition from cheerful smile to intense glare
    const browPivot = new THREE.Group();
    browPivot.position.set(0, 0.195, 0.125);
    head.add(browPivot);
    const browMesh = new THREE.Mesh(
      new THREE.BoxGeometry(0.16, 0.018, 0.045),
      darkSocketMat
    );
    browMesh.scale.set(1, 0.75, 0.8);
    browPivot.add(browMesh);

    const buildEye = (side: -1 | 1): THREE.Group => {
      const eyePivot = new THREE.Group();
      eyePivot.position.set(side * 0.063, 0.136, 0.126);
      eyePivot.rotation.z = side * 0.24;
      eyePivot.rotation.y = side * 0.14;
      head.add(eyePivot);

      const socket = new THREE.Mesh(
        new THREE.SphereGeometry(0.048, 10, 8),
        darkSocketMat
      );
      socket.scale.set(1.24, 0.88, 0.45);
      socket.position.z = -0.008;
      eyePivot.add(socket);

      const eyeball = new THREE.Mesh(
        new THREE.SphereGeometry(0.044, 12, 10),
        eyeMat
      );
      eyeball.scale.set(1.2, 0.8, 0.58);
      eyePivot.add(eyeball);

      const glint = new THREE.Mesh(
        new THREE.SphereGeometry(0.007, 6, 6),
        catchlightMat
      );
      glint.position.set(-0.013, 0.012, 0.025);
      eyePivot.add(glint);

      return eyePivot;
    };

    const leftEyePivot = buildEye(-1);
    const rightEyePivot = buildEye(1);

    for (const side of [-1, 1] as const) {
      const nostril = new THREE.Mesh(
        new THREE.SphereGeometry(0.0075, 6, 6),
        darkSocketMat
      );
      nostril.scale.set(0.55, 1.35, 0.6);
      nostril.position.set(side * 0.012, 0.074, 0.157);
      head.add(nostril);
    }

    // Wide black-interior mouth with subtle dark red gum/corner accents
    const mouthCavity = new THREE.Mesh(
      new THREE.SphereGeometry(0.086, 12, 10),
      mouthVoidMat
    );
    mouthCavity.scale.set(1.12, 0.6, 0.66);
    mouthCavity.position.set(0, 0.013, 0.078);
    head.add(mouthCavity);

    const upperGum = new THREE.Mesh(
      new THREE.TorusGeometry(0.075, 0.0065, 6, 14, Math.PI),
      darkRedGumMat
    );
    upperGum.rotation.x = Math.PI * 0.92;
    upperGum.position.set(0, 0.022, 0.126);
    upperGum.scale.set(1.16, 0.4, 0.64);
    head.add(upperGum);

    const upperSmile = new THREE.Mesh(
      new THREE.TorusGeometry(0.079, 0.007, 6, 14, Math.PI),
      darkSocketMat
    );
    upperSmile.rotation.x = Math.PI * 0.92;
    upperSmile.position.set(0, 0.026, 0.13);
    upperSmile.scale.set(1.18, 0.44, 0.65);
    head.add(upperSmile);

    const toothGeo = new THREE.ConeGeometry(0.005, 0.02, 4);
    for (let i = -6; i <= 6; i++) {
      const angle = (i / 6.2) * 1.12;
      const tooth = new THREE.Mesh(toothGeo, toothMat);
      tooth.rotation.x = Math.PI;
      const jitter = ((Math.abs(i * 37) % 5) - 2) * 0.0014;
      tooth.scale.y = 0.8 + ((Math.abs(i * 19) % 4) * 0.18);
      tooth.position.set(
        Math.sin(angle) * 0.071,
        0.012 + Math.abs(i) * 0.0023 + jitter,
        0.132 - (1 - Math.cos(angle)) * 0.046
      );
      head.add(tooth);
    }

    const jawPivot = new THREE.Group();
    jawPivot.position.set(0, 0.012, 0.042);
    head.add(jawPivot);

    const jawBlackInterior = new THREE.Mesh(
      new THREE.CylinderGeometry(0.066, 0.048, 0.095, 10),
      mouthVoidMat
    );
    jawBlackInterior.scale.set(1.15, 1, 0.86);
    jawBlackInterior.position.set(0, 0.016, 0.048);
    jawPivot.add(jawBlackInterior);

    const lowerChin = new THREE.Mesh(
      new THREE.SphereGeometry(0.065, 10, 8),
      skinMaterial
    );
    lowerChin.scale.set(0.96, 0.62, 1.04);
    lowerChin.position.set(0, -0.032, 0.055);
    jawPivot.add(lowerChin);

    const lowerGum = new THREE.Mesh(
      new THREE.TorusGeometry(0.067, 0.0055, 6, 14, Math.PI),
      darkRedGumMat
    );
    lowerGum.rotation.x = Math.PI * 0.08;
    lowerGum.rotation.z = Math.PI;
    lowerGum.position.set(0, -0.004, 0.084);
    lowerGum.scale.set(1.12, 0.34, 0.64);
    jawPivot.add(lowerGum);

    const lowerSmileLip = new THREE.Mesh(
      new THREE.TorusGeometry(0.069, 0.0065, 6, 14, Math.PI),
      darkSocketMat
    );
    lowerSmileLip.rotation.x = Math.PI * 0.08;
    lowerSmileLip.rotation.z = Math.PI;
    lowerSmileLip.position.set(0, -0.009, 0.088);
    lowerSmileLip.scale.set(1.13, 0.36, 0.65);
    jawPivot.add(lowerSmileLip);

    for (let i = -5; i <= 5; i++) {
      const angle = (i / 5.2) * 1.04;
      const tooth = new THREE.Mesh(toothGeo, toothMat);
      tooth.scale.y = 0.78 + ((Math.abs(i * 23) % 4) * 0.18);
      tooth.position.set(
        Math.sin(angle) * 0.064,
        0.003 + Math.abs(i) * 0.0019,
        0.089 - (1 - Math.cos(angle)) * 0.042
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
