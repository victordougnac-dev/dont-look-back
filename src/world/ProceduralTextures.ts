import * as THREE from 'three';

function makeCanvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class ProceduralTextures {
  private static cache = new Map<string, THREE.CanvasTexture>();

  static getEntitySkin(): THREE.CanvasTexture {
    const key = 'entity-skin-v2';
    const existing = this.cache.get(key);
    if (existing) return existing;

    const [canvas, ctx] = makeCanvas(256);
    const rand = mulberry32(1337);

    const grad = ctx.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, '#6aa333');
    grad.addColorStop(0.5, '#4d7c23');
    grad.addColorStop(1, '#263e11');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);

    // Mottled sickly blotches
    for (let i = 0; i < 480; i++) {
      const x = rand() * 256;
      const y = rand() * 256;
      const r = 2 + rand() * 14;
      const dark = rand() > 0.42;
      ctx.fillStyle = dark
        ? `rgba(14, 28, 7, ${0.09 + rand() * 0.16})`
        : `rgba(145, 206, 68, ${0.07 + rand() * 0.12})`;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Fine organic veins & stretch creases
    ctx.lineWidth = 1;
    for (let i = 0; i < 95; i++) {
      ctx.strokeStyle =
        rand() > 0.82 ? 'rgba(92, 16, 16, 0.16)' : 'rgba(12, 24, 5, 0.15)';
      let x = rand() * 256;
      let y = rand() * 256;
      ctx.beginPath();
      ctx.moveTo(x, y);
      for (let s = 0; s < 3; s++) {
        x += (rand() - 0.5) * 18;
        y += 6 + rand() * 14;
        ctx.lineTo(x, y);
      }
      ctx.stroke();
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.cache.set(key, tex);
    return tex;
  }

  static getEntityBump(): THREE.CanvasTexture {
    const key = 'entity-bump';
    const existing = this.cache.get(key);
    if (existing) return existing;

    const [canvas, ctx] = makeCanvas(256);
    const rand = mulberry32(4242);
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, 256, 256);

    for (let i = 0; i < 550; i++) {
      const v = Math.floor(95 + rand() * 70);
      ctx.fillStyle = `rgba(${v},${v},${v},0.28)`;
      ctx.beginPath();
      ctx.arc(rand() * 256, rand() * 256, 1 + rand() * 6, 0, Math.PI * 2);
      ctx.fill();
    }

    const tex = new THREE.CanvasTexture(canvas);
    this.cache.set(key, tex);
    return tex;
  }

  static getEntityFaceSkin(): THREE.CanvasTexture {
    const key = 'entity-face-skin-v1';
    const existing = this.cache.get(key);
    if (existing) return existing;

    const [canvas, ctx] = makeCanvas(256);
    const rand = mulberry32(2026);

    // Base mottled sickly olive-green
    const grad = ctx.createRadialGradient(128, 120, 24, 128, 128, 145);
    grad.addColorStop(0, '#72ad38');
    grad.addColorStop(0.55, '#528326');
    grad.addColorStop(1, '#2a4612');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);

    // Subtle organic skin mottling & pores
    for (let i = 0; i < 650; i++) {
      const x = rand() * 256;
      const y = rand() * 256;
      const r = 1 + rand() * 6;
      ctx.fillStyle =
        rand() > 0.45
          ? `rgba(14, 28, 6, ${0.06 + rand() * 0.11})`
          : `rgba(155, 218, 76, ${0.05 + rand() * 0.08})`;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Natural shadow shading around sunken eye sockets (centered on +Z via offset.x = 0.25)
    for (const sx of [98, 158]) {
      const eyeShadow = ctx.createRadialGradient(sx, 112, 5, sx, 112, 28);
      eyeShadow.addColorStop(0, 'rgba(6, 12, 3, 0.75)');
      eyeShadow.addColorStop(0.55, 'rgba(10, 18, 5, 0.35)');
      eyeShadow.addColorStop(1, 'rgba(10, 18, 5, 0)');
      ctx.fillStyle = eyeShadow;
      ctx.beginPath();
      ctx.arc(sx, 112, 28, 0, Math.PI * 2);
      ctx.fill();
    }

    // Smooth elliptical nasal bridge & under-nose contour (no hard edges)
    const noseShadow = ctx.createRadialGradient(128, 134, 2, 128, 134, 20);
    noseShadow.addColorStop(0, 'rgba(14, 24, 6, 0.24)');
    noseShadow.addColorStop(1, 'rgba(14, 24, 6, 0)');
    ctx.fillStyle = noseShadow;
    ctx.beginPath();
    ctx.arc(128, 134, 20, 0, Math.PI * 2);
    ctx.fill();

    // Subtle cheekbone highlight & hollow cheek shading
    for (const cx of [90, 166]) {
      const cheekGrad = ctx.createRadialGradient(cx, 144, 3, cx, 144, 22);
      cheekGrad.addColorStop(0, 'rgba(135, 202, 66, 0.2)');
      cheekGrad.addColorStop(1, 'rgba(18, 34, 8, 0)');
      ctx.fillStyle = cheekGrad;
      ctx.beginPath();
      ctx.arc(cx, 144, 22, 0, Math.PI * 2);
      ctx.fill();
    }

    // Soft smile crease shadow (muted dark crimson-brown, non-gore)
    ctx.strokeStyle = 'rgba(38, 10, 10, 0.34)';
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(92, 158);
    ctx.quadraticCurveTo(128, 174, 164, 158);
    ctx.stroke();

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.offset.x = 0.25;
    tex.colorSpace = THREE.SRGBColorSpace;
    this.cache.set(key, tex);
    return tex;
  }

  static getEntityFaceBump(): THREE.CanvasTexture {
    const key = 'entity-face-bump-v1';
    const existing = this.cache.get(key);
    if (existing) return existing;

    const [canvas, ctx] = makeCanvas(256);
    const rand = mulberry32(8181);
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, 256, 256);

    // Fine skin pores
    for (let i = 0; i < 1100; i++) {
      const v = rand() > 0.5 ? 105 : 148;
      ctx.fillStyle = `rgba(${v},${v},${v},0.22)`;
      ctx.fillRect(rand() * 256, rand() * 256, 1.5, 1.5);
    }

    // Subtle smile & brow wrinkles
    ctx.strokeStyle = 'rgba(45,45,45,0.45)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(88, 162);
    ctx.quadraticCurveTo(128, 182, 168, 162);
    ctx.stroke();

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.offset.x = 0.25;
    this.cache.set(key, tex);
    return tex;
  }

  static getWallTexture(tintHex: number, variant: 0 | 1 | 2 = 0): THREE.CanvasTexture {
    const key = `wall-${tintHex}-v${variant}`;
    const existing = this.cache.get(key);
    if (existing) return existing;

    const [canvas, ctx] = makeCanvas(256);
    const rand = mulberry32(tintHex ^ (variant * 0x85ebca6b + 0x9e3779b9));

    const color = new THREE.Color(tintHex);
    const shift = variant === 1 ? 0.86 : variant === 2 ? 1.06 : 1.0;
    const r = Math.min(255, Math.round(color.r * 255 * shift));
    const g = Math.min(255, Math.round(color.g * 255 * shift));
    const b = Math.min(255, Math.round(color.b * 255 * shift));

    ctx.fillStyle = `rgb(${r},${g},${b})`;
    ctx.fillRect(0, 0, 256, 256);

    if (variant === 0) {
      // Peeling damp wallpaper strips & subtle vertical stripe motif
      for (let x = 0; x < 256; x += 32) {
        ctx.fillStyle = x % 64 === 0 ? 'rgba(0,0,0,0.14)' : 'rgba(255,255,255,0.03)';
        ctx.fillRect(x, 0, 2, 256);
        ctx.fillStyle = 'rgba(0,0,0,0.04)';
        ctx.fillRect(x + 14, 0, 6, 256);
      }
      // Peeling damp water stain patches
      for (let i = 0; i < 14; i++) {
        const sx = rand() * 256;
        const sy = rand() * 200;
        const sw = 10 + rand() * 28;
        const sh = 18 + rand() * 48;
        ctx.fillStyle = `rgba(12, 16, 10, ${0.12 + rand() * 0.14})`;
        ctx.fillRect(sx, sy, sw, sh);
      }
    } else if (variant === 1) {
      // Industrial poured concrete blocks with formwork seams & tie-holes
      for (let y = 0; y < 256; y += 64) {
        ctx.fillStyle = 'rgba(0,0,0,0.22)';
        ctx.fillRect(0, y, 256, 2);
      }
      for (let x = 0; x < 256; x += 128) {
        ctx.fillStyle = 'rgba(0,0,0,0.18)';
        ctx.fillRect(x, 0, 2, 256);
      }
      // Concrete tie-holes
      for (let y = 32; y < 256; y += 64) {
        for (let x = 32; x < 256; x += 64) {
          ctx.fillStyle = 'rgba(0,0,0,0.34)';
          ctx.beginPath();
          ctx.arc(x, y, 3, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    } else {
      // Lower wainscot / dark damp plaster upper wall
      ctx.fillStyle = 'rgba(0,0,0,0.18)';
      ctx.fillRect(0, 148, 256, 108);
      ctx.fillStyle = 'rgba(255,255,255,0.06)';
      ctx.fillRect(0, 145, 256, 3);
      ctx.fillStyle = 'rgba(0,0,0,0.28)';
      ctx.fillRect(0, 148, 256, 3);
    }

    // Grime speckles, scratches & subtle cracks across all variants
    for (let i = 0; i < 820; i++) {
      const x = rand() * 256;
      const y = rand() * 256;
      const sz = 1 + rand() * 4.5;
      ctx.fillStyle =
        rand() > 0.45
          ? `rgba(0,0,0,${0.05 + rand() * 0.11})`
          : `rgba(255,255,255,${0.015 + rand() * 0.035})`;
      ctx.fillRect(x, y, sz, sz);
    }

    // Cracks and scrape marks
    ctx.strokeStyle = 'rgba(8, 10, 8, 0.36)';
    ctx.lineWidth = 1.1;
    for (let c = 0; c < 12; c++) {
      let x = rand() * 256;
      let y = rand() * 230;
      ctx.beginPath();
      ctx.moveTo(x, y);
      const segs = 3 + Math.floor(rand() * 4);
      for (let s = 0; s < segs; s++) {
        x += (rand() - 0.5) * 24;
        y += (rand() - 0.2) * 18;
        ctx.lineTo(x, y);
      }
      ctx.stroke();
    }

    // Top ceiling shadow + bottom baseboard grime
    const topGrad = ctx.createLinearGradient(0, 0, 0, 68);
    topGrad.addColorStop(0, 'rgba(0,0,0,0.58)');
    topGrad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = topGrad;
    ctx.fillRect(0, 0, 256, 68);

    const botGrad = ctx.createLinearGradient(0, 176, 0, 256);
    botGrad.addColorStop(0, 'rgba(0,0,0,0)');
    botGrad.addColorStop(1, 'rgba(0,0,0,0.72)');
    ctx.fillStyle = botGrad;
    ctx.fillRect(0, 176, 256, 80);

    ctx.fillStyle = 'rgba(10,12,10,0.7)';
    ctx.fillRect(0, 238, 256, 18);

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    this.cache.set(key, tex);
    return tex;
  }

  static getWallBumpMap(): THREE.CanvasTexture {
    const key = 'wall-bump-v1';
    const existing = this.cache.get(key);
    if (existing) return existing;

    const [canvas, ctx] = makeCanvas(256);
    const rand = mulberry32(9911);

    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, 256, 256);

    // Panel grooves
    for (let x = 0; x < 256; x += 64) {
      ctx.fillStyle = '#404040';
      ctx.fillRect(x, 0, 2, 256);
    }
    // Pitting & plaster roughness
    for (let i = 0; i < 1200; i++) {
      const v = rand() > 0.5 ? 105 : 155;
      ctx.fillStyle = `rgba(${v},${v},${v},0.22)`;
      ctx.fillRect(rand() * 256, rand() * 256, 1 + rand() * 4, 1 + rand() * 4);
    }
    // Deep cracks
    ctx.strokeStyle = '#252525';
    ctx.lineWidth = 1.4;
    for (let c = 0; c < 14; c++) {
      let x = rand() * 256;
      let y = rand() * 256;
      ctx.beginPath();
      ctx.moveTo(x, y);
      for (let s = 0; s < 4; s++) {
        x += (rand() - 0.5) * 26;
        y += (rand() - 0.5) * 26;
        ctx.lineTo(x, y);
      }
      ctx.stroke();
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    this.cache.set(key, tex);
    return tex;
  }

  static getFloorTexture(tintHex: number, industrial = false): THREE.CanvasTexture {
    const key = `floor-${tintHex}-${industrial ? 'ind' : 'tile'}`;
    const existing = this.cache.get(key);
    if (existing) return existing;

    const [canvas, ctx] = makeCanvas(256);
    const rand = mulberry32(tintHex ^ (industrial ? 0x3c6ef372 : 0x517cc1b7));

    const color = new THREE.Color(tintHex);
    const r = Math.round(color.r * 255);
    const g = Math.round(color.g * 255);
    const b = Math.round(color.b * 255);

    ctx.fillStyle = `rgb(${r},${g},${b})`;
    ctx.fillRect(0, 0, 256, 256);

    const tile = industrial ? 128 : 64;
    for (let ty = 0; ty < 256; ty += tile) {
      for (let tx = 0; tx < 256; tx += tile) {
        const shade = (rand() - 0.5) * 22;
        ctx.fillStyle = `rgba(${shade > 0 ? 255 : 0}, ${shade > 0 ? 255 : 0}, ${shade > 0 ? 255 : 0}, ${Math.abs(shade) / 255})`;
        ctx.fillRect(tx + 1, ty + 1, tile - 2, tile - 2);
      }
    }

    ctx.strokeStyle = 'rgba(0,0,0,0.48)';
    ctx.lineWidth = industrial ? 3 : 2;
    for (let p = 0; p <= 256; p += tile) {
      ctx.beginPath();
      ctx.moveTo(p, 0);
      ctx.lineTo(p, 256);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, p);
      ctx.lineTo(256, p);
      ctx.stroke();
    }

    // Scuffs, damp stains & hairline floor cracks
    for (let i = 0; i < 360; i++) {
      const x = rand() * 256;
      const y = rand() * 256;
      ctx.fillStyle = `rgba(0,0,0,${0.05 + rand() * 0.14})`;
      ctx.beginPath();
      ctx.arc(x, y, 1 + rand() * 7, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.strokeStyle = 'rgba(12, 14, 12, 0.32)';
    ctx.lineWidth = 1;
    for (let i = 0; i < 18; i++) {
      const x = rand() * 256;
      const y = rand() * 256;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + (rand() - 0.5) * 28, y + (rand() - 0.5) * 28);
      ctx.stroke();
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    this.cache.set(key, tex);
    return tex;
  }

  static getFloorBumpMap(): THREE.CanvasTexture {
    const key = 'floor-bump-v1';
    const existing = this.cache.get(key);
    if (existing) return existing;

    const [canvas, ctx] = makeCanvas(256);
    const rand = mulberry32(7731);
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, 256, 256);

    ctx.strokeStyle = '#323232';
    ctx.lineWidth = 2;
    for (let p = 0; p <= 256; p += 64) {
      ctx.beginPath();
      ctx.moveTo(p, 0);
      ctx.lineTo(p, 256);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, p);
      ctx.lineTo(256, p);
      ctx.stroke();
    }
    for (let i = 0; i < 400; i++) {
      const v = rand() > 0.5 ? 112 : 146;
      ctx.fillStyle = `rgba(${v},${v},${v},0.22)`;
      ctx.fillRect(rand() * 256, rand() * 256, 2 + rand() * 4, 2 + rand() * 4);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    this.cache.set(key, tex);
    return tex;
  }

  static getCeilingTexture(tintHex: number): THREE.CanvasTexture {
    const key = `ceil-v2-${tintHex}`;
    const existing = this.cache.get(key);
    if (existing) return existing;

    const [canvas, ctx] = makeCanvas(128);
    const rand = mulberry32(tintHex ^ 0x1234567);

    const color = new THREE.Color(tintHex);
    ctx.fillStyle = `rgb(${Math.round(color.r * 255)},${Math.round(color.g * 255)},${Math.round(color.b * 255)})`;
    ctx.fillRect(0, 0, 128, 128);

    ctx.strokeStyle = 'rgba(0,0,0,0.52)';
    ctx.lineWidth = 2;
    for (let p = 0; p <= 128; p += 32) {
      ctx.beginPath();
      ctx.moveTo(p, 0);
      ctx.lineTo(p, 128);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, p);
      ctx.lineTo(128, p);
      ctx.stroke();
    }

    // Acoustic tile perforations & damp stains
    for (let i = 0; i < 190; i++) {
      ctx.fillStyle = `rgba(0,0,0,${0.06 + rand() * 0.14})`;
      ctx.fillRect(rand() * 128, rand() * 128, 1 + rand() * 4, 1 + rand() * 4);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    this.cache.set(key, tex);
    return tex;
  }

  static getSignTexture(label: string, bgHex = '#1a201a', fgHex = '#d8e3c9', accent = '#b54534'): THREE.CanvasTexture {
    const key = `sign-${label}-${bgHex}-${fgHex}-${accent}`;
    const existing = this.cache.get(key);
    if (existing) return existing;

    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 96;
    const ctx = canvas.getContext('2d')!;

    ctx.fillStyle = bgHex;
    ctx.fillRect(0, 0, 256, 96);

    ctx.strokeStyle = accent;
    ctx.lineWidth = 5;
    ctx.strokeRect(5, 5, 246, 86);

    ctx.fillStyle = accent;
    ctx.fillRect(10, 10, 236, 14);

    ctx.fillStyle = fgHex;
    ctx.font = 'bold 24px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, 128, 56, 228);

    // Grime smudge
    ctx.fillStyle = 'rgba(0,0,0,0.22)';
    ctx.fillRect(0, 0, 256, 96);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.cache.set(key, tex);
    return tex;
  }

  static getMonitorTexture(mode: 'cctv' | 'log' | 'offline'): THREE.CanvasTexture {
    const key = `mon-${mode}`;
    const existing = this.cache.get(key);
    if (existing) return existing;

    const [canvas, ctx] = makeCanvas(128);
    ctx.fillStyle = mode === 'offline' ? '#090b09' : '#08150c';
    ctx.fillRect(0, 0, 128, 128);

    if (mode === 'cctv') {
      ctx.strokeStyle = '#3ea85a';
      ctx.lineWidth = 2;
      ctx.strokeRect(6, 6, 116, 116);
      ctx.fillStyle = '#4ad16e';
      ctx.font = 'bold 12px monospace';
      ctx.fillText('CAM-04 REC', 12, 24);
      ctx.fillStyle = 'rgba(74, 209, 110, 0.25)';
      ctx.fillRect(36, 38, 56, 64);
      ctx.fillStyle = '#8ef5a8';
      ctx.fillRect(58, 52, 12, 34); // eerie silhouette on monitor!
    } else if (mode === 'log') {
      ctx.fillStyle = '#62d982';
      ctx.font = '10px monospace';
      ctx.fillText('> SECTOR LOG', 10, 22);
      ctx.fillText('> ANOMALY: 03:14', 10, 42);
      ctx.fillText('> LIGHTS FAILING', 10, 62);
      ctx.fillText('> DO NOT LOOK BACK', 10, 82);
    } else {
      ctx.fillStyle = '#70322c';
      ctx.font = 'bold 12px monospace';
      ctx.fillText('NO SIGNAL', 24, 66);
    }

    // CRT scanlines
    ctx.fillStyle = 'rgba(0,0,0,0.34)';
    for (let y = 0; y < 128; y += 4) {
      ctx.fillRect(0, y, 128, 1);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.cache.set(key, tex);
    return tex;
  }

  static getPoolTileTexture(tintHex: number, isWall = false): THREE.CanvasTexture {
    const key = `pool-tile-${tintHex}-${isWall ? 'w' : 'f'}`;
    const existing = this.cache.get(key);
    if (existing) return existing;

    const [canvas, ctx] = makeCanvas(256);
    const rand = mulberry32(tintHex ^ (isWall ? 0x243f6a88 : 0x85a308d3));
    const color = new THREE.Color(tintHex);
    const r = Math.round(color.r * 255);
    const g = Math.round(color.g * 255);
    const b = Math.round(color.b * 255);

    ctx.fillStyle = `rgb(${r},${g},${b})`;
    ctx.fillRect(0, 0, 256, 256);

    const tile = isWall ? 32 : 32;
    for (let ty = 0; ty < 256; ty += tile) {
      for (let tx = 0; tx < 256; tx += tile) {
        const delta = (rand() - 0.5) * 18;
        ctx.fillStyle = `rgba(${delta > 0 ? 255 : 0},${delta > 0 ? 255 : 0},${delta > 0 ? 255 : 0},${Math.abs(delta) / 255})`;
        ctx.fillRect(tx + 1, ty + 1, tile - 2, tile - 2);
      }
    }

    // Crisp recessed pool grout lines
    ctx.strokeStyle = 'rgba(18, 36, 40, 0.52)';
    ctx.lineWidth = 2;
    for (let p = 0; p <= 256; p += tile) {
      ctx.beginPath();
      ctx.moveTo(p, 0);
      ctx.lineTo(p, 256);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, p);
      ctx.lineTo(256, p);
      ctx.stroke();
    }

    // Subtle damp waterline & mineral streaking
    for (let i = 0; i < 10; i++) {
      const x = rand() * 256;
      const y = isWall ? 160 + rand() * 90 : rand() * 256;
      ctx.fillStyle = `rgba(38, 86, 82, ${0.07 + rand() * 0.09})`;
      ctx.fillRect(x, y, 8 + rand() * 26, 4 + rand() * 18);
    }

    if (isWall) {
      const botGrad = ctx.createLinearGradient(0, 180, 0, 256);
      botGrad.addColorStop(0, 'rgba(0,0,0,0)');
      botGrad.addColorStop(1, 'rgba(6,24,26,0.58)');
      ctx.fillStyle = botGrad;
      ctx.fillRect(0, 180, 256, 76);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = isWall ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    this.cache.set(key, tex);
    return tex;
  }

  static getMallTerrazzoTexture(tintHex: number): THREE.CanvasTexture {
    const key = `mall-terrazzo-${tintHex}`;
    const existing = this.cache.get(key);
    if (existing) return existing;

    const [canvas, ctx] = makeCanvas(256);
    const rand = mulberry32(tintHex ^ 0x6a09e667);
    const color = new THREE.Color(tintHex);
    const r = Math.round(color.r * 255);
    const g = Math.round(color.g * 255);
    const b = Math.round(color.b * 255);

    ctx.fillStyle = `rgb(${r},${g},${b})`;
    ctx.fillRect(0, 0, 256, 256);

    // Checkerboard terrazzo concourse slab pattern
    const slab = 64;
    for (let ty = 0; ty < 256; ty += slab) {
      for (let tx = 0; tx < 256; tx += slab) {
        const alt = ((tx / slab + ty / slab) % 2) === 0;
        ctx.fillStyle = alt ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.09)';
        ctx.fillRect(tx, ty, slab, slab);
      }
    }

    // Terrazzo mineral flecks
    const flecks = ['rgba(235,230,220,0.18)', 'rgba(65,55,58,0.22)', 'rgba(130,108,96,0.16)'];
    for (let i = 0; i < 420; i++) {
      ctx.fillStyle = flecks[i % flecks.length];
      ctx.fillRect(rand() * 256, rand() * 256, 1.5 + rand() * 2.5, 1.5 + rand() * 2.5);
    }

    // Dark mall tile seams & dust smudges
    ctx.strokeStyle = 'rgba(0,0,0,0.36)';
    ctx.lineWidth = 2;
    for (let p = 0; p <= 256; p += slab) {
      ctx.beginPath();
      ctx.moveTo(p, 0);
      ctx.lineTo(p, 256);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, p);
      ctx.lineTo(256, p);
      ctx.stroke();
    }

    for (let i = 0; i < 18; i++) {
      ctx.fillStyle = `rgba(10, 10, 12, ${0.06 + rand() * 0.08})`;
      ctx.fillRect(rand() * 240, rand() * 240, 10 + rand() * 24, 2 + rand() * 6);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    this.cache.set(key, tex);
    return tex;
  }
}
