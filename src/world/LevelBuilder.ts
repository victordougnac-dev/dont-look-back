import * as THREE from 'three';
import {
  CellCoord,
  CollectibleSpawn,
  FluorescentFixture,
  GraphicsQuality,
  LevelDefinition,
} from '../types';
import { ProceduralTextures } from './ProceduralTextures';

export interface BuiltLevel {
  definition: LevelDefinition;
  group: THREE.Group;
  spawnPosition: THREE.Vector3;
  exitPosition: THREE.Vector3;
  exitDoorMesh: THREE.Mesh;
  exitSignMat: THREE.MeshStandardMaterial;
  patrolPoints: THREE.Vector3[];
  safeRoomCells: CellCoord[];
  walkableCells: CellCoord[];
  collectibles: CollectibleSpawn[];
  fixtures: FluorescentFixture[];
  lightPool: THREE.PointLight[];
  isWallCell: (gx: number, gz: number) => boolean;
  isSafeCell: (gx: number, gz: number) => boolean;
  worldToGrid: (pos: THREE.Vector3) => CellCoord;
  gridToWorld: (gx: number, gz: number, y?: number) => THREE.Vector3;
  hasLineOfSight: (from: THREE.Vector3, to: THREE.Vector3) => boolean;
  resolveCircleCollision: (pos: THREE.Vector3, radius: number) => void;
  updateLights: (dt: number, playerPos: THREE.Vector3, eventFlickerBoost: number) => void;
  setFuseActivatedVisual: (collectible: CollectibleSpawn) => void;
  setExitUnlockedVisual: (unlocked: boolean) => void;
  dispose: () => void;
}

export function buildLevel(
  definition: LevelDefinition,
  scene: THREE.Scene,
  quality: GraphicsQuality
): BuiltLevel {
  const group = new THREE.Group();
  const { grid, cellSize, wallHeight } = definition;
  const rows = grid.length;
  const cols = grid[0].length;

  scene.background = new THREE.Color(definition.fogColor);
  scene.fog = new THREE.FogExp2(definition.fogColor, definition.fogDensity);

  const ambient = new THREE.AmbientLight(
    definition.ambientColor,
    definition.ambientIntensity
  );
  group.add(ambient);

  const hemi = new THREE.HemisphereLight(0x324034, 0x090b09, 0.52);
  group.add(hemi);

  const wallTex = ProceduralTextures.getWallTexture(definition.wallTint);
  const floorTex = ProceduralTextures.getFloorTexture(definition.floorTint);
  floorTex.repeat.set(cols, rows);
  const ceilTex = ProceduralTextures.getCeilingTexture(definition.ceilingTint);
  ceilTex.repeat.set(cols, rows);

  const wallMat = new THREE.MeshStandardMaterial({
    map: wallTex,
    roughness: 0.92,
    metalness: 0.04,
  });

  const floorMat = new THREE.MeshStandardMaterial({
    map: floorTex,
    roughness: 0.86,
    metalness: 0.06,
  });

  const ceilMat = new THREE.MeshStandardMaterial({
    map: ceilTex,
    roughness: 0.95,
    metalness: 0.02,
  });

  const safeFloorMat = new THREE.MeshStandardMaterial({
    map: ProceduralTextures.getFloorTexture(0x2f3b3b),
    roughness: 0.78,
    metalness: 0.08,
  });

  // Floor & ceiling planes spanning whole grid
  const width = cols * cellSize;
  const depth = rows * cellSize;
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(width, depth), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(width / 2 - cellSize / 2, 0, depth / 2 - cellSize / 2);
  floor.receiveShadow = quality === 'high';
  group.add(floor);

  const ceiling = new THREE.Mesh(new THREE.PlaneGeometry(width, depth), ceilMat);
  ceiling.rotation.x = Math.PI / 2;
  ceiling.position.set(width / 2 - cellSize / 2, wallHeight, depth / 2 - cellSize / 2);
  group.add(ceiling);

  const gridToWorld = (gx: number, gz: number, y = 0): THREE.Vector3 =>
    new THREE.Vector3(gx * cellSize, y, gz * cellSize);

  const worldToGrid = (pos: THREE.Vector3): CellCoord => ({
    gx: Math.round(pos.x / cellSize),
    gz: Math.round(pos.z / cellSize),
  });

  const isWallCell = (gx: number, gz: number): boolean => {
    if (gz < 0 || gz >= rows || gx < 0 || gx >= cols) return true;
    return grid[gz][gx] === '#';
  };

  const isSafeCell = (gx: number, gz: number): boolean => {
    if (gz < 0 || gz >= rows || gx < 0 || gx >= cols) return false;
    const ch = grid[gz][gx];
    return ch === 'R' || (ch === 'L' && isSafeNeighbor(gx, gz));
  };

  const isSafeNeighbor = (gx: number, gz: number): boolean => {
    for (const [dx, dz] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const nx = gx + dx;
      const nz = gz + dz;
      if (nz >= 0 && nz < rows && nx >= 0 && nx < cols && grid[nz][nx] === 'R') {
        return true;
      }
    }
    return false;
  };

  // Count wall cells to use a single InstancedMesh for ultra-fast Chromebook rendering!
  const wallCoords: CellCoord[] = [];
  let spawnPosition = new THREE.Vector3(cellSize, 0, cellSize);
  let exitPosition = new THREE.Vector3(cellSize * 2, 0, cellSize * 2);
  const patrolPoints: THREE.Vector3[] = [];
  const safeRoomCells: CellCoord[] = [];
  const walkableCells: CellCoord[] = [];
  const collectibles: CollectibleSpawn[] = [];
  const fixtures: FluorescentFixture[] = [];

  // Shared geometries for collectibles & fixtures
  const batteryBodyGeo = new THREE.CylinderGeometry(0.085, 0.085, 0.24, 10);
  const batteryCapGeo = new THREE.CylinderGeometry(0.055, 0.055, 0.04, 10);
  const batteryBodyMat = new THREE.MeshStandardMaterial({
    color: 0x202820,
    roughness: 0.4,
    metalness: 0.4,
  });
  const batteryGlowMat = new THREE.MeshStandardMaterial({
    color: 0x99ef5c,
    emissive: 0x62cc33,
    emissiveIntensity: 1.4,
    roughness: 0.25,
  });

  const fuseBoxGeo = new THREE.BoxGeometry(0.46, 0.62, 0.26);
  const fuseBaseMat = new THREE.MeshStandardMaterial({
    color: 0x3b423c,
    roughness: 0.65,
    metalness: 0.35,
  });
  const fuseLeverGeo = new THREE.BoxGeometry(0.09, 0.22, 0.09);

  const tubeGeo = new THREE.BoxGeometry(1.15, 0.05, 0.16);
  const fixtureFrameGeo = new THREE.BoxGeometry(1.24, 0.06, 0.24);
  const fixtureFrameMat = new THREE.MeshStandardMaterial({
    color: 0x1a1c1a,
    roughness: 0.8,
  });

  let collectIdx = 0;

  for (let gz = 0; gz < rows; gz++) {
    for (let gx = 0; gx < cols; gx++) {
      const ch = grid[gz][gx];
      if (ch === '#') {
        wallCoords.push({ gx, gz });
        continue;
      }

      walkableCells.push({ gx, gz });
      const worldPos = gridToWorld(gx, gz, 0);

      if (ch === 'S') {
        spawnPosition = worldPos.clone();
      } else if (ch === 'E') {
        exitPosition = worldPos.clone();
      } else if (ch === 'P') {
        patrolPoints.push(worldPos.clone());
      } else if (ch === 'R') {
        safeRoomCells.push({ gx, gz });
        const patch = new THREE.Mesh(
          new THREE.PlaneGeometry(cellSize * 0.98, cellSize * 0.98),
          safeFloorMat
        );
        patch.rotation.x = -Math.PI / 2;
        patch.position.set(worldPos.x, 0.008, worldPos.z);
        group.add(patch);
      } else if (ch === 'B') {
        const bGroup = new THREE.Group();
        bGroup.position.set(worldPos.x, 0.32, worldPos.z);

        const body = new THREE.Mesh(batteryBodyGeo, batteryBodyMat);
        bGroup.add(body);
        const cap = new THREE.Mesh(batteryCapGeo, batteryGlowMat);
        cap.position.y = 0.135;
        bGroup.add(cap);
        const ring = new THREE.Mesh(
          new THREE.TorusGeometry(0.09, 0.012, 6, 12),
          batteryGlowMat
        );
        ring.rotation.x = Math.PI / 2;
        ring.position.y = 0.04;
        bGroup.add(ring);

        group.add(bGroup);
        collectibles.push({
          id: `bat-${collectIdx++}`,
          kind: 'battery',
          position: worldPos.clone(),
          collected: false,
          mesh: bGroup,
        });
      } else if (ch === 'K') {
        const fGroup = new THREE.Group();
        fGroup.position.set(worldPos.x, 1.15, worldPos.z);

        const pedestal = new THREE.Mesh(
          new THREE.CylinderGeometry(0.11, 0.15, 1.1, 8),
          fuseBaseMat
        );
        pedestal.position.y = -0.58;
        fGroup.add(pedestal);

        const box = new THREE.Mesh(fuseBoxGeo, fuseBaseMat);
        fGroup.add(box);

        // Readable status LED (amber-red unpowered, bright green activated)
        const ledMat = new THREE.MeshStandardMaterial({
          color: 0xff5a36,
          emissive: 0xff4422,
          emissiveIntensity: 1.8,
        });
        const led = new THREE.Mesh(new THREE.SphereGeometry(0.065, 8, 8), ledMat);
        led.position.set(0, 0.16, 0.14);
        led.name = 'led';
        fGroup.add(led);

        const lever = new THREE.Mesh(fuseLeverGeo, ledMat);
        lever.position.set(0, -0.06, 0.15);
        lever.rotation.x = -0.45;
        lever.name = 'lever';
        fGroup.add(lever);

        group.add(fGroup);
        collectibles.push({
          id: `fuse-${collectIdx++}`,
          kind: 'fuse',
          position: worldPos.clone(),
          collected: false,
          mesh: fGroup,
        });
      }

      if (ch === 'L') {
        const safe = isSafeNeighbor(gx, gz);
        const tubeMat = new THREE.MeshStandardMaterial({
          color: safe ? 0xd9f2ef : 0xd0e2c8,
          emissive: safe ? 0xa3dad5 : 0x9ec494,
          emissiveIntensity: safe ? 1.45 : 1.05,
        });
        const housing = new THREE.Mesh(fixtureFrameGeo, fixtureFrameMat);
        housing.position.set(worldPos.x, wallHeight - 0.03, worldPos.z);
        group.add(housing);

        const tube = new THREE.Mesh(tubeGeo, tubeMat);
        tube.position.set(worldPos.x, wallHeight - 0.065, worldPos.z);
        group.add(tube);

        fixtures.push({
          position: new THREE.Vector3(worldPos.x, wallHeight - 0.2, worldPos.z),
          mesh: tube,
          material: tubeMat,
          baseEmissive: safe ? 1.45 : 1.05,
          flickerTimer: ((gx * 13 + gz * 7) % 11) * 0.4,
          flickerStrength: safe ? 0.08 : 0.45 + ((gx + gz) % 3) * 0.18,
          isDead: !safe && (gx * 3 + gz * 5) % 7 === 0,
        });
      }
    }
  }

  // Instanced walls (1 draw call for entire level!)
  const wallGeo = new THREE.BoxGeometry(cellSize, wallHeight, cellSize);
  const wallMesh = new THREE.InstancedMesh(wallGeo, wallMat, wallCoords.length);
  wallMesh.receiveShadow = quality === 'high';
  wallMesh.castShadow = quality === 'high';
  const dummy = new THREE.Object3D();
  wallCoords.forEach((c, idx) => {
    dummy.position.set(c.gx * cellSize, wallHeight / 2, c.gz * cellSize);
    dummy.updateMatrix();
    wallMesh.setMatrixAt(idx, dummy.matrix);
  });
  wallMesh.instanceMatrix.needsUpdate = true;
  group.add(wallMesh);

  // Readable Exit Threshold mounted against outer bulkhead wall
  const exitDoorMat = new THREE.MeshStandardMaterial({
    color: 0x262b26,
    roughness: 0.55,
    metalness: 0.5,
  });
  const exitDoorMesh = new THREE.Mesh(
    new THREE.BoxGeometry(0.22, 2.4, 1.45),
    exitDoorMat
  );
  exitDoorMesh.position.set(exitPosition.x + cellSize * 0.42, 1.2, exitPosition.z);
  group.add(exitDoorMesh);

  const exitSignMat = new THREE.MeshStandardMaterial({
    color: 0xff3b2f,
    emissive: 0xff2b1f,
    emissiveIntensity: 1.9,
  });
  const exitSign = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.24, 0.9), exitSignMat);
  exitSign.position.set(exitPosition.x + cellSize * 0.4, 2.6, exitPosition.z);
  group.add(exitSign);

  // Pooled nearby PointLights for Chromebook performance (never 30+ lights!)
  const poolSize = quality === 'low' ? 2 : quality === 'medium' ? 3 : 4;
  const lightPool: THREE.PointLight[] = [];
  for (let i = 0; i < poolSize; i++) {
    const pLight = new THREE.PointLight(0xc2deba, 9.5, 11.5, 1.25);
    pLight.position.set(0, -50, 0);
    group.add(pLight);
    lightPool.push(pLight);
  }

  scene.add(group);

  // Ray-stepped grid line-of-sight check (fast, exact against walls)
  const hasLineOfSight = (from: THREE.Vector3, to: THREE.Vector3): boolean => {
    const dx = to.x - from.x;
    const dz = to.z - from.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.05) return true;
    const steps = Math.ceil(dist / (cellSize * 0.22));
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const sx = from.x + dx * t;
      const sz = from.z + dz * t;
      const gx = Math.round(sx / cellSize);
      const gz = Math.round(sz / cellSize);
      if (isWallCell(gx, gz)) return false;
    }
    return true;
  };

  const resolveCircleCollision = (pos: THREE.Vector3, radius: number): void => {
    const center = worldToGrid(pos);
    const half = cellSize / 2;
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const gx = center.gx + dx;
        const gz = center.gz + dz;
        if (!isWallCell(gx, gz)) continue;

        const minX = gx * cellSize - half;
        const maxX = gx * cellSize + half;
        const minZ = gz * cellSize - half;
        const maxZ = gz * cellSize + half;

        const closestX = THREE.MathUtils.clamp(pos.x, minX, maxX);
        const closestZ = THREE.MathUtils.clamp(pos.z, minZ, maxZ);

        const distX = pos.x - closestX;
        const distZ = pos.z - closestZ;
        const distSq = distX * distX + distZ * distZ;
        if (distSq < radius * radius) {
          const dist = Math.sqrt(distSq);
          if (dist > 0.0001) {
            const push = radius - dist;
            pos.x += (distX / dist) * push;
            pos.z += (distZ / dist) * push;
          } else {
            pos.x += radius * 0.5;
          }
        }
      }
    }
  };

  // Sort fixtures by distance to player and assign pooled PointLights + animate flicker
  const updateLights = (
    dt: number,
    playerPos: THREE.Vector3,
    eventFlickerBoost: number
  ): void => {
    const sorted = fixtures
      .map((f) => ({
        fixture: f,
        distSq:
          (f.position.x - playerPos.x) ** 2 + (f.position.z - playerPos.z) ** 2,
      }))
      .sort((a, b) => a.distSq - b.distSq);

    for (let i = 0; i < fixtures.length; i++) {
      const f = fixtures[i];
      if (f.isDead && eventFlickerBoost <= 0.1) {
        f.material.emissiveIntensity = 0.05;
        continue;
      }

      f.flickerTimer += dt;
      let flickerMul = 1.0;
      const effectiveFlicker = Math.min(1, f.flickerStrength + eventFlickerBoost);
      if (effectiveFlicker > 0.15) {
        const wave =
          Math.sin(f.flickerTimer * 27.3) * Math.sin(f.flickerTimer * 11.7);
        if (wave > 1.0 - effectiveFlicker * 0.45) {
          flickerMul = 0.14;
        } else if (wave > 0.55 && eventFlickerBoost > 0.3) {
          flickerMul = 0.35;
        }
      }
      f.material.emissiveIntensity = f.baseEmissive * flickerMul;
    }

    for (let i = 0; i < lightPool.length; i++) {
      const pLight = lightPool[i];
      const entry = sorted[i];
      if (!entry || entry.distSq > 260) {
        pLight.intensity = 0;
        continue;
      }
      const f = entry.fixture;
      pLight.position.copy(f.position);
      const ratio = f.material.emissiveIntensity / Math.max(0.1, f.baseEmissive);
      pLight.intensity = (f.baseEmissive > 1.3 ? 13.5 : 8.2) * ratio;
      pLight.color.setHex(f.baseEmissive > 1.3 ? 0xbce6e0 : 0xc0dab5);
    }
  };

  const setFuseActivatedVisual = (collectible: CollectibleSpawn): void => {
    if (!collectible.mesh) return;
    const led = collectible.mesh.getObjectByName('led') as THREE.Mesh | undefined;
    const lever = collectible.mesh.getObjectByName('lever') as THREE.Mesh | undefined;
    if (led) {
      const mat = led.material as THREE.MeshStandardMaterial;
      mat.color.setHex(0x7bff52);
      mat.emissive.setHex(0x5ae632);
      mat.emissiveIntensity = 2.0;
    }
    if (lever) {
      lever.rotation.x = 0.45;
    }
  };

  const setExitUnlockedVisual = (unlocked: boolean): void => {
    if (unlocked) {
      exitSignMat.color.setHex(0x6eff57);
      exitSignMat.emissive.setHex(0x4be635);
      exitSignMat.emissiveIntensity = 2.4;
      exitDoorMat.emissive.setHex(0x163814);
    } else {
      exitSignMat.color.setHex(0xff3b2f);
      exitSignMat.emissive.setHex(0xff2b1f);
      exitSignMat.emissiveIntensity = 1.9;
      exitDoorMat.emissive.setHex(0x000000);
    }
  };

  const dispose = (): void => {
    scene.remove(group);
    group.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      const mat = mesh.material;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else if (mat) mat.dispose();
    });
  };

  return {
    definition,
    group,
    spawnPosition,
    exitPosition,
    exitDoorMesh,
    exitSignMat,
    patrolPoints,
    safeRoomCells,
    walkableCells,
    collectibles,
    fixtures,
    lightPool,
    isWallCell,
    isSafeCell,
    worldToGrid,
    gridToWorld,
    hasLineOfSight,
    resolveCircleCollision,
    updateLights,
    setFuseActivatedVisual,
    setExitUnlockedVisual,
    dispose,
  };
}
