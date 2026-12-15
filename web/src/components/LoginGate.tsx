import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  KeyRound,
  Lock,
  Server,
  Shield,
  Smartphone,
} from "lucide-react";
import { useState, type FormEvent } from "react";
import {
  backendHealthDetails,
  backendLogin,
  isLocalBrowserHost,
  isLoopbackUrl,
  resolveDefaultBackendUrl,
  type BackendAuthSession,
  type BackendDeviceInfo,
} from "../platform/backendClient";

interface LoginGateProps {
  initialNotice?: string | null;
  onAuthenticated: (session: BackendAuthSession) => void;
}

const BACKEND_URL_STORAGE_KEY = "kol_pulse_backend_url_v1";

function loadInitialBackendUrl(): string {
  const defaultUrl = resolveDefaultBackendUrl();
  try {
    const saved = localStorage.getItem(BACKEND_URL_STORAGE_KEY)?.trim();
    if (saved) {
      if (!isLocalBrowserHost() && isLoopbackUrl(saved)) {
        localStorage.removeItem(BACKEND_URL_STORAGE_KEY);
      } else {
        return saved;
      }
    }
  } catch {
    // Ignore storage unavailability
  }
  return defaultUrl;
}

export function LoginGate({ initialNotice, onAuthenticated }: LoginGateProps) {
  const [baseUrl, setBaseUrl] = useState(() => loadInitialBackendUrl());
  const [showServerConfig, setShowServerConfig] = useState(false);

  const handleBaseUrlChange = (nextUrl: string) => {
    setBaseUrl(nextUrl);
    try {
      if (nextUrl.trim()) {
        localStorage.setItem(BACKEND_URL_STORAGE_KEY, nextUrl.trim());
      } else {
        localStorage.removeItem(BACKEND_URL_STORAGE_KEY);
      }
    } catch {
      // Ignore storage unavailability
    }
  };
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [deviceName, setDeviceName] = useState(() => {
    if (typeof navigator === "undefined") return "Web Browser";
    return /iPhone|iPad/i.test(navigator.userAgent)
      ? "iOS Safari"
      : /Android/i.test(navigator.userAgent)
        ? "Android Device"
        : "Windows / Desktop Browser";
  });
  const [conflictDevices, setConflictDevices] = useState<BackendDeviceInfo[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(initialNotice ?? null);

  const handleCheckServer = async () => {
    setErrorMsg(null);
    setStatusMsg(null);
    setBusy(true);
    try {
      const info = await backendHealthDetails(baseUrl);
      if (!info.ok) {
        setErrorMsg("Server Backend merespons dengan status error.");
      } else if (info.serverless && info.supabase_configured === false) {
        setErrorMsg(
          "Server Cloud Vercel aktif, tetapi Environment Variables Supabase belum diisi di Vercel (SUPABASE_URL, SUPABASE_SECRET_KEY, KOL_SECRET_KEY, APIFY_API_TOKEN)."
        );
      } else {
        setStatusMsg(`Server Backend siap (${baseUrl || "Same-Origin Cloud"}).`);
      }
    } catch {
      setErrorMsg(
        isLoopbackUrl(baseUrl)
          ? `Tidak dapat menjangkau ${baseUrl}. Gunakan Server Cloud (${resolveDefaultBackendUrl()}) atau pastikan backend lokal aktif.`
          : `Tidak dapat menjangkau server ${baseUrl}. Periksa koneksi internet Anda lalu coba lagi.`
      );
    } finally {
      setBusy(false);
    }
  };

  const submitLogin = async (replaceDeviceId?: string) => {
    setErrorMsg(null);
    setStatusMsg(null);
    if (!email.trim() || !password) {
      setErrorMsg("Masukkan email dan password akun terlebih dahulu.");
      return;
    }
    setBusy(true);
    try {
      const res = await backendLogin(baseUrl, email, password, deviceName, replaceDeviceId);
      if ("kind" in res && res.kind === "max_devices") {
        setConflictDevices(res.activeDevices);
        setErrorMsg(res.message);
      } else {
        setConflictDevices(null);
        onAuthenticated(res as BackendAuthSession);
      }
    } catch (err) {
      if (err instanceof TypeError) {
        setErrorMsg(
          isLoopbackUrl(baseUrl) && !isLocalBrowserHost()
            ? `Alamat backend masih mengarah ke ${baseUrl} (lokal). Klik "Atur Server Backend" lalu reset ke server cloud.`
            : `Koneksi ke ${baseUrl} gagal / jaringan terputus. Periksa koneksi internet Anda lalu coba lagi.`
        );
      } else {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : "Gagal menghubungi server login. Periksa koneksi Backend."
        );
      }
    } finally {
      setBusy(false);
    }
  };

  const handleFormSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submitLogin();
  };

  return (
    <div className="flex min-h-screen flex-col justify-center bg-slate-950 px-4 py-10 text-slate-900">
      <div className="mx-auto w-full max-w-md space-y-5">
        <div className="text-center text-white">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-sky-500/15 text-sky-400 ring-1 ring-sky-400/30">
            <BarChart3 className="h-6 w-6" />
          </div>
          <h1 className="mt-3 text-2xl font-bold tracking-tight">KOL Pulse</h1>
          <p className="mt-1 text-xs text-slate-400">
            Masuk terlebih dahulu untuk mengakses Dashboard Campaign, Auto-Scraper & Report
          </p>
        </div>

        <form
          onSubmit={handleFormSubmit}
          className="space-y-4 rounded-2xl border border-slate-800 bg-white p-6 shadow-xl"
        >
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <Lock className="h-4 w-4 text-slate-700" />
              <h2 className="text-sm font-semibold text-slate-900">Masuk ke KOL Pulse</h2>
            </div>
            <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-[10px] font-semibold text-slate-600">
              <Shield className="h-3 w-3 text-emerald-600" />
              Maks. 3 Device / Akun
            </span>
          </div>

          <label className="block text-xs">
            <span className="font-medium text-slate-700">Email</span>
            <input
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="nama@perusahaan.com"
              className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-base text-slate-900 focus:border-slate-900 focus:bg-white focus:outline-none sm:text-xs"
            />
          </label>

          <label className="block text-xs">
            <span className="font-medium text-slate-700">Password</span>
            <input
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Masukkan password akun"
              className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-base text-slate-900 focus:border-slate-900 focus:bg-white focus:outline-none sm:text-xs"
            />
          </label>

          <label className="block text-xs">
            <span className="font-medium text-slate-700">Nama Perangkat Ini</span>
            <input
              type="text"
              value={deviceName}
              onChange={(e) => setDeviceName(e.target.value)}
              placeholder="Contoh: Laptop Kantor / HP Admin"
              className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 bg-slate-50 px-3 text-base text-slate-900 focus:border-slate-900 focus:bg-white focus:outline-none sm:min-h-[40px] sm:text-xs"
            />
          </label>

          <div className="pt-1">
            <button
              type="submit"
              disabled={busy}
              className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white transition hover:bg-slate-800 disabled:opacity-50"
            >
              <KeyRound className="h-4 w-4" />
              {busy ? "Memverifikasi Akun..." : "Login & Masuk Dashboard"}
            </button>
          </div>

          {conflictDevices && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
              <p className="font-semibold">
                Akun sudah aktif di 3 perangkat. Pilih perangkat lama untuk diganti agar device lain
                tidak terpental acak:
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                {conflictDevices.map((d) => (
                  <button
                    key={d.device_id}
                    type="button"
                    disabled={busy}
                    onClick={() => void submitLogin(d.device_id)}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3 font-medium text-amber-900 hover:bg-amber-100"
                  >
                    <Smartphone className="h-3.5 w-3.5" />
                    Ganti {d.device_name}
                  </button>
                ))}
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}
          {statusMsg && (
            <div className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
              <span>{statusMsg}</span>
            </div>
          )}

          <div className="border-t border-slate-100 pt-3 text-[11px] text-slate-500">
            <button
              type="button"
              onClick={() => setShowServerConfig((v) => !v)}
              className="inline-flex items-center gap-1.5 font-medium text-slate-600 hover:text-slate-900"
            >
              <Server className="h-3.5 w-3.5" />
              {showServerConfig ? "Sembunyikan Alamat Server Backend" : "Atur Server Backend / Tunnel"}
            </button>

            {showServerConfig && (
              <div className="mt-2.5 flex flex-col gap-2 sm:flex-row">
                <input
                  type="url"
                  value={baseUrl}
                  onChange={(e) => handleBaseUrlChange(e.target.value)}
                  placeholder="https://koltool-pi.vercel.app"
                  className="min-h-[38px] flex-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs text-slate-900"
                />
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleCheckServer()}
                    className="min-h-[38px] rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Cek Server
                  </button>
                  {baseUrl !== resolveDefaultBackendUrl() && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleBaseUrlChange(resolveDefaultBackendUrl())}
                      className="min-h-[38px] rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                    >
                      Reset
                    </button>
                  )}
                </div>
              </div>
            )}
            <p className="mt-2 text-[11px] text-slate-400">
              Pendaftaran publik ditutup. Akun Agency baru dibuat langsung dari dalam Panel Superadmin.
            </p>
          </div>
        </form>
      </div>
    </div>
  );
}
