import type {
  CampaignConfig,
  CampaignInsight,
  CampaignOverviewMetrics,
  ContentDeliverableRow,
  DailyTrendPoint,
  FilterState,
  KolSummary,
  KolTier,
  PersonaQuotaRow,
  PlatformPerformanceRow,
  RawDeliverableInput,
  SocialPlatform,
  TierPerformanceRow,
} from "./types";

const TIER_ORDER: readonly KolTier[] = ["NANO", "MICRO", "MID", "MACRO", "MEGA"];

/**
 * Safely divides two finite numbers, returning null on zero/negative/non-finite denominator.
 */
export function safeDiv(numerator: number, denominator: number, decimals = 4): number | null {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator <= 0) {
    return null;
  }
  const factor = 10 ** decimals;
  return Math.round((numerator / denominator) * factor) / factor;
}

/**
 * Sanitizes non-negative numeric input (guards against NaN, Infinity, negative numbers).
 */
export function cleanNonNeg(value: number | null | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return 0;
  }
  return value;
}

/**
 * Normalizes social post URLs (strips TikTok/Instagram tracking query parameters)
 * so duplicate or mirrored URLs match deterministically.
 */
export function normalizePostUrl(rawUrl: string | undefined | null): string {
  const trimmed = (rawUrl ?? "").trim();
  if (!trimmed) return "";

  try {
    const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const url = new URL(withProtocol);
    const host = url.hostname.toLowerCase().replace(/^www\./, "");
    const cleanPath = url.pathname.replace(/\/+$/, "");

    if (host.includes("tiktok.com")) {
      return `https://${host}${cleanPath.toLowerCase()}`;
    }
    if (host.includes("instagram.com")) {
      // Instagram shortcodes (/reel/DfWK6UisyUH) are case-sensitive!
      return `https://${host}${cleanPath}`;
    }
    return `https://${host}${cleanPath}${url.search}`;
  } catch {
    return trimmed.toLowerCase().split("?")[0] ?? "";
  }
}

/**
 * Infers KOL tier from explicit tier text or follower count using industry thresholds.
 */
export function resolveKolTier(rawTier: string | undefined, followers: number): KolTier {
  const upper = (rawTier ?? "").trim().toUpperCase();
  if (upper.includes("MEGA")) return "MEGA";
  if (upper.includes("MACRO")) return "MACRO";
  if (upper.includes("MID")) return "MID";
  if (upper.includes("MICRO")) return "MICRO";
  if (upper.includes("NANO")) return "NANO";

  if (followers >= 1_000_000) return "MEGA";
  if (followers >= 100_000) return "MACRO";
  if (followers >= 50_000) return "MID";
  if (followers >= 10_000) return "MICRO";
  return "NANO";
}

/**
 * Normalizes platform labels from diverse Excel/CSV sources.
 */
export function resolvePlatform(rawPlatform: string | undefined, linkPost?: string): SocialPlatform {
  const text = `${rawPlatform ?? ""} ${linkPost ?? ""}`.toLowerCase();
  if (text.includes("tiktok")) return "TikTok";
  if (text.includes("instagram") || text.includes("ig reels") || text.includes("ig ")) return "Instagram";
  if (text.includes("youtube") || text.includes("yt")) return "YouTube";
  return "Other";
}

/**
 * Normalizes a raw deliverable record and computes all row-level KPIs safely.
 */
export function computeDeliverableRow(raw: RawDeliverableInput, index: number): ContentDeliverableRow {
  const followers = cleanNonNeg(raw.followers);
  const actualViews = cleanNonNeg(raw.actualViews);
  const boostedViews = cleanNonNeg(raw.boostedViews);
  const organicViews = Math.max(0, actualViews - boostedViews);
  const rateIdr = cleanNonNeg(raw.rateIdr);
  const kpiViewsTarget = cleanNonNeg(raw.kpiViewsTarget);
  const likes = raw.likes === null ? null : cleanNonNeg(raw.likes);
  const comments = cleanNonNeg(raw.comments);
  const shares = cleanNonNeg(raw.shares);
  const saves = raw.saves === null ? null : cleanNonNeg(raw.saves);
  const engagement = (likes ?? 0) + comments + shares + (saves ?? 0);

  // If impressions/reach were not explicitly supplied in raw report, keep 0 unless provided
  const impressions = cleanNonNeg(raw.impressions);
  const reach = cleanNonNeg(raw.reach);

  const platform = resolvePlatform(raw.platform, raw.linkPost);
  const username = (raw.username ?? "").trim().replace(/^@/, "") || `kol_${index + 1}`;
  const kolCanonicalName = (raw.kolCanonicalName ?? "").trim() || username;
  const tier = resolveKolTier(raw.tier, followers);
  const persona = (raw.persona ?? "").trim() || "Uncategorized";
  const linkPost = (raw.linkPost ?? "").trim();

  const achievementPct = safeDiv(actualViews * 100, kpiViewsTarget, 2);
  const erByFollowersPct = safeDiv(engagement * 100, followers, 4);
  const erByViewsPct = safeDiv(engagement * 100, actualViews, 4);
  const cpvTargetIdr = safeDiv(rateIdr, kpiViewsTarget, 2);
  const cpvActualIdr = safeDiv(rateIdr, actualViews, 2);
  const cpeIdr = safeDiv(rateIdr, engagement, 2);

  return {
    id: raw.id ?? `del-${index + 1}`,
    rowSeq: raw.rowSeq ?? index + 1,
    kolCanonicalName,
    username,
    platform,
    deliverableType:
      (raw.deliverableType ?? "").trim() ||
      (platform === "Instagram" ? "IG Reels" : platform === "TikTok" ? "TikTok" : "Content"),
    followers,
    tier,
    persona,
    tribes: (raw.tribes ?? "").trim(),
    phase: (raw.phase ?? "").trim() || "Unassigned",
    postDate: raw.postDate ?? null,
    linkPost,
    normalizedUrl: normalizePostUrl(linkPost),
    rateIdr,
    traackrViews: cleanNonNeg(raw.traackrViews),
    avgViews: cleanNonNeg(raw.avgViews),
    actualViews,
    boostedViews,
    organicViews,
    clicks: cleanNonNeg(raw.clicks),
    impressions,
    reach,
    likes,
    comments,
    shares,
    saves,
    engagement,
    kpiViewsTarget,
    achievementPct,
    erByFollowersPct,
    erByViewsPct,
    cpvTargetIdr,
    cpvActualIdr,
    cpeIdr,
    contentAngle: (raw.contentAngle ?? "").trim(),
    pillar: (raw.pillar ?? "").trim(),
    sparkAds: (raw.sparkAds ?? "").trim(),
    trendMining: (raw.trendMining ?? "").trim(),
    trendName: (raw.trendName ?? "").trim(),
    yellowCart: (raw.yellowCart ?? "").trim(),
    kolType: (raw.kolType ?? "").trim(),
    agency: (raw.agency ?? "").trim(),
    musicAvailability: (raw.musicAvailability ?? "").trim(),
    proofOfIpRight: (raw.proofOfIpRight ?? "").trim(),
    otherTalent: (raw.otherTalent ?? "").trim(),
    consentLetter: (raw.consentLetter ?? "").trim(),
    codeboost: (raw.codeboost ?? "").trim(),
    picName: (raw.picName ?? "").trim(),
    approvalStatus: (raw.approvalStatus ?? "").trim(),
    productionStatus: (raw.productionStatus ?? "").trim(),
  };
}

/**
 * Filters deliverables efficiently in a single O(N) pass.
 */
export function filterDeliverables(
  rows: readonly ContentDeliverableRow[],
  filter: FilterState
): ContentDeliverableRow[] {
  const q = filter.search.trim().toLowerCase();
  const hasSearch = q.length > 0;

  return rows.filter((row) => {
    if (filter.platform !== "ALL" && row.platform !== filter.platform) return false;
    if (filter.tier !== "ALL" && row.tier !== filter.tier) return false;
    if (filter.persona !== "ALL" && row.persona !== filter.persona) return false;
    if (filter.phase !== "ALL" && row.phase !== filter.phase) return false;
    if (hasSearch) {
      const hay = `${row.kolCanonicalName} ${row.username} ${row.persona} ${row.trendName} ${row.picName} ${row.linkPost}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

/**
 * Aggregates deliverables per canonical KOL (combining Utama & Mirroring posts).
 */
export function aggregateKolSummaries(rows: readonly ContentDeliverableRow[]): KolSummary[] {
  const map = new Map<string, ContentDeliverableRow[]>();
  for (const row of rows) {
    const key = row.kolCanonicalName.toLowerCase();
    const list = map.get(key);
    if (list) {
      list.push(row);
    } else {
      map.set(key, [row]);
    }
  }

  const result: KolSummary[] = [];
  for (const deliverables of map.values()) {
    const first = deliverables[0];
    if (!first) continue;

    let totalCostIdr = 0;
    let totalViews = 0;
    let totalOrganicViews = 0;
    let totalImpressions = 0;
    let totalReach = 0;
    let totalEngagement = 0;
    let maxFollowers = 0;
    let bestContent = first;
    const usernameSet = new Set<string>();
    const platformSet = new Set<SocialPlatform>();

    for (const item of deliverables) {
      totalCostIdr += item.rateIdr;
      totalViews += item.actualViews;
      totalOrganicViews += item.organicViews;
      totalImpressions += item.impressions;
      totalReach += item.reach;
      totalEngagement += item.engagement;
      if (item.followers > maxFollowers) maxFollowers = item.followers;
      if (item.actualViews > bestContent.actualViews) bestContent = item;
      usernameSet.add(item.username);
      platformSet.add(item.platform);
    }

    const count = deliverables.length;
    const tierRank = (t: KolTier) => TIER_ORDER.indexOf(t);
    const highestTier = deliverables.reduce<KolTier>(
      (acc, d) => (tierRank(d.tier) > tierRank(acc) ? d.tier : acc),
      first.tier
    );

    result.push({
      kolCanonicalName: first.kolCanonicalName,
      usernames: Array.from(usernameSet),
      platforms: Array.from(platformSet),
      deliverablesCount: count,
      maxFollowers,
      tier: highestTier,
      persona: first.persona,
      picName: deliverables.find((d) => d.picName)?.picName ?? "",
      totalCostIdr,
      totalViews,
      totalOrganicViews,
      totalImpressions,
      totalReach,
      totalEngagement,
      avgViewsPerContent: Math.round(totalViews / count),
      avgEngagementPerContent: Math.round(totalEngagement / count),
      erPct: safeDiv(totalEngagement * 100, totalViews, 4),
      cpvActualIdr: safeDiv(totalCostIdr, totalViews, 2),
      cpeIdr: safeDiv(totalCostIdr, totalEngagement, 2),
      bestContent,
      deliverables,
    });
  }

  result.sort((a, b) => b.totalViews - a.totalViews || b.totalEngagement - a.totalEngagement);
  return result;
}

/**
 * Computes top-level campaign overview metrics and KPI target achievements.
 */
export function computeCampaignOverview(
  rows: readonly ContentDeliverableRow[],
  kolSummaries: readonly KolSummary[],
  config: CampaignConfig
): CampaignOverviewMetrics {
  let totalViews = 0;
  let totalOrganicViews = 0;
  let totalBoostedViews = 0;
  let totalTraackrViews = 0;
  let totalImpressions = 0;
  let totalReach = 0;
  let totalLikes = 0;
  let totalComments = 0;
  let totalShares = 0;
  let totalSaves = 0;
  let totalEngagement = 0;
  let totalCostIdr = 0;
  let totalFollowersSum = 0;

  let bestContent: ContentDeliverableRow | null = null;
  let lowestContent: ContentDeliverableRow | null = null;

  for (const row of rows) {
    totalViews += row.actualViews;
    totalOrganicViews += row.organicViews;
    totalBoostedViews += row.boostedViews;
    totalTraackrViews += row.traackrViews;
    totalImpressions += row.impressions;
    totalReach += row.reach;
    totalLikes += row.likes ?? 0;
    totalComments += row.comments;
    totalShares += row.shares;
    totalSaves += row.saves ?? 0;
    totalEngagement += row.engagement;
    totalCostIdr += row.rateIdr;
    totalFollowersSum += row.followers;

    if (!bestContent || row.actualViews > bestContent.actualViews) {
      bestContent = row;
    }
    if (!lowestContent || row.actualViews < lowestContent.actualViews) {
      lowestContent = row;
    }
  }

  const count = rows.length;
  const totalKolLive = kolSummaries.length;

  const kolDeliveryAchievementPct = safeDiv(totalKolLive * 100, config.targetKolCount, 2);
  const contentDeliveryAchievementPct = safeDiv(count * 100, config.targetDeliverablesCount, 2);
  const viewsAchievementPct = safeDiv(totalViews * 100, config.targetViewsKpi, 2);
  const engagementAchievementPct = safeDiv(totalEngagement * 100, config.targetEngagementKpi, 2);

  // Overall campaign achievement averages active KPI achievement dimensions
  const activeAchievements = [
    contentDeliveryAchievementPct,
    viewsAchievementPct,
    engagementAchievementPct,
  ].filter((v): v is number => v !== null);

  const overallCampaignAchievementPct =
    activeAchievements.length > 0
      ? Number(
          (activeAchievements.reduce((s, v) => s + v, 0) / activeAchievements.length).toFixed(2)
        )
      : null;

  return {
    totalKolLive,
    totalContentPublished: count,
    totalViews,
    totalOrganicViews,
    totalBoostedViews,
    totalTraackrViews,
    totalImpressions,
    totalReach,
    totalLikes,
    totalComments,
    totalShares,
    totalSaves,
    totalEngagement,
    totalCostIdr,
    avgViewsPerContent: count > 0 ? Math.round(totalViews / count) : 0,
    avgEngagementPerContent: count > 0 ? Math.round(totalEngagement / count) : 0,
    overallErByViewsPct: safeDiv(totalEngagement * 100, totalViews, 4),
    overallErByFollowersPct: safeDiv(totalEngagement * 100, totalFollowersSum, 4),
    cpvActualIdr: safeDiv(totalCostIdr, totalViews, 2),
    cpeIdr: safeDiv(totalCostIdr, totalEngagement, 2),
    kolDeliveryAchievementPct,
    contentDeliveryAchievementPct,
    viewsAchievementPct,
    engagementAchievementPct,
    overallCampaignAchievementPct,
    bestContent,
    lowestContent,
  };
}

/**
 * Computes breakdown by KOL Tier (Nano, Micro, Mid, Macro, Mega).
 */
export function computeTierBreakdown(rows: readonly ContentDeliverableRow[]): TierPerformanceRow[] {
  const bucket = new Map<KolTier, { kols: Set<string>; items: ContentDeliverableRow[] }>();

  for (const row of rows) {
    let entry = bucket.get(row.tier);
    if (!entry) {
      entry = { kols: new Set<string>(), items: [] };
      bucket.set(row.tier, entry);
    }
    entry.kols.add(row.kolCanonicalName.toLowerCase());
    entry.items.push(row);
  }

  const out: TierPerformanceRow[] = [];
  for (const tier of TIER_ORDER) {
    const entry = bucket.get(tier);
    if (!entry || entry.items.length === 0) continue;

    let totalCostIdr = 0;
    let totalViews = 0;
    let totalEngagement = 0;
    for (const item of entry.items) {
      totalCostIdr += item.rateIdr;
      totalViews += item.actualViews;
      totalEngagement += item.engagement;
    }

    const count = entry.items.length;
    out.push({
      tier,
      kolCount: entry.kols.size,
      deliverablesCount: count,
      totalCostIdr,
      totalViews,
      totalEngagement,
      avgViewsPerContent: Math.round(totalViews / count),
      avgEngagementPerContent: Math.round(totalEngagement / count),
      avgErByViewsPct: safeDiv(totalEngagement * 100, totalViews, 4),
      cpvActualIdr: safeDiv(totalCostIdr, totalViews, 2),
      cpeIdr: safeDiv(totalCostIdr, totalEngagement, 2),
    });
  }
  return out;
}

/**
 * Computes breakdown by Social Platform (TikTok, Instagram, YouTube, Other).
 */
export function computePlatformBreakdown(
  rows: readonly ContentDeliverableRow[]
): PlatformPerformanceRow[] {
  const bucket = new Map<SocialPlatform, ContentDeliverableRow[]>();
  let grandViews = 0;

  for (const row of rows) {
    grandViews += row.actualViews;
    const list = bucket.get(row.platform);
    if (list) list.push(row);
    else bucket.set(row.platform, [row]);
  }

  const out: PlatformPerformanceRow[] = [];
  for (const [platform, items] of bucket.entries()) {
    let totalViews = 0;
    let totalEngagement = 0;
    for (const item of items) {
      totalViews += item.actualViews;
      totalEngagement += item.engagement;
    }
    const count = items.length;
    out.push({
      platform,
      deliverablesCount: count,
      totalViews,
      totalEngagement,
      avgViewsPerContent: Math.round(totalViews / count),
      avgEngagementPerContent: Math.round(totalEngagement / count),
      avgErByViewsPct: safeDiv(totalEngagement * 100, totalViews, 4),
      shareOfViewsPct: safeDiv(totalViews * 100, grandViews, 2) ?? 0,
    });
  }

  out.sort((a, b) => b.totalViews - a.totalViews);
  return out;
}

/**
 * Aggregates views, engagement, and deliverable counts chronologically by postDate.
 */
export function computeDailyTrend(rows: readonly ContentDeliverableRow[]): DailyTrendPoint[] {
  const bucket = new Map<string, DailyTrendPoint>();

  for (const row of rows) {
    if (!row.postDate) continue;
    const dateKey = row.postDate.slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) continue;

    let entry = bucket.get(dateKey);
    if (!entry) {
      entry = {
        date: dateKey,
        deliverablesCount: 0,
        views: 0,
        engagement: 0,
      };
      bucket.set(dateKey, entry);
    }
    entry.deliverablesCount += 1;
    entry.views += row.actualViews;
    entry.engagement += row.engagement;
  }

  return Array.from(bucket.values()).sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Computes persona performance vs planned persona quotas.
 */
export function computePersonaBreakdown(
  rows: readonly ContentDeliverableRow[],
  personaTargets: Record<string, number>
): PersonaQuotaRow[] {
  const bucket = new Map<string, { kols: Set<string>; views: number; eng: number; count: number }>();

  for (const row of rows) {
    const key = row.persona || "Uncategorized";
    let entry = bucket.get(key);
    if (!entry) {
      entry = { kols: new Set<string>(), views: 0, eng: 0, count: 0 };
      bucket.set(key, entry);
    }
    entry.kols.add(row.kolCanonicalName.toLowerCase());
    entry.views += row.actualViews;
    entry.eng += row.engagement;
    entry.count += 1;
  }

  // Ensure target-only personas also appear if zero actuals
  for (const targetPersona of Object.keys(personaTargets)) {
    if (!bucket.has(targetPersona)) {
      bucket.set(targetPersona, { kols: new Set<string>(), views: 0, eng: 0, count: 0 });
    }
  }

  const out: PersonaQuotaRow[] = [];
  for (const [persona, data] of bucket.entries()) {
    const matchedTargetKey = Object.keys(personaTargets).find(
      (k) => k.trim().toLowerCase() === persona.trim().toLowerCase()
    );
    out.push({
      persona,
      targetQuota: matchedTargetKey !== undefined ? (personaTargets[matchedTargetKey] ?? null) : null,
      actualKolCount: data.kols.size,
      deliverablesCount: data.count,
      totalViews: data.views,
      totalEngagement: data.eng,
      avgErByViewsPct: safeDiv(data.eng * 100, data.views, 4),
    });
  }

  out.sort((a, b) => b.totalViews - a.totalViews);
  return out;
}

/**
 * Generates actionable, deterministic campaign insights and recommendations
 * strictly from observed metrics (no fabricated numbers).
 */
export function generateCampaignInsights(
  overview: CampaignOverviewMetrics,
  kols: readonly KolSummary[],
  tiers: readonly TierPerformanceRow[],
  platforms: readonly PlatformPerformanceRow[],
  config: CampaignConfig
): CampaignInsight[] {
  const insights: CampaignInsight[] = [];

  if (overview.totalContentPublished === 0) {
    return [
      {
        id: "empty-dataset",
        severity: "info",
        title: "Belum ada data konten terpublikasi",
        detail: "Unggah file Excel atau CSV hasil posting KOL untuk menghasilkan analisis otomatis.",
        metricBadge: "0 Konten",
        recommendation: "Buka tab Import Data untuk mengunggah workbook Excel/CSV kampanye.",
      },
    ];
  }

  // 1. Views KPI Achievement
  if (overview.viewsAchievementPct !== null) {
    const pct = overview.viewsAchievementPct;
    const isHit = pct >= 100;
    insights.push({
      id: "kpi-views",
      severity: isHit ? "positive" : pct >= 80 ? "info" : "warning",
      title: isHit
        ? `Target Views terlampaui (${pct.toFixed(1)}%)`
        : `Pencapaian Views di ${pct.toFixed(1)}% dari target`,
      detail: `Terkumpul ${overview.totalViews.toLocaleString("id-ID")} views dari target KPI ${config.targetViewsKpi.toLocaleString("id-ID")} views.`,
      metricBadge: `${pct.toFixed(1)}% Views KPI`,
      recommendation: isHit
        ? "Pertahankan momentum dengan men-spark/boost top 10 konten organik ber-ER tinggi."
        : "Alokasikan Spark Ads / Codeboost pada konten dengan ER > rata-rata untuk mengejar sisa gap views.",
    });
  }

  // 2. Top KOL Concentration
  const topKol = kols[0];
  if (topKol && overview.totalViews > 0) {
    const sharePct = (topKol.totalViews / overview.totalViews) * 100;
    insights.push({
      id: "top-kol",
      severity: sharePct > 35 ? "warning" : "positive",
      title: `Top KOL: ${topKol.kolCanonicalName} menyumbang ${sharePct.toFixed(1)}% total views`,
      detail: `${topKol.totalViews.toLocaleString("id-ID")} views dan ${topKol.totalEngagement.toLocaleString("id-ID")} engagement dari ${topKol.deliverablesCount} deliverable (${topKol.tier}).`,
      metricBadge: `${topKol.totalViews.toLocaleString("id-ID")} Views`,
      recommendation:
        sharePct > 35
          ? "Performa sangat bertumpu pada 1 KOL viral; evaluasi distribusi tier agar campaign lebih merata."
          : "Jadikan KOL ini prioritas daftar Re-Engage untuk gelombang campaign berikutnya.",
    });
  }

  // 3. Platform Dominance
  if (platforms.length >= 2) {
    const lead = platforms[0];
    const runner = platforms[1];
    if (lead && runner) {
      insights.push({
        id: "platform-split",
        severity: "info",
        title: `${lead.platform} mendominasi ${lead.shareOfViewsPct.toFixed(1)}% distribusi views`,
        detail: `Rata-rata ${lead.avgViewsPerContent.toLocaleString("id-ID")} views/konten di ${lead.platform} dibanding ${runner.avgViewsPerContent.toLocaleString("id-ID")} views/konten di ${runner.platform}.`,
        metricBadge: `${lead.platform} Lead`,
        recommendation: `Prioritaskan hook & pacing format ${lead.platform} untuk konten utama, sementara ${runner.platform} dioptimalkan sebagai aset mirroring.`,
      });
    }
  }

  // 4. Most Cost-Efficient Tier (lowest CPV)
  const tiersWithCpv = tiers.filter((t) => t.cpvActualIdr !== null && t.cpvActualIdr > 0);
  if (tiersWithCpv.length > 0) {
    const bestTier = tiersWithCpv.reduce((best, cur) =>
      (cur.cpvActualIdr ?? Infinity) < (best.cpvActualIdr ?? Infinity) ? cur : best
    );
    insights.push({
      id: "best-tier-cpv",
      severity: "positive",
      title: `Tier paling efisien: ${bestTier.tier} (CPV Rp ${Math.round(bestTier.cpvActualIdr ?? 0).toLocaleString("id-ID")})`,
      detail: `Tier ${bestTier.tier} menghasilkan ${bestTier.totalViews.toLocaleString("id-ID")} views dari ${bestTier.deliverablesCount} konten dengan rata-rata ${bestTier.avgViewsPerContent.toLocaleString("id-ID")} views/konten.`,
      metricBadge: `CPV Rp ${Math.round(bestTier.cpvActualIdr ?? 0).toLocaleString("id-ID")}`,
      recommendation: `Tingkatkan porsi alokasi KOL tier ${bestTier.tier} untuk memaksimalkan efisiensi biaya per view.`,
    });
  }

  // 5. Underperforming Content Alert
  const zeroViewCount = kols.reduce(
    (acc, k) => acc + k.deliverables.filter((d) => d.actualViews === 0).length,
    0
  );
  if (zeroViewCount > 0) {
    insights.push({
      id: "zero-views-audit",
      severity: "action",
      title: `${zeroViewCount} konten tercatat 0 views`,
      detail: `Ditemukan ${zeroViewCount} deliverable dengan actual views = 0. Kemungkinan link belum ter-scrape, private, atau belum tayang.`,
      metricBadge: `${zeroViewCount} Perlu Audit`,
      recommendation: "Periksa ulang link post terkait di tab Content Performance sebelum Final Report dikunci.",
    });
  }

  return insights;
}
