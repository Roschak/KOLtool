param(
    [int]$Port = 8000,
    [string]$CorsOrigins = "http://localhost:5173,https://*.vercel.app"
)

$ErrorActionPreference = "Stop"
$BackendDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$PythonExe = Join-Path $BackendDir ".venv\Scripts\python.exe"

if (-not (Test-Path $PythonExe)) {
    Write-Error "Virtualenv tidak ditemukan di $PythonExe. Jalankan setup dulu sesuai backend/README.md."
    exit 1
}

$env:KOL_CORS_ORIGINS = $CorsOrigins
if (-not $env:KOL_SECRET_KEY) {
    $env:KOL_SECRET_KEY = [Convert]::ToBase64String((1..32 | ForEach-Object { Get-Random -Maximum 256 }))
}

Write-Host "Menjalankan KOL Pulse Python Backend di http://127.0.0.1:$Port ..." -ForegroundColor Cyan
Start-Process -FilePath $PythonExe -ArgumentList "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", "$Port" -WorkingDirectory $BackendDir -NoNewWindow

if (Get-Command cloudflared -ErrorAction SilentlyContinue) {
    Write-Host "Cloudflare Tunnel (cloudflared) terdeteksi. Membuka tunnel HTTPS..." -ForegroundColor Green
    cloudflared tunnel --url "http://127.0.0.1:$Port"
} else {
    Write-Host "cloudflared belum terpasang. Backend berjalan lokal di http://127.0.0.1:$Port" -ForegroundColor Yellow
    Write-Host "Install cloudflared lalu jalankan: cloudflared tunnel --url http://127.0.0.1:$Port"
}
