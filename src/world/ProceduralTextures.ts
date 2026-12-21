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

  static getEntityFriendlySkin(): THREE.CanvasTexture {
    const key = 'entity-friendly-skin-v1';
    const existing = this.cache.get(key);
    if (existing) return existing;

    const [canvas, ctx] = makeCanvas(256);
    const rand = mulberry32(7711);

    // Clean, smooth, bright lime-olive skin matching the Dame Tu Cosita GIF alien
    const grad = ctx.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, '#96de4c');
    grad.addColorStop(0.55, '#72bc2e');
    grad.addColorStop(1, '#4c8819');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);

    // Soft smooth specular belly/chest & limb gradients (no harsh bruise streaks)
    for (let i = 0; i < 65; i++) {
      const x = rand() * 256;
      const y = rand() * 256;
      const r = 18 + rand() * 34;
      const g = ctx.createRadialGradient(x, y, 2, x, y, r);
      const col = rand() > 0.42 ? '186, 240, 108' : '74, 134, 24';
      g.addColorStop(0, `rgba(${col}, ${0.06 + rand() * 0.05})`);
      g.addColorStop(1, `rgba(${col}, 0)`);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Ultra-subtle organic skin grain
    for (let i = 0; i < 1400; i++) {
      const x = rand() * 256;
      const y = rand() * 256;
      const sz = 1 + rand() * 1.6;
      ctx.fillStyle =
        rand() > 0.5
          ? `rgba(52, 98, 16, ${0.06 + rand() * 0.07})`
          : `rgba(196, 244, 118, ${0.06 + rand() * 0.07})`;
      ctx.fillRect(x, y, sz, sz);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.cache.set(key, tex);
    return tex;
  }

  static getEntityFriendlyFaceSkin(): THREE.CanvasTexture {
    const key = 'entity-friendly-face-v1';
    const existing = this.cache.get(key);
    if (existing) return existing;

    const [canvas, ctx] = makeCanvas(256);
    const rand = mulberry32(7722);

    // Smooth cheerful bright lime-green face matching ref_zoom.png (ZERO dark eye bruises!)
    const grad = ctx.createRadialGradient(128, 118, 18, 128, 128, 152);
    grad.addColorStop(0, '#a0e656');
    grad.addColorStop(0.55, '#76c230');
    grad.addColorStop(1, '#477f16');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);

    // Soft bright brow/snout/cheek highlights
    const snoutHighlight = ctx.createRadialGradient(128, 128, 6, 128, 128, 42);
    snoutHighlight.addColorStop(0, 'rgba(206, 248, 130, 0.34)');
    snoutHighlight.addColorStop(1, 'rgba(130, 200, 60, 0)');
    ctx.fillStyle = snoutHighlight;
    ctx.beginPath();
    ctx.arc(128, 128, 42, 0, Math.PI * 2);
    ctx.fill();

    // Subtle soft smile crease
    ctx.strokeStyle = 'rgba(34, 72, 10, 0.32)';
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(82, 150);
    ctx.quadraticCurveTo(128, 174, 174, 150);
    ctx.stroke();

    for (let i = 0; i < 1200; i++) {
      const x = rand() * 256;
      const y = rand() * 256;
      ctx.fillStyle = `rgba(182, 236, 98, ${0.04 + rand() * 0.06})`;
      ctx.fillRect(x, y, 1.3, 1.3);
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.offset.x = 0.25;
    tex.colorSpace = THREE.SRGBColorSpace;
    this.cache.set(key, tex);
    return tex;
  }

  static getEntitySkin(): THREE.CanvasTexture {
    const key = 'entity-skin-v5';
    const existing = this.cache.get(key);
    if (existing) return existing;

    const [canvas, ctx] = makeCanvas(256);
    const rand = mulberry32(1337);

    // Nightmare corpse-olive green base: sickly pale necrotic moss with deep dark bruised shadows
    const grad = ctx.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, '#5a8e24');
    grad.addColorStop(0.5, '#3b5c15');
    grad.addColorStop(1, '#162407');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);

    // Sunken bruised dark mottling & gaunt sinew shadows
    for (let i = 0; i < 110; i++) {
      const x = rand() * 256;
      const y = rand() * 256;
      const r = 14 + rand() * 28;
      const g = ctx.createRadialGradient(x, y, 2, x, y, r);
      const col = rand() > 0.36 ? '10, 18, 4' : '122, 168, 52';
      g.addColorStop(0, `rgba(${col}, ${0.09 + rand() * 0.09})`);
      g.addColorStop(1, `rgba(${col}, 0)`);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Coarse warty pebble texture
    for (let i = 0; i < 3600; i++) {
      const x = rand() * 256;
      const y = rand() * 256;
      const sz = 1 + rand() * 2.2;
      ctx.fillStyle =
        rand() > 0.45
          ? `rgba(8, 16, 3, ${0.16 + rand() * 0.2})`
          : `rgba(148, 198, 64, ${0.08 + rand() * 0.12})`;
      ctx.fillRect(x, y, sz, sz);
    }

    // Gaunt bruised rib striations & dark veins
    for (let i = 0; i < 24; i++) {
      const yBase = 24 + (i / 24) * 204;
      ctx.strokeStyle =
        i % 2 === 0 ? 'rgba(98, 16, 12, 0.28)' : 'rgba(10, 20, 4, 0.26)';
      ctx.lineWidth = 1.6 + rand() * 2.4;
      ctx.beginPath();
      let x = rand() * 40;
      let y = yBase;
      ctx.moveTo(x, y);
      for (let s = 0; s < 5; s++) {
        x += 34 + rand() * 24;
        y += (rand() - 0.5) * 12;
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
    const key = 'entity-bump-v3';
    const existing = this.cache.get(key);
    if (existing) return existing;

    const [canvas, ctx] = makeCanvas(256);
    const rand = mulberry32(4242);
    ctx.fillStyle = '#7e7e7e';
    ctx.fillRect(0, 0, 256, 256);

    for (let i = 0; i < 4200; i++) {
      const x = rand() * 256;
      const y = rand() * 256;
      const r = 0.8 + rand() * 1.9;
      const v = rand() > 0.46 ? Math.floor(54 + rand() * 38) : Math.floor(158 + rand() * 52);
      ctx.fillStyle = `rgba(${v},${v},${v},0.36)`;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }

    const tex = new THREE.CanvasTexture(canvas);
    this.cache.set(key, tex);
    return tex;
  }

  static getEntityFaceSkin(): THREE.CanvasTexture {
    const key = 'entity-face-skin-v4';
    const existing = this.cache.get(key);
    if (existing) return existing;

    const [canvas, ctx] = makeCanvas(256);
    const rand = mulberry32(2026);

    // Gaunt sickly olive-green skull gradient with deep hollow facial shading
    const grad = ctx.createRadialGradient(128, 118, 12, 128, 128, 150);
    grad.addColorStop(0, '#629828');
    grad.addColorStop(0.5, '#3b6114');
    grad.addColorStop(1, '#122005');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);

    for (let i = 0; i < 3800; i++) {
      const x = rand() * 256;
      const y = rand() * 256;
      const sz = 0.9 + rand() * 2.0;
      ctx.fillStyle =
        rand() > 0.44
          ? `rgba(8, 16, 3, ${0.15 + rand() * 0.2})`
          : `rgba(156, 208, 68, ${0.08 + rand() * 0.11})`;
      ctx.fillRect(x, y, sz, sz);
    }

    // Deep sunken black-bruised eye sockets (much scarier than friendly form)
    for (const sx of [94, 162]) {
      const eyeShadow = ctx.createRadialGradient(sx, 102, 10, sx, 102, 38);
      eyeShadow.addColorStop(0, 'rgba(3, 5, 2, 0.92)');
      eyeShadow.addColorStop(0.55, 'rgba(28, 8, 8, 0.52)');
      eyeShadow.addColorStop(1, 'rgba(10, 18, 5, 0)');
      ctx.fillStyle = eyeShadow;
      ctx.beginPath();
      ctx.arc(sx, 102, 38, 0, Math.PI * 2);
      ctx.fill();
    }

    // Gaunt cheekbone & jaw hollows + dark crimson-stained mouth creases
    for (const side of [-1, 1]) {
      const cx = 128 + side * 44;
      const cheekShadow = ctx.createRadialGradient(cx, 146, 3, cx, 146, 25);
      cheekShadow.addColorStop(0, 'rgba(64, 10, 10, 0.42)');
      cheekShadow.addColorStop(1, 'rgba(18, 34, 8, 0)');
      ctx.fillStyle = cheekShadow;
      ctx.beginPath();
      ctx.arc(cx, 146, 25, 0, Math.PI * 2);
      ctx.fill();
    }

    // Cracked dark veins radiating across temples/cheeks
    ctx.strokeStyle = 'rgba(72, 12, 12, 0.34)';
    ctx.lineWidth = 1.1;
    for (let v = 0; v < 14; v++) {
      let vx = 58 + rand() * 140;
      let vy = 64 + rand() * 110;
      ctx.beginPath();
      ctx.moveTo(vx, vy);
      for (let s = 0; s < 4; s++) {
        vx += (rand() - 0.5) * 20;
        vy += (rand() - 0.35) * 18;
        ctx.lineTo(vx, vy);
      }
      ctx.stroke();
    }

    // Stretched blood-stained grin slit
    ctx.strokeStyle = 'rgba(54, 6, 6, 0.65)';
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(74, 150);
    ctx.quadraticCurveTo(128, 182, 182, 150);
    ctx.stroke();

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.offset.x = 0.25;
    tex.colorSpace = THREE.SRGBColorSpace;
    this.cache.set(key, tex);
    return tex;
  }

  static getEntityFaceBump(): THREE.CanvasTexture {
    const key = 'entity-face-bump-v3';
    const existing = this.cache.get(key);
    if (existing) return existing;

    const [canvas, ctx] = makeCanvas(256);
    const rand = mulberry32(8181);
    ctx.fillStyle = '#7e7e7e';
    ctx.fillRect(0, 0, 256, 256);

    for (let i = 0; i < 4600; i++) {
      const x = rand() * 256;
      const y = rand() * 256;
      const r = 0.75 + rand() * 1.8;
      const v = rand() > 0.48 ? Math.floor(54 + rand() * 38) : Math.floor(158 + rand() * 52);
      ctx.fillStyle = `rgba(${v},${v},${v},0.36)`;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.offset.x = 0.25;
    this.cache.set(key, tex);
    return tex;
  }

  static getEntityEyeTexture(): THREE.CanvasTexture {
    const key = 'entity-eye-horror-v3';
    const existing = this.cache.get(key);
    if (existing) return existing;

    const [canvas, ctx] = makeCanvas(128);
    const rand = mulberry32(9911);

    // Pitch-black sunken socket edge
    ctx.fillStyle = '#040303';
    ctx.fillRect(0, 0, 128, 128);

    // Bloodshot sickly amber-bone sclera rim surrounding huge glossy pitch-black void eyes
    const sclGrad = ctx.createRadialGradient(64, 64, 12, 64, 64, 26);
    sclGrad.addColorStop(0, '#c2bda4');
    sclGrad.addColorStop(0.55, '#8a7a62');
    sclGrad.addColorStop(0.84, '#3a1612');
    sclGrad.addColorStop(1, '#050303');
    ctx.fillStyle = sclGrad;
    ctx.beginPath();
    ctx.arc(64, 64, 26, 0, Math.PI * 2);
    ctx.fill();

    // Dense crimson bloodshot veins
    for (let i = 0; i < 28; i++) {
      const a = (i / 28) * Math.PI * 2 + (rand() - 0.5) * 0.16;
      ctx.strokeStyle = `rgba(148, 16, 14, ${0.52 + rand() * 0.36})`;
      ctx.lineWidth = 0.75 + rand() * 0.75;
      ctx.beginPath();
      let r = 24;
      let ang = a;
      ctx.moveTo(64 + Math.cos(ang) * r, 64 + Math.sin(ang) * r);
      for (let s = 0; s < 3; s++) {
        r -= 3.5 + rand() * 1.5;
        ang += (rand() - 0.5) * 0.24;
        ctx.lineTo(64 + Math.cos(ang) * r, 64 + Math.sin(ang) * r);
      }
      ctx.stroke();
    }

    // Giant terrifying pitch-black glossy void pupil/iris (nearly fills the socket, leaving eerie bloodshot rim)
    ctx.fillStyle = '#010101';
    ctx.beginPath();
    ctx.arc(64, 64, 17.5, 0, Math.PI * 2);
    ctx.fill();

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.offset.x = 0.25;
    tex.colorSpace = THREE.SRGBColorSpace;
    this.cache.set(key, tex);
    return tex;
  }

  static getEntityFriendlyEyeTexture(): THREE.CanvasTexture {
    const key = 'entity-eye-friendly-v2';
    const existing = this.cache.get(key);
    if (existing) return existing;

    const [canvas, ctx] = makeCanvas(128);

    // Bright clean eyeball matching ref_zoom.png (F57): bright white sclera + large centered round black pupil
    ctx.fillStyle = '#eff5e8';
    ctx.fillRect(0, 0, 128, 128);

    const sclGrad = ctx.createRadialGradient(64, 64, 10, 64, 64, 30);
    sclGrad.addColorStop(0, '#ffffff');
    sclGrad.addColorStop(0.76, '#f2f5ee');
    sclGrad.addColorStop(0.96, '#c8d4be');
    sclGrad.addColorStop(1, '#689636');
    ctx.fillStyle = sclGrad;
    ctx.beginPath();
    ctx.arc(64, 64, 30, 0, Math.PI * 2);
    ctx.fill();

    // Crisp large friendly black pupil
    ctx.fillStyle = '#040608';
    ctx.beginPath();
    ctx.arc(64, 64, 11.8, 0, Math.PI * 2);
    ctx.fill();

    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.offset.x = 0.25;
    tex.colorSpace = THREE.SRGBColorSpace;
    this.cache.set(key, tex);
    return tex;
  }

  static getShadowVoidTexture(): THREE.CanvasTexture {
    const key = 'entity-shadow-void-v1';
    const existing = this.cache.get(key);
    if (existing) return existing;

    const [canvas, ctx] = makeCanvas(128);
    ctx.clearRect(0, 0, 128, 128);
    const g = ctx.createRadialGradient(64, 64, 10, 64, 64, 62);
    g.addColorStop(0, 'rgba(0, 0, 0, 1.0)');
    g.addColorStop(0.52, 'rgba(0, 0, 0, 0.94)');
    g.addColorStop(0.78, 'rgba(3, 5, 3, 0.58)');
    g.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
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
