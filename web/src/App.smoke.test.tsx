import fs from "node:fs";
import path from "node:path";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { App } from "./App";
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
import { ContentPerformancePage } from "./pages/ContentPerformancePage";
import { GuidePage } from "./pages/GuidePage";
import { ImportDataPage } from "./pages/ImportDataPage";
import { KolPerformancePage } from "./pages/KolPerformancePage";
import { OverviewPage } from "./pages/OverviewPage";
import { ReportExportPage } from "./pages/ReportExportPage";

describe("UI SSR / Render Smoke Audit (Zero Runtime Exceptions)", () => {
  it("renders root App shell cleanly in neutral empty state without brand data", () => {
    const html = renderToString(<App />);
    expect(html).toContain("KOL Pulse");
    expect(html).toContain("Siap Mengolah Data Campaign KOL Anda");
    expect(html).toContain("Panduan Pemakaian");
    expect(html).not.toContain("ROCHE");
    expect(html).not.toContain("Cicaplast");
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
        onScrapedItems={() => ({ addedCount: 0, dedupSkipped: 0 })}
        onLoadDemo={() => {}}
        onClearData={() => {}}
        onDoneNavigate={() => {}}
      />
    );
    expect(importHtml).toContain("Upload Data Hasil Posting KOL");
    expect(importHtml).toContain("Python Auto-Scraper");

    const exportHtml = renderToString(
      <ReportExportPage dataset={ds} overview={overview} onUpdateConfig={() => {}} />
    );
    expect(exportHtml).toContain("Export Excel (.xlsx)");
    expect(exportHtml).toContain("Export PowerPoint (.pptx)");
    expect(exportHtml).toContain("Export PDF (.pdf)");

    const guideHtml = renderToString(<GuidePage onNavigate={() => {}} />);
    expect(guideHtml).toContain("Panduan Pemakaian KOL Pulse");
    expect(guideHtml).toContain("Cara Upload / Deploy ke Vercel");
  });

  it("validates vercel.json schema and SPA rewrite configuration", () => {
    const vercelPath = path.resolve(__dirname, "../vercel.json");
    expect(fs.existsSync(vercelPath)).toBe(true);
    const parsed = JSON.parse(fs.readFileSync(vercelPath, "utf8")) as {
      framework?: string;
      buildCommand?: string;
      outputDirectory?: string;
      rewrites?: Array<{ source: string; destination: string }>;
    };
    expect(parsed.framework).toBe("vite");
    expect(parsed.buildCommand).toBe("npm run build");
    expect(parsed.outputDirectory).toBe("dist");
    expect(parsed.rewrites?.[0]?.destination).toBe("/index.html");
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
