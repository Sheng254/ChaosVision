/** Orbit camera for 3D systems, pan-and-zoom for 2D ones. Coordinates in are unit-sphere normalised. */

const F = 1 / Math.tan((30 * Math.PI) / 360); // 30° vertical field of view
const DIST = 4.4;
const BASE_2D = 0.92;

function mul(a, b) {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    }
  }
  return o;
}

export class Camera {
  constructor(el) {
    this.el = el;
    this.is3D = true;
    this.orbit = false;
    this.lastChange = 0;
    this.home = null;
    this.reset(true);
    this.bind();
  }

  /** home: optional { yaw, pitch } to return to; remembered for later resets. */
  reset(is3D = this.is3D, home = this.home) {
    this.is3D = is3D;
    this.home = home;
    this.yaw = is3D ? (home ? home.yaw : -0.55) : 0;
    this.pitch = is3D ? (home ? home.pitch : 0.22) : 0;
    this.zoom = 1;
    this.panX = 0;
    this.panY = 0;
    this.changed();
  }

  changed() { this.lastChange = performance.now(); }

  get moving() { return performance.now() - this.lastChange < 90; }

  update(dt) {
    if (this.orbit && this.is3D && !this.dragging) {
      this.yaw += dt * 0.12;
      this.changed();
    }
  }

  radiusPx(w, h, is3D) {
    return (is3D ? F / DIST : BASE_2D) * this.zoom * this.layout().k * Math.min(w, h) / 2;
  }

  /**
   * The part of the screen the picture should fill: everything except the open controls
   * (a column on wide screens, a sheet on phones) and the system bar at the bottom on phones.
   * Returns the shift that centres the picture there (clip units) and the scale that fits it.
   */
  layout() {
    const W = innerWidth, H = innerHeight;
    const body = document.body;
    let l = 0, r = W, t = 0, b = H;
    if (!body.classList.contains('bare')) {
      const panel = document.getElementById('left');
      const compact = body.classList.contains('compact');
      if (panel && (!compact || body.classList.contains('panel-open'))) {
        const p = panel.getBoundingClientRect();
        if (p.width > 0) {
          if (compact && !body.classList.contains('landscape')) b = Math.min(b, p.top);
          else l = Math.max(l, p.right);
        }
      }
      const bar = compact && document.getElementById('mobile-bar');
      if (bar && bar.offsetHeight) {
        const q = bar.getBoundingClientRect();
        if (q.left < (l + r) / 2) b = Math.min(b, q.top - 8);
      }
    }
    if (r - l < 80 || b - t < 80) { l = 0; r = W; t = 0; b = H; }
    return {
      dx: (l + r) / W - 1,
      dy: 1 - (t + b) / H,
      k: Math.min(1, Math.min(r - l, b - t) / Math.min(W, H))
    };
  }

  matrix(aspect, is3D) {
    const fit = this.layout();
    const ax = (aspect >= 1 ? 1 / aspect : 1) * fit.k;
    const ay = (aspect >= 1 ? 1 : aspect) * fit.k;
    const shift = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, this.panX + fit.dx, this.panY + fit.dy, 0, 1]);
    if (!is3D) {
      const s = BASE_2D * this.zoom;
      return mul(shift, new Float32Array([s * ax, 0, 0, 0, 0, s * ay, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]));
    }
    const near = 0.1, far = 60;
    const proj = new Float32Array([
      F * ax, 0, 0, 0,
      0, F * ay, 0, 0,
      0, 0, (far + near) / (near - far), -1,
      0, 0, (2 * far * near) / (near - far), 0
    ]);
    const cy = Math.cos(this.yaw), sy = Math.sin(this.yaw);
    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    const z = this.zoom;
    const back = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -DIST, 1]);
    const rx = new Float32Array([1, 0, 0, 0, 0, cp, sp, 0, 0, -sp, cp, 0, 0, 0, 0, 1]);
    const ry = new Float32Array([cy, 0, -sy, 0, 0, 1, 0, 0, sy, 0, cy, 0, 0, 0, 0, 1]);
    // The systems' z axis points up on screen: (x, y, z) -> (x, z, -y), then scale.
    const up = new Float32Array([z, 0, 0, 0, 0, 0, -z, 0, 0, z, 0, 0, 0, 0, 0, 1]);
    return mul(shift, mul(proj, mul(back, mul(rx, mul(ry, up)))));
  }

  bind() {
    const el = this.el;
    const pointers = new Map();
    let pinch = 0;

    el.addEventListener('pointerdown', (e) => {
      el.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, pan: e.shiftKey || e.button !== 0 });
      this.dragging = true;
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        pinch = Math.hypot(a.x - b.x, a.y - b.y);
      }
    });

    el.addEventListener('pointermove', (e) => {
      const p = pointers.get(e.pointerId);
      if (!p) return;
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      p.x = e.clientX; p.y = e.clientY;
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinch > 0) this.zoomBy(d / pinch);
        pinch = d;
        this.panBy(dx / 2, dy / 2);
      } else if (!this.is3D || p.pan) {
        this.panBy(dx, dy);
      } else {
        this.yaw += dx * 0.006;
        this.pitch = Math.max(-1.55, Math.min(1.55, this.pitch + dy * 0.006));
        this.changed();
      }
    });

    const end = (e) => {
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinch = 0;
      if (pointers.size === 0) this.dragging = false;
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    el.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.zoomBy(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0016)));
    }, { passive: false });
    el.addEventListener('dblclick', () => this.reset());
  }

  panBy(dxPx, dyPx) {
    this.panX += (2 * dxPx) / this.el.clientWidth;
    this.panY -= (2 * dyPx) / this.el.clientHeight;
    this.changed();
  }

  zoomBy(f) {
    this.zoom = Math.max(0.2, Math.min(60, this.zoom * f));
    this.changed();
  }
}
