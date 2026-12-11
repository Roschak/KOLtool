import {
  Monitor,
  Moon,
  RotateCcw,
  SlidersHorizontal,
  Sun,
  X,
} from "lucide-react";
import type {
  DefaultScraperPlatform,
  DensityMode,
  TextScaleMode,
  ThemeMode,
  UserPreferences,
} from "../store/preferencesStore";

interface DisplaySettingsModalProps {
  open: boolean;
  isSuperadmin?: boolean;
  prefs: UserPreferences;
  onUpdate: (patch: Partial<UserPreferences>) => void;
  onReset: () => void;
  onClose: () => void;
}

export function DisplaySettingsModal({
  open,
  isSuperadmin = false,
  prefs,
  onUpdate,
  onReset,
  onClose,
}: DisplaySettingsModalProps) {
  if (!open) return null;

  const themeOptions: Array<{ value: ThemeMode; label: string; icon: typeof Sun }> = [
    { value: "light", label: "Terang", icon: Sun },
    { value: "dark", label: "Dark Mode", icon: Moon },
    { value: "system", label: "Ikuti HP/PC", icon: Monitor },
  ];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Pengaturan Tampilan & Kemudahan"
      className="no-print fixed inset-0 z-50 flex items-end justify-center bg-slate-950/60 p-0 backdrop-blur-xs sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="max-h-[90vh] w-full overflow-y-auto rounded-t-2xl border border-slate-200 bg-white p-5 shadow-2xl sm:max-w-lg sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-200 pb-3">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="h-4 w-4 text-sky-600" />
            <h2 className="text-sm font-bold text-slate-900">
              Pengaturan Tampilan &amp; Kemudahan Kerja
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup Pengaturan"
            className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 space-y-5 text-xs">
          {/* 1. Mode Tema */}
          <div>
            <p className="font-semibold text-slate-800">Mode Tampilan (Tema)</p>
            <div className="mt-2 grid grid-cols-3 gap-2">
              {themeOptions.map((opt) => {
                const Icon = opt.icon;
                const active = prefs.theme === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => onUpdate({ theme: opt.value })}
                    className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border px-2 font-semibold transition ${
                      active
                        ? "border-sky-600 bg-sky-50 text-sky-800"
                        : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span>{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 2. Kecerahan Layar */}
          <div>
            <div className="flex items-center justify-between">
              <label htmlFor="brightness-slider" className="font-semibold text-slate-800">
                Kecerahan Layar
              </label>
              <span className="rounded bg-slate-100 px-2 py-0.5 font-bold text-slate-800 tabular-nums">
                {prefs.brightnessPct}%
              </span>
            </div>
            <input
              id="brightness-slider"
              type="range"
              min={60}
              max={120}
              step={5}
              value={prefs.brightnessPct}
              onChange={(e) => onUpdate({ brightnessPct: Number(e.target.value) })}
              className="mt-2 h-2 w-full cursor-pointer accent-sky-600"
            />
            <div className="mt-1.5 flex items-center justify-between text-[11px] text-slate-500">
              <button
                type="button"
                onClick={() => onUpdate({ brightnessPct: 75 })}
                className="rounded px-1.5 py-0.5 hover:bg-slate-100"
              >
                Redup Malam (75%)
              </button>
              <button
                type="button"
                onClick={() => onUpdate({ brightnessPct: 100 })}
                className="rounded px-1.5 py-0.5 hover:bg-slate-100"
              >
                Normal (100%)
              </button>
              <button
                type="button"
                onClick={() => onUpdate({ brightnessPct: 115 })}
                className="rounded px-1.5 py-0.5 hover:bg-slate-100"
              >
                Terang (115%)
              </button>
            </div>
          </div>

          {/* 3. Ukuran Teks & Kepadatan */}
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <p className="font-semibold text-slate-800">Ukuran Teks</p>
              <div className="mt-1.5 grid grid-cols-2 gap-1.5">
                {(
                  [
                    ["normal", "Normal"],
                    ["large", "Lebih Besar"],
                  ] as Array<[TextScaleMode, string]>
                ).map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => onUpdate({ textScale: val })}
                    className={`min-h-[40px] rounded-lg border px-2 font-medium ${
                      prefs.textScale === val
                        ? "border-sky-600 bg-sky-50 text-sky-800"
                        : "border-slate-200 bg-white text-slate-700"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <p className="font-semibold text-slate-800">Kepadatan Tabel</p>
              <div className="mt-1.5 grid grid-cols-2 gap-1.5">
                {(
                  [
                    ["comfortable", "Lega (HP)"],
                    ["compact", "Ringkas"],
                  ] as Array<[DensityMode, string]>
                ).map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => onUpdate({ density: val })}
                    className={`min-h-[40px] rounded-lg border px-2 font-medium ${
                      prefs.density === val
                        ? "border-sky-600 bg-sky-50 text-sky-800"
                        : "border-slate-200 bg-white text-slate-700"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* 4. Pengaturan Kerja Cepat (Workflow Shortcuts — khusus akun operasional Agency) */}
          {!isSuperadmin && (
          <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
            <p className="font-semibold text-slate-800">Otomatisasi &amp; Kenyamanan Kerja</p>

            <label className="block">
              <span className="text-slate-600">Halaman Awal Setelah Login</span>
              <select
                value={prefs.defaultTab}
                onChange={(e) =>
                  onUpdate({
                    defaultTab: e.target.value as UserPreferences["defaultTab"],
                  })
                }
                className="mt-1 min-h-[42px] w-full rounded-lg border border-slate-200 bg-white px-3 text-base text-slate-800 sm:min-h-[38px] sm:text-xs"
              >
                <option value="overview">Overview Dashboard</option>
                <option value="scraper">Langsung ke Auto-Scraper</option>
                <option value="content">Tab Content (Detail &amp; Link)</option>
                <option value="kols">KOL Leaderboard</option>
              </select>
            </label>

            <div className="grid gap-2.5 sm:grid-cols-2">
              <label className="block">
                <span className="text-slate-600">Default Platform Scraper</span>
                <select
                  value={prefs.defaultScraperPlatform}
                  onChange={(e) =>
                    onUpdate({
                      defaultScraperPlatform: e.target.value as DefaultScraperPlatform,
                    })
                  }
                  className="mt-1 min-h-[42px] w-full rounded-lg border border-slate-200 bg-white px-2.5 text-base text-slate-800 sm:min-h-[38px] sm:text-xs"
                >
                  <option value="both">TikTok + Instagram</option>
                  <option value="tiktok">TikTok saja</option>
                  <option value="instagram">Instagram saja</option>
                </select>
              </label>

              <label className="block">
                <span className="text-slate-600">Default Batas Konten</span>
                <select
                  value={prefs.defaultScraperMaxItems}
                  onChange={(e) =>
                    onUpdate({
                      defaultScraperMaxItems: Number(e.target.value) as 3 | 5 | 10,
                    })
                  }
                  className="mt-1 min-h-[42px] w-full rounded-lg border border-slate-200 bg-white px-2.5 text-base text-slate-800 sm:min-h-[38px] sm:text-xs"
                >
                  <option value={3}>3 konten / platform</option>
                  <option value={5}>5 konten / platform (Hemat)</option>
                  <option value={10}>10 konten / platform</option>
                </select>
              </label>
            </div>

            <label className="block">
              <span className="text-slate-600">Kecepatan Sinkron Folder Antar Perangkat</span>
              <select
                value={prefs.realtimeSyncSec}
                onChange={(e) =>
                  onUpdate({
                    realtimeSyncSec: Number(e.target.value) as 4 | 10 | 0,
                  })
                }
                className="mt-1 min-h-[42px] w-full rounded-lg border border-slate-200 bg-white px-3 text-base text-slate-800 sm:min-h-[38px] sm:text-xs"
              >
                <option value={4}>Real-Time Cepat (tiap 4 detik)</option>
                <option value={10}>Hemat Kuota (tiap 10 detik)</option>
                <option value={0}>Manual Saja (saat buka/pindah tab)</option>
              </select>
            </label>
          </div>
          )}
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3">
          <button
            type="button"
            onClick={onReset}
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset Bawaan
          </button>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[42px] rounded-lg bg-slate-900 px-5 text-xs font-semibold text-white hover:bg-slate-800"
          >
            Selesai
          </button>
        </div>
      </div>
    </div>
  );
}
