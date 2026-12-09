import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Clock,
  FolderSync,
  Link2,
  Play,
  RefreshCw,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { formatNumber } from "../core/formatters";
import type { CampaignDataset, RawDeliverableInput } from "../core/types";
import {
  backendFetchScraperStatus,
  backendScrapeUrls,
  type BackendAuthSession,
  type ScraperBudgetStatus,
} from "../platform/backendClient";

interface AutoScraperPageProps {
  session: BackendAuthSession;
  activeFolderName: string;
  currentDataset: CampaignDataset;
  onScrapedItems: (
    items: RawDeliverableInput[],
    sourceLabel: string
  ) => { addedCount: number; dedupSkipped: number };
  onNavigateTab: (tab: "overview" | "content") => void;
}

const AUTO_INTERVAL_OPTIONS = [
  { value: 0, label: "Manual (Paling Hemat Kredit $5)" },
  { value: 360, label: "Auto-Scrape tiap 6 Jam" },
  { value: 720, label: "Auto-Scrape tiap 12 Jam" },
  { value: 1440, label: "Auto-Scrape Harian (24 Jam)" },
];

export function AutoScraperPage({
  session,
  activeFolderName,
  currentDataset,
  onScrapedItems,
  onNavigateTab,
}: AutoScraperPageProps) {
  const [urlsText, setUrlsText] = useState("");
  const [apifyToken, setApifyToken] = useState("");
  const [igToken, setIgToken] = useState("");
  const [showTokens, setShowTokens] = useState(false);
  const [forceRefresh, setForceRefresh] = useState(false);
  const [budgetStatus, setBudgetStatus] = useState<ScraperBudgetStatus | null>(null);
  const [autoIntervalMin, setAutoIntervalMin] = useState<number>(0);
  const [lastRunAt, setLastRunAt] = useState<string | null>(null);
  const [lastResults, setLastResults] = useState<RawDeliverableInput[]>([]);
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void backendFetchScraperStatus(session)
      .then((st) => {
        if (!cancelled) setBudgetStatus(st);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [session.token]);

  const folderUrls = Array.from(
    new Set(
      currentDataset.deliverables
        .map((d) => d.linkPost?.trim() ?? "")
        .filter((u) => /^https?:\/\//i.test(u))
    )
  );

  const runScrape = useCallback(
    async (explicitUrls?: string[]) => {
      const targetUrls = (
        explicitUrls ??
        urlsText
          .split(/\r?\n/)
          .map((u) => u.trim())
          .filter(Boolean)
      ).filter(Boolean);

      if (targetUrls.length === 0) {
        setErrorMsg("Masukkan minimal 1 URL TikTok atau Instagram.");
        return;
      }

      setErrorMsg(null);
      setStatusMsg(null);
      setBusy(true);
      try {
        const { items, duplicatesSkipped, budgetStatus: nextBudget } = await backendScrapeUrls(
          session,
          activeFolderName,
          targetUrls,
          { apifyToken, igAccessToken: igToken, forceRefresh }
        );
        if (nextBudget) setBudgetStatus(nextBudget);
        const merged = onScrapedItems(items, "Python Auto-Scraper");
        setLastResults(items);
        setLastRunAt(new Date().toLocaleTimeString("id-ID"));
        const unavailableCount = items.filter((i) => i.metricsStatus === "unavailable").length;
        const hiddenCount = items.filter(
          (i) => i.metricsStatus === "hidden_metrics" || i.metricsStatus === "partial"
        ).length;
        setStatusMsg(
          `Auto-Scrape selesai: ${items.length} URL diproses (${merged.addedCount} baris baru masuk ke folder "${activeFolderName}", ${duplicatesSkipped + merged.dedupSkipped} duplikat dicegah).` +
            (hiddenCount > 0
              ? ` ${hiddenCount} konten Instagram berstatus hidden/parsial — lengkapi di tab Content jika kreator mengirim insight.`
              : "") +
            (unavailableCount > 0
              ? ` ${unavailableCount} URL tidak memiliki data publik/terkena batas platform — lihat kolom Keterangan di tabel bawah.`
              : "")
        );
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : "Auto-Scraping gagal.");
      } finally {
        setBusy(false);
      }
    },
    [session, activeFolderName, urlsText, apifyToken, igToken, forceRefresh, onScrapedItems]
  );

  useEffect(() => {
    if (autoIntervalMin <= 0) return;
    const ms = autoIntervalMin * 60 * 1000;
    const timer = window.setInterval(() => {
      if (busy) return;
      const typed = urlsText
        .split(/\r?\n/)
        .map((u) => u.trim())
        .filter(Boolean);
      const targets = typed.length > 0 ? typed : folderUrls;
      if (targets.length > 0) {
        void runScrape(targets);
      }
    }, ms);
    return () => window.clearInterval(timer);
  }, [autoIntervalMin, busy, urlsText, folderUrls, runScrape]);

  const handleLoadFromFolder = () => {
    setErrorMsg(null);
    if (folderUrls.length === 0) {
      setErrorMsg(`Belum ada Link Post di folder "${activeFolderName}".`);
      return;
    }
    setUrlsText(folderUrls.join("\n"));
    setStatusMsg(`${folderUrls.length} URL unik dimuat dari folder "${activeFolderName}".`);
  };

  return (
    <div className="space-y-5">
      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex flex-col gap-3 border-b border-slate-200 pb-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-900 text-sky-400">
              <Bot className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Auto-Scraper Sosial Media (TikTok & Instagram)
              </h2>
              <p className="text-xs text-slate-500">
                Ambil angka real Views, Likes, Comments, Shares, Saves & Followers apa adanya (tanpa
                pembulatan, anti-duplikat URL) langsung ke folder{" "}
                <strong className="text-slate-800">{activeFolderName}</strong>.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-medium text-slate-700">
              <FolderSync className="h-3.5 w-3.5 text-sky-600" />
              Folder: <strong>{activeFolderName}</strong>
            </span>
          </div>
        </div>

        <div className="mt-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="autoscraper-urls" className="text-xs font-semibold text-slate-800">
              Daftar URL TikTok / Instagram (1 link per baris)
            </label>
            <button
              type="button"
              onClick={handleLoadFromFolder}
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-700 hover:bg-slate-100"
            >
              <Link2 className="h-3.5 w-3.5" />
              Muat Link dari Folder ({folderUrls.length})
            </button>
          </div>

          <textarea
            id="autoscraper-urls"
            rows={6}
            value={urlsText}
            onChange={(e) => setUrlsText(e.target.value)}
            placeholder={
              "https://www.tiktok.com/@username/video/...\nhttps://www.instagram.com/reel/...\nhttps://www.instagram.com/p/..."
            }
            className="w-full rounded-xl border border-slate-200 bg-slate-50 p-3.5 font-mono text-xs text-slate-900 focus:border-slate-900 focus:bg-white focus:outline-none"
          />
          <p className="text-[11px] text-slate-500">
            Pastikan memakai <strong>link postingan/video spesifik</strong> (misalnya{" "}
            <code>tiktok.com/@user/video/123...</code> atau <code>instagram.com/reel/ABC...</code>
            ), bukan halaman beranda/feed seperti <code>instagram.com/reels</code>.
          </p>

          <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <Clock className="h-4 w-4 text-slate-500" />
                <span className="font-medium text-slate-700">Mode Auto-Scrape Berkala:</span>
                <select
                  aria-label="Interval Auto-Scrape"
                  value={autoIntervalMin}
                  onChange={(e) => setAutoIntervalMin(Number(e.target.value))}
                  className="min-h-[36px] rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-800"
                >
                  {AUTO_INTERVAL_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
                {lastRunAt && (
                  <span className="text-[11px] text-slate-500">Update terakhir: {lastRunAt}</span>
                )}
              </div>

              <button
                type="button"
                onClick={() => setShowTokens((v) => !v)}
                className="text-left text-xs font-medium text-sky-700 hover:text-sky-900"
              >
                {showTokens
                  ? "Sembunyikan Token Kustom"
                  : budgetStatus?.apify_configured
                    ? "Apify Server Aktif (+ Ganti Token Kustom)"
                    : "+ Atur Token Apify / IG Graph API (Opsional)"}
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/80 pt-2.5 text-[11px] text-slate-600">
              <span>
                Mode Hemat Kredit: TikTok gratis dicoba duluan, URL di-batch 1x run, cache{" "}
                <strong>{budgetStatus?.cache_ttl_hours ?? 6} jam</strong> aktif
                {budgetStatus && (
                  <>
                    {" "}
                    · Kuota harian Apify:{" "}
                    <strong>
                      {budgetStatus.daily_paid_items_used}/{budgetStatus.daily_paid_items_limit}
                    </strong>{" "}
                    item
                  </>
                )}
              </span>
              <label className="inline-flex cursor-pointer items-center gap-1.5 font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={forceRefresh}
                  onChange={(e) => setForceRefresh(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-300"
                />
                Paksa Refresh (abaikan cache 6 jam)
              </label>
            </div>
          </div>

          {showTokens && (
            <div className="grid gap-3 rounded-xl border border-slate-200 bg-white p-3.5 sm:grid-cols-2">
              <label className="text-xs">
                <span className="font-medium text-slate-700">
                  Apify API Token (Opsional — untuk IG Views/Shares saat publik hide)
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
          )}

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={busy}
              onClick={() => void runScrape()}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-slate-900 px-5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              {busy ? (
                <RefreshCw className="h-4 w-4 animate-spin" />
              ) : (
                <Play className="h-4 w-4" />
              )}
              {busy ? "Sedang Auto-Scrape..." : "Auto-Scrape & Simpan ke Folder"}
            </button>

            {lastResults.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => onNavigateTab("overview")}
                  className="min-h-[44px] rounded-lg border border-slate-200 bg-white px-4 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Lihat Ringkasan Overview
                </button>
                <button
                  type="button"
                  onClick={() => onNavigateTab("content")}
                  className="min-h-[44px] rounded-lg border border-slate-200 bg-white px-4 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cek / Lengkapi Hidden IG di Content
                </button>
              </>
            )}
          </div>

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
      </section>

      {lastResults.length > 0 && (
        <section className="rounded-xl border border-slate-200 bg-white p-5">
          <h3 className="text-sm font-semibold text-slate-900">
            Hasil Auto-Scrape Terbaru ({lastResults.length} Konten — Nilai Real Apa Adanya)
          </h3>
          <div className="mt-3 overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
              <thead className="bg-slate-50 text-[11px] font-semibold uppercase text-slate-500">
                <tr>
                  <th className="px-3 py-2">Username</th>
                  <th className="px-3 py-2">Platform</th>
                  <th className="px-3 py-2 text-right">Followers</th>
                  <th className="px-3 py-2 text-right">Views</th>
                  <th className="px-3 py-2 text-right">Likes</th>
                  <th className="px-3 py-2 text-right">Comments</th>
                  <th className="px-3 py-2 text-right">Shares</th>
                  <th className="px-3 py-2 text-right">Saves</th>
                  <th className="px-3 py-2">Status & Sumber</th>
                  <th className="px-3 py-2">Keterangan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {lastResults.map((item, idx) => (
                  <tr key={`${item.linkPost ?? idx}-${idx}`} className="hover:bg-slate-50">
                    <td className="px-3 py-2 font-medium text-slate-900">{item.username}</td>
                    <td className="px-3 py-2 text-slate-600">{item.platform}</td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {formatNumber(item.followers)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums font-semibold">
                      {formatNumber(item.actualViews)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {formatNumber(item.likes)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {formatNumber(item.comments)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {formatNumber(item.shares)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {formatNumber(item.saves)}
                    </td>
                    <td className="px-3 py-2">
                      <span
                        className={`inline-block rounded px-2 py-0.5 text-[10px] font-semibold ${
                          item.metricsStatus === "complete"
                            ? "bg-emerald-100 text-emerald-800"
                            : item.metricsStatus === "partial" ||
                                item.metricsStatus === "hidden_metrics"
                              ? "bg-amber-100 text-amber-800"
                              : "bg-slate-100 text-slate-700"
                        }`}
                      >
                        {item.metricsStatus}
                      </span>
                      <span className="ml-1.5 text-[11px] text-slate-500">{item.metricSource}</span>
                    </td>
                    <td className="max-w-xs px-3 py-2 text-[11px] text-slate-600">
                      {item.remarks || "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
