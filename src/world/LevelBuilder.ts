import * as THREE from 'three';
import {
  CellCoord,
  CollectibleSpawn,
  FluorescentFixture,
  GraphicsQuality,
  LevelDefinition,
  PropCollider,
} from '../types';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { ProceduralTextures } from './ProceduralTextures';
import { PropBuilder } from './PropBuilder';

/**
 * Merges static prop meshes grouped by material into single draw calls
 * so large expanded sectors remain fast on low-end Chromebooks.
 */
function mergeStaticGroupByMaterial(
  source: THREE.Group,
  target: THREE.Group,
  enableShadows: boolean
): void {
  source.updateMatrixWorld(true);
  const buckets = new Map<THREE.Material, THREE.BufferGeometry[]>();

  source.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    if (Array.isArray(obj.material)) return;
    const raw = obj.geometry;
    if (!raw) return;
    const g = raw.index ? raw.toNonIndexed() : raw.clone();
    g.applyMatrix4(obj.matrixWorld);
    // Ensure consistent attributes (position, normal, uv) across all merged geometries
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    if (!g.getAttribute('uv')) {
      const count = g.getAttribute('position').count;
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    for (const key of Object.keys(g.attributes)) {
      if (key !== 'position' && key !== 'normal' && key !== 'uv') {
        g.deleteAttribute(key);
      }
    }
    const list = buckets.get(obj.material) ?? [];
    list.push(g);
    buckets.set(obj.material, list);
  });

  buckets.forEach((geoms, mat) => {
    if (geoms.length === 0) return;
    const merged = mergeGeometries(geoms, false);
    for (const g of geoms) g.dispose();
    if (!merged) return;
    const mesh = new THREE.Mesh(merged, mat);
    mesh.receiveShadow = enableShadows;
    mesh.castShadow = enableShadows;
    target.add(mesh);
  });
}

export interface LockedDoorRef {
  gx: number;
  gz: number;
  floor: number;
  mesh: THREE.Mesh;
  unlocked: boolean;
  position: THREE.Vector3;
}

export interface StairFlightRuntime {
  id: string;
  topCell: CellCoord;
  bottomCell: CellCoord;
  stairCells: CellCoord[];
  dx: number;
  dz: number;
  length: number;
  axis: 'x' | 'z';
  dirSign: 1 | -1;
  startCoord: number;
  endCoord: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface BuiltLevel {
  definition: LevelDefinition;
  group: THREE.Group;
  floorCount: number;
  floorElevation: number;
  stairs: StairFlightRuntime[];
  spawnPosition: THREE.Vector3;
  exitPosition: THREE.Vector3;
  exitDoorX: number;
  exitDoorMesh: THREE.Mesh;
  exitSignMat: THREE.MeshStandardMaterial;
  patrolPoints: THREE.Vector3[];
  safeRoomCells: CellCoord[];
  walkableCells: CellCoord[];
  collectibles: CollectibleSpawn[];
  lockedDoors: LockedDoorRef[];
  fixtures: FluorescentFixture[];
  lightPool: THREE.PointLight[];
  getGridForFloor: (floor?: number) => string[];
  isWallCell: (gx: number, gz: number, floor?: number) => boolean;
  isBlockedCell: (gx: number, gz: number, floor?: number) => boolean;
  isSafeCell: (gx: number, gz: number, floor?: number) => boolean;
  isStairCell: (gx: number, gz: number) => StairFlightRuntime | null;
  getStairAtWorld: (x: number, z: number) => StairFlightRuntime | null;
  getGroundHeight: (x: number, z: number, currentGroundY?: number) => number;
  getFloorFromGroundY: (groundY: number) => number;
  getFloorAtPos: (pos: THREE.Vector3) => number;
  worldToGrid: (pos: THREE.Vector3, floorHint?: number) => CellCoord;
  gridToWorld: (gx: number, gz: number, y?: number) => THREE.Vector3;
  cellToWorld: (cell: CellCoord) => THREE.Vector3;
  hasLineOfSight: (from: THREE.Vector3, to: THREE.Vector3) => boolean;
  resolveCircleCollision: (pos: THREE.Vector3, radius: number, floorHint?: number) => void;
  updateLights: (dt: number, playerPos: THREE.Vector3, eventFlickerBoost: number) => void;
  triggerLocalLightFailure: (worldPos: THREE.Vector3, durationSec?: number) => void;
  setFuseActivatedVisual: (collectible: CollectibleSpawn) => void;
  setExitUnlockedVisual: (unlocked: boolean) => void;
  setExitDoorOpen: (progress: number) => void;
  setExitLockedInside: (locked: boolean) => void;
  setArrivalDoorOpen: (progress: number) => void;
  unlockDoor: (door: LockedDoorRef) => void;
  dispose: () => void;
}

export function buildLevel(
  definition: LevelDefinition,
  scene: THREE.Scene,
  quality: GraphicsQuality
): BuiltLevel {
  const group = new THREE.Group();
  const propBuilder = new PropBuilder();
  const { grid, cellSize, wallHeight } = definition;
  const rows = grid.length;
  const cols = grid[0].length;
  const floorCount = definition.upperGrid && definition.upperGrid.length === rows ? 2 : 1;
  const floorElevation = floorCount === 2 ? definition.floorElevation ?? wallHeight + 0.55 : 0;

  const getGridForFloor = (floor = 0): string[] =>
    floor === 1 && definition.upperGrid ? definition.upperGrid : definition.grid;

  const stairs: StairFlightRuntime[] = (definition.stairs ?? []).map((s) => {
    const stairCells: CellCoord[] = [];
    for (let i = 1; i <= s.length; i++) {
      stairCells.push({
        gx: s.topCell.gx + s.dx * i,
        gz: s.topCell.gz + s.dz * i,
      });
    }
    const bottomCell: CellCoord = {
      gx: s.topCell.gx + s.dx * (s.length + 1),
      gz: s.topCell.gz + s.dz * (s.length + 1),
      floor: 0,
    };
    const axis: 'x' | 'z' = s.dx !== 0 ? 'x' : 'z';
    const dirSign: 1 | -1 = (axis === 'x' ? s.dx : s.dz) > 0 ? 1 : -1;
    const first = stairCells[0];
    const last = stairCells[stairCells.length - 1];
    const startCenter = (axis === 'x' ? s.topCell.gx : s.topCell.gz) * cellSize;
    const endCenter = (axis === 'x' ? bottomCell.gx : bottomCell.gz) * cellSize;
    const startCoord = startCenter + dirSign * (cellSize * 0.5);
    const endCoord = endCenter - dirSign * (cellSize * 0.5);

    const minGx = Math.min(first.gx, last.gx);
    const maxGx = Math.max(first.gx, last.gx);
    const minGz = Math.min(first.gz, last.gz);
    const maxGz = Math.max(first.gz, last.gz);
    const half = cellSize * 0.5;
    return {
      id: s.id,
      topCell: { gx: s.topCell.gx, gz: s.topCell.gz, floor: 1 },
      bottomCell,
      stairCells,
      dx: s.dx,
      dz: s.dz,
      length: s.length,
      axis,
      dirSign,
      startCoord,
      endCoord,
      minX: minGx * cellSize - half,
      maxX: maxGx * cellSize + half,
      minZ: minGz * cellSize - half,
      maxZ: maxGz * cellSize + half,
    };
  });

  const stairCellMap = new Map<string, StairFlightRuntime>();
  for (const st of stairs) {
    for (const sc of st.stairCells) {
      stairCellMap.set(`${sc.gx},${sc.gz}`, st);
    }
  }

  const isStairCell = (gx: number, gz: number): StairFlightRuntime | null =>
    stairCellMap.get(`${gx},${gz}`) ?? null;

  const isStairPortalCell = (gx: number, gz: number, floor: number): StairFlightRuntime | null => {
    for (const st of stairs) {
      if (floor === 1 && st.topCell.gx === gx && st.topCell.gz === gz) return st;
      if (floor === 0 && st.bottomCell.gx === gx && st.bottomCell.gz === gz) return st;
    }
    return null;
  };

  const getStairAtWorld = (x: number, z: number): StairFlightRuntime | null => {
    for (const st of stairs) {
      if (x >= st.minX && x <= st.maxX && z >= st.minZ && z <= st.maxZ) {
        return st;
      }
    }
    return null;
  };

  const getFloorFromGroundY = (groundY: number): number =>
    floorCount > 1 && groundY >= floorElevation * 0.5 ? 1 : 0;

  const getFloorAtPos = (pos: THREE.Vector3): number => {
    if (floorCount <= 1) return 0;
    const st = getStairAtWorld(pos.x, pos.z);
    if (st) {
      const coord = st.axis === 'x' ? pos.x : pos.z;
      const t = THREE.MathUtils.clamp((coord - st.startCoord) / (st.endCoord - st.startCoord), 0, 1);
      return t <= 0.5 ? 1 : 0;
    }
    // Distinguishes Floor 0 player (<=1.75) / AI (0) from Floor 1 player (>=5.1) / AI (4.15)
    return pos.y >= floorElevation * 0.62 ? 1 : 0;
  };

  const getGroundHeight = (x: number, z: number, currentGroundY = 0): number => {
    if (floorCount <= 1) return 0;
    const st = getStairAtWorld(x, z);
    if (st) {
      const coord = st.axis === 'x' ? x : z;
      const t = THREE.MathUtils.clamp(
        (coord - st.startCoord) / (st.endCoord - st.startCoord),
        0,
        1
      );
      return floorElevation * (1 - t);
    }
    return currentGroundY >= floorElevation * 0.5 ? floorElevation : 0;
  };

  scene.background = new THREE.Color(definition.fogColor);
  scene.fog = new THREE.FogExp2(definition.fogColor, definition.fogDensity);

  const ambient = new THREE.AmbientLight(
    definition.ambientColor,
    definition.ambientIntensity * 0.84
  );
  group.add(ambient);

  const hemi = new THREE.HemisphereLight(0x344436, 0x060806, 0.36);
  group.add(hemi);

  const biome = definition.biome ?? (definition.industrialFloor ? 'underground' : 'offices');
  const useBump = quality !== 'low';
  const wallBump = useBump ? ProceduralTextures.getWallBumpMap() : null;
  const floorBump = useBump ? ProceduralTextures.getFloorBumpMap() : null;

  const wallMats = ([0, 1, 2] as const).map((v) => {
    const map =
      biome === 'poolrooms'
        ? ProceduralTextures.getPoolTileTexture(definition.wallTint, true)
        : ProceduralTextures.getWallTexture(definition.wallTint, v);
    return new THREE.MeshStandardMaterial({
      map,
      bumpMap: biome === 'poolrooms' ? null : wallBump,
      bumpScale: useBump && biome !== 'poolrooms' ? 0.045 : 0,
      roughness: biome === 'poolrooms' ? 0.36 : v === 1 ? 0.94 : 0.88,
      metalness: biome === 'poolrooms' ? 0.1 : v === 1 ? 0.06 : 0.03,
    });
  });

  const floorTex =
    biome === 'poolrooms'
      ? ProceduralTextures.getPoolTileTexture(definition.floorTint, false)
      : biome === 'mall'
      ? ProceduralTextures.getMallTerrazzoTexture(definition.floorTint)
      : ProceduralTextures.getFloorTexture(
          definition.floorTint,
          Boolean(definition.industrialFloor)
        );
  floorTex.repeat.set(cols, rows);
  if (floorBump) floorBump.repeat.set(cols, rows);

  const floorMat = new THREE.MeshStandardMaterial({
    map: floorTex,
    bumpMap: biome === 'poolrooms' || biome === 'mall' ? null : floorBump,
    bumpScale: useBump ? 0.028 : 0,
    roughness: biome === 'poolrooms' ? 0.34 : biome === 'mall' ? 0.45 : 0.84,
    metalness: biome === 'poolrooms' ? 0.14 : biome === 'mall' ? 0.1 : 0.07,
  });

  const ceilTex =
    biome === 'poolrooms'
      ? ProceduralTextures.getPoolTileTexture(definition.ceilingTint, false)
      : ProceduralTextures.getCeilingTexture(definition.ceilingTint);
  ceilTex.repeat.set(cols, rows);
  const ceilMat = new THREE.MeshStandardMaterial({
    map: ceilTex,
    roughness: biome === 'poolrooms' ? 0.42 : 0.95,
    metalness: 0.03,
  });

  const safeFloorTex = ProceduralTextures.getFloorTexture(0x2f3c3c, false);
  safeFloorTex.repeat.set(1, 1);
  const safeFloorMat = new THREE.MeshStandardMaterial({
    map: safeFloorTex,
    roughness: 0.72,
    metalness: 0.1,
  });

  const waterTileMat = new THREE.MeshStandardMaterial({
    color: 0x3db6c4,
    emissive: 0x0b353c,
    emissiveIntensity: 0.42,
    roughness: 0.12,
    metalness: 0.35,
    transparent: true,
    opacity: 0.74,
  });

  const trimMat = new THREE.MeshStandardMaterial({
    color: biome === 'poolrooms' ? 0x264446 : biome === 'mall' ? 0x262328 : 0x1a1e1b,
    roughness: biome === 'poolrooms' ? 0.45 : 0.78,
    metalness: 0.25,
  });
  const ductMat = new THREE.MeshStandardMaterial({
    color: 0x2c322f,
    roughness: 0.55,
    metalness: 0.5,
  });
  const pipeMat = new THREE.MeshStandardMaterial({
    color: 0x3b3128,
    roughness: 0.65,
    metalness: 0.42,
  });

  // Floor & ceiling planes spanning whole grid (or carved per-cell around stairwells when 2-floor)
  const width = cols * cellSize;
  const depth = rows * cellSize;
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(width, depth), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(width / 2 - cellSize / 2, 0, depth / 2 - cellSize / 2);
  floor.receiveShadow = quality === 'high';
  group.add(floor);

  if (floorCount === 1) {
    const ceiling = new THREE.Mesh(new THREE.PlaneGeometry(width, depth), ceilMat);
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.set(width / 2 - cellSize / 2, wallHeight, depth / 2 - cellSize / 2);
    group.add(ceiling);
  } else {
    // Upper roof ceiling across entire Floor 1
    const upperCeiling = new THREE.Mesh(new THREE.PlaneGeometry(width, depth), ceilMat);
    upperCeiling.rotation.x = Math.PI / 2;
    upperCeiling.position.set(
      width / 2 - cellSize / 2,
      floorElevation + wallHeight,
      depth / 2 - cellSize / 2
    );
    group.add(upperCeiling);

    // Lower ceiling & Upper floor slab tiles omitting stairwell shaft openings (1 draw call each)
    const upperFloorTiles: THREE.BufferGeometry[] = [];
    const lowerCeilTiles: THREE.BufferGeometry[] = [];
    const singleFloorTex =
      biome === 'poolrooms'
        ? ProceduralTextures.getPoolTileTexture(definition.floorTint, false)
        : ProceduralTextures.getFloorTexture(
            definition.floorTint,
            Boolean(definition.industrialFloor)
          );
    const upperFloorMat = new THREE.MeshStandardMaterial({
      map: singleFloorTex,
      roughness: biome === 'poolrooms' ? 0.36 : 0.84,
      metalness: biome === 'poolrooms' ? 0.14 : 0.08,
    });
    const singleCeilTex =
      biome === 'poolrooms'
        ? ProceduralTextures.getPoolTileTexture(definition.ceilingTint, false)
        : ProceduralTextures.getCeilingTexture(definition.ceilingTint);
    const lowerCeilMat = new THREE.MeshStandardMaterial({
      map: singleCeilTex,
      roughness: biome === 'poolrooms' ? 0.42 : 0.95,
      metalness: 0.03,
    });

    const baseFloorTile = new THREE.PlaneGeometry(cellSize, cellSize);
    baseFloorTile.rotateX(-Math.PI / 2);
    const baseCeilTile = new THREE.PlaneGeometry(cellSize, cellSize);
    baseCeilTile.rotateX(Math.PI / 2);

    for (let gz = 0; gz < rows; gz++) {
      for (let gx = 0; gx < cols; gx++) {
        if (isStairCell(gx, gz)) continue;
        const wx = gx * cellSize;
        const wz = gz * cellSize;
        const uf = baseFloorTile.clone();
        uf.translate(wx, floorElevation, wz);
        upperFloorTiles.push(uf);

        const lc = baseCeilTile.clone();
        lc.translate(wx, wallHeight, wz);
        lowerCeilTiles.push(lc);
      }
    }
    baseFloorTile.dispose();
    baseCeilTile.dispose();

    if (upperFloorTiles.length > 0) {
      const mergedUF = mergeGeometries(upperFloorTiles, false);
      for (const g of upperFloorTiles) g.dispose();
      if (mergedUF) {
        const ufMesh = new THREE.Mesh(mergedUF, upperFloorMat);
        ufMesh.receiveShadow = quality === 'high';
        group.add(ufMesh);
      }
    }
    if (lowerCeilTiles.length > 0) {
      const mergedLC = mergeGeometries(lowerCeilTiles, false);
      for (const g of lowerCeilTiles) g.dispose();
      if (mergedLC) {
        const lcMesh = new THREE.Mesh(mergedLC, lowerCeilMat);
        group.add(lcMesh);
      }
    }
  }

  const gridToWorld = (gx: number, gz: number, y = 0): THREE.Vector3 =>
    new THREE.Vector3(gx * cellSize, y, gz * cellSize);

  const cellToWorld = (cell: CellCoord): THREE.Vector3 =>
    new THREE.Vector3(cell.gx * cellSize, (cell.floor ?? 0) * floorElevation, cell.gz * cellSize);

  const worldToGrid = (pos: THREE.Vector3, floorHint?: number): CellCoord => ({
    gx: Math.round(pos.x / cellSize),
    gz: Math.round(pos.z / cellSize),
    floor: floorHint ?? getFloorAtPos(pos),
  });

  const isWallCell = (gx: number, gz: number, floor = 0): boolean => {
    const g = getGridForFloor(floor);
    if (gz < 0 || gz >= rows || gx < 0 || gx >= cols) return true;
    return g[gz][gx] === '#';
  };

  const lockedDoors: LockedDoorRef[] = [];

  const isBlockedCell = (gx: number, gz: number, floor = 0): boolean => {
    if (isWallCell(gx, gz, floor)) return true;
    for (const d of lockedDoors) {
      if (!d.unlocked && d.gx === gx && d.gz === gz && d.floor === floor) return true;
    }
    return false;
  };

  const isSafeNeighbor = (gx: number, gz: number, floor = 0): boolean => {
    const g = getGridForFloor(floor);
    for (const [dx, dz] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const nx = gx + dx;
      const nz = gz + dz;
      if (nz >= 0 && nz < rows && nx >= 0 && nx < cols && g[nz][nx] === 'R') {
        return true;
      }
    }
    return false;
  };

  const isSafeCell = (gx: number, gz: number, floor = 0): boolean => {
    const g = getGridForFloor(floor);
    if (gz < 0 || gz >= rows || gx < 0 || gx >= cols) return false;
    const ch = g[gz][gx];
    return ch === 'R' || (ch === 'L' && isSafeNeighbor(gx, gz, floor));
  };

  // Find adjacent wall direction so props/signs hug walls cleanly
  const findWallFacing = (
    gx: number,
    gz: number,
    floor = 0
  ): { dx: number; dz: number; rotY: number } | null => {
    const dirs: [number, number, number][] = [
      [0, -1, 0],
      [1, 0, -Math.PI / 2],
      [0, 1, Math.PI],
      [-1, 0, Math.PI / 2],
    ];
    for (const [dx, dz, rotY] of dirs) {
      if (isWallCell(gx + dx, gz + dz, floor)) {
        return { dx, dz, rotY };
      }
    }
    return null;
  };

  const wallVariants: [CellCoord[], CellCoord[], CellCoord[]] = [[], [], []];
  const cornerTrimPositions: THREE.Vector3[] = [];
  const beamPositions: THREE.Vector3[] = [];
  const ductPositions: { pos: THREE.Vector3; rotY: number }[] = [];
  const pipePositions: { pos: THREE.Vector3; rotY: number }[] = [];
  const propColliders: PropCollider[] = [];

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
    color: 0x1d221d,
    roughness: 0.45,
    metalness: 0.45,
  });
  const batteryGlowMat = new THREE.MeshStandardMaterial({
    color: 0x729c52,
    emissive: 0x2f541e,
    emissiveIntensity: 0.35,
    roughness: 0.35,
    metalness: 0.3,
  });

  const fuseBoxGeo = new THREE.BoxGeometry(0.46, 0.62, 0.26);
  const fuseBaseMat = new THREE.MeshStandardMaterial({
    color: 0x3b423c,
    roughness: 0.65,
    metalness: 0.35,
  });
  const fuseLeverGeo = new THREE.BoxGeometry(0.09, 0.22, 0.09);

  const keycardMat = new THREE.MeshStandardMaterial({
    color: 0x4ca6c4,
    emissive: 0x19566e,
    emissiveIntensity: 0.38,
    roughness: 0.32,
  });

  const lorePaperMat = new THREE.MeshStandardMaterial({
    color: 0xd8d2b6,
    emissive: 0x2e2918,
    emissiveIntensity: 0.22,
    roughness: 0.88,
  });

  const tubeGeo = new THREE.BoxGeometry(1.15, 0.05, 0.16);
  const fixtureFrameGeo = new THREE.BoxGeometry(1.24, 0.06, 0.24);
  const fixtureFrameMat = new THREE.MeshStandardMaterial({
    color: 0x1a1c1a,
    roughness: 0.8,
  });

  const staticPropGroup = new THREE.Group();
  let collectIdx = 0;
  let loreIdx = 0;
  let roomNum = 101 + definition.id * 100;

  for (let floorIdx = 0; floorIdx < floorCount; floorIdx++) {
    const activeGrid = getGridForFloor(floorIdx);
    const floorY = floorIdx * floorElevation;
    const prevColliderCount = propColliders.length;

    for (let gz = 0; gz < rows; gz++) {
      for (let gx = 0; gx < cols; gx++) {
        const ch = activeGrid[gz][gx];
        if (ch === '#') {
          const variant = ((gx * 7 + gz * 13 + floorIdx * 5) % 3) as 0 | 1 | 2;
          wallVariants[variant].push({ gx, gz, floor: floorIdx });

          // Add subtle corner pilaster columns where wall corners meet walkable space
          const openN = !isWallCell(gx, gz - 1, floorIdx);
          const openS = !isWallCell(gx, gz + 1, floorIdx);
          const openW = !isWallCell(gx - 1, gz, floorIdx);
          const openE = !isWallCell(gx + 1, gz, floorIdx);
          const half = cellSize / 2;
          if ((openN || openS) && (openW || openE)) {
            const cx = gx * cellSize + (openE ? half : -half);
            const cz = gz * cellSize + (openS ? half : -half);
            cornerTrimPositions.push(new THREE.Vector3(cx, floorY + wallHeight / 2, cz));
          }
          continue;
        }

        // Stairwell shaft cells are handled by the scary staircase builder below
        if (ch === 'v' || ch === '^' || isStairCell(gx, gz)) {
          continue;
        }

        walkableCells.push({ gx, gz, floor: floorIdx });
        const worldPos = gridToWorld(gx, gz, floorY);
        const wallFacing = findWallFacing(gx, gz, floorIdx);

        // Constructed ceiling beams & corridor ducts/pipes
        if ((gx + gz) % 2 === 0) {
          beamPositions.push(new THREE.Vector3(worldPos.x, floorY + wallHeight - 0.06, worldPos.z));
        }
        if (
          gx % 3 === 0 &&
          !isWallCell(gx, gz - 1, floorIdx) &&
          !isWallCell(gx, gz + 1, floorIdx)
        ) {
          ductPositions.push({
            pos: new THREE.Vector3(worldPos.x, floorY + wallHeight - 0.17, worldPos.z),
            rotY: 0,
          });
        } else if (
          gz % 3 === 0 &&
          !isWallCell(gx - 1, gz, floorIdx) &&
          !isWallCell(gx + 1, gz, floorIdx)
        ) {
          pipePositions.push({
            pos: new THREE.Vector3(worldPos.x + 0.55, floorY + wallHeight - 0.14, worldPos.z),
            rotY: Math.PI / 2,
          });
        }

        // Deterministic wall signs, electrical conduit boxes & scattered papers (keep stair portals clear)
        if (wallFacing && ch === '.' && !isStairPortalCell(gx, gz, floorIdx)) {
          const hash = (gx * 31 + gz * 17 + floorIdx * 11) % 29;
          const wallEdge = new THREE.Vector3(
            worldPos.x + wallFacing.dx * (cellSize * 0.48),
            floorY,
            worldPos.z + wallFacing.dz * (cellSize * 0.48)
          );
          if (hash === 3) {
            propBuilder.buildElectricalPanel(staticPropGroup, wallEdge, wallFacing.rotY);
          } else if (hash === 7) {
            const floorTag = floorCount > 1 ? (floorIdx === 1 ? 'F2 ' : 'F1 ') : '';
            const signLabel =
              biome === 'mall'
                ? ['FOOD COURT', 'STORE CLOSED', 'ARCADE WING', 'ESCALATORS'][roomNum++ % 4]
                : biome === 'poolrooms'
                ? `${floorTag}POOL BAY ${roomNum++}`
                : `${definition.sectorCode} • ${floorTag}RM ${roomNum++}`;
            propBuilder.buildWallSign(
              staticPropGroup,
              wallEdge,
              wallFacing.rotY,
              signLabel,
              biome === 'poolrooms' ? '#2c7a78' : biome === 'mall' ? '#7d4d6b' : '#9c7a32'
            );
          } else if (hash === 13 || hash === 23) {
            propBuilder.buildScatteredFloorPapers(staticPropGroup, worldPos);
          } else if (hash === 19 && quality !== 'low') {
            const shelfPos = new THREE.Vector3(
              worldPos.x + wallFacing.dx * (cellSize * 0.34),
              floorY,
              worldPos.z + wallFacing.dz * (cellSize * 0.34)
            );
            propBuilder.buildShelfUnit(staticPropGroup, propColliders, shelfPos, wallFacing.rotY);
          }
        }

        if (ch === 'W') {
          const water = new THREE.Mesh(
            new THREE.PlaneGeometry(cellSize * 0.995, cellSize * 0.995),
            waterTileMat
          );
          water.rotation.x = -Math.PI / 2;
          water.position.set(worldPos.x, floorY + 0.042, worldPos.z);
          staticPropGroup.add(water);
        } else if (ch === 'S') {
          spawnPosition = worldPos.clone();
          if (wallFacing) {
            propBuilder.buildDoorFrame(
              staticPropGroup,
              new THREE.Vector3(
                worldPos.x + wallFacing.dx * (cellSize * 0.44),
                floorY,
                worldPos.z + wallFacing.dz * (cellSize * 0.44)
              ),
              wallFacing.rotY,
              cellSize,
              wallHeight,
              false
            );
            propBuilder.buildWallSign(
              staticPropGroup,
              new THREE.Vector3(
                worldPos.x + wallFacing.dx * (cellSize * 0.48),
                floorY,
                worldPos.z + wallFacing.dz * (cellSize * 0.48)
              ),
              wallFacing.rotY,
              definition.sectorCode,
              '#558f3c'
            );
          }
        } else if (ch === 'E') {
          exitPosition = worldPos.clone();
        } else if (ch === 'P') {
          patrolPoints.push(worldPos.clone());
        } else if (ch === 'R') {
          safeRoomCells.push({ gx, gz, floor: floorIdx });
          const patch = new THREE.Mesh(
            new THREE.PlaneGeometry(cellSize * 0.98, cellSize * 0.98),
            safeFloorMat
          );
          patch.rotation.x = -Math.PI / 2;
          patch.position.set(worldPos.x, floorY + 0.008, worldPos.z);
          staticPropGroup.add(patch);
          if (wallFacing && (gx + gz) % 2 === 0) {
            propBuilder.buildWallSign(
              staticPropGroup,
              new THREE.Vector3(
                worldPos.x + wallFacing.dx * (cellSize * 0.48),
                floorY,
                worldPos.z + wallFacing.dz * (cellSize * 0.48)
              ),
              wallFacing.rotY,
              'SAFE ZONE',
              '#3d918b'
            );
          }
        } else if (ch === 'G') {
          const offset = wallFacing
            ? new THREE.Vector3(
                wallFacing.dx * (cellSize * 0.24),
                0,
                wallFacing.dz * (cellSize * 0.24)
              )
            : new THREE.Vector3(0, 0, 0);
          propBuilder.buildGenerator(
            staticPropGroup,
            propColliders,
            worldPos.clone().add(offset),
            wallFacing?.rotY ?? 0
          );
          if (wallFacing) {
            propBuilder.buildWallSign(
              staticPropGroup,
              new THREE.Vector3(
                worldPos.x + wallFacing.dx * (cellSize * 0.48),
                floorY,
                worldPos.z + wallFacing.dz * (cellSize * 0.48)
              ),
              wallFacing.rotY,
              'GENERATOR',
              '#b87a24'
            );
          }
        } else if (ch === 'M') {
          const offset = wallFacing
            ? new THREE.Vector3(
                wallFacing.dx * (cellSize * 0.26),
                0,
                wallFacing.dz * (cellSize * 0.26)
              )
            : new THREE.Vector3(0, 0, 0);
          propBuilder.buildSecurityDesk(
            staticPropGroup,
            propColliders,
            worldPos.clone().add(offset),
            wallFacing?.rotY ?? 0
          );
          if (wallFacing) {
            propBuilder.buildWallSign(
              staticPropGroup,
              new THREE.Vector3(
                worldPos.x + wallFacing.dx * (cellSize * 0.48),
                floorY,
                worldPos.z + wallFacing.dz * (cellSize * 0.48)
              ),
              wallFacing.rotY,
              'SECURITY',
              '#3c8a56'
            );
          }
        } else if (ch === 'H') {
          const offset = wallFacing
            ? new THREE.Vector3(
                wallFacing.dx * (cellSize * 0.28),
                0,
                wallFacing.dz * (cellSize * 0.28)
              )
            : new THREE.Vector3(0, 0, 0);
          if ((gx + gz) % 2 === 0) {
            propBuilder.buildDeskStation(
              staticPropGroup,
              propColliders,
              worldPos.clone().add(offset),
              wallFacing?.rotY ?? 0,
              true
            );
          } else {
            propBuilder.buildShelfUnit(
              staticPropGroup,
              propColliders,
              worldPos.clone().add(offset),
              wallFacing?.rotY ?? 0
            );
          }
        } else if (ch === 'D') {
          const horiz = isWallCell(gx - 1, gz, floorIdx) && isWallCell(gx + 1, gz, floorIdx);
          const rotY = horiz ? 0 : Math.PI / 2;
          const doorMesh = propBuilder.buildDoorFrame(
            group,
            worldPos,
            rotY,
            cellSize,
            wallHeight,
            true
          );
          if (doorMesh) {
            lockedDoors.push({
              gx,
              gz,
              floor: floorIdx,
              mesh: doorMesh,
              unlocked: false,
              position: worldPos.clone(),
            });
          }
        } else if (ch === 'C') {
          const cardGroup = new THREE.Group();
          cardGroup.position.set(worldPos.x, floorY, worldPos.z);
          const stand = new THREE.Mesh(
            new THREE.BoxGeometry(0.42, 0.48, 0.36),
            fuseBaseMat
          );
          stand.position.y = 0.24;
          cardGroup.add(stand);
          const card = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.015, 0.14), keycardMat);
          card.position.set(0, 0.49, 0);
          card.rotation.y = 0.35;
          cardGroup.add(card);
          group.add(cardGroup);
          collectibles.push({
            id: `key-${collectIdx++}`,
            kind: 'keycard',
            position: worldPos.clone(),
            floor: floorIdx,
            collected: false,
            mesh: cardGroup,
          });
        } else if (ch === 'N') {
          const noteDef = definition.loreNotes?.[loreIdx] ?? {
            title: `Log #${loreIdx + 1}`,
            category: 'MEMO' as const,
            body: 'Unexplained footsteps reported down the corridor. Lights keep failing near sector junctions.',
          };
          loreIdx++;

          const nGroup = new THREE.Group();
          nGroup.position.set(worldPos.x, floorY, worldPos.z);

          const stand = new THREE.Mesh(
            new THREE.BoxGeometry(0.48, 0.62, 0.42),
            fuseBaseMat
          );
          stand.position.y = 0.31;
          nGroup.add(stand);

          const paper = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.025, 0.34), lorePaperMat);
          paper.position.set(0, 0.635, 0);
          paper.rotation.y = 0.25;
          nGroup.add(paper);

          group.add(nGroup);
          collectibles.push({
            id: `lore-${collectIdx++}`,
            kind: 'lore',
            position: worldPos.clone(),
            floor: floorIdx,
            collected: false,
            mesh: nGroup,
            loreTitle: noteDef.title,
            loreBody: noteDef.body,
            loreCategory: noteDef.category,
          });
        } else if (ch === 'B') {
          const bGroup = new THREE.Group();
          bGroup.position.set(worldPos.x, floorY + 0.085, worldPos.z);
          bGroup.rotation.z = Math.PI / 2;
          bGroup.rotation.y = (gx * 1.7 + gz * 0.9) % Math.PI;

          const body = new THREE.Mesh(batteryBodyGeo, batteryBodyMat);
          bGroup.add(body);
          const cap = new THREE.Mesh(batteryCapGeo, batteryGlowMat);
          cap.position.y = 0.135;
          bGroup.add(cap);

          group.add(bGroup);
          collectibles.push({
            id: `bat-${collectIdx++}`,
            kind: 'battery',
            position: worldPos.clone(),
            floor: floorIdx,
            collected: false,
            mesh: bGroup,
          });
        } else if (ch === 'K') {
          const fGroup = new THREE.Group();
          fGroup.position.set(worldPos.x, floorY + 1.15, worldPos.z);

          const pedestal = new THREE.Mesh(
            new THREE.CylinderGeometry(0.11, 0.15, 1.1, 8),
            fuseBaseMat
          );
          pedestal.position.y = -0.58;
          fGroup.add(pedestal);

          const box = new THREE.Mesh(fuseBoxGeo, fuseBaseMat);
          fGroup.add(box);

          const ledMat = new THREE.MeshStandardMaterial({
            color: 0xa6422c,
            emissive: 0x8c2a18,
            emissiveIntensity: 0.72,
          });
          const led = new THREE.Mesh(new THREE.SphereGeometry(0.036, 8, 8), ledMat);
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
            floor: floorIdx,
            collected: false,
            mesh: fGroup,
          });
        } else if (ch === 'X') {
          const termGroup = new THREE.Group();
          termGroup.position.set(worldPos.x, floorY, worldPos.z);
          if (wallFacing) {
            termGroup.rotation.y = wallFacing.rotY + Math.PI;
          }

          const base = new THREE.Mesh(
            new THREE.BoxGeometry(0.68, 1.05, 0.48),
            fuseBaseMat
          );
          base.position.y = 0.525;
          termGroup.add(base);

          const screen = new THREE.Mesh(
            new THREE.BoxGeometry(0.54, 0.36, 0.08),
            new THREE.MeshStandardMaterial({
              color: 0x38d8c8,
              emissive: 0x1ca898,
              emissiveIntensity: 1.5,
              roughness: 0.25,
            })
          );
          screen.position.set(0, 1.24, 0.04);
          screen.rotation.x = -0.22;
          termGroup.add(screen);

          const beacon = new THREE.Mesh(
            new THREE.SphereGeometry(0.055, 8, 8),
            keycardMat
          );
          beacon.position.set(0.22, 1.08, 0.16);
          termGroup.add(beacon);

          group.add(termGroup);
          propColliders.push({
            minX: worldPos.x - 0.34,
            maxX: worldPos.x + 0.34,
            minZ: worldPos.z - 0.34,
            maxZ: worldPos.z + 0.34,
            floor: floorIdx,
          });
          collectibles.push({
            id: `secret-${collectIdx++}`,
            kind: 'secret_console',
            position: worldPos.clone(),
            floor: floorIdx,
            collected: false,
            mesh: termGroup,
          });
        }

        if (ch === 'L') {
          const safe = isSafeNeighbor(gx, gz, floorIdx);
          const isBroken = !safe && (gx * 5 + gz * 9 + floorIdx * 3) % 11 === 0;
          const tubeMat = new THREE.MeshStandardMaterial({
            color: isBroken ? 0x262926 : safe ? 0xd9f2ef : 0xd0e2c8,
            emissive: isBroken ? 0x050505 : safe ? 0xa3dad5 : 0x9ec494,
            emissiveIntensity: isBroken ? 0.05 : safe ? 1.45 : 1.05,
          });
          const housing = new THREE.Mesh(fixtureFrameGeo, fixtureFrameMat);
          housing.position.set(worldPos.x, floorY + wallHeight - 0.03, worldPos.z);
          staticPropGroup.add(housing);

          const tube = new THREE.Mesh(tubeGeo, tubeMat);
          tube.position.set(worldPos.x, floorY + wallHeight - (isBroken ? 0.14 : 0.065), worldPos.z);
          if (isBroken) {
            tube.rotation.z = 0.18;
            tube.rotation.x = 0.08;
          }
          group.add(tube);

          fixtures.push({
            position: new THREE.Vector3(worldPos.x, floorY + wallHeight - 0.2, worldPos.z),
            floor: floorIdx,
            mesh: tube,
            material: tubeMat,
            baseEmissive: isBroken ? 0.05 : safe ? 1.45 : 1.05,
            flickerTimer: ((gx * 13 + gz * 7 + floorIdx * 5) % 11) * 0.4,
            flickerStrength: safe ? 0.08 : 0.45 + ((gx + gz) % 3) * 0.18,
            isDead: isBroken || (!safe && (gx * 3 + gz * 5 + floorIdx) % 7 === 0),
            isBroken,
          });
        }
      }
    }

    for (let k = prevColliderCount; k < propColliders.length; k++) {
      propColliders[k].floor = floorIdx;
    }
  }

  // Scary Staircases connecting Upper Floor (floor 1) down to Lower Floor (floor 0)
  if (floorCount > 1 && stairs.length > 0) {
    const stairTreadMat = new THREE.MeshStandardMaterial({
      color: biome === 'poolrooms' ? 0x244242 : 0x252020,
      roughness: biome === 'poolrooms' ? 0.28 : 0.88,
      metalness: biome === 'poolrooms' ? 0.18 : 0.12,
    });
    const stairNosingMat = new THREE.MeshStandardMaterial({
      color: biome === 'poolrooms' ? 0x16292a : 0x62461f,
      roughness: 0.65,
      metalness: 0.35,
    });
    const railMat = new THREE.MeshStandardMaterial({
      color: biome === 'poolrooms' ? 0x2f4d4b : 0x3b2c25,
      roughness: 0.58,
      metalness: 0.6,
    });
    const cableMat = new THREE.MeshStandardMaterial({
      color: 0x111312,
      roughness: 0.9,
    });

    for (let sIdx = 0; sIdx < stairs.length; sIdx++) {
      const st = stairs[sIdx];
      const sg = new THREE.Group();
      const span = st.length * cellSize;
      const centerX = (st.minX + st.maxX) * 0.5;
      const centerZ = (st.minZ + st.maxZ) * 0.5;
      sg.position.set(centerX, 0, centerZ);
      // Orient local +Z in the descending direction (top -> bottom)
      const yawDown = Math.atan2(st.dx, st.dz);
      sg.rotation.y = yawDown;

      const stairW = cellSize - 0.04;
      const halfSpan = span * 0.5;
      const numSteps = 18;
      const stepRun = span / numSteps;
      const stepRise = floorElevation / numSteps;

      for (let i = 0; i < numSteps; i++) {
        const yTop = floorElevation - (i + 1) * stepRise;
        const zCenter = -halfSpan + (i + 0.5) * stepRun;
        // Solid block below each step down to y=0 (clean, zero gaps underneath or at sides)
        const blockH = Math.max(0.18, yTop);
        const tread = new THREE.Mesh(
          new THREE.BoxGeometry(stairW, blockH, stepRun + 0.03),
          stairTreadMat
        );
        tread.position.set(0, blockH * 0.5, zCenter);
        sg.add(tread);

        // Dark worn nosing lip on each step edge
        const lip = new THREE.Mesh(
          new THREE.BoxGeometry(stairW, 0.038, 0.06),
          stairNosingMat
        );
        lip.position.set(0, yTop + 0.012, zCenter + stepRun * 0.44);
        sg.add(lip);
      }

      // Sloped side stringers, curbs & handrails tucked neatly along shaft walls
      const slopeLen = Math.hypot(span, floorElevation);
      const slopeAngle = Math.atan2(floorElevation, span);
      const slabThickness = Math.max(0.24, floorElevation - wallHeight);
      const shaftCheekGeo = new THREE.BoxGeometry(0.14, slabThickness + 0.16, span + 0.08);
      for (const side of [-1, 1] as const) {
        const railX = side * (cellSize * 0.5 - 0.22);
        const railBar = new THREE.Mesh(
          new THREE.BoxGeometry(0.055, 0.055, slopeLen + 0.2),
          railMat
        );
        railBar.position.set(railX, floorElevation * 0.5 + 0.92, 0);
        railBar.rotation.x = slopeAngle;
        sg.add(railBar);

        const midBar = new THREE.Mesh(
          new THREE.BoxGeometry(0.035, 0.035, slopeLen + 0.16),
          railMat
        );
        midBar.position.set(railX, floorElevation * 0.5 + 0.5, 0);
        midBar.rotation.x = slopeAngle;
        sg.add(midBar);

        for (let p = 0; p <= 4; p++) {
          const frac = p / 4;
          const pz = THREE.MathUtils.lerp(-halfSpan + 0.22, halfSpan - 0.22, frac);
          const py = floorElevation * (1 - frac);
          const post = new THREE.Mesh(
            new THREE.BoxGeometry(0.05, 0.96, 0.05),
            railMat
          );
          post.position.set(railX, py + 0.48, pz);
          sg.add(post);
        }

        // Wall-edge concrete curb trim along stairwell shaft walls
        const curb = new THREE.Mesh(
          new THREE.BoxGeometry(0.12, 0.26, slopeLen + 0.18),
          stairNosingMat
        );
        curb.position.set(side * (cellSize * 0.5 - 0.07), floorElevation * 0.5 + 0.1, 0);
        curb.rotation.x = slopeAngle;
        sg.add(curb);

        // Seal the full ceiling-to-floor slab gap along BOTH stairwell side walls
        const shaftCheek = new THREE.Mesh(shaftCheekGeo, wallMats[0]);
        shaftCheek.position.set(
          side * (cellSize * 0.5 - 0.05),
          wallHeight + slabThickness * 0.5,
          0
        );
        sg.add(shaftCheek);
      }

      // Top & Bottom slab seals eliminating any visible gap between lower ceiling & upper floor
      const topUnderSealH = slabThickness + 0.06;
      const topUnderSeal = new THREE.Mesh(
        new THREE.BoxGeometry(cellSize - 0.04, topUnderSealH, 0.16),
        wallMats[0]
      );
      topUnderSeal.position.set(0, floorElevation - 0.01 - topUnderSealH * 0.5, -halfSpan - 0.05);
      sg.add(topUnderSeal);

      const bottomSlabSeal = new THREE.Mesh(
        new THREE.BoxGeometry(cellSize - 0.04, slabThickness + 0.08, 0.24),
        wallMats[0]
      );
      bottomSlabSeal.position.set(0, wallHeight + slabThickness * 0.5 - 0.01, halfSpan);
      sg.add(bottomSlabSeal);

      const bottomFascia = new THREE.Mesh(
        new THREE.BoxGeometry(cellSize - 0.06, 0.14, 0.08),
        stairNosingMat
      );
      bottomFascia.position.set(0, wallHeight - 0.02, halfSpan - 0.11);
      sg.add(bottomFascia);

      // Wide, permanently open Top Entrance (Floor 1) & Bottom Exit (Floor 0) portal arches
      const jambGeo = new THREE.BoxGeometry(0.16, wallHeight, 0.22);
      const lintelGeo = new THREE.BoxGeometry(cellSize - 0.06, wallHeight - 2.66, 0.24);
      const jambX = cellSize * 0.5 - 0.09;
      for (const [portalY, portalZ] of [
        [floorElevation, -halfSpan + 0.06],
        [0, halfSpan - 0.06],
      ] as const) {
        const jambL = new THREE.Mesh(jambGeo, railMat);
        jambL.position.set(-jambX, portalY + wallHeight * 0.5, portalZ);
        sg.add(jambL);

        const jambR = new THREE.Mesh(jambGeo, railMat);
        jambR.position.set(jambX, portalY + wallHeight * 0.5, portalZ);
        sg.add(jambR);

        const lintel = new THREE.Mesh(lintelGeo, railMat);
        lintel.position.set(0, portalY + 2.66 + (wallHeight - 2.66) * 0.5, portalZ);
        sg.add(lintel);
      }

      const topSignText =
        biome === 'poolrooms' ? '▼ LOWER BASIN STAIRS' : '▼ SUB-STAGE FLOOR 00B';
      const topSign = new THREE.Mesh(
        new THREE.BoxGeometry(1.42, 0.28, 0.045),
        new THREE.MeshStandardMaterial({
          map: ProceduralTextures.getSignTexture(
            topSignText,
            biome === 'poolrooms' ? '#122929' : '#261412',
            biome === 'poolrooms' ? '#8de0d6' : '#e6a06c'
          ),
          roughness: 0.65,
        })
      );
      topSign.position.set(0, floorElevation + 2.94, -halfSpan - 0.05);
      topSign.rotation.y = Math.PI;
      sg.add(topSign);

      const bottomSignText =
        biome === 'poolrooms' ? '▲ UPPER GALLERY (F2)' : '▲ UPPER BALCONY (F2)';
      const bottomSign = new THREE.Mesh(
        new THREE.BoxGeometry(1.42, 0.28, 0.045),
        new THREE.MeshStandardMaterial({
          map: ProceduralTextures.getSignTexture(
            bottomSignText,
            biome === 'poolrooms' ? '#122929' : '#261412',
            biome === 'poolrooms' ? '#8de0d6' : '#e6a06c'
          ),
          roughness: 0.65,
        })
      );
      bottomSign.position.set(0, 2.94, halfSpan + 0.05);
      sg.add(bottomSign);

      // Eerie hanging cables from the double-height ceiling down into the stairwell shaft
      for (const cx of [-0.65, 0.72]) {
        const dropLen = 2.1 + (sIdx % 2) * 0.5;
        const cable = new THREE.Mesh(
          new THREE.CylinderGeometry(0.018, 0.018, dropLen, 5),
          cableMat
        );
        cable.position.set(cx, floorElevation + wallHeight - dropLen * 0.5, cx > 0 ? 1.1 : -0.8);
        cable.rotation.z = cx > 0 ? 0.06 : -0.05;
        sg.add(cable);
      }

      // Shallow dark water puddle at bottom of Poolrooms stairs
      if (biome === 'poolrooms') {
        const puddle = new THREE.Mesh(
          new THREE.PlaneGeometry(stairW * 0.92, cellSize * 0.72),
          waterTileMat
        );
        puddle.rotation.x = -Math.PI / 2;
        puddle.position.set(0, 0.042, halfSpan - cellSize * 0.34);
        sg.add(puddle);
      }

      staticPropGroup.add(sg);

      // Flickering dim stairwell wall/overhead fixture halfway down the dark shaft
      const lampWorldY = floorElevation * 0.72 + 2.35;
      const lampZOffset = 0.0;
      const lampWorldPos = new THREE.Vector3(
        centerX + Math.sin(yawDown) * lampZOffset,
        lampWorldY,
        centerZ + Math.cos(yawDown) * lampZOffset
      );
      const stairLampMat = new THREE.MeshStandardMaterial({
        color: biome === 'poolrooms' ? 0x9cd4cc : 0xcfa482,
        emissive: biome === 'poolrooms' ? 0x3b7d75 : 0x7a3820,
        emissiveIntensity: 0.92,
      });
      const stairLampMesh = new THREE.Mesh(
        new THREE.BoxGeometry(0.75, 0.06, 0.16),
        stairLampMat
      );
      stairLampMesh.position.copy(lampWorldPos);
      stairLampMesh.rotation.y = yawDown;
      group.add(stairLampMesh);
      fixtures.push({
        position: lampWorldPos.clone(),
        floor: 0,
        mesh: stairLampMesh,
        material: stairLampMat,
        baseEmissive: 0.92,
        flickerTimer: sIdx * 1.7 + 0.5,
        flickerStrength: 0.72,
        isDead: false,
        isBroken: false,
      });
    }
  }

  // Instanced walls across 3 surface variants (3 draw calls total across both floors!)
  const wallGeo = new THREE.BoxGeometry(cellSize, wallHeight, cellSize);
  const dummy = new THREE.Object3D();
  wallVariants.forEach((coords, vIdx) => {
    if (coords.length === 0) return;
    const wMesh = new THREE.InstancedMesh(wallGeo, wallMats[vIdx], coords.length);
    wMesh.receiveShadow = quality === 'high';
    wMesh.castShadow = quality === 'high';
    coords.forEach((c, idx) => {
      const fY = (c.floor ?? 0) * floorElevation;
      dummy.position.set(c.gx * cellSize, fY + wallHeight / 2, c.gz * cellSize);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      wMesh.setMatrixAt(idx, dummy.matrix);
    });
    wMesh.instanceMatrix.needsUpdate = true;
    group.add(wMesh);
  });

  // Instanced corner pilasters (1 draw call for beveled wall edges)
  if (cornerTrimPositions.length > 0) {
    const pilasterGeo = new THREE.BoxGeometry(0.14, wallHeight, 0.14);
    const pilasterMesh = new THREE.InstancedMesh(
      pilasterGeo,
      trimMat,
      cornerTrimPositions.length
    );
    cornerTrimPositions.forEach((p, idx) => {
      dummy.position.copy(p);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      pilasterMesh.setMatrixAt(idx, dummy.matrix);
    });
    pilasterMesh.instanceMatrix.needsUpdate = true;
    group.add(pilasterMesh);
  }

  // Instanced ceiling cross-beams, air ducts & pipes
  if (beamPositions.length > 0) {
    const beamGeo = new THREE.BoxGeometry(cellSize, 0.12, 0.18);
    const beamMesh = new THREE.InstancedMesh(beamGeo, trimMat, beamPositions.length);
    beamPositions.forEach((p, idx) => {
      dummy.position.copy(p);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      beamMesh.setMatrixAt(idx, dummy.matrix);
    });
    beamMesh.instanceMatrix.needsUpdate = true;
    group.add(beamMesh);
  }

  if (ductPositions.length > 0) {
    const ductGeo = new THREE.BoxGeometry(0.55, 0.24, cellSize * 0.98);
    const ductMesh = new THREE.InstancedMesh(ductGeo, ductMat, ductPositions.length);
    ductPositions.forEach((d, idx) => {
      dummy.position.copy(d.pos);
      dummy.rotation.set(0, d.rotY, 0);
      dummy.updateMatrix();
      ductMesh.setMatrixAt(idx, dummy.matrix);
    });
    ductMesh.instanceMatrix.needsUpdate = true;
    group.add(ductMesh);
  }

  if (pipePositions.length > 0) {
    const pipeGeo = new THREE.CylinderGeometry(0.055, 0.055, cellSize * 0.98, 7);
    pipeGeo.rotateX(Math.PI / 2);
    const pipeMesh = new THREE.InstancedMesh(pipeGeo, pipeMat, pipePositions.length);
    pipePositions.forEach((d, idx) => {
      dummy.position.copy(d.pos);
      dummy.rotation.set(0, d.rotY, 0);
      dummy.updateMatrix();
      pipeMesh.setMatrixAt(idx, dummy.matrix);
    });
    pipeMesh.instanceMatrix.needsUpdate = true;
    group.add(pipeMesh);
  }

  // Walk-in Exit Elevator Cab + Double Sliding Steel Doors + Frame + Illuminated EXIT Sign
  const exitDoorX = exitPosition.x - cellSize * 0.46;
  propBuilder.buildDoorFrame(
    staticPropGroup,
    new THREE.Vector3(exitDoorX, exitPosition.y, exitPosition.z),
    Math.PI / 2,
    cellSize,
    wallHeight,
    false
  );

  if (definition.nextSectorLabel) {
    const destSign = new THREE.Mesh(
      new THREE.BoxGeometry(1.12, 0.26, 0.04),
      new THREE.MeshStandardMaterial({
        map: ProceduralTextures.getSignTexture(
          definition.nextSectorLabel,
          '#18241d',
          '#b7e0be'
        ),
        roughness: 0.65,
      })
    );
    destSign.position.set(exitDoorX - 0.07, exitPosition.y + 2.9, exitPosition.z);
    destSign.rotation.y = -Math.PI / 2;
    staticPropGroup.add(destSign);
  }

  // Arrival Elevator Frame at Spawn (S cell east threshold on spawn floor)
  const arrivalDoorX = spawnPosition.x + cellSize * 0.46;
  propBuilder.buildDoorFrame(
    staticPropGroup,
    new THREE.Vector3(arrivalDoorX, spawnPosition.y, spawnPosition.z),
    Math.PI / 2,
    cellSize,
    wallHeight,
    false
  );

  // Merge all static props, signs, housings & frames into 1 draw call per shared material
  mergeStaticGroupByMaterial(staticPropGroup, group, quality === 'high');

  // Enlarged Walk-in Exit Elevator Interior Cab (~3.2m deep x ~2.88m wide inside E shaft)
  const cabBackX = exitPosition.x + cellSize * 0.48;
  const cabDepth = cabBackX - exitDoorX;
  const cabCenterX = (exitDoorX + cabBackX) * 0.5;
  const cabHalfW = 1.44;
  const cabSteelMat = new THREE.MeshStandardMaterial({
    color: 0x2a312c,
    roughness: 0.42,
    metalness: 0.62,
  });
  const cabTrimMat = new THREE.MeshStandardMaterial({
    color: 0x455047,
    roughness: 0.35,
    metalness: 0.72,
  });

  const buildElevatorCabShell = (
    centerX: number,
    baseY: number,
    centerZ: number,
    backX: number,
    backDir: 1 | -1,
    doorX: number,
    panelX: number
  ): void => {
    const floor = new THREE.Mesh(
      new THREE.BoxGeometry(cabDepth, 0.03, cabHalfW * 2),
      cabSteelMat
    );
    floor.position.set(centerX, baseY + 0.015, centerZ);
    group.add(floor);

    const backWall = new THREE.Mesh(
      new THREE.BoxGeometry(0.08, 2.7, cabHalfW * 2),
      cabSteelMat
    );
    backWall.position.set(backX - backDir * 0.04, baseY + 1.35, centerZ);
    group.add(backWall);

    const jambWidth = Math.max(0.2, cellSize * 0.5 - cabHalfW + 0.48);
    const headerH = Math.max(0.25, wallHeight - 2.5);
    const header = new THREE.Mesh(
      new THREE.BoxGeometry(0.18, headerH, cellSize * 0.98),
      cabSteelMat
    );
    header.position.set(doorX, baseY + 2.5 + headerH * 0.5, centerZ);
    group.add(header);

    for (const side of [-1, 1] as const) {
      const sideWall = new THREE.Mesh(
        new THREE.BoxGeometry(cabDepth, 2.7, 0.08),
        cabSteelMat
      );
      sideWall.position.set(centerX, baseY + 1.35, centerZ + side * cabHalfW);
      group.add(sideWall);

      const jamb = new THREE.Mesh(
        new THREE.BoxGeometry(0.18, wallHeight, jambWidth),
        cabSteelMat
      );
      jamb.position.set(
        doorX,
        baseY + wallHeight * 0.5,
        centerZ + side * (cellSize * 0.5 - jambWidth * 0.5 + 0.02)
      );
      group.add(jamb);

      const rail = new THREE.Mesh(
        new THREE.BoxGeometry(cabDepth * 0.84, 0.045, 0.05),
        cabTrimMat
      );
      rail.position.set(centerX, baseY + 1.0, centerZ + side * (cabHalfW - 0.08));
      group.add(rail);
    }

    const backRail = new THREE.Mesh(
      new THREE.BoxGeometry(0.05, 0.045, cabHalfW * 1.72),
      cabTrimMat
    );
    backRail.position.set(backX - backDir * 0.12, baseY + 1.0, centerZ);
    group.add(backRail);

    const ceiling = new THREE.Mesh(
      new THREE.BoxGeometry(cabDepth, 0.06, cabHalfW * 2),
      cabSteelMat
    );
    ceiling.position.set(centerX, baseY + 2.68, centerZ);
    group.add(ceiling);

    const lampMat = new THREE.MeshStandardMaterial({
      color: 0xe6eed6,
      emissive: 0xc2d8a8,
      emissiveIntensity: 0.95,
    });
    const lamp = new THREE.Mesh(
      new THREE.BoxGeometry(cabDepth * 0.56, 0.04, 0.96),
      lampMat
    );
    lamp.position.set(centerX, baseY + 2.63, centerZ);
    group.add(lamp);

    const cabLight = new THREE.PointLight(0xd2e4bf, 3.6, 7.6, 1.25);
    cabLight.position.set(centerX, baseY + 2.42, centerZ);
    group.add(cabLight);

    const panelBox = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.42, 0.05), cabTrimMat);
    panelBox.position.set(panelX, baseY + 1.25, centerZ + cabHalfW - 0.06);
    group.add(panelBox);
    const panelLed = new THREE.Mesh(
      new THREE.BoxGeometry(0.07, 0.07, 0.06),
      new THREE.MeshStandardMaterial({
        color: 0x62bd52,
        emissive: 0x3b8e2e,
        emissiveIntensity: 0.9,
      })
    );
    panelLed.position.set(panelX, baseY + 1.31, centerZ + cabHalfW - 0.065);
    group.add(panelLed);
  };

  buildElevatorCabShell(
    cabCenterX,
    exitPosition.y,
    exitPosition.z,
    cabBackX,
    1,
    exitDoorX,
    exitDoorX + 0.45
  );

  const spawnCabBackX = spawnPosition.x - cellSize * 0.48;
  const spawnCabCenterX = (spawnCabBackX + arrivalDoorX) * 0.5;
  buildElevatorCabShell(
    spawnCabCenterX,
    spawnPosition.y,
    spawnPosition.z,
    spawnCabBackX,
    -1,
    arrivalDoorX,
    arrivalDoorX - 0.45
  );

  // Double sliding Exit Elevator Doors (wide ~1.92m clear doorway)
  const exitDoorMat = new THREE.MeshStandardMaterial({
    color: 0x262d27,
    roughness: 0.45,
    metalness: 0.62,
  });
  const exitDoorLeft = new THREE.Mesh(
    new THREE.BoxGeometry(0.11, 2.52, 0.98),
    exitDoorMat
  );
  exitDoorLeft.position.set(exitDoorX, exitPosition.y + 1.26, exitPosition.z - 0.495);
  const exitDoorRight = new THREE.Mesh(
    new THREE.BoxGeometry(0.11, 2.52, 0.98),
    exitDoorMat
  );
  exitDoorRight.position.set(exitDoorX, exitPosition.y + 1.26, exitPosition.z + 0.495);

  const slitMat = new THREE.MeshStandardMaterial({
    color: 0x0b100b,
    roughness: 0.2,
    metalness: 0.8,
  });
  for (const leaf of [exitDoorLeft, exitDoorRight]) {
    const seamStrip = new THREE.Mesh(new THREE.BoxGeometry(0.125, 2.46, 0.04), cabTrimMat);
    seamStrip.position.set(0, 0, leaf === exitDoorLeft ? 0.47 : -0.47);
    leaf.add(seamStrip);
    const viewSlit = new THREE.Mesh(new THREE.BoxGeometry(0.125, 0.42, 0.16), slitMat);
    viewSlit.position.set(0, 0.42, leaf === exitDoorLeft ? 0.21 : -0.21);
    leaf.add(viewSlit);
  }
  group.add(exitDoorLeft);
  group.add(exitDoorRight);
  const exitDoorMesh = exitDoorLeft;

  const exitSignMat = new THREE.MeshStandardMaterial({
    color: 0x9e3228,
    emissive: 0x7c1f18,
    emissiveIntensity: 0.75,
  });
  const exitSign = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.24, 1.04), exitSignMat);
  exitSign.position.set(exitDoorX - 0.06, exitPosition.y + 2.66, exitPosition.z);
  group.add(exitSign);

  // Double sliding Arrival Elevator Doors at Spawn
  const arrivalDoorLeft = new THREE.Mesh(
    new THREE.BoxGeometry(0.11, 2.52, 0.98),
    cabSteelMat
  );
  arrivalDoorLeft.position.set(arrivalDoorX, spawnPosition.y + 1.26, spawnPosition.z - 1.44);
  const arrivalDoorRight = new THREE.Mesh(
    new THREE.BoxGeometry(0.11, 2.52, 0.98),
    cabSteelMat
  );
  arrivalDoorRight.position.set(arrivalDoorX, spawnPosition.y + 1.26, spawnPosition.z + 1.44);
  for (const leaf of [arrivalDoorLeft, arrivalDoorRight]) {
    const seamStrip = new THREE.Mesh(new THREE.BoxGeometry(0.125, 2.46, 0.04), cabTrimMat);
    seamStrip.position.set(0, 0, leaf === arrivalDoorLeft ? 0.47 : -0.47);
    leaf.add(seamStrip);
  }
  group.add(arrivalDoorLeft);
  group.add(arrivalDoorRight);

  // Pooled nearby PointLights for Chromebook performance
  const poolSize = quality === 'low' ? 2 : quality === 'medium' ? 3 : 4;
  const lightPool: THREE.PointLight[] = [];
  for (let i = 0; i < poolSize; i++) {
    const pLight = new THREE.PointLight(0xc2deba, 9.5, 11.5, 1.25);
    pLight.position.set(0, -50, 0);
    group.add(pLight);
    lightPool.push(pLight);
  }

  scene.add(group);

  let localDarknessCenter: THREE.Vector3 | null = null;
  let localDarknessTimer = 0;
  let localDarknessDuration = 1.0;

  const triggerLocalLightFailure = (worldPos: THREE.Vector3, durationSec = 1.15): void => {
    localDarknessCenter = worldPos.clone();
    localDarknessDuration = Math.max(0.4, durationSec);
    localDarknessTimer = localDarknessDuration;
  };

  const hasLineOfSight = (from: THREE.Vector3, to: THREE.Vector3): boolean => {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const dz = to.z - from.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.05) {
      if (floorCount <= 1 || Math.abs(dy) < 1.8) return true;
      const st = getStairAtWorld(from.x, from.z);
      return Boolean(st);
    }
    const steps = Math.ceil(dist / (cellSize * 0.22));
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const sx = from.x + dx * t;
      const sy = from.y + dy * t;
      const sz = from.z + dz * t;
      const gx = Math.round(sx / cellSize);
      const gz = Math.round(sz / cellSize);
      if (floorCount <= 1) {
        if (isBlockedCell(gx, gz, 0)) return false;
        continue;
      }
      const st = isStairCell(gx, gz);
      if (st) {
        const stairSurface = getGroundHeight(sx, sz, sy);
        if (sy < stairSurface - 0.15) return false;
      } else {
        if (sy >= wallHeight - 0.05 && sy <= floorElevation + 0.08) {
          // Ray intersects solid floor/ceiling slab outside stairwell shafts
          return false;
        }
        const f = sy >= floorElevation - 0.15 ? 1 : 0;
        if (isBlockedCell(gx, gz, f)) return false;
      }
    }
    return true;
  };

  let exitDoorProgress = 0;
  let exitLockedInside = false;
  let arrivalDoorProgress = 1;

  const setExitDoorOpen = (progress: number): void => {
    exitDoorProgress = THREE.MathUtils.clamp(progress, 0, 1);
    const offset = THREE.MathUtils.lerp(0.495, 1.44, exitDoorProgress);
    exitDoorLeft.position.z = exitPosition.z - offset;
    exitDoorRight.position.z = exitPosition.z + offset;
  };

  const setExitLockedInside = (locked: boolean): void => {
    exitLockedInside = locked;
  };

  const setArrivalDoorOpen = (progress: number): void => {
    arrivalDoorProgress = THREE.MathUtils.clamp(progress, 0, 1);
    const offset = THREE.MathUtils.lerp(0.495, 1.44, arrivalDoorProgress);
    arrivalDoorLeft.position.z = spawnPosition.z - offset;
    arrivalDoorRight.position.z = spawnPosition.z + offset;
  };

  const resolveCircleCollision = (
    pos: THREE.Vector3,
    radius: number,
    floorHint?: number
  ): void => {
    const activeFloor = floorHint ?? getFloorAtPos(pos);
    const center = worldToGrid(pos, activeFloor);
    const activeStair = getStairAtWorld(pos.x, pos.z) ?? isStairCell(center.gx, center.gz);
    const half = cellSize / 2;
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const gx = center.gx + dx;
        const gz = center.gz + dz;
        if (
          activeStair &&
          ((gx === activeStair.topCell.gx && gz === activeStair.topCell.gz) ||
            (gx === activeStair.bottomCell.gx && gz === activeStair.bottomCell.gz))
        ) {
          continue;
        }
        if (!isBlockedCell(gx, gz, activeFloor)) continue;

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

    // Collide against large furniture/generator props on the active floor
    for (const c of propColliders) {
      if ((c.floor ?? 0) !== activeFloor) continue;
      const closestX = THREE.MathUtils.clamp(pos.x, c.minX, c.maxX);
      const closestZ = THREE.MathUtils.clamp(pos.z, c.minZ, c.maxZ);
      const distX = pos.x - closestX;
      const distZ = pos.z - closestZ;
      const distSq = distX * distX + distZ * distZ;
      if (distSq < radius * radius) {
        const dist = Math.sqrt(distSq);
        if (dist > 0.0001) {
          const push = radius - dist;
          pos.x += (distX / dist) * push;
          pos.z += (distZ / dist) * push;
        }
      }
    }

    // Exit elevator closed door collision, cab walls & inside-cab one-way lock (exit is on Floor 0)
    if (activeFloor === 0 && Math.abs(pos.z - exitPosition.z) < cellSize * 0.5) {
      if (exitLockedInside) {
        const doorClearMinX =
          exitDoorX + 0.14 + (1 - exitDoorProgress) * (0.06 + radius);
        if (pos.x < doorClearMinX) {
          pos.x = doorClearMinX;
        }
      } else if (exitDoorProgress < 0.72) {
        if (pos.x + radius > exitDoorX - 0.06 && pos.x < exitDoorX + 0.45) {
          pos.x = exitDoorX - 0.06 - radius;
        }
      }

      if (pos.x > exitDoorX + 0.05) {
        if (pos.x + radius > cabBackX - 0.1) {
          pos.x = cabBackX - 0.1 - radius;
        }
        pos.z = THREE.MathUtils.clamp(
          pos.z,
          exitPosition.z - cabHalfW + 0.1 + radius,
          exitPosition.z + cabHalfW - 0.1 - radius
        );
      }
    }

    // Arrival elevator cab walls & door collision while opening on spawn floor
    const spawnFloor = floorCount > 1 && spawnPosition.y >= floorElevation * 0.5 ? 1 : 0;
    if (
      activeFloor === spawnFloor &&
      Math.abs(pos.z - spawnPosition.z) < cellSize * 0.5 &&
      pos.x < arrivalDoorX + 0.4
    ) {
      if (pos.x < arrivalDoorX - 0.05) {
        if (pos.x - radius < spawnCabBackX + 0.1) {
          pos.x = spawnCabBackX + 0.1 + radius;
        }
        pos.z = THREE.MathUtils.clamp(
          pos.z,
          spawnPosition.z - cabHalfW + 0.1 + radius,
          spawnPosition.z + cabHalfW - 0.1 - radius
        );
      }
      if (
        arrivalDoorProgress < 0.72 &&
        pos.x < arrivalDoorX + 0.35 &&
        pos.x + radius > arrivalDoorX - 0.06
      ) {
        pos.x = arrivalDoorX - 0.06 - radius;
      }
    }
  };

  const updateLights = (
    dt: number,
    playerPos: THREE.Vector3,
    eventFlickerBoost: number
  ): void => {
    if (localDarknessTimer > 0) {
      localDarknessTimer = Math.max(0, localDarknessTimer - dt);
      if (localDarknessTimer <= 0) {
        localDarknessCenter = null;
      }
    }

    const sorted = fixtures
      .map((f) => ({
        fixture: f,
        distSq:
          (f.position.x - playerPos.x) ** 2 +
          ((f.position.y - playerPos.y) * 1.8) ** 2 +
          (f.position.z - playerPos.z) ** 2,
      }))
      .sort((a, b) => a.distSq - b.distSq);

    for (let i = 0; i < fixtures.length; i++) {
      const f = fixtures[i];
      if (f.isBroken) {
        f.material.emissiveIntensity = 0.03;
        continue;
      }

      // Check local fluorescent failure blackout near relocating monster
      if (localDarknessTimer > 0 && localDarknessCenter) {
        const df = Math.hypot(
          f.position.x - localDarknessCenter.x,
          f.position.z - localDarknessCenter.z
        );
        const dy = Math.abs(f.position.y - (localDarknessCenter.y + wallHeight * 0.7));
        if (df < 11.5 && dy < 4.2) {
          const phase = localDarknessTimer / Math.max(0.1, localDarknessDuration);
          if (phase > 0.28) {
            f.material.emissiveIntensity = 0.02;
            continue;
          } else {
            f.flickerTimer += dt;
            const stutter = Math.sin(f.flickerTimer * 44) > 0.2 ? 0.55 : 0.04;
            f.material.emissiveIntensity = f.baseEmissive * stutter;
            continue;
          }
        }
      }

      if (f.isDead && eventFlickerBoost <= 0.1) {
        f.material.emissiveIntensity = 0.06;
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
      mat.color.setHex(0x55a840);
      mat.emissive.setHex(0x377a24);
      mat.emissiveIntensity = 0.92;
    }
    if (lever) {
      lever.rotation.x = 0.45;
    }
  };

  const setExitUnlockedVisual = (unlocked: boolean): void => {
    if (unlocked) {
      exitSignMat.color.setHex(0x4a9e42);
      exitSignMat.emissive.setHex(0x2f7c26);
      exitSignMat.emissiveIntensity = 0.95;
      exitDoorMat.emissive.setHex(0x0c210b);
    } else {
      exitSignMat.color.setHex(0x9e3228);
      exitSignMat.emissive.setHex(0x7c1f18);
      exitSignMat.emissiveIntensity = 0.75;
      exitDoorMat.emissive.setHex(0x000000);
    }
  };

  const unlockDoor = (door: LockedDoorRef): void => {
    if (door.unlocked) return;
    door.unlocked = true;
    door.mesh.rotation.y = Math.PI * 0.44;
    door.mesh.position.x -= 0.55;
    door.mesh.position.z += 0.55;
    const led = door.mesh.getObjectByName('door-led') as THREE.Mesh | undefined;
    if (led) {
      led.material = new THREE.MeshStandardMaterial({
        color: 0x55a840,
        emissive: 0x377a24,
        emissiveIntensity: 0.85,
      });
    }
  };

  const dispose = (): void => {
    scene.remove(group);
    propBuilder.dispose();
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
    floorCount,
    floorElevation,
    stairs,
    spawnPosition,
    exitPosition,
    exitDoorX,
    exitDoorMesh,
    exitSignMat,
    patrolPoints,
    safeRoomCells,
    walkableCells,
    collectibles,
    lockedDoors,
    fixtures,
    lightPool,
    getGridForFloor,
    isWallCell,
    isBlockedCell,
    isSafeCell,
    isStairCell,
    getStairAtWorld,
    getGroundHeight,
    getFloorFromGroundY,
    getFloorAtPos,
    worldToGrid,
    gridToWorld,
    cellToWorld,
    hasLineOfSight,
    resolveCircleCollision,
    updateLights,
    triggerLocalLightFailure,
    setFuseActivatedVisual,
    setExitUnlockedVisual,
    setExitDoorOpen,
    setExitLockedInside,
    setArrivalDoorOpen,
    unlockDoor,
    dispose,
  };
}
