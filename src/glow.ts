import { isLite } from './perf';

/**
 * Glow tepi layar ala Lumn, dengan gelombang yang mengalir di sepanjang tepi.
 *
 * Cara kerja singkat:
 * - Pita cahaya digambar di <canvas> beresolusi rendah, lalu diperbesar CSS sehingga
 *   hasilnya lembut seperti pendaran, dan ringan untuk HP.
 * - Warna mengalir memutari layar (gradien dua warna yang berputar pelan).
 * - Tanpa audio: ketebalan pita = gabungan 3 gelombang sinus yang mengalir, lampu bernapas pelan.
 * - Dengan audio (Web Audio), tiap efek punya "tugas" sendiri supaya tidak saling bertabrakan:
 *   - BENTUK pita = spektrum lagu (equalizer). Bass di tengah bawah, makin ke atas makin tinggi
 *     nadanya, nada tertinggi di tengah atas (kiri & kanan simetris). Gelombang sinus diredam
 *     hampir habis supaya bentuk spektrumnya terbaca jelas.
 *   - KECERAHAN = ketukan bass (beat). Lonjakan energi bass di atas ambang adaptif → lampu
 *     berkedip terang lalu cepat mereda. Ketebalan keseluruhan hanya ikut sedikit.
 *   - ALIRAN warna = tetap pelan dan stabil, tidak ikut musik.
 * - Batas gelombang yang berputar: di beberapa bagian keliling layar, tinggi glow dibatasi (dijepit
 *   halus), jadi seluruh pita terlihat bergelombang besar. Bagian-bagian ini berputar pelan
 *   mengelilingi layar, sehingga gelombangnya tampak berjalan.
 * - Spektrum ditambahkan sama tebal ke semua lapisan pendaran (bukan dikalikan), jadi garis inti
 *   menunjukkan bentuk spektrum dengan tegas, sementara pendaran luar tetap lembut.
 * - Tiap pita frekuensi dinormalisasi terhadap puncaknya beberapa detik terakhir, jadi lagu pelan
 *   maupun keras tetap terlihat bergerak.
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
const BANDS = 40;
const F_MIN = 40;
const F_MAX = 14000;
const FFT_SIZE = 2048;

/** Seberapa jauh spektrum mendorong pita ke dalam layar, dikali ketebalan dasar. */
const SPEC_DEPTH = 2.4;
/**
 * Kontras spektrum: > 1 membuat puncak lebih menonjol dibanding bagian yang sedang pelan,
 * jadi bentuknya terbaca sebagai "batang-batang" equalizer, bukan gundukan rata.
 */
const SPEC_CONTRAST = 1.5;

/**
 * Gelombang dasar (3 gelombang sinus yang mengalir di sepanjang tepi, tidak ikut musik).
 * WAVE_AMP  = tinggi gelombang: 0 = pita rata, 1 = lembah gelombang hampir menyentuh tepi layar.
 * WAVE_DUCK = seberapa banyak gelombang diredam saat musik diputar, supaya bentuk spektrum tetap
 *             terbaca (0 = tidak diredam, 1 = hilang sama sekali).
 */
const WAVE_AMP = 0.75;
const WAVE_DUCK = 0.45;

/**
 * Kekuatan hentakan tiap ketukan bass (saat musik diputar).
 * BEAT_FLASH = tambahan kecerahan semua lapisan pendaran saat ketukan penuh.
 * BEAT_GROW  = tambahan tebal pita saat ketukan penuh (0,45 = +45%).
 * BEAT_MIN   = kekuatan ketukan paling lemah yang masih terdeteksi (0..1); ketukan keras = 1.
 */
const BEAT_FLASH = 0.5;
const BEAT_GROW = 0.45;
const BEAT_MIN = 0.75;

/**
 * Fade ke arah tengah layar: makin jauh dari tepi, cahaya makin transparan.
 * FADE_DIST = jarak sampai cahaya hilang sepenuhnya (dikali ketebalan dasar, ±1,1% sisi terpendek).
 * FADE_POWER = bentuk kurvanya; makin besar makin cepat memudar setelah lepas dari tepi.
 */
const FADE_DIST = 8;
const FADE_POWER = 1.6;

/**
 * Batas gelombang yang berputar.
 * CAP_WAVES = jumlah "lembah" (bagian yang dijepit) di sepanjang keliling layar.
 * CAP_LOW   = batas tinggi glow di titik terendah lembah (dikali ketebalan dasar). Makin kecil,
 *             makin dalam lembahnya dan makin terasa bergelombang.
 * CAP_HIGH  = batas tinggi di puncak (cukup besar supaya puncak hampir tidak terpotong).
 * CAP_SPEED = kecepatan putar (putaran keliling per detik). Negatif = berputar ke arah sebaliknya.
 */
const CAP_WAVES = 9;
const CAP_LOW = 0.7;
const CAP_HIGH = 5.5;
const CAP_SPEED = 0.06;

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
  /** Ketebalan dari gelombang sinus (dikali ukuran tiap lapisan pendaran). */
  private thick = new Float32Array(0);
  /** Ketebalan dari spektrum (ditambahkan sama besar ke semua lapisan). */
  private specThick = new Float32Array(0);
  /** Pengali dari batas gelombang yang berputar (1 = tidak dijepit). */
  private capRatio = new Float32Array(0);
  /** Posisi tiap titik tepi di equalizer: indeks pita (pecahan), 0 = bass ... BANDS-1 = nada tertinggi. */
  private pointBand = new Float32Array(0);
  /** Indeks titik awal tiap sisi (4 sisi + penutup). */
  private sideStart: number[] = [];

  // Warna sekarang (bergerak halus menuju target saat ganti lagu).
  private c1: RGB = [...DEFAULT_C1];
  private c2: RGB = [...DEFAULT_C2];
  private t1: RGB = [...DEFAULT_C1];
  private t2: RGB = [...DEFAULT_C2];

  // Fase tiap gelombang (diakumulasi supaya kecepatannya bisa berubah tanpa loncat).
  private ph1 = 0;
  private ph2 = 0;
  private ph3 = 0;
  private spin = 0;
  /** Posisi putaran batas gelombang (dalam putaran keliling). */
  private capRot = 0;

  /** Denyut ketukan (0..1): membuat lampu berkedip terang, lalu cepat mereda. */
  private pulse = 0;
  /** 0 = tanpa musik (gelombang sinus penuh), 1 = musik berjalan (bentuk = spektrum). Berpindah halus. */
  private music = 0;

  // Equalizer: rentang bin FFT tiap pita, puncak terbaru (untuk normalisasi), nilai tampil.
  private bandLo = new Int16Array(BANDS);
  private bandHi = new Int16Array(BANDS);
  private bandPeak = new Float32Array(BANDS);
  private bandVal = new Float32Array(BANDS);

  // Deteksi ketukan: energi bin bass frame sebelumnya, rata-rata flux, waktu sejak ketukan terakhir.
  private beatLo = 1;
  private beatHi = 6;
  private prevBass = new Float32Array(0);
  private fluxAvg = 0;
  private sinceBeat = 1;

  private audioCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private data = new Uint8Array(FFT_SIZE / 2);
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

  /** Denyut manual (saat ini tidak dipakai; denyut hanya dari ketukan lagu). */
  kick(amount = 1): void {
    this.pulse = Math.max(this.pulse, amount);
  }

  /** Dipanggil pemutar saat status play / pause berubah. */
  setPlaying(on: boolean): void {
    if (this.playing === on) return;
    this.playing = on;
    if (!on) this.settleUntil = performance.now() + 900;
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
        // Penghalusan bawaan dibuat rendah supaya ketukan tetap tajam; penghalusan naik/turun
        // dilakukan sendiri di analyse().
        analyser.smoothingTimeConstant = 0.35;
        nodes = { src, analyser };
        this.attached.set(audio, nodes);
      }
      if (this.current && this.current !== nodes) this.disconnect(this.current);
      // Menyambung pasangan yang sudah tersambung tidak berefek, jadi aman dipanggil berulang.
      nodes.src.connect(nodes.analyser);
      nodes.analyser.connect(this.audioCtx.destination);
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
  }

  private disconnect(nodes: { src: MediaElementAudioSourceNode; analyser: AnalyserNode }): void {
    try {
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
    // Kick drum & bass: ±40–160 Hz.
    this.beatLo = Math.max(1, Math.round(40 / binHz));
    this.beatHi = Math.max(this.beatLo, Math.round(160 / binHz));
    const n = this.beatHi - this.beatLo + 1;
    if (this.prevBass.length !== n) this.prevBass = new Float32Array(n);
  }

  /**
   * Baca spektrum lagu dan perbarui equalizer & ketukan.
   * Tanpa audio (atau gerakan dikurangi), semua nilai meredup ke 0 dengan halus.
   */
  private analyse(dt: number, active: boolean): void {
    const up = Math.min(1, dt * 35); // naik cepat (±30 ms)
    const down = Math.min(1, dt * 7); // turun lebih pelan (±150 ms), supaya tidak berkedip
    const { bandVal } = this;

    if (!active || !this.analyser) {
      for (let b = 0; b < BANDS; b++) bandVal[b] -= bandVal[b] * down;
      this.fluxAvg = 0;
      this.prevBass.fill(0);
      return;
    }

    const d = this.data;
    this.analyser.getByteFrequencyData(d);

    // Equalizer. Tiap pita dinormalisasi terhadap puncaknya ±3 detik terakhir, lalu hanya bagian
    // atasnya (50–100% dari puncak) yang dipakai. Data analyser sudah dalam skala dB, jadi tanpa
    // ini perbedaan keras-pelan terlihat sangat kecil.
    const peakDecay = Math.pow(0.5, dt / 3);
    for (let b = 0; b < BANDS; b++) {
      const lo = this.bandLo[b];
      const hi = this.bandHi[b];
      let sum = 0;
      for (let i = lo; i <= hi; i++) sum += d[i];
      const raw = sum / ((hi - lo + 1) * 255);
      const peak = Math.max(raw, this.bandPeak[b] * peakDecay);
      this.bandPeak[b] = peak;
      const P = Math.max(peak, 0.2); // batas bawah: diam / sangat pelan tidak "dipaksa" terang
      const v = clamp01((raw - 0.5 * P) / (0.5 * P));
      const cur = bandVal[b];
      bandVal[b] = cur + (v - cur) * (v > cur ? up : down);
    }

    // Ketukan: spectral flux bass = total kenaikan energi bin bass dibanding frame sebelumnya.
    // Ketukan terjadi kalau flux jauh di atas rata-ratanya (ambang adaptif), paling cepat tiap 130 ms.
    let flux = 0;
    let energy = 0;
    const n = this.prevBass.length;
    for (let i = 0; i < n; i++) {
      const v = d[this.beatLo + i] / 255;
      flux += Math.max(0, v - this.prevBass[i]);
      energy += v;
      this.prevBass[i] = v;
    }
    flux /= n;
    energy /= n;
    this.sinceBeat += dt;
    const threshold = this.fluxAvg * 1.5 + 0.012;
    if (flux > threshold && this.sinceBeat > 0.13 && energy > 0.15) {
      const strength = Math.min(1, BEAT_MIN + ((flux - threshold) / (threshold + 0.01)) * (1 - BEAT_MIN));
      this.pulse = Math.max(this.pulse, strength);
      this.sinceBeat = 0;
    }
    this.fluxAvg += (flux - this.fluxAvg) * Math.min(1, dt * 2.5);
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
    this.specThick = new Float32Array(xs.length);
    this.capRatio = new Float32Array(xs.length);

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
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;

    const lite = isLite();
    if (lite !== this.liteApplied) this.resize(); // baru saja pindah ke mode lite

    const still = this.reducedMotion.matches;

    // Denyut meredup dulu, baru ditimpa kalau frame ini ada ketukan.
    // Redupnya cepat (±0,2 dtk) supaya tiap ketukan terasa sebagai kedipan terpisah.
    this.pulse *= Math.pow(0.86, dt * 60);
    this.analyse(dt, this.playing && !still);
    if (still) this.bandVal.fill(0); // gerakan dikurangi: equalizer langsung hilang, tidak meredup

    // Mode musik menyala halus (±0,5 dtk) saat lagu dengan audio diputar, dan kembali ke
    // gelombang sinus saat pause / tanpa audio.
    const musicTarget = this.analyser && this.playing && !still ? 1 : 0;
    this.music += (musicTarget - this.music) * Math.min(1, dt * 4);

    const breathe = 0.18 + 0.08 * Math.sin((now / 1000) * 1.1);
    const p = still ? 0.2 : Math.max(breathe, this.pulse);

    // Warna bergerak halus ke target.
    const k = 1 - Math.pow(0.03, dt);
    let colorGap = 0;
    for (let i = 0; i < 3; i++) {
      this.c1[i] += (this.t1[i] - this.c1[i]) * k;
      this.c2[i] += (this.t2[i] - this.c2[i]) * k;
      colorGap = Math.max(colorGap, Math.abs(this.t1[i] - this.c1[i]), Math.abs(this.t2[i] - this.c2[i]));
    }

    // Kecepatan aliran (putaran per detik). Tanpa musik ikut napas lampu; dengan musik dibuat stabil
    // supaya tidak ikut "menghentak" bersama ketukan & spektrum.
    if (!still) {
      const q = p * (1 - this.music);
      this.ph1 += dt * (0.09 + 0.3 * q);
      this.ph2 -= dt * (0.065 + 0.2 * q);
      this.ph3 += dt * (0.22 + 0.45 * q);
      this.spin += dt * (0.18 + 0.25 * q);
      this.capRot += dt * CAP_SPEED;
    }

    // CSS tetap bisa memudarkan canvas saat loop berhenti.
    const animate = !still && (this.playing || now < this.settleUntil);
    if ((animate || colorGap > 0.5) && !this.raf) this.raf = requestAnimationFrame(this.frame);

    // Batas fps: 60 saat lagu diputar (layar 120/144 Hz tidak perlu digambar lebih sering),
    // 30 di mode lite atau saat pause. Gerak gelombang tetap halus karena fasenya dihitung tiap frame.
    // lastDraw maju per interval (bukan = now), jadi di 144 Hz rata-ratanya tetap pas 60 fps.
    const interval = lite || still || !this.playing ? 1000 / 30 : 1000 / 60;
    const elapsed = now - this.lastDraw;
    if (!this.dirty && elapsed < interval - 2 && this.raf) return; // toleransi 2 ms untuk jitter timestamp frame
    this.lastDraw = this.dirty || elapsed > interval * 2 ? now : this.lastDraw + interval;

    this.dirty = false;

    this.core.style.opacity = (0.5 + 0.5 * p).toFixed(3);
    this.draw(p, still ? 0 : this.pulse, lite);
  };

  /** `p` = napas atau ketukan (mana yang lebih besar), `beat` = ketukan saja (0 di antara ketukan). */
  private draw(p: number, beat: number, lite: boolean): void {
    const { g, lg, ag, W, H, px, py, ps, thick, specThick, capRatio, sideStart, pointBand, bandVal, music } = this;
    const TAU = Math.PI * 2;

    // Ketebalan dasar ≈ 1,1% sisi terpendek layar (dalam piksel canvas).
    const base = (this.minSide * 0.011) / this.scale;
    // Dengan musik: gelombang dasar sedikit diredam (WAVE_DUCK) supaya tidak menutupi bentuk spektrum,
    // dan ketukan hanya sedikit menebalkan (tugas utamanya membuat lampu lebih terang, lihat globalAlpha).
    const amp = (WAVE_AMP + 0.2 * p) * (1 - WAVE_DUCK * music);
    // Tanpa musik: pita ikut napas. Dengan musik: hanya ketukan yang menebalkan (napas tidak ikut),
    // supaya di antara ketukan pita tetap tipis dan hentakannya terasa kontras.
    const grow = 1 + 0.9 * p * (1 - music) + BEAT_GROW * beat * music;
    const depth = base * SPEC_DEPTH;
    const top = BANDS - 1;
    for (let i = 0; i < ps.length; i++) {
      const s = ps[i];
      // Angka 7, 5, 13 = jumlah gelombang di sepanjang keliling layar (makin besar makin rapat).
      const wave =
        0.55 * Math.sin(TAU * (7 * s - this.ph1)) +
        0.3 * Math.sin(TAU * (5 * s + this.ph2) + 1.3) +
        0.15 * Math.sin(TAU * (13 * s - this.ph3) + 0.7);
      thick[i] = base * grow * Math.max(0.15, 1 + amp * wave);

      // Nilai equalizer di titik ini: interpolasi halus antar dua pita terdekat.
      const f = pointBand[i];
      const b0 = f | 0;
      const b1 = b0 < top ? b0 + 1 : top;
      let t = f - b0;
      t = t * t * (3 - 2 * t);
      const spec = bandVal[b0] + (bandVal[b1] - bandVal[b0]) * t;
      specThick[i] = depth * Math.pow(spec, SPEC_CONTRAST);

      // Batas gelombang yang berputar. Tinggi garis inti dijepit halus ke `lim` (naik biasa saat
      // jauh di bawah batas, makin mendekati batas makin tertahan), lalu semua lapisan pendaran
      // dikecilkan dengan perbandingan yang sama supaya bentuk lembahnya terlihat utuh.
      const env = 0.5 + 0.5 * Math.cos(TAU * (CAP_WAVES * s - this.capRot));
      const lim = base * (CAP_LOW + (CAP_HIGH - CAP_LOW) * env * env * env);
      const core = thick[i] + specThick[i];
      capRatio[i] = core > 1e-4 ? (lim * (1 - Math.exp(-core / lim))) / core : 1;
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
      // Spektrum ditambahkan sama besar di semua lapisan, jadi bentuknya tetap tegas di garis inti.
      for (let side = 0; side < 4; side++) {
        const [nx, ny] = NORMALS[side];
        const a = sideStart[side];
        const b = sideStart[side + 1]; // titik sudut berikutnya
        lg.beginPath();
        lg.moveTo(px[a] - nx * 2, py[a] - ny * 2);
        lg.lineTo(px[b] - nx * 2, py[b] - ny * 2);
        for (let i = b; i >= a; i--) {
          const t = (thick[i] * mul + specThick[i]) * capRatio[i];
          lg.lineTo(px[i] + nx * t, py[i] + ny * t);
        }
        lg.closePath();
        lg.fill();
      }
      ag.globalAlpha = Math.min(1, alpha * (0.75 + 0.45 * p + BEAT_FLASH * beat));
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
