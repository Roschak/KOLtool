import {
  BarChart3,
  BookOpen,
  Bot,
  Download,
  FileSpreadsheet,
  LayoutDashboard,
  Layers,
  LogOut,
  Moon,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  Upload,
  Users,
} from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { DisplaySettingsModal } from "./components/DisplaySettingsModal";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { FilterBar } from "./components/FilterBar";
import { FolderBar } from "./components/FolderBar";
import { LoginGate } from "./components/LoginGate";
import { OverviewPage } from "./pages/OverviewPage";
import { KolPerformancePage } from "./pages/KolPerformancePage";
import { ContentPerformancePage } from "./pages/ContentPerformancePage";
import { AutoScraperPage } from "./pages/AutoScraperPage";
import { AccountSecurityPage } from "./pages/AccountSecurityPage";
import { ReportExportPage } from "./pages/ReportExportPage";
import { GuidePage } from "./pages/GuidePage";
import {
  BackendUnauthorizedError,
  backendFetchDevices,
  backendHeartbeat,
  backendLogout,
  loadSavedBackendSession,
  saveBackendSession,
  type BackendAuthSession,
  type BackendDeviceInfo,
} from "./platform/backendClient";
import { detectRuntimePlatform, triggerFileDownload } from "./platform/capabilities";
import { useCampaignStore } from "./store/campaignStore";
import {
  DEFAULT_USER_PREFERENCES,
  resolveEffectiveDark,
  useUserPreferences,
  type UserPreferences,
} from "./store/preferencesStore";

const ImportDataPage = lazy(() =>
  import("./pages/ImportDataPage").then((m) => ({ default: m.ImportDataPage }))
);

export type TabId =
  | "overview"
  | "kols"
  | "content"
  | "scraper"
  | "import"
  | "export"
  | "account"
  | "guide";

const BOTTOM_NAV_ITEMS: Array<{
  id: Exclude<TabId, "guide" | "account">;
  label: string;
  shortLabel: string;
  icon: typeof LayoutDashboard;
}> = [
  { id: "overview", label: "Overview", shortLabel: "Overview", icon: LayoutDashboard },
  { id: "kols", label: "KOL Performance", shortLabel: "KOL", icon: Users },
  { id: "content", label: "Content", shortLabel: "Konten", icon: Layers },
  { id: "scraper", label: "Auto-Scraper", shortLabel: "Scraper", icon: Bot },
  { id: "import", label: "Import Data", shortLabel: "Import", icon: Upload },
  { id: "export", label: "KPI & Export", shortLabel: "Report", icon: FileSpreadsheet },
];

interface DashboardShellProps {
  session: BackendAuthSession;
  onSessionUpdate: (next: BackendAuthSession) => void;
  onSignedOut: (notice?: string) => void;
  prefs?: UserPreferences;
  onUpdatePrefs?: (patch: Partial<UserPreferences>) => void;
  onResetPrefs?: () => void;
  onToggleDarkLight?: () => void;
}

export function DashboardShell({
  session,
  onSessionUpdate,
  onSignedOut,
  prefs = DEFAULT_USER_PREFERENCES,
  onUpdatePrefs,
  onResetPrefs,
  onToggleDarkLight,
}: DashboardShellProps) {
  const isSuperadmin = session.role === "superadmin";
  const [activeTab, setActiveTab] = useState<TabId>(() =>
    isSuperadmin ? "account" : prefs.defaultTab
  );
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [runtimePlatform] = useState(() => detectRuntimePlatform());
  const [onlyOnlineDevices, setOnlyOnlineDevices] = useState(true);
  const [devices, setDevices] = useState<BackendDeviceInfo[]>(() => session.activeDevices ?? []);
  const store = useCampaignStore(
    session.email,
    isSuperadmin ? null : session,
    prefs.realtimeSyncSec * 1000
  );
  const isDarkActive = resolveEffectiveDark(prefs.theme);

  useEffect(() => {
    setActiveTab(isSuperadmin ? "account" : prefs.defaultTab);
  }, [session.token, isSuperadmin]);

  const refreshDevices = useCallback(
    async (onlineOnlyVal = onlyOnlineDevices) => {
      try {
        const info = await backendFetchDevices(session, onlineOnlyVal);
        setDevices(info.devices);
        const updated: BackendAuthSession = {
          ...session,
          maxDevices: info.maxDevices,
          connectedCount: info.connectedCount,
          onlineCount: info.onlineCount,
          activeDevices: info.devices,
        };
        onSessionUpdate(updated);
        saveBackendSession(updated);
      } catch (err) {
        if (err instanceof BackendUnauthorizedError) {
          saveBackendSession(null);
          onSignedOut("Sesi Anda sudah berakhir atau dicabut. Silakan login kembali.");
        }
      }
    },
    [session, onlyOnlineDevices, onSessionUpdate, onSignedOut]
  );

  useEffect(() => {
    let cancelled = false;
    void refreshDevices(onlyOnlineDevices);

    const timer = window.setInterval(() => {
      if (cancelled) return;
      void backendHeartbeat(session)
        .then((info) => {
          if (cancelled) return;
          setDevices(
            onlyOnlineDevices ? info.devices.filter((d) => d.is_online !== false) : info.devices
          );
          const updated: BackendAuthSession = {
            ...session,
            maxDevices: info.maxDevices,
            connectedCount: info.connectedCount,
            onlineCount: info.onlineCount,
            activeDevices: info.devices,
          };
          onSessionUpdate(updated);
          saveBackendSession(updated);
        })
        .catch((err) => {
          if (!cancelled && err instanceof BackendUnauthorizedError) {
            saveBackendSession(null);
            onSignedOut("Sesi Anda sudah berakhir atau dicabut. Silakan login kembali.");
          }
        });
    }, 60_000);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [session.token, onlyOnlineDevices]);

  const handleLogout = async () => {
    await backendLogout(session);
    onSignedOut();
  };

  const handleQuickExport = async () => {
    const { exportFinalReportXlsxBlob } = await import("./core/excelIO");
    const blob = exportFinalReportXlsxBlob(store.dataset);
    const safeName = store.dataset.config.projectCode.replace(/[^a-zA-Z0-9_-]+/g, "_");
    triggerFileDownload(blob, `${safeName}_Final_Report.xlsx`);
  };

  const sidebarItems: Array<{ id: TabId; label: string; icon: typeof LayoutDashboard }> = isSuperadmin
    ? [
        { id: "account", label: "Kelola Akun & Sistem", icon: ShieldCheck },
        { id: "guide", label: "Panduan Pemakaian", icon: BookOpen },
      ]
    : [
        ...BOTTOM_NAV_ITEMS,
        { id: "account", label: "Akun & Device", icon: ShieldCheck },
        { id: "guide", label: "Panduan Pemakaian", icon: BookOpen },
      ];

  const showGlobalFilters =
    !isSuperadmin &&
    store.dataset.deliverables.length > 0 &&
    (activeTab === "overview" || activeTab === "kols" || activeTab === "content");
  const isSampleDemo = !isSuperadmin && store.dataset.sourceFileName.startsWith("Simulasi");

  return (
    <div className="min-h-screen overflow-x-clip bg-slate-50 text-slate-900 lg:flex">
      {/* Desktop Sidebar */}
      <aside className="kol-sidebar no-print hidden lg:sticky lg:top-0 lg:flex lg:h-screen lg:w-64 lg:shrink-0 lg:flex-col lg:overflow-y-auto lg:border-r lg:border-slate-200 lg:bg-white">
        <div className="flex h-16 items-center gap-2.5 border-b border-slate-200 px-5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-900 text-sky-400">
            <BarChart3 className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <p className="truncate text-sm font-bold tracking-tight text-slate-900">KOL Pulse</p>
            <p className="truncate text-[11px] text-slate-500">
              {isSuperadmin ? "Superadmin Console" : "Analytics & Auto-Scraper"}
            </p>
          </div>
        </div>

        <nav aria-label="Navigasi Utama" className="space-y-1 p-3">
          {sidebarItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`flex min-h-[42px] w-full items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors ${
                  active
                    ? "bg-slate-900 text-white"
                    : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="mt-2 space-y-2 border-t border-slate-200 p-4 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate font-semibold text-slate-800">{session.email}</span>
            <span className="shrink-0 rounded bg-indigo-100 px-1.5 py-0.5 text-[10px] font-bold uppercase text-indigo-800">
              {session.role}
            </span>
          </div>
          <p className="text-[11px] text-slate-500">
            {session.connectedCount}/{session.maxDevices} device · {session.onlineCount} online ·{" "}
            {runtimePlatform}
          </p>
          <div className="grid grid-cols-2 gap-2">
            {onToggleDarkLight && (
              <button
                type="button"
                onClick={onToggleDarkLight}
                className="inline-flex min-h-[34px] items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                {isDarkActive ? <Sun className="h-3.5 w-3.5 text-amber-500" /> : <Moon className="h-3.5 w-3.5" />}
                {isDarkActive ? "Terang" : "Dark"}
              </button>
            )}
            {onUpdatePrefs && (
              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                className="inline-flex min-h-[34px] items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                Tampilan
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => void handleLogout()}
            className="inline-flex min-h-[34px] w-full items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <LogOut className="h-3.5 w-3.5" />
            Logout Device
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="safe-pt sticky top-0 z-30 border-b border-slate-200 bg-white/95 px-4 pb-3 backdrop-blur-sm lg:px-6 lg:py-3">
          <div className="mx-auto flex max-w-7xl items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="truncate text-base font-bold text-slate-900 lg:text-lg">
                  {isSuperadmin
                    ? "Panel Kontrol Superadmin — Akun & Pengaturan"
                    : `${store.dataset.config.brandName} — ${store.dataset.config.subCategory}`}
                </h1>
                {isSampleDemo && (
                  <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-800">
                    Demo
                  </span>
                )}
                {!isSuperadmin && (
                  <span className="hidden rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 sm:inline-block">
                    {store.dataset.config.gridMonth}
                  </span>
                )}
              </div>
              <p className="truncate text-xs text-slate-500">
                {isSuperadmin
                  ? `Mode Khusus Admin Sistem · Akun: ${session.email} (${session.role})`
                  : `Sumber: ${store.dataset.sourceFileName} · Akun: ${session.email} (${session.role})`}
              </p>
            </div>

            <div className="no-print flex shrink-0 items-center gap-1.5 sm:gap-2">
              {onToggleDarkLight && (
                <button
                  type="button"
                  onClick={onToggleDarkLight}
                  aria-label={isDarkActive ? "Beralih ke Mode Terang" : "Beralih ke Dark Mode"}
                  title={isDarkActive ? "Mode Terang" : "Dark Mode"}
                  className="inline-flex min-h-[38px] items-center justify-center rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  {isDarkActive ? (
                    <Sun className="h-3.5 w-3.5 text-amber-500" />
                  ) : (
                    <Moon className="h-3.5 w-3.5" />
                  )}
                </button>
              )}
              {onUpdatePrefs && (
                <button
                  type="button"
                  onClick={() => setSettingsOpen(true)}
                  aria-label="Pengaturan Tampilan & Kecerahan"
                  title="Kecerahan, Dark Mode & Pengaturan"
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  <span className="hidden md:inline">Tampilan</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setActiveTab("guide")}
                aria-label="Panduan Pemakaian"
                className={`inline-flex min-h-[38px] items-center justify-center rounded-lg border px-2.5 text-xs font-medium lg:hidden ${
                  activeTab === "guide"
                    ? "border-slate-900 bg-slate-900 text-white"
                    : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                <BookOpen className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("account")}
                aria-label="Akun & Superadmin"
                className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium lg:hidden ${
                  activeTab === "account"
                    ? "border-slate-900 bg-slate-900 text-white"
                    : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Akun</span>
              </button>
              {!isSuperadmin && (
                <>
                  <button
                    type="button"
                    onClick={() => setActiveTab("scraper")}
                    className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border px-3 text-xs font-medium ${
                      activeTab === "scraper"
                        ? "border-sky-700 bg-sky-700 text-white"
                        : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    <Bot className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">Auto-Scraper</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleQuickExport()}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">Export XLSX</span>
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => void handleLogout()}
                aria-label="Logout"
                className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50 lg:hidden"
              >
                <LogOut className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </header>

        {/* Page Body */}
        <main className="mx-auto w-full max-w-7xl flex-1 space-y-4 px-4 pb-24 pt-4 lg:px-6 lg:pb-8">
          {!isSuperadmin && (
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
          )}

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

          {!isSuperadmin && activeTab === "overview" && (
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

          {!isSuperadmin && activeTab === "kols" && (
            <KolPerformancePage kols={store.kolSummaries} tiers={store.tierBreakdown} />
          )}

          {!isSuperadmin && activeTab === "content" && (
            <ContentPerformancePage
              rows={store.filteredDeliverables}
              bestContent={store.overview.bestContent}
              lowestContent={store.overview.lowestContent}
              onUpdateDeliverable={store.updateDeliverable}
            />
          )}

          {!isSuperadmin && activeTab === "scraper" && (
            <AutoScraperPage
              session={session}
              activeFolderName={store.activeFolder.name}
              currentDataset={store.dataset}
              defaultPlatform={prefs.defaultScraperPlatform}
              defaultMaxItems={prefs.defaultScraperMaxItems}
              onScrapedItems={store.appendScrapedDeliverables}
              onNavigateTab={(t) => setActiveTab(t)}
            />
          )}

          {!isSuperadmin && activeTab === "import" && (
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
                onLoadDemo={store.resetToSample}
                onClearData={store.clearDataset}
                onDoneNavigate={() => setActiveTab("overview")}
                onNavigateScraper={() => setActiveTab("scraper")}
              />
            </Suspense>
          )}

          {!isSuperadmin && activeTab === "export" && (
            <ReportExportPage
              dataset={store.dataset}
              overview={store.overview}
              onUpdateConfig={store.updateConfig}
            />
          )}

          {(isSuperadmin ? activeTab !== "guide" : activeTab === "account") && (
            <AccountSecurityPage
              session={session}
              devices={devices}
              onlyOnlineDevices={onlyOnlineDevices}
              onToggleOnlyOnline={(val) => {
                setOnlyOnlineDevices(val);
                void refreshDevices(val);
              }}
              onRefreshDevices={() => refreshDevices(onlyOnlineDevices)}
              onOpenDisplaySettings={onUpdatePrefs ? () => setSettingsOpen(true) : undefined}
            />
          )}

          {activeTab === "guide" && <GuidePage onNavigate={setActiveTab} />}
        </main>
      </div>

      {onUpdatePrefs && onResetPrefs && (
        <DisplaySettingsModal
          open={settingsOpen}
          isSuperadmin={isSuperadmin}
          prefs={prefs}
          onUpdate={onUpdatePrefs}
          onReset={onResetPrefs}
          onClose={() => setSettingsOpen(false)}
        />
      )}

      {/* Mobile & iOS Bottom Tab Bar */}
      <nav
        aria-label="Navigasi Mobile"
        className="no-print safe-pb fixed inset-x-0 bottom-0 z-40 border-t border-slate-200 bg-white/95 backdrop-blur-md lg:hidden"
      >
        {isSuperadmin ? (
          <div className="grid grid-cols-3">
            <button
              type="button"
              onClick={() => setActiveTab("account")}
              className={`relative flex min-h-[54px] flex-col items-center justify-center gap-0.5 px-1 py-1.5 text-[10px] font-medium transition-transform active:scale-95 ${
                activeTab !== "guide" ? "text-slate-900" : "text-slate-400 hover:text-slate-700"
              }`}
            >
              {activeTab !== "guide" && (
                <span className="absolute top-0 h-0.5 w-8 rounded-full bg-slate-900" />
              )}
              <ShieldCheck className="h-4 w-4" />
              <span>Akun &amp; Sistem</span>
            </button>
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="relative flex min-h-[54px] flex-col items-center justify-center gap-0.5 px-1 py-1.5 text-[10px] font-medium text-slate-500 transition-transform hover:text-slate-900 active:scale-95"
            >
              <SlidersHorizontal className="h-4 w-4" />
              <span>Tampilan</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("guide")}
              className={`relative flex min-h-[54px] flex-col items-center justify-center gap-0.5 px-1 py-1.5 text-[10px] font-medium transition-transform active:scale-95 ${
                activeTab === "guide" ? "text-slate-900" : "text-slate-400 hover:text-slate-700"
              }`}
            >
              {activeTab === "guide" && (
                <span className="absolute top-0 h-0.5 w-8 rounded-full bg-slate-900" />
              )}
              <BookOpen className="h-4 w-4" />
              <span>Panduan</span>
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-6">
            {BOTTOM_NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`relative flex min-h-[54px] flex-col items-center justify-center gap-0.5 px-1 py-1.5 text-[10px] font-medium transition-transform active:scale-95 ${
                    active ? "text-slate-900" : "text-slate-400 hover:text-slate-700"
                  }`}
                >
                  {active && (
                    <span className="absolute top-0 h-0.5 w-8 rounded-full bg-slate-900" />
                  )}
                  <Icon className={`h-4 w-4 ${active ? "stroke-[2.2]" : "stroke-[1.75]"}`} />
                  <span className="max-w-full truncate">{item.shortLabel}</span>
                </button>
              );
            })}
          </div>
        )}
      </nav>
    </div>
  );
}

export function App() {
  const [session, setSession] = useState<BackendAuthSession | null>(() =>
    loadSavedBackendSession()
  );
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const { prefs, updatePrefs, resetPrefs, toggleDarkLight } = useUserPreferences();

  const dimAlpha =
    prefs.brightnessPct < 100
      ? Math.min(0.6, ((100 - prefs.brightnessPct) / 100) * 0.9)
      : 0;
  const brightnessStyle =
    prefs.brightnessPct !== 100
      ? {
          backdropFilter: `brightness(${prefs.brightnessPct}%)`,
          WebkitBackdropFilter: `brightness(${prefs.brightnessPct}%)`,
          backgroundColor: dimAlpha > 0 ? `rgba(2, 6, 23, ${dimAlpha})` : undefined,
        }
      : undefined;

  return (
    <ErrorBoundary>
      {!session ? (
        <LoginGate
          initialNotice={authNotice}
          onAuthenticated={(nextSession) => {
            setAuthNotice(null);
            setSession(nextSession);
          }}
        />
      ) : (
        <DashboardShell
          session={session}
          onSessionUpdate={setSession}
          onSignedOut={(notice) => {
            setAuthNotice(notice ?? null);
            setSession(null);
          }}
          prefs={prefs}
          onUpdatePrefs={updatePrefs}
          onResetPrefs={resetPrefs}
          onToggleDarkLight={toggleDarkLight}
        />
      )}
      {brightnessStyle && (
        <div
          aria-hidden="true"
          className="no-print pointer-events-none fixed inset-0 z-[9999]"
          style={brightnessStyle}
        />
      )}
    </ErrorBoundary>
  );
}
