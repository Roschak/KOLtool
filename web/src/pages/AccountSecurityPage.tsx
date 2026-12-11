import {
  AlertTriangle,
  CheckCircle2,
  Database,
  KeyRound,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  UserPlus,
} from "lucide-react";
import { useEffect, useState } from "react";
import {
  backendAdminCreateUser,
  backendAdminGetSupabaseStatus,
  backendAdminInitSupabaseBucket,
  backendAdminListUsers,
  backendAdminResetUserPassword,
  backendAdminRunRetentionCleanup,
  backendChangeOwnPassword,
  backendFetchScraperStatus,
  type BackendAuthSession,
  type BackendDeviceInfo,
  type BackendUserSummary,
  type ScraperBudgetStatus,
  type SupabaseAdminStatus,
} from "../platform/backendClient";

interface AccountSecurityPageProps {
  session: BackendAuthSession;
  devices: BackendDeviceInfo[];
  onlyOnlineDevices: boolean;
  onToggleOnlyOnline: (next: boolean) => void;
  onRefreshDevices: () => Promise<void>;
  onOpenDisplaySettings?: () => void;
}

export function AccountSecurityPage({
  session,
  devices,
  onlyOnlineDevices,
  onToggleOnlyOnline,
  onRefreshDevices,
  onOpenDisplaySettings,
}: AccountSecurityPageProps) {
  const [currentOwnPass, setCurrentOwnPass] = useState("");
  const [newOwnPass, setNewOwnPass] = useState("");
  const [revokeOthers, setRevokeOthers] = useState(true);

  const [newUserEmail, setNewUserEmail] = useState("");
  const [newUserPass, setNewUserPass] = useState("");
  const [adminUsers, setAdminUsers] = useState<BackendUserSummary[]>([]);
  const [resetTargetId, setResetTargetId] = useState<string | null>(null);
  const [resetTargetPass, setResetTargetPass] = useState("");
  const [supabaseStatus, setSupabaseStatus] = useState<SupabaseAdminStatus | null>(null);
  const [scraperStatus, setScraperStatus] = useState<ScraperBudgetStatus | null>(null);

  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadAdminOverview = async () => {
    if (session.role !== "superadmin") return;
    try {
      const [list, sb, sc] = await Promise.all([
        backendAdminListUsers(session),
        backendAdminGetSupabaseStatus(session).catch(() => null),
        backendFetchScraperStatus(session).catch(() => null),
      ]);
      setAdminUsers(list);
      if (sb) setSupabaseStatus(sb);
      if (sc) setScraperStatus(sc);
    } catch {
      // Ignore transient errors
    }
  };

  useEffect(() => {
    if (session.role === "superadmin") {
      void loadAdminOverview();
    }
  }, [session.token, session.role]);

  const handleChangeOwnPassword = async () => {
    setErrorMsg(null);
    setStatusMsg(null);
    if (!currentOwnPass || newOwnPass.length < 8) {
      setErrorMsg("Isi password saat ini dan password baru minimal 8 karakter.");
      return;
    }
    setBusy(true);
    try {
      const res = await backendChangeOwnPassword(session, currentOwnPass, newOwnPass, revokeOthers);
      setCurrentOwnPass("");
      setNewOwnPass("");
      await onRefreshDevices();
      setStatusMsg(
        `Password untuk ${res.email} berhasil diganti.` +
          (res.revoked_other_sessions > 0
            ? ` ${res.revoked_other_sessions} sesi perangkat lain ikut dikeluarkan.`
            : "")
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Gagal mengganti password.");
    } finally {
      setBusy(false);
    }
  };

  const handleCreateAgencyAccount = async () => {
    setErrorMsg(null);
    setStatusMsg(null);
    if (!newUserEmail.trim() || newUserPass.length < 8) {
      setErrorMsg("Isi email user baru dan password minimal 8 karakter.");
      return;
    }
    setBusy(true);
    try {
      const created = await backendAdminCreateUser(session, newUserEmail, newUserPass, "agency");
      setNewUserEmail("");
      setNewUserPass("");
      await loadAdminOverview();
      setStatusMsg(`Akun Agency baru berhasil dibuat: ${created.email} (maks. 3 device aktif).`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Gagal membuat akun agency.");
    } finally {
      setBusy(false);
    }
  };

  const handleAdminResetPassword = async (target: BackendUserSummary) => {
    setErrorMsg(null);
    setStatusMsg(null);
    if (resetTargetPass.length < 8) {
      setErrorMsg("Password baru minimal 8 karakter.");
      return;
    }
    setBusy(true);
    try {
      const res = await backendAdminResetUserPassword(session, target.id, resetTargetPass);
      setResetTargetId(null);
      setResetTargetPass("");
      await loadAdminOverview();
      setStatusMsg(
        `Password akun ${res.email} di-reset (${res.revoked_sessions} sesi aktif dicabut — user wajib login ulang).`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Gagal mereset password.");
    } finally {
      setBusy(false);
    }
  };

  const handleInitBucket = async () => {
    setErrorMsg(null);
    setStatusMsg(null);
    setBusy(true);
    try {
      const res = await backendAdminInitSupabaseBucket(session);
      await loadAdminOverview();
      setStatusMsg(
        res.configured
          ? `Supabase bucket "${res.bucket}": ${res.status}.`
          : (res.message ?? "Supabase belum dikonfigurasi.")
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Gagal memeriksa bucket Supabase.");
    } finally {
      setBusy(false);
    }
  };

  const handleRunCleanup = async () => {
    setErrorMsg(null);
    setStatusMsg(null);
    setBusy(true);
    try {
      const res = await backendAdminRunRetentionCleanup(session);
      setStatusMsg(
        `Pembersihan retensi 90 hari selesai: ${res.purged_count} folder kadaluarsa dihapus.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Gagal menjalankan pembersihan 90 hari.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Online Devices Monitor */}
      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-emerald-600" />
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Monitor Perangkat Akun ({session.connectedCount}/{session.maxDevices} tersambung ·{" "}
                {session.onlineCount} online)
              </h2>
              <p className="text-xs text-slate-500">
                Akun: <strong>{session.email}</strong> ({session.role.toUpperCase()})
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 text-xs">
            <label className="inline-flex cursor-pointer items-center gap-1.5 font-medium text-slate-700">
              <input
                type="checkbox"
                checked={onlyOnlineDevices}
                onChange={(e) => onToggleOnlyOnline(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-300"
              />
              Hanya device online
            </label>
            <button
              type="button"
              onClick={() => void onRefreshDevices()}
              className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap gap-2">
          {devices.length === 0 ? (
            <p className="text-xs text-slate-500">Tidak ada perangkat yang sesuai filter.</p>
          ) : (
            devices.map((d) => (
              <div
                key={d.device_id}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-800"
              >
                <span
                  className={`h-2.5 w-2.5 rounded-full ${
                    d.is_online !== false ? "bg-emerald-500" : "bg-slate-300"
                  }`}
                />
                <strong>{d.device_name}</strong>
                {d.device_id === session.deviceId && (
                  <span className="rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-semibold text-sky-800">
                    Perangkat Ini
                  </span>
                )}
              </div>
            ))
          )}
        </div>
      </section>

      {/* Change Own Password — Superadmin Only */}
      {session.role === "superadmin" ? (
        <section className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
            <div className="flex items-center gap-2">
              <KeyRound className="h-4 w-4 text-slate-700" />
              <h3 className="text-sm font-bold text-slate-900">
                Ganti Password Akun Saya (Superadmin)
              </h3>
            </div>
            <span className="text-[11px] font-medium text-slate-500">
              Wajib verifikasi password lama (terkontrol penuh oleh Superadmin)
            </span>
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <input
              type="password"
              value={currentOwnPass}
              onChange={(e) => setCurrentOwnPass(e.target.value)}
              placeholder="Password saat ini"
              className="min-h-[44px] rounded-lg border border-slate-200 bg-slate-50 px-3 text-base sm:min-h-[40px] sm:text-xs"
            />
            <input
              type="password"
              value={newOwnPass}
              onChange={(e) => setNewOwnPass(e.target.value)}
              placeholder="Password baru (min. 8 char)"
              className="min-h-[44px] rounded-lg border border-slate-200 bg-slate-50 px-3 text-base sm:min-h-[40px] sm:text-xs"
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleChangeOwnPassword()}
              className="min-h-[44px] rounded-lg bg-slate-900 px-4 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 sm:min-h-[40px]"
            >
              Simpan Password Baru
            </button>
          </div>

          <label className="mt-3 inline-flex cursor-pointer items-center gap-2 text-xs text-slate-600">
            <input
              type="checkbox"
              checked={revokeOthers}
              onChange={(e) => setRevokeOthers(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-slate-300"
            />
            Keluarkan semua device lain secara otomatis setelah password diganti
          </label>
        </section>
      ) : (
        <section className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 text-xs text-amber-900">
          <div className="flex items-center gap-2 font-semibold">
            <KeyRound className="h-4 w-4 text-amber-700" />
            Keamanan Password Dikelola Superadmin
          </div>
          <p className="mt-1 text-amber-800">
            Akun Agency tidak dapat mengubah password sendiri agar anggota tim lain pada 1 akun
            (maks. 3 perangkat) tidak terkunci keluar. Hubungi Superadmin jika perlu ganti atau reset
            password.
          </p>
        </section>
      )}

      {/* Superadmin Management Console */}
      {session.role === "superadmin" && (
        <section className="rounded-xl border border-indigo-200 bg-indigo-50/50 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-indigo-200/80 pb-3">
            <div className="flex items-center gap-2">
              <UserPlus className="h-5 w-5 text-indigo-700" />
              <div>
                <h3 className="text-sm font-bold text-indigo-950">
                  Panel Superadmin — Buat Akun Tim & Reset Password User
                </h3>
                <p className="text-xs text-indigo-800/80">
                  Buat kedua akun Agency di sini agar masing-masing punya batas 3 device aktif.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleInitBucket()}
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-indigo-300 bg-white px-3 text-xs font-medium text-indigo-900 hover:bg-indigo-100"
              >
                <Database className="h-3.5 w-3.5" />
                Cek Bucket Supabase
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void loadAdminOverview()}
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-indigo-300 bg-white px-3 text-xs font-medium text-indigo-900 hover:bg-indigo-100"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Refresh Akun
              </button>
            </div>
          </div>

          <div className="mt-4 grid gap-2.5 sm:grid-cols-3">
            <input
              type="email"
              value={newUserEmail}
              onChange={(e) => setNewUserEmail(e.target.value)}
              placeholder="Email akun Agency baru (contoh: team1@agency.com)"
              className="min-h-[44px] rounded-lg border border-indigo-200 bg-white px-3 text-base sm:min-h-[40px] sm:text-xs"
            />
            <input
              type="password"
              value={newUserPass}
              onChange={(e) => setNewUserPass(e.target.value)}
              placeholder="Password awal (min. 8 karakter)"
              className="min-h-[44px] rounded-lg border border-indigo-200 bg-white px-3 text-base sm:min-h-[40px] sm:text-xs"
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleCreateAgencyAccount()}
              className="min-h-[44px] rounded-lg bg-indigo-700 px-4 text-xs font-semibold text-white hover:bg-indigo-800 disabled:opacity-50 sm:min-h-[40px]"
            >
              + Buat Akun Agency
            </button>
          </div>

          {adminUsers.length > 0 && (
            <div className="mt-4 space-y-2 border-t border-indigo-200/80 pt-4">
              <p className="text-xs font-semibold text-indigo-950">
                Daftar Akun Terdaftar ({adminUsers.length}):
              </p>
              {adminUsers.map((u) => (
                <div
                  key={u.id}
                  className="flex flex-col gap-2 rounded-lg border border-indigo-200 bg-white px-3.5 py-2.5 text-xs sm:flex-row sm:items-center sm:justify-between"
                >
                  <div>
                    <span className="font-semibold text-slate-900">{u.email}</span>
                    <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-bold uppercase text-slate-700">
                      {u.role}
                    </span>
                    <span className="ml-2 text-slate-500">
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
                        className="min-h-[34px] rounded border border-indigo-300 px-2.5 text-xs"
                      />
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleAdminResetPassword(u)}
                        className="min-h-[34px] rounded bg-amber-600 px-3 font-semibold text-white hover:bg-amber-700"
                      >
                        Simpan Reset
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setResetTargetId(null);
                          setResetTargetPass("");
                        }}
                        className="min-h-[34px] rounded border border-slate-200 px-2.5 text-slate-600 hover:bg-slate-50"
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
                      className="min-h-[34px] rounded border border-amber-300 bg-amber-50 px-3 font-semibold text-amber-900 hover:bg-amber-100"
                    >
                      Reset Password User
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Superadmin System, Storage & Settings Controls */}
      {session.role === "superadmin" && (
        <section className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="h-5 w-5 text-sky-600" />
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Pengaturan Sistem, Penyimpanan &amp; Kuota Scraper
                </h3>
                <p className="text-xs text-slate-500">
                  Kontrol database Supabase, pembersihan folder otomatis per 3 bulan, kuota Apify,
                  dan preferensi tampilan.
                </p>
              </div>
            </div>
            {onOpenDisplaySettings && (
              <button
                type="button"
                onClick={onOpenDisplaySettings}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 text-xs font-semibold text-white hover:bg-slate-800"
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                Atur Kecerahan &amp; Dark Mode
              </button>
            )}
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-3 text-xs">
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
              <p className="text-[11px] font-medium text-slate-500">Database &amp; Storage</p>
              <p className="mt-1 text-sm font-bold uppercase text-slate-900">
                {supabaseStatus?.database_backend ?? "Checking..."}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-600">
                Bucket:{" "}
                <strong>{supabaseStatus?.bucket_name ?? "kol-pulse-reports"}</strong> (
                {supabaseStatus?.configured ? "Aktif" : "Belum diset"})
              </p>
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
              <p className="text-[11px] font-medium text-slate-500">Kuota Harian Apify Scraper</p>
              <p className="mt-1 text-sm font-bold text-slate-900 tabular-nums">
                {scraperStatus
                  ? `${scraperStatus.daily_paid_items_used} / ${scraperStatus.daily_paid_items_limit} item`
                  : "Checking..."}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-600">
                Token: {scraperStatus?.apify_configured ? "Aktif (.env)" : "Belum ada"} · Cache{" "}
                {scraperStatus?.cache_ttl_hours ?? 6} jam
              </p>
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 flex flex-col justify-between gap-2">
              <div>
                <p className="text-[11px] font-medium text-slate-500">Retensi Folder (3 Bulan)</p>
                <p className="mt-0.5 text-[11px] text-slate-600">
                  Hapus manual folder campaign yang sudah melewati 90 hari.
                </p>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleRunCleanup()}
                className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg border border-rose-200 bg-white px-3 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Bersihkan Folder &gt; 90 Hari
              </button>
            </div>
          </div>
        </section>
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
    </div>
  );
}
