import { describe, expect, it } from "vitest";
import {
  aggregateKolSummaries,
  computeCampaignOverview,
  computeDeliverableRow,
  computePersonaBreakdown,
  computePlatformBreakdown,
  computeTierBreakdown,
  filterDeliverables,
  generateCampaignInsights,
} from "../core/kpiEngine";
import {
  createEmptyCampaignDataset,
  createSampleCampaignDataset,
} from "../data/sampleCampaign";
import { createFolderRecord, purgeExpiredFolders } from "./campaignStore";

describe("Sample Campaign & High-Speed Scale Benchmark", () => {
  it("creates clean empty default dataset with zero brand/client leakage", () => {
    const empty = createEmptyCampaignDataset();
    expect(empty.deliverables).toHaveLength(0);
    expect(empty.config.brandName).toBe("KOL Campaign");
  });

  it("loads synthetic sample campaign cleanly with dual-platform KOLs and valid pacing", () => {
    const ds = createSampleCampaignDataset();
    expect(ds.deliverables).toHaveLength(10);
    expect(ds.phasePacing).toHaveLength(4);

    const kols = aggregateKolSummaries(ds.deliverables);
    expect(kols).toHaveLength(5);

    const overview = computeCampaignOverview(ds.deliverables, kols, ds.config);
    expect(overview.totalKolLive).toBe(5);
    expect(overview.totalContentPublished).toBe(10);
    expect(overview.totalViews).toBeGreaterThan(2_000_000);
    expect(overview.viewsAchievementPct).toBeGreaterThan(100);
  });

  it("processes 2,000 deliverables (filter + aggregate + insights) in under 100ms", () => {
    const base = createSampleCampaignDataset();
    const largeRows = Array.from({ length: 2000 }, (_, i) => {
      const template = base.deliverables[i % base.deliverables.length]!;
      return computeDeliverableRow(
        {
          kolCanonicalName: `${template.kolCanonicalName} #${Math.floor(i / 2)}`,
          username: `${template.username}_${i}`,
          platform: template.platform,
          followers: template.followers,
          tier: template.tier,
          persona: template.persona,
          phase: template.phase,
          rateIdr: template.rateIdr,
          actualViews: template.actualViews,
          boostedViews: template.boostedViews,
          likes: template.likes,
          comments: template.comments,
          shares: template.shares,
          saves: template.saves,
          kpiViewsTarget: template.kpiViewsTarget,
        },
        i
      );
    });

    const t0 = performance.now();
    const filtered = filterDeliverables(largeRows, {
      search: "",
      platform: "ALL",
      tier: "ALL",
      persona: "ALL",
      phase: "ALL",
    });
    const kols = aggregateKolSummaries(filtered);
    const overview = computeCampaignOverview(filtered, kols, base.config);
    const tiers = computeTierBreakdown(filtered);
    const platforms = computePlatformBreakdown(filtered);
    computePersonaBreakdown(filtered, base.personaTargets);
    generateCampaignInsights(overview, kols, tiers, platforms, base.config);
    const elapsedMs = performance.now() - t0;

    expect(kols).toHaveLength(1000);
    expect(elapsedMs).toBeLessThan(100);
  });

  it("isolates campaign folders and purges expired folders past 90 days (3 months)", () => {
    const fresh = createFolderRecord("Campaign Baru", createEmptyCampaignDataset());
    const expired = {
      ...createFolderRecord("Campaign Lama", createSampleCampaignDataset()),
      expiresAt: new Date(Date.now() - 1000).toISOString(),
    };
    const res = purgeExpiredFolders([fresh, expired]);
    expect(res.purgedCount).toBe(1);
    expect(res.active).toHaveLength(1);
    expect(res.active[0]?.name).toBe("Campaign Baru");
  });
});
