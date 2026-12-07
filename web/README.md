# KOL Pulse — KOL Campaign Analytics & Reporting System

Aplikasi web **cepat dan ringan** untuk mengolah data hasil posting KOL (Excel/CSV) menjadi dashboard performa, analisis otomatis, dan laporan siap kirim ke client — dirancang untuk **Web**, siap deploy ke **Vercel**, serta siap dibungkus ke **iOS** (prioritas pertama), **Android**, dan **Windows**.

---

## Cara Pemakaian (User Guide)

1. **Upload Data (`Import Data`)**
   - Klik tab **Import Data** dan tarik/pilih file `.xlsx`, `.xls`, atau `.csv`.
   - Jika menggunakan workbook multi-sheet format campaign (`Final Report` / `Weekly Report`, `Monitoring Brief`, `Summary Phase`, dan `Mandatory`), sistem otomatis membaca dan menggabungkan sheet tersebut.
   - Jika menggunakan spreadsheet/CSV format custom, pilih sheet lalu sesuaikan pemetaan kolom di **Pemetaan Kolom Fleksibel** dan klik **Proses & Terapkan Data**.
2. **Analisis Dashboard (`Overview`)**
   - Pantau **Total KOL Live**, **Konten Published**, **Total Views**, **Organic vs Boosted Views**, **Impressions**, **Reach**, **Total Engagement**, **CPV/CPE**, **Best & Lowest Content**, grafik Platform/Tier/Phase/Persona, serta **Automated Insights & Recommendations**.
   - Gunakan filter pencarian, Platform, Tier, Persona, atau Phase di bagian atas untuk menyaring metrik secara instan.
3. **Evaluasi KOL & Konten (`KOL Performance` & `Content`)**
   - Di **KOL Performance**, urutkan ranking KOL berdasarkan Views, Engagement, ER%, atau Avg Views; klik baris KOL untuk melihat rincian postingan Utama & Mirroring.
   - Di **Content**, cek metrik tiap konten (Views, Likes, Comment, Share, Save, ER%, CPV) dan buka link postingan langsung.
4. **Target KPI & Export (`KPI & Export`)**
   - Sesuaikan nama brand, produk, periode, budget, serta target KOL, Deliverables, Views, dan Engagement.
   - Export laporan akhir dalam format **Excel (`.xlsx` 44 kolom + summary)**, **PowerPoint (`.pptx` 5 slide executive deck)**, **PDF (`.pdf`)**, **CSV (`.csv`)**, atau **Cetak Halaman**.
5. **Panduan di Dalam Aplikasi (`Panduan`)**
   - Tersedia langsung di menu **Panduan Pemakaian** (sidebar desktop) atau tombol **Panduan** di header mobile/iOS.

---

## Cara Deploy ke Vercel

Konfigurasi Vercel sudah tersedia di `web/vercel.json`.

### Opsi A — Via Vercel Dashboard (GitHub / GitLab / Bitbucket)
1. Push repository ke Git provider Anda.
2. Buka **Vercel → Add New → Project** dan pilih repository tersebut.
3. Pada **Project Settings → General → Root Directory**, isi: `web`
4. Pastikan pengaturan build:
   - **Framework Preset**: `Vite`
   - **Build Command**: `npm run build`
   - **Output Directory**: `dist`
5. Klik **Deploy**.

### Opsi B — Via Vercel CLI
```bash
cd web
npx vercel
# Untuk production deploy:
npx vercel --prod
```

---

## Perintah Development & Audit

```bash
npm install         # Install dependencies
npm run dev         # Jalankan dev server lokal
npm run typecheck   # Audit TypeScript strict mode
npm run test        # Jalankan unit, benchmark, & integration tests
npm run build       # Build production bundle (dist/)
npm run audit:all   # Jalankan typecheck + test + build sekaligus
```

---

## Roadmap Packaging iOS, Android & Windows (Tahap Lanjutan)

1. **iOS (Prioritas Utama)**:
   - Bisa langsung dipakai lewat **Safari iOS → Share → Add to Home Screen** (sudah mendukung `viewport-fit=cover` & safe-area).
   - Untuk build app iOS native (`.ipa` / TestFlight):
     `npm run build && npm i @capacitor/core @capacitor/cli @capacitor/ios && npx cap add ios && npx cap sync ios`
2. **Android (`.apk` / Play Store)**:
   - `npm i @capacitor/android && npx cap add android && npx cap sync android`
3. **Windows (Desktop App)**:
   - Install langsung via browser Edge/Chrome (**Install App** / PWA), atau bungkus `dist/` dengan **Tauri** / **Electron**.
