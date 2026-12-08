import { describe, expect, it } from "vitest";
import {
  aggregateKolSummaries,
  computeCampaignOverview,
  computeDailyTrend,
  computeDeliverableRow,
  computePlatformBreakdown,
  computeTierBreakdown,
  deduplicateDeliverables,
  filterDeliverables,
  generateCampaignInsights,
  normalizePostUrl,
  resolveKolTier,
  safeDiv,
  safeExternalUrl,
} from "./kpiEngine";
import { formatCompactNumber, formatNumber } from "./formatters";
import type { CampaignConfig } from "./types";

const baseConfig: CampaignConfig = {
  id: "camp-test",
  projectCode: "TEST_CAMP_01",
  brandName: "LA ROCHE POSAY",
  subCategory: "Cicaplast",
  gridMonth: "Nov",
  budgetIdr: 135_000_000,
  targetKolCount: 2,
  targetDeliverablesCount: 4,
  targetViewsKpi: 100_000,
  targetEngagementKpi: 5_000,
  vendorName: "DREAM",
  vendorPicContact: "Gathy",
  traackrLink: "",
  updatedAt: "2026-12-07T00:00:00.000Z",
};

describe("KPI Engine — Safe Math & Normalization", () => {
  it("guards against zero, negative, NaN, and Infinity denominators", () => {
    expect(safeDiv(100, 0)).toBeNull();
    expect(safeDiv(100, -5)).toBeNull();
    expect(safeDiv(100, Number.NaN)).toBeNull();
    expect(safeDiv(Number.POSITIVE_INFINITY, 10)).toBeNull();
    expect(safeDiv(50, 200, 2)).toBe(0.25);
  });

  it("normalizes TikTok and Instagram tracking URLs deterministically", () => {
    const tt1 = normalizePostUrl("https://www.tiktok.com/@dian.hapsa/video/7704541259955735826?_r=1&_t=ZS-9B8shYlonUg");
    const tt2 = normalizePostUrl("http://tiktok.com/@dian.hapsa/video/7704541259955735826/");
    expect(tt1).toBe("https://tiktok.com/@dian.hapsa/video/7704541259955735826");
    expect(tt1).toBe(tt2);

    const ig1 = normalizePostUrl("https://www.instagram.com/reel/DfWK6UisyUH/?mdxt=M2twZ3hzb25lb2M4");
    const ig2 = normalizePostUrl("https://instagram.com/reel/DfWK6UisyUH");
    expect(ig1).toBe("https://instagram.com/reel/DfWK6UisyUH");
    expect(ig1).toBe(ig2);
  });

  it("handles null likes/saves, boosted > actual views, and negative numbers safely", () => {
    const row = computeDeliverableRow(
      {
        username: "@test_user",
        platform: "Instagram",
        followers: 0,
        actualViews: 500,
        boostedViews: 1200,
        rateIdr: 600_000,
        likes: null,
        comments: 10,
        shares: 5,
        saves: null,
        kpiViewsTarget: 0,
      },
      0
    );

    expect(row.username).toBe("test_user");
    expect(row.organicViews).toBe(0);
    expect(row.engagement).toBe(15);
    expect(row.erByFollowersPct).toBeNull();
    expect(row.cpvTargetIdr).toBeNull();
    expect(row.cpvActualIdr).toBe(1200);
    expect(row.cpeIdr).toBe(40000);
    expect(row.tier).toBe("NANO");
  });

  it("resolves KOL tier accurately from labels and follower counts", () => {
    expect(resolveKolTier("MICRO", 5000)).toBe("MICRO");
    expect(resolveKolTier(undefined, 250_000)).toBe("MACRO");
    expect(resolveKolTier(undefined, 60_000)).toBe("MID");
    expect(resolveKolTier(undefined, 15_000)).toBe("MICRO");
    expect(resolveKolTier(undefined, 4_500)).toBe("NANO");
  });
});

describe("KPI Engine — Aggregation, Filtering & Insights", () => {
  const sampleRows = [
    computeDeliverableRow(
      {
        kolCanonicalName: "Rara Salim",
        username: "rara_salimm",
        platform: "Instagram",
        followers: 211_000,
        tier: "MID",
        persona: "travelling",
        phase: "Phase 1",
        rateIdr: 600_000,
        actualViews: 80_000,
        boostedViews: 10_000,
        likes: 2_000,
        comments: 100,
        shares: 50,
        saves: 50,
        kpiViewsTarget: 50_000,
      },
      0
    ),
    computeDeliverableRow(
      {
        kolCanonicalName: "Rara Salim",
        username: "rara_salim918",
        platform: "TikTok",
        followers: 228_000,
        tier: "MID",
        persona: "travelling",
        phase: "Phase 1",
        rateIdr: 75_000,
        actualViews: 40_000,
        likes: 1_500,
        comments: 80,
        shares: 120,
        saves: 100,
        kpiViewsTarget: 25_000,
      },
      1
    ),
    computeDeliverableRow(
      {
        kolCanonicalName: "Dian Hapsari",
        username: "dian.hapsa",
        platform: "TikTok",
        followers: 10_300,
        tier: "MICRO",
        persona: "Skinfluencer",
        phase: "Phase 2",
        rateIdr: 600_000,
        actualViews: 0,
        likes: 0,
        comments: 0,
        shares: 0,
        saves: 0,
      },
      2
    ),
  ];

  it("aggregates dual-platform deliverables under one canonical KOL", () => {
    const kols = aggregateKolSummaries(sampleRows);
    expect(kols).toHaveLength(2);
    expect(kols[0]?.kolCanonicalName).toBe("Rara Salim");
    expect(kols[0]?.deliverablesCount).toBe(2);
    expect(kols[0]?.totalViews).toBe(120_000);
    expect(kols[0]?.totalOrganicViews).toBe(110_000);
    expect(kols[0]?.totalEngagement).toBe(4_000);
    expect(kols[0]?.totalCostIdr).toBe(675_000);
    expect(kols[0]?.platforms).toEqual(["Instagram", "TikTok"]);
  });

  it("computes overview, tier breakdown, platform breakdown, and insights without NaN", () => {
    const kols = aggregateKolSummaries(sampleRows);
    const overview = computeCampaignOverview(sampleRows, kols, baseConfig);
    const tiers = computeTierBreakdown(sampleRows);
    const platforms = computePlatformBreakdown(sampleRows);
    const insights = generateCampaignInsights(overview, kols, tiers, platforms, baseConfig);

    expect(overview.totalKolLive).toBe(2);
    expect(overview.totalContentPublished).toBe(3);
    expect(overview.totalViews).toBe(120_000);
    expect(overview.totalOrganicViews).toBe(110_000);
    expect(overview.totalEngagement).toBe(4_000);
    expect(overview.viewsAchievementPct).toBe(120);
    expect(overview.bestContent?.username).toBe("rara_salimm");
    expect(overview.lowestContent?.username).toBe("dian.hapsa");

    expect(tiers.map((t) => t.tier)).toEqual(["MICRO", "MID"]);
    expect(platforms[0]?.platform).toBe("Instagram");
    expect(insights.some((i) => i.id === "zero-views-audit")).toBe(true);
  });

  it("handles empty dataset gracefully", () => {
    const kols = aggregateKolSummaries([]);
    const overview = computeCampaignOverview([], kols, baseConfig);
    const insights = generateCampaignInsights(overview, kols, [], [], baseConfig);

    expect(overview.totalKolLive).toBe(0);
    expect(overview.avgViewsPerContent).toBe(0);
    expect(overview.cpvActualIdr).toBeNull();
    expect(insights[0]?.id).toBe("empty-dataset");
  });

  it("filters deliverables accurately by platform, tier, persona, and search query", () => {
    const filtered = filterDeliverables(sampleRows, {
      search: "rara",
      platform: "TikTok",
      tier: "MID",
      persona: "ALL",
      phase: "ALL",
    });
    expect(filtered).toHaveLength(1);
    expect(filtered[0]?.username).toBe("rara_salim918");
  });

  it("computes chronological daily posting trend safely", () => {
    const dated = [
      computeDeliverableRow(
        { username: "u2", platform: "TikTok", followers: 1000, actualViews: 300, likes: 10, comments: 1, shares: 0, saves: 0, postDate: "2026-11-10" },
        0
      ),
      computeDeliverableRow(
        { username: "u1", platform: "TikTok", followers: 1000, actualViews: 500, likes: 20, comments: 2, shares: 0, saves: 0, postDate: "2026-11-05" },
        1
      ),
      computeDeliverableRow(
        { username: "u3", platform: "TikTok", followers: 1000, actualViews: 200, likes: 5, comments: 0, shares: 0, saves: 0, postDate: "2026-11-05" },
        2
      ),
    ];
    const trend = computeDailyTrend(dated);
    expect(trend).toHaveLength(2);
    expect(trend[0]).toEqual({ date: "2026-11-05", deliverablesCount: 2, views: 700, engagement: 27 });
    expect(trend[1]).toEqual({ date: "2026-11-10", deliverablesCount: 1, views: 300, engagement: 11 });
  });

  it("never rounds large numbers and preserves hidden Instagram metrics as null", () => {
    expect(formatNumber(32_951_658)).toBe("32.951.658");
    expect(formatCompactNumber(914_600)).toBe("914.600");

    const hiddenIg = computeDeliverableRow(
      {
        username: "ig_user",
        platform: "Instagram",
        linkPost: "https://www.instagram.com/reel/AbCd123/?igsh=xyz",
        followers: null,
        actualViews: 1200,
        likes: null,
        comments: 4,
        shares: null,
        saves: null,
      },
      0
    );
    expect(hiddenIg.metricsStatus).toBe("hidden_metrics");
    expect(hiddenIg.likes).toBeNull();
    expect(hiddenIg.shares).toBeNull();
    expect(hiddenIg.saves).toBeNull();
    expect(hiddenIg.engagement).toBe(4);

    const dup = deduplicateDeliverables([
      computeDeliverableRow(
        {
          username: "wrong_owner",
          platform: "TikTok",
          linkPost: "https://www.tiktok.com/@real_owner/video/123?_r=1",
          followers: 1000,
          actualViews: 500,
          likes: 10,
          comments: 1,
          shares: 0,
          saves: 0,
        },
        0
      ),
      computeDeliverableRow(
        {
          username: "real_owner",
          platform: "TikTok",
          linkPost: "https://tiktok.com/@real_owner/video/123",
          followers: 1000,
          actualViews: 500,
          likes: 10,
          comments: 1,
          shares: 0,
          saves: 0,
        },
        1
      ),
    ]);
    expect(dup.duplicatesRemoved).toBe(1);
    expect(dup.rows).toHaveLength(1);
    expect(dup.rows[0]?.username).toBe("real_owner");

    // XSS URL guard blocks javascript:/data:/vbscript: schemes
    expect(safeExternalUrl("javascript:alert(1)")).toBeNull();
    expect(safeExternalUrl("data:text/html,<script>alert(1)</script>")).toBeNull();
    expect(safeExternalUrl("https://www.tiktok.com/@u/video/1")).toBe(
      "https://www.tiktok.com/@u/video/1"
    );
  });
});
