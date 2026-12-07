# KOL Pulse — Python Scraper, Auth (1 Akun = 3 Device) & 3-Month Retention Worker

Service Python (FastAPI + SQLite WAL + Background Retention Worker) untuk:
1. **Scraping Sosial Media (TikTok & Instagram)** dengan penanganan transparan saat Meta/IG menyembunyikan likes/shares/saves (`null` / `hidden_metrics`, mendukung **Instagram Graph API** resmi, **Apify Token**, dan **Verifikasi Manual**).
2. **Folder per Campaign Terisolasi** (`campaign_folders` + deduplikasi URL unik agar 1 link tidak pernah double).
3. **Auth 1 Akun Maksimal 3 Device + Online Monitor** (3 device aktif bersamaan tanpa saling melempar sesi, status `is_online` + filter `?online_only=true`, serta konfirmasi `409 MAX_DEVICES_REACHED` saat login device ke-4).
4. **Worker Retensi 3 Bulan (90 Hari)** yang otomatis membersihkan folder campaign kedaluwarsa.

## Setup & Jalankan

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m pytest -v
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

## Menghubungkan ke Web Vercel via Cloudflare Tunnel
```powershell
.\run_tunnel.ps1
```
Salin URL `https://*.trycloudflare.com` yang muncul ke kolom **URL Backend / Tunnel** di web KOL Pulse.
