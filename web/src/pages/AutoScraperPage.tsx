import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Clock,
  ExternalLink,
  FolderSync,
  Hash,
  Link2,
  RefreshCw,
  Users,
  Zap,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { TierBadge } from "../components/TierBadge";
import { formatNumber } from "../core/formatters";
import { resolveKolTier, safeExternalUrl } from "../core/kpiEngine";
import type { CampaignDataset, KolTier, RawDeliverableInput } from "../core/types";
import {
  backendAutoDiscoverScrape,
  backendFetchScraperStatus,
  backendScrapeUrls,
  type BackendAuthSession,
  type ScraperBudgetStatus,
} from "../platform/backendClient";

interface AutoScraperPageProps {
  session: BackendAuthSession;
  activeFolderName: string;
  currentDataset: CampaignDataset;
  defaultPlatform?: PlatformScope;
  defaultMaxItems?: number;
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

type DiscoverMode = "auto" | "keyword" | "usernames";
type PlatformScope = "both" | "tiktok" | "instagram";

const AUTO_NICHE_PRESETS = [
  { value: "", label: "Otomatis (Tren KOL Umum)" },
  { value: "skincare indonesia", label: "Skincare & Beauty" },
  { value: "kuliner viral indonesia", label: "Kuliner & F&B" },
  { value: "fashion ootd indonesia", label: "Fashion & Lifestyle" },
  { value: "gadget review indonesia", label: "Gadget & Tech" },
];

export function AutoScraperPage({
  session,
  activeFolderName,
  currentDataset,
  defaultPlatform = "both",
  defaultMaxItems = 5,
  onScrapedItems,
  onNavigateTab,
}: AutoScraperPageProps) {
  const [discoverMode, setDiscoverMode] = useState<DiscoverMode>("auto");
  const [autoPresetQuery, setAutoPresetQuery] = useState<string>("");
  const [queryText, setQueryText] = useState("");
  const [platformScope, setPlatformScope] = useState<PlatformScope>(defaultPlatform);
  const [maxItems, setMaxItems] = useState<number>(defaultMaxItems);
  const [showManualUrls, setShowManualUrls] = useState(false);
  const [urlsText, setUrlsText] = useState("");
  const [apifyToken, setApifyToken] = useState("");
  const [igToken, setIgToken] = useState("");
  const [showTokens, setShowTokens] = useState(false);
  const [forceRefresh, setForceRefresh] = useState(false);
  const [budgetStatus, setBudgetStatus] = useState<ScraperBudgetStatus | null>(null);
  const [autoIntervalMin, setAutoIntervalMin] = useState<number>(0);
  const [lastRunAt, setLastRunAt] = useState<string | null>(null);
  const [lastResults, setLastResults] = useState<RawDeliverableInput[]>([]);
  const [tierFilter, setTierFilter] = useState<"ALL" | KolTier>("ALL");
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void backendFetchScraperStatus(session)
      .then((st) => {
        if (!cancelled) setBudgetStatus(st);
      })
      .catch(() => { });
    return () => {
      cancelled = true;
    };
  }, [session.token]);

  const folderUrls = Array.from(
    new Set(
      currentDataset.deliverables
        .map((d) => d.linkPost?.trim() ?? "")
        .filter(
          (u) =>
            /^https?:\/\//i.test(u) &&
            !/^https?:\/\/(?:www\.)?instagram\.com\/(?:reels?\/?)?(?:\?.*)?$/i.test(u) &&
            !/^https?:\/\/(?:www\.)?tiktok\.com\/(?:foryou\/?)?(?:\?.*)?$/i.test(u)
        )
    )
  );

  const folderHandles = Array.from(
    new Set(
      currentDataset.deliverables
        .map((d) => d.username?.trim().replace(/^@/, "") ?? "")
        .filter((u) => u && !u.startsWith("kol_") && u !== "tiktok_creator" && u !== "ig_creator")
    )
  );

  const applyScrapeResult = useCallback(
    (
      res: {
        items: RawDeliverableInput[];
        duplicatesSkipped: number;
        budgetStatus?: ScraperBudgetStatus;
      },
      sourceLabel: string
    ) => {
      if (res.budgetStatus) setBudgetStatus(res.budgetStatus);
      const merged = onScrapedItems(res.items, sourceLabel);
      setLastResults(res.items);
      setLastRunAt(new Date().toLocaleTimeString("id-ID"));
      const hiddenCount = res.items.filter(
        (i) => i.metricsStatus === "hidden_metrics" || i.metricsStatus === "partial"
      ).length;
      const unavailableCount = res.items.filter((i) => i.metricsStatus === "unavailable").length;
      if (res.items.length === 0) {
        setErrorMsg(
          `Tidak ditemukan postingan publik untuk pencarian tersebut (kemungkinan akun belum punya post, bersifat private, atau kata kunci belum ada hasil). Coba username KOL aktif (mis. suwongsofamily, mattos_fan) atau hashtag brand (mis. #skincare).`
        );
        return;
      }
      setStatusMsg(
        `1-Klik Auto-Scrape selesai: ${res.items.length} konten diambil (${merged.addedCount} baris baru masuk ke folder "${activeFolderName}", ${res.duplicatesSkipped + merged.dedupSkipped} duplikat dicegah).` +
        (hiddenCount > 0
          ? ` ${hiddenCount} konten berstatus hidden/parsial — bisa dilengkapi di tab Content.`
          : "") +
        (unavailableCount > 0 ? ` ${unavailableCount} konten tidak tersedia secara publik.` : "")
      );
    },
    [activeFolderName, onScrapedItems]
  );

  const resolvePlatforms = (): Array<"tiktok" | "instagram"> =>
    platformScope === "tiktok"
      ? ["tiktok"]
      : platformScope === "instagram"
        ? ["instagram"]
        : ["tiktok", "instagram"];

  const handleOneClickAutoDiscover = useCallback(async () => {
    const rawQueries = queryText
      .split(/[\r\n,]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    setErrorMsg(null);
    setStatusMsg(null);
    setBusy(true);
    try {
      if (discoverMode === "auto") {
        const res = await backendAutoDiscoverScrape(session, activeFolderName, {
          mode: "auto",
          queries: autoPresetQuery ? [autoPresetQuery] : [],
          platforms: resolvePlatforms(),
          maxItems,
          apifyToken,
          forceRefresh,
        });
        applyScrapeResult(res, "1-Klik Auto-Scraper");
        return;
      }

      if (discoverMode === "usernames") {
        const handleQueries = rawQueries.length > 0 ? rawQueries : folderHandles.slice(0, 10);
        if (handleQueries.length > 0) {
          const res = await backendAutoDiscoverScrape(session, activeFolderName, {
            mode: "usernames",
            queries: handleQueries,
            platforms: resolvePlatforms(),
            maxItems,
            apifyToken,
            forceRefresh,
          });
          applyScrapeResult(res, "1-Klik Auto-Scraper");
          return;
        }
        setErrorMsg("Ketik username KOL terlebih dahulu (contoh: suwongsofamily, mattos_fan).");
        return;
      }

      // discoverMode === "keyword": if user typed brand/hashtag use it, otherwise auto-scrape without requiring input!
      const res = await backendAutoDiscoverScrape(session, activeFolderName, {
        mode: rawQueries.length > 0 ? "keyword" : "auto",
        queries: rawQueries,
        platforms: resolvePlatforms(),
        maxItems,
        apifyToken,
        forceRefresh,
      });
      applyScrapeResult(res, "1-Klik Auto-Scraper");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Auto-Scraping gagal.");
    } finally {
      setBusy(false);
    }
  }, [
    queryText,
    autoPresetQuery,
    activeFolderName,
    discoverMode,
    folderHandles,
    session,
    platformScope,
    maxItems,
    apifyToken,
    forceRefresh,
    applyScrapeResult,
  ]);

  const handleOneClickSyncFolder = useCallback(async () => {
    setErrorMsg(null);
    setStatusMsg(null);
    setBusy(true);
    try {
      if (folderUrls.length > 0) {
        const res = await backendScrapeUrls(session, activeFolderName, folderUrls, {
          apifyToken,
          igAccessToken: igToken,
          forceRefresh,
        });
        applyScrapeResult(res, "1-Klik Sync Folder");
      } else if (folderHandles.length > 0) {
        const res = await backendAutoDiscoverScrape(session, activeFolderName, {
          mode: "usernames",
          queries: folderHandles.slice(0, 10),
          platforms: resolvePlatforms(),
          maxItems,
          apifyToken,
          forceRefresh,
        });
        applyScrapeResult(res, "1-Klik Sync KOL Folder");
      } else {
        setErrorMsg(
          `Folder "${activeFolderName}" belum berisi Link Post atau Username KOL. Gunakan kotak Auto-Cari di atas atau Import Excel/CSV.`
        );
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Sync folder gagal.");
    } finally {
      setBusy(false);
    }
  }, [
    folderUrls,
    folderHandles,
    session,
    activeFolderName,
    apifyToken,
    igToken,
    forceRefresh,
    platformScope,
    maxItems,
    applyScrapeResult,
  ]);

  const handleManualUrlScrape = async () => {
    const targetUrls = urlsText
      .split(/\r?\n/)
      .map((u) => u.trim())
      .filter(Boolean);
    if (targetUrls.length === 0) {
      setErrorMsg("Masukkan minimal 1 URL TikTok atau Instagram.");
      return;
    }
    setErrorMsg(null);
    setStatusMsg(null);
    setBusy(true);
    try {
      const res = await backendScrapeUrls(session, activeFolderName, targetUrls, {
        apifyToken,
        igAccessToken: igToken,
        forceRefresh,
      });
      applyScrapeResult(res, "Python Auto-Scraper");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Scraping URL gagal.");
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (autoIntervalMin <= 0) return;
    const ms = autoIntervalMin * 60 * 1000;
    const timer = window.setInterval(() => {
      if (busy) return;
      if (discoverMode === "auto" || queryText.trim()) {
        void handleOneClickAutoDiscover();
      } else if (folderUrls.length > 0 || folderHandles.length > 0) {
        void handleOneClickSyncFolder();
      }
    }, ms);
    return () => window.clearInterval(timer);
  }, [
    autoIntervalMin,
    busy,
    discoverMode,
    queryText,
    folderUrls.length,
    folderHandles.length,
    handleOneClickAutoDiscover,
    handleOneClickSyncFolder,
  ]);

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
                Auto-Scraper Sosial Media (Tanpa Input Hashtag, User, atau Link)
              </h2>
              <p className="text-xs text-slate-500">
                Langsung klik <strong>1-Klik: Auto-Scrape Sekarang</strong> tanpa mengetik apa pun —
                sistem otomatis mencari konten kreator TikTok &amp; Instagram dan menarik angka real ke
                folder <strong className="text-slate-800">{activeFolderName}</strong>.
              </p>
            </div>
          </div>

          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-medium text-slate-700">
            <FolderSync className="h-3.5 w-3.5 text-sky-600" />
            Folder: <strong>{activeFolderName}</strong>
          </span>
        </div>

        <div className="mt-4 space-y-4">
          {/* 1-Click Zero-Link Discovery Card */}
          <div className="space-y-3 rounded-xl border border-sky-200 bg-sky-50/40 p-4">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setDiscoverMode("auto")}
                className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition ${discoverMode === "auto"
                  ? "bg-slate-900 text-white"
                  : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
              >
                <Zap className="h-3.5 w-3.5 text-sky-400" />
                Auto Otomatis (Tanpa Input)
              </button>
              <button
                type="button"
                onClick={() => setDiscoverMode("keyword")}
                className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition ${discoverMode === "keyword"
                  ? "bg-slate-900 text-white"
                  : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
              >
                <Hash className="h-3.5 w-3.5" />
                Brand / Hashtag (Opsional)
              </button>
              <button
                type="button"
                onClick={() => {
                  setDiscoverMode("usernames");
                  if (!queryText.trim() && folderHandles.length > 0) {
                    setQueryText(folderHandles.slice(0, 10).join(", "));
                  }
                }}
                className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition ${discoverMode === "usernames"
                  ? "bg-slate-900 text-white"
                  : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
              >
                <Users className="h-3.5 w-3.5" />
                Username KOL ({folderHandles.length} di folder)
              </button>
            </div>

            <div className="grid gap-2.5 sm:grid-cols-12">
              <div className="sm:col-span-6">
                {discoverMode === "auto" ? (
                  <label className="block text-xs">
                    <span className="font-semibold text-slate-800">
                      Kategori Otomatis (Tidak perlu ketik hashtag/user!)
                    </span>
                    <select
                      aria-label="Kategori Auto-Scrape"
                      value={autoPresetQuery}
                      onChange={(e) => setAutoPresetQuery(e.target.value)}
                      className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 bg-white px-2.5 text-base font-medium text-slate-800 sm:min-h-[42px] sm:text-xs"
                    >
                      {AUTO_NICHE_PRESETS.map((opt) => (
                        <option key={opt.label} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : (
                  <label className="block text-xs">
                    <span className="font-semibold text-slate-800">
                      {discoverMode === "keyword"
                        ? "Nama Brand / Hashtag (Opsional — kosongkan untuk auto)"
                        : "Username / Handle KOL (pisahkan koma atau baris baru)"}
                    </span>
                    <input
                      type="text"
                      value={queryText}
                      onChange={(e) => setQueryText(e.target.value)}
                      placeholder={
                        discoverMode === "keyword"
                          ? "Kosongkan saja untuk auto, atau ketik mis. cicaplast"
                          : "Contoh: suwongsofamily, mattos_fan"
                      }
                      className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 bg-white px-3 text-base text-slate-900 focus:border-slate-900 focus:outline-none sm:min-h-[42px] sm:text-xs"
                    />
                  </label>
                )}
              </div>

              <div className="sm:col-span-3">
                <label className="block text-xs">
                  <span className="font-semibold text-slate-800">Platform</span>
                  <select
                    aria-label="Platform Scraping"
                    value={platformScope}
                    onChange={(e) => setPlatformScope(e.target.value as PlatformScope)}
                    className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 bg-white px-2.5 text-base font-medium text-slate-800 sm:min-h-[42px] sm:text-xs"
                  >
                    <option value="both">TikTok + Instagram</option>
                    <option value="tiktok">TikTok saja</option>
                    <option value="instagram">Instagram saja</option>
                  </select>
                </label>
              </div>

              <div className="sm:col-span-3">
                <label className="block text-xs">
                  <span className="font-semibold text-slate-800">Batas Hemat Kredit</span>
                  <select
                    aria-label="Maksimal Konten"
                    value={maxItems}
                    onChange={(e) => setMaxItems(Number(e.target.value))}
                    className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 bg-white px-2.5 text-base font-medium text-slate-800 sm:min-h-[42px] sm:text-xs"
                  >
                    <option value={3}>3 konten / platform</option>
                    <option value={5}>5 konten / platform (Hemat)</option>
                    <option value={10}>10 konten / platform</option>
                  </select>
                </label>
              </div>
            </div>

            <div className="flex flex-col gap-2 pt-1 sm:flex-row sm:flex-wrap sm:items-center sm:gap-2.5">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleOneClickAutoDiscover()}
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-slate-900 px-5 text-xs font-semibold text-white shadow-sm hover:bg-slate-800 disabled:opacity-50 sm:w-auto"
              >
                {busy ? (
                  <RefreshCw className="h-4 w-4 animate-spin" />
                ) : (
                  <Zap className="h-4 w-4 text-sky-400" />
                )}
                {busy ? "Sedang Auto-Cari & Scrap..." : "1-Klik: Cari & Scrap Otomatis"}
              </button>

              {(folderUrls.length > 0 || folderHandles.length > 0) && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleOneClickSyncFolder()}
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border border-sky-300 bg-white px-4 text-xs font-semibold text-sky-900 hover:bg-sky-50 disabled:opacity-50 sm:w-auto"
                >
                  <FolderSync className="h-4 w-4 text-sky-700" />
                  1-Klik Sync Folder Aktif ({folderUrls.length || folderHandles.length} item)
                </button>
              )}

              {lastResults.length > 0 && (
                <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center">
                  <button
                    type="button"
                    onClick={() => onNavigateTab("overview")}
                    className="min-h-[44px] rounded-lg border border-slate-200 bg-white px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Lihat Overview
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigateTab("content")}
                    className="min-h-[44px] rounded-lg border border-slate-200 bg-white px-3.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Tab Content (Detail / Manual IG)
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Credit-Saver Scheduler & Budget Monitor */}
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

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={() => setShowManualUrls((v) => !v)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900"
                >
                  <Link2 className="h-3.5 w-3.5" />
                  {showManualUrls ? "Tutup Input Link Manual" : "Opsi Lanjutan: Link Manual"}
                </button>
                <button
                  type="button"
                  onClick={() => setShowTokens((v) => !v)}
                  className="text-xs font-medium text-sky-700 hover:text-sky-900"
                >
                  {showTokens
                    ? "Sembunyikan Token Kustom"
                    : budgetStatus?.apify_configured
                      ? "Apify Server Aktif (+ Ganti Token)"
                      : "+ Token Apify / IG API"}
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/80 pt-2.5 text-[11px] text-slate-600">
              <span>
                Mode Hemat Kredit: hasil di-cache{" "}
                <strong>{budgetStatus?.cache_ttl_hours ?? 6} jam</strong> agar tidak dobel tagihan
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
                  Apify API Token Kustom (Opsional — server sudah pakai .env)
                </span>
                <input
                  type="password"
                  value={apifyToken}
                  onChange={(e) => setApifyToken(e.target.value)}
                  placeholder="apify_api_..."
                  className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 px-3 text-base sm:min-h-[40px] sm:text-xs"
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
                  className="mt-1 min-h-[44px] w-full rounded-lg border border-slate-200 px-3 text-base sm:min-h-[40px] sm:text-xs"
                />
              </label>
            </div>
          )}

          {showManualUrls && (
            <div className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/50 p-3.5">
              <label htmlFor="autoscraper-urls" className="block text-xs font-semibold text-slate-800">
                Input URL Post/Reel Manual (Opsional — 1 link per baris)
              </label>
              <textarea
                id="autoscraper-urls"
                rows={4}
                value={urlsText}
                onChange={(e) => setUrlsText(e.target.value)}
                placeholder={
                  "https://www.tiktok.com/@username/video/...\nhttps://www.instagram.com/reel/..."
                }
                className="w-full rounded-lg border border-slate-200 bg-white p-3 font-mono text-base text-slate-900 focus:border-slate-900 focus:outline-none sm:text-xs"
              />
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleManualUrlScrape()}
                className="min-h-[44px] w-full rounded-lg border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50 sm:min-h-[38px] sm:w-auto"
              >
                Scrap URL Manual
              </button>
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
        </div>
      </section>

      {lastResults.length > 0 && (() => {
        const resolveItemTier = (item: RawDeliverableInput): KolTier | null => {
          if (item.tier?.trim()) return resolveKolTier(item.tier, item.followers ?? null);
          if (item.followers === null || item.followers === undefined) return null;
          return resolveKolTier(undefined, item.followers);
        };
        const tierCounts: Record<KolTier, number> = { NANO: 0, MICRO: 0, MID: 0, MACRO: 0, MEGA: 0 };
        for (const it of lastResults) {
          const t = resolveItemTier(it);
          if (t) tierCounts[t] += 1;
        }
        const visibleResults =
          tierFilter === "ALL"
            ? lastResults
            : lastResults.filter((it) => resolveItemTier(it) === tierFilter);

        return (
          <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                Hasil Auto-Scrape Terbaru ({visibleResults.length} dari {lastResults.length} Konten — Nilai Real Apa Adanya)
              </h3>
              <div className="no-scrollbar flex items-center gap-1.5 overflow-x-auto pb-1 text-[11px] sm:flex-wrap sm:overflow-visible sm:pb-0">
                <button
                  type="button"
                  onClick={() => setTierFilter("ALL")}
                  className={`min-h-[34px] shrink-0 rounded-md px-2.5 py-1 font-semibold transition sm:min-h-0 ${tierFilter === "ALL"
                    ? "bg-slate-900 text-white"
                    : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                    }`}
                >
                  Semua ({lastResults.length})
                </button>
                {(["NANO", "MICRO", "MID", "MACRO", "MEGA"] as KolTier[]).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setTierFilter((cur) => (cur === t ? "ALL" : t))}
                    className={`min-h-[34px] shrink-0 rounded-md px-2.5 py-1 font-semibold transition sm:min-h-0 ${tierFilter === t
                      ? "bg-slate-900 text-white"
                      : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                      }`}
                  >
                    {t === "MACRO" || t === "MEGA" ? `${t} (Big)` : t}: {tierCounts[t]}
                  </button>
                ))}
              </div>
            </div>

            {/* Mobile Card List (HP Friendly) */}
            <div className="mt-3 space-y-2.5 md:hidden">
              {visibleResults.map((item, idx) => (
                <article
                  key={`mob-${item.linkPost ?? idx}-${idx}`}
                  className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/50 p-3.5 text-xs"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="truncate text-sm font-bold text-slate-900">@{item.username}</p>
                        <TierBadge tier={resolveItemTier(item)} showSizeHint />
                      </div>
                      <p className="mt-0.5 text-[11px] text-slate-500">
                        {item.platform} · {item.deliverableType}
                      </p>
                    </div>
                    {safeExternalUrl(item.linkPost) && (
                      <a
                        href={safeExternalUrl(item.linkPost)!}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-lg border border-sky-200 bg-sky-50 px-2.5 text-[11px] font-semibold text-sky-800 hover:bg-sky-100"
                      >
                        Buka Link <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>

                  <div className="grid grid-cols-3 gap-2 rounded-lg border border-slate-200/80 bg-white p-2.5 tabular-nums">
                    <div>
                      <p className="text-[10px] text-slate-400">Followers</p>
                      <p className="font-semibold text-slate-900">{formatNumber(item.followers)}</p>
                    </div>
                    <div>
                      <p className="text-[10px] text-slate-400">Views</p>
                      <p className="font-bold text-slate-900">{formatNumber(item.actualViews)}</p>
                    </div>
                    <div>
                      <p className="text-[10px] text-slate-400">Likes</p>
                      <p className="font-semibold text-slate-900">{formatNumber(item.likes)}</p>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-3 text-[11px] text-slate-600 tabular-nums">
                    <span>Comments: {formatNumber(item.comments)}</span>
                    <span>Shares: {formatNumber(item.shares)}</span>
                    <span>Saves: {formatNumber(item.saves)}</span>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span
                      className={`inline-block rounded px-2 py-0.5 text-[10px] font-semibold ${item.metricsStatus === "complete"
                        ? "bg-emerald-100 text-emerald-800"
                        : item.metricsStatus === "partial" ||
                          item.metricsStatus === "hidden_metrics"
                          ? "bg-amber-100 text-amber-800"
                          : "bg-slate-100 text-slate-700"
                        }`}
                    >
                      {item.metricsStatus}
                    </span>
                    <span className="text-slate-500">{item.metricSource}</span>
                  </div>
                  {item.remarks && (
                    <p className="text-[11px] leading-relaxed text-slate-600">{item.remarks}</p>
                  )}
                </article>
              ))}
            </div>

            {/* Desktop Table */}
            <div className="mt-3 hidden overflow-x-auto md:block">
              <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
                <thead className="bg-slate-50 text-[11px] font-semibold uppercase text-slate-500">
                  <tr>
                    <th className="px-3 py-2">Username</th>
                    <th className="px-3 py-2">Platform</th>
                    <th className="px-3 py-2">Link Video / Post</th>
                    <th className="px-3 py-2">Tier Kreator</th>
                    <th className="px-3 py-2 text-right">Followers</th>
                    <th className="px-3 py-2 text-right">Views</th>
                    <th className="px-3 py-2 text-right">Likes</th>
                    <th className="px-3 py-2 text-right">Comments</th>
                    <th className="px-3 py-2 text-right">Shares</th>
                    <th className="px-3 py-2 text-right">Saves</th>
                    <th className="px-3 py-2">Status &amp; Sumber</th>
                    <th className="px-3 py-2">Keterangan</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {visibleResults.map((item, idx) => (
                    <tr key={`${item.linkPost ?? idx}-${idx}`} className="hover:bg-slate-50">
                      <td className="px-3 py-2 font-medium text-slate-900">{item.username}</td>
                      <td className="px-3 py-2 text-slate-600">{item.platform}</td>
                      <td className="px-3 py-2">
                        {safeExternalUrl(item.linkPost) ? (
                          <a
                            href={safeExternalUrl(item.linkPost)!}
                            target="_blank"
                            rel="noopener noreferrer"
                            title={item.linkPost}
                            className="inline-flex items-center gap-1 rounded-md border border-sky-200 bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-sky-800 hover:bg-sky-100"
                          >
                            Buka Link <ExternalLink className="h-3 w-3" />
                          </a>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        <TierBadge tier={resolveItemTier(item)} showSizeHint />
                      </td>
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
                          className={`inline-block rounded px-2 py-0.5 text-[10px] font-semibold ${item.metricsStatus === "complete"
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
        );
      })()}
    </div>
  );
}
