import {
  BarChart3,
  BookOpen,
  Download,
  FileSpreadsheet,
  LayoutDashboard,
  Layers,
  Upload,
  Users,
} from "lucide-react";
import { lazy, Suspense, useState } from "react";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { FilterBar } from "./components/FilterBar";
import { FolderBar } from "./components/FolderBar";
import { OverviewPage } from "./pages/OverviewPage";
import { KolPerformancePage } from "./pages/KolPerformancePage";
import { ContentPerformancePage } from "./pages/ContentPerformancePage";
import { ReportExportPage } from "./pages/ReportExportPage";
import { GuidePage } from "./pages/GuidePage";
import { detectRuntimePlatform, triggerFileDownload } from "./platform/capabilities";
import { useCampaignStore } from "./store/campaignStore";

const ImportDataPage = lazy(() =>
  import("./pages/ImportDataPage").then((m) => ({ default: m.ImportDataPage }))
);

type TabId = "overview" | "kols" | "content" | "import" | "export" | "guide";

const BOTTOM_NAV_ITEMS: Array<{
  id: Exclude<TabId, "guide">;
  label: string;
  shortLabel: string;
  icon: typeof LayoutDashboard;
}> = [
  { id: "overview", label: "Overview", shortLabel: "Overview", icon: LayoutDashboard },
  { id: "kols", label: "KOL Performance", shortLabel: "KOL", icon: Users },
  { id: "content", label: "Content", shortLabel: "Konten", icon: Layers },
  { id: "import", label: "Import Data", shortLabel: "Import", icon: Upload },
  { id: "export", label: "KPI & Export", shortLabel: "Report", icon: FileSpreadsheet },
];

const SIDEBAR_NAV_ITEMS: Array<{
  id: TabId;
  label: string;
  icon: typeof LayoutDashboard;
}> = [
  ...BOTTOM_NAV_ITEMS,
  { id: "guide", label: "Panduan Pemakaian", icon: BookOpen },
];

function DashboardShell() {
  const [activeTab, setActiveTab] = useState<TabId>("overview");
  const [runtimePlatform] = useState(() => detectRuntimePlatform());
  const store = useCampaignStore();

  const handleQuickExport = async () => {
    const { exportFinalReportXlsxBlob } = await import("./core/excelIO");
    const blob = exportFinalReportXlsxBlob(store.dataset);
    const safeName = store.dataset.config.projectCode.replace(/[^a-zA-Z0-9_-]+/g, "_");
    triggerFileDownload(blob, `${safeName}_Final_Report.xlsx`);
  };

  const showGlobalFilters =
    store.dataset.deliverables.length > 0 &&
    (activeTab === "overview" || activeTab === "kols" || activeTab === "content");
  const isSampleDemo = store.dataset.sourceFileName.startsWith("Simulasi");

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 lg:flex">
      {/* Desktop Sidebar */}
      <aside className="no-print hidden lg:flex lg:w-64 lg:shrink-0 lg:flex-col lg:border-r lg:border-slate-200 lg:bg-white">
        <div className="flex h-16 items-center gap-2.5 border-b border-slate-200 px-5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-900 text-sky-400">
            <BarChart3 className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <p className="truncate text-sm font-bold tracking-tight text-slate-900">KOL Pulse</p>
            <p className="truncate text-[11px] text-slate-500">Analytics & Reporting</p>
          </div>
        </div>

        <nav aria-label="Navigasi Utama" className="flex-1 space-y-1 p-3">
          {SIDEBAR_NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`flex min-h-[44px] w-full items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors ${
                  active
                    ? "bg-slate-900 text-white"
                    : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="border-t border-slate-200 p-4 text-xs">
          <p className="font-semibold text-slate-800">{store.dataset.config.brandName}</p>
          <p className="mt-0.5 truncate text-slate-500">
            {store.dataset.config.subCategory} · {store.dataset.config.gridMonth}
          </p>
          <div className="mt-2 inline-flex items-center rounded bg-slate-100 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-slate-600">
            Mode: {runtimePlatform}
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Sticky Top Header (Safe-Area Ready for iOS Notch / Dynamic Island) */}
        <header className="safe-pt sticky top-0 z-30 border-b border-slate-200 bg-white/95 px-4 pb-3 backdrop-blur-sm lg:px-6 lg:py-3">
          <div className="mx-auto flex max-w-7xl items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="truncate text-base font-bold text-slate-900 lg:text-lg">
                  {store.dataset.config.brandName} — {store.dataset.config.subCategory}
                </h1>
                {isSampleDemo && (
                  <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-800">
                    Demo
                  </span>
                )}
                <span className="hidden rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 sm:inline-block">
                  {store.dataset.config.gridMonth}
                </span>
              </div>
              <p className="truncate text-xs text-slate-500">
                Sumber: {store.dataset.sourceFileName}
              </p>
            </div>

            <div className="no-print flex items-center gap-2">
              <button
                type="button"
                onClick={() => setActiveTab("guide")}
                aria-label="Panduan Pemakaian"
                className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium lg:hidden ${
                  activeTab === "guide"
                    ? "border-slate-900 bg-slate-900 text-white"
                    : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                <BookOpen className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Panduan</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("import")}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <Upload className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Upload Excel/CSV</span>
              </button>
              <button
                type="button"
                onClick={() => void handleQuickExport()}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800"
              >
                <Download className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Export XLSX</span>
              </button>
            </div>
          </div>
        </header>

        {/* Page Body */}
        <main className="mx-auto w-full max-w-7xl flex-1 space-y-4 px-4 pb-24 pt-4 lg:px-6 lg:pb-8">
          <FolderBar
            folders={store.folders}
            activeFolder={store.activeFolder}
            purgedCount={store.purgedFoldersCount}
            onSelect={store.selectFolder}
            onCreate={(name) => {
              store.createFolder(name);
            }}
            onDelete={store.deleteFolder}
          />

          {showGlobalFilters && (
            <FilterBar
              filters={store.filters}
              onChange={store.setFilters}
              onReset={store.resetFilters}
              personas={store.availablePersonas}
              phases={store.availablePhases}
              totalShowing={store.filteredDeliverables.length}
              totalAll={store.dataset.deliverables.length}
            />
          )}

          {activeTab === "overview" && (
            <OverviewPage
              config={store.dataset.config}
              overview={store.overview}
              tiers={store.tierBreakdown}
              platforms={store.platformBreakdown}
              phases={store.dataset.phasePacing}
              personas={store.personaBreakdown}
              dailyTrend={store.dailyTrend}
              insights={store.insights}
              totalDatasetRows={store.dataset.deliverables.length}
              onLoadDemo={store.resetToSample}
              onNavigate={setActiveTab}
            />
          )}

          {activeTab === "kols" && (
            <KolPerformancePage kols={store.kolSummaries} tiers={store.tierBreakdown} />
          )}

          {activeTab === "content" && (
            <ContentPerformancePage
              rows={store.filteredDeliverables}
              bestContent={store.overview.bestContent}
              lowestContent={store.overview.lowestContent}
              onUpdateDeliverable={store.updateDeliverable}
            />
          )}

          {activeTab === "import" && (
            <Suspense
              fallback={
                <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
                  Memuat modul import Excel/CSV...
                </div>
              }
            >
              <ImportDataPage
                currentDataset={store.dataset}
                activeFolderName={store.activeFolder.name}
                onApplyDataset={store.setDataset}
                onScrapedItems={store.appendScrapedDeliverables}
                onLoadDemo={store.resetToSample}
                onClearData={store.clearDataset}
                onDoneNavigate={() => setActiveTab("overview")}
              />
            </Suspense>
          )}

          {activeTab === "export" && (
            <ReportExportPage
              dataset={store.dataset}
              overview={store.overview}
              onUpdateConfig={store.updateConfig}
            />
          )}

          {activeTab === "guide" && <GuidePage onNavigate={setActiveTab} />}
        </main>
      </div>

      {/* Mobile & iOS Bottom Tab Bar (Safe-Area Bottom Ready) */}
      <nav
        aria-label="Navigasi Mobile"
        className="no-print safe-pb fixed inset-x-0 bottom-0 z-40 border-t border-slate-200 bg-white/95 backdrop-blur-md lg:hidden"
      >
        <div className="grid grid-cols-5">
          {BOTTOM_NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`flex min-h-[52px] flex-col items-center justify-center gap-0.5 px-1 py-1.5 text-[11px] font-medium transition-colors ${
                  active ? "text-slate-900" : "text-slate-400 hover:text-slate-700"
                }`}
              >
                <Icon className={`h-5 w-5 ${active ? "stroke-[2.2]" : "stroke-[1.75]"}`} />
                <span>{item.shortLabel}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </div>
  );
}

export function App() {
  return (
    <ErrorBoundary>
      <DashboardShell />
    </ErrorBoundary>
  );
}
