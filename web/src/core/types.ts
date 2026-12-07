export type SocialPlatform = "TikTok" | "Instagram" | "YouTube" | "Other";

export type KolTier = "NANO" | "MICRO" | "MID" | "MACRO" | "MEGA";

export type MetricsStatus =
  | "complete"
  | "partial"
  | "hidden_metrics"
  | "unavailable"
  | "verified_manual";

export interface CampaignConfig {
  id: string;
  projectCode: string;
  brandName: string;
  subCategory: string;
  gridMonth: string;
  budgetIdr: number;
  targetKolCount: number;
  targetDeliverablesCount: number;
  targetViewsKpi: number;
  targetEngagementKpi: number;
  vendorName: string;
  vendorPicContact: string;
  traackrLink: string;
  updatedAt: string;
}

export interface RawDeliverableInput {
  id?: string;
  rowSeq?: number;
  kolCanonicalName?: string;
  username: string;
  platform: SocialPlatform;
  deliverableType?: string;
  followers: number | null;
  tier?: string;
  persona?: string;
  tribes?: string;
  phase?: string;
  postDate?: string | null;
  linkPost?: string;
  rateIdr?: number;
  traackrViews?: number;
  avgViews?: number;
  actualViews: number | null;
  boostedViews?: number;
  clicks?: number;
  impressions?: number;
  reach?: number;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  saves: number | null;
  metricsStatus?: MetricsStatus;
  metricSource?: string;
  remarks?: string;
  lastUpdatedUtc?: string | null;
  kpiViewsTarget?: number;
  contentAngle?: string;
  pillar?: string;
  sparkAds?: string;
  trendMining?: string;
  trendName?: string;
  yellowCart?: string;
  kolType?: string;
  agency?: string;
  musicAvailability?: string;
  proofOfIpRight?: string;
  otherTalent?: string;
  consentLetter?: string;
  codeboost?: string;
  picName?: string;
  approvalStatus?: string;
  productionStatus?: string;
}

export interface ContentDeliverableRow {
  id: string;
  rowSeq: number;
  kolCanonicalName: string;
  username: string;
  platform: SocialPlatform;
  deliverableType: string;
  followers: number | null;
  tier: KolTier;
  persona: string;
  tribes: string;
  phase: string;
  postDate: string | null;
  linkPost: string;
  normalizedUrl: string;
  rateIdr: number;
  traackrViews: number;
  avgViews: number;
  actualViews: number | null;
  boostedViews: number;
  organicViews: number | null;
  clicks: number;
  impressions: number;
  reach: number;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  saves: number | null;
  engagement: number | null;
  metricsStatus: MetricsStatus;
  metricSource: string;
  remarks: string;
  lastUpdatedUtc: string | null;
  kpiViewsTarget: number;
  achievementPct: number | null;
  erByFollowersPct: number | null;
  erByViewsPct: number | null;
  cpvTargetIdr: number | null;
  cpvActualIdr: number | null;
  cpeIdr: number | null;
  contentAngle: string;
  pillar: string;
  sparkAds: string;
  trendMining: string;
  trendName: string;
  yellowCart: string;
  kolType: string;
  agency: string;
  musicAvailability: string;
  proofOfIpRight: string;
  otherTalent: string;
  consentLetter: string;
  codeboost: string;
  picName: string;
  approvalStatus: string;
  productionStatus: string;
}

export interface KolSummary {
  kolCanonicalName: string;
  usernames: string[];
  platforms: SocialPlatform[];
  deliverablesCount: number;
  maxFollowers: number;
  tier: KolTier;
  persona: string;
  picName: string;
  totalCostIdr: number;
  totalViews: number;
  totalOrganicViews: number;
  totalImpressions: number;
  totalReach: number;
  totalEngagement: number;
  avgViewsPerContent: number;
  avgEngagementPerContent: number;
  erPct: number | null;
  cpvActualIdr: number | null;
  cpeIdr: number | null;
  bestContent: ContentDeliverableRow;
  deliverables: ContentDeliverableRow[];
}

export interface PhasePacingRow {
  phase: string;
  startDate: string;
  endDate: string;
  planned: number;
  actual: number;
  timeProgressPct: number;
  actualProgressPct: number | null;
  catchUpDaily: number;
  variance: number;
}

export interface PersonaQuotaRow {
  persona: string;
  targetQuota: number | null;
  actualKolCount: number;
  deliverablesCount: number;
  totalViews: number;
  totalEngagement: number;
  avgErByViewsPct: number | null;
}

export interface TierPerformanceRow {
  tier: KolTier;
  kolCount: number;
  deliverablesCount: number;
  totalCostIdr: number;
  totalViews: number;
  totalEngagement: number;
  avgViewsPerContent: number;
  avgEngagementPerContent: number;
  avgErByViewsPct: number | null;
  cpvActualIdr: number | null;
  cpeIdr: number | null;
}

export interface PlatformPerformanceRow {
  platform: SocialPlatform;
  deliverablesCount: number;
  totalViews: number;
  totalEngagement: number;
  avgViewsPerContent: number;
  avgEngagementPerContent: number;
  avgErByViewsPct: number | null;
  shareOfViewsPct: number;
}

export interface DailyTrendPoint {
  date: string;
  deliverablesCount: number;
  views: number;
  engagement: number;
}

export interface CampaignOverviewMetrics {
  totalKolLive: number;
  totalContentPublished: number;
  totalViews: number;
  totalOrganicViews: number;
  totalBoostedViews: number;
  totalTraackrViews: number;
  totalImpressions: number;
  totalReach: number;
  totalLikes: number;
  totalComments: number;
  totalShares: number;
  totalSaves: number;
  totalEngagement: number;
  hiddenMetricsCount: number;
  totalCostIdr: number;
  avgViewsPerContent: number;
  avgEngagementPerContent: number;
  overallErByViewsPct: number | null;
  overallErByFollowersPct: number | null;
  cpvActualIdr: number | null;
  cpeIdr: number | null;
  kolDeliveryAchievementPct: number | null;
  contentDeliveryAchievementPct: number | null;
  viewsAchievementPct: number | null;
  engagementAchievementPct: number | null;
  overallCampaignAchievementPct: number | null;
  bestContent: ContentDeliverableRow | null;
  lowestContent: ContentDeliverableRow | null;
}

export type InsightSeverity = "positive" | "warning" | "action" | "info";

export interface CampaignInsight {
  id: string;
  severity: InsightSeverity;
  title: string;
  detail: string;
  metricBadge: string;
  recommendation: string;
}

export interface CampaignDataset {
  config: CampaignConfig;
  deliverables: ContentDeliverableRow[];
  phasePacing: PhasePacingRow[];
  personaTargets: Record<string, number>;
  sourceFileName: string;
  importedAt: string;
}

export interface FilterState {
  search: string;
  platform: "ALL" | SocialPlatform;
  tier: "ALL" | KolTier;
  persona: string;
  phase: string;
}
