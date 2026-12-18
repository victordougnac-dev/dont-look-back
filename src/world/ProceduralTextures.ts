import * as THREE from 'three';

function makeCanvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

// Deterministic pseudo-random for crisp repeatable procedural textures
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
    const key = 'entity-skin';
    const existing = this.cache.get(key);
    if (existing) return existing;

    const [canvas, ctx] = makeCanvas(256);
    const rand = mulberry32(1337);

    // Sickly olive-moss green base
    const grad = ctx.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, '#62982f');
    grad.addColorStop(0.5, '#4c7922');
    grad.addColorStop(1, '#2b4513');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);

    // Mottled organic skin patches and dark grime veins
    for (let i = 0; i < 420; i++) {
      const x = rand() * 256;
      const y = rand() * 256;
      const r = 2 + rand() * 14;
      const dark = rand() > 0.45;
      ctx.fillStyle = dark
        ? `rgba(18, 32, 8, ${0.08 + rand() * 0.14})`
        : `rgba(135, 196, 62, ${0.06 + rand() * 0.1})`;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Subtle pore/stretch striations
    ctx.strokeStyle = 'rgba(15, 25, 6, 0.12)';
    ctx.lineWidth = 1;
    for (let i = 0; i < 70; i++) {
      const x = rand() * 256;
      const y = rand() * 256;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + (rand() - 0.5) * 18, y + 8 + rand() * 22);
      ctx.stroke();
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.cache.set(key, tex);
    return tex;
  }

  static getWallTexture(tintHex: number): THREE.CanvasTexture {
    const key = `wall-${tintHex}`;
    const existing = this.cache.get(key);
    if (existing) return existing;

    const [canvas, ctx] = makeCanvas(256);
    const rand = mulberry32(tintHex ^ 0x9e3779b9);

    const color = new THREE.Color(tintHex);
    const r = Math.round(color.r * 255);
    const g = Math.round(color.g * 255);
    const b = Math.round(color.b * 255);

    ctx.fillStyle = `rgb(${r},${g},${b})`;
    ctx.fillRect(0, 0, 256, 256);

    // Subtle vertical damp wallpaper / concrete panel seams
    for (let x = 0; x < 256; x += 64) {
      ctx.fillStyle = 'rgba(0,0,0,0.16)';
      ctx.fillRect(x, 0, 2, 256);
      ctx.fillStyle = 'rgba(255,255,255,0.03)';
      ctx.fillRect(x + 2, 0, 1, 256);
    }

    // Grime noise
    for (let i = 0; i < 750; i++) {
      const x = rand() * 256;
      const y = rand() * 256;
      const sz = 1 + rand() * 5;
      ctx.fillStyle =
        rand() > 0.5
          ? `rgba(0,0,0,${0.04 + rand() * 0.1})`
          : `rgba(255,255,255,${0.015 + rand() * 0.035})`;
      ctx.fillRect(x, y, sz, sz);
    }

    // Dark baseboard & top ceiling grime gradient (helps anchor dark corners!)
    const topGrad = ctx.createLinearGradient(0, 0, 0, 72);
    topGrad.addColorStop(0, 'rgba(0,0,0,0.52)');
    topGrad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = topGrad;
    ctx.fillRect(0, 0, 256, 72);

    const botGrad = ctx.createLinearGradient(0, 180, 0, 256);
    botGrad.addColorStop(0, 'rgba(0,0,0,0)');
    botGrad.addColorStop(1, 'rgba(0,0,0,0.65)');
    ctx.fillStyle = botGrad;
    ctx.fillRect(0, 180, 256, 76);

    // Baseboard trim
    ctx.fillStyle = 'rgba(10,10,12,0.55)';
    ctx.fillRect(0, 240, 256, 16);

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    this.cache.set(key, tex);
    return tex;
  }

  static getFloorTexture(tintHex: number): THREE.CanvasTexture {
    const key = `floor-${tintHex}`;
    const existing = this.cache.get(key);
    if (existing) return existing;

    const [canvas, ctx] = makeCanvas(256);
    const rand = mulberry32(tintHex ^ 0x517cc1b7);

    const color = new THREE.Color(tintHex);
    const r = Math.round(color.r * 255);
    const g = Math.round(color.g * 255);
    const b = Math.round(color.b * 255);

    ctx.fillStyle = `rgb(${r},${g},${b})`;
    ctx.fillRect(0, 0, 256, 256);

    // Stained tile grid
    const tile = 64;
    for (let ty = 0; ty < 256; ty += tile) {
      for (let tx = 0; tx < 256; tx += tile) {
        const shade = (rand() - 0.5) * 18;
        ctx.fillStyle = `rgba(${shade > 0 ? 255 : 0}, ${shade > 0 ? 255 : 0}, ${shade > 0 ? 255 : 0}, ${Math.abs(shade) / 255})`;
        ctx.fillRect(tx + 1, ty + 1, tile - 2, tile - 2);
      }
    }

    ctx.strokeStyle = 'rgba(0,0,0,0.42)';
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

    // Scuffs & damp stains
    for (let i = 0; i < 300; i++) {
      const x = rand() * 256;
      const y = rand() * 256;
      ctx.fillStyle = `rgba(0,0,0,${0.05 + rand() * 0.12})`;
      ctx.beginPath();
      ctx.arc(x, y, 1 + rand() * 6, 0, Math.PI * 2);
      ctx.fill();
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    this.cache.set(key, tex);
    return tex;
  }

  static getCeilingTexture(tintHex: number): THREE.CanvasTexture {
    const key = `ceil-${tintHex}`;
    const existing = this.cache.get(key);
    if (existing) return existing;

    const [canvas, ctx] = makeCanvas(128);
    const rand = mulberry32(tintHex ^ 0x1234567);

    const color = new THREE.Color(tintHex);
    ctx.fillStyle = `rgb(${Math.round(color.r * 255)},${Math.round(color.g * 255)},${Math.round(color.b * 255)})`;
    ctx.fillRect(0, 0, 128, 128);

    ctx.strokeStyle = 'rgba(0,0,0,0.45)';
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

    for (let i = 0; i < 120; i++) {
      ctx.fillStyle = `rgba(0,0,0,${0.05 + rand() * 0.12})`;
      ctx.fillRect(rand() * 128, rand() * 128, 2 + rand() * 5, 2 + rand() * 5);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.SRGBColorSpace;
    this.cache.set(key, tex);
    return tex;
  }
}
