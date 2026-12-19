import type { Instrumental, LyricLine, Song } from './types';

export interface TLine {
  words: string[];
  times: number[];
  start: number;
  end: number;
  seed: number;
}

export interface Break {
  start: number;
  end: number;
}

export interface Timeline {
  lines: TLine[];
  /** Jeda instrumen (not di tengah layar). */
  breaks: Break[];
  duration: number;
}

/** Berapa lama rasi bertahan setelah kata terakhir, kalau baris berikutnya belum mulai. */
const HOLD_AFTER_LAST_WORD = 3;
/** Rasi lama mulai menghilang sedikit sebelum baris berikutnya muncul. */
const GAP_BEFORE_NEXT = 0.25;

export function hash(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Mengubah data lagu jadi timeline siap pakai: rapikan timing, hitung kapan tiap baris selesai. */
export function compile(song: Song): Timeline {
  const isBreak = (l: LyricLine | Instrumental): l is Instrumental => !('text' in l);
  const breaks: Break[] = song.lines.filter(isBreak).map((b, i) => {
    // Tanpa `end` = sampai lagu habis.
    if (b.end === undefined) return { start: b.start, end: Infinity };
    if (!(b.end > b.start)) {
      console.warn(`[${song.id}] jeda instrumen ${i + 1}: end harus lebih besar dari start.`);
    }
    return { start: b.start, end: Math.max(b.end, b.start + 0.5) };
  });

  let lastTime = 0;
  // `li` tetap memakai urutan di file lagu, supaya seed (bentuk rasi) tidak berubah saat jeda ditambah.
  const entries = song.lines
    .map((line, li) => ({ line, li }))
    .filter((e): e is { line: LyricLine; li: number } => !isBreak(e.line));
  const lines: TLine[] = entries.map(({ line, li }) => {
    const words = line.text.trim().split(/\s+/).filter(Boolean);
    const times = line.times.slice(0, words.length);
    if (line.times.length !== words.length) {
      console.warn(
        `[${song.id}] baris ${li + 1}: ${words.length} kata tapi ${line.times.length} timing. ` +
          'Timing yang kurang diisi otomatis (+0.4 dtk).',
      );
    }
    while (times.length < words.length) {
      times.push((times.at(-1) ?? lastTime + 1) + 0.4);
    }
    // Paksa urutan naik supaya kata tidak "mundur".
    for (let i = 1; i < times.length; i++) {
      if (times[i] < times[i - 1]) times[i] = times[i - 1];
    }
    lastTime = times.at(-1) ?? lastTime;
    return {
      words,
      times,
      start: times[0] ?? 0,
      end: line.end ?? 0,
      seed: hash(`${song.id}:${li}`),
    };
  });

  lines.forEach((line, i) => {
    if (entries[i].line.end !== undefined) return;
    const last = line.times.at(-1) ?? line.start;
    // Rasi menghilang sebelum baris berikutnya atau jeda instrumen berikutnya, mana yang lebih dulu.
    const nextStart = Math.min(
      lines[i + 1]?.start ?? Infinity,
      ...breaks.filter((b) => b.start > line.start).map((b) => b.start),
    );
    const auto = last + HOLD_AFTER_LAST_WORD;
    line.end = Math.max(last + 0.3, Math.min(auto, nextStart - GAP_BEFORE_NEXT));
  });

  // Durasi ini hanya dipakai kalau tidak ada file audio (jam virtual). Jeda tanpa `end` diberi 8 dtk.
  const duration =
    Math.max(lines.at(-1)?.end ?? 0, ...breaks.map((b) => (Number.isFinite(b.end) ? b.end : b.start + 8))) + 1;
  return { lines, breaks, duration };
}

export interface LyricState {
  /** Indeks baris yang tampil, -1 kalau tidak ada. */
  line: number;
  /** Indeks kata terakhir yang sudah dinyanyikan di baris itu, -1 kalau belum ada. */
  word: number;
  /** true kalau sedang di jeda instrumen. */
  inst: boolean;
}

export function stateAt(tl: Timeline, now: number): LyricState {
  const inst = tl.breaks.some((b) => now >= b.start && now < b.end);
  for (let li = 0; li < tl.lines.length; li++) {
    const line = tl.lines[li];
    if (now >= line.start && now < line.end) {
      let word = -1;
      for (let wi = 0; wi < line.times.length; wi++) {
        if (line.times[wi] <= now) word = wi;
        else break;
      }
      return { line: li, word, inst };
    }
  }
  return { line: -1, word: -1, inst };
}
