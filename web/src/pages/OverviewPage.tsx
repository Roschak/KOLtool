import {
  Activity,
  Award,
  CheckCircle2,
  Eye,
  Heart,
  Info,
  Layers,
  Lightbulb,
  Megaphone,
  Target,
  TrendingDown,
  TrendingUp,
  Upload,
  Users,
  AlertTriangle,
  ExternalLink,
  BookOpen,
  PlayCircle,
} from "lucide-react";
import {
  DailyTrendChart,
  PersonaBreakdownList,
  PhasePacingChart,
  PlatformDistributionChart,
  TierComparisonChart,
} from "../components/Charts";
import { KpiCard } from "../components/KpiCard";
import {
  formatCompactNumber,
  formatCurrencyIdr,
  formatNumber,
  formatPercent,
} from "../core/formatters";
import { safeExternalUrl } from "../core/kpiEngine";
import type {
  CampaignConfig,
  CampaignInsight,
  CampaignOverviewMetrics,
  DailyTrendPoint,
  PersonaQuotaRow,
  PhasePacingRow,
  PlatformPerformanceRow,
  TierPerformanceRow,
} from "../core/types";

interface OverviewPageProps {
  config: CampaignConfig;
  overview: CampaignOverviewMetrics;
  tiers: TierPerformanceRow[];
  platforms: PlatformPerformanceRow[];
  phases: PhasePacingRow[];
  personas: PersonaQuotaRow[];
  dailyTrend: DailyTrendPoint[];
  insights: CampaignInsight[];
  totalDatasetRows: number;
  onLoadDemo: () => void;
  onNavigate: (tab: "overview" | "kols" | "content" | "import" | "export" | "guide") => void;
}

const INSIGHT_STYLE = {
  positive: {
    border: "border-emerald-200 bg-emerald-50/60",
    badge: "bg-emerald-100 text-emerald-800",
    icon: CheckCircle2,
    iconColor: "text-emerald-600",
  },
  warning: {
    border: "border-amber-200 bg-amber-50/60",
    badge: "bg-amber-100 text-amber-800",
    icon: AlertTriangle,
    iconColor: "text-amber-600",
  },
  action: {
    border: "border-rose-200 bg-rose-50/60",
    badge: "bg-rose-100 text-rose-800",
    icon: AlertTriangle,
    iconColor: "text-rose-600",
  },
  info: {
    border: "border-sky-200 bg-sky-50/60",
    badge: "bg-sky-100 text-sky-800",
    icon: Info,
    iconColor: "text-sky-600",
  },
};

export function OverviewPage({
  config,
  overview,
  tiers,
  platforms,
  phases,
  personas,
  dailyTrend,
  insights,
  totalDatasetRows,
  onLoadDemo,
  onNavigate,
}: OverviewPageProps) {
  if (totalDatasetRows === 0) {
    return (
      <section className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8">
        <div className="mx-auto max-w-2xl text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-slate-900 text-sky-400">
            <Upload className="h-6 w-6" />
          </div>
          <h2 className="mt-4 text-lg font-bold text-slate-900 sm:text-xl">
            Siap Mengolah Data Campaign KOL Anda
          </h2>
          <p className="mt-2 text-xs leading-relaxed text-slate-600 sm:text-sm">
            Belum ada data campaign yang dimuat. Unggah file Excel (`.xlsx`/`.xls`) atau `.csv`
            hasil posting KOL untuk langsung menghasilkan dashboard KPI, ranking KOL, analisis
            otomatis, dan report siap kirim.
          </p>

          <div className="mt-6 flex flex-col justify-center gap-2.5 sm:flex-row">
            <button
              type="button"
              onClick={() => onNavigate("import")}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-slate-900 px-5 text-sm font-semibold text-white hover:bg-slate-800"
            >
              <Upload className="h-4 w-4" />
              Upload File Excel / CSV
            </button>
            <button
              type="button"
              onClick={onLoadDemo}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-5 text-sm font-medium text-slate-800 hover:bg-slate-50"
            >
              <PlayCircle className="h-4 w-4 text-sky-600" />
              Coba Data Simulasi
            </button>
            <button
              type="button"
              onClick={() => onNavigate("guide")}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-4 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              <BookOpen className="h-4 w-4" />
              Panduan
            </button>
          </div>
        </div>
      </section>
    );
  }

  return (
    <div className="space-y-5">
      {/* Primary KPI Grid */}
      <section aria-label="Ringkasan KPI Kampanye" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard
          label="KOL Live"
          value={formatNumber(overview.totalKolLive)}
          subValue={`Target ${formatNumber(config.targetKolCount)} KOL (${formatPercent(overview.kolDeliveryAchievementPct, 1)})`}
          icon={Users}
          accent="indigo"
          progressPct={overview.kolDeliveryAchievementPct}
        />
        <KpiCard
          label="Konten Published"
          value={formatNumber(overview.totalContentPublished)}
          subValue={`Target ${formatNumber(config.targetDeliverablesCount)} (${formatPercent(overview.contentDeliveryAchievementPct, 1)})`}
          icon={Layers}
          accent="sky"
          progressPct={overview.contentDeliveryAchievementPct}
        />
        <KpiCard
          label="Total Views"
          value={formatCompactNumber(overview.totalViews)}
          subValue={`Avg ${formatCompactNumber(overview.avgViewsPerContent)}/konten · ${formatPercent(overview.viewsAchievementPct, 1)} KPI`}
          icon={Eye}
          accent="emerald"
          progressPct={overview.viewsAchievementPct}
        />
        <KpiCard
          label="Total Engagement"
          value={formatCompactNumber(overview.totalEngagement)}
          subValue={`ER ${formatPercent(overview.overallErByViewsPct)} · Avg ${formatNumber(overview.avgEngagementPerContent)}/konten`}
          icon={Heart}
          accent="amber"
          progressPct={overview.engagementAchievementPct}
        />
      </section>

      {/* Secondary Metrics Row: Impressions, Reach, Cost Efficiency, Overall Achievement */}
      <section
        aria-label="Metrik Jangkauan dan Efisiensi Biaya"
        className="grid grid-cols-2 gap-3 lg:grid-cols-4"
      >
        <KpiCard
          label="Total Impressions"
          value={overview.totalImpressions > 0 ? formatCompactNumber(overview.totalImpressions) : "—"}
          subValue={overview.totalImpressions > 0 ? "Tercatat dari data input" : "Opsional di file sumber"}
          icon={Megaphone}
        />
        <KpiCard
          label="Total Reach"
          value={overview.totalReach > 0 ? formatCompactNumber(overview.totalReach) : "—"}
          subValue={overview.totalReach > 0 ? "Unique reach tercatat" : "Opsional di file sumber"}
          icon={Activity}
        />
        <KpiCard
          label="CPV & CPE Aktual"
          value={formatCurrencyIdr(overview.cpvActualIdr)}
          subValue={`CPE ${formatCurrencyIdr(overview.cpeIdr)} · Cost ${formatCompactNumber(overview.totalCostIdr)}`}
          icon={Target}
        />
        <KpiCard
          label="Overall Achievement"
          value={formatPercent(overview.overallCampaignAchievementPct, 1)}
          subValue={`Organic ${formatCompactNumber(overview.totalOrganicViews)} views`}
          icon={Award}
          accent="emerald"
          progressPct={overview.overallCampaignAchievementPct}
        />
      </section>

      {/* Engagement Breakdown + Best / Lowest Content */}
      <section className="grid gap-4 lg:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <h2 className="text-sm font-semibold text-slate-900">Rincian Engagement</h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Akumulasi interaksi di seluruh {formatNumber(overview.totalContentPublished)} konten
          </p>
          <div className="mt-4 grid grid-cols-2 gap-3">
            <div className="rounded-lg bg-slate-50 p-3">
              <p className="text-xs text-slate-500">Likes</p>
              <p className="mt-1 text-lg font-bold text-slate-900 tabular-nums">
                {formatNumber(overview.totalLikes)}
              </p>
            </div>
            <div className="rounded-lg bg-slate-50 p-3">
              <p className="text-xs text-slate-500">Comments</p>
              <p className="mt-1 text-lg font-bold text-slate-900 tabular-nums">
                {formatNumber(overview.totalComments)}
              </p>
            </div>
            <div className="rounded-lg bg-slate-50 p-3">
              <p className="text-xs text-slate-500">Shares</p>
              <p className="mt-1 text-lg font-bold text-slate-900 tabular-nums">
                {formatNumber(overview.totalShares)}
              </p>
            </div>
            <div className="rounded-lg bg-slate-50 p-3">
              <p className="text-xs text-slate-500">Saves</p>
              <p className="mt-1 text-lg font-bold text-slate-900 tabular-nums">
                {formatNumber(overview.totalSaves)}
              </p>
            </div>
          </div>
        </div>

        {/* Best Performing Content */}
        <div className="rounded-xl border border-emerald-200 bg-white p-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-emerald-700">
              <TrendingUp className="h-4 w-4" />
              <h2 className="text-sm font-semibold">Best Performing Content</h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate("content")}
              className="text-xs font-medium text-slate-600 hover:text-slate-900"
            >
              Lihat semua →
            </button>
          </div>

          {overview.bestContent ? (
            <div className="mt-3 space-y-2.5">
              <div>
                <p className="text-base font-bold text-slate-900">
                  @{overview.bestContent.username}
                </p>
                <p className="text-xs text-slate-500">
                  {overview.bestContent.kolCanonicalName} · {overview.bestContent.platform} ·{" "}
                  {overview.bestContent.tier}
                </p>
              </div>
              <div className="grid grid-cols-3 gap-2 rounded-lg bg-emerald-50/70 p-2.5 text-xs">
                <div>
                  <p className="text-slate-500">Views</p>
                  <p className="font-bold text-emerald-800 tabular-nums">
                    {formatNumber(overview.bestContent.actualViews)}
                  </p>
                </div>
                <div>
                  <p className="text-slate-500">Engagement</p>
                  <p className="font-bold text-emerald-800 tabular-nums">
                    {formatNumber(overview.bestContent.engagement)}
                  </p>
                </div>
                <div>
                  <p className="text-slate-500">ER Views</p>
                  <p className="font-bold text-emerald-800 tabular-nums">
                    {formatPercent(overview.bestContent.erByViewsPct)}
                  </p>
                </div>
              </div>
              {safeExternalUrl(overview.bestContent.linkPost) && (
                <a
                  href={safeExternalUrl(overview.bestContent.linkPost)!}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-medium text-sky-700 hover:underline"
                >
                  Buka Postingan <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
          ) : (
            <p className="mt-4 text-sm text-slate-400">Belum ada data konten.</p>
          )}
        </div>

        {/* Lowest Performing Content */}
        <div className="rounded-xl border border-amber-200 bg-white p-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-amber-700">
              <TrendingDown className="h-4 w-4" />
              <h2 className="text-sm font-semibold">Lowest Performing Content</h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate("content")}
              className="text-xs font-medium text-slate-600 hover:text-slate-900"
            >
              Audit →
            </button>
          </div>

          {overview.lowestContent ? (
            <div className="mt-3 space-y-2.5">
              <div>
                <p className="text-base font-bold text-slate-900">
                  @{overview.lowestContent.username}
                </p>
                <p className="text-xs text-slate-500">
                  {overview.lowestContent.kolCanonicalName} · {overview.lowestContent.platform} ·{" "}
                  {overview.lowestContent.tier}
                </p>
              </div>
              <div className="grid grid-cols-3 gap-2 rounded-lg bg-amber-50/70 p-2.5 text-xs">
                <div>
                  <p className="text-slate-500">Views</p>
                  <p className="font-bold text-amber-900 tabular-nums">
                    {formatNumber(overview.lowestContent.actualViews)}
                  </p>
                </div>
                <div>
                  <p className="text-slate-500">Engagement</p>
                  <p className="font-bold text-amber-900 tabular-nums">
                    {formatNumber(overview.lowestContent.engagement)}
                  </p>
                </div>
                <div>
                  <p className="text-slate-500">ER Views</p>
                  <p className="font-bold text-amber-900 tabular-nums">
                    {formatPercent(overview.lowestContent.erByViewsPct)}
                  </p>
                </div>
              </div>
              {safeExternalUrl(overview.lowestContent.linkPost) && (
                <a
                  href={safeExternalUrl(overview.lowestContent.linkPost)!}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-medium text-sky-700 hover:underline"
                >
                  Periksa Postingan <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
          ) : (
            <p className="mt-4 text-sm text-slate-400">Belum ada data konten.</p>
          )}
        </div>
      </section>

      {/* Charts Grid: Platform + Tier + Phase + Persona */}
      <section className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <h2 className="text-sm font-semibold text-slate-900">Distribusi Performa per Platform</h2>
          <p className="mb-4 mt-0.5 text-xs text-slate-500">
            Perbandingan kontribusi views & rata-rata per konten antar platform
          </p>
          <PlatformDistributionChart data={platforms} />
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Performa per Kategori Tier KOL</h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Nano, Micro, Mid, dan Macro berdasarkan total views & ER
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate("kols")}
              className="text-xs font-medium text-sky-700 hover:underline"
            >
              Detail KOL →
            </button>
          </div>
          <TierComparisonChart data={tiers} />
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <h2 className="text-sm font-semibold text-slate-900">Phase Pacing (Planned vs Actual)</h2>
          <p className="mb-3 mt-0.5 text-xs text-slate-500">
            Pelacakan delivery konten mingguan per fase campaign
          </p>
          <PhasePacingChart phases={phases} />
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <h2 className="text-sm font-semibold text-slate-900">Performa per Persona / Niche KOL</h2>
          <p className="mb-3 mt-0.5 text-xs text-slate-500">
            Realisasi KOL dibanding kuota target & total views per persona
          </p>
          <PersonaBreakdownList data={personas} />
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 lg:col-span-2">
          <h2 className="text-sm font-semibold text-slate-900">
            Tren Views Harian (Berdasarkan Tanggal Posting)
          </h2>
          <p className="mb-3 mt-0.5 text-xs text-slate-500">
            Distribusi views harian untuk memantau lonjakan performa selama campaign berjalan
          </p>
          <DailyTrendChart data={dailyTrend} />
        </div>
      </section>

      {/* Automated Insights & Recommendations */}
      <section className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="mb-3 flex items-center gap-2">
          <Lightbulb className="h-4 w-4 text-amber-500" />
          <h2 className="text-sm font-semibold text-slate-900">
            Automated Campaign Insights & Recommendations
          </h2>
        </div>

        <div className="grid gap-3 md:grid-cols-2">
          {insights.map((ins) => {
            const style = INSIGHT_STYLE[ins.severity];
            const Icon = style.icon;
            return (
              <div key={ins.id} className={`rounded-lg border p-3.5 ${style.border}`}>
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2">
                    <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${style.iconColor}`} />
                    <h3 className="text-sm font-semibold text-slate-900">{ins.title}</h3>
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${style.badge}`}
                  >
                    {ins.metricBadge}
                  </span>
                </div>
                <p className="mt-1.5 text-xs text-slate-700">{ins.detail}</p>
                <p className="mt-2 border-t border-slate-200/70 pt-2 text-xs font-medium text-slate-800">
                  Rekomendasi: {ins.recommendation}
                </p>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
