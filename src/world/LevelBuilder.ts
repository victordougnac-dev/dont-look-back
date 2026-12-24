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
  mesh: THREE.Mesh;
  unlocked: boolean;
  position: THREE.Vector3;
}

export interface BuiltLevel {
  definition: LevelDefinition;
  group: THREE.Group;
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
  isWallCell: (gx: number, gz: number) => boolean;
  isBlockedCell: (gx: number, gz: number) => boolean;
  isSafeCell: (gx: number, gz: number) => boolean;
  worldToGrid: (pos: THREE.Vector3) => CellCoord;
  gridToWorld: (gx: number, gz: number, y?: number) => THREE.Vector3;
  hasLineOfSight: (from: THREE.Vector3, to: THREE.Vector3) => boolean;
  resolveCircleCollision: (pos: THREE.Vector3, radius: number) => void;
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

  const lockedDoors: LockedDoorRef[] = [];

  const isBlockedCell = (gx: number, gz: number): boolean => {
    if (isWallCell(gx, gz)) return true;
    for (const d of lockedDoors) {
      if (!d.unlocked && d.gx === gx && d.gz === gz) return true;
    }
    return false;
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

  const isSafeCell = (gx: number, gz: number): boolean => {
    if (gz < 0 || gz >= rows || gx < 0 || gx >= cols) return false;
    const ch = grid[gz][gx];
    return ch === 'R' || (ch === 'L' && isSafeNeighbor(gx, gz));
  };

  // Find adjacent wall direction so props/signs hug walls cleanly
  const findWallFacing = (gx: number, gz: number): { dx: number; dz: number; rotY: number } | null => {
    const dirs: [number, number, number][] = [
      [0, -1, 0],
      [1, 0, -Math.PI / 2],
      [0, 1, Math.PI],
      [-1, 0, Math.PI / 2],
    ];
    for (const [dx, dz, rotY] of dirs) {
      if (isWallCell(gx + dx, gz + dz)) {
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

  for (let gz = 0; gz < rows; gz++) {
    for (let gx = 0; gx < cols; gx++) {
      const ch = grid[gz][gx];
      if (ch === '#') {
        const variant = ((gx * 7 + gz * 13) % 3) as 0 | 1 | 2;
        wallVariants[variant].push({ gx, gz });

        // Add subtle corner pilaster columns where wall corners meet walkable space
        const openN = !isWallCell(gx, gz - 1);
        const openS = !isWallCell(gx, gz + 1);
        const openW = !isWallCell(gx - 1, gz);
        const openE = !isWallCell(gx + 1, gz);
        const half = cellSize / 2;
        if ((openN || openS) && (openW || openE)) {
          const cx = gx * cellSize + (openE ? half : -half);
          const cz = gz * cellSize + (openS ? half : -half);
          cornerTrimPositions.push(new THREE.Vector3(cx, wallHeight / 2, cz));
        }
        continue;
      }

      walkableCells.push({ gx, gz });
      const worldPos = gridToWorld(gx, gz, 0);
      const wallFacing = findWallFacing(gx, gz);

      // Constructed ceiling beams & corridor ducts/pipes
      if ((gx + gz) % 2 === 0) {
        beamPositions.push(new THREE.Vector3(worldPos.x, wallHeight - 0.06, worldPos.z));
      }
      if (gx % 3 === 0 && !isWallCell(gx, gz - 1) && !isWallCell(gx, gz + 1)) {
        ductPositions.push({
          pos: new THREE.Vector3(worldPos.x, wallHeight - 0.17, worldPos.z),
          rotY: 0,
        });
      } else if (gz % 3 === 0 && !isWallCell(gx - 1, gz) && !isWallCell(gx + 1, gz)) {
        pipePositions.push({
          pos: new THREE.Vector3(worldPos.x + 0.55, wallHeight - 0.14, worldPos.z),
          rotY: Math.PI / 2,
        });
      }

      // Deterministic wall signs, electrical conduit boxes & scattered papers
      if (wallFacing && ch === '.') {
        const hash = (gx * 31 + gz * 17) % 29;
        const wallEdge = new THREE.Vector3(
          worldPos.x + wallFacing.dx * (cellSize * 0.48),
          0,
          worldPos.z + wallFacing.dz * (cellSize * 0.48)
        );
        if (hash === 3) {
          propBuilder.buildElectricalPanel(staticPropGroup, wallEdge, wallFacing.rotY);
        } else if (hash === 7) {
          const signLabel =
            biome === 'mall'
              ? ['FOOD COURT', 'STORE CLOSED', 'ARCADE WING', 'ESCALATORS'][roomNum++ % 4]
              : biome === 'poolrooms'
              ? `POOL BAY ${roomNum++}`
              : `${definition.sectorCode} • RM ${roomNum++}`;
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
            0,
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
        water.position.set(worldPos.x, 0.042, worldPos.z);
        staticPropGroup.add(water);
      } else if (ch === 'S') {
        spawnPosition = worldPos.clone();
        if (wallFacing) {
          propBuilder.buildDoorFrame(
            staticPropGroup,
            new THREE.Vector3(
              worldPos.x + wallFacing.dx * (cellSize * 0.44),
              0,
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
              0,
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
        safeRoomCells.push({ gx, gz });
        const patch = new THREE.Mesh(
          new THREE.PlaneGeometry(cellSize * 0.98, cellSize * 0.98),
          safeFloorMat
        );
        patch.rotation.x = -Math.PI / 2;
        patch.position.set(worldPos.x, 0.008, worldPos.z);
        staticPropGroup.add(patch);
        if (wallFacing && (gx + gz) % 2 === 0) {
          propBuilder.buildWallSign(
            staticPropGroup,
            new THREE.Vector3(
              worldPos.x + wallFacing.dx * (cellSize * 0.48),
              0,
              worldPos.z + wallFacing.dz * (cellSize * 0.48)
            ),
            wallFacing.rotY,
            'SAFE ZONE',
            '#3d918b'
          );
        }
      } else if (ch === 'G') {
        // Industrial generator / power unit tucked cleanly near wall if present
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
              0,
              worldPos.z + wallFacing.dz * (cellSize * 0.48)
            ),
            wallFacing.rotY,
            'GENERATOR',
            '#b87a24'
          );
        }
      } else if (ch === 'M') {
        // Security / Control Desk with Surveillance Monitors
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
              0,
              worldPos.z + wallFacing.dz * (cellSize * 0.48)
            ),
            wallFacing.rotY,
            'SECURITY',
            '#3c8a56'
          );
        }
      } else if (ch === 'H') {
        // Abandoned Office Desk or Storage Shelf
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
        // Locked maintenance door across a 1-cell doorway
        const horiz = isWallCell(gx - 1, gz) && isWallCell(gx + 1, gz);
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
            mesh: doorMesh,
            unlocked: false,
            position: worldPos.clone(),
          });
        }
      } else if (ch === 'C') {
        const cardGroup = new THREE.Group();
        cardGroup.position.set(worldPos.x, 0, worldPos.z);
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
          collected: false,
          mesh: cardGroup,
        });
      } else if (ch === 'N') {
        // Discoverable document / security log resting on a small crate/table
        const noteDef = definition.loreNotes?.[loreIdx] ?? {
          title: `Log #${loreIdx + 1}`,
          category: 'MEMO' as const,
          body: 'Unexplained footsteps reported down the corridor. Lights keep failing near sector junctions.',
        };
        loreIdx++;

        const nGroup = new THREE.Group();
        nGroup.position.set(worldPos.x, 0, worldPos.z);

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
          collected: false,
          mesh: nGroup,
          loreTitle: noteDef.title,
          loreBody: noteDef.body,
          loreCategory: noteDef.category,
        });
      } else if (ch === 'B') {
        const bGroup = new THREE.Group();
        bGroup.position.set(worldPos.x, 0.085, worldPos.z);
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
          collected: false,
          mesh: fGroup,
        });
      } else if (ch === 'X') {
        const termGroup = new THREE.Group();
        termGroup.position.set(worldPos.x, 0, worldPos.z);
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
        });
        collectibles.push({
          id: `secret-${collectIdx++}`,
          kind: 'secret_console',
          position: worldPos.clone(),
          collected: false,
          mesh: termGroup,
        });
      }

      if (ch === 'L') {
        const safe = isSafeNeighbor(gx, gz);
        const isBroken = !safe && (gx * 5 + gz * 9) % 11 === 0;
        const tubeMat = new THREE.MeshStandardMaterial({
          color: isBroken ? 0x262926 : safe ? 0xd9f2ef : 0xd0e2c8,
          emissive: isBroken ? 0x050505 : safe ? 0xa3dad5 : 0x9ec494,
          emissiveIntensity: isBroken ? 0.05 : safe ? 1.45 : 1.05,
        });
        const housing = new THREE.Mesh(fixtureFrameGeo, fixtureFrameMat);
        housing.position.set(worldPos.x, wallHeight - 0.03, worldPos.z);
        staticPropGroup.add(housing);

        const tube = new THREE.Mesh(tubeGeo, tubeMat);
        tube.position.set(worldPos.x, wallHeight - (isBroken ? 0.14 : 0.065), worldPos.z);
        if (isBroken) {
          tube.rotation.z = 0.18;
          tube.rotation.x = 0.08;
        }
        group.add(tube);

        fixtures.push({
          position: new THREE.Vector3(worldPos.x, wallHeight - 0.2, worldPos.z),
          mesh: tube,
          material: tubeMat,
          baseEmissive: isBroken ? 0.05 : safe ? 1.45 : 1.05,
          flickerTimer: ((gx * 13 + gz * 7) % 11) * 0.4,
          flickerStrength: safe ? 0.08 : 0.45 + ((gx + gz) % 3) * 0.18,
          isDead: isBroken || (!safe && (gx * 3 + gz * 5) % 7 === 0),
          isBroken,
        });
      }
    }
  }

  // Instanced walls across 3 surface variants (3 draw calls total!)
  const wallGeo = new THREE.BoxGeometry(cellSize, wallHeight, cellSize);
  const dummy = new THREE.Object3D();
  wallVariants.forEach((coords, vIdx) => {
    if (coords.length === 0) return;
    const wMesh = new THREE.InstancedMesh(wallGeo, wallMats[vIdx], coords.length);
    wMesh.receiveShadow = quality === 'high';
    wMesh.castShadow = quality === 'high';
    coords.forEach((c, idx) => {
      dummy.position.set(c.gx * cellSize, wallHeight / 2, c.gz * cellSize);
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
    new THREE.Vector3(exitDoorX, 0, exitPosition.z),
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
    destSign.position.set(exitDoorX - 0.07, 2.9, exitPosition.z);
    destSign.rotation.y = -Math.PI / 2;
    staticPropGroup.add(destSign);
  }

  // Arrival Elevator Frame at Spawn (S cell east threshold)
  const arrivalDoorX = spawnPosition.x + cellSize * 0.46;
  propBuilder.buildDoorFrame(
    staticPropGroup,
    new THREE.Vector3(arrivalDoorX, 0, spawnPosition.z),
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
    floor.position.set(centerX, 0.015, centerZ);
    group.add(floor);

    const backWall = new THREE.Mesh(
      new THREE.BoxGeometry(0.08, 2.7, cabHalfW * 2),
      cabSteelMat
    );
    backWall.position.set(backX - backDir * 0.04, 1.35, centerZ);
    group.add(backWall);

    const jambWidth = Math.max(0.2, cellSize * 0.5 - cabHalfW + 0.48);
    const headerH = Math.max(0.25, wallHeight - 2.5);
    const header = new THREE.Mesh(
      new THREE.BoxGeometry(0.18, headerH, cellSize * 0.98),
      cabSteelMat
    );
    header.position.set(doorX, 2.5 + headerH * 0.5, centerZ);
    group.add(header);

    for (const side of [-1, 1] as const) {
      const sideWall = new THREE.Mesh(
        new THREE.BoxGeometry(cabDepth, 2.7, 0.08),
        cabSteelMat
      );
      sideWall.position.set(centerX, 1.35, centerZ + side * cabHalfW);
      group.add(sideWall);

      const jamb = new THREE.Mesh(
        new THREE.BoxGeometry(0.18, wallHeight, jambWidth),
        cabSteelMat
      );
      jamb.position.set(doorX, wallHeight * 0.5, centerZ + side * (cellSize * 0.5 - jambWidth * 0.5 + 0.02));
      group.add(jamb);

      const rail = new THREE.Mesh(
        new THREE.BoxGeometry(cabDepth * 0.84, 0.045, 0.05),
        cabTrimMat
      );
      rail.position.set(centerX, 1.0, centerZ + side * (cabHalfW - 0.08));
      group.add(rail);
    }

    const backRail = new THREE.Mesh(
      new THREE.BoxGeometry(0.05, 0.045, cabHalfW * 1.72),
      cabTrimMat
    );
    backRail.position.set(backX - backDir * 0.12, 1.0, centerZ);
    group.add(backRail);

    const ceiling = new THREE.Mesh(
      new THREE.BoxGeometry(cabDepth, 0.06, cabHalfW * 2),
      cabSteelMat
    );
    ceiling.position.set(centerX, 2.68, centerZ);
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
    lamp.position.set(centerX, 2.63, centerZ);
    group.add(lamp);

    const cabLight = new THREE.PointLight(0xd2e4bf, 3.6, 7.6, 1.25);
    cabLight.position.set(centerX, 2.42, centerZ);
    group.add(cabLight);

    const panelBox = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.42, 0.05), cabTrimMat);
    panelBox.position.set(panelX, 1.25, centerZ + cabHalfW - 0.06);
    group.add(panelBox);
    const panelLed = new THREE.Mesh(
      new THREE.BoxGeometry(0.07, 0.07, 0.06),
      new THREE.MeshStandardMaterial({
        color: 0x62bd52,
        emissive: 0x3b8e2e,
        emissiveIntensity: 0.9,
      })
    );
    panelLed.position.set(panelX, 1.31, centerZ + cabHalfW - 0.065);
    group.add(panelLed);
  };

  buildElevatorCabShell(cabCenterX, exitPosition.z, cabBackX, 1, exitDoorX, exitDoorX + 0.45);

  const spawnCabBackX = spawnPosition.x - cellSize * 0.48;
  const spawnCabCenterX = (spawnCabBackX + arrivalDoorX) * 0.5;
  buildElevatorCabShell(
    spawnCabCenterX,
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
  exitDoorLeft.position.set(exitDoorX, 1.26, exitPosition.z - 0.495);
  const exitDoorRight = new THREE.Mesh(
    new THREE.BoxGeometry(0.11, 2.52, 0.98),
    exitDoorMat
  );
  exitDoorRight.position.set(exitDoorX, 1.26, exitPosition.z + 0.495);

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
  exitSign.position.set(exitDoorX - 0.06, 2.66, exitPosition.z);
  group.add(exitSign);

  // Double sliding Arrival Elevator Doors at Spawn
  const arrivalDoorLeft = new THREE.Mesh(
    new THREE.BoxGeometry(0.11, 2.52, 0.98),
    cabSteelMat
  );
  arrivalDoorLeft.position.set(arrivalDoorX, 1.26, spawnPosition.z - 1.44);
  const arrivalDoorRight = new THREE.Mesh(
    new THREE.BoxGeometry(0.11, 2.52, 0.98),
    cabSteelMat
  );
  arrivalDoorRight.position.set(arrivalDoorX, 1.26, spawnPosition.z + 1.44);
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
      if (isBlockedCell(gx, gz)) return false;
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

  const resolveCircleCollision = (pos: THREE.Vector3, radius: number): void => {
    const center = worldToGrid(pos);
    const half = cellSize / 2;
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const gx = center.gx + dx;
        const gz = center.gz + dz;
        if (!isBlockedCell(gx, gz)) continue;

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

    // Collide against large furniture/generator props
    for (const c of propColliders) {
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

    // Exit elevator closed door collision, cab walls & inside-cab one-way lock
    if (Math.abs(pos.z - exitPosition.z) < cellSize * 0.5) {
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

    // Arrival elevator cab walls & door collision while opening on a new level
    if (Math.abs(pos.z - spawnPosition.z) < cellSize * 0.5 && pos.x < arrivalDoorX + 0.4) {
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
          (f.position.x - playerPos.x) ** 2 + (f.position.z - playerPos.z) ** 2,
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
        if (df < 11.5) {
          const phase = localDarknessTimer / Math.max(0.1, localDarknessDuration);
          // Out completely for middle/early portion, then brief stutter flicker back on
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
    // Swing door open cleanly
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
    isWallCell,
    isBlockedCell,
    isSafeCell,
    worldToGrid,
    gridToWorld,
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
