import * as XLSX from "xlsx";
import {
  aggregateKolSummaries,
  computeCampaignOverview,
  computeDeliverableRow,
  deduplicateDeliverables,
  normalizePostUrl,
  resolvePlatform,
} from "./kpiEngine";
import type {
  CampaignConfig,
  CampaignDataset,
  ContentDeliverableRow,
  MetricsStatus,
  PhasePacingRow,
  RawDeliverableInput,
} from "./types";

export interface ColumnMapping {
  kolCanonicalName: string;
  username: string;
  platform: string;
  deliverableType: string;
  followers: string;
  tier: string;
  persona: string;
  phase: string;
  postDate: string;
  linkPost: string;
  rateIdr: string;
  actualViews: string;
  boostedViews: string;
  traackrViews: string;
  impressions: string;
  reach: string;
  likes: string;
  comments: string;
  shares: string;
  saves: string;
  kpiViewsTarget: string;
  remarks: string;
  lastUpdatedUtc: string;
  metricsStatus: string;
  metricSource: string;
}

export type MappingField = keyof ColumnMapping;

export interface SheetPreview {
  sheetName: string;
  headers: string[];
  rows: Record<string, unknown>[];
  suggestedMapping: ColumnMapping;
}

export interface WorkbookParseResult {
  mode: "ldb-workbook" | "auto-mapped" | "generic-tabular";
  dataset: CampaignDataset | null;
  sheetNames: string[];
  previews: SheetPreview[];
  diagnostics: {
    totalRowsRead: number;
    skippedEmptyRows: number;
    duplicateLinksCount: number;
    zeroViewsCount: number;
    warnings: string[];
  };
}

function cleanStr(val: unknown): string {
  if (val === null || val === undefined) return "";
  const s = String(val).replace(/\r?\n/g, " ").trim();
  if (s === "#DIV/0!" || s === "#REF!" || s === "#N/A" || s === "#VALUE!") return "";
  return s;
}

function parseFlexibleNumber(val: unknown): number | null {
  if (val === null || val === undefined || val === "") return null;
  if (typeof val === "number") {
    return Number.isFinite(val) ? val : null;
  }
  const s = cleanStr(val);
  if (!s) return null;
  // Strip currency prefixes ("Rp", "$"), percentage signs, and whitespace
  let cleaned = s.replace(/^(rp|idr)\s*/i, "").replace(/%$/g, "").trim();
  // Handle Indonesian/European thousands separator vs decimal separator carefully
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(cleaned)) {
    cleaned = cleaned.replace(/\./g, "").replace(",", ".");
  } else if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(cleaned)) {
    cleaned = cleaned.replace(/,/g, "");
  } else if (/^\d+,\d+$/.test(cleaned)) {
    cleaned = cleaned.replace(",", ".");
  }
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

function parseExcelDate(val: unknown): string | null {
  if (val === null || val === undefined || val === "") return null;
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    return val.toISOString().slice(0, 10);
  }
  if (typeof val === "number" && Number.isFinite(val) && val > 20000 && val < 90000) {
    const parsed = XLSX.SSF.parse_date_code(val);
    if (parsed) {
      const y = String(parsed.y).padStart(4, "0");
      const m = String(parsed.m).padStart(2, "0");
      const d = String(parsed.d).padStart(2, "0");
      return `${y}-${m}-${d}`;
    }
  }
  const s = cleanStr(val);
  if (!s) return null;
  const isoMatch = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) return isoMatch[0];
  const dmyMatch = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/);
  if (dmyMatch) {
    const day = dmyMatch[1]!.padStart(2, "0");
    const month = dmyMatch[2]!.padStart(2, "0");
    const year = dmyMatch[3]!.length === 2 ? `20${dmyMatch[3]}` : dmyMatch[3]!;
    return `${year}-${month}-${day}`;
  }
  const dt = new Date(s);
  if (!Number.isNaN(dt.getTime())) {
    return dt.toISOString().slice(0, 10);
  }
  return s;
}

const HEADER_ALIASES: Record<MappingField, string[]> = {
  kolCanonicalName: ["nama kol", "kol canonical", "creator name", "influencer name", "kol name", "nama"],
  username: ["username", "handle", "account", "kol name", "creator", "akun"],
  platform: ["platform", "channel", "sosmed", "social media"],
  deliverableType: ["deliverable", "content type", "format", "jenis konten"],
  followers: ["followers", "follower", "jumlah followers"],
  tier: ["tier", "kategori kol", "kol tier"],
  persona: ["kol persona", "persona", "category", "kategori", "niche"],
  phase: ["phase", "week", "minggu", "batch"],
  postDate: ["date post", "posting date", "post date", "tanggal post", "date"],
  linkPost: ["link post", "url", "post url", "link", "link konten"],
  rateIdr: ["rate", "total cost", "cost", "price", "fee", "budget"],
  actualViews: ["actual views", "views", "total views", "video views", "play"],
  boostedViews: ["boosted views", "boost views", "ads views"],
  traackrViews: ["traackr views", "traackr"],
  impressions: ["impressions", "impression"],
  reach: ["reach", "jangkauan"],
  likes: ["likes", "like"],
  comments: ["comment", "comments", "komentar"],
  shares: ["share", "shares"],
  saves: ["save", "saves", "bookmarks"],
  kpiViewsTarget: ["kpi views", "target views", "kpi. views"],
  remarks: ["remarks", "note", "notes", "catatan"],
  lastUpdatedUtc: ["last updated", "updated at", "scraped at"],
  metricsStatus: ["status", "scrape status", "metrics status"],
  metricSource: ["metric source", "source", "sumber"],
};

export function autoDetectColumnMapping(headers: string[]): ColumnMapping {
  const normalizedHeaders = headers.map((h) => ({
    raw: h,
    norm: h.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim(),
  }));

  const findBest = (aliases: string[], excludeWords: string[] = []): string => {
    const allowed = normalizedHeaders.filter(
      (h) => !excludeWords.some((ex) => h.norm.includes(ex))
    );
    for (const alias of aliases) {
      const exact = allowed.find((h) => h.norm === alias);
      if (exact) return exact.raw;
    }
    for (const alias of aliases) {
      const partial = allowed.find((h) => h.norm.includes(alias));
      if (partial) return partial.raw;
    }
    return "";
  };

  return {
    kolCanonicalName: findBest(HEADER_ALIASES.kolCanonicalName),
    username: findBest(HEADER_ALIASES.username),
    platform: findBest(HEADER_ALIASES.platform),
    deliverableType: findBest(HEADER_ALIASES.deliverableType),
    followers: findBest(HEADER_ALIASES.followers),
    tier: findBest(HEADER_ALIASES.tier),
    persona: findBest(HEADER_ALIASES.persona),
    phase: findBest(HEADER_ALIASES.phase),
    postDate: findBest(HEADER_ALIASES.postDate, ["updated", "last"]),
    linkPost: findBest(HEADER_ALIASES.linkPost),
    rateIdr: findBest(HEADER_ALIASES.rateIdr),
    actualViews: findBest(HEADER_ALIASES.actualViews),
    boostedViews: findBest(HEADER_ALIASES.boostedViews),
    traackrViews: findBest(HEADER_ALIASES.traackrViews),
    impressions: findBest(HEADER_ALIASES.impressions),
    reach: findBest(HEADER_ALIASES.reach),
    likes: findBest(HEADER_ALIASES.likes),
    comments: findBest(HEADER_ALIASES.comments),
    shares: findBest(HEADER_ALIASES.shares),
    saves: findBest(HEADER_ALIASES.saves),
    kpiViewsTarget: findBest(HEADER_ALIASES.kpiViewsTarget),
    remarks: findBest(HEADER_ALIASES.remarks),
    lastUpdatedUtc: findBest(HEADER_ALIASES.lastUpdatedUtc),
    metricsStatus: findBest(HEADER_ALIASES.metricsStatus),
    metricSource: findBest(HEADER_ALIASES.metricSource),
  };
}

export function canAutoApplyMapping(mapping: ColumnMapping): boolean {
  const hasActor = Boolean(mapping.username || mapping.kolCanonicalName);
  const hasMetric = Boolean(mapping.actualViews);
  const hasSourceHint = Boolean(mapping.platform || mapping.linkPost);
  return hasActor && hasMetric && hasSourceHint;
}

function sheetToPreview(sheet: XLSX.WorkSheet, sheetName: string): SheetPreview {
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: null });
  // Find the first row with at least 3 non-empty string cells to act as header row
  let headerRowIdx = 0;
  for (let i = 0; i < Math.min(matrix.length, 20); i++) {
    const row = matrix[i] ?? [];
    const stringCount = row.filter((c) => typeof c === "string" && cleanStr(c).length > 0).length;
    if (stringCount >= 3) {
      headerRowIdx = i;
      break;
    }
  }

  const rawHeaderRow = matrix[headerRowIdx] ?? [];
  const headers: string[] = [];
  const usedNames = new Map<string, number>();

  rawHeaderRow.forEach((cell, idx) => {
    const base = cleanStr(cell) || `Column_${idx + 1}`;
    const seen = usedNames.get(base) ?? 0;
    usedNames.set(base, seen + 1);
    headers.push(seen > 0 ? `${base} (${seen + 1})` : base);
  });

  const rows: Record<string, unknown>[] = [];
  for (let r = headerRowIdx + 1; r < matrix.length; r++) {
    const arr = matrix[r];
    if (!arr || arr.every((c) => c === null || c === undefined || cleanStr(c) === "")) {
      continue;
    }
    const obj: Record<string, unknown> = {};
    headers.forEach((h, idx) => {
      obj[h] = arr[idx] ?? null;
    });
    rows.push(obj);
  }

  return {
    sheetName,
    headers,
    rows,
    suggestedMapping: autoDetectColumnMapping(headers),
  };
}

interface MonitoringLookupInfo {
  canonicalName: string;
  picName: string;
  approvalStatus: string;
  productionStatus: string;
  briefType: string;
  trendName: string;
  yellowCart: string;
  codeboost: string;
}

function extractMonitoringLookup(wb: XLSX.WorkBook): {
  byUrl: Map<string, MonitoringLookupInfo>;
  byUsername: Map<string, MonitoringLookupInfo>;
} {
  const byUrl = new Map<string, MonitoringLookupInfo>();
  const byUsername = new Map<string, MonitoringLookupInfo>();
  const sheetName = wb.SheetNames.find((n) => n.toLowerCase().includes("monitoring brief"));
  if (!sheetName) return { byUrl, byUsername };

  const sheet = wb.Sheets[sheetName];
  if (!sheet) return { byUrl, byUsername };

  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: null });
  let headerIdx = -1;
  for (let i = 0; i < Math.min(matrix.length, 25); i++) {
    const row = matrix[i] ?? [];
    if (row.some((c) => cleanStr(c).toLowerCase() === "nama kol")) {
      headerIdx = i;
      break;
    }
  }
  if (headerIdx < 0) return { byUrl, byUsername };

  for (let r = headerIdx + 1; r < matrix.length; r++) {
    const row = matrix[r];
    if (!row) continue;
    const canonicalName = cleanStr(row[1]);
    if (!canonicalName) continue;

    const uUtama = cleanStr(row[2]).replace(/^@/, "").toLowerCase();
    const uMirror = cleanStr(row[9]).replace(/^@/, "").toLowerCase();
    const picName = cleanStr(row[16]);
    const approvalStatus = cleanStr(row[18]);
    const briefType = cleanStr(row[22]);
    const trendName = cleanStr(row[23]);
    const productionStatus = cleanStr(row[39]);
    const linkUtama = normalizePostUrl(cleanStr(row[41]));
    const codeboostUtama = cleanStr(row[47]);
    const ycUtama = cleanStr(row[48]);
    const linkMirror = normalizePostUrl(cleanStr(row[51]));
    const codeboostMirror = cleanStr(row[52]);
    const ycMirror = cleanStr(row[53]);

    const baseInfo: MonitoringLookupInfo = {
      canonicalName,
      picName,
      approvalStatus,
      productionStatus,
      briefType,
      trendName,
      yellowCart: ycUtama,
      codeboost: codeboostUtama,
    };

    if (uUtama) byUsername.set(uUtama, baseInfo);
    if (uMirror) {
      byUsername.set(uMirror, {
        ...baseInfo,
        yellowCart: ycMirror || ycUtama,
        codeboost: codeboostMirror || codeboostUtama,
      });
    }
    if (linkUtama) byUrl.set(linkUtama, baseInfo);
    if (linkMirror) {
      byUrl.set(linkMirror, {
        ...baseInfo,
        yellowCart: ycMirror || ycUtama,
        codeboost: codeboostMirror || codeboostUtama,
      });
    }
  }

  return { byUrl, byUsername };
}

function extractPhasePacing(wb: XLSX.WorkBook): PhasePacingRow[] {
  const sheet = wb.Sheets["Summary Phase"];
  if (!sheet) return [];

  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: null });
  const startRow = matrix.find((r) => cleanStr(r?.[0]).toLowerCase() === "start date");
  const endRow = matrix.find((r) => cleanStr(r?.[0]).toLowerCase() === "end date");
  const plannedRow = matrix.find((r) => cleanStr(r?.[0]).toLowerCase() === "planned");
  const actualRow = matrix.find((r) => cleanStr(r?.[0]).toLowerCase() === "actual");
  const timeRow = matrix.find((r) => cleanStr(r?.[0]).toLowerCase() === "time progress");
  const catchRow = matrix.find((r) => cleanStr(r?.[0]).toLowerCase().includes("catch up"));

  if (!plannedRow || !actualRow) return [];

  const phases: PhasePacingRow[] = [];
  for (let col = 1; col <= 6; col++) {
    const planned = parseFlexibleNumber(plannedRow[col]);
    const actual = parseFlexibleNumber(actualRow[col]);
    if (planned === null && actual === null) continue;

    const p = planned ?? 0;
    const a = actual ?? 0;
    const rawTime = cleanStr(timeRow?.[col]).replace("%", "");
    const timePct = parseFlexibleNumber(rawTime) ?? 100;
    const actualPct = p > 0 ? Number(((a / p) * 100).toFixed(1)) : null;

    phases.push({
      phase: `Phase ${col}`,
      startDate: parseExcelDate(startRow?.[col]) ?? "",
      endDate: parseExcelDate(endRow?.[col]) ?? "",
      planned: p,
      actual: a,
      timeProgressPct: timePct <= 1 ? Math.round(timePct * 100) : timePct,
      actualProgressPct: actualPct,
      catchUpDaily: parseFlexibleNumber(catchRow?.[col]) ?? Math.max(0, p - a),
      variance: a - p,
    });
  }
  return phases;
}

function extractPersonaTargets(wb: XLSX.WorkBook): Record<string, number> {
  const targets: Record<string, number> = {};
  const sheet = wb.Sheets["tititp fita"];
  if (!sheet) return targets;

  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: null });
  for (const row of matrix) {
    if (!row) continue;
    const label = cleanStr(row[4]);
    const targetVal = parseFlexibleNumber(row[6]);
    if (label && targetVal !== null && label.toLowerCase() !== "grand total" && label !== "19") {
      targets[label] = targetVal;
    }
  }
  return targets;
}

function parseLdbReportSheet(
  wb: XLSX.WorkBook,
  fileName: string
): { dataset: CampaignDataset; diagnostics: WorkbookParseResult["diagnostics"] } {
  const reportSheetName = wb.SheetNames.includes("Final Report") ? "Final Report" : "Weekly Report";
  const sheet = wb.Sheets[reportSheetName]!;
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: null });

  let headerIdx = 1;
  for (let i = 0; i < Math.min(matrix.length, 10); i++) {
    const row = matrix[i] ?? [];
    if (row.some((c) => cleanStr(c).toLowerCase() === "kol name")) {
      headerIdx = i;
      break;
    }
  }

  const headers = (matrix[headerIdx] ?? []).map((h) => cleanStr(h));
  const colIndex = (name: string) =>
    headers.findIndex((h) => h.toLowerCase() === name.toLowerCase());

  const idx = {
    campaign: colIndex("Campaign"),
    subCat: colIndex("Sub Category"),
    gridMonth: colIndex("Grid Month"),
    datePost: colIndex("Date Post"),
    phase: colIndex("Phase"),
    kolName: colIndex("KOL Name"),
    followers: colIndex("Followers"),
    tier: colIndex("Tier"),
    persona: colIndex("KOL Persona"),
    tribes: colIndex("KOL Tribes"),
    deliverable: colIndex("Deliverable"),
    platform: colIndex("Platform"),
    linkPost: colIndex("Link Post"),
    rate: colIndex("Rate"),
    traackrViews: colIndex("Traackr Views"),
    avgViews: colIndex("Avg. Views"),
    actualViews: colIndex("Actual Views"),
    boostedViews: colIndex("Boosted Views"),
    clicks: colIndex("Clicks"),
    likes: colIndex("Likes"),
    comment: colIndex("Comment"),
    share: colIndex("Share"),
    save: colIndex("Save"),
    contentAngle: colIndex("Content Angle"),
    pillar: colIndex("Pillar"),
    sparkAds: colIndex("Spark Ads"),
    trendMining: colIndex("Trend Mining"),
    trendName: colIndex("Trend Name"),
    yellowCart: colIndex("Yellow Cart Notes"),
    kolType: colIndex("KOL Type"),
    agency: colIndex("Agency"),
    musicAvail: colIndex("Music Availability"),
    proofIp: colIndex("Proof of IP Right"),
    otherTalent: colIndex("Other Talent"),
    consentLetter: colIndex("Consent Letter"),
    traackrLink: colIndex("Campaign Traackr Link"),
    remarks: colIndex("Remarks"),
  };

  const { byUrl, byUsername } = extractMonitoringLookup(wb);
  const rawDeliverables: ContentDeliverableRow[] = [];
  let skippedEmptyRows = 0;
  let zeroViewsCount = 0;
  let totalBudgetFromRows = 0;
  let brandName = "Campaign";
  let subCategory = "";
  let gridMonth = "";
  let traackrLink = "";

  for (let r = headerIdx + 1; r < matrix.length; r++) {
    const row = matrix[r];
    if (!row) {
      skippedEmptyRows++;
      continue;
    }
    const username = cleanStr(row[idx.kolName]);
    const linkPost = cleanStr(row[idx.linkPost]);
    if (!username && !linkPost) {
      skippedEmptyRows++;
      continue;
    }

    if (!brandName || brandName === "Campaign") {
      const b = cleanStr(row[idx.campaign]);
      if (b) brandName = b;
    }
    if (!subCategory) subCategory = cleanStr(row[idx.subCat]);
    if (!gridMonth) gridMonth = cleanStr(row[idx.gridMonth]);
    if (!traackrLink && idx.traackrLink >= 0) traackrLink = cleanStr(row[idx.traackrLink]);

    const normUrl = normalizePostUrl(linkPost);
    const mon =
      (normUrl ? byUrl.get(normUrl) : undefined) ??
      byUsername.get(username.replace(/^@/, "").toLowerCase());

    const rateIdr = parseFlexibleNumber(row[idx.rate]) ?? 0;
    const actualViews = parseFlexibleNumber(row[idx.actualViews]);
    if (actualViews === 0) zeroViewsCount++;

    const rawLikes = idx.likes >= 0 ? parseFlexibleNumber(row[idx.likes]) : null;
    const rawComments = idx.comment >= 0 ? parseFlexibleNumber(row[idx.comment]) : null;
    const rawShares = idx.share >= 0 ? parseFlexibleNumber(row[idx.share]) : null;
    const rawSaves = idx.save >= 0 ? parseFlexibleNumber(row[idx.save]) : null;

    const input: RawDeliverableInput = {
      rowSeq: rawDeliverables.length + 1,
      kolCanonicalName: mon?.canonicalName ?? username,
      username,
      platform: resolvePlatform(cleanStr(row[idx.platform]), linkPost),
      deliverableType: cleanStr(row[idx.deliverable]),
      followers: parseFlexibleNumber(row[idx.followers]),
      tier: cleanStr(row[idx.tier]),
      persona: cleanStr(row[idx.persona]),
      tribes: idx.tribes >= 0 ? cleanStr(row[idx.tribes]) : "",
      phase: cleanStr(row[idx.phase]),
      postDate: parseExcelDate(row[idx.datePost]),
      linkPost,
      rateIdr,
      traackrViews: idx.traackrViews >= 0 ? (parseFlexibleNumber(row[idx.traackrViews]) ?? 0) : 0,
      avgViews: idx.avgViews >= 0 ? (parseFlexibleNumber(row[idx.avgViews]) ?? 0) : 0,
      actualViews,
      boostedViews: idx.boostedViews >= 0 ? (parseFlexibleNumber(row[idx.boostedViews]) ?? 0) : 0,
      clicks: idx.clicks >= 0 ? (parseFlexibleNumber(row[idx.clicks]) ?? 0) : 0,
      likes: rawLikes,
      comments: rawComments,
      shares: rawShares,
      saves: rawSaves,
      contentAngle: idx.contentAngle >= 0 ? cleanStr(row[idx.contentAngle]) : "",
      pillar: idx.pillar >= 0 ? cleanStr(row[idx.pillar]) : "",
      sparkAds: idx.sparkAds >= 0 ? cleanStr(row[idx.sparkAds]) : "",
      trendMining: idx.trendMining >= 0 ? cleanStr(row[idx.trendMining]) : "",
      trendName: (idx.trendName >= 0 ? cleanStr(row[idx.trendName]) : "") || mon?.trendName || "",
      yellowCart:
        (idx.yellowCart >= 0 ? cleanStr(row[idx.yellowCart]) : "") || mon?.yellowCart || "",
      kolType: idx.kolType >= 0 ? cleanStr(row[idx.kolType]) : "",
      agency: idx.agency >= 0 ? cleanStr(row[idx.agency]) : "",
      musicAvailability: idx.musicAvail >= 0 ? cleanStr(row[idx.musicAvail]) : "",
      proofOfIpRight: idx.proofIp >= 0 ? cleanStr(row[idx.proofIp]) : "",
      otherTalent: idx.otherTalent >= 0 ? cleanStr(row[idx.otherTalent]) : "",
      consentLetter: idx.consentLetter >= 0 ? cleanStr(row[idx.consentLetter]) : "",
      codeboost: (idx.remarks >= 0 ? cleanStr(row[idx.remarks]) : "") || mon?.codeboost || "",
      picName: mon?.picName ?? "",
      approvalStatus: mon?.approvalStatus ?? "",
      productionStatus: mon?.productionStatus ?? "Posted",
    };

    rawDeliverables.push(computeDeliverableRow(input, rawDeliverables.length));
  }

  const deduped = deduplicateDeliverables(rawDeliverables);
  const deliverables = deduped.rows;
  const duplicateLinksCount = deduped.duplicatesRemoved;
  totalBudgetFromRows = deliverables.reduce((s, d) => s + d.rateIdr, 0);

  // Extract Mandatory sheet metadata if present
  let targetKolCount = new Set(deliverables.map((d) => d.kolCanonicalName.toLowerCase())).size;
  let vendorPicContact = "";
  let budgetIdr = totalBudgetFromRows;
  const mandatorySheet = wb.Sheets["Mandatory"];
  if (mandatorySheet) {
    const mRows = XLSX.utils.sheet_to_json<unknown[]>(mandatorySheet, { header: 1, defval: null });
    for (const r of mRows) {
      const key = cleanStr(r?.[0]).toLowerCase();
      const val = r?.[2];
      if (key === "total kol") {
        const parsed = parseFlexibleNumber(val);
        if (parsed && parsed > 0) targetKolCount = parsed;
      } else if (key === "budget") {
        const parsed = parseFlexibleNumber(val);
        if (parsed && parsed > 0) budgetIdr = parsed;
      } else if (key === "vendor pic contact") {
        vendorPicContact = cleanStr(val);
      }
    }
  }

  const totalViews = deliverables.reduce((s, d) => s + (d.actualViews ?? 0), 0);
  const totalEng = deliverables.reduce((s, d) => s + (d.engagement ?? 0), 0);

  const config: CampaignConfig = {
    id: `camp-${Date.now()}`,
    projectCode: fileName.replace(/\.(xlsx|xls|csv)$/i, ""),
    brandName,
    subCategory: subCategory || "Campaign",
    gridMonth: gridMonth || new Date().toLocaleDateString("en-US", { month: "short", year: "numeric" }),
    budgetIdr,
    targetKolCount,
    targetDeliverablesCount: deliverables.length || targetKolCount * 2,
    targetViewsKpi: totalViews > 0 ? Math.round(totalViews * 0.9) : 1_000_000,
    targetEngagementKpi: totalEng > 0 ? Math.round(totalEng * 0.9) : 25_000,
    vendorName: "Agency",
    vendorPicContact,
    traackrLink,
    updatedAt: new Date().toISOString(),
  };

  const warnings: string[] = [];
  if (duplicateLinksCount > 0) {
    warnings.push(`${duplicateLinksCount} link konten duplikat otomatis digabung agar tidak terhitung ganda.`);
  }
  if (zeroViewsCount > 0) {
    warnings.push(`${zeroViewsCount} konten memiliki 0 views.`);
  }

  return {
    dataset: {
      config,
      deliverables,
      phasePacing: extractPhasePacing(wb),
      personaTargets: extractPersonaTargets(wb),
      sourceFileName: fileName,
      importedAt: new Date().toISOString(),
    },
    diagnostics: {
      totalRowsRead: deliverables.length,
      skippedEmptyRows,
      duplicateLinksCount,
      zeroViewsCount,
      warnings,
    },
  };
}

/**
 * Parses an ArrayBuffer from an uploaded XLSX, XLS, or CSV file.
 * Automatically handles multi-sheet LDB workbooks or prepares generic previews for flexible mapping.
 */
export function parseSpreadsheetBuffer(buffer: ArrayBuffer, fileName: string): WorkbookParseResult {
  const sheetMeta = XLSX.read(buffer, { type: "array", bookSheets: true });
  const sheetNames = sheetMeta.SheetNames ?? [];

  if (sheetNames.length === 0) {
    return {
      mode: "generic-tabular",
      dataset: null,
      sheetNames: [],
      previews: [],
      diagnostics: {
        totalRowsRead: 0,
        skippedEmptyRows: 0,
        duplicateLinksCount: 0,
        zeroViewsCount: 0,
        warnings: ["File workbook kosong atau tidak memiliki sheet yang terbaca."],
      },
    };
  }

  const isLdbWorkbook =
    sheetNames.includes("Final Report") ||
    (sheetNames.includes("Weekly Report") && sheetNames.includes("Monitoring Brief NOV REG"));

  if (isLdbWorkbook) {
    const neededSheets = sheetNames.filter((name) => {
      const lower = name.toLowerCase();
      return (
        name === "Final Report" ||
        name === "Weekly Report" ||
        lower.includes("monitoring brief") ||
        name === "Summary Phase" ||
        name === "Mandatory" ||
        name === "tititp fita"
      );
    });
    const wb = XLSX.read(buffer, { type: "array", cellDates: true, sheets: neededSheets });
    const { dataset, diagnostics } = parseLdbReportSheet(wb, fileName);
    return {
      mode: "ldb-workbook",
      dataset,
      sheetNames,
      previews: [],
      diagnostics,
    };
  }

  const targetSheets = sheetNames.slice(0, 8);
  const wb = XLSX.read(buffer, { type: "array", cellDates: true, sheets: targetSheets });
  const previews = targetSheets
    .map((name) => sheetToPreview(wb.Sheets[name]!, name))
    .filter((p) => p.headers.length > 0 && p.rows.length > 0);

  const primaryPreview = previews[0];
  if (primaryPreview && canAutoApplyMapping(primaryPreview.suggestedMapping)) {
    const { dataset, diagnostics } = buildDatasetFromMapping(
      primaryPreview,
      primaryPreview.suggestedMapping,
      fileName
    );
    return {
      mode: "auto-mapped",
      dataset,
      sheetNames,
      previews,
      diagnostics,
    };
  }

  return {
    mode: "generic-tabular",
    dataset: null,
    sheetNames,
    previews,
    diagnostics: {
      totalRowsRead: previews[0]?.rows.length ?? 0,
      skippedEmptyRows: 0,
      duplicateLinksCount: 0,
      zeroViewsCount: 0,
      warnings:
        previews.length === 0
          ? ["Tidak ditemukan tabel data dengan minimal 3 kolom header."]
          : [],
    },
  };
}

function fallbackUsernameFromUrl(url: string): string {
  const clean = url.trim().replace(/\/+$/, "");
  if (!clean) return "";
  const atMatch = clean.match(/@([^/?#]+)/);
  if (atMatch?.[1]) return atMatch[1];
  const parts = clean.split("/").filter(Boolean);
  const last = parts[parts.length - 1] ?? "";
  return last ? `post_${last.split("?")[0]}` : "unknown_post";
}

function parseMetricsStatus(raw: unknown): MetricsStatus | undefined {
  const s = cleanStr(raw).toLowerCase();
  if (!s) return undefined;
  if (s === "complete") return "complete";
  if (s === "unavailable" || s === "failed" || s === "deleted") return "unavailable";
  if (s === "hidden_metrics" || s === "hidden") return "hidden_metrics";
  if (s === "partial") return "partial";
  if (s === "verified_manual") return "verified_manual";
  return undefined;
}

/**
 * Converts a generic mapped sheet preview into a full CampaignDataset.
 */
export function buildDatasetFromMapping(
  preview: SheetPreview,
  mapping: ColumnMapping,
  fileName: string,
  meta?: Partial<CampaignConfig>
): { dataset: CampaignDataset; diagnostics: WorkbookParseResult["diagnostics"] } {
  const rawDeliverables: ContentDeliverableRow[] = [];
  let skippedEmptyRows = 0;
  let zeroViewsCount = 0;

  preview.rows.forEach((row) => {
    const getVal = (field: MappingField): unknown => {
      const col = mapping[field];
      return col ? row[col] : undefined;
    };

    const rawUser = cleanStr(getVal("username")) || cleanStr(getVal("kolCanonicalName"));
    const linkPost = cleanStr(getVal("linkPost"));
    if (!rawUser && !linkPost) {
      skippedEmptyRows++;
      return;
    }
    const username = rawUser || fallbackUsernameFromUrl(linkPost);

    const actualViews = parseFlexibleNumber(getVal("actualViews"));
    if (actualViews === 0) zeroViewsCount++;

    const input: RawDeliverableInput = {
      rowSeq: rawDeliverables.length + 1,
      kolCanonicalName: cleanStr(getVal("kolCanonicalName")) || username,
      username,
      platform: resolvePlatform(cleanStr(getVal("platform")), linkPost),
      deliverableType: cleanStr(getVal("deliverableType")),
      followers: parseFlexibleNumber(getVal("followers")),
      tier: cleanStr(getVal("tier")),
      persona: cleanStr(getVal("persona")),
      phase: cleanStr(getVal("phase")),
      postDate: parseExcelDate(getVal("postDate")),
      linkPost,
      rateIdr: parseFlexibleNumber(getVal("rateIdr")) ?? 0,
      actualViews,
      boostedViews: parseFlexibleNumber(getVal("boostedViews")) ?? 0,
      traackrViews: parseFlexibleNumber(getVal("traackrViews")) ?? 0,
      impressions: parseFlexibleNumber(getVal("impressions")) ?? 0,
      reach: parseFlexibleNumber(getVal("reach")) ?? 0,
      likes: parseFlexibleNumber(getVal("likes")),
      comments: parseFlexibleNumber(getVal("comments")),
      shares: parseFlexibleNumber(getVal("shares")),
      saves: parseFlexibleNumber(getVal("saves")),
      metricsStatus: parseMetricsStatus(getVal("metricsStatus")),
      metricSource: cleanStr(getVal("metricSource")),
      remarks: cleanStr(getVal("remarks")),
      lastUpdatedUtc: cleanStr(getVal("lastUpdatedUtc")) || null,
      kpiViewsTarget: parseFlexibleNumber(getVal("kpiViewsTarget")) ?? 0,
      productionStatus: "Posted",
    };

    rawDeliverables.push(computeDeliverableRow(input, rawDeliverables.length));
  });

  const deduped = deduplicateDeliverables(rawDeliverables);
  const deliverables = deduped.rows;
  const duplicateLinksCount = deduped.duplicatesRemoved;

  const kolCount = new Set(deliverables.map((d) => d.kolCanonicalName.toLowerCase())).size;
  const totalViews = deliverables.reduce((s, d) => s + (d.actualViews ?? 0), 0);
  const totalEng = deliverables.reduce((s, d) => s + (d.engagement ?? 0), 0);
  const totalCost = deliverables.reduce((s, d) => s + d.rateIdr, 0);

  const config: CampaignConfig = {
    id: `camp-${Date.now()}`,
    projectCode: meta?.projectCode ?? fileName.replace(/\.(xlsx|xls|csv)$/i, ""),
    brandName: meta?.brandName ?? "Custom Campaign",
    subCategory: meta?.subCategory ?? "KOL Analytics",
    gridMonth:
      meta?.gridMonth ??
      new Date().toLocaleDateString("en-US", { month: "short", year: "numeric" }),
    budgetIdr: meta?.budgetIdr ?? totalCost,
    targetKolCount: meta?.targetKolCount ?? Math.max(1, kolCount),
    targetDeliverablesCount: meta?.targetDeliverablesCount ?? Math.max(1, deliverables.length),
    targetViewsKpi: meta?.targetViewsKpi ?? (totalViews > 0 ? totalViews : 100_000),
    targetEngagementKpi: meta?.targetEngagementKpi ?? (totalEng > 0 ? totalEng : 5_000),
    vendorName: meta?.vendorName ?? "Agency",
    vendorPicContact: meta?.vendorPicContact ?? "",
    traackrLink: meta?.traackrLink ?? "",
    updatedAt: new Date().toISOString(),
  };

  return {
    dataset: {
      config,
      deliverables,
      phasePacing: [],
      personaTargets: {},
      sourceFileName: fileName,
      importedAt: new Date().toISOString(),
    },
    diagnostics: {
      totalRowsRead: deliverables.length,
      skippedEmptyRows,
      duplicateLinksCount,
      zeroViewsCount,
      warnings:
        duplicateLinksCount > 0
          ? [`${duplicateLinksCount} link duplikat terdeteksi setelah normalisasi URL.`]
          : [],
    },
  };
}

/**
 * Generates a client-ready 44-column Final Report XLSX Blob (plus KOL Summary & Overview tabs).
 */
export function exportFinalReportXlsxBlob(dataset: CampaignDataset): Blob {
  const wb = XLSX.utils.book_new();
  const kols = aggregateKolSummaries(dataset.deliverables);
  const overview = computeCampaignOverview(dataset.deliverables, kols, dataset.config);

  // Sheet 1: Campaign Overview
  const overviewRows = [
    ["KOL Pulse — Executive Campaign Summary"],
    ["Campaign", dataset.config.brandName, "Sub Category", dataset.config.subCategory],
    ["Project Code", dataset.config.projectCode, "Grid Month", dataset.config.gridMonth],
    ["Total KOL Live", overview.totalKolLive, "Target KOL", dataset.config.targetKolCount],
    ["Total Content Published", overview.totalContentPublished, "Target Deliverables", dataset.config.targetDeliverablesCount],
    ["Total Actual Views", overview.totalViews, "Target Views KPI", dataset.config.targetViewsKpi],
    ["Total Organic Views", overview.totalOrganicViews, "Views Achievement (%)", overview.viewsAchievementPct ?? ""],
    ["Total Engagement", overview.totalEngagement, "Engagement Achievement (%)", overview.engagementAchievementPct ?? ""],
    ["Avg Views / Content", overview.avgViewsPerContent, "Avg Engagement / Content", overview.avgEngagementPerContent],
    ["Overall ER (by Views %)", overview.overallErByViewsPct ?? "", "CPV Actual (IDR)", overview.cpvActualIdr ?? ""],
    ["Total Cost (IDR)", overview.totalCostIdr, "CPE Actual (IDR)", overview.cpeIdr ?? ""],
  ];
  const wsOverview = XLSX.utils.aoa_to_sheet(overviewRows);
  XLSX.utils.book_append_sheet(wb, wsOverview, "Campaign Overview");

  // Sheet 2: KOL Performance Leaderboard
  const kolHeader = [
    "Rank",
    "KOL Name",
    "Usernames",
    "Platforms",
    "Tier",
    "Persona",
    "PIC",
    "Deliverables",
    "Max Followers",
    "Total Views",
    "Organic Views",
    "Total Engagement",
    "Avg Views / Content",
    "ER (%)",
    "Total Cost (IDR)",
    "CPV Actual (IDR)",
    "CPE (IDR)",
  ];
  const kolRows = kols.map((k, idx) => [
    idx + 1,
    k.kolCanonicalName,
    k.usernames.join(", "),
    k.platforms.join(" + "),
    k.tier,
    k.persona,
    k.picName,
    k.deliverablesCount,
    k.maxFollowers,
    k.totalViews,
    k.totalOrganicViews,
    k.totalEngagement,
    k.avgViewsPerContent,
    k.erPct ?? "",
    k.totalCostIdr,
    k.cpvActualIdr ?? "",
    k.cpeIdr ?? "",
  ]);
  const wsKol = XLSX.utils.aoa_to_sheet([kolHeader, ...kolRows]);
  XLSX.utils.book_append_sheet(wb, wsKol, "KOL Performance");

  // Sheet 3: 44-Column Final Report (matching client template)
  const totalsRow = [
    null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null,
    overview.totalTraackrViews,
    null,
    overview.totalViews,
    overview.totalBoostedViews,
    overview.totalOrganicViews,
    dataset.deliverables.reduce((s, d) => s + d.clicks, 0),
    overview.totalLikes,
    overview.totalComments,
    overview.totalShares,
    overview.totalSaves,
    overview.totalEngagement,
  ];
  const finalHeaders = [
    "No", "Campaign", "Sub Category", "Grid Month", "Date Post", "Phase",
    "KOL Name", "Followers", "Tier", "KOL Persona", "KOL Tribes", "Deliverable",
    "Platform", "Link Post", "Rate", "Traackr Views", "Avg. Views", "Actual Views",
    "Boosted Views", "Organic Views", "Clicks", "Likes", "Comment", "Share", "Save",
    "Engagement", "Achievement", "ER Content", "CPV Target", "CPV Actual",
    "Content Angle", "Pillar", "Spark Ads", "Trend Mining", "Trend Name",
    "Yellow Cart Notes", "KOL Type", "Agency", "Music Availability",
    "Proof of IP Right", "Other Talent", "Consent Letter", "Campaign Traackr Link", "Remarks",
  ];
  const finalRows = dataset.deliverables.map((d, idx) => [
    idx + 1,
    dataset.config.brandName,
    dataset.config.subCategory,
    dataset.config.gridMonth,
    d.postDate ?? "",
    d.phase,
    d.username,
    d.followers ?? "",
    d.tier,
    d.persona,
    d.tribes,
    d.deliverableType,
    d.platform,
    d.linkPost,
    d.rateIdr,
    d.traackrViews,
    d.avgViews,
    d.actualViews ?? "",
    d.boostedViews,
    d.organicViews ?? "",
    d.clicks,
    d.likes ?? "",
    d.comments ?? "",
    d.shares ?? "",
    d.saves ?? "",
    d.engagement ?? "",
    d.achievementPct ?? "",
    d.erByViewsPct ?? "",
    d.cpvTargetIdr ?? "",
    d.cpvActualIdr ?? "",
    d.contentAngle,
    d.pillar,
    d.sparkAds,
    d.trendMining,
    d.trendName,
    d.yellowCart,
    d.kolType,
    d.agency || dataset.config.vendorName,
    d.musicAvailability,
    d.proofOfIpRight,
    d.otherTalent,
    d.consentLetter,
    dataset.config.traackrLink,
    d.codeboost,
  ]);
  const wsFinal = XLSX.utils.aoa_to_sheet([totalsRow, finalHeaders, ...finalRows]);
  XLSX.utils.book_append_sheet(wb, wsFinal, "Final Report");

  const outBuffer = XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
  return new Blob([outBuffer], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
}

/**
 * Generates a UTF-8 CSV Blob for lightweight sharing & spreadsheet compatibility.
 */
export function exportDeliverablesCsvBlob(dataset: CampaignDataset): Blob {
  const headers = [
    "No", "KOL Canonical", "Username", "Platform", "Deliverable", "Tier", "Persona",
    "Phase", "Date Post", "Followers", "Actual Views", "Boosted Views", "Organic Views",
    "Likes", "Comments", "Shares", "Saves", "Engagement", "ER Views (%)", "Rate (IDR)",
    "CPV Actual (IDR)", "CPE (IDR)", "Link Post",
  ];
  const escapeCsv = (v: unknown): string => {
    const s = v === null || v === undefined ? "" : String(v);
    if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
    return s;
  };
  const lines = [headers.join(",")];
  dataset.deliverables.forEach((d, i) => {
    lines.push(
      [
        i + 1,
        d.kolCanonicalName,
        d.username,
        d.platform,
        d.deliverableType,
        d.tier,
        d.persona,
        d.phase,
        d.postDate ?? "",
        d.followers ?? "",
        d.actualViews ?? "",
        d.boostedViews,
        d.organicViews ?? "",
        d.likes ?? "",
        d.comments ?? "",
        d.shares ?? "",
        d.saves ?? "",
        d.engagement ?? "",
        d.erByViewsPct ?? "",
        d.rateIdr,
        d.cpvActualIdr ?? "",
        d.cpeIdr ?? "",
        d.linkPost,
      ]
        .map(escapeCsv)
        .join(",")
    );
  });
  return new Blob(["\uFEFF" + lines.join("\n")], { type: "text/csv;charset=utf-8;" });
}
