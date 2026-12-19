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
  // Reference-matched sleek alien head (download_2.webp / 215332.png):
  // - Smooth egg/pear crown slightly narrower than the eye-cheek temples (NO bloated forehead!)
  // - Widest across the eyes & upper cheeks (~0.29m wide, matching ~0.85x shoulder width)
  // - Smooth twin brow arches + gentle forward-sloping snout
  // - Clean heart/alien V-taper into a compact chin & slender neck
  const geo = new THREE.SphereGeometry(0.144, 32, 26);
  const pos = geo.attributes.position;

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    // Compact vertical egg proportions (~0.335m tall)
    y *= 1.16;

    if (y > 0.018) {
      // Smooth dome curving gently inward toward top crown (never mushrooming wider than cheeks)
      const topT = Math.min(1, (y - 0.018) / 0.15);
      x *= 1.04 - Math.pow(topT, 1.55) * 0.24;
      z *= 1.02 - Math.pow(topT, 1.9) * 0.12;
      if (z < -0.015) {
        z -= topT * 0.01;
      }
    } else {
      // Sleek V-taper down toward chin & neck
      const lowT = Math.min(1, (-y + 0.018) / 0.15);
      if (z < 0.01) {
        x *= 1.0 - lowT * 0.52;
      } else {
        x *= 1.02 - lowT * 0.34;
      }
      z *= 1.0 - lowT * 0.16;
    }

    // Smooth occipital underside tapering neatly onto the top of the slender neck
    if (y < -0.105) {
      y = -0.105 + (y + 0.105) * 0.24;
    }

    if (z > 0.01) {
      const absX = Math.abs(x);

      // 1. Soft orbital cradles seated flush inside the wide eye-temples
      const eyeDx = (absX - 0.054) / 0.044;
      const eyeDy = (y - 0.018) / 0.036;
      const eyeDistSq = eyeDx * eyeDx + eyeDy * eyeDy;
      if (eyeDistSq < 1.4) {
        z -= Math.exp(-eyeDistSq * 1.65) * 0.018;
      }

      // 2. Smooth frog-alien upper brow arches framing each eye (download_2.webp)
      const browDx = (absX - 0.052) / 0.048;
      const browDy = (y - 0.062) / 0.022;
      const browDistSq = browDx * browDx + browDy * browDy;
      if (browDistSq < 1.5) {
        z += Math.exp(-browDistSq * 1.7) * 0.019;
      }

      // 3. Smooth broad forward-sloping alien snout / nose bridge down to upper lip
      const snoutDx = absX / 0.044;
      const snoutDy = (y + 0.014) / 0.044;
      const snoutSq = snoutDx * snoutDx + snoutDy * snoutDy;
      if (snoutSq < 2.2) {
        const snoutLift = Math.exp(-snoutSq * 1.2);
        const lowerBridge = 0.68 + 0.32 * Math.max(0, 1 - Math.abs(y + 0.022) / 0.035);
        z += snoutLift * lowerBridge * 0.038;
        const nosDx = (absX - 0.012) / 0.0055;
        const nosDy = (y + 0.03) / 0.006;
        const nosSq = nosDx * nosDx + nosDy * nosDy;
        if (nosSq < 1.25) {
          z -= Math.exp(-nosSq * 1.8) * 0.006;
        }
      }

      // 4. Subtle cheekbones curving seamlessly into the wide smile
      const cheekDx = (absX - 0.078) / 0.036;
      const cheekDy = (y + 0.008) / 0.028;
      const cheekSq = cheekDx * cheekDx + cheekDy * cheekDy;
      if (cheekSq < 1.5) {
        const cLift = Math.exp(-cheekSq * 1.65);
        z += cLift * 0.013;
        x += Math.sign(x) * cLift * 0.007;
      }

      // 5. Smooth tear-free concave mouth recess under the curved upper smile lip
      const mT = Math.max(0, 1 - absX / 0.09);
      const smileCurveY = -0.05 + Math.pow(1 - mT, 1.6) * 0.026;
      if (mT > 0.02) {
        const distBelow = smileCurveY - y;
        if (distBelow > 0) {
          const pocket = Math.min(1, distBelow / 0.036) * Math.pow(Math.min(1, mT * 1.9), 1.35);
          const frontFactor = Math.min(1, Math.max(0, (z - 0.015) / 0.05));
          const recess = pocket * frontFactor;
          z -= recess * 0.074;
          y += recess * 0.008;
        } else if (absX < 0.088) {
          const lipDist = (y - smileCurveY) / 0.011;
          if (lipDist >= 0 && lipDist < 1.3) {
            z += Math.exp(-lipDist * lipDist * 2.1) * 0.006 * mT;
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
  // Compact V-tapered alien mandible tucked cleanly inside cheek lines (download_2.webp)
  const geo = new THREE.SphereGeometry(0.068, 22, 16);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    x *= 1.1;
    y *= 0.56;
    z *= 1.2;

    if (z > 0.01) {
      const chinT = Math.min(1, (z - 0.01) / 0.075);
      x *= 1.0 - chinT * 0.42;
    }
    if (y > 0.003) {
      const centerT = Math.max(0, 1 - Math.abs(x) / 0.07);
      y = 0.003 + (y - 0.003) * (0.28 - centerT * 0.2);
    }
    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

function createSculptedPelvisGeometry(): THREE.BufferGeometry {
  // Continuous organic hip-basin & groin saddle so thighs emerge seamlessly from bottom-sides
  const geo = new THREE.SphereGeometry(0.098, 18, 14);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    x *= 1.08;
    y *= 1.14;
    z *= 0.72;

    // Slightly flare outer hip sockets around y = -0.02, taper cleanly at top waist & bottom crotch
    if (y > 0.02) {
      const topT = Math.min(1, (y - 0.02) / 0.09);
      x *= 1.0 - topT * 0.28;
    } else if (y < -0.03) {
      const botT = Math.min(1, (-y - 0.03) / 0.08);
      x *= 1.0 - botT * 0.14;
      z *= 1.0 - botT * 0.12;
    }

    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

function createSculptedChestGeometry(radialSegs: number): THREE.BufferGeometry {
  // Slim alien torso with smoothly rounded shoulders tapering down into waist & neck (215332.png)
  const geo = new THREE.CylinderGeometry(0.118, 0.056, 0.28, radialSegs + 6, 16);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    x *= 1.12;
    z *= 0.72;

    // Smooth dome-like shoulder/clavicle taper at top (no sharp cylinder cap)
    if (y > 0.075) {
      const topT = Math.min(1, (y - 0.075) / 0.065);
      const shrink = 1.0 - Math.pow(topT, 1.4) * 0.48;
      x *= shrink;
      z *= shrink;
    }

    // Subtle organic rib ripples across upper/mid front chest
    if (z > 0.01 && y > -0.09 && y < 0.08) {
      const ribWave = Math.sin((y + 0.09) * 82) * 0.004;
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
  private horrorMorph = 1;
  private lastJawAmount = 0;
  private quality: GraphicsQuality;

  private catchlightMat: THREE.MeshBasicMaterial;
  private horrorEyeOverlayMat: THREE.MeshStandardMaterial;
  private faceMaterial: THREE.MeshStandardMaterial;
  private darkSocketMat: THREE.MeshStandardMaterial;
  private innerMouthBackdrop: THREE.Mesh;
  private upperTeethGroup: THREE.Group;
  private lowerTeethGroup: THREE.Group;

  constructor(quality: GraphicsQuality = 'medium') {
    this.quality = quality;
    const segs = quality === 'low' ? 7 : 10;
    const skinTex = ProceduralTextures.getEntitySkin();
    const skinBump = quality !== 'low' ? ProceduralTextures.getEntityBump() : null;
    const faceTex = ProceduralTextures.getEntityFaceSkin();
    const faceBump = quality !== 'low' ? ProceduralTextures.getEntityFaceBump() : null;
    const friendlyEyeTex = ProceduralTextures.getEntityFriendlyEyeTexture();
    const horrorEyeTex = ProceduralTextures.getEntityEyeTexture();

    const skinMaterial = new THREE.MeshStandardMaterial({
      map: skinTex,
      bumpMap: skinBump,
      bumpScale: quality !== 'low' ? 0.038 : 0,
      color: new THREE.Color(0x9ae44e),
      roughness: 0.44,
      metalness: 0.04,
    });

    const faceMaterial = new THREE.MeshStandardMaterial({
      map: faceTex,
      bumpMap: faceBump,
      bumpScale: quality !== 'low' ? 0.044 : 0,
      color: new THREE.Color(0x9ee852),
      roughness: 0.42,
      metalness: 0.04,
    });
    this.faceMaterial = faceMaterial;

    const darkSocketMat = new THREE.MeshStandardMaterial({
      color: 0x0b1406,
      roughness: 0.72,
      metalness: 0.02,
    });
    this.darkSocketMat = darkSocketMat;

    const eyeMat = new THREE.MeshStandardMaterial({
      map: friendlyEyeTex,
      color: 0xffffff,
      roughness: 0.04,
      metalness: 0.12,
      emissive: 0x161410,
      emissiveIntensity: 0.2,
    });

    const horrorEyeOverlayMat = new THREE.MeshStandardMaterial({
      map: horrorEyeTex,
      color: 0xffffff,
      roughness: 0.04,
      metalness: 0.12,
      emissive: 0x18120e,
      emissiveIntensity: 0.22,
      transparent: true,
      opacity: 1,
      depthWrite: false,
    });
    this.horrorEyeOverlayMat = horrorEyeOverlayMat;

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
      horrorEyeOverlayMat,
      catchlightMat,
      mouthVoidMat,
      toothMat,
    ];

    const root = new THREE.Group();
    root.name = 'TheGreenEntity';
    root.scale.set(1.13, 1.13, 1.13);

    // Sculpted organic pelvis dome so waist & thighs emerge seamlessly with zero gaps
    const pelvis = new THREE.Group();
    pelvis.position.set(0, 1.18, 0);
    root.add(pelvis);

    const pelvisMesh = new THREE.Mesh(
      createSculptedPelvisGeometry(),
      skinMaterial
    );
    pelvisMesh.position.set(0, -0.005, 0);
    pelvis.add(pelvisMesh);

    const spine = new THREE.Group();
    spine.position.set(0, 0.06, 0);
    pelvis.add(spine);

    // Smooth waist capsule overlapping into both pelvis & chest (no sharp cylinder seam)
    const waistMesh = new THREE.Mesh(
      new THREE.CapsuleGeometry(0.056, 0.25, 4, segs),
      skinMaterial
    );
    waistMesh.position.set(0, 0.13, 0);
    waistMesh.scale.set(1.08, 1, 0.74);
    spine.add(waistMesh);

    const chest = new THREE.Group();
    chest.position.set(0, 0.255, 0);
    spine.add(chest);

    const chestMesh = new THREE.Mesh(
      createSculptedChestGeometry(segs),
      skinMaterial
    );
    chestMesh.position.set(0, 0.135, 0);
    chest.add(chestMesh);

    // Sloped organic trapezius / shoulder bridge connecting neck gently down into each shoulder socket
    for (const side of [-1, 1] as const) {
      const trap = new THREE.Mesh(
        new THREE.CapsuleGeometry(0.032, 0.145, 4, segs),
        skinMaterial
      );
      trap.rotation.z = side * (Math.PI / 2 - 0.22);
      trap.position.set(side * 0.088, 0.246, 0);
      chest.add(trap);
    }

    const neck = new THREE.Group();
    neck.position.set(0, 0.265, 0.01);
    neck.rotation.order = 'YXZ';
    chest.add(neck);

    const neckMesh = new THREE.Mesh(
      new THREE.CylinderGeometry(0.036, 0.048, 0.135, segs + 2),
      skinMaterial
    );
    neckMesh.position.set(0, 0.056, 0);
    neck.add(neckMesh);

    // Sleek reference-proportioned head (~0.29m wide vs ~0.34m shoulders, NOT giant bobblehead)
    const head = new THREE.Group();
    head.position.set(0, 0.115, 0.014);
    head.rotation.order = 'YXZ';
    head.scale.set(1.0, 1.0, 1.0);
    neck.add(head);

    const skullMesh = new THREE.Mesh(createCoherentSkullGeometry(), faceMaterial);
    skullMesh.position.set(0, 0.088, 0);
    head.add(skullMesh);

    const innerMouthBackdrop = new THREE.Mesh(
      new THREE.SphereGeometry(0.084, 16, 12),
      mouthVoidMat
    );
    innerMouthBackdrop.scale.set(0.86, 0.72, 0.56);
    innerMouthBackdrop.position.set(0, 0.034, 0.018);
    head.add(innerMouthBackdrop);
    this.innerMouthBackdrop = innerMouthBackdrop;

    const browPivot = new THREE.Group();
    browPivot.position.set(0, 0.16, 0.122);
    head.add(browPivot);

    // Eyes embedded naturally in orbital sockets matching download_2.webp proportions
    const buildEye = (side: -1 | 1): THREE.Group => {
      const eyePivot = new THREE.Group();
      eyePivot.position.set(side * 0.054, 0.106, 0.096);
      eyePivot.rotation.z = side * 0.1;
      eyePivot.rotation.y = side * 0.18;
      head.add(eyePivot);

      const eyeball = new THREE.Mesh(
        new THREE.SphereGeometry(0.04, 18, 16),
        eyeMat
      );
      eyeball.scale.set(1.06, 1.04, 0.8);
      eyePivot.add(eyeball);

      const horrorOverlay = new THREE.Mesh(
        new THREE.SphereGeometry(0.0406, 18, 16),
        horrorEyeOverlayMat
      );
      horrorOverlay.scale.set(1.06, 1.04, 0.8);
      eyePivot.add(horrorOverlay);

      const lidRim = new THREE.Mesh(
        new THREE.TorusGeometry(0.039, 0.0028, 6, 16),
        darkSocketMat
      );
      lidRim.scale.set(1.07, 1.06, 0.48);
      lidRim.position.set(0, 0, 0.005);
      eyePivot.add(lidRim);

      const glintMain = new THREE.Mesh(
        new THREE.SphereGeometry(0.0054, 6, 6),
        catchlightMat
      );
      glintMain.position.set(-0.01, 0.013, 0.031);
      eyePivot.add(glintMain);

      return eyePivot;
    };

    const leftEyePivot = buildEye(-1);
    const rightEyePivot = buildEye(1);

    // Upper teeth group (hidden at morph=0, sprouts razor teeth inside widened jaw during horror morph)
    const upperTeethGroup = new THREE.Group();
    upperTeethGroup.position.set(0, 0.044, 0);
    head.add(upperTeethGroup);
    this.upperTeethGroup = upperTeethGroup;

    const toothGeo = new THREE.ConeGeometry(0.0031, 0.016, 4);
    for (let i = -5; i <= 5; i++) {
      const angle = (i / 5.3) * 0.92;
      const tooth = new THREE.Mesh(toothGeo, toothMat);
      tooth.rotation.x = Math.PI * 0.94;
      const jitter = ((Math.abs(i * 37) % 5) - 2) * 0.0009;
      tooth.scale.y = 0.72 + ((Math.abs(i * 19) % 4) * 0.16);
      tooth.position.set(
        Math.sin(angle) * 0.056,
        -0.006 + Math.abs(i) * 0.002 + jitter,
        0.08 - (1 - Math.cos(angle)) * 0.028
      );
      upperTeethGroup.add(tooth);
    }

    // Compact coherent Lower Jaw aligned seamlessly to the V-tapered cheeks
    const jawPivot = new THREE.Group();
    jawPivot.position.set(0, 0.032, 0.008);
    head.add(jawPivot);

    const jawBlackInterior = new THREE.Mesh(
      new THREE.SphereGeometry(0.052, 12, 8),
      mouthVoidMat
    );
    jawBlackInterior.scale.set(0.92, 0.32, 0.66);
    jawBlackInterior.position.set(0, -0.003, 0.038);
    jawPivot.add(jawBlackInterior);

    const lowerJawMesh = new THREE.Mesh(createCoherentJawGeometry(), skinMaterial);
    lowerJawMesh.position.set(0, -0.024, 0.046);
    jawPivot.add(lowerJawMesh);

    const lowerTeethGroup = new THREE.Group();
    lowerTeethGroup.position.set(0, -0.004, 0);
    jawPivot.add(lowerTeethGroup);
    this.lowerTeethGroup = lowerTeethGroup;

    for (let i = -5; i <= 5; i++) {
      const angle = (i / 5.3) * 0.9;
      const tooth = new THREE.Mesh(toothGeo, toothMat);
      tooth.rotation.x = -0.08;
      tooth.scale.y = 0.68 + ((Math.abs(i * 23) % 4) * 0.16);
      tooth.position.set(
        Math.sin(angle) * 0.053,
        0.003 + Math.abs(i) * 0.0018,
        0.075 - (1 - Math.cos(angle)) * 0.026
      );
      lowerTeethGroup.add(tooth);
    }

    // Long slender alien arms connected cleanly via rounded shoulder spheres
    const buildArm = (side: -1 | 1): ArmRig => {
      const shoulder = new THREE.Group();
      shoulder.position.set(side * 0.168, 0.236, 0);
      shoulder.rotation.order = 'ZYX';
      chest.add(shoulder);

      const shoulderJoint = new THREE.Mesh(
        new THREE.SphereGeometry(0.033, 8, 7),
        skinMaterial
      );
      shoulder.add(shoulderJoint);

      const upperArmLen = 0.48;
      const upperArm = new THREE.Mesh(
        createTaperedLimb(0.027, 0.02, upperArmLen, segs),
        skinMaterial
      );
      shoulder.add(upperArm);

      const elbow = new THREE.Group();
      elbow.position.set(0, -upperArmLen, 0);
      elbow.rotation.order = 'ZYX';
      shoulder.add(elbow);

      const elbowJoint = new THREE.Mesh(
        new THREE.SphereGeometry(0.024, 7, 6),
        skinMaterial
      );
      elbow.add(elbowJoint);

      const forearmLen = 0.53;
      const forearm = new THREE.Mesh(
        createTaperedLimb(0.021, 0.015, forearmLen, segs),
        skinMaterial
      );
      elbow.add(forearm);

      const wrist = new THREE.Group();
      wrist.position.set(0, -forearmLen, 0);
      wrist.rotation.order = 'ZYX';
      elbow.add(wrist);

      const wristJoint = new THREE.Mesh(
        new THREE.SphereGeometry(0.016, 6, 5),
        skinMaterial
      );
      wrist.add(wristJoint);

      const palm = new THREE.Mesh(
        new THREE.BoxGeometry(0.044, 0.094, 0.018),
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

    // Legs seated INSIDE pelvis sides via rounded hip spheres + knees + rounded ankles -> zero gaps!
    const buildLeg = (side: -1 | 1): LegRig => {
      const hip = new THREE.Group();
      hip.position.set(side * 0.068, -0.036, 0);
      hip.rotation.order = 'ZYX';
      pelvis.add(hip);

      const hipJoint = new THREE.Mesh(
        new THREE.SphereGeometry(0.05, 10, 8),
        skinMaterial
      );
      hip.add(hipJoint);

      const thighLen = 0.62;
      const thigh = new THREE.Mesh(
        createTaperedLimb(0.048, 0.034, thighLen, segs),
        skinMaterial
      );
      hip.add(thigh);

      const knee = new THREE.Group();
      knee.position.set(0, -thighLen, 0);
      hip.add(knee);

      const kneeJoint = new THREE.Mesh(
        new THREE.SphereGeometry(0.037, 8, 7),
        skinMaterial
      );
      knee.add(kneeJoint);

      const shinLen = 0.63;
      const shin = new THREE.Mesh(
        createTaperedLimb(0.034, 0.022, shinLen, segs),
        skinMaterial
      );
      knee.add(shin);

      const ankle = new THREE.Group();
      ankle.position.set(0, -shinLen, 0);
      knee.add(ankle);

      const ankleJoint = new THREE.Mesh(
        new THREE.SphereGeometry(0.024, 7, 6),
        skinMaterial
      );
      ankle.add(ankleJoint);

      // Organic rounded midfoot & heel capsule flowing into the 4 splayed toes
      const foot = new THREE.Mesh(
        new THREE.CapsuleGeometry(0.024, 0.135, 4, 7),
        skinMaterial
      );
      foot.rotation.x = Math.PI / 2;
      foot.scale.set(1.38, 1, 0.68);
      foot.position.set(0, -0.014, 0.046);
      ankle.add(foot);

      // Four splayed rounded alien toes matching reference full-body shots
      const toeOffsets = [-0.03, -0.01, 0.01, 0.03];
      const toeSpread = [-0.24, -0.08, 0.08, 0.24];
      const toeLengths = [0.088, 0.102, 0.095, 0.078];
      for (let tIdx = 0; tIdx < 4; tIdx++) {
        const toePivot = new THREE.Group();
        toePivot.position.set(toeOffsets[tIdx] * side, -0.016, 0.114);
        toePivot.rotation.y = toeSpread[tIdx] * side;
        const toeMesh = new THREE.Mesh(
          new THREE.CapsuleGeometry(0.01, toeLengths[tIdx], 3, 5),
          skinMaterial
        );
        toeMesh.rotation.x = Math.PI / 2;
        toeMesh.position.set(0, 0, toeLengths[tIdx] * 0.45);
        toePivot.add(toeMesh);
        ankle.add(toePivot);
      }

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

    this.setHorrorMorph(1);
  }

  /**
   * 0 = clean friendly original dancing alien look (white sclera, toothless wide smile)
   * 1 = terrifying monster version (bloodshot eyes, emergent jagged teeth, huge unhinged jaw)
   */
  setHorrorMorph(morph: number): void {
    const m = THREE.MathUtils.clamp(morph, 0, 1);
    this.horrorMorph = m;

    this.horrorEyeOverlayMat.opacity = m * this.currentOpacity;
    const showTeeth = m > 0.08;
    this.upperTeethGroup.visible = showTeeth;
    this.lowerTeethGroup.visible = showTeeth;
    const tScaleY = Math.max(0.05, m * 1.42);
    this.upperTeethGroup.scale.set(1 + m * 0.24, tScaleY, 1 + m * 0.14);
    this.lowerTeethGroup.scale.set(1 + m * 0.24, tScaleY, 1 + m * 0.14);

    this.rig.skinMaterial.color
      .setHex(0xb2ee5c)
      .lerp(new THREE.Color(0x9ae44e), m);
    this.faceMaterial.color
      .setHex(0xb6f260)
      .lerp(new THREE.Color(0x9ee852), m);
    this.darkSocketMat.color
      .setHex(0x284414)
      .lerp(new THREE.Color(0x0b1406), m);

    if (this.quality !== 'low') {
      this.rig.skinMaterial.bumpScale = 0.018 + m * 0.022;
      this.faceMaterial.bumpScale = 0.02 + m * 0.026;
    }

    this.setJawOpen(this.lastJawAmount);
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
    this.lastJawAmount = clamped;
    const m = this.horrorMorph;
    const openFactor = Math.max(0, (clamped - 0.15) / 0.85);

    this.rig.jawPivot.rotation.x = clamped * (0.76 + m * 0.36);
    this.rig.jawPivot.position.y = 0.032;
    this.rig.jawPivot.scale.set(
      1 + m * openFactor * 0.32,
      1 + m * openFactor * 0.48,
      1 + m * openFactor * 0.22
    );
    this.innerMouthBackdrop.scale.set(
      0.86 + m * openFactor * 0.32,
      0.72 + m * openFactor * 0.56,
      0.56 + m * openFactor * 0.22
    );

    this.rig.browPivot.position.y = 0.16 - clamped * 0.01;
    this.rig.browPivot.rotation.x = clamped * 0.22;
    this.rig.head.scale.set(1.0, 1.0, 1.0);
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
      if (mat === this.horrorEyeOverlayMat) {
        mat.transparent = true;
        mat.opacity = this.horrorMorph * clamped;
        mat.depthWrite = false;
      } else if (mat === this.catchlightMat) {
        mat.transparent = true;
        mat.opacity = 0.46 * clamped;
        mat.depthWrite = false;
      } else {
        mat.transparent = isTransparent;
        mat.opacity = clamped;
        mat.depthWrite = !isTransparent;
      }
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
