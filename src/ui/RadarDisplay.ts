import { BuiltLevel } from '../world/LevelBuilder';
import { RadarSize } from '../types';

const SIZE_PX: Record<RadarSize, number> = {
  small: 128,
  medium: 158,
  large: 194,
};

/**
 * Permanent navigation radar / minimap.
 * Displays corridors, rooms, safe zones, doors, interactive objectives, and
 * player position/facing direction. NEVER receives or renders monster locations.
 */
export class RadarDisplay {
  private container: HTMLElement;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private staticLayers: HTMLCanvasElement[] = [];
  private headerTitleEl: HTMLElement | null = null;

  private level: BuiltLevel | null = null;
  private cellPx = 12;
  private enabled = true;
  private size: RadarSize = 'medium';

  constructor(container: HTMLElement) {
    this.container = container;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'radar-canvas';
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas context unavailable for radar');
    this.ctx = ctx;

    this.container.innerHTML = `
      <div class="radar-header">
        <span class="radar-title">NAV RADAR</span>
        <span class="radar-north">N</span>
      </div>
      <div class="radar-frame"></div>
      <div class="radar-legend">
        <span><i class="dot obj"></i>OBJ</span>
        <span><i class="dot door"></i>DOOR</span>
        <span><i class="dot safe"></i>SAFE</span>
        <span><i class="dot exit"></i>EXIT</span>
      </div>
    `;
    this.headerTitleEl = this.container.querySelector('.radar-title');
    const frame = this.container.querySelector('.radar-frame');
    frame?.appendChild(this.canvas);
    this.applyDimensions();
  }

  setConfig(enabled: boolean, size: RadarSize): void {
    this.enabled = enabled;
    this.size = size;
    this.container.style.display = enabled ? 'flex' : 'none';
    this.applyDimensions();
  }

  setTestModeOffset(isTestMode: boolean): void {
    this.container.classList.toggle('test-offset', isTestMode);
  }

  private applyDimensions(): void {
    const px = SIZE_PX[this.size];
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.style.width = `${px}px`;
    this.canvas.style.height = `${px}px`;
    this.canvas.width = Math.round(px * dpr);
    this.canvas.height = Math.round(px * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  private buildFloorLayer(level: BuiltLevel, floorIdx: number): HTMLCanvasElement {
    const grid = level.getGridForFloor(floorIdx);
    const rows = grid.length;
    const cols = grid[0]?.length ?? 0;
    const c = this.cellPx;

    const layer = document.createElement('canvas');
    layer.width = Math.max(1, cols * c);
    layer.height = Math.max(1, rows * c);
    const s = layer.getContext('2d')!;

    for (let gz = 0; gz < rows; gz++) {
      const row = grid[gz];
      for (let gx = 0; gx < cols; gx++) {
        const ch = row[gx];
        const x = gx * c;
        const y = gz * c;
        if (ch === '#') {
          s.fillStyle = 'rgba(8, 12, 10, 0.72)';
          s.fillRect(x, y, c, c);
          continue;
        }

        const isStair = ch === 'v' || ch === '^';
        if (isStair) {
          s.fillStyle = 'rgba(40, 88, 92, 0.72)';
        } else if (ch === 'W') {
          s.fillStyle = 'rgba(34, 92, 102, 0.65)';
        } else if (ch === 'R') {
          s.fillStyle = 'rgba(42, 112, 86, 0.55)';
        } else if (ch === 'E') {
          s.fillStyle = 'rgba(48, 128, 72, 0.58)';
        } else {
          s.fillStyle = 'rgba(46, 62, 50, 0.58)';
        }
        s.fillRect(x, y, c, c);

        if (isStair) {
          s.fillStyle = 'rgba(170, 232, 224, 0.72)';
          for (let step = 2; step < c - 1; step += 3) {
            s.fillRect(x + 2, y + step, c - 4, 1.2);
          }
        }

        // Crisp subtle wall borders between walkable cells and walls
        s.fillStyle = 'rgba(148, 178, 146, 0.34)';
        if (gz === 0 || grid[gz - 1][gx] === '#') s.fillRect(x, y, c, 1);
        if (gz === rows - 1 || grid[gz + 1][gx] === '#') s.fillRect(x, y + c - 1, c, 1);
        if (gx === 0 || row[gx - 1] === '#') s.fillRect(x, y, 1, c);
        if (gx === cols - 1 || row[gx + 1] === '#') s.fillRect(x + c - 1, y, 1, c);

        if (ch === 'R') {
          s.strokeStyle = 'rgba(116, 218, 172, 0.8)';
          s.lineWidth = 1;
          s.strokeRect(x + 2.5, y + 2.5, c - 5, c - 5);
        }
      }
    }

    return layer;
  }

  setLevel(level: BuiltLevel): void {
    this.level = level;
    this.staticLayers = [];
    for (let f = 0; f < level.floorCount; f++) {
      this.staticLayers.push(this.buildFloorLayer(level, f));
    }
    if (this.headerTitleEl) {
      this.headerTitleEl.textContent = level.floorCount > 1 ? 'NAV RADAR · F2' : 'NAV RADAR';
    }
  }

  update(playerX: number, playerY: number, playerZ: number, yaw: number): void {
    if (!this.enabled || !this.level || this.staticLayers.length === 0) return;

    const activeFloor =
      this.level.floorCount > 1 && playerY - 1.55 >= this.level.floorElevation * 0.5 ? 1 : 0;
    if (this.headerTitleEl) {
      this.headerTitleEl.textContent =
        this.level.floorCount > 1
          ? activeFloor === 1
            ? 'NAV RADAR · F2 UPPER'
            : 'NAV RADAR · F1 LOWER'
          : 'NAV RADAR';
    }

    const px = SIZE_PX[this.size];
    const half = px * 0.5;
    const ctx = this.ctx;
    const cellSize = this.level.definition.cellSize;
    const playerGx = playerX / cellSize;
    const playerGz = playerZ / cellSize;
    const c = this.cellPx;

    const originX = half - (playerGx + 0.5) * c;
    const originY = half - (playerGz + 0.5) * c;

    ctx.clearRect(0, 0, px, px);
    ctx.fillStyle = 'rgba(4, 7, 6, 0.92)';
    ctx.fillRect(0, 0, px, px);

    ctx.strokeStyle = 'rgba(125, 165, 125, 0.14)';
    ctx.lineWidth = 1;
    for (const rFrac of [0.28, 0.56, 0.84]) {
      ctx.beginPath();
      ctx.arc(half, half, half * rFrac, 0, Math.PI * 2);
      ctx.stroke();
    }

    const layer = this.staticLayers[activeFloor] ?? this.staticLayers[0];
    ctx.drawImage(layer, originX, originY);

    // Highlight stairwell portals clearly on 2-floor levels
    if (this.level.floorCount > 1) {
      for (const st of this.level.stairs) {
        const portal = activeFloor === 1 ? st.topCell : st.bottomCell;
        const sx = originX + (portal.gx + 0.5) * c;
        const sy = originY + (portal.gz + 0.5) * c;
        if (sx >= 4 && sx <= px - 4 && sy >= 4 && sy <= px - 4) {
          ctx.fillStyle = activeFloor === 1 ? '#64e3d6' : '#a8d8d0';
          ctx.font = 'bold 8px monospace';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(activeFloor === 1 ? '▼' : '▲', sx, sy);
        }
      }
    }

    // Doors on current floor
    for (const door of this.level.lockedDoors) {
      if (door.floor !== activeFloor) continue;
      const dx = originX + (door.gx + 0.5) * c;
      const dy = originY + (door.gz + 0.5) * c;
      if (dx < -8 || dx > px + 8 || dy < -8 || dy > px + 8) continue;
      ctx.fillStyle = door.unlocked ? 'rgba(120, 200, 140, 0.55)' : '#e6a84c';
      ctx.fillRect(dx - 3, dy - 3, 6, 6);
    }

    // Interactive objects & objectives on active floor
    let hasLowerMainObjective = false;
    let hasUpperMainObjective = false;
    for (const item of this.level.collectibles) {
      if (item.collected) continue;
      const itemFloor = item.floor ?? 0;
      if (itemFloor !== activeFloor) {
        if (
          item.kind === 'fuse' ||
          item.kind === 'keycard' ||
          item.kind === 'secret_console'
        ) {
          if (itemFloor < activeFloor) hasLowerMainObjective = true;
          else hasUpperMainObjective = true;
        }
        continue;
      }
      const gx = item.position.x / cellSize;
      const gz = item.position.z / cellSize;
      const ix = originX + (gx + 0.5) * c;
      const iy = originY + (gz + 0.5) * c;
      const inBounds = ix >= 4 && ix <= px - 4 && iy >= 4 && iy <= px - 4;

      if (item.kind === 'fuse' || item.kind === 'keycard' || item.kind === 'secret_console') {
        if (inBounds) {
          ctx.fillStyle =
            item.kind === 'keycard'
              ? '#64d8f2'
              : item.kind === 'secret_console'
              ? '#c592ff'
              : '#ff8c24';
          ctx.beginPath();
          ctx.arc(ix, iy, 3.4, 0, Math.PI * 2);
          ctx.fill();
        } else {
          const ang = Math.atan2(iy - half, ix - half);
          const edgeR = half - 5;
          ctx.fillStyle =
            item.kind === 'keycard' ? 'rgba(100, 216, 242, 0.85)' : 'rgba(255, 140, 36, 0.92)';
          ctx.beginPath();
          ctx.arc(half + Math.cos(ang) * edgeR, half + Math.sin(ang) * edgeR, 2.4, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (item.kind === 'lore' && inBounds) {
        ctx.fillStyle = '#dcd4a8';
        ctx.fillRect(ix - 1.8, iy - 1.8, 3.6, 3.6);
      } else if (item.kind === 'battery' && inBounds) {
        ctx.fillStyle = 'rgba(155, 224, 108, 0.72)';
        ctx.fillRect(ix - 1.5, iy - 1.5, 3, 3);
      }
    }

    // If on another floor and main objectives/exit remain there, mark nearest staircase portal on radar edge
    if (this.level.floorCount > 1 && this.level.stairs.length > 0) {
      const exitFloor =
        this.level.exitPosition.y >= this.level.floorElevation * 0.5 ? 1 : 0;
      const guideOther =
        activeFloor === 1
          ? hasLowerMainObjective || exitFloor === 0
          : hasUpperMainObjective;
      if (guideOther) {
        let nearest = this.level.stairs[0];
        let bestD = Infinity;
        for (const st of this.level.stairs) {
          const portal = activeFloor === 1 ? st.topCell : st.bottomCell;
          const tx = portal.gx * cellSize;
          const tz = portal.gz * cellSize;
          const d = (tx - playerX) ** 2 + (tz - playerZ) ** 2;
          if (d < bestD) {
            bestD = d;
            nearest = st;
          }
        }
        const targetPortal = activeFloor === 1 ? nearest.topCell : nearest.bottomCell;
        const sx = originX + (targetPortal.gx + 0.5) * c;
        const sy = originY + (targetPortal.gz + 0.5) * c;
        if (sx < 4 || sx > px - 4 || sy < 4 || sy > px - 4) {
          const ang = Math.atan2(sy - half, sx - half);
          const edgeR = half - 5;
          ctx.fillStyle = 'rgba(100, 227, 214, 0.9)';
          ctx.beginPath();
          ctx.arc(half + Math.cos(ang) * edgeR, half + Math.sin(ang) * edgeR, 2.5, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    // Exit elevator marker when on the exit floor
    const exitFloor =
      this.level.floorCount > 1 && this.level.exitPosition.y >= this.level.floorElevation * 0.5
        ? 1
        : 0;
    if (activeFloor === exitFloor) {
      const ex = originX + (this.level.exitPosition.x / cellSize + 0.5) * c;
      const ey = originY + (this.level.exitPosition.z / cellSize + 0.5) * c;
      if (ex >= 4 && ex <= px - 4 && ey >= 4 && ey <= px - 4) {
        ctx.fillStyle = '#5ee68a';
        ctx.strokeStyle = '#d7ffe4';
        ctx.lineWidth = 1.2;
        ctx.fillRect(ex - 4, ey - 4, 8, 8);
        ctx.strokeRect(ex - 4, ey - 4, 8, 8);
      } else {
        const ang = Math.atan2(ey - half, ex - half);
        const edgeR = half - 5;
        ctx.fillStyle = '#5ee68a';
        ctx.fillRect(
          half + Math.cos(ang) * edgeR - 2.5,
          half + Math.sin(ang) * edgeR - 2.5,
          5,
          5
        );
      }
    }

    // Player FOV cone (Three.js forward is (-sin(yaw), -cos(yaw)))
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    const aimAngle = Math.atan2(fz, fx);
    const fovSpread = 0.46;

    const grad = ctx.createRadialGradient(half, half, 2, half, half, half * 0.46);
    grad.addColorStop(0, 'rgba(195, 245, 165, 0.36)');
    grad.addColorStop(1, 'rgba(195, 245, 165, 0.0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(half, half);
    ctx.arc(half, half, half * 0.46, aimAngle - fovSpread, aimAngle + fovSpread);
    ctx.closePath();
    ctx.fill();

    // Player directional triangle at center
    ctx.save();
    ctx.translate(half, half);
    ctx.rotate(aimAngle);
    ctx.fillStyle = '#e8f7d6';
    ctx.strokeStyle = '#0e1610';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(6.5, 0);
    ctx.lineTo(-4.5, -4);
    ctx.lineTo(-2.5, 0);
    ctx.lineTo(-4.5, 4);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
}
