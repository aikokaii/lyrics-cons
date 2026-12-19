export interface LyricLine {
  /** Satu baris lirik. Kata dipisah spasi; tiap kata jadi satu bintang. */
  text: string;
  /** Detik saat tiap kata mulai dinyanyikan. Jumlahnya harus sama dengan jumlah kata. */
  times: number[];
  /** Opsional: detik saat rasi baris ini menghilang. Kalau kosong, dihitung otomatis. */
  end?: number;
}

/**
 * Jeda instrumen (bagian lagu tanpa lirik): not ♪ muncul di tengah layar, terombang-ambing pelan.
 * Ditaruh di `lines` di antara baris lirik. Jumlah jeda bebas, satu entri untuk tiap bagian instrumen.
 */
export interface Instrumental {
  /** Detik saat not muncul. */
  start: number;
  /** Detik saat not hilang. Kosongkan kalau instrumennya sampai lagu habis. */
  end?: number;
}

export interface Song {
  /** Dipakai di URL (#/song/<id>) dan sebagai seed posisi bintang. */
  id: string;
  title: string;
  artist: string;
  /** Path file audio di folder public/, mis. "/audio/lagu-1.mp3". Boleh kosong. */
  audio?: string;
  /** Durasi dalam detik untuk menu, supaya tidak perlu memuat semua MP3. */
  duration?: number;
  /** Warna glow utama (garis tepi). */
  accent: string;
  /** Warna glow kedua (pendaran ke dalam). */
  accent2?: string;
  /** Baris lirik dan jeda instrumen, urut sesuai waktu. */
  lines: (LyricLine | Instrumental)[];
}
