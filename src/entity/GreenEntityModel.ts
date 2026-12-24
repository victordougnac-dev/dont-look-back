import * as THREE from 'three';
import { ProceduralTextures } from '../world/ProceduralTextures';
import { GraphicsQuality } from '../types';

export interface ArmRig {
  shoulder: THREE.Bone;
  elbow: THREE.Bone;
  wrist: THREE.Bone;
  fingers: THREE.Group[];
}

export interface LegRig {
  hip: THREE.Bone;
  knee: THREE.Bone;
  ankle: THREE.Bone;
}

export interface GreenEntityRig {
  root: THREE.Group;
  pelvis: THREE.Bone;
  spine: THREE.Bone;
  chest: THREE.Bone;
  neck: THREE.Bone;
  head: THREE.Bone;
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

interface TubeRing {
  center: THREE.Vector3;
  rx: number;
  rz: number;
  tangent?: THREE.Vector3;
  boneIndices: [number, number, number, number];
  boneWeights: [number, number, number, number];
  deform?: (theta: number, localX: number, localZ: number) => [number, number];
}

function hermite01(t: number): number {
  const c = THREE.MathUtils.clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
}

function blendTwoBones(
  boneA: number,
  boneB: number,
  t: number
): { indices: [number, number, number, number]; weights: [number, number, number, number] } {
  const wB = hermite01(t);
  const wA = 1 - wB;
  return {
    indices: [boneA, boneB, 0, 0],
    weights: [wA, wB, 0, 0],
  };
}

function createSeamlessSkinnedBodyGeometry(radialTrunk = 18, radialLimb = 10): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const skinIndices: number[] = [];
  const skinWeights: number[] = [];
  const indices: number[] = [];

  const appendTube = (rings: TubeRing[], segs: number, capStart = true, capEnd = true): void => {
    const baseVertex = positions.length / 3;
    const stride = segs + 1;

    const upFallback = new THREE.Vector3(0, 0, 1);
    const tangent = new THREE.Vector3();
    const right = new THREE.Vector3();
    const forward = new THREE.Vector3();

    for (let r = 0; r < rings.length; r++) {
      const ring = rings[r];
      if (ring.tangent) {
        tangent.copy(ring.tangent).normalize();
      } else if (r === 0) {
        tangent.subVectors(rings[1].center, ring.center).normalize();
      } else if (r === rings.length - 1) {
        tangent.subVectors(ring.center, rings[r - 1].center).normalize();
      } else {
        tangent.subVectors(rings[r + 1].center, rings[r - 1].center).normalize();
      }

      // Consistent right/forward basis without twist
      right.crossVectors(tangent, upFallback);
      if (right.lengthSq() < 1e-4) {
        right.set(1, 0, 0);
      } else {
        right.normalize();
      }
      // Make sure right points roughly +X for vertical upward/downward tubes
      if (Math.abs(tangent.y) > 0.7 && right.x < 0) {
        right.negate();
      }
      forward.crossVectors(right, tangent).normalize();

      const vCoord = r / Math.max(1, rings.length - 1);
      for (let s = 0; s <= segs; s++) {
        const theta = (s / segs) * Math.PI * 2;
        let lx = Math.cos(theta) * ring.rx;
        let lz = Math.sin(theta) * ring.rz;
        if (ring.deform) {
          const [dx, dz] = ring.deform(theta, lx, lz);
          lx += dx;
          lz += dz;
        }

        const vx = ring.center.x + right.x * lx + forward.x * lz;
        const vy = ring.center.y + right.y * lx + forward.y * lz;
        const vz = ring.center.z + right.z * lx + forward.z * lz;

        positions.push(vx, vy, vz);
        uvs.push(s / segs, vCoord);
        skinIndices.push(...ring.boneIndices);
        skinWeights.push(...ring.boneWeights);
      }
    }

    for (let r = 0; r < rings.length - 1; r++) {
      for (let s = 0; s < segs; s++) {
        const a = baseVertex + r * stride + s;
        const b = a + 1;
        const c = baseVertex + (r + 1) * stride + s;
        const d = c + 1;
        indices.push(a, c, b);
        indices.push(b, c, d);
      }
    }

    if (capStart) {
      const startCenterIdx = positions.length / 3;
      const first = rings[0];
      positions.push(first.center.x, first.center.y, first.center.z);
      uvs.push(0.5, 0);
      skinIndices.push(...first.boneIndices);
      skinWeights.push(...first.boneWeights);
      for (let s = 0; s < segs; s++) {
        indices.push(startCenterIdx, baseVertex + s, baseVertex + s + 1);
      }
    }

    if (capEnd) {
      const endCenterIdx = positions.length / 3;
      const last = rings[rings.length - 1];
      const lastRingStart = baseVertex + (rings.length - 1) * stride;
      positions.push(last.center.x, last.center.y, last.center.z);
      uvs.push(0.5, 1);
      skinIndices.push(...last.boneIndices);
      skinWeights.push(...last.boneWeights);
      for (let s = 0; s < segs; s++) {
        indices.push(endCenterIdx, lastRingStart + s + 1, lastRingStart + s);
      }
    }
  };

  // Bone indices:
  // 0 pelvis, 1 spine, 2 chest, 3 neck, 4 head
  // 5 lShoulder, 6 lElbow, 7 lWrist
  // 8 rShoulder, 9 rElbow, 10 rWrist
  // 11 lHip, 12 lKnee, 13 lAnkle
  // 14 rHip, 15 rKnee, 16 rAnkle

  // 1. CONTINUOUS TRUNK: pelvis saddle -> slender waist -> ribcage -> trapezius -> neck -> skull base
  const trunkProfiles: Array<{
    y: number;
    z: number;
    rx: number;
    rz: number;
  }> = [
    { y: 1.072, z: 0.0, rx: 0.044, rz: 0.036 },
    { y: 1.105, z: 0.0, rx: 0.082, rz: 0.058 },
    { y: 1.148, z: 0.0, rx: 0.104, rz: 0.068 },
    { y: 1.195, z: 0.002, rx: 0.094, rz: 0.064 },
    { y: 1.245, z: 0.002, rx: 0.072, rz: 0.052 },
    { y: 1.305, z: 0.004, rx: 0.061, rz: 0.046 },
    { y: 1.375, z: 0.004, rx: 0.066, rz: 0.049 },
    { y: 1.445, z: 0.005, rx: 0.084, rz: 0.058 },
    { y: 1.515, z: 0.006, rx: 0.108, rz: 0.07 },
    { y: 1.585, z: 0.006, rx: 0.124, rz: 0.077 },
    { y: 1.655, z: 0.004, rx: 0.132, rz: 0.078 },
    { y: 1.705, z: 0.006, rx: 0.094, rz: 0.06 },
    { y: 1.745, z: 0.01, rx: 0.052, rz: 0.044 },
    { y: 1.778, z: 0.012, rx: 0.038, rz: 0.036 },
    { y: 1.825, z: 0.016, rx: 0.034, rz: 0.033 },
    { y: 1.882, z: 0.022, rx: 0.031, rz: 0.031 },
  ];

  const trunkRings: TubeRing[] = trunkProfiles.map((p) => {
    let b;
    if (p.y < 1.25) {
      b = blendTwoBones(0, 1, (p.y - 1.15) / 0.1);
    } else if (p.y < 1.53) {
      b = blendTwoBones(1, 2, (p.y - 1.32) / 0.2);
    } else if (p.y < 1.79) {
      b = blendTwoBones(2, 3, (p.y - 1.67) / 0.12);
    } else {
      b = blendTwoBones(3, 4, (p.y - 1.79) / 0.09);
    }
    return {
      center: new THREE.Vector3(0, p.y, p.z),
      rx: p.rx,
      rz: p.rz,
      boneIndices: b.indices,
      boneWeights: b.weights,
      deform: (theta, lx, lz) => {
        let dx = 0;
        let dz = 0;
        // Subtle organic ribcage contour on front torso
        if (lz > 0.01 && p.y > 1.42 && p.y < 1.64) {
          dz += Math.sin((p.y - 1.42) * 84) * 0.0038 * Math.min(1, lz / 0.05);
        }
        // Smooth gentle clavicles & spine groove
        if (Math.abs(Math.sin(theta)) > 0.7 && p.y > 1.25 && p.y < 1.7 && lz < 0) {
          dz += 0.003 * (1 - Math.abs(lx) / Math.max(0.03, p.rx));
        }
        return [dx, dz];
      },
    };
  });
  appendTube(trunkRings, radialTrunk, true, true);

  // 2. CONTINUOUS ARMS: nested inside upper chest -> smooth rounded shoulders (no spiky horns!) -> forearm -> palm
  for (const side of [-1, 1] as const) {
    const shBone = side === -1 ? 5 : 8;
    const elBone = side === -1 ? 6 : 9;
    const wrBone = side === -1 ? 7 : 10;
    const chestBone = 2;

    const armSpecs: Array<{
      x: number;
      y: number;
      rx: number;
      rz: number;
      t: [number, number, number];
      blend: { indices: [number, number, number, number]; weights: [number, number, number, number] };
    }> = [
      {
        x: side * 0.088,
        y: 1.652,
        rx: 0.046,
        rz: 0.045,
        t: [side * 0.9, -0.18, 0],
        blend: blendTwoBones(chestBone, shBone, 0.0),
      },
      {
        x: side * 0.118,
        y: 1.643,
        rx: 0.038,
        rz: 0.037,
        t: [side * 0.72, -0.68, 0],
        blend: blendTwoBones(chestBone, shBone, 0.35),
      },
      {
        x: side * 0.14,
        y: 1.615,
        rx: 0.03,
        rz: 0.029,
        t: [side * 0.25, -0.97, 0],
        blend: blendTwoBones(chestBone, shBone, 0.72),
      },
      {
        x: side * 0.145,
        y: 1.565,
        rx: 0.025,
        rz: 0.025,
        t: [0, -1, 0],
        blend: blendTwoBones(chestBone, shBone, 1.0),
      },
      {
        x: side * 0.145,
        y: 1.46,
        rx: 0.023,
        rz: 0.022,
        t: [0, -1, 0],
        blend: blendTwoBones(shBone, elBone, 0.0),
      },
      // Smooth continuous elbow flex region (y = 1.31)
      {
        x: side * 0.145,
        y: 1.36,
        rx: 0.021,
        rz: 0.021,
        t: [0, -1, 0],
        blend: blendTwoBones(shBone, elBone, 0.18),
      },
      {
        x: side * 0.145,
        y: 1.31,
        rx: 0.023,
        rz: 0.023,
        t: [0, -1, 0],
        blend: blendTwoBones(shBone, elBone, 0.52),
      },
      {
        x: side * 0.145,
        y: 1.26,
        rx: 0.022,
        rz: 0.021,
        t: [0, -1, 0],
        blend: blendTwoBones(shBone, elBone, 0.86),
      },
      // Tapered smooth forearm down to wrist (y = 0.98)
      {
        x: side * 0.145,
        y: 1.15,
        rx: 0.02,
        rz: 0.019,
        t: [0, -1, 0],
        blend: blendTwoBones(elBone, wrBone, 0.0),
      },
      {
        x: side * 0.145,
        y: 1.06,
        rx: 0.017,
        rz: 0.016,
        t: [0, -1, 0],
        blend: blendTwoBones(elBone, wrBone, 0.15),
      },
      {
        x: side * 0.145,
        y: 1.01,
        rx: 0.016,
        rz: 0.015,
        t: [0, -1, 0],
        blend: blendTwoBones(elBone, wrBone, 0.45),
      },
      {
        x: side * 0.145,
        y: 0.975,
        rx: 0.017,
        rz: 0.014,
        t: [0, -1, 0],
        blend: blendTwoBones(elBone, wrBone, 0.65),
      },
      // Sculpted flattened organic palm (y = 0.90)
      {
        x: side * 0.145,
        y: 0.946,
        rx: 0.024,
        rz: 0.012,
        t: [0, -1, 0],
        blend: blendTwoBones(elBone, wrBone, 0.92),
      },
      {
        x: side * 0.145,
        y: 0.916,
        rx: 0.021,
        rz: 0.01,
        t: [0, -1, 0],
        blend: blendTwoBones(elBone, wrBone, 1.0),
      },
      {
        x: side * 0.145,
        y: 0.9,
        rx: 0.012,
        rz: 0.006,
        t: [0, -1, 0],
        blend: blendTwoBones(elBone, wrBone, 1.0),
      },
    ];

    const armRings: TubeRing[] = armSpecs.map((a) => ({
      center: new THREE.Vector3(a.x, a.y, 0),
      rx: a.rx,
      rz: a.rz,
      tangent: new THREE.Vector3(a.t[0], a.t[1], a.t[2]).normalize(),
      boneIndices: a.blend.indices,
      boneWeights: a.blend.weights,
    }));
    appendTube(armRings, radialLimb, true, true);
  }

  // 3. CONTINUOUS LEGS: nested inside pelvis hip basin -> sculpted thigh -> knee -> calf -> ankle -> rounded heel
  for (const side of [-1, 1] as const) {
    const pelvisBone = 0;
    const hipBone = side === -1 ? 11 : 14;
    const kneeBone = side === -1 ? 12 : 15;
    const ankleBone = side === -1 ? 13 : 16;

    const legSpecs: Array<{
      x: number;
      y: number;
      rx: number;
      rz: number;
      t: [number, number, number];
      blend: { indices: [number, number, number, number]; weights: [number, number, number, number] };
    }> = [
      // Nested organically inside pelvis hip basin so thigh stretches directly out of hips
      {
        x: side * 0.036,
        y: 1.182,
        rx: 0.06,
        rz: 0.055,
        t: [side * 0.45, -0.89, 0],
        blend: blendTwoBones(pelvisBone, hipBone, 0.0),
      },
      {
        x: side * 0.064,
        y: 1.142,
        rx: 0.052,
        rz: 0.049,
        t: [side * 0.28, -0.96, 0],
        blend: blendTwoBones(pelvisBone, hipBone, 0.48),
      },
      {
        x: side * 0.072,
        y: 1.07,
        rx: 0.047,
        rz: 0.046,
        t: [0, -1, 0],
        blend: blendTwoBones(pelvisBone, hipBone, 0.88),
      },
      {
        x: side * 0.072,
        y: 0.92,
        rx: 0.042,
        rz: 0.042,
        t: [0, -1, 0],
        blend: blendTwoBones(hipBone, kneeBone, 0.0),
      },
      {
        x: side * 0.072,
        y: 0.72,
        rx: 0.037,
        rz: 0.037,
        t: [0, -1, 0],
        blend: blendTwoBones(hipBone, kneeBone, 0.0),
      },
      // Smooth continuous knee bend (y = 0.57)
      {
        x: side * 0.072,
        y: 0.635,
        rx: 0.037,
        rz: 0.038,
        t: [0, -1, 0],
        blend: blendTwoBones(hipBone, kneeBone, 0.2),
      },
      {
        x: side * 0.072,
        y: 0.57,
        rx: 0.039,
        rz: 0.04,
        t: [0, -1, 0],
        blend: blendTwoBones(hipBone, kneeBone, 0.52),
      },
      {
        x: side * 0.072,
        y: 0.505,
        rx: 0.037,
        rz: 0.038,
        t: [0, -1, 0],
        blend: blendTwoBones(hipBone, kneeBone, 0.85),
      },
      // Sculpted calf contour -> slender shin -> ankle -> rounded heel (y = 0.03)
      {
        x: side * 0.072,
        y: 0.41,
        rx: 0.035,
        rz: 0.036,
        t: [0, -1, 0],
        blend: blendTwoBones(kneeBone, ankleBone, 0.0),
      },
      {
        x: side * 0.072,
        y: 0.24,
        rx: 0.027,
        rz: 0.027,
        t: [0, -1, 0],
        blend: blendTwoBones(kneeBone, ankleBone, 0.0),
      },
      {
        x: side * 0.072,
        y: 0.095,
        rx: 0.023,
        rz: 0.023,
        t: [0, -1, 0],
        blend: blendTwoBones(kneeBone, ankleBone, 0.25),
      },
      {
        x: side * 0.072,
        y: 0.04,
        rx: 0.024,
        rz: 0.025,
        t: [0, -1, 0],
        blend: blendTwoBones(kneeBone, ankleBone, 0.85),
      },
      {
        x: side * 0.072,
        y: 0.015,
        rx: 0.022,
        rz: 0.024,
        t: [0, -1, 0],
        blend: blendTwoBones(kneeBone, ankleBone, 1.0),
      },
    ];

    const legRings: TubeRing[] = legSpecs.map((l) => ({
      center: new THREE.Vector3(l.x, l.y, 0),
      rx: l.rx,
      rz: l.rz,
      tangent: new THREE.Vector3(l.t[0], l.t[1], l.t[2]).normalize(),
      boneIndices: l.blend.indices,
      boneWeights: l.blend.weights,
    }));
    appendTube(legRings, radialLimb, true, true);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndices, 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeights, 4));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function createCoherentSkullGeometry(): THREE.BufferGeometry {
  // Reference-matched sleek alien head (scary version of d8f714051a84d17b3baec24b476e0e2b.png):
  // - Smooth egg/pear crown tapering cleanly down through high cheekbones to a compact chin
  // - Large deep-set oval orbital hollows for huge pitch-black almond eyes
  // - Smooth broad forward-sloping alien snout down to wide crescent smile slit
  const geo = new THREE.SphereGeometry(0.146, 32, 26);
  const pos = geo.attributes.position;

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    // Tall sleek alien egg cranium with broad rounded forehead
    y *= 1.19;

    if (y > 0.018) {
      // Broad smooth rounded alien dome (no pointed cone top)
      const topT = Math.min(1, (y - 0.018) / 0.156);
      x *= 1.06 - Math.pow(topT, 2.35) * 0.12;
      z *= 1.02 - Math.pow(topT, 2.1) * 0.1;
      if (z < -0.015) {
        z -= topT * 0.01;
      }
    } else {
      // Sleek V-taper down toward chin & slender neck
      const lowT = Math.min(1, (-y + 0.018) / 0.156);
      if (z < 0.01) {
        x *= 1.0 - lowT * 0.54;
      } else {
        x *= 1.01 - lowT * 0.37;
      }
      z *= 1.0 - lowT * 0.16;
    }

    // Smooth occipital underside tapering neatly onto the top of the slender neck
    if (y < -0.108) {
      y = -0.108 + (y + 0.108) * 0.24;
    }

    if (z > 0.01) {
      const absX = Math.abs(x);

      // 1. Deep oversized oval eye sockets seated high & wide
      const eyeDx = (absX - 0.052) / 0.048;
      const eyeDy = (y - 0.022) / 0.044;
      const eyeDistSq = eyeDx * eyeDx + eyeDy * eyeDy;
      if (eyeDistSq < 1.5) {
        z -= Math.exp(-eyeDistSq * 1.45) * 0.024;
      }

      // 2. Smooth organic upper orbital ridge (no sharp cartoon bars)
      const browDx = (absX - 0.051) / 0.052;
      const browDy = (y - 0.068) / 0.025;
      const browDistSq = browDx * browDx + browDy * browDy;
      if (browDistSq < 1.55) {
        z += Math.exp(-browDistSq * 1.65) * 0.014;
      }

      // 3. Smooth broad forward-sloping alien snout / muzzle down to upper lip
      const snoutDx = absX / 0.054;
      const snoutDy = (y + 0.014) / 0.05;
      const snoutSq = snoutDx * snoutDx + snoutDy * snoutDy;
      if (snoutSq < 2.25) {
        const snoutLift = Math.exp(-snoutSq * 1.05);
        const lowerBridge = 0.66 + 0.34 * Math.max(0, 1 - Math.abs(y + 0.022) / 0.038);
        z += snoutLift * lowerBridge * 0.032;
        const nosDx = (absX - 0.012) / 0.0055;
        const nosDy = (y + 0.03) / 0.006;
        const nosSq = nosDx * nosDx + nosDy * nosDy;
        if (nosSq < 1.25) {
          z -= Math.exp(-nosSq * 1.8) * 0.004;
        }
      }

      // 4. Gaunt sculpted cheekbones tapering into wide crescent mouth corners
      const cheekDx = (absX - 0.08) / 0.037;
      const cheekDy = (y + 0.008) / 0.029;
      const cheekSq = cheekDx * cheekDx + cheekDy * cheekDy;
      if (cheekSq < 1.5) {
        const cLift = Math.exp(-cheekSq * 1.65);
        z += cLift * 0.014;
        x += Math.sign(x) * cLift * 0.008;
      }

      // 5. Wide tear-free concave mouth hollow under curved upper crescent smile
      const mT = Math.max(0, 1 - absX / 0.096);
      const smileCurveY = -0.049 + Math.pow(1 - mT, 1.55) * 0.028;
      if (mT > 0.02) {
        const distBelow = smileCurveY - y;
        if (distBelow > 0) {
          const pocket = Math.min(1, distBelow / 0.038) * Math.pow(Math.min(1, mT * 1.9), 1.3);
          const frontFactor = Math.min(1, Math.max(0, (z - 0.015) / 0.05));
          const recess = pocket * frontFactor;
          z -= recess * 0.078;
          y += recess * 0.008;
        } else if (absX < 0.094) {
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
  // Sleek tucked alien mandible aligned cleanly inside lower cheek contour (ref_zoom.png)
  const geo = new THREE.SphereGeometry(0.062, 22, 16);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    x *= 0.98;
    y *= 0.46;
    z *= 0.96;

    if (z > 0.008) {
      const chinT = Math.min(1, (z - 0.008) / 0.062);
      x *= 1.0 - chinT * 0.44;
    }
    if (y > 0.002) {
      const centerT = Math.max(0, 1 - Math.abs(x) / 0.064);
      y = 0.002 + (y - 0.002) * (0.24 - centerT * 0.16);
    }
    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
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

  private friendlySkinTex: THREE.CanvasTexture;
  private horrorSkinTex: THREE.CanvasTexture;
  private friendlyFaceTex: THREE.CanvasTexture;
  private horrorFaceTex: THREE.CanvasTexture;
  private usingHorrorTextures = true;

  private catchlightMat: THREE.MeshBasicMaterial;
  private horrorEyeOverlayMat: THREE.MeshStandardMaterial;
  private detailSkinMaterial: THREE.MeshStandardMaterial;
  private faceMaterial: THREE.MeshStandardMaterial;
  private darkSocketMat: THREE.MeshStandardMaterial;
  private innerMouthBackdrop: THREE.Mesh;
  private upperTeethGroup: THREE.Group;
  private lowerTeethGroup: THREE.Group;
  private lidRims: THREE.Mesh[] = [];
  private scowlBrows: THREE.Group;

  private entityBodyGroup: THREE.Group;
  private shadowVoidGroup: THREE.Group;
  private shadowVoidMat: THREE.MeshBasicMaterial;
  private shadowCoreMat: THREE.MeshBasicMaterial;
  private voidTimer = 0;
  private voidDuration = 1.05;
  private hideBodyAfterVoid = false;

  constructor(quality: GraphicsQuality = 'medium') {
    this.quality = quality;
    const radialTrunk = quality === 'low' ? 14 : 18;
    const radialLimb = quality === 'low' ? 8 : 11;
    this.friendlySkinTex = ProceduralTextures.getEntityFriendlySkin();
    this.horrorSkinTex = ProceduralTextures.getEntitySkin();
    const skinBump = quality !== 'low' ? ProceduralTextures.getEntityBump() : null;
    this.friendlyFaceTex = ProceduralTextures.getEntityFriendlyFaceSkin();
    this.horrorFaceTex = ProceduralTextures.getEntityFaceSkin();
    const faceBump = quality !== 'low' ? ProceduralTextures.getEntityFaceBump() : null;
    const friendlyEyeTex = ProceduralTextures.getEntityFriendlyEyeTexture();
    const horrorEyeTex = ProceduralTextures.getEntityEyeTexture();

    const skinMaterial = new THREE.MeshStandardMaterial({
      map: this.horrorSkinTex,
      bumpMap: skinBump,
      bumpScale: quality !== 'low' ? 0.038 : 0,
      color: new THREE.Color(0x9ae44e),
      emissive: new THREE.Color(0x060b03),
      emissiveIntensity: 0.16,
      roughness: 0.44,
      metalness: 0.04,
    });

    // Separate non-skinned clone for rigid details (jaw, fingers, feet/toes) for clean driver compatibility
    const detailSkinMaterial = skinMaterial.clone();
    this.detailSkinMaterial = detailSkinMaterial;

    const faceMaterial = new THREE.MeshStandardMaterial({
      map: this.horrorFaceTex,
      bumpMap: faceBump,
      bumpScale: quality !== 'low' ? 0.044 : 0,
      color: new THREE.Color(0x9ee852),
      emissive: new THREE.Color(0x060b03),
      emissiveIntensity: 0.16,
      roughness: 0.42,
      metalness: 0.04,
    });
    this.faceMaterial = faceMaterial;

    const darkSocketMat = new THREE.MeshStandardMaterial({
      color: 0x090404,
      roughness: 0.72,
      metalness: 0.02,
      transparent: true,
      opacity: 1,
    });
    this.darkSocketMat = darkSocketMat;

    const eyeMat = new THREE.MeshStandardMaterial({
      map: friendlyEyeTex,
      color: 0xffffff,
      roughness: 0.05,
      metalness: 0.08,
      emissive: 0x262e1e,
      emissiveIntensity: 0.28,
    });

    const horrorEyeOverlayMat = new THREE.MeshStandardMaterial({
      map: horrorEyeTex,
      color: 0xffffff,
      roughness: 0.02,
      metalness: 0.16,
      emissive: 0x050805,
      emissiveIntensity: 0.12,
      transparent: true,
      opacity: 1,
      depthWrite: false,
    });
    this.horrorEyeOverlayMat = horrorEyeOverlayMat;

    const catchlightMat = new THREE.MeshBasicMaterial({
      color: 0xeaf2e4,
      transparent: true,
      opacity: 0.42,
    });
    this.catchlightMat = catchlightMat;

    const mouthVoidMat = new THREE.MeshBasicMaterial({
      color: 0x020101,
    });

    const toothMat = new THREE.MeshStandardMaterial({
      color: 0x9c947a,
      roughness: 0.42,
      metalness: 0.04,
    });

    const allFadeMaterials: THREE.Material[] = [
      skinMaterial,
      detailSkinMaterial,
      faceMaterial,
      darkSocketMat,
      eyeMat,
      horrorEyeOverlayMat,
      catchlightMat,
      mouthVoidMat,
      toothMat,
    ];

    // Build root & bone skeleton at scale (1, 1, 1) so bind matrices are exact in root space
    const root = new THREE.Group();
    root.name = 'TheGreenEntity';

    const entityBodyGroup = new THREE.Group();
    root.add(entityBodyGroup);
    this.entityBodyGroup = entityBodyGroup;

    const pelvis = new THREE.Bone();
    pelvis.position.set(0, 1.18, 0);
    entityBodyGroup.add(pelvis);

    const spine = new THREE.Bone();
    spine.position.set(0, 0.06, 0);
    pelvis.add(spine);

    const chest = new THREE.Bone();
    chest.position.set(0, 0.255, 0);
    spine.add(chest);

    const neck = new THREE.Bone();
    neck.position.set(0, 0.265, 0.01);
    neck.rotation.order = 'YXZ';
    chest.add(neck);

    const head = new THREE.Bone();
    head.position.set(0, 0.115, 0.014);
    head.rotation.order = 'YXZ';
    neck.add(head);

    const skullMesh = new THREE.Mesh(createCoherentSkullGeometry(), faceMaterial);
    skullMesh.position.set(0, 0.088, 0);
    head.add(skullMesh);

    const innerMouthBackdrop = new THREE.Mesh(
      new THREE.SphereGeometry(0.086, 16, 12),
      mouthVoidMat
    );
    innerMouthBackdrop.scale.set(0.94, 0.48, 0.44);
    innerMouthBackdrop.position.set(0, 0.036, 0.014);
    head.add(innerMouthBackdrop);
    this.innerMouthBackdrop = innerMouthBackdrop;

    const browPivot = new THREE.Group();
    browPivot.position.set(0, 0.16, 0.122);
    head.add(browPivot);

    // Predatory scowl brow ridges visible in monster form (hidden cleanly in cheerful GIF dance form)
    const scowlBrows = new THREE.Group();
    for (const side of [-1, 1] as const) {
      const browBar = new THREE.Mesh(
        new THREE.CapsuleGeometry(0.0085, 0.044, 3, 6),
        detailSkinMaterial
      );
      browBar.position.set(side * 0.044, -0.006, 0.004);
      browBar.rotation.z = side * (Math.PI / 2 - 0.34);
      scowlBrows.add(browBar);
    }
    browPivot.add(scowlBrows);
    this.scowlBrows = scowlBrows;

    // Eyes embedded naturally in orbital sockets: bright expressive GIF eyes (m=0) -> huge glossy pitch-black alien voids (m=1)
    const buildEye = (side: -1 | 1): THREE.Group => {
      const eyePivot = new THREE.Group();
      eyePivot.position.set(side * 0.051, 0.112, 0.105);
      eyePivot.rotation.z = side * -0.08;
      eyePivot.rotation.y = side * 0.14;
      head.add(eyePivot);

      const eyeball = new THREE.Mesh(
        new THREE.SphereGeometry(0.047, 18, 16),
        eyeMat
      );
      eyeball.scale.set(1.06, 1.15, 0.78);
      eyePivot.add(eyeball);

      const horrorOverlay = new THREE.Mesh(
        new THREE.SphereGeometry(0.0478, 18, 16),
        horrorEyeOverlayMat
      );
      horrorOverlay.scale.set(1.06, 1.15, 0.78);
      eyePivot.add(horrorOverlay);

      const lidRim = new THREE.Mesh(
        new THREE.TorusGeometry(0.046, 0.0042, 6, 16),
        darkSocketMat
      );
      lidRim.scale.set(1.07, 1.15, 0.48);
      lidRim.position.set(0, 0, 0.004);
      eyePivot.add(lidRim);
      this.lidRims.push(lidRim);

      const glintMain = new THREE.Mesh(
        new THREE.SphereGeometry(0.0048, 6, 6),
        catchlightMat
      );
      glintMain.position.set(-0.012, 0.016, 0.036);
      eyePivot.add(glintMain);

      return eyePivot;
    };

    const leftEyePivot = buildEye(-1);
    const rightEyePivot = buildEye(1);

    // Upper teeth group recessed cleanly inside the dark mouth void (revealed as mouth opens)
    const upperTeethGroup = new THREE.Group();
    upperTeethGroup.position.set(0, 0.043, 0);
    head.add(upperTeethGroup);
    this.upperTeethGroup = upperTeethGroup;

    const toothGeo = new THREE.ConeGeometry(0.003, 0.019, 4);
    for (let i = -6; i <= 6; i++) {
      const angle = (i / 6.2) * 0.94;
      const tooth = new THREE.Mesh(toothGeo, toothMat);
      tooth.rotation.x = Math.PI * 0.94;
      const jitter = ((Math.abs(i * 37) % 5) - 2) * 0.001;
      const fangBoost = Math.abs(i) === 3 ? 1.28 : 1.0;
      tooth.scale.y = (0.74 + ((Math.abs(i * 19) % 4) * 0.16)) * fangBoost;
      tooth.position.set(
        Math.sin(angle) * 0.054,
        -0.004 + Math.abs(i) * 0.0017 + jitter,
        0.077 - (1 - Math.cos(angle)) * 0.026
      );
      upperTeethGroup.add(tooth);
    }

    // Compact coherent Lower Jaw aligned seamlessly to the V-tapered cheeks
    const jawPivot = new THREE.Group();
    jawPivot.position.set(0, 0.046, 0.002);
    head.add(jawPivot);

    const jawBlackInterior = new THREE.Mesh(
      new THREE.SphereGeometry(0.046, 12, 8),
      mouthVoidMat
    );
    jawBlackInterior.scale.set(0.88, 0.28, 0.62);
    jawBlackInterior.position.set(0, -0.003, 0.034);
    jawPivot.add(jawBlackInterior);

    const lowerJawMesh = new THREE.Mesh(createCoherentJawGeometry(), detailSkinMaterial);
    lowerJawMesh.scale.set(0.92, 0.92, 0.86);
    lowerJawMesh.position.set(0, -0.02, 0.036);
    jawPivot.add(lowerJawMesh);

    const lowerTeethGroup = new THREE.Group();
    lowerTeethGroup.position.set(0, -0.003, 0);
    jawPivot.add(lowerTeethGroup);
    this.lowerTeethGroup = lowerTeethGroup;

    for (let i = -6; i <= 6; i++) {
      const angle = (i / 6.2) * 0.92;
      const tooth = new THREE.Mesh(toothGeo, toothMat);
      tooth.rotation.x = -0.08;
      const fangBoost = Math.abs(i) === 3 ? 1.26 : 1.0;
      tooth.scale.y = (0.7 + ((Math.abs(i * 23) % 4) * 0.16)) * fangBoost;
      tooth.position.set(
        Math.sin(angle) * 0.052,
        0.003 + Math.abs(i) * 0.0015,
        0.073 - (1 - Math.cos(angle)) * 0.025
      );
      lowerTeethGroup.add(tooth);
    }

    // Arm bone chains (mesh comes from seamless SkinnedMesh; fingers attach cleanly into sculpted palm)
    const buildArmBones = (side: -1 | 1): ArmRig => {
      const shoulder = new THREE.Bone();
      shoulder.position.set(side * 0.125, 0.148, 0);
      shoulder.rotation.order = 'ZYX';
      chest.add(shoulder);

      const elbow = new THREE.Bone();
      elbow.position.set(0, -0.34, 0);
      elbow.rotation.order = 'ZYX';
      shoulder.add(elbow);

      const wrist = new THREE.Bone();
      wrist.position.set(0, -0.33, 0);
      wrist.rotation.order = 'ZYX';
      elbow.add(wrist);

      const fingers: THREE.Group[] = [];
      const fingerOffsets = [-0.017, -0.004, 0.009, 0.02];
      const fingerLengths = [0.088, 0.106, 0.098, 0.068];
      for (let f = 0; f < 4; f++) {
        const fingerGroup = new THREE.Group();
        const isThumb = f === 3;
        fingerGroup.position.set(
          isThumb ? side * -0.023 : fingerOffsets[f] * side,
          isThumb ? -0.028 : -0.062,
          isThumb ? 0.011 : 0
        );
        fingerGroup.rotation.z = isThumb ? side * -0.58 : (f - 1) * side * 0.18;

        const seg1 = new THREE.Mesh(
          new THREE.CapsuleGeometry(0.0086, fingerLengths[f] * 0.52, 4, 6),
          detailSkinMaterial
        );
        seg1.position.set(0, -fingerLengths[f] * 0.25, 0);
        seg1.rotation.x = 0.08;
        fingerGroup.add(seg1);

        const seg2 = new THREE.Mesh(
          new THREE.CapsuleGeometry(0.0066, fingerLengths[f] * 0.45, 4, 6),
          detailSkinMaterial
        );
        seg2.position.set(0, -fingerLengths[f] * 0.69, 0.008);
        seg2.rotation.x = 0.18;
        fingerGroup.add(seg2);

        const tipPad = new THREE.Mesh(
          new THREE.SphereGeometry(0.0084, 6, 6),
          detailSkinMaterial
        );
        tipPad.position.set(0, -fingerLengths[f] * 0.94, 0.013);
        fingerGroup.add(tipPad);

        wrist.add(fingerGroup);
        fingers.push(fingerGroup);
      }

      return { shoulder, elbow, wrist, fingers };
    };

    const leftArm = buildArmBones(-1);
    const rightArm = buildArmBones(1);

    // Leg bone chains (thighs & calves come from seamless SkinnedMesh; sculpted foot & splayed toes attach cleanly at ankle)
    const buildLegBones = (side: -1 | 1): LegRig => {
      const hip = new THREE.Bone();
      hip.position.set(side * 0.072, -0.04, 0);
      hip.rotation.order = 'ZYX';
      pelvis.add(hip);

      const knee = new THREE.Bone();
      knee.position.set(0, -0.57, 0);
      hip.add(knee);

      const ankle = new THREE.Bone();
      ankle.position.set(0, -0.54, 0);
      knee.add(ankle);

      // Wide flat frog-like alien foot flowing into 4 chunky splayed toes (ref_zoom.png)
      const foot = new THREE.Mesh(
        new THREE.CapsuleGeometry(0.027, 0.135, 4, 7),
        detailSkinMaterial
      );
      foot.rotation.x = Math.PI / 2;
      foot.scale.set(1.62, 1.05, 0.6);
      foot.position.set(0, -0.014, 0.052);
      ankle.add(foot);

      const toeOffsets = [-0.036, -0.012, 0.012, 0.036];
      const toeSpread = [-0.3, -0.1, 0.1, 0.3];
      const toeLengths = [0.088, 0.104, 0.096, 0.078];
      for (let tIdx = 0; tIdx < 4; tIdx++) {
        const toePivot = new THREE.Group();
        toePivot.position.set(toeOffsets[tIdx] * side, -0.016, 0.114);
        toePivot.rotation.y = toeSpread[tIdx] * side;
        const toeMesh = new THREE.Mesh(
          new THREE.CapsuleGeometry(0.013, toeLengths[tIdx], 3, 5),
          detailSkinMaterial
        );
        toeMesh.rotation.x = Math.PI / 2;
        toeMesh.position.set(0, 0, toeLengths[tIdx] * 0.45);
        toePivot.add(toeMesh);
        ankle.add(toePivot);
      }

      return { hip, knee, ankle };
    };

    const leftLeg = buildLegBones(-1);
    const rightLeg = buildLegBones(1);

    // Construct SINGLE seamless organic SkinnedMesh bound to all 17 bones
    const bones: THREE.Bone[] = [
      pelvis,
      spine,
      chest,
      neck,
      head,
      leftArm.shoulder,
      leftArm.elbow,
      leftArm.wrist,
      rightArm.shoulder,
      rightArm.elbow,
      rightArm.wrist,
      leftLeg.hip,
      leftLeg.knee,
      leftLeg.ankle,
      rightLeg.hip,
      rightLeg.knee,
      rightLeg.ankle,
    ];

    const bodySkinnedMesh = new THREE.SkinnedMesh(
      createSeamlessSkinnedBodyGeometry(radialTrunk, radialLimb),
      skinMaterial
    );
    bodySkinnedMesh.frustumCulled = false;
    entityBodyGroup.add(bodySkinnedMesh);

    root.updateMatrixWorld(true);
    const skeleton = new THREE.Skeleton(bones);
    bodySkinnedMesh.bind(skeleton);

    // Localized Shadow Void group (only turns pitch black right where the monster stands on vanish)
    const shadowVoidGroup = new THREE.Group();
    shadowVoidGroup.visible = false;
    root.add(shadowVoidGroup);
    this.shadowVoidGroup = shadowVoidGroup;

    const voidTex = ProceduralTextures.getShadowVoidTexture();
    const shadowVoidMat = new THREE.MeshBasicMaterial({
      map: voidTex,
      color: 0x000000,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this.shadowVoidMat = shadowVoidMat;

    const shadowCoreMat = new THREE.MeshBasicMaterial({
      color: 0x000000,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    this.shadowCoreMat = shadowCoreMat;

    const voidPlaneGeo = new THREE.PlaneGeometry(1.75, 2.55);
    for (let i = 0; i < 3; i++) {
      const plane = new THREE.Mesh(voidPlaneGeo, shadowVoidMat);
      plane.position.set(0, 1.18, 0);
      plane.rotation.y = (i * Math.PI) / 3;
      shadowVoidGroup.add(plane);
    }
    const core = new THREE.Mesh(new THREE.SphereGeometry(0.68, 12, 10), shadowCoreMat);
    core.scale.set(0.95, 1.55, 0.95);
    core.position.set(0, 1.12, 0);
    shadowVoidGroup.add(core);

    // Apply creature scale AFTER binding so boneInverses stay clean in root-local meters
    root.scale.set(1.13, 1.13, 1.13);

    entityBodyGroup.traverse((obj) => {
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
   * 0 = exact cheerful GIF dancing alien (bright smooth lime skin, white expressive eyes, toothless smile)
   * 1 = terrifying monster version (corpse-green veins, sunken black eye sockets, bloodshot rim, frowning brows, long jagged fangs)
   */
  setHorrorMorph(morph: number): void {
    const m = THREE.MathUtils.clamp(morph, 0, 1);
    this.horrorMorph = m;

    const wantHorror = m >= 0.38;
    if (wantHorror !== this.usingHorrorTextures) {
      this.usingHorrorTextures = wantHorror;
      this.rig.skinMaterial.map = wantHorror ? this.horrorSkinTex : this.friendlySkinTex;
      this.detailSkinMaterial.map = this.rig.skinMaterial.map;
      this.faceMaterial.map = wantHorror ? this.horrorFaceTex : this.friendlyFaceTex;
      this.rig.skinMaterial.needsUpdate = true;
      this.detailSkinMaterial.needsUpdate = true;
      this.faceMaterial.needsUpdate = true;
    }

    this.horrorEyeOverlayMat.opacity = m * this.currentOpacity;
    const jawTeethOpen = this.lastJawAmount > 0.14 ? Math.min(1, (this.lastJawAmount - 0.14) / 0.45) : 0;
    const showTeeth = m > 0.15 && jawTeethOpen > 0.02;
    this.upperTeethGroup.visible = showTeeth;
    this.lowerTeethGroup.visible = showTeeth;
    const tScaleY = Math.max(0.05, m * (0.25 + jawTeethOpen * 1.25));
    this.upperTeethGroup.scale.set(1 + m * 0.22, tScaleY, 1 + m * 0.12);
    this.lowerTeethGroup.scale.set(1 + m * 0.22, tScaleY, 1 + m * 0.12);

    // Keep the smooth organic brow dome from the reference alien (no cartoon brow bars)
    this.scowlBrows.visible = false;

    // Socket rims invisible in GIF alien form (m=0), deep hollow black rings at m=1
    for (const rim of this.lidRims) {
      rim.visible = m > 0.12;
    }

    this.rig.skinMaterial.color
      .setHex(0xdefca8)
      .lerp(new THREE.Color(0x86bc4b), m);
    this.detailSkinMaterial.color.copy(this.rig.skinMaterial.color);
    this.faceMaterial.color
      .setHex(0xe4ffae)
      .lerp(new THREE.Color(0x8ec351), m);

    this.rig.skinMaterial.roughness = THREE.MathUtils.lerp(0.72, 0.56, m);
    this.detailSkinMaterial.roughness = this.rig.skinMaterial.roughness;
    this.faceMaterial.roughness = THREE.MathUtils.lerp(0.7, 0.54, m);
    this.rig.skinMaterial.metalness = THREE.MathUtils.lerp(0.01, 0.03, m);
    this.detailSkinMaterial.metalness = this.rig.skinMaterial.metalness;
    this.faceMaterial.metalness = this.rig.skinMaterial.metalness;

    this.rig.skinMaterial.emissive.setHex(0x345e18).lerp(new THREE.Color(0x050803), m);
    this.rig.skinMaterial.emissiveIntensity = THREE.MathUtils.lerp(0.36, 0.12, m);
    this.detailSkinMaterial.emissive.copy(this.rig.skinMaterial.emissive);
    this.detailSkinMaterial.emissiveIntensity = this.rig.skinMaterial.emissiveIntensity;
    this.faceMaterial.emissive.copy(this.rig.skinMaterial.emissive);
    this.faceMaterial.emissiveIntensity = this.rig.skinMaterial.emissiveIntensity;

    this.darkSocketMat.color
      .setHex(0x4c7c28)
      .lerp(new THREE.Color(0x040504), m);
    this.darkSocketMat.opacity = m * this.currentOpacity;

    if (this.quality !== 'low') {
      this.rig.skinMaterial.bumpScale = 0.002 + m * 0.05;
      this.detailSkinMaterial.bumpScale = this.rig.skinMaterial.bumpScale;
      this.faceMaterial.bumpScale = 0.002 + m * 0.054;
    }

    this.setJawOpen(this.lastJawAmount);
  }

  triggerLocalBlackout(duration = 1.05, hideAfter = true): void {
    this.voidDuration = Math.max(0.45, duration);
    this.voidTimer = this.voidDuration;
    this.hideBodyAfterVoid = hideAfter;
    this.rig.root.visible = true;
    this.shadowVoidGroup.visible = true;
    this.shadowVoidGroup.scale.setScalar(0.5);
    this.shadowVoidMat.opacity = 0.35;
    this.shadowCoreMat.opacity = 0.25;
  }

  updateShadowVoid(dt: number): void {
    if (this.voidTimer <= 0) return;
    this.voidTimer = Math.max(0, this.voidTimer - dt);
    const elapsed = this.voidDuration - this.voidTimer;
    const u = elapsed / this.voidDuration;

    if (u < 0.26) {
      // Ink-black darkness surges sharply right around the monster's spot
      const k = u / 0.26;
      const ease = 1 - (1 - k) * (1 - k);
      this.shadowVoidMat.opacity = 0.98 * ease;
      this.shadowCoreMat.opacity = 0.95 * ease;
      this.shadowVoidGroup.scale.setScalar(THREE.MathUtils.lerp(0.45, 1.12, ease));
      if (this.hideBodyAfterVoid && u > 0.14) {
        this.setOpacity(Math.max(0, 1 - (u - 0.14) / 0.12));
      }
    } else if (u < 0.58) {
      // Solid black void holds at the spot while monster has vanished inside it
      this.shadowVoidMat.opacity = 0.98;
      this.shadowCoreMat.opacity = 0.95;
      this.shadowVoidGroup.scale.setScalar(1.12 + Math.sin(elapsed * 22) * 0.03);
      if (this.hideBodyAfterVoid) {
        this.setOpacity(0);
      }
    } else {
      // Darkness dissolves leaving empty hallway
      const out = (u - 0.58) / 0.42;
      const fade = (1 - out) * (1 - out);
      this.shadowVoidMat.opacity = 0.98 * fade;
      this.shadowCoreMat.opacity = 0.95 * fade;
      this.shadowVoidGroup.scale.setScalar(THREE.MathUtils.lerp(1.12, 1.38, out));
      if (this.hideBodyAfterVoid) {
        this.setOpacity(0);
      }
    }

    if (this.voidTimer <= 0) {
      this.shadowVoidGroup.visible = false;
      this.shadowVoidMat.opacity = 0;
      this.shadowCoreMat.opacity = 0;
      if (this.currentOpacity <= 0.02) {
        this.rig.root.visible = false;
      }
    }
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
    const jawTeethOpen = clamped > 0.14 ? Math.min(1, (clamped - 0.14) / 0.45) : 0;

    this.rig.jawPivot.rotation.x = clamped * (0.68 + m * 0.46);
    this.rig.jawPivot.position.y = THREE.MathUtils.lerp(
      0.046 - clamped * 0.012,
      0.032,
      m
    );
    this.rig.jawPivot.scale.set(
      1 + m * openFactor * 0.34,
      1 + m * openFactor * 0.52,
      1 + m * openFactor * 0.24
    );
    this.innerMouthBackdrop.scale.set(
      0.84 + m * 0.08 + clamped * 0.14 + m * openFactor * 0.32,
      0.38 + m * 0.12 + clamped * 0.42 + m * openFactor * 0.58,
      0.42 + m * openFactor * 0.12
    );

    const showTeeth = m > 0.15 && jawTeethOpen > 0.02;
    this.upperTeethGroup.visible = showTeeth;
    this.lowerTeethGroup.visible = showTeeth;
    if (showTeeth) {
      const tScaleY = Math.max(0.05, m * (0.25 + jawTeethOpen * 1.25));
      this.upperTeethGroup.scale.set(1 + m * 0.22, tScaleY, 1 + m * 0.12);
      this.lowerTeethGroup.scale.set(1 + m * 0.22, tScaleY, 1 + m * 0.12);
    }

    this.rig.browPivot.position.y = 0.16 - clamped * 0.012 - m * 0.008;
    this.rig.browPivot.rotation.x = clamped * 0.22 + m * 0.16;
    this.rig.head.scale.set(1.0, 1.0, 1.0);
  }

  setOpacity(alpha: number): void {
    const clamped = THREE.MathUtils.clamp(alpha, 0, 1);
    if (
      Math.abs(clamped - this.currentOpacity) < 0.005 &&
      !(clamped === 0 && this.entityBodyGroup.visible)
    ) {
      return;
    }
    this.currentOpacity = clamped;
    if (clamped > 0.9 && this.voidTimer > 0) {
      this.voidTimer = 0;
      this.shadowVoidGroup.visible = false;
      this.shadowVoidMat.opacity = 0;
      this.shadowCoreMat.opacity = 0;
    }
    this.entityBodyGroup.visible = clamped > 0.02;
    this.rig.root.visible = clamped > 0.02 || this.voidTimer > 0;
    const isTransparent = clamped < 0.99;

    for (const mat of this.rig.allFadeMaterials) {
      if (mat === this.horrorEyeOverlayMat) {
        mat.transparent = true;
        mat.opacity = this.horrorMorph * clamped;
        mat.depthWrite = false;
      } else if (mat === this.darkSocketMat) {
        mat.transparent = true;
        mat.opacity = this.horrorMorph * clamped;
        mat.depthWrite = !isTransparent;
      } else if (mat === this.catchlightMat) {
        mat.transparent = true;
        mat.opacity = (0.62 - this.horrorMorph * 0.18) * clamped;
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
    this.shadowVoidMat.dispose();
    this.shadowCoreMat.dispose();
  }
}
