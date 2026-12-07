import { jsPDF } from "jspdf";
import PptxGenJS from "pptxgenjs";
import {
  formatCompactNumber,
  formatCurrencyIdr,
  formatNumber,
  formatPercent,
} from "./formatters";
import {
  aggregateKolSummaries,
  computeCampaignOverview,
  computePlatformBreakdown,
  computeTierBreakdown,
  generateCampaignInsights,
} from "./kpiEngine";
import type { CampaignDataset } from "./types";

/**
 * Generates an executive 5-slide PowerPoint (.pptx) deck ready for client presentation.
 */
export async function exportCampaignPptxBlob(dataset: CampaignDataset): Promise<Blob> {
  const kols = aggregateKolSummaries(dataset.deliverables);
  const overview = computeCampaignOverview(dataset.deliverables, kols, dataset.config);
  const tiers = computeTierBreakdown(dataset.deliverables);
  const platforms = computePlatformBreakdown(dataset.deliverables);
  const insights = generateCampaignInsights(
    overview,
    kols,
    tiers,
    platforms,
    dataset.config
  );

  const pptx = new PptxGenJS();
  pptx.layout = "LAYOUT_16x9";
  pptx.author = "KOL Pulse";
  pptx.company = dataset.config.vendorName || "Agency";
  pptx.title = `${dataset.config.brandName} — ${dataset.config.subCategory} Campaign Report`;

  const SLATE_900 = "0F172A";
  const SLATE_600 = "475569";
  const SLATE_200 = "E2E8F0";
  const SLATE_50 = "F8FAFC";
  const SKY_500 = "0EA5E9";
  const EMERALD_600 = "059669";

  // Slide 1: Cover
  const slide1 = pptx.addSlide();
  slide1.background = { color: SLATE_900 };
  slide1.addText("KOL CAMPAIGN PERFORMANCE REPORT", {
    x: 0.8,
    y: 1.3,
    w: 11.7,
    h: 0.4,
    fontSize: 13,
    bold: true,
    color: SKY_500,
    charSpacing: 3,
  });
  slide1.addText(`${dataset.config.brandName} — ${dataset.config.subCategory}`, {
    x: 0.8,
    y: 1.9,
    w: 11.7,
    h: 1.2,
    fontSize: 34,
    bold: true,
    color: "FFFFFF",
  });
  slide1.addText(
    `Periode: ${dataset.config.gridMonth}  |  Total KOL Live: ${formatNumber(overview.totalKolLive)}  |  Konten Published: ${formatNumber(overview.totalContentPublished)}`,
    {
      x: 0.8,
      y: 3.4,
      w: 11.7,
      h: 0.5,
      fontSize: 15,
      color: "CBD5E1",
    }
  );
  slide1.addText(`Project: ${dataset.config.projectCode}`, {
    x: 0.8,
    y: 6.4,
    w: 11.7,
    h: 0.4,
    fontSize: 11,
    color: "94A3B8",
  });

  // Slide 2: Campaign Overview & KPI Achievement
  const slide2 = pptx.addSlide();
  slide2.background = { color: SLATE_50 };
  slide2.addText("1. Campaign Overview & KPI Achievement", {
    x: 0.6,
    y: 0.45,
    w: 12,
    h: 0.5,
    fontSize: 22,
    bold: true,
    color: SLATE_900,
  });

  const kpiCards = [
    { label: "KOL LIVE", val: formatNumber(overview.totalKolLive), sub: `Target ${formatNumber(dataset.config.targetKolCount)}` },
    { label: "CONTENT PUBLISHED", val: formatNumber(overview.totalContentPublished), sub: `Target ${formatNumber(dataset.config.targetDeliverablesCount)}` },
    { label: "TOTAL VIEWS", val: formatCompactNumber(overview.totalViews), sub: `${formatPercent(overview.viewsAchievementPct, 1)} KPI` },
    { label: "TOTAL ENGAGEMENT", val: formatCompactNumber(overview.totalEngagement), sub: `ER ${formatPercent(overview.overallErByViewsPct)}` },
    { label: "IMPRESSIONS", val: overview.totalImpressions > 0 ? formatCompactNumber(overview.totalImpressions) : "—", sub: "Campaign Impressions" },
    { label: "REACH", val: overview.totalReach > 0 ? formatCompactNumber(overview.totalReach) : "—", sub: "Unique Reach" },
    { label: "AVG VIEWS / KONTEN", val: formatCompactNumber(overview.avgViewsPerContent), sub: `Avg Eng ${formatNumber(overview.avgEngagementPerContent)}` },
    { label: "OVERALL ACHIEVEMENT", val: formatPercent(overview.overallCampaignAchievementPct, 1), sub: `CPV ${formatCurrencyIdr(overview.cpvActualIdr)}` },
  ];

  kpiCards.forEach((card, i) => {
    const col = i % 4;
    const row = Math.floor(i / 4);
    const x = 0.6 + col * 3.08;
    const y = 1.25 + row * 2.1;

    slide2.addShape(pptx.ShapeType.rect, {
      x,
      y,
      w: 2.88,
      h: 1.85,
      fill: { color: "FFFFFF" },
      line: { color: SLATE_200, width: 1 },
    });
    slide2.addText(card.label, {
      x: x + 0.18,
      y: y + 0.2,
      w: 2.5,
      h: 0.3,
      fontSize: 10,
      bold: true,
      color: SLATE_600,
    });
    slide2.addText(card.val, {
      x: x + 0.18,
      y: y + 0.6,
      w: 2.5,
      h: 0.6,
      fontSize: 24,
      bold: true,
      color: SLATE_900,
    });
    slide2.addText(card.sub, {
      x: x + 0.18,
      y: y + 1.3,
      w: 2.5,
      h: 0.3,
      fontSize: 10,
      color: EMERALD_600,
    });
  });

  // Slide 3: Platform & Tier Breakdown
  const slide3 = pptx.addSlide();
  slide3.background = { color: SLATE_50 };
  slide3.addText("2. Performa per Platform & Kategori Tier KOL", {
    x: 0.6,
    y: 0.45,
    w: 12,
    h: 0.5,
    fontSize: 22,
    bold: true,
    color: SLATE_900,
  });

  const platformTableRows: PptxGenJS.TableRow[] = [
    [
      { text: "Platform", options: { bold: true, fill: { color: SLATE_900 }, color: "FFFFFF" } },
      { text: "Konten", options: { bold: true, fill: { color: SLATE_900 }, color: "FFFFFF" } },
      { text: "Total Views", options: { bold: true, fill: { color: SLATE_900 }, color: "FFFFFF" } },
      { text: "Share Views", options: { bold: true, fill: { color: SLATE_900 }, color: "FFFFFF" } },
      { text: "Avg Views", options: { bold: true, fill: { color: SLATE_900 }, color: "FFFFFF" } },
      { text: "ER%", options: { bold: true, fill: { color: SLATE_900 }, color: "FFFFFF" } },
    ],
    ...platforms.map((p) => [
      { text: p.platform },
      { text: formatNumber(p.deliverablesCount) },
      { text: formatNumber(p.totalViews) },
      { text: formatPercent(p.shareOfViewsPct, 1) },
      { text: formatNumber(p.avgViewsPerContent) },
      { text: formatPercent(p.avgErByViewsPct) },
    ]),
  ];
  slide3.addTable(platformTableRows, {
    x: 0.6,
    y: 1.2,
    w: 12.1,
    fontSize: 11,
    border: { type: "solid", color: SLATE_200, pt: 1 },
    fill: { color: "FFFFFF" },
  });

  const tierTableRows: PptxGenJS.TableRow[] = [
    [
      { text: "Tier KOL", options: { bold: true, fill: { color: SLATE_900 }, color: "FFFFFF" } },
      { text: "KOL", options: { bold: true, fill: { color: SLATE_900 }, color: "FFFFFF" } },
      { text: "Konten", options: { bold: true, fill: { color: SLATE_900 }, color: "FFFFFF" } },
      { text: "Total Views", options: { bold: true, fill: { color: SLATE_900 }, color: "FFFFFF" } },
      { text: "Engagement", options: { bold: true, fill: { color: SLATE_900 }, color: "FFFFFF" } },
      { text: "CPV Aktual", options: { bold: true, fill: { color: SLATE_900 }, color: "FFFFFF" } },
      { text: "CPE", options: { bold: true, fill: { color: SLATE_900 }, color: "FFFFFF" } },
    ],
    ...tiers.map((t) => [
      { text: t.tier },
      { text: formatNumber(t.kolCount) },
      { text: formatNumber(t.deliverablesCount) },
      { text: formatNumber(t.totalViews) },
      { text: formatNumber(t.totalEngagement) },
      { text: formatCurrencyIdr(t.cpvActualIdr) },
      { text: formatCurrencyIdr(t.cpeIdr) },
    ]),
  ];
  slide3.addTable(tierTableRows, {
    x: 0.6,
    y: 3.7,
    w: 12.1,
    fontSize: 11,
    border: { type: "solid", color: SLATE_200, pt: 1 },
    fill: { color: "FFFFFF" },
  });

  // Slide 4: Top 10 KOL Leaderboard + Best/Lowest Content
  const slide4 = pptx.addSlide();
  slide4.background = { color: SLATE_50 };
  slide4.addText("3. Top 10 KOL & Highlight Konten", {
    x: 0.6,
    y: 0.45,
    w: 12,
    h: 0.5,
    fontSize: 22,
    bold: true,
    color: SLATE_900,
  });

  const kolTableRows: PptxGenJS.TableRow[] = [
    [
      { text: "#", options: { bold: true, fill: { color: SLATE_900 }, color: "FFFFFF" } },
      { text: "Nama KOL", options: { bold: true, fill: { color: SLATE_900 }, color: "FFFFFF" } },
      { text: "Tier", options: { bold: true, fill: { color: SLATE_900 }, color: "FFFFFF" } },
      { text: "Konten", options: { bold: true, fill: { color: SLATE_900 }, color: "FFFFFF" } },
      { text: "Total Views", options: { bold: true, fill: { color: SLATE_900 }, color: "FFFFFF" } },
      { text: "Engagement", options: { bold: true, fill: { color: SLATE_900 }, color: "FFFFFF" } },
      { text: "ER%", options: { bold: true, fill: { color: SLATE_900 }, color: "FFFFFF" } },
    ],
    ...kols.slice(0, 10).map((k, idx) => [
      { text: String(idx + 1) },
      { text: k.kolCanonicalName },
      { text: k.tier },
      { text: String(k.deliverablesCount) },
      { text: formatNumber(k.totalViews) },
      { text: formatNumber(k.totalEngagement) },
      { text: formatPercent(k.erPct) },
    ]),
  ];
  slide4.addTable(kolTableRows, {
    x: 0.6,
    y: 1.15,
    w: 12.1,
    fontSize: 10,
    border: { type: "solid", color: SLATE_200, pt: 1 },
    fill: { color: "FFFFFF" },
  });

  if (overview.bestContent) {
    slide4.addText(
      `Best Content: @${overview.bestContent.username} (${overview.bestContent.platform}) — ${formatNumber(overview.bestContent.actualViews)} views · ${formatNumber(overview.bestContent.engagement)} eng`,
      { x: 0.6, y: 6.25, w: 12.1, h: 0.35, fontSize: 11, bold: true, color: EMERALD_600 }
    );
  }
  if (overview.lowestContent) {
    slide4.addText(
      `Lowest Content: @${overview.lowestContent.username} (${overview.lowestContent.platform}) — ${formatNumber(overview.lowestContent.actualViews)} views · ${formatNumber(overview.lowestContent.engagement)} eng`,
      { x: 0.6, y: 6.6, w: 12.1, h: 0.35, fontSize: 11, color: SLATE_600 }
    );
  }

  // Slide 5: Automated Insights & Recommendations
  const slide5 = pptx.addSlide();
  slide5.background = { color: SLATE_50 };
  slide5.addText("4. Automated Insights & Recommendations", {
    x: 0.6,
    y: 0.45,
    w: 12,
    h: 0.5,
    fontSize: 22,
    bold: true,
    color: SLATE_900,
  });

  insights.slice(0, 5).forEach((ins, idx) => {
    const y = 1.2 + idx * 1.15;
    slide5.addShape(pptx.ShapeType.rect, {
      x: 0.6,
      y,
      w: 12.1,
      h: 1.0,
      fill: { color: "FFFFFF" },
      line: { color: SLATE_200, width: 1 },
    });
    slide5.addText(`${ins.title} [${ins.metricBadge}]`, {
      x: 0.8,
      y: y + 0.1,
      w: 11.7,
      h: 0.3,
      fontSize: 12,
      bold: true,
      color: SLATE_900,
    });
    slide5.addText(`${ins.detail}  Rekomendasi: ${ins.recommendation}`, {
      x: 0.8,
      y: y + 0.45,
      w: 11.7,
      h: 0.45,
      fontSize: 10,
      color: SLATE_600,
    });
  });

  const out = await pptx.write({ outputType: "blob" });
  return out as Blob;
}

/**
 * Generates a direct downloadable client-ready Executive Summary PDF (.pdf).
 */
export function exportCampaignPdfBlob(dataset: CampaignDataset): Blob {
  const kols = aggregateKolSummaries(dataset.deliverables);
  const overview = computeCampaignOverview(dataset.deliverables, kols, dataset.config);
  const tiers = computeTierBreakdown(dataset.deliverables);
  const platforms = computePlatformBreakdown(dataset.deliverables);
  const insights = generateCampaignInsights(
    overview,
    kols,
    tiers,
    platforms,
    dataset.config
  );

  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
  let y = 16;

  const ensurePage = (neededMm: number) => {
    if (y + neededMm > 280) {
      doc.addPage();
      y = 16;
    }
  };

  // Header Banner
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, 210, 28, "F");
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(15);
  doc.setFont("helvetica", "bold");
  doc.text(`${dataset.config.brandName} — ${dataset.config.subCategory}`, 14, 12);
  doc.setFontSize(9);
  doc.setFont("helvetica", "normal");
  doc.setTextColor(203, 213, 225);
  doc.text(
    `Periode: ${dataset.config.gridMonth}  |  Project: ${dataset.config.projectCode}  |  KOL Pulse Report`,
    14,
    20
  );

  y = 38;
  doc.setTextColor(15, 23, 42);
  doc.setFontSize(12);
  doc.setFont("helvetica", "bold");
  doc.text("1. Campaign Overview & KPI Achievement", 14, y);
  y += 7;

  doc.setFontSize(9.5);
  doc.setFont("helvetica", "normal");
  const summaryLines = [
    `KOL Live: ${formatNumber(overview.totalKolLive)} / ${formatNumber(dataset.config.targetKolCount)} (${formatPercent(overview.kolDeliveryAchievementPct, 1)})`,
    `Content Published: ${formatNumber(overview.totalContentPublished)} / ${formatNumber(dataset.config.targetDeliverablesCount)} (${formatPercent(overview.contentDeliveryAchievementPct, 1)})`,
    `Total Views: ${formatNumber(overview.totalViews)} (Organic: ${formatNumber(overview.totalOrganicViews)} | ${formatPercent(overview.viewsAchievementPct, 1)} KPI)`,
    `Total Impressions: ${overview.totalImpressions > 0 ? formatNumber(overview.totalImpressions) : "—"}  |  Total Reach: ${overview.totalReach > 0 ? formatNumber(overview.totalReach) : "—"}`,
    `Total Engagement: ${formatNumber(overview.totalEngagement)} (Likes ${formatNumber(overview.totalLikes)}, Comment ${formatNumber(overview.totalComments)}, Share ${formatNumber(overview.totalShares)}, Save ${formatNumber(overview.totalSaves)})`,
    `Avg Views / Content: ${formatNumber(overview.avgViewsPerContent)}  |  Avg Eng / Content: ${formatNumber(overview.avgEngagementPerContent)}  |  ER Views: ${formatPercent(overview.overallErByViewsPct)}`,
    `CPV Actual: ${formatCurrencyIdr(overview.cpvActualIdr)}  |  CPE: ${formatCurrencyIdr(overview.cpeIdr)}  |  Overall Achievement: ${formatPercent(overview.overallCampaignAchievementPct, 1)}`,
  ];
  for (const line of summaryLines) {
    ensurePage(6);
    doc.text(line, 14, y);
    y += 5.5;
  }

  y += 4;
  ensurePage(24);
  doc.setFontSize(12);
  doc.setFont("helvetica", "bold");
  doc.text("2. Performa per Tier KOL", 14, y);
  y += 6;
  doc.setFontSize(9);
  doc.setFont("helvetica", "normal");
  for (const t of tiers) {
    ensurePage(6);
    doc.text(
      `${t.tier}: ${t.kolCount} KOL, ${t.deliverablesCount} konten | Views ${formatNumber(t.totalViews)} | Eng ${formatNumber(t.totalEngagement)} | ER ${formatPercent(t.avgErByViewsPct)} | CPV ${formatCurrencyIdr(t.cpvActualIdr)}`,
      14,
      y
    );
    y += 5.5;
  }

  y += 4;
  ensurePage(30);
  doc.setFontSize(12);
  doc.setFont("helvetica", "bold");
  doc.text("3. Top 10 KOL Leaderboard", 14, y);
  y += 6;
  doc.setFontSize(9);
  doc.setFont("helvetica", "normal");
  kols.slice(0, 10).forEach((k, idx) => {
    ensurePage(6);
    doc.text(
      `#${idx + 1} ${k.kolCanonicalName} (${k.tier}) — Views: ${formatNumber(k.totalViews)} | Eng: ${formatNumber(k.totalEngagement)} | Avg Views: ${formatNumber(k.avgViewsPerContent)} | ER: ${formatPercent(k.erPct)}`,
      14,
      y
    );
    y += 5.5;
  });

  y += 4;
  ensurePage(24);
  doc.setFontSize(12);
  doc.setFont("helvetica", "bold");
  doc.text("4. Automated Insights & Recommendations", 14, y);
  y += 6;
  doc.setFontSize(9);
  doc.setFont("helvetica", "normal");
  for (const ins of insights) {
    ensurePage(14);
    doc.setFont("helvetica", "bold");
    doc.text(`• ${ins.title} (${ins.metricBadge})`, 14, y);
    y += 4.5;
    doc.setFont("helvetica", "normal");
    const wrapped = doc.splitTextToSize(`${ins.detail} Rekomendasi: ${ins.recommendation}`, 180) as string[];
    for (const wLine of wrapped) {
      ensurePage(5);
      doc.text(wLine, 17, y);
      y += 4.5;
    }
    y += 1.5;
  }

  return doc.output("blob");
}
