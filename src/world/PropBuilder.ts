import * as THREE from 'three';
import { PropCollider } from '../types';
import { ProceduralTextures } from './ProceduralTextures';

/**
 * Shared modular prop factory optimized for low-end Chromebooks.
 * Reuses geometries & materials across rooms and corridors.
 */
export class PropBuilder {
  private woodMat = new THREE.MeshStandardMaterial({
    color: 0x3b2f24,
    roughness: 0.85,
    metalness: 0.05,
  });
  private metalDarkMat = new THREE.MeshStandardMaterial({
    color: 0x262b28,
    roughness: 0.55,
    metalness: 0.48,
  });
  private metalRustMat = new THREE.MeshStandardMaterial({
    color: 0x3a322c,
    roughness: 0.72,
    metalness: 0.35,
  });
  private crateMat = new THREE.MeshStandardMaterial({
    color: 0x4b3f30,
    roughness: 0.9,
    metalness: 0.04,
  });
  private paperMat = new THREE.MeshStandardMaterial({
    color: 0xc8ccb8,
    roughness: 0.88,
  });
  private folderMat = new THREE.MeshStandardMaterial({
    color: 0x7b633c,
    roughness: 0.82,
  });
  private warningMat = new THREE.MeshStandardMaterial({
    color: 0xb08428,
    roughness: 0.65,
  });
  private redLedMat = new THREE.MeshStandardMaterial({
    color: 0xff4433,
    emissive: 0xd92818,
    emissiveIntensity: 1.5,
  });
  private greenLedMat = new THREE.MeshStandardMaterial({
    color: 0x73ef55,
    emissive: 0x48cc2c,
    emissiveIntensity: 1.5,
  });
  private monCctvMat = new THREE.MeshStandardMaterial({
    map: ProceduralTextures.getMonitorTexture('cctv'),
    emissive: 0x2b7540,
    emissiveMap: ProceduralTextures.getMonitorTexture('cctv'),
    emissiveIntensity: 0.85,
    roughness: 0.25,
  });
  private monLogMat = new THREE.MeshStandardMaterial({
    map: ProceduralTextures.getMonitorTexture('log'),
    emissive: 0x308247,
    emissiveMap: ProceduralTextures.getMonitorTexture('log'),
    emissiveIntensity: 0.8,
    roughness: 0.25,
  });
  private monOffMat = new THREE.MeshStandardMaterial({
    map: ProceduralTextures.getMonitorTexture('offline'),
    roughness: 0.3,
  });

  private disposables: (THREE.BufferGeometry | THREE.Material)[] = [];

  private trackGeo<T extends THREE.BufferGeometry>(g: T): T {
    this.disposables.push(g);
    return g;
  }

  private deskTopGeo = this.trackGeo(new THREE.BoxGeometry(1.35, 0.06, 0.68));
  private legGeo = this.trackGeo(new THREE.BoxGeometry(0.06, 0.72, 0.06));
  private paperGeo = this.trackGeo(new THREE.BoxGeometry(0.22, 0.008, 0.3));
  private folderGeo = this.trackGeo(new THREE.BoxGeometry(0.26, 0.02, 0.34));
  private boxGeo = this.trackGeo(new THREE.BoxGeometry(0.46, 0.42, 0.46));
  private smallBoxGeo = this.trackGeo(new THREE.BoxGeometry(0.32, 0.26, 0.34));
  private crtCaseGeo = this.trackGeo(new THREE.BoxGeometry(0.38, 0.34, 0.34));
  private crtScreenGeo = this.trackGeo(new THREE.PlaneGeometry(0.3, 0.24));

  constructor() {
    this.disposables.push(
      this.woodMat,
      this.metalDarkMat,
      this.metalRustMat,
      this.crateMat,
      this.paperMat,
      this.folderMat,
      this.warningMat,
      this.redLedMat,
      this.greenLedMat,
      this.monCctvMat,
      this.monLogMat,
      this.monOffMat
    );
  }

  private addCollider(
    colliders: PropCollider[],
    cx: number,
    cz: number,
    halfW: number,
    halfD: number
  ): void {
    colliders.push({
      minX: cx - halfW,
      maxX: cx + halfW,
      minZ: cz - halfD,
      maxZ: cz + halfD,
    });
  }

  buildDeskStation(
    parent: THREE.Group,
    colliders: PropCollider[],
    pos: THREE.Vector3,
    rotY: number,
    withComputer: boolean
  ): void {
    const g = new THREE.Group();
    g.position.copy(pos);
    g.rotation.y = rotY;

    const top = new THREE.Mesh(this.deskTopGeo, this.woodMat);
    top.position.y = 0.74;
    g.add(top);

    for (const [lx, lz] of [
      [-0.6, -0.28],
      [0.6, -0.28],
      [-0.6, 0.28],
      [0.6, 0.28],
    ]) {
      const leg = new THREE.Mesh(this.legGeo, this.metalDarkMat);
      leg.position.set(lx, 0.36, lz);
      g.add(leg);
    }

    // Scattered papers & folders
    const p1 = new THREE.Mesh(this.paperGeo, this.paperMat);
    p1.position.set(-0.28, 0.775, 0.06);
    p1.rotation.y = 0.24;
    g.add(p1);

    const f1 = new THREE.Mesh(this.folderGeo, this.folderMat);
    f1.position.set(0.32, 0.78, -0.05);
    f1.rotation.y = -0.35;
    g.add(f1);

    // Abandoned chair pushed slightly askew
    const chair = new THREE.Group();
    chair.position.set(0.08, 0, 0.56);
    chair.rotation.y = 0.42;
    const seat = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(0.44, 0.05, 0.42)),
      this.metalDarkMat
    );
    seat.position.y = 0.46;
    chair.add(seat);
    const back = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(0.44, 0.46, 0.05)),
      this.metalDarkMat
    );
    back.position.set(0, 0.7, 0.19);
    chair.add(back);
    const stem = new THREE.Mesh(
      this.trackGeo(new THREE.CylinderGeometry(0.035, 0.18, 0.44, 6)),
      this.metalDarkMat
    );
    stem.position.y = 0.22;
    chair.add(stem);
    g.add(chair);

    if (withComputer) {
      const crt = new THREE.Mesh(this.crtCaseGeo, this.metalDarkMat);
      crt.position.set(0.05, 0.94, -0.06);
      g.add(crt);

      const scr = new THREE.Mesh(this.crtScreenGeo, this.monLogMat);
      scr.position.set(0.05, 0.94, 0.115);
      g.add(scr);
    }

    parent.add(g);
    const cos = Math.abs(Math.cos(rotY));
    const sin = Math.abs(Math.sin(rotY));
    this.addCollider(
      colliders,
      pos.x,
      pos.z,
      0.68 * cos + 0.36 * sin,
      0.68 * sin + 0.36 * cos
    );
  }

  buildSecurityDesk(
    parent: THREE.Group,
    colliders: PropCollider[],
    pos: THREE.Vector3,
    rotY: number
  ): void {
    const g = new THREE.Group();
    g.position.copy(pos);
    g.rotation.y = rotY;

    const consoleBox = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(1.75, 0.82, 0.7)),
      this.metalDarkMat
    );
    consoleBox.position.y = 0.41;
    g.add(consoleBox);

    const mats = [this.monCctvMat, this.monLogMat, this.monOffMat];
    for (let i = -1; i <= 1; i++) {
      const crt = new THREE.Mesh(this.crtCaseGeo, this.metalRustMat);
      crt.position.set(i * 0.48, 0.99, -0.06);
      crt.rotation.y = -i * 0.12;
      g.add(crt);

      const scr = new THREE.Mesh(this.crtScreenGeo, mats[i + 1]);
      scr.position.set(i * 0.48, 0.99, 0.115);
      scr.rotation.y = -i * 0.12;
      g.add(scr);
    }

    parent.add(g);
    this.addCollider(colliders, pos.x, pos.z, 0.75, 0.55);
  }

  buildShelfUnit(
    parent: THREE.Group,
    colliders: PropCollider[],
    pos: THREE.Vector3,
    rotY: number
  ): void {
    const g = new THREE.Group();
    g.position.copy(pos);
    g.rotation.y = rotY;

    const postGeo = this.trackGeo(new THREE.BoxGeometry(0.05, 2.05, 0.05));
    const shelfGeo = this.trackGeo(new THREE.BoxGeometry(1.28, 0.04, 0.52));

    for (const [px, pz] of [
      [-0.62, -0.24],
      [0.62, -0.24],
      [-0.62, 0.24],
      [0.62, 0.24],
    ]) {
      const post = new THREE.Mesh(postGeo, this.metalRustMat);
      post.position.set(px, 1.02, pz);
      g.add(post);
    }

    for (const sy of [0.22, 0.86, 1.48, 2.02]) {
      const plank = new THREE.Mesh(shelfGeo, this.metalDarkMat);
      plank.position.y = sy;
      g.add(plank);
    }

    // Boxes & folders on shelves
    const b1 = new THREE.Mesh(this.boxGeo, this.crateMat);
    b1.position.set(-0.26, 0.45, 0);
    g.add(b1);

    const b2 = new THREE.Mesh(this.smallBoxGeo, this.crateMat);
    b2.position.set(0.3, 1.01, 0.03);
    b2.rotation.y = 0.2;
    g.add(b2);

    const f1 = new THREE.Mesh(this.folderGeo, this.folderMat);
    f1.position.set(-0.3, 1.51, 0);
    g.add(f1);

    parent.add(g);
    const cos = Math.abs(Math.cos(rotY));
    const sin = Math.abs(Math.sin(rotY));
    this.addCollider(
      colliders,
      pos.x,
      pos.z,
      0.64 * cos + 0.28 * sin,
      0.64 * sin + 0.28 * cos
    );
  }

  buildGenerator(
    parent: THREE.Group,
    colliders: PropCollider[],
    pos: THREE.Vector3,
    rotY: number
  ): void {
    const g = new THREE.Group();
    g.position.copy(pos);
    g.rotation.y = rotY;

    const base = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(1.5, 0.22, 0.92)),
      this.metalDarkMat
    );
    base.position.y = 0.11;
    g.add(base);

    const engineBlock = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(1.2, 0.96, 0.72)),
      this.metalRustMat
    );
    engineBlock.position.y = 0.7;
    g.add(engineBlock);

    const stripe = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(1.22, 0.1, 0.74)),
      this.warningMat
    );
    stripe.position.y = 0.34;
    g.add(stripe);

    const tank = new THREE.Mesh(
      this.trackGeo(new THREE.CylinderGeometry(0.24, 0.24, 1.15, 10)),
      this.metalDarkMat
    );
    tank.rotation.z = Math.PI / 2;
    tank.position.set(0, 1.32, 0);
    g.add(tank);

    const status = new THREE.Mesh(
      this.trackGeo(new THREE.SphereGeometry(0.055, 6, 6)),
      this.redLedMat
    );
    status.position.set(0.45, 0.95, 0.37);
    g.add(status);

    parent.add(g);
    this.addCollider(colliders, pos.x, pos.z, 0.72, 0.62);
  }

  buildElectricalPanel(parent: THREE.Group, pos: THREE.Vector3, rotY: number): void {
    const g = new THREE.Group();
    g.position.copy(pos);
    g.rotation.y = rotY;

    const box = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(0.56, 0.78, 0.16)),
      this.metalRustMat
    );
    box.position.y = 1.45;
    g.add(box);

    const conduit = new THREE.Mesh(
      this.trackGeo(new THREE.CylinderGeometry(0.025, 0.025, 1.6, 6)),
      this.metalDarkMat
    );
    conduit.position.set(0.14, 2.55, -0.02);
    g.add(conduit);

    const led = new THREE.Mesh(
      this.trackGeo(new THREE.SphereGeometry(0.032, 6, 6)),
      this.greenLedMat
    );
    led.position.set(-0.14, 1.68, 0.09);
    g.add(led);

    parent.add(g);
  }

  buildWallSign(
    parent: THREE.Group,
    pos: THREE.Vector3,
    rotY: number,
    label: string,
    accent = '#b54534'
  ): void {
    const tex = ProceduralTextures.getSignTexture(label, '#171c17', '#dce6ce', accent);
    const mat = new THREE.MeshStandardMaterial({
      map: tex,
      roughness: 0.7,
    });
    this.disposables.push(mat);

    const sign = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(0.76, 0.28, 0.03)),
      mat
    );
    sign.position.copy(pos);
    sign.position.y = 2.08;
    sign.rotation.y = rotY;
    parent.add(sign);
  }

  buildScatteredFloorPapers(parent: THREE.Group, pos: THREE.Vector3): void {
    for (let i = 0; i < 3; i++) {
      const sheet = new THREE.Mesh(
        this.paperGeo,
        i === 1 ? this.folderMat : this.paperMat
      );
      sheet.position.set(
        pos.x + (i - 1) * 0.28,
        0.012 + i * 0.002,
        pos.z + ((i % 2) - 0.5) * 0.24
      );
      sheet.rotation.y = i * 1.1 + 0.3;
      parent.add(sheet);
    }
  }

  buildDoorFrame(
    parent: THREE.Group,
    pos: THREE.Vector3,
    rotY: number,
    cellSize: number,
    wallHeight: number,
    lockedDoor = false
  ): THREE.Mesh | null {
    const g = new THREE.Group();
    g.position.copy(pos);
    g.rotation.y = rotY;

    const frameSideGeo = this.trackGeo(new THREE.BoxGeometry(0.16, 2.48, 0.24));
    const left = new THREE.Mesh(frameSideGeo, this.metalDarkMat);
    left.position.set(-0.76, 1.24, 0);
    g.add(left);

    const right = new THREE.Mesh(frameSideGeo, this.metalDarkMat);
    right.position.set(0.76, 1.24, 0);
    g.add(right);

    const lintel = new THREE.Mesh(
      this.trackGeo(new THREE.BoxGeometry(cellSize, wallHeight - 2.4, 0.24)),
      this.metalDarkMat
    );
    lintel.position.set(0, 2.4 + (wallHeight - 2.4) / 2, 0);
    g.add(lintel);

    let doorMesh: THREE.Mesh | null = null;
    if (lockedDoor) {
      const doorMat = new THREE.MeshStandardMaterial({
        color: 0x383f3a,
        roughness: 0.52,
        metalness: 0.45,
      });
      this.disposables.push(doorMat);
      doorMesh = new THREE.Mesh(
        this.trackGeo(new THREE.BoxGeometry(1.36, 2.38, 0.12)),
        doorMat
      );
      doorMesh.position.set(0, 1.19, 0);

      // Door handle & keycard lock indicator
      const handle = new THREE.Mesh(
        this.trackGeo(new THREE.BoxGeometry(0.18, 0.05, 0.18)),
        this.warningMat
      );
      handle.position.set(0.48, -0.1, 0);
      doorMesh.add(handle);

      const lockLed = new THREE.Mesh(
        this.trackGeo(new THREE.SphereGeometry(0.045, 6, 6)),
        this.redLedMat
      );
      lockLed.name = 'door-led';
      lockLed.position.set(0.5, 0.18, 0.08);
      doorMesh.add(lockLed);

      g.add(doorMesh);
    }

    parent.add(g);
    return doorMesh;
  }

  dispose(): void {
    for (const d of this.disposables) {
      d.dispose();
    }
    this.disposables = [];
  }
}
