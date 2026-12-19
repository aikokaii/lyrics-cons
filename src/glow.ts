import { isLite } from './perf';

/**
 * Glow tepi layar ala Lumn, dengan gelombang yang mengalir di sepanjang tepi.
 *
 * Cara kerja singkat:
 * - Pita cahaya digambar di <canvas> beresolusi rendah, lalu diperbesar CSS sehingga
 *   hasilnya lembut seperti pendaran, dan ringan untuk HP.
 * - Warna mengalir memutari layar (gradien dua warna yang berputar pelan).
 * - Posisi puncak dan lembah mengalir terus, terpisah dari kuat-lemahnya audio.
 * - Volume mengatur cahaya dasar. Hentakan bass menaikkan puncak tanpa mengisi lembah.
 * - Spektrum memperkaya bentuk puncak, dari bass di tengah bawah ke treble di tengah atas.
 *
 * Optimasi:
 * - Tiap lapisan digambar sebagai 4 bentuk utuh (satu per sisi layar), bukan ratusan garis.
 * - Maksimal 60 fps saat lagu diputar. Saat pause, lampu mereda lalu diam.
 * - Mode lite (HP / perangkat lambat): resolusi lebih rendah, lapisan lebih sedikit, 30 fps.
 * - Saat lampu mati (menu), canvas berhenti digambar.
 * - prefers-reduced-motion: gelombang & denyut dimatikan, canvas hanya digambar ulang saat
 *   ukuran layar atau warna berubah.
 * - Resize di-debounce, jadi canvas tidak dibuat ulang puluhan kali saat jendela di-drag.
 */

type RGB = [number, number, number];

const DEFAULT_C1: RGB = [123, 92, 255];
const DEFAULT_C2: RGB = [79, 107, 255];

/** Lapisan pendaran: [ketebalan relatif, opacity]. Dari yang paling lebar & redup ke inti yang terang. */
const LAYERS_FULL: [number, number][] = [
  [3.2, 0.13],
  [2.3, 0.18],
  [1.6, 0.24],
  [1.05, 0.32],
  [0.6, 0.5],
  [0.28, 1],
];
const LAYERS_LITE: [number, number][] = [
  [3.0, 0.2],
  [1.7, 0.32],
  [0.9, 0.5],
  [0.35, 1],
];

/** Arah "ke dalam layar" untuk sisi atas, kanan, bawah, kiri. */
const NORMALS: [number, number][] = [
  [0, 1],
  [-1, 0],
  [0, -1],
  [1, 0],
];

/** Jumlah pita frekuensi equalizer (skala log, dari F_MIN sampai F_MAX). */
const BANDS = 24;
const F_MIN = 40;
const F_MAX = 14000;
const FFT_SIZE = 2048;

/** Jumlah puncak di keliling layar dan seberapa jauh bass mendorongnya ke dalam. */
const WAVE_COUNT = 9;
const BEAT_DEPTH = 2.35;
/** Batas kenaikan denyut per detik dan per frame saat refresh rate turun. */
const BEAT_RISE = 7.2;
const BEAT_STEP = 0.23;

/** Kecepatan mengikuti sinyal dalam detik, konsisten pada 30 dan 60 fps. */
const response = (dt: number, seconds: number) => 1 - Math.exp(-dt / seconds);

/**
 * Fade ke arah tengah layar: makin jauh dari tepi, cahaya makin transparan.
 * FADE_DIST = jarak sampai cahaya hilang sepenuhnya (dikali ketebalan dasar, ±1,1% sisi terpendek).
 * FADE_POWER = bentuk kurvanya; makin besar makin cepat memudar setelah lepas dari tepi.
 */
const FADE_DIST = 9.5;
const FADE_POWER = 1.42;

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

const scratch = document.createElement('canvas').getContext('2d')!;
const supportsCanvasFilter = 'filter' in scratch;

/** Terima warna CSS apa pun (#hex, rgb(), nama warna) → [r, g, b]. */
function parseColor(color: string, fallback: RGB): RGB {
  scratch.fillStyle = '#000';
  scratch.fillStyle = color;
  const v = String(scratch.fillStyle);
  if (v.startsWith('#') && v.length === 7) {
    return [parseInt(v.slice(1, 3), 16), parseInt(v.slice(3, 5), 16), parseInt(v.slice(5, 7), 16)];
  }
  const m = v.match(/[\d.]+/g);
  return m && m.length >= 3 ? [+m[0], +m[1], +m[2]] : fallback;
}

const rgb = (c: RGB) => `rgb(${c[0] | 0},${c[1] | 0},${c[2] | 0})`;

function canvas2d(): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  return [c, c.getContext('2d')!];
}

export class Glow {
  private root: HTMLElement;
  private core: HTMLElement;
  private canvas: HTMLCanvasElement;
  private g: CanvasRenderingContext2D;
  /** Satu lapisan digambar opaque di sini dulu (supaya sudut yang tumpang-tindih tidak belang). */
  private layer: HTMLCanvasElement;
  private lg: CanvasRenderingContext2D;
  /** Semua lapisan dikumpulkan di sini, lalu ditempel ke layar sekali dengan sedikit blur. */
  private acc: HTMLCanvasElement;
  private ag: CanvasRenderingContext2D;
  /** Masker fade: alpha 1 di tepi layar, memudar ke 0 ke arah tengah. Dibuat ulang saat resize. */
  private mask: HTMLCanvasElement;
  private mg: CanvasRenderingContext2D;

  // Ukuran canvas (resolusi rendah) dan titik-titik di sepanjang tepi layar.
  private W = 0;
  private H = 0;
  private scale = 3;
  private minSide = 800;
  private px = new Float32Array(0);
  private py = new Float32Array(0);
  private ps = new Float32Array(0);
  /** Lebar pendaran dan kedalaman bagian terangnya di setiap titik. */
  private thick = new Float32Array(0);
  private coreDepth = new Float32Array(0);
  /** Posisi tiap titik tepi di equalizer: indeks pita (pecahan), 0 = bass ... BANDS-1 = nada tertinggi. */
  private pointBand = new Float32Array(0);
  /** Indeks titik awal tiap sisi (4 sisi + penutup). */
  private sideStart: number[] = [];

  // Warna sekarang (bergerak halus menuju target saat ganti lagu).
  private c1: RGB = [...DEFAULT_C1];
  private c2: RGB = [...DEFAULT_C2];
  private t1: RGB = [...DEFAULT_C1];
  private t2: RGB = [...DEFAULT_C2];

  private travel = 0;
  private drift = 0;
  private spin = 0;

  private music = 0;
  private level = 0;
  private accent = 0;
  private pulse = 0;
  private bass = 0;
  private bassRef = -1;
  private bassEnd = 0;

  private bandLo = new Int16Array(BANDS);
  private bandHi = new Int16Array(BANDS);
  private bandTarget = new Float32Array(BANDS);
  private bandVal = new Float32Array(BANDS);

  private audioCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private data = new Float32Array(FFT_SIZE / 2);
  private attached = new WeakMap<HTMLAudioElement, { src: MediaElementAudioSourceNode; analyser: AnalyserNode }>();
  private current: { src: MediaElementAudioSourceNode; analyser: AnalyserNode } | null = null;
  private last = performance.now();
  private lastDraw = 0;
  private liteApplied = false;
  private raf = 0;
  private settleUntil = 0;
  private playing = false;
  /** Pengguna minta gerakan dikurangi: gelombang diam, canvas hanya digambar ulang kalau ada perubahan. */
  private reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  private dirty = true;
  private resizeTimer = 0;

  // Awalnya mati (lihat class "off" di index.html), dinyalakan saat lagu dibuka.
  private visible = false;

  constructor(root: HTMLElement) {
    this.root = root;
    this.core = root.querySelector('.rim-core')!;
    this.canvas = root.querySelector('.rim-wave')!;
    this.g = this.canvas.getContext('2d')!;
    [this.layer, this.lg] = canvas2d();
    [this.acc, this.ag] = canvas2d();
    [this.mask, this.mg] = canvas2d();

    this.resize();
    // Saat jendela di-drag, resize terpanggil puluhan kali per detik; cukup hitung ulang setelah
    // ukurannya berhenti berubah. Sementara itu canvas lama hanya ikut tertarik oleh CSS.
    const onResize = () => {
      window.clearTimeout(this.resizeTimer);
      this.resizeTimer = window.setTimeout(() => this.resize(), 150);
    };
    window.addEventListener('resize', onResize);
    document.addEventListener('fullscreenchange', onResize);
    this.reducedMotion.addEventListener('change', () => this.invalidate());
  }

  /** Bangunkan hanya untuk perubahan tampilan atau pemutaran. */
  private invalidate(): void {
    this.dirty = true;
    if (this.visible && !this.raf) this.raf = requestAnimationFrame(this.frame);
  }

  /** Ganti warna lampu. Menerima format warna CSS apa pun. Transisinya halus (~1 detik). */
  setColors(c1: string, c2: string = c1): void {
    // Juga dipasang di <html> supaya elemen lain (progress bar, tombol TAP) ikut warnanya.
    const s = document.documentElement.style;
    s.setProperty('--c1', c1);
    s.setProperty('--c2', c2);
    this.t1 = parseColor(c1, DEFAULT_C1);
    this.t2 = parseColor(c2, this.t1);
    // Kalau lampu sedang mati, langsung pakai warna baru (tanpa transisi dari warna lama).
    if (!this.visible) {
      this.c1 = [...this.t1];
      this.c2 = [...this.t2];
    }
    this.invalidate();
  }

  /** Nyalakan / matikan lampu dengan fade. Saat mati, canvas berhenti digambar (hemat baterai). */
  setVisible(on: boolean): void {
    if (on === this.visible) return;
    this.visible = on;
    if (on) this.invalidate();
    this.root.classList.toggle('off', !on);
  }

  /** Jangan anggap perpindahan posisi atau resume sebagai ketukan baru. */
  private resetBass = (): void => {
    this.bassRef = -1;
    this.bass = 0;
  };

  /** Dipanggil pemutar saat status play / pause berubah. */
  setPlaying(on: boolean): void {
    if (this.playing === on) return;
    this.playing = on;
    if (!on) {
      this.settleUntil = performance.now() + 900;
      this.resetBass();
    }
    this.invalidate();
  }

  /** Sambungkan ke elemen audio. Harus dipanggil dari aksi user (klik / tombol / ketukan). */
  attachAudio(audio: HTMLAudioElement): void {
    try {
      this.audioCtx ??= new AudioContext();
      void this.audioCtx.resume();
      // createMediaElementSource hanya boleh sekali per elemen, jadi node-nya disimpan.
      let nodes = this.attached.get(audio);
      if (!nodes) {
        const src = this.audioCtx.createMediaElementSource(audio);
        const analyser = this.audioCtx.createAnalyser();
        // 2048 → resolusi ±23 Hz per bin, cukup untuk memisahkan kick drum dari bass.
        analyser.fftSize = FFT_SIZE;
        // Waktu naik/turun diatur sendiri di analyse(), terlepas dari refresh rate layar.
        analyser.smoothingTimeConstant = 0;
        nodes = { src, analyser };
        this.attached.set(audio, nodes);
      }
      if (this.current && this.current !== nodes) this.disconnect(this.current);
      // Menyambung pasangan yang sudah tersambung tidak berefek, jadi aman dipanggil berulang.
      nodes.src.connect(nodes.analyser);
      nodes.analyser.connect(this.audioCtx.destination);
      audio.addEventListener('seeked', this.resetBass);
      this.current = nodes;
      this.analyser = nodes.analyser;
      this.mapBins(this.audioCtx.sampleRate);
    } catch (err) {
      console.warn('Glow: analyser audio tidak tersedia.', err);
      this.analyser = null;
    }
  }

  /**
   * Lepas dari audio. Node Web Audio diputus supaya bisa dibuang oleh garbage collector;
   * tanpa ini, setiap kali lagu dibuka ada node baru yang menumpuk di AudioContext.
   */
  detach(): void {
    if (this.current) this.disconnect(this.current);
    this.current = null;
    this.analyser = null;
    this.resetBass();
    this.music = this.level = this.pulse = 0;
    this.accent = 0;
    this.bandVal.fill(0);
  }

  private disconnect(nodes: { src: MediaElementAudioSourceNode; analyser: AnalyserNode }): void {
    try {
      nodes.src.mediaElement.removeEventListener('seeked', this.resetBass);
      nodes.src.disconnect();
      nodes.analyser.disconnect();
    } catch {
      // sudah terputus
    }
  }

  /** Hitung rentang bin FFT tiap pita equalizer & bin bass untuk deteksi ketukan. */
  private mapBins(sampleRate: number): void {
    const binHz = sampleRate / FFT_SIZE;
    const maxBin = FFT_SIZE / 2 - 1;
    const ratio = Math.pow(F_MAX / F_MIN, 1 / BANDS);
    for (let b = 0; b < BANDS; b++) {
      const lo = Math.max(1, Math.round((F_MIN * Math.pow(ratio, b)) / binHz));
      const hi = Math.round((F_MIN * Math.pow(ratio, b + 1)) / binHz) - 1;
      this.bandLo[b] = Math.min(maxBin, lo);
      this.bandHi[b] = Math.min(maxBin, Math.max(lo, hi));
    }
    this.bassEnd = Math.min(maxBin, Math.round(160 / binHz));
  }

  /** Satu pembacaan per frame gambar. Nilai dB float menjaga dinamika bass di atas -30 dB. */
  private analyse(dt: number): void {
    const { analyser, data, bandLo, bandHi, bandTarget, bandVal } = this;
    if (!analyser) return;
    analyser.getFloatFrequencyData(data);

    // Konversi ke daya sekali saja. Bin rendah bisa dipakai oleh beberapa pita.
    let total = 0;
    let low = 0;
    for (let i = bandLo[0]; i <= bandHi[BANDS - 1]; i++) {
      const power = 10 ** (data[i] / 10);
      data[i] = power;
      total += power;
      if (i <= this.bassEnd) low += power;
    }

    const volume = clamp01((10 * Math.log10(total + 1e-12) + 48) / 34);
    this.level += (volume - this.level) * response(dt, volume > this.level ? 0.09 : 0.32);

    // Bandingkan bass sesaat dengan rata-rata lokal. Ambang lembut menahan noise saat hening.
    const bass = Math.sqrt(low);
    if (this.bassRef < 0) this.bassRef = this.bass = bass;
    this.bass += (bass - this.bass) * response(dt, 0.016);
    this.bassRef += (bass - this.bassRef) * response(dt, 0.42);
    const onset = clamp01((this.bass - 1.1 * this.bassRef - 0.003) / (0.015 + 0.72 * this.bassRef));
    this.accent += (onset - this.accent) * response(dt, onset > this.accent ? 0.022 : 0.145);

    // Rata-rata daya per bin menjaga agar desis tipis tidak ikut menyala penuh.
    for (let b = 0; b < BANDS; b++) {
      let power = 0;
      for (let i = bandLo[b]; i <= bandHi[b]; i++) power += data[i];
      const mean = power / (bandHi[b] - bandLo[b] + 1);
      bandTarget[b] = clamp01((10 * Math.log10(mean + 1e-12) + 72) / 50);
    }
    const up = response(dt, 0.105);
    const down = response(dt, 0.29);
    for (let b = 0; b < BANDS; b++) {
      const left = bandTarget[Math.max(0, b - 1)];
      const right = bandTarget[Math.min(BANDS - 1, b + 1)];
      const target = (left + 2 * bandTarget[b] + right) / 4;
      bandVal[b] += (target - bandVal[b]) * (target > bandVal[b] ? up : down);
    }
  }

  /**
   * Gambar masker fade: tiap piksel diberi alpha menurut jaraknya ke tepi layar terdekat.
   * Hanya dihitung saat resize (canvas-nya kecil, jadi cepat); tiap frame cukup ditempel sekali.
   */
  private buildMask(): void {
    const { W, H } = this;
    const fade = Math.max(1, ((this.minSide * 0.011) / this.scale) * FADE_DIST);
    const img = this.mg.createImageData(W, H);
    const px = img.data;
    for (let y = 0; y < H; y++) {
      const dy = Math.min(y + 0.5, H - y - 0.5);
      for (let x = 0; x < W; x++) {
        const d = Math.min(dy, x + 0.5, W - x - 0.5);
        const a = Math.pow(1 - clamp01(d / fade), FADE_POWER);
        px[(y * W + x) * 4 + 3] = (a * 255 + 0.5) | 0; // warna tidak penting, hanya alpha yang dipakai
      }
    }
    this.mg.putImageData(img, 0, 0);
  }

  /** Hitung ulang ukuran canvas & titik-titik tepi saat layar berubah ukuran. */
  private resize(): void {
    const lite = isLite();
    this.liteApplied = lite;
    const w = window.innerWidth;
    const h = window.innerHeight;
    // Makin besar scale = canvas makin kecil = makin ringan (dan makin lembut).
    this.scale = lite ? 5 : w * h > 1_500_000 ? 4 : 3;
    this.W = Math.ceil(w / this.scale);
    this.H = Math.ceil(h / this.scale);
    this.minSide = Math.min(w, h);
    for (const c of [this.canvas, this.layer, this.acc, this.mask]) {
      c.width = this.W;
      c.height = this.H;
    }
    this.buildMask();

    // Sampel titik di keliling layar, termasuk tepat di keempat sudut.
    const { W, H } = this;
    const perimeter = 2 * (W + H);
    const step = Math.max(2, perimeter / (lite ? 140 : 220));
    const sides: [number, number, number, number][] = [
      [0, 0, W, 0],
      [W, 0, W, H],
      [W, H, 0, H],
      [0, H, 0, 0],
    ];
    const xs: number[] = [];
    const ys: number[] = [];
    const ss: number[] = [];
    this.sideStart = [];
    let walked = 0;
    for (const [x0, y0, x1, y1] of sides) {
      this.sideStart.push(xs.length);
      const len = Math.hypot(x1 - x0, y1 - y0);
      const n = Math.max(1, Math.round(len / step));
      for (let i = 0; i < n; i++) {
        const f = i / n;
        xs.push(x0 + (x1 - x0) * f);
        ys.push(y0 + (y1 - y0) * f);
        ss.push((walked + len * f) / perimeter);
      }
      walked += len;
    }
    // Titik penutup = titik awal lagi (supaya sisi terakhir tersambung ke sisi pertama).
    this.sideStart.push(xs.length);
    xs.push(xs[0]);
    ys.push(ys[0]);
    ss.push(1);
    this.px = Float32Array.from(xs);
    this.py = Float32Array.from(ys);
    this.ps = Float32Array.from(ss);
    this.thick = new Float32Array(xs.length);
    this.coreDepth = new Float32Array(xs.length);

    // Posisi equalizer: jarak (sepanjang keliling) dari tengah sisi bawah. 0 = tengah bawah (bass),
    // 0,5 keliling = tengah atas (nada tertinggi). Sisi kiri & kanan jadi cermin satu sama lain.
    const bottomCenter = (W + H + W / 2) / perimeter;
    this.pointBand = new Float32Array(xs.length);
    for (let i = 0; i < ss.length; i++) {
      let dist = Math.abs(ss[i] - bottomCenter);
      dist = Math.min(dist, 1 - dist);
      this.pointBand[i] = dist * 2 * (BANDS - 1);
    }
    this.invalidate();
  }

  private frame = (now: number): void => {
    this.raf = 0;
    if (!this.visible) return;
    const lite = isLite();
    if (lite !== this.liteApplied) this.resize();
    const still = this.reducedMotion.matches;
    const animate = !still && (this.playing || now < this.settleUntil);

    // Batasi juga analisis audio, bukan hanya canvas. Lewati frame ekstra pada layar 120/144 Hz.
    const interval = lite || still || !this.playing ? 1000 / 30 : 1000 / 60;
    const elapsed = now - this.lastDraw;
    if (!this.dirty && animate && elapsed < interval - 2) {
      if (!this.raf) this.raf = requestAnimationFrame(this.frame);
      return;
    }
    this.lastDraw = this.dirty || elapsed > interval * 2 ? now : this.lastDraw + interval;
    this.dirty = false;
    const dt = Math.min(0.06, Math.max(0, (now - this.last) / 1000));
    this.last = now;

    const active = this.playing && !!this.analyser && !still;
    if (active) {
      this.analyse(dt);
    } else {
      const decay = still ? 0 : Math.exp(-dt / 0.16);
      this.level *= decay;
      this.accent *= decay;
      for (let b = 0; b < BANDS; b++) this.bandVal[b] *= decay;
    }
    this.music += ((active ? 1 : 0) - this.music) * response(dt, 0.18);

    // Perkuat ketukan sedang tanpa mengubah ambang deteksi atau memotong puncak yang keras.
    const target = this.accent * (2 - this.accent);
    const step = (target - this.pulse) * response(dt, 0.028);
    this.pulse = still ? 0 : this.pulse + Math.min(step, BEAT_RISE * dt, BEAT_STEP);

    // Puncak bergerak serempak dengan perubahan terang.
    const beat = still ? 0 : this.pulse * this.music;
    const breathe = 0.18 + 0.08 * Math.sin((now / 1000) * 1.1);
    const baseLight = 0.08 + 0.28 * this.level;
    const p = still ? 0.2 : breathe + (baseLight - breathe) * this.music + 0.64 * beat;

    // Warna bergerak halus ke target.
    const k = 1 - Math.pow(0.03, dt);
    let colorGap = 0;
    for (let i = 0; i < 3; i++) {
      this.c1[i] += (this.t1[i] - this.c1[i]) * k;
      this.c2[i] += (this.t2[i] - this.c2[i]) * k;
      colorGap = Math.max(colorGap, Math.abs(this.t1[i] - this.c1[i]), Math.abs(this.t2[i] - this.c2[i]));
    }

    // Bass mengubah tinggi, bukan posisi gelombang. Alirannya tetap mulus saat beat rapat.
    if (!still) {
      this.travel += dt * 0.19;
      this.drift += dt * 0.063;
      this.spin += dt * 0.18;
    }

    if ((animate || colorGap > 0.5) && !this.raf) this.raf = requestAnimationFrame(this.frame);

    this.core.style.opacity = (0.5 + 0.5 * p).toFixed(3);
    this.draw(p, beat, lite);
  };

  private draw(p: number, beat: number, lite: boolean): void {
    const { g, lg, ag, W, H, px, py, ps, thick, coreDepth, sideStart, pointBand, bandVal } = this;
    const TAU = Math.PI * 2;

    // Ketebalan dasar ≈ 1,1% sisi terpendek layar (dalam piksel canvas).
    const base = (this.minSide * 0.011) / this.scale;
    const spread = 1.06 + 0.36 * this.level + 0.96 * beat;
    const lift = 0.42 + BEAT_DEPTH * beat;
    const top = BANDS - 1;
    for (let i = 0; i < ps.length; i++) {
      const s = ps[i];
      // Jarak puncak berubah perlahan. Semua frekuensi spasial bulat agar ujung pita tersambung.
      const bend = 0.85 * Math.sin(TAU * (3 * s - this.drift)) + 0.4 * Math.sin(TAU * (5 * s + this.drift));
      const wave = 0.5 + 0.5 * Math.cos(TAU * (WAVE_COUNT * s - this.travel) + bend);
      const crest = wave * (0.7 + 0.3 * wave) * (1 + 0.2 * Math.sin(TAU * (4 * s - this.drift)));

      // Nilai equalizer di titik ini: interpolasi halus antar dua pita terdekat.
      const f = pointBand[i];
      const b0 = f | 0;
      const b1 = b0 < top ? b0 + 1 : top;
      let t = f - b0;
      t = t * t * (3 - 2 * t);
      const spec = bandVal[b0] + (bandVal[b1] - bandVal[b0]) * t;

      // Di lembah, crest = 0. Sisakan garis tipis yang sama walau bass sedang kuat.
      thick[i] = base * (0.38 + crest * spread);
      coreDepth[i] = base * crest * (lift + 1.05 * spec);
    }

    // Gradien dua warna yang berputar mengelilingi layar.
    let paint: CanvasGradient | string;
    if (typeof lg.createConicGradient === 'function') {
      const grad = lg.createConicGradient(this.spin, W / 2, H / 2);
      const a = rgb(this.c1);
      const b = rgb(this.c2);
      grad.addColorStop(0, a);
      grad.addColorStop(0.25, b);
      grad.addColorStop(0.5, a);
      grad.addColorStop(0.75, b);
      grad.addColorStop(1, a);
      paint = grad;
    } else {
      paint = rgb(this.c1);
    }
    lg.fillStyle = paint;

    ag.clearRect(0, 0, W, H);
    for (const [mul, alpha] of lite ? LAYERS_LITE : LAYERS_FULL) {
      lg.clearRect(0, 0, W, H);
      // Satu lapisan = 4 bentuk (satu per sisi): dari tepi layar ke dalam sejauh ketebalan gelombang.
      // Semua lapisan mengikuti kontur yang sama, dengan lebar pendaran berbeda.
      for (let side = 0; side < 4; side++) {
        const [nx, ny] = NORMALS[side];
        const a = sideStart[side];
        const b = sideStart[side + 1]; // titik sudut berikutnya
        lg.beginPath();
        lg.moveTo(px[a] - nx * 2, py[a] - ny * 2);
        lg.lineTo(px[b] - nx * 2, py[b] - ny * 2);
        for (let i = b; i >= a; i--) {
          const t = thick[i] * mul + coreDepth[i];
          lg.lineTo(px[i] + nx * t, py[i] + ny * t);
        }
        lg.closePath();
        lg.fill();
      }
      ag.globalAlpha = Math.min(1, alpha * (0.75 + 0.65 * p));
      ag.drawImage(this.layer, 0, 0);
    }
    ag.globalAlpha = 1;

    // Tempel ke layar dengan sedikit blur (di resolusi rendah ini blur-nya murah).
    g.clearRect(0, 0, W, H);
    if (supportsCanvasFilter) g.filter = 'blur(1px)';
    g.drawImage(this.acc, 0, 0);
    if (supportsCanvasFilter) g.filter = 'none';

    // Fade ke arah tengah: kalikan alpha hasil gambar dengan masker (destination-in).
    g.globalCompositeOperation = 'destination-in';
    g.drawImage(this.mask, 0, 0);
    g.globalCompositeOperation = 'source-over';
  }
}
