# Konstelasi

Setiap kata yang dinyanyikan menyalakan satu bintang. Garis antarbintang membentuk rasi baru untuk setiap baris lirik, sementara cahaya di tepi layar berdenyut mengikuti bass.

[Mulai](#menjalankan-proyek) · [Daftar lagu](#daftar-lagu) · [Tambah lagu](#menambah-lagu) · [Timing per kata](#timing-per-kata) · [Efek cahaya](#gelombang-cahaya)

![Rasi lirik Lovebomb dengan kata aktif dan gelombang cahaya ungu di tepi layar](docs/lovebomb.png)

Konstelasi menggunakan TypeScript dan Vite. SVG menggambar rasi lirik, sedangkan data dari Web Audio API menggerakkan gelombang cahaya di Canvas.

## Menjalankan proyek

Siapkan npm dan Node.js (versi 20.x mulai 20.19.0, atau 22.12.0 ke atas). Jalankan dari folder proyek.

```bash
npm install
npm run dev
```

Buka alamat **Local** yang muncul di terminal, biasanya [localhost:5173](http://localhost:5173/). Pilih lagu, lalu tekan **Spasi** atau ketuk layar untuk mulai memutar.

Untuk mencoba di HP, jalankan `npm run dev -- --host`. Hubungkan HP dan komputer ke Wi-Fi yang sama, lalu buka alamat **Network** dari terminal di browser HP.

## Kontrol

| Aksi | Keyboard | Mouse atau layar sentuh |
| --- | --- | --- |
| Buka lagu | Tab lalu Enter | Pilih kartu lagu |
| Putar atau jeda | Spasi | Ketuk area lirik atau tombol putar |
| Pindah posisi | ← atau → untuk mundur atau maju 5 detik | Pilih posisi di bilah waktu |
| Layar penuh | F | Pilih ikon layar penuh |
| Kembali ke daftar lagu | Esc setelah keluar dari layar penuh | Pilih **← Menu** |

Di menu, **Enter** membuka lagu pertama jika belum ada elemen yang dipilih. Jika layar penuh tidak tersedia di Safari pada iPhone, pilih **Bagikan → Tambahkan ke Layar Utama**, lalu buka Konstelasi dari ikon tersebut.

## Daftar lagu

Pilih judul untuk membuka file lirik dan timing. Durasi mengikuti potongan audio di [public/audio/](public/audio/).

| Lagu | Artis | Durasi |
| --- | --- | ---: |
| [Eleven Eleven](src/songs/lagu-1.ts) | Conan Gray | 1:01 |
| [About You](src/songs/lagu-2.ts) | The 1975 | 2:37 |
| [The Shining](src/songs/lagu-3.ts) | The Neighbourhood | 1:20 |
| [December (again)](src/songs/lagu-4.ts) | Neck Deep | 1:41 |
| [Merry Christmas, Please Don't Call](src/songs/lagu-5.ts) | Bleachers | 1:48 |
| [Lovebomb](src/songs/lagu-6.ts) | The Neighbourhood | 1:31 |

## Menambah lagu

### 1. Simpan audio

Taruh MP3 di `public/audio/lagu-7.mp3`. Di data lagu, gunakan path `/audio/lagu-7.mp3` tanpa awalan `public`.

### 2. Buat file lagu

Buat `src/songs/lagu-7.ts` dengan contoh berikut. Sesuaikan judul, artis, durasi, warna, dan lirik dengan rekaman yang dipakai.

```ts
import type { Song } from '../types';

export const lagu7: Song = {
  id: 'lagu-7',
  title: 'Lampu Kota',
  artist: 'Nama Artis',
  audio: '/audio/lagu-7.mp3',
  duration: 18,
  accent: '#c654b3',
  accent2: '#7864b5',
  lines: [
    { text: 'Lampu kota mulai redup', times: [4.2, 4.65, 5.1, 5.72], end: 7.2 },
    { start: 7.2, end: 10 },
    { text: 'Kita pulang pelan-pelan', times: [10, 10.6, 11.4] },
    { start: 14 },
  ],
};
```

Gunakan `id` unik untuk URL dan susunan bintang. `duration` bersifat opsional. Masukkan durasi dalam detik agar menu bisa menampilkan `menit:detik` tanpa memuat semua MP3. Pemutar membaca durasi dari audio. Lihat [tipe Song](src/types.ts) untuk rincian tiap properti.

### 3. Daftarkan di menu

Di [src/songs/index.ts](src/songs/index.ts), tambahkan satu impor dan perbarui array `songs` yang sudah ada. Pertahankan impor lagu sebelumnya. Urutan di `songs` menentukan urutan kartu.

```ts
import { lagu7 } from './lagu-7';

export const songs: Song[] = [lagu1, lagu2, lagu3, lagu4, lagu5, lagu6, lagu7];
```

Buka kartu lagu baru atau tambahkan `#/song/lagu-7` ke alamat aplikasi. Jika MP3 belum tersedia, hapus sementara properti `audio` untuk mencoba animasi dengan jam virtual.

## Timing per kata

**Isi satu angka untuk setiap kata.** Setiap angka di `times` adalah detik saat kata mulai dinyanyikan, dihitung dari awal file audio. Gunakan titik desimal. Misalnya, 1 menit 3,5 detik ditulis `63.5`.

| Kata | Lampu | kota | mulai | redup |
| --- | ---: | ---: | ---: | ---: |
| Mulai (detik) | 4.2 | 4.65 | 5.1 | 5.72 |

- Gunakan **spasi** untuk memisahkan kata. `pelan-pelan` dan `don't` masing-masing dihitung satu kata.
- Isi `times` dari kecil ke besar. Jika jumlah kata dan angka berbeda, cek peringatan di konsol browser. Aplikasi mengisi waktu yang kurang dengan perkiraan dan mengabaikan angka berlebih.
- Isi `end` untuk menentukan kapan rasi mulai memudar. Jika kosong, aplikasi memilih 0,25 detik sebelum baris atau jeda berikutnya, dengan batas 0,3–3 detik setelah kata terakhir mulai dinyanyikan.
- Tandai **jeda instrumen** dengan `{ start: 7.2, end: 10 }`. Not ♪ muncul dari detik 7,2 hingga 10. Untuk outro, cukup tulis `{ start: 14 }` agar not tampil hingga lagu selesai.

Jika dua baris bersambung sangat cepat, samakan `end` baris pertama dengan waktu kata pertama di baris berikutnya. Contohnya ada di [Lovebomb](src/songs/lagu-6.ts) pada detik 35,61. Aturan waktu otomatis ada di [src/timeline.ts](src/timeline.ts).

## Gelombang cahaya

Atur warna utama dengan `accent` di file lagu. Tambahkan `accent2` untuk gradasi dua warna. Volume mengatur cahaya dasar, sedangkan hentakan bass mendorong puncak gelombang ke arah tengah layar. Lembahnya tetap tipis.

Untuk mengubah efek di semua lagu, edit [src/glow.ts](src/glow.ts).

| Pengaturan | Fungsi |
| --- | --- |
| `WAVE_COUNT` | Jumlah puncak di sepanjang keliling layar |
| `BEAT_DEPTH` | Seberapa jauh puncak mengembang saat bass masuk |
| `BEAT_RISE` dan `BEAT_STEP` | Batas kenaikan denyut per detik dan per frame |
| `FADE_DIST` dan `FADE_POWER` | Jarak dan laju redup cahaya menuju tengah layar |

Untuk memperkuat hentakan sambil menjaga gerak tetap halus, naikkan `BEAT_DEPTH` sedikit demi sedikit. Bandingkan bagian lagu yang sama setelah setiap perubahan.

## Rasi dan animasi

| Bagian | File dan pengaturan |
| --- | --- |
| Ikon rasi di menu dan intro | [motifs.ts](src/motifs.ts) memuat pola tiap lagu. Lagu tanpa pola khusus mendapat ikon otomatis. |
| Rasi lirik | [constellation.ts](src/constellation.ts) mengatur sebaran lewat `layout()`, ukuran kata lewat `measure()`, dan durasi transisi lewat `revealMs()`. |
| Bintang latar dan bintang jatuh | [starfield.ts](src/starfield.ts) menggambar latar. [style.css](src/style.css) mengatur gerak, warna teks, dan tata letak. |
| Pemutaran | [player.ts](src/player.ts) menghubungkan kontrol dengan [clock.ts](src/clock.ts) dan memperbarui lirik sesuai posisi audio. |

Bentuk hati **Lovebomb** hanya muncul di menu dan intro. Saat lirik muncul, setiap baris mendapat pola acak yang tetap sama saat diputar ulang pada ukuran layar yang sama.

Saat layar diputar, aplikasi menghitung ulang posisi bintang. [Mode ringan](src/perf.ts) membatasi animasi cahaya hingga 30 fps pada perangkat sentuh dan saat performa turun. Saat lagu dijeda, cahaya mereda lalu berhenti bergerak. Preferensi **Kurangi Gerakan** menonaktifkan denyut cahaya dan gerakan bintang.

## Build dan akses offline

```bash
npm run build
npm run preview
```

Perintah pertama memeriksa TypeScript dan membuat folder `dist/`. Perintah kedua menyajikan hasil build untuk pengujian lokal. Untuk publikasi, sajikan isi `dist/` dari root situs agar path seperti `/audio/lagu-1.mp3` sesuai.

[Service worker](public/sw.js) hanya didaftarkan pada build produksi. Untuk mencoba mode offline, buka hasil build melalui localhost atau HTTPS, putar lagu saat masih terhubung, lalu tunggu sampai MP3 selesai tersimpan. Matikan koneksi dan muat ulang halaman untuk menguji lagu tersebut.

Jika rekaman lama masih terdengar setelah mengganti MP3, gunakan nama baru seperti `lagu-7-v2.mp3` dan perbarui `audio` di file lagu. Sesuaikan juga `duration` dan `times` bila potongan audionya berubah.

---

Tampilan lirik terinspirasi oleh Verci dan efek cahaya oleh Lumn.
