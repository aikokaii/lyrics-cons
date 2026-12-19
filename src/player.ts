import { Clock, formatTime } from './clock';
import { miniSky, motifFor } from './motifs';
import { Sky } from './constellation';
import { bindFullscreenButton, isFullscreen } from './fullscreen';
import type { Glow } from './glow';
import { watchPerf } from './perf';
import { Starfield } from './starfield';
import { compile, hash, stateAt } from './timeline';
import type { Song } from './types';

/** Layar pemutar. Mengembalikan fungsi untuk membersihkan layar saat pindah halaman. */
export function mountPlayer(root: HTMLElement, song: Song, glow: Glow): () => void {
  root.innerHTML = `
    <div class="player paused">
      <a class="back" href="#/">← Menu</a>
      <div class="note" hidden></div>
      <div class="intro">
        <div class="intro-title"></div>
        <div class="intro-artist"></div>
        <div class="intro-hint">
          <span class="kbd-only">Tekan SPASI untuk mulai</span>
          <span class="touch-only">Ketuk layar untuk mulai</span>
        </div>
      </div>
      <div class="stars" aria-hidden="true"></div>
      <svg class="sky" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="thread" gradientUnits="userSpaceOnUse" x1="0%" y1="20%" x2="100%" y2="75%">
            <stop offset="0%" class="edge-start" stop-opacity=".24"/>
            <stop offset="50%" stop-color="#f4f2ff" stop-opacity=".68"/>
            <stop offset="100%" class="edge-end" stop-opacity=".38"/>
          </linearGradient>
          <radialGradient id="starlight">
            <stop class="halo-core" stop-opacity=".95"/>
            <stop offset="45%" class="halo-tint" stop-opacity=".54"/>
            <stop offset="100%" class="halo-tint" stop-opacity="0"/>
          </radialGradient>
        </defs>
      </svg>
      <div class="inst-note" aria-hidden="true">
        <div class="inst-sway">
          <svg class="inst-bob" viewBox="-9 -11 18 22">
            <path d="M-5.78,5.63 A3.6,2.6 -20 1 1 0.98,3.17 A3.6,2.6 -20 1 1 -5.78,5.63 Z M0.2,3.6 L0.2,-8 L1.6,-8 L1.6,3.2 Z M1.6,-8 C2.2,-4.8 6.6,-4.2 5.6,0.8 C5,-1.8 3.6,-3 1.6,-3.6 Z" />
          </svg>
        </div>
      </div>
      <div class="bar">
        <button class="play" aria-label="Play / pause">▶</button>
        <span class="time">0:00</span>
        <div class="progress"><div class="fill"></div></div>
        <span class="dur">0:00</span>
        <button class="fs" type="button"></button>
      </div>
    </div>`;

  const player = root.querySelector<HTMLElement>('.player')!;
  const note = root.querySelector<HTMLElement>('.note')!;
  const intro = root.querySelector<HTMLElement>('.intro')!;
  const instNote = root.querySelector<HTMLElement>('.inst-note')!;
  const playBtn = root.querySelector<HTMLButtonElement>('.play')!;
  const timeEl = root.querySelector<HTMLElement>('.time')!;
  const durEl = root.querySelector<HTMLElement>('.dur')!;
  const progress = root.querySelector<HTMLElement>('.progress')!;
  const fill = root.querySelector<HTMLElement>('.fill')!;
  const unbindFs = bindFullscreenButton(root.querySelector<HTMLButtonElement>('.fs')!);
  root.querySelector('.intro-title')!.textContent = song.title;
  root.querySelector('.intro-artist')!.textContent = song.artist;

  intro.prepend(miniSky(motifFor(song.id)));
  const tl = compile(song);
  const stars = new Starfield(root.querySelector<HTMLElement>('.stars')!, hash(`${song.id}:stars`));
  const sky = new Sky(root.querySelector<SVGSVGElement>('.sky')!, tl);
  const clock = new Clock(song.audio, tl.duration, (reason) => {
    note.textContent = reason;
    note.hidden = false;
    glow.detach();
    refresh();
  });

  /** Web Audio harus dinyalakan dari aksi user, jadi dipanggil di handler klik/tombol. */
  const wireGlow = () => {
    if (clock.usingAudio && clock.audio) glow.attachAudio(clock.audio);
  };

  const toggle = () => {
    if (!clock.playing) {
      if (clock.now() >= clock.duration - 0.05) clock.seek(0);
      wireGlow();
    }
    clock.toggle();
    refresh();
  };

  const onKey = (e: KeyboardEvent) => {
    switch (e.code) {
      case 'Space':
        e.preventDefault();
        if (!e.repeat) toggle();
        break;
      case 'ArrowRight':
        clock.seek(clock.now() + 5);
        refresh();
        break;
      case 'ArrowLeft':
        clock.seek(clock.now() - 5);
        refresh();
        break;
      case 'Escape':
        // Di mode layar penuh, ESC dipakai browser untuk keluar fullscreen dulu.
        // isFullscreen() juga mengecek versi webkit (Safari).
        if (!isFullscreen()) location.hash = '#/';
        break;
    }
  };

  // Kontrol muncul saat mouse bergerak / layar disentuh, hilang sendiri saat lagu berjalan.
  let hideTimer = 0;
  const onMove = () => {
    player.classList.add('ui-on');
    window.clearTimeout(hideTimer);
    hideTimer = window.setTimeout(() => player.classList.remove('ui-on'), 2600);
  };

  // Ketuk / klik area kosong: play / pause.
  const onScreenDown = (e: PointerEvent) => {
    onMove();
    if (e.button !== 0) return;
    if ((e.target as Element).closest('.bar, .back, .note')) return;
    toggle();
  };

  playBtn.onclick = (e) => {
    (e.currentTarget as HTMLElement).blur();
    toggle();
  };
  progress.onclick = (e) => {
    const r = progress.getBoundingClientRect();
    clock.seek(((e.clientX - r.left) / r.width) * clock.duration);
    refresh();
  };
  window.addEventListener('keydown', onKey);
  window.addEventListener('pointermove', onMove);
  player.addEventListener('pointerdown', onScreenDown);

  let raf = 0;
  // Teks hanya ditulis ulang kalau isinya berubah (lebih ringan daripada tiap frame).
  const setText = (el: HTMLElement, text: string) => {
    if (el.textContent !== text) el.textContent = text;
  };
  let wasPlaying: boolean | null = null;
  let lastFill = '';
  // Tanpa polling saat pause. Seek, metadata, dan kontrol audio bisa membangunkan loop.
  function refresh() {
    if (!raf) raf = requestAnimationFrame(loop);
  }
  function loop() {
    raf = 0;
    clock.tick();
    const now = clock.now();
    const s = stateAt(tl, now);
    sky.update(s.line, s.word);

    const playing = clock.playing;
    if (playing !== wasPlaying) {
      wasPlaying = playing;
      glow.setPlaying(playing);
      watchPerf(playing);
      player.classList.toggle('paused', !playing);
      setText(playBtn, playing ? '❚❚' : '▶');
    }
    // Not selalu hilang saat lagu selesai, walaupun `end` jedanya lebih dari panjang lagu.
    instNote.classList.toggle('show', s.inst && now < clock.duration - 0.05);
    // Mulai fade saat mendekati vokal agar judul dan lirik tidak bertumpuk.
    const first = tl.lines[0]?.start ?? 0;
    intro.classList.toggle('show', !s.inst && s.line === -1 && now < first - (playing ? Math.min(0.55, first / 2) : 0));
    setText(timeEl, formatTime(now));
    setText(durEl, formatTime(clock.duration));
    // scaleX tidak memicu hitung ulang layout, beda dengan mengubah width.
    // Ditulis hanya kalau berubah (saat pause nilainya tetap, jadi tidak ada hitung ulang style).
    const fillValue = `scaleX(${Math.min(1, now / clock.duration).toFixed(4)})`;
    if (fillValue !== lastFill) {
      lastFill = fillValue;
      fill.style.transform = fillValue;
    }
    if (playing) refresh();
  }
  const mediaEvents = ['durationchange', 'seeked', 'play', 'pause', 'ended'];
  for (const name of mediaEvents) clock.audio?.addEventListener(name, refresh);
  refresh();

  return () => {
    for (const name of mediaEvents) clock.audio?.removeEventListener(name, refresh);
    cancelAnimationFrame(raf);
    watchPerf(false);
    window.clearTimeout(hideTimer);
    window.removeEventListener('keydown', onKey);
    window.removeEventListener('pointermove', onMove);
    unbindFs();
    sky.destroy();
    stars.destroy();
    clock.destroy();
    glow.setPlaying(false);
    glow.detach();
  };
}
