import { isLite } from './perf';

const LAYERS = 3;
/** Jarak geser maksimum, dikali sisi terpanjang layar (0,03 = ±58 px di layar 1920). */
const DRIFT = 0.03;
/** Seberapa jauh tiap lapisan bergeser (lapisan 0 = paling jauh/pelan). */
const DRIFT_LAYER = [0.5, 0.75, 1];

function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Warna bintang: kebanyakan putih, sebagian kebiruan atau hangat (seperti langit malam asli). */
const TINTS = ['255,255,255', '255,255,255', '255,255,255', '214,224,255', '255,236,214'];

export class Starfield {
  private canvases: HTMLCanvasElement[] = [];
  private ro: ResizeObserver;
  private timer = 0;
  private w = 0;
  private h = 0;

  constructor(
    private root: HTMLElement,
    private seed: number,
  ) {
    for (let i = 0; i < LAYERS; i++) {
      const c = document.createElement('canvas');
      c.className = `stars-layer stars-${i}`;
      root.appendChild(c);
      this.canvases.push(c);
    }
    this.draw();
    // Gambar ulang setelah ukuran berhenti berubah (bukan di setiap event resize).
    this.ro = new ResizeObserver(() => {
      window.clearTimeout(this.timer);
      this.timer = window.setTimeout(() => this.draw(), 150);
    });
    this.ro.observe(root);
  }

  destroy(): void {
    this.ro.disconnect();
    window.clearTimeout(this.timer);
  }

  private draw(): void {
    const w = Math.max(1, this.root.clientWidth || window.innerWidth);
    const h = Math.max(1, this.root.clientHeight || window.innerHeight);
    if (w === this.w && h === this.h) return;
    this.w = w;
    this.h = h;

    const lite = isLite();
    const dpr = Math.min(window.devicePixelRatio || 1, lite ? 1.5 : 2);
    // Canvas melebihi layar sejauh M di tiap sisi; koordinat gambar tetap memakai koordinat layar.
    const M = Math.round(Math.max(w, h) * DRIFT);
    const ctxs = this.canvases.map((c, i) => {
      c.width = Math.round((w + 2 * M) * dpr);
      c.height = Math.round((h + 2 * M) * dpr);
      c.style.left = c.style.top = `${-M}px`;
      c.style.width = `${w + 2 * M}px`;
      c.style.height = `${h + 2 * M}px`;
      c.style.setProperty('--d', `${(M * DRIFT_LAYER[i]).toFixed(1)}px`);
      const g = c.getContext('2d')!;
      g.setTransform(dpr, 0, 0, dpr, M * dpr, M * dpr);
      return g;
    });

    const rnd = mulberry32(this.seed);
    // Kepadatan menyesuaikan luas: ±1 bintang per 5500 px² (lebih sedikit di mode lite).
    const area = (w + 2 * M) * (h + 2 * M);
    const count = Math.round(Math.min(440, Math.max(100, area / 5500)) * (lite ? 0.6 : 1));

    /** Seberapa redup di posisi ini: 0,3 di tengah (area lirik) sampai 1 di pinggir. */
    const falloff = (x: number, y: number) => {
      const nx = (x / w - 0.5) / 0.5;
      const ny = (y / h - 0.45) / 0.5;
      return 0.3 + 0.7 * smoothstep(0.35, 1.05, Math.hypot(nx, ny));
    };

    for (let i = 0; i < count; i++) {
      const x = -M + rnd() * (w + 2 * M);
      const y = -M + rnd() * (h + 2 * M);
      const size = rnd();
      // Sebagian besar sangat kecil; hanya sedikit yang agak besar.
      // (Di bawah ±0,5 px bintang nyaris tak terlihat di layar non-retina.)
      const r = 0.5 + size * size * size * 0.9;
      const alpha = (0.24 + rnd() * rnd() * 0.5) * falloff(x, y);
      const tint = TINTS[(rnd() * TINTS.length) | 0];
      const g = ctxs[(rnd() * LAYERS) | 0];

      // Bintang yang agak besar diberi pendaran tipis.
      if (r > 0.9) {
        const glow = g.createRadialGradient(x, y, 0, x, y, r * 4.5);
        glow.addColorStop(0, `rgba(${tint},${(alpha * 0.35).toFixed(3)})`);
        glow.addColorStop(1, `rgba(${tint},0)`);
        g.fillStyle = glow;
        g.fillRect(x - r * 4.5, y - r * 4.5, r * 9, r * 9);
      }
      g.fillStyle = `rgba(${tint},${alpha.toFixed(3)})`;
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      g.fill();
    }

    // Beberapa bintang 4 sudut kecil, hanya di area pinggir supaya tidak mendekati lirik.
    const sparkles = lite ? 3 : 5;
    for (let i = 0, tries = 0; i < sparkles && tries < 200; tries++) {
      const x = rnd() * w;
      const y = rnd() * h;
      const f = falloff(x, y);
      if (f < 0.85) continue;
      i++;
      const s = 2.6 + rnd() * 2.4; // setengah panjang lengan bintang (px)
      const alpha = 0.22 + rnd() * 0.18;
      const g = ctxs[1 + (i % (LAYERS - 1))]; // selalu di lapisan yang berkelip
      g.fillStyle = `rgba(255,255,255,${alpha.toFixed(3)})`;
      g.beginPath();
      g.moveTo(x, y - s);
      g.quadraticCurveTo(x, y, x + s, y);
      g.quadraticCurveTo(x, y, x, y + s);
      g.quadraticCurveTo(x, y, x - s, y);
      g.quadraticCurveTo(x, y, x, y - s);
      g.fill();
    }
  }
}
