import fs from "node:fs";
import path from "node:path";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { App, DashboardShell } from "./App";
import {
  aggregateKolSummaries,
  computeCampaignOverview,
  computeDailyTrend,
  computePersonaBreakdown,
  computePlatformBreakdown,
  computeTierBreakdown,
  generateCampaignInsights,
} from "./core/kpiEngine";
import { createSampleCampaignDataset } from "./data/sampleCampaign";
import { AccountSecurityPage } from "./pages/AccountSecurityPage";
import { AutoScraperPage } from "./pages/AutoScraperPage";
import { ContentPerformancePage } from "./pages/ContentPerformancePage";
import { DisplaySettingsModal } from "./components/DisplaySettingsModal";
import { DEFAULT_USER_PREFERENCES } from "./store/preferencesStore";
import { GuidePage } from "./pages/GuidePage";
import { ImportDataPage } from "./pages/ImportDataPage";
import { KolPerformancePage } from "./pages/KolPerformancePage";
import { OverviewPage } from "./pages/OverviewPage";
import { ReportExportPage } from "./pages/ReportExportPage";
import {
  isLoopbackUrl,
  resolveDefaultBackendUrl,
  type BackendAuthSession,
} from "./platform/backendClient";

const MOCK_SUPERADMIN_SESSION: BackendAuthSession = {
  baseUrl: "http://127.0.0.1:8000",
  token: "test-token",
  email: "superadmin@kolpulse.local",
  role: "superadmin",
  deviceId: "dev-test-1",
  maxDevices: 3,
  connectedCount: 1,
  onlineCount: 1,
  activeDevices: [
    {
      device_id: "dev-test-1",
      device_name: "Test Browser",
      last_seen_at: "2026-12-08T00:00:00Z",
      is_online: true,
    },
  ],
};

describe("UI SSR / Render Smoke Audit (Zero Runtime Exceptions)", () => {
  it("gates unauthenticated root App behind LoginGate before entering dashboard", () => {
    const html = renderToString(<App />);
    expect(html).toContain("KOL Pulse");
    expect(html).toContain("Masuk ke KOL Pulse");
    expect(html).toContain("Login &amp; Masuk Dashboard");
    expect(html).not.toContain("Best Performing Content");
    expect(html).not.toContain("ROCHE");
    expect(html).not.toContain("kolpulse.local");
    expect(html).not.toContain("superadmin@");
    expect(html).not.toContain("Cek Server");
    expect(html).not.toContain("Pengaturan Koneksi Server");
    expect(html).not.toContain("Atur Server Backend");
  });

  it("renders Superadmin strictly as Account & System Settings console, and Agency with full campaign tabs", () => {
    const superadminHtml = renderToString(
      <DashboardShell
        session={MOCK_SUPERADMIN_SESSION}
        onSessionUpdate={() => {}}
        onSignedOut={() => {}}
      />
    );
    expect(superadminHtml).toContain("KOL Pulse");
    expect(superadminHtml).toContain("kol-sidebar");
    expect(superadminHtml).toContain("lg:bg-white");
    expect(superadminHtml).toContain("Panel Kontrol Superadmin");
    expect(superadminHtml).toContain("Kelola Akun &amp; Sistem");
    expect(superadminHtml).toContain("Panel Superadmin");
    expect(superadminHtml).toContain("Pengaturan Sistem, Penyimpanan &amp; Kuota Scraper");
    expect(superadminHtml).toContain("Panduan Pemakaian");
    expect(superadminHtml).not.toContain("Auto-Scraper");
    expect(superadminHtml).not.toContain("Folder Campaign:");
    expect(superadminHtml).not.toContain("Export XLSX");

    const agencyHtml = renderToString(
      <DashboardShell
        session={{ ...MOCK_SUPERADMIN_SESSION, role: "agency", email: "team1@kolpulse.local" }}
        onSessionUpdate={() => {}}
        onSignedOut={() => {}}
      />
    );
    expect(agencyHtml).toContain("KOL Pulse");
    expect(agencyHtml).toContain("Auto-Scraper");
    expect(agencyHtml).toContain("Akun &amp; Device");
    expect(agencyHtml).toContain("Siap Mengolah Data Campaign KOL Anda");
    expect(agencyHtml).toContain("Panduan Pemakaian");
    expect(agencyHtml).not.toContain("Panel Superadmin");
    expect(agencyHtml).not.toContain("ROCHE");
    expect(agencyHtml).not.toContain("Cicaplast");
  });

  it("renders all 6 pages cleanly with synthetic sample campaign data", () => {
    const ds = createSampleCampaignDataset();
    const kols = aggregateKolSummaries(ds.deliverables);
    const overview = computeCampaignOverview(ds.deliverables, kols, ds.config);
    const tiers = computeTierBreakdown(ds.deliverables);
    const platforms = computePlatformBreakdown(ds.deliverables);
    const personas = computePersonaBreakdown(ds.deliverables, ds.personaTargets);
    const dailyTrend = computeDailyTrend(ds.deliverables);
    const insights = generateCampaignInsights(overview, kols, tiers, platforms, ds.config);

    const overviewHtml = renderToString(
      <OverviewPage
        config={ds.config}
        overview={overview}
        tiers={tiers}
        platforms={platforms}
        phases={ds.phasePacing}
        personas={personas}
        dailyTrend={dailyTrend}
        insights={insights}
        totalDatasetRows={ds.deliverables.length}
        onLoadDemo={() => {}}
        onNavigate={() => {}}
      />
    );
    expect(overviewHtml).toContain("Best Performing Content");
    expect(overviewHtml).toContain("Automated Campaign Insights");
    expect(overviewHtml).toContain("Tren Views Harian");

    const kolHtml = renderToString(<KolPerformancePage kols={kols} tiers={tiers} />);
    expect(kolHtml).toContain("Alya Pratama");

    const contentHtml = renderToString(
      <ContentPerformancePage
        rows={ds.deliverables}
        bestContent={overview.bestContent}
        lowestContent={overview.lowestContent}
      />
    );
    expect(contentHtml).toContain("alya.glow");

    const importHtml = renderToString(
      <ImportDataPage
        currentDataset={ds}
        activeFolderName="Campaign 1"
        onApplyDataset={() => {}}
        onLoadDemo={() => {}}
        onClearData={() => {}}
        onDoneNavigate={() => {}}
        onNavigateScraper={() => {}}
      />
    );
    expect(importHtml).toContain("Upload Data Hasil Posting KOL");
    expect(importHtml).toContain("Buka Halaman Auto-Scraper");

    const scraperHtml = renderToString(
      <AutoScraperPage
        session={MOCK_SUPERADMIN_SESSION}
        activeFolderName="Campaign 1"
        currentDataset={ds}
        onScrapedItems={() => ({ addedCount: 0, dedupSkipped: 0 })}
        onNavigateTab={() => {}}
      />
    );
    expect(scraperHtml).toContain("Auto-Scraper Sosial Media");
    expect(scraperHtml).toContain("Auto Otomatis (Tanpa Input)");
    expect(scraperHtml).toContain("Mode Auto-Scrape Berkala");

    const accountHtml = renderToString(
      <AccountSecurityPage
        session={MOCK_SUPERADMIN_SESSION}
        devices={MOCK_SUPERADMIN_SESSION.activeDevices}
        onlyOnlineDevices={true}
        onToggleOnlyOnline={() => {}}
        onRefreshDevices={async () => {}}
      />
    );
    expect(accountHtml).toContain("Panel Superadmin");
    expect(accountHtml).toContain("Ganti Password Akun Saya");

    const agencyHtml = renderToString(
      <AccountSecurityPage
        session={{ ...MOCK_SUPERADMIN_SESSION, role: "agency", email: "team1@kolpulse.local" }}
        devices={MOCK_SUPERADMIN_SESSION.activeDevices}
        onlyOnlineDevices={true}
        onToggleOnlyOnline={() => {}}
        onRefreshDevices={async () => {}}
      />
    );
    expect(agencyHtml).not.toContain("Ganti Password Akun Saya");
    expect(agencyHtml).toContain("Keamanan Password Dikelola Superadmin");

    const exportHtml = renderToString(
      <ReportExportPage dataset={ds} overview={overview} onUpdateConfig={() => {}} />
    );
    expect(exportHtml).toContain("Export Excel (.xlsx)");
    expect(exportHtml).toContain("Export PowerPoint (.pptx)");
    expect(exportHtml).toContain("Export PDF (.pdf)");

    const guideHtml = renderToString(<GuidePage onNavigate={() => {}} />);
    expect(guideHtml).toContain("Panduan Pemakaian KOL Pulse");
    expect(guideHtml).toContain("Cara Upload / Deploy ke Vercel");

    const settingsHtml = renderToString(
      <DisplaySettingsModal
        open={true}
        prefs={DEFAULT_USER_PREFERENCES}
        onUpdate={() => {}}
        onReset={() => {}}
        onClose={() => {}}
      />
    );
    expect(settingsHtml).toContain("Kecerahan Layar");
    expect(settingsHtml).toContain("Dark Mode");
    expect(settingsHtml).toContain("Halaman Awal Setelah Login");
  });

  it("validates vercel.json schema, API serverless routing, and SPA fallback", () => {
    const vercelPath = path.resolve(__dirname, "../vercel.json");
    expect(fs.existsSync(vercelPath)).toBe(true);
    const parsed = JSON.parse(fs.readFileSync(vercelPath, "utf8")) as {
      framework?: string;
      buildCommand?: string;
      outputDirectory?: string;
      functions?: Record<string, { maxDuration?: number }>;
      rewrites?: Array<{ source: string; destination: string }>;
    };
    expect(parsed.framework).toBe("vite");
    expect(parsed.buildCommand).toBe("npm run build");
    expect(parsed.outputDirectory).toBe("dist");
    expect(parsed.functions?.["api/index.py"]?.maxDuration).toBe(60);
    expect(parsed.rewrites).toEqual(
      expect.arrayContaining([
        { source: "/health", destination: "/api/index.py" },
        { source: "/api/(.*)", destination: "/api/index.py" },
      ])
    );
    expect(parsed.rewrites?.[parsed.rewrites.length - 1]?.destination).toBe("/index.html");
  });

  it("resolves same-origin cloud backend URL for remote browsers and detects stale loopback", () => {
    expect(
      resolveDefaultBackendUrl("", {
        hostname: "koltool-pi.vercel.app",
        origin: "https://koltool-pi.vercel.app",
      })
    ).toBe("https://koltool-pi.vercel.app");

    expect(
      resolveDefaultBackendUrl("https://your-tunnel-or-backend-url.example.com", {
        hostname: "koltool-pi.vercel.app",
        origin: "https://koltool-pi.vercel.app",
      })
    ).toBe("https://koltool-pi.vercel.app");

    expect(
      resolveDefaultBackendUrl("", {
        hostname: "localhost",
        origin: "http://localhost:5173",
      })
    ).toBe("http://127.0.0.1:8000");

    expect(
      resolveDefaultBackendUrl("https://api.kolpulse.id/", {
        hostname: "koltool-pi.vercel.app",
        origin: "https://koltool-pi.vercel.app",
      })
    ).toBe("https://api.kolpulse.id");

    expect(isLoopbackUrl("http://127.0.0.1:8000")).toBe(true);
    expect(isLoopbackUrl("http://localhost:8000")).toBe(true);
    expect(isLoopbackUrl("https://koltool-pi.vercel.app")).toBe(false);
  });

  it("renders Overview, KOL, and Content pages safely on empty dataset (0 rows)", () => {
    const ds = createSampleCampaignDataset();
    const emptyOverview = computeCampaignOverview([], [], ds.config);
    const emptyInsights = generateCampaignInsights(emptyOverview, [], [], [], ds.config);

    const overviewEmptyHtml = renderToString(
      <OverviewPage
        config={ds.config}
        overview={emptyOverview}
        tiers={[]}
        platforms={[]}
        phases={[]}
        personas={[]}
        dailyTrend={[]}
        insights={emptyInsights}
        totalDatasetRows={0}
        onLoadDemo={() => {}}
        onNavigate={() => {}}
      />
    );
    expect(overviewEmptyHtml).toContain("Siap Mengolah Data Campaign KOL Anda");

    const kolEmptyHtml = renderToString(<KolPerformancePage kols={[]} tiers={[]} />);
    expect(kolEmptyHtml).toContain("Tidak ada KOL yang sesuai dengan filter");

    const contentEmptyHtml = renderToString(
      <ContentPerformancePage rows={[]} bestContent={null} lowestContent={null} />
    );
    expect(contentEmptyHtml).toContain("Tidak ada konten yang sesuai dengan filter");
  });
});
