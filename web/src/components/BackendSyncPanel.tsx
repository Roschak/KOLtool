import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  KeyRound,
  LogOut,
  RefreshCw,
  Server,
  ShieldCheck,
  Smartphone,
} from "lucide-react";
import { useEffect, useState } from "react";
import type { RawDeliverableInput } from "../core/types";
import {
  backendAdminCreateUser,
  backendAdminInitSupabaseBucket,
  backendAdminListUsers,
  backendAdminResetUserPassword,
  backendChangeOwnPassword,
  backendFetchDevices,
  backendHealthCheck,
  backendHeartbeat,
  backendLogin,
  backendLogout,
  backendScrapeUrls,
  loadSavedBackendSession,
  saveBackendSession,
  type BackendAuthSession,
  type BackendDeviceInfo,
  type BackendUserSummary,
} from "../platform/backendClient";

interface BackendSyncPanelProps {
  activeFolderName: string;
  onScrapedItems: (
    items: RawDeliverableInput[],
    sourceLabel: string
  ) => { addedCount: number; dedupSkipped: number };
}

export function BackendSyncPanel({
  activeFolderName,
  onScrapedItems,
}: BackendSyncPanelProps) {
  const [session, setSession] = useState<BackendAuthSession | null>(() =>
    loadSavedBackendSession()
  );
  const [baseUrl, setBaseUrl] = useState(
    () =>
      loadSavedBackendSession()?.baseUrl ??
      (import.meta.env.VITE_BACKEND_URL || "http://127.0.0.1:8000")
  );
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
  const [onlyOnlineDevices, setOnlyOnlineDevices] = useState(true);
  const [visibleDevices, setVisibleDevices] = useState<BackendDeviceInfo[]>(
    () => loadSavedBackendSession()?.activeDevices ?? []
  );
  const [conflictDevices, setConflictDevices] = useState<BackendDeviceInfo[] | null>(null);
  const [urlsText, setUrlsText] = useState("");
  const [apifyToken, setApifyToken] = useState("");
  const [igToken, setIgToken] = useState("");
  const [newUserEmail, setNewUserEmail] = useState("");
  const [newUserPass, setNewUserPass] = useState("");
  const [currentOwnPass, setCurrentOwnPass] = useState("");
  const [newOwnPass, setNewOwnPass] = useState("");
  const [revokeOthersOnPassChange, setRevokeOthersOnPassChange] = useState(true);
  const [adminUsers, setAdminUsers] = useState<BackendUserSummary[]>([]);
  const [resetTargetId, setResetTargetId] = useState<string | null>(null);
  const [resetTargetPass, setResetTargetPass] = useState("");
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const refreshDevices = async (activeSession: BackendAuthSession, onlineOnly: boolean) => {
    try {
      const info = await backendFetchDevices(activeSession, onlineOnly);
      setVisibleDevices(info.devices);
      const updated: BackendAuthSession = {
        ...activeSession,
        maxDevices: info.maxDevices,
        connectedCount: info.connectedCount,
        onlineCount: info.onlineCount,
      };
      setSession(updated);
      saveBackendSession(updated);
    } catch {
      // Ignore transient offline refresh errors
    }
  };

  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    void refreshDevices(session, onlyOnlineDevices);

    const timer = window.setInterval(() => {
      if (cancelled) return;
      void backendHeartbeat(session)
        .then((info) => {
          if (cancelled) return;
          setVisibleDevices(
            onlyOnlineDevices ? info.devices.filter((d) => d.is_online) : info.devices
          );
          setSession((prev) =>
            prev
              ? {
                  ...prev,
                  maxDevices: info.maxDevices,
                  connectedCount: info.connectedCount,
                  onlineCount: info.onlineCount,
                }
              : prev
          );
        })
        .catch(() => {});
    }, 60_000);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [session?.token, onlyOnlineDevices]);

  const refreshAdminUsers = async (activeSession: BackendAuthSession) => {
    if (activeSession.role !== "superadmin") {
      setAdminUsers([]);
      return;
    }
    try {
      const users = await backendAdminListUsers(activeSession);
      setAdminUsers(users);
    } catch {
      // Ignore transient refresh errors
    }
  };

  useEffect(() => {
    if (session?.role === "superadmin") {
      void refreshAdminUsers(session);
    } else {
      setAdminUsers([]);
    }
  }, [session?.token, session?.role]);

  const handleCheckServer = async () => {
    setErrorMsg(null);
    setStatusMsg(null);
    setBusy(true);
    try {
      const ok = await backendHealthCheck(baseUrl);
      setStatusMsg(
        ok
          ? `Terhubung ke Python Backend (${baseUrl}).`
          : "Server merespons dengan status error."
      );
    } catch {
      setErrorMsg(
        `Tidak dapat menjangkau ${baseUrl}. Pastikan backend Python / Cloudflare Tunnel sedang berjalan.`
      );
    } finally {
      setBusy(false);
    }
  };

  const handleAuth = async (replaceDeviceId?: string) => {
    setErrorMsg(null);
    setStatusMsg(null);
    setBusy(true);
    try {
      const res = await backendLogin(baseUrl, email, password, deviceName, replaceDeviceId);
      if ("kind" in res && res.kind === "max_devices") {
        setConflictDevices(res.activeDevices);
        setErrorMsg(res.message);
      } else {
        const nextSession = res as BackendAuthSession;
        setSession(nextSession);
        setVisibleDevices(
          onlyOnlineDevices
            ? nextSession.activeDevices.filter((d) => d.is_online !== false)
            : nextSession.activeDevices
        );
        setConflictDevices(null);
        setStatusMsg(
          `Login berhasil (${nextSession.connectedCount}/${nextSession.maxDevices} device tersambung · ${nextSession.onlineCount} online).`
        );
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Gagal autentikasi.");
    } finally {
      setBusy(false);
    }
  };

  const handleAdminCreateUser = async () => {
    if (!session) return;
    setErrorMsg(null);
    setStatusMsg(null);
    setBusy(true);
    try {
      const created = await backendAdminCreateUser(session, newUserEmail, newUserPass, "agency");
      setNewUserEmail("");
      setNewUserPass("");
      await refreshAdminUsers(session);
      setStatusMsg(`Akun agency baru dibuat: ${created.email} (maks. 3 device).`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Gagal membuat akun.");
    } finally {
      setBusy(false);
    }
  };

  const handleChangeOwnPassword = async () => {
    if (!session) return;
    setErrorMsg(null);
    setStatusMsg(null);
    if (!currentOwnPass || newOwnPass.length < 8) {
      setErrorMsg("Isi password saat ini dan password baru minimal 8 karakter.");
      return;
    }
    setBusy(true);
    try {
      const res = await backendChangeOwnPassword(
        session,
        currentOwnPass,
        newOwnPass,
        revokeOthersOnPassChange
      );
      setCurrentOwnPass("");
      setNewOwnPass("");
      await refreshDevices(session, onlyOnlineDevices);
      setStatusMsg(
        `Password untuk ${res.email} diperbarui.` +
          (res.revoked_other_sessions > 0
            ? ` ${res.revoked_other_sessions} sesi perangkat lain ikut dikeluarkan.`
            : "")
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Gagal mengubah password.");
    } finally {
      setBusy(false);
    }
  };

  const handleAdminResetPassword = async (targetUser: BackendUserSummary) => {
    if (!session) return;
    setErrorMsg(null);
    setStatusMsg(null);
    if (resetTargetPass.length < 8) {
      setErrorMsg("Password baru minimal 8 karakter.");
      return;
    }
    setBusy(true);
    try {
      const res = await backendAdminResetUserPassword(session, targetUser.id, resetTargetPass);
      setResetTargetId(null);
      setResetTargetPass("");
      await refreshAdminUsers(session);
      setStatusMsg(
        `Password akun ${res.email} berhasil di-reset (${res.revoked_sessions} sesi aktif dicabut — user harus login ulang).`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Gagal mereset password.");
    } finally {
      setBusy(false);
    }
  };

  const handleInitBucket = async () => {
    if (!session) return;
    setErrorMsg(null);
    setStatusMsg(null);
    setBusy(true);
    try {
      const res = await backendAdminInitSupabaseBucket(session);
      setStatusMsg(
        res.configured
          ? `Supabase bucket "${res.bucket}": ${res.status}.`
          : (res.message ?? "Supabase belum dikonfigurasi di backend/.env.")
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Gagal memeriksa bucket Supabase.");
    } finally {
      setBusy(false);
    }
  };

  const handleRunScrape = async () => {
    if (!session) return;
    const urls = urlsText
      .split(/\r?\n/)
      .map((u) => u.trim())
      .filter(Boolean);
    if (urls.length === 0) {
      setErrorMsg("Masukkan minimal 1 URL TikTok atau Instagram.");
      return;
    }

    setErrorMsg(null);
    setStatusMsg(null);
    setBusy(true);
    try {
      const { items, duplicatesSkipped } = await backendScrapeUrls(
        session,
        activeFolderName,
        urls,
        { apifyToken, igAccessToken: igToken }
      );
      const merged = onScrapedItems(items, "Python Auto-Scraper");
      const hiddenCount = items.filter(
        (i) => i.metricsStatus === "hidden_metrics" || i.metricsStatus === "partial"
      ).length;
      setStatusMsg(
        `Selesai: ${items.length} URL diproses (${merged.addedCount} masuk folder, ${duplicatesSkipped + merged.dedupSkipped} duplikat dicegah).` +
          (hiddenCount > 0
            ? ` ${hiddenCount} post Instagram berstatus hidden/parsial — bisa dilengkapi di tab Content.`
            : "")
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Scraping gagal.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5">
      <div className="flex flex-col gap-2 border-b border-slate-200 pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-slate-900 text-sky-400">
            <Bot className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Python Auto-Scraper, Tunnel & Auth (1 Akun = 3 Device)
            </h3>
            <p className="text-xs text-slate-500">
              Hubungkan ke Python Backend lokal / Cloudflare Tunnel untuk scraping TikTok & Instagram
              serta pantau perangkat yang tersambung & online.
            </p>
          </div>
        </div>
        {session && (
          <button
            type="button"
            onClick={() =>
              void backendLogout(session).then(() => {
                setSession(null);
                setVisibleDevices([]);
                setStatusMsg("Sesi perangkat ini telah keluar.");
              })
            }
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <LogOut className="h-3.5 w-3.5" />
            Logout Device
          </button>
        )}
      </div>

      {/* Server / Tunnel URL */}
      <div className="mt-4 flex flex-col gap-2 sm:flex-row">
        <div className="relative flex-1">
          <Server className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="url"
            value={baseUrl}
            onChange={(e) => setBaseUrl(e.target.value)}
            placeholder="http://127.0.0.1:8000 atau https://xxx.trycloudflare.com"
            className="min-h-[42px] w-full rounded-lg border border-slate-200 bg-slate-50 pl-9 pr-3 text-xs text-slate-900 focus:border-slate-900 focus:bg-white focus:outline-none"
          />
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleCheckServer()}
          className="min-h-[42px] rounded-lg border border-slate-200 px-4 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          Cek Koneksi Backend
        </button>
      </div>

      {!session ? (
        <div className="mt-4 space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
            <KeyRound className="h-4 w-4 text-slate-600" />
            Login / Daftar Akun (Maksimal 3 Device Aktif Bersamaan)
          </div>
          <div className="grid gap-2.5 sm:grid-cols-3">
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Email agency"
              className="min-h-[40px] rounded-lg border border-slate-200 bg-white px-3 text-xs"
            />
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Password (min. 8 karakter)"
              className="min-h-[40px] rounded-lg border border-slate-200 bg-white px-3 text-xs"
            />
            <input
              type="text"
              value={deviceName}
              onChange={(e) => setDeviceName(e.target.value)}
              placeholder="Nama perangkat"
              className="min-h-[40px] rounded-lg border border-slate-200 bg-white px-3 text-xs"
            />
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleAuth()}
              className="min-h-[40px] rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800"
            >
              Login
            </button>
            <span className="text-[11px] text-slate-500">
              Pembuatan akun baru dikelola oleh Superadmin.
            </span>
          </div>

          {conflictDevices && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
              <p className="font-semibold">
                Akun sudah aktif di 3 perangkat. Pilih perangkat yang ingin diganti:
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                {conflictDevices.map((d) => (
                  <button
                    key={d.device_id}
                    type="button"
                    onClick={() => void handleAuth(d.device_id)}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3 font-medium text-amber-900 hover:bg-amber-100"
                  >
                    <Smartphone className="h-3.5 w-3.5" />
                    Ganti {d.device_name}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="mt-4 space-y-3">
          {/* Active & Online Devices Monitor */}
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-medium text-emerald-900">
                <ShieldCheck className="h-4 w-4 text-emerald-600" />
                <strong>{session.email}</strong> · {session.connectedCount}/{session.maxDevices}{" "}
                device tersambung ({session.onlineCount} online)
              </span>
              <div className="flex items-center gap-2">
                <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-medium text-emerald-900">
                  <input
                    type="checkbox"
                    checked={onlyOnlineDevices}
                    onChange={(e) => setOnlyOnlineDevices(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-emerald-400"
                  />
                  Hanya tampilkan device online
                </label>
                <button
                  type="button"
                  onClick={() => void refreshDevices(session, onlyOnlineDevices)}
                  title="Refresh daftar device"
                  className="inline-flex h-7 w-7 items-center justify-center rounded border border-emerald-300 bg-white text-emerald-800 hover:bg-emerald-100"
                >
                  <RefreshCw className="h-3 w-3" />
                </button>
              </div>
            </div>

            {visibleDevices.length > 0 && (
              <div className="mt-2.5 flex flex-wrap gap-2">
                {visibleDevices.map((d) => (
                  <span
                    key={d.device_id}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-white px-2.5 py-1 text-[11px] text-slate-800"
                  >
                    <span
                      className={`h-2 w-2 rounded-full ${
                        d.is_online !== false ? "bg-emerald-500" : "bg-slate-300"
                      }`}
                    />
                    <strong>{d.device_name}</strong>
                    {d.device_id === session.deviceId && (
                      <span className="text-[10px] text-sky-700">(Perangkat ini)</span>
                    )}
                  </span>
                ))}
              </div>
            )}
          </div>

          <label className="block text-xs">
            <span className="font-medium text-slate-700">
              Daftar URL TikTok / Instagram ke Folder <strong>{activeFolderName}</strong> (1 link
              per baris)
            </span>
            <textarea
              rows={4}
              value={urlsText}
              onChange={(e) => setUrlsText(e.target.value)}
              placeholder={"https://www.tiktok.com/@username/video/...\nhttps://www.instagram.com/reel/..."}
              className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-900 focus:border-slate-900 focus:bg-white focus:outline-none"
            />
          </label>

          <div className="grid gap-2.5 sm:grid-cols-2">
            <label className="text-xs">
              <span className="font-medium text-slate-700">
                Apify API Token (Opsional — untuk IG Views/Shares)
              </span>
              <input
                type="password"
                value={apifyToken}
                onChange={(e) => setApifyToken(e.target.value)}
                placeholder="apify_api_..."
                className="mt-1 min-h-[40px] w-full rounded-lg border border-slate-200 px-3 text-xs"
              />
            </label>
            <label className="text-xs">
              <span className="font-medium text-slate-700">
                IG Graph API Access Token (Opsional — izin kreator)
              </span>
              <input
                type="password"
                value={igToken}
                onChange={(e) => setIgToken(e.target.value)}
                placeholder="EAAB..."
                className="mt-1 min-h-[40px] w-full rounded-lg border border-slate-200 px-3 text-xs"
              />
            </label>
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={() => void handleRunScrape()}
            className="min-h-[44px] rounded-lg bg-slate-900 px-5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
          >
            {busy ? "Menjalankan Scraper Python..." : "Jalankan Auto-Scraper & Simpan ke Folder"}
          </button>

          {/* Change Own Password (requires current password for security, especially for Superadmin) */}
          <div className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-semibold text-slate-900">
                Ganti Password Akun Saya ({session.role === "superadmin" ? "Superadmin" : "Agency"})
              </p>
              <span className="text-[11px] text-slate-500">
                Wajib verifikasi password lama (anti-takeover)
              </span>
            </div>
            <div className="grid gap-2 sm:grid-cols-3">
              <input
                type="password"
                value={currentOwnPass}
                onChange={(e) => setCurrentOwnPass(e.target.value)}
                placeholder="Password saat ini"
                className="min-h-[38px] rounded-lg border border-slate-200 bg-white px-2.5 text-xs"
              />
              <input
                type="password"
                value={newOwnPass}
                onChange={(e) => setNewOwnPass(e.target.value)}
                placeholder="Password baru (min. 8 char)"
                className="min-h-[38px] rounded-lg border border-slate-200 bg-white px-2.5 text-xs"
              />
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleChangeOwnPassword()}
                className="min-h-[38px] rounded-lg bg-slate-800 px-3 font-semibold text-white hover:bg-slate-900 disabled:opacity-50"
              >
                Simpan Password Baru
              </button>
            </div>
            <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-600">
              <input
                type="checkbox"
                checked={revokeOthersOnPassChange}
                onChange={(e) => setRevokeOthersOnPassChange(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-300"
              />
              Keluarkan semua device lain secara otomatis setelah password diganti
            </label>
          </div>

          {session.role === "superadmin" && (
            <div className="mt-3 space-y-3 rounded-xl border border-indigo-200 bg-indigo-50/60 p-3.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-semibold text-indigo-950">
                  Panel Superadmin — Kelola Akun & Cek Bucket Supabase
                </p>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void refreshAdminUsers(session)}
                  className="inline-flex min-h-[28px] items-center gap-1 rounded border border-indigo-300 bg-white px-2 text-[11px] font-medium text-indigo-900 hover:bg-indigo-100"
                >
                  <RefreshCw className="h-3 w-3" />
                  Refresh User
                </button>
              </div>
              <div className="grid gap-2 sm:grid-cols-3">
                <input
                  type="email"
                  value={newUserEmail}
                  onChange={(e) => setNewUserEmail(e.target.value)}
                  placeholder="Email akun baru"
                  className="min-h-[38px] rounded-lg border border-indigo-200 bg-white px-2.5 text-xs"
                />
                <input
                  type="password"
                  value={newUserPass}
                  onChange={(e) => setNewUserPass(e.target.value)}
                  placeholder="Password (min. 8 char)"
                  className="min-h-[38px] rounded-lg border border-indigo-200 bg-white px-2.5 text-xs"
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleAdminCreateUser()}
                    className="min-h-[38px] flex-1 rounded-lg bg-indigo-700 px-3 font-semibold text-white hover:bg-indigo-800"
                  >
                    Buat Akun
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleInitBucket()}
                    className="min-h-[38px] rounded-lg border border-indigo-300 bg-white px-3 font-medium text-indigo-900 hover:bg-indigo-100"
                  >
                    Init Bucket
                  </button>
                </div>
              </div>

              {adminUsers.length > 0 && (
                <div className="space-y-2 border-t border-indigo-200/80 pt-2.5">
                  <p className="text-[11px] font-semibold text-indigo-900">
                    Daftar Akun ({adminUsers.length}) — Reset password hanya untuk akun Agency:
                  </p>
                  <div className="space-y-1.5">
                    {adminUsers.map((u) => (
                      <div
                        key={u.id}
                        className="flex flex-col gap-2 rounded-lg border border-indigo-200 bg-white px-3 py-2 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div>
                          <span className="font-medium text-slate-900">{u.email}</span>
                          <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-slate-700">
                            {u.role}
                          </span>
                          <span className="ml-2 text-[11px] text-slate-500">
                            {u.active_devices_count}/3 device aktif
                          </span>
                        </div>

                        {u.role === "superadmin" ? (
                          <span className="text-[11px] font-medium text-indigo-700">
                            Superadmin (ganti di bagian Ganti Password)
                          </span>
                        ) : resetTargetId === u.id ? (
                          <div className="flex flex-wrap items-center gap-1.5">
                            <input
                              type="password"
                              value={resetTargetPass}
                              onChange={(e) => setResetTargetPass(e.target.value)}
                              placeholder="Password baru (min. 8)"
                              className="min-h-[32px] rounded border border-indigo-300 px-2 text-xs"
                            />
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleAdminResetPassword(u)}
                              className="min-h-[32px] rounded bg-amber-600 px-2.5 text-[11px] font-semibold text-white hover:bg-amber-700"
                            >
                              Simpan Reset
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setResetTargetId(null);
                                setResetTargetPass("");
                              }}
                              className="min-h-[32px] rounded border border-slate-200 px-2 text-[11px] text-slate-600 hover:bg-slate-50"
                            >
                              Batal
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setResetTargetId(u.id);
                              setResetTargetPass("");
                            }}
                            className="min-h-[32px] rounded border border-amber-300 bg-amber-50 px-2.5 text-[11px] font-semibold text-amber-900 hover:bg-amber-100"
                          >
                            Reset Password User
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {errorMsg && (
        <div className="mt-3 flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}
      {statusMsg && (
        <div className="mt-3 flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
          <span>{statusMsg}</span>
        </div>
      )}
    </section>
  );
}
