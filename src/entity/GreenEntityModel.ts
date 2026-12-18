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
  // Slightly oversized alien cranium tapering into narrow chin
  const geo = new THREE.SphereGeometry(0.165, 16, 14);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    // Elongate vertically
    y *= 1.26;

    // Bulbous upper cranium, narrow lower jaw/chin
    if (y > 0.02) {
      const topFactor = Math.min(1, (y - 0.02) / 0.18);
      x *= 1.0 + topFactor * 0.22;
      z *= 1.0 + topFactor * 0.14;
    } else {
      const chinFactor = Math.min(1, (-y + 0.02) / 0.2);
      x *= 1.0 - chinFactor * 0.44;
      z *= 1.0 - chinFactor * 0.22;
      // Push chin slightly forward
      z += chinFactor * 0.025;
    }

    // Subtle sunken eye socket depressions in upper-front face
    if (z > 0.05 && y > -0.02 && y < 0.095 && Math.abs(x) > 0.022 && Math.abs(x) < 0.115) {
      z -= 0.022;
    }

    // Slight brow ridge
    if (z > 0.07 && y >= 0.085 && y <= 0.125 && Math.abs(x) < 0.11) {
      z += 0.014;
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
  // Shift pivot to top joint (y = 0 at top, extends down to -length)
  geo.translate(0, -length / 2, 0);
  return geo;
}

export class GreenEntityModel {
  readonly rig: GreenEntityRig;
  private tempVec = new THREE.Vector3();
  private tempLocal = new THREE.Vector3();
  private eyeQuat = new THREE.Quaternion();
  private currentOpacity = 1;

  constructor(quality: GraphicsQuality = 'medium') {
    const segs = quality === 'low' ? 6 : 8;
    const skinTex = ProceduralTextures.getEntitySkin();

    const skinMaterial = new THREE.MeshStandardMaterial({
      map: skinTex,
      color: new THREE.Color(0x9be655),
      roughness: 0.46,
      metalness: 0.05,
    });

    const darkSocketMat = new THREE.MeshStandardMaterial({
      color: 0x0b1206,
      roughness: 0.85,
      metalness: 0.0,
    });

    // Completely black glossy eyes — no pupils/irises, subtle clear reflection
    const eyeMat = new THREE.MeshStandardMaterial({
      color: 0x010102,
      roughness: 0.03,
      metalness: 0.25,
      emissive: 0x040605,
      emissiveIntensity: 0.25,
    });

    // Tiny subtle catchlight dot on cornea curvature (purely specular feel in dark rooms)
    const catchlightMat = new THREE.MeshBasicMaterial({
      color: 0x778877,
      transparent: true,
      opacity: 0.28,
    });

    const mouthVoidMat = new THREE.MeshBasicMaterial({
      color: 0x020202,
    });

    const toothMat = new THREE.MeshStandardMaterial({
      color: 0xb7b392,
      roughness: 0.4,
      metalness: 0.05,
    });

    const allFadeMaterials: THREE.Material[] = [
      skinMaterial,
      darkSocketMat,
      eyeMat,
      mouthVoidMat,
      toothMat,
    ];

    const root = new THREE.Group();
    root.name = 'TheGreenEntity';

    // Pelvis sits ~1.18m high (unnaturally long legs!)
    const pelvis = new THREE.Group();
    pelvis.position.set(0, 1.18, 0);
    root.add(pelvis);

    const pelvisMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.095, 0.075, 0.14, segs),
      skinMaterial
    );
    pelvisMesh.scale.set(1.25, 1, 0.85);
    pelvis.add(pelvisMesh);

    // Extremely thin lower spine / waist
    const spine = new THREE.Group();
    spine.position.set(0, 0.06, 0);
    pelvis.add(spine);

    const waistMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.07, 0.065, 0.26, segs),
      skinMaterial
    );
    waistMesh.position.set(0, 0.13, 0);
    waistMesh.scale.set(1.15, 1, 0.78);
    spine.add(waistMesh);

    // Narrow ribcage / chest
    const chest = new THREE.Group();
    chest.position.set(0, 0.25, 0);
    spine.add(chest);

    const chestMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.135, 0.072, 0.28, segs),
      skinMaterial
    );
    chestMesh.position.set(0, 0.14, 0);
    chestMesh.scale.set(1.15, 1, 0.74);
    chest.add(chestMesh);

    // Thin shoulder bar for spindly collarbone silhouette
    const collarMesh = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.032, 0.28, 4, segs),
      skinMaterial
    );
    collarMesh.rotation.z = Math.PI / 2;
    collarMesh.position.set(0, 0.26, 0);
    chest.add(collarMesh);

    // Long slender neck
    const neck = new THREE.Group();
    neck.position.set(0, 0.28, 0.01);
    chest.add(neck);

    const neckMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.042, 0.052, 0.14, segs),
      skinMaterial
    );
    neckMesh.position.set(0, 0.065, 0);
    neck.add(neckMesh);

    // Slightly oversized head
    const head = new THREE.Group();
    head.position.set(0, 0.13, 0.015);
    neck.add(head);

    const skullMesh = new THREE.Mesh(createDeformedSkullGeometry(), skinMaterial);
    skullMesh.position.set(0, 0.11, 0);
    head.add(skullMesh);

    // Sunken dark eye sockets + large glossy black almond eyes
    const buildEye = (side: -1 | 1): THREE.Group => {
      const eyePivot = new THREE.Group();
      eyePivot.position.set(side * 0.062, 0.135, 0.125);
      // Almond tilt (outer edge angled slightly up)
      eyePivot.rotation.z = side * 0.22;
      eyePivot.rotation.y = side * 0.14;
      head.add(eyePivot);

      const socket = new THREE.Mesh(
        new THREE.SphereGeometry(0.046, 10, 8),
        darkSocketMat
      );
      socket.scale.set(1.22, 0.86, 0.45);
      socket.position.z = -0.008;
      eyePivot.add(socket);

      const eyeball = new THREE.Mesh(
        new THREE.SphereGeometry(0.042, 12, 10),
        eyeMat
      );
      eyeball.scale.set(1.18, 0.78, 0.56);
      eyePivot.add(eyeball);

      // Subtle glossy cornea reflection glint
      const glint = new THREE.Mesh(
        new THREE.SphereGeometry(0.007, 6, 6),
        catchlightMat
      );
      glint.position.set(-0.012, 0.011, 0.023);
      eyePivot.add(glint);

      return eyePivot;
    };

    const leftEyePivot = buildEye(-1);
    const rightEyePivot = buildEye(1);

    // Subtle slit nostrils
    for (const side of [-1, 1] as const) {
      const nostril = new THREE.Mesh(
        new THREE.SphereGeometry(0.008, 6, 6),
        darkSocketMat
      );
      nostril.scale.set(0.6, 1.3, 0.6);
      nostril.position.set(side * 0.012, 0.075, 0.155);
      head.add(nostril);
    }

    // Wide black-interior mouth with fixed smile + articulating jaw for jumpscare!
    // Recessed upper mouth void so teeth sit cleanly in front of the blackness
    const mouthCavity = new THREE.Mesh(
      new THREE.SphereGeometry(0.082, 12, 10),
      mouthVoidMat
    );
    mouthCavity.scale.set(1.08, 0.58, 0.65);
    mouthCavity.position.set(0, 0.014, 0.078);
    head.add(mouthCavity);

    // Wide curved upper smile lip rim
    const upperSmile = new THREE.Mesh(
      new THREE.TorusGeometry(0.076, 0.0075, 6, 14, Math.PI),
      darkSocketMat
    );
    upperSmile.rotation.x = Math.PI * 0.92;
    upperSmile.position.set(0, 0.025, 0.129);
    upperSmile.scale.set(1.16, 0.42, 0.65);
    head.add(upperSmile);

    // Upper irregular small teeth (positioned cleanly in front of mouthCavity)
    const toothGeo = new THREE.ConeGeometry(0.0052, 0.017, 4);
    for (let i = -5; i <= 5; i++) {
      const angle = (i / 5.5) * 1.05;
      const tooth = new THREE.Mesh(toothGeo, toothMat);
      tooth.rotation.x = Math.PI; // point down
      const jitter = ((Math.abs(i * 37) % 5) - 2) * 0.0012;
      tooth.scale.y = 0.8 + ((Math.abs(i * 19) % 4) * 0.16);
      tooth.position.set(
        Math.sin(angle) * 0.068,
        0.014 + Math.abs(i) * 0.0022 + jitter,
        0.132 - (1 - Math.cos(angle)) * 0.044
      );
      head.add(tooth);
    }

    // Articulated Lower Jaw (drops wide open during SCARE!)
    const jawPivot = new THREE.Group();
    jawPivot.position.set(0, 0.012, 0.042);
    head.add(jawPivot);

    // Pitch-black inner throat attached to jaw so wide opening stays seamlessly black inside
    const jawBlackInterior = new THREE.Mesh(
      new THREE.CylinderGeometry(0.062, 0.046, 0.085, 10),
      mouthVoidMat
    );
    jawBlackInterior.scale.set(1.12, 1, 0.85);
    jawBlackInterior.position.set(0, 0.016, 0.048);
    jawPivot.add(jawBlackInterior);

    const lowerChin = new THREE.Mesh(
      new THREE.SphereGeometry(0.066, 10, 8),
      skinMaterial
    );
    lowerChin.scale.set(0.98, 0.62, 1.04);
    lowerChin.position.set(0, -0.032, 0.055);
    jawPivot.add(lowerChin);

    // Dark lower lip rim sitting below lower teeth along chin edge
    const lowerSmileLip = new THREE.Mesh(
      new THREE.TorusGeometry(0.068, 0.0065, 6, 14, Math.PI),
      darkSocketMat
    );
    lowerSmileLip.rotation.x = Math.PI * 0.08;
    lowerSmileLip.rotation.z = Math.PI;
    lowerSmileLip.position.set(0, -0.008, 0.087);
    lowerSmileLip.scale.set(1.12, 0.36, 0.65);
    jawPivot.add(lowerSmileLip);

    // Lower jaw irregular small teeth
    for (let i = -4; i <= 4; i++) {
      const angle = (i / 4.5) * 0.98;
      const tooth = new THREE.Mesh(toothGeo, toothMat);
      tooth.scale.y = 0.78 + ((Math.abs(i * 23) % 4) * 0.16);
      tooth.position.set(
        Math.sin(angle) * 0.062,
        0.003 + Math.abs(i) * 0.0018,
        0.089 - (1 - Math.cos(angle)) * 0.04
      );
      jawPivot.add(tooth);
    }

    // Helper to build ultra-long arms with bony hands & 4 spindly fingers
    const buildArm = (side: -1 | 1): ArmRig => {
      const shoulder = new THREE.Group();
      shoulder.position.set(side * 0.175, 0.255, 0);
      chest.add(shoulder);

      const shoulderJoint = new THREE.Mesh(
        new THREE.SphereGeometry(0.036, 7, 6),
        skinMaterial
      );
      shoulder.add(shoulderJoint);

      const upperArmLen = 0.47;
      const upperArm = new THREE.Mesh(
        createTaperedLimb(0.031, 0.024, upperArmLen, segs),
        skinMaterial
      );
      shoulder.add(upperArm);

      const elbow = new THREE.Group();
      elbow.position.set(0, -upperArmLen, 0);
      shoulder.add(elbow);

      const elbowJoint = new THREE.Mesh(
        new THREE.SphereGeometry(0.027, 6, 6),
        skinMaterial
      );
      elbow.add(elbowJoint);

      const forearmLen = 0.51;
      const forearm = new THREE.Mesh(
        createTaperedLimb(0.025, 0.018, forearmLen, segs),
        skinMaterial
      );
      elbow.add(forearm);

      const wrist = new THREE.Group();
      wrist.position.set(0, -forearmLen, 0);
      elbow.add(wrist);

      // Elongated bony palm
      const palm = new THREE.Mesh(
        new THREE.BoxGeometry(0.046, 0.095, 0.02),
        skinMaterial
      );
      palm.position.set(0, -0.045, 0);
      wrist.add(palm);

      // 4 long, spindly fingers
      const fingers: THREE.Group[] = [];
      const fingerOffsets = [-0.018, -0.006, 0.007, 0.02];
      const fingerLengths = [0.115, 0.138, 0.125, 0.092];
      for (let f = 0; f < 4; f++) {
        const fingerGroup = new THREE.Group();
        const isThumb = f === 3;
        fingerGroup.position.set(
          isThumb ? side * -0.024 : fingerOffsets[f] * side,
          isThumb ? -0.045 : -0.09,
          isThumb ? 0.01 : 0
        );
        if (isThumb) {
          fingerGroup.rotation.z = side * -0.45;
        } else {
          fingerGroup.rotation.z = (f - 1) * side * 0.08;
        }
        const fMesh = new THREE.Mesh(
          createTaperedLimb(0.0075, 0.0035, fingerLengths[f], 5),
          skinMaterial
        );
        fMesh.rotation.x = 0.22; // slightly curled claw-like fingers
        fingerGroup.add(fMesh);
        wrist.add(fingerGroup);
        fingers.push(fingerGroup);
      }

      return { shoulder, elbow, wrist, fingers };
    };

    const leftArm = buildArm(-1);
    const rightArm = buildArm(1);

    // Helper to build unnaturally long bent-knee legs
    const buildLeg = (side: -1 | 1): LegRig => {
      const hip = new THREE.Group();
      hip.position.set(side * 0.095, -0.03, 0);
      pelvis.add(hip);

      const thighLen = 0.61;
      const thigh = new THREE.Mesh(
        createTaperedLimb(0.052, 0.036, thighLen, segs),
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

      const shinLen = 0.62;
      const shin = new THREE.Mesh(
        createTaperedLimb(0.036, 0.022, shinLen, segs),
        skinMaterial
      );
      knee.add(shin);

      const ankle = new THREE.Group();
      ankle.position.set(0, -shinLen, 0);
      knee.add(ankle);

      // Long flat eerie foot
      const foot = new THREE.Mesh(
        new THREE.BoxGeometry(0.068, 0.038, 0.21),
        skinMaterial
      );
      foot.position.set(0, -0.015, 0.065);
      ankle.add(foot);

      return { hip, knee, ankle };
    };

    const leftLeg = buildLeg(-1);
    const rightLeg = buildLeg(1);

    // Enable shadow casting cleanly on meshes (renderer decides whether shadows are enabled)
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

  /**
   * Make the glossy black eyes subtly orient toward a world position
   * without moving the head.
   */
  updateEyeGaze(targetWorldPos: THREE.Vector3 | null): void {
    if (!targetWorldPos) {
      this.rig.leftEyePivot.rotation.set(0, -0.14, -0.22);
      this.rig.rightEyePivot.rotation.set(0, 0.14, 0.22);
      return;
    }

    for (const [eye, side] of [
      [this.rig.leftEyePivot, -1],
      [this.rig.rightEyePivot, 1],
    ] as const) {
      this.rig.head.getWorldPosition(this.tempVec);
      this.tempLocal.copy(targetWorldPos);
      this.rig.head.worldToLocal(this.tempLocal);

      // Compute yaw/pitch relative to head front (+Z)
      const dx = this.tempLocal.x - eye.position.x;
      const dy = this.tempLocal.y - eye.position.y;
      const dz = Math.max(0.1, this.tempLocal.z - eye.position.z);

      const yaw = THREE.MathUtils.clamp(Math.atan2(dx, dz), -0.42, 0.42);
      const pitch = THREE.MathUtils.clamp(-Math.atan2(dy, dz), -0.3, 0.3);

      this.eyeQuat.setFromEuler(
        new THREE.Euler(pitch, yaw + side * 0.14, side * 0.22, 'YXZ')
      );
      eye.quaternion.slerp(this.eyeQuat, 0.25);
    }
  }

  setJawOpen(amount: number): void {
    const clamped = THREE.MathUtils.clamp(amount, 0, 1);
    // Drop jaw down unnaturally wide for SCARE
    this.rig.jawPivot.rotation.x = clamped * 0.88;
    this.rig.jawPivot.position.y = 0.012 - clamped * 0.022;
  }

  setOpacity(alpha: number): void {
    const clamped = THREE.MathUtils.clamp(alpha, 0, 1);
    if (Math.abs(clamped - this.currentOpacity) < 0.005 && !(clamped === 0 && this.rig.root.visible)) {
      return;
    }
    this.currentOpacity = clamped;
    this.rig.root.visible = clamped > 0.02;
    const isTransparent = clamped < 0.99;

    for (const mat of this.rig.allFadeMaterials) {
      mat.transparent = isTransparent;
      mat.opacity = clamped;
      mat.depthWrite = !isTransparent;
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
