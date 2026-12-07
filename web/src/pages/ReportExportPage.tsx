import {
  Check,
  Download,
  FileDown,
  FileSpreadsheet,
  FileText,
  Presentation,
  Printer,
} from "lucide-react";
import { useState } from "react";
import {
  formatCompactNumber,
  formatCurrencyIdr,
  formatNumber,
  formatPercent,
} from "../core/formatters";
import type {
  CampaignConfig,
  CampaignDataset,
  CampaignOverviewMetrics,
} from "../core/types";
import { triggerFileDownload } from "../platform/capabilities";

interface ReportExportPageProps {
  dataset: CampaignDataset;
  overview: CampaignOverviewMetrics;
  onUpdateConfig: (patch: Partial<CampaignConfig>) => void;
}

export function ReportExportPage({
  dataset,
  overview,
  onUpdateConfig,
}: ReportExportPageProps) {
  const { config } = dataset;
  const [savedNotice, setSavedNotice] = useState(false);
  const [exportingType, setExportingType] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  const safePrefix = config.projectCode.replace(/[^a-zA-Z0-9_-]+/g, "_") || "KOL_Campaign";

  const handleSaveTargets = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    onUpdateConfig({
      brandName: String(form.get("brandName") ?? config.brandName).trim() || config.brandName,
      subCategory: String(form.get("subCategory") ?? config.subCategory).trim(),
      gridMonth: String(form.get("gridMonth") ?? config.gridMonth).trim(),
      targetKolCount: Math.max(1, Number(form.get("targetKolCount")) || config.targetKolCount),
      targetDeliverablesCount: Math.max(
        1,
        Number(form.get("targetDeliverablesCount")) || config.targetDeliverablesCount
      ),
      targetViewsKpi: Math.max(1, Number(form.get("targetViewsKpi")) || config.targetViewsKpi),
      targetEngagementKpi: Math.max(
        1,
        Number(form.get("targetEngagementKpi")) || config.targetEngagementKpi
      ),
      budgetIdr: Math.max(0, Number(form.get("budgetIdr")) || 0),
    });
    setSavedNotice(true);
    window.setTimeout(() => setSavedNotice(false), 2500);
  };

  const runExport = async (kind: string, task: () => Promise<void>) => {
    setExportError(null);
    setExportingType(kind);
    try {
      await task();
    } catch (err) {
      setExportError(err instanceof Error ? err.message : "Gagal mengekspor laporan.");
    } finally {
      setExportingType(null);
    }
  };

  const handleExportXlsx = () =>
    runExport("xlsx", async () => {
      const { exportFinalReportXlsxBlob } = await import("../core/excelIO");
      const blob = exportFinalReportXlsxBlob(dataset);
      triggerFileDownload(blob, `${safePrefix}_Final_Report.xlsx`);
    });

  const handleExportPdf = () =>
    runExport("pdf", async () => {
      const { exportCampaignPdfBlob } = await import("../core/reportExport");
      const blob = exportCampaignPdfBlob(dataset);
      triggerFileDownload(blob, `${safePrefix}_Campaign_Report.pdf`);
    });

  const handleExportPptx = () =>
    runExport("pptx", async () => {
      const { exportCampaignPptxBlob } = await import("../core/reportExport");
      const blob = await exportCampaignPptxBlob(dataset);
      triggerFileDownload(blob, `${safePrefix}_Presentation_Deck.pptx`);
    });

  const handleExportCsv = () =>
    runExport("csv", async () => {
      const { exportDeliverablesCsvBlob } = await import("../core/excelIO");
      const blob = exportDeliverablesCsvBlob(dataset);
      triggerFileDownload(blob, `${safePrefix}_Deliverables.csv`);
    });

  const handlePrintPdf = () => {
    window.print();
  };

  return (
    <div className="space-y-5">
      {/* KPI Target & Achievement Scorecard */}
      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="text-base font-semibold text-slate-900">
          Campaign KPI & Target Achievement Scorecard
        </h2>
        <p className="mt-0.5 text-xs text-slate-500">
          Target vs realisasi aktual untuk siap dipresentasikan ke client
        </p>

        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-lg border border-slate-100 bg-slate-50 p-3">
            <p className="text-xs text-slate-500">KOL Delivery</p>
            <p className="mt-1 text-lg font-bold text-slate-900 tabular-nums">
              {formatNumber(overview.totalKolLive)} / {formatNumber(config.targetKolCount)}
            </p>
            <p className="mt-0.5 text-xs font-semibold text-emerald-700 tabular-nums">
              {formatPercent(overview.kolDeliveryAchievementPct, 1)} achieved
            </p>
          </div>
          <div className="rounded-lg border border-slate-100 bg-slate-50 p-3">
            <p className="text-xs text-slate-500">Views Achievement</p>
            <p className="mt-1 text-lg font-bold text-slate-900 tabular-nums">
              {formatCompactNumber(overview.totalViews)} / {formatCompactNumber(config.targetViewsKpi)}
            </p>
            <p className="mt-0.5 text-xs font-semibold text-sky-700 tabular-nums">
              {formatPercent(overview.viewsAchievementPct, 1)} achieved
            </p>
          </div>
          <div className="rounded-lg border border-slate-100 bg-slate-50 p-3">
            <p className="text-xs text-slate-500">Engagement Achievement</p>
            <p className="mt-1 text-lg font-bold text-slate-900 tabular-nums">
              {formatCompactNumber(overview.totalEngagement)} /{" "}
              {formatCompactNumber(config.targetEngagementKpi)}
            </p>
            <p className="mt-0.5 text-xs font-semibold text-indigo-700 tabular-nums">
              {formatPercent(overview.engagementAchievementPct, 1)} achieved
            </p>
          </div>
          <div className="rounded-lg border border-slate-100 bg-slate-50 p-3">
            <p className="text-xs text-slate-500">Overall Campaign Score</p>
            <p className="mt-1 text-lg font-bold text-slate-900 tabular-nums">
              {formatPercent(overview.overallCampaignAchievementPct, 1)}
            </p>
            <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
              Budget: {formatCurrencyIdr(config.budgetIdr)}
            </p>
          </div>
        </div>
      </section>

      {/* Export Actions */}
      <section className="no-print rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="text-base font-semibold text-slate-900">Export Client-Ready Report</h2>
        <p className="mt-0.5 text-xs text-slate-500">
          Unduh laporan otomatis ke Excel, PDF, PowerPoint, atau CSV tanpa perlu rekap manual.
        </p>

        {exportError && (
          <p role="alert" className="mt-3 rounded-lg bg-rose-50 p-2.5 text-xs text-rose-700">
            {exportError}
          </p>
        )}

        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <button
            type="button"
            disabled={exportingType !== null}
            onClick={() => void handleExportXlsx()}
            className="flex min-h-[56px] items-center gap-3 rounded-xl border border-slate-200 bg-slate-900 p-4 text-left text-white transition-colors hover:bg-slate-800 disabled:opacity-60"
          >
            <FileSpreadsheet className="h-5 w-5 shrink-0 text-emerald-400" />
            <div>
              <p className="text-sm font-semibold">
                {exportingType === "xlsx" ? "Menyiapkan Excel..." : "Export Excel (.xlsx)"}
              </p>
              <p className="text-[11px] text-slate-300">
                Overview + KOL Ranking + 44-Kolom Final Report
              </p>
            </div>
          </button>

          <button
            type="button"
            disabled={exportingType !== null}
            onClick={() => void handleExportPptx()}
            className="flex min-h-[56px] items-center gap-3 rounded-xl border border-slate-200 bg-white p-4 text-left text-slate-900 transition-colors hover:bg-slate-50 disabled:opacity-60"
          >
            <Presentation className="h-5 w-5 shrink-0 text-amber-600" />
            <div>
              <p className="text-sm font-semibold">
                {exportingType === "pptx" ? "Menyiapkan Slide..." : "Export PowerPoint (.pptx)"}
              </p>
              <p className="text-[11px] text-slate-500">
                5 Slide Executive Deck siap presentasi client
              </p>
            </div>
          </button>

          <button
            type="button"
            disabled={exportingType !== null}
            onClick={() => void handleExportPdf()}
            className="flex min-h-[56px] items-center gap-3 rounded-xl border border-slate-200 bg-white p-4 text-left text-slate-900 transition-colors hover:bg-slate-50 disabled:opacity-60"
          >
            <FileDown className="h-5 w-5 shrink-0 text-rose-600" />
            <div>
              <p className="text-sm font-semibold">
                {exportingType === "pdf" ? "Menyiapkan PDF..." : "Export PDF (.pdf)"}
              </p>
              <p className="text-[11px] text-slate-500">
                Unduh file PDF ringkasan eksekutif & KPI
              </p>
            </div>
          </button>

          <button
            type="button"
            disabled={exportingType !== null}
            onClick={() => void handleExportCsv()}
            className="flex min-h-[56px] items-center gap-3 rounded-xl border border-slate-200 bg-white p-4 text-left text-slate-900 transition-colors hover:bg-slate-50 disabled:opacity-60"
          >
            <Download className="h-5 w-5 shrink-0 text-sky-600" />
            <div>
              <p className="text-sm font-semibold">Export CSV (.csv)</p>
              <p className="text-[11px] text-slate-500">
                Data mentah bersih kompatibel Excel & GSheets
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={handlePrintPdf}
            className="flex min-h-[56px] items-center gap-3 rounded-xl border border-slate-200 bg-white p-4 text-left text-slate-900 transition-colors hover:bg-slate-50"
          >
            <Printer className="h-5 w-5 shrink-0 text-indigo-600" />
            <div>
              <p className="text-sm font-semibold">Cetak Halaman</p>
              <p className="text-[11px] text-slate-500">
                Print langsung atau Save via dialog browser
              </p>
            </div>
          </button>
        </div>
      </section>

      {/* Edit Campaign KPI Parameters */}
      <section className="no-print rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex items-center gap-2">
          <FileText className="h-4 w-4 text-slate-600" />
          <h2 className="text-sm font-semibold text-slate-900">
            Pengaturan Target KPI & Metadata Campaign
          </h2>
        </div>

        <form onSubmit={handleSaveTargets} className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="text-xs">
            <span className="font-medium text-slate-700">Brand / Campaign</span>
            <input
              name="brandName"
              defaultValue={config.brandName}
              className="mt-1 min-h-[42px] w-full rounded-lg border border-slate-200 px-3 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
            />
          </label>
          <label className="text-xs">
            <span className="font-medium text-slate-700">Sub Category / Produk</span>
            <input
              name="subCategory"
              defaultValue={config.subCategory}
              className="mt-1 min-h-[42px] w-full rounded-lg border border-slate-200 px-3 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
            />
          </label>
          <label className="text-xs">
            <span className="font-medium text-slate-700">Periode / Bulan</span>
            <input
              name="gridMonth"
              defaultValue={config.gridMonth}
              className="mt-1 min-h-[42px] w-full rounded-lg border border-slate-200 px-3 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
            />
          </label>
          <label className="text-xs">
            <span className="font-medium text-slate-700">Budget Campaign (IDR)</span>
            <input
              name="budgetIdr"
              type="number"
              min={0}
              defaultValue={config.budgetIdr}
              className="mt-1 min-h-[42px] w-full rounded-lg border border-slate-200 px-3 text-sm text-slate-900 tabular-nums focus:border-slate-900 focus:outline-none"
            />
          </label>
          <label className="text-xs">
            <span className="font-medium text-slate-700">Target KOL</span>
            <input
              name="targetKolCount"
              type="number"
              min={1}
              defaultValue={config.targetKolCount}
              className="mt-1 min-h-[42px] w-full rounded-lg border border-slate-200 px-3 text-sm text-slate-900 tabular-nums focus:border-slate-900 focus:outline-none"
            />
          </label>
          <label className="text-xs">
            <span className="font-medium text-slate-700">Target Deliverables</span>
            <input
              name="targetDeliverablesCount"
              type="number"
              min={1}
              defaultValue={config.targetDeliverablesCount}
              className="mt-1 min-h-[42px] w-full rounded-lg border border-slate-200 px-3 text-sm text-slate-900 tabular-nums focus:border-slate-900 focus:outline-none"
            />
          </label>
          <label className="text-xs">
            <span className="font-medium text-slate-700">Target KPI Views</span>
            <input
              name="targetViewsKpi"
              type="number"
              min={1}
              defaultValue={config.targetViewsKpi}
              className="mt-1 min-h-[42px] w-full rounded-lg border border-slate-200 px-3 text-sm text-slate-900 tabular-nums focus:border-slate-900 focus:outline-none"
            />
          </label>
          <label className="text-xs">
            <span className="font-medium text-slate-700">Target KPI Engagement</span>
            <input
              name="targetEngagementKpi"
              type="number"
              min={1}
              defaultValue={config.targetEngagementKpi}
              className="mt-1 min-h-[42px] w-full rounded-lg border border-slate-200 px-3 text-sm text-slate-900 tabular-nums focus:border-slate-900 focus:outline-none"
            />
          </label>

          <div className="flex items-center gap-3 pt-2 sm:col-span-2 lg:col-span-4">
            <button
              type="submit"
              className="min-h-[44px] rounded-lg bg-slate-900 px-5 text-xs font-semibold text-white hover:bg-slate-800"
            >
              Simpan Perubahan Target
            </button>
            {savedNotice && (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                <Check className="h-4 w-4" />
                Target KPI diperbarui
              </span>
            )}
          </div>
        </form>
      </section>
    </div>
  );
}
