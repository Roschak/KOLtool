import fs from "node:fs";
import path from "node:path";
import * as XLSX from "xlsx";
import { describe, expect, it } from "vitest";
import {
  buildDatasetFromMapping,
  exportDeliverablesCsvBlob,
  exportFinalReportXlsxBlob,
  parseSpreadsheetBuffer,
} from "./excelIO";
import { aggregateKolSummaries, computeCampaignOverview } from "./kpiEngine";

const REAL_WORKBOOK_PATH = path.resolve(
  __dirname,
  "../../../LDB_LRP_SK_11_26_CICAPLAST - VD.xlsx"
);
const CLIENT_CSV_PATH = path.resolve(
  __dirname,
  "../../../contoh-client/kol-report.csv"
);

describe("Excel/CSV Importer & Exporter", () => {
  it("parses the real LDB_LRP_SK_11_26_CICAPLAST - VD.xlsx workbook with 100% metric accuracy", () => {
    expect(fs.existsSync(REAL_WORKBOOK_PATH)).toBe(true);
    const fileBuf = fs.readFileSync(REAL_WORKBOOK_PATH);
    const arrayBuf = fileBuf.buffer.slice(
      fileBuf.byteOffset,
      fileBuf.byteOffset + fileBuf.byteLength
    );

    const parsed = parseSpreadsheetBuffer(arrayBuf, "LDB_LRP_SK_11_26_CICAPLAST - VD.xlsx");
    expect(parsed.mode).toBe("ldb-workbook");
    expect(parsed.dataset).not.toBeNull();

    const ds = parsed.dataset!;
    // 400 rows in Final Report contain 2 duplicate URLs (rows 280 & 323); deduplication keeps 398 unique posts!
    expect(ds.deliverables).toHaveLength(398);
    expect(parsed.diagnostics.duplicateLinksCount).toBe(2);
    expect(ds.config.brandName).toBe("LA ROCHE POSAY");
    expect(ds.config.targetKolCount).toBe(200);
    expect(ds.phasePacing.length).toBeGreaterThanOrEqual(4);
    expect(Object.keys(ds.personaTargets).length).toBeGreaterThanOrEqual(6);

    // Ensure whitespace/newline normalization worked on real data
    const personas = new Set(ds.deliverables.map((d) => d.persona));
    expect(personas.has("tattoo user")).toBe(true);
    expect(personas.has(" tattoo user")).toBe(false);

    const kols = aggregateKolSummaries(ds.deliverables);
    const overview = computeCampaignOverview(ds.deliverables, kols, ds.config);

    // Exact deduplicated totals (minus duplicated rows 280 & 323: 192 views, 7 likes, 1 comment, 1 share)
    expect(overview.totalViews).toBe(32_951_466);
    expect(overview.totalLikes).toBe(66_811);
    expect(overview.totalComments).toBe(2_735);
    expect(overview.totalShares).toBe(11_915);
    expect(overview.totalSaves).toBe(7_889);
    expect(overview.totalEngagement).toBeGreaterThanOrEqual(73_741);
    expect(Number.isFinite(overview.totalEngagement)).toBe(true);
  });

  it("exports Final Report XLSX and CSV and round-trips cleanly", async () => {
    const fileBuf = fs.readFileSync(REAL_WORKBOOK_PATH);
    const arrayBuf = fileBuf.buffer.slice(
      fileBuf.byteOffset,
      fileBuf.byteOffset + fileBuf.byteLength
    );
    const parsed = parseSpreadsheetBuffer(arrayBuf, "LDB_LRP_SK_11_26_CICAPLAST - VD.xlsx");
    const ds = parsed.dataset!;

    const xlsxBlob = exportFinalReportXlsxBlob(ds);
    expect(xlsxBlob.size).toBeGreaterThan(10_000);
    const exportedBuf = await xlsxBlob.arrayBuffer();
    const reParsed = parseSpreadsheetBuffer(exportedBuf, "exported.xlsx");
    expect(reParsed.mode).toBe("ldb-workbook");
    expect(reParsed.dataset?.deliverables).toHaveLength(398);

    const csvBlob = exportDeliverablesCsvBlob(ds);
    const csvText = await csvBlob.text();
    const lines = csvText.trim().split("\n");
    expect(lines).toHaveLength(399); // 1 header + 398 unique rows
  }, 15_000);

  it("auto-detects and maps generic CSV/Excel with messy Indonesian formatting & #DIV/0!", () => {
    const csvData = [
      ["Creator Name", "Handle", "Channel", "Followers", "Views", "Likes", "Comment", "Share", "Rate", "Post Date"],
      ["Budi Santoso", "@budisantoso", "TikTok", "15.000", "250.000", "12.500", "320", "110", "Rp 1.500.000", "2026-11-10"],
      ["Sari Ayu", "sari.ayu", "Instagram Reels", "42,500", "85,000", "#DIV/0!", "45", "12", "750000", "11/11/2026"],
      ["", "", "", "", "", "", "", "", "", ""],
    ];
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet(csvData);
    XLSX.utils.book_append_sheet(wb, ws, "Campaign Data");
    const buf = XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;

    const parsed = parseSpreadsheetBuffer(buf, "custom_agency.xlsx");
    expect(parsed.mode).toBe("auto-mapped");
    expect(parsed.dataset).not.toBeNull();
    expect(parsed.previews).toHaveLength(1);

    const preview = parsed.previews[0]!;
    const { dataset, diagnostics } = buildDatasetFromMapping(
      preview,
      preview.suggestedMapping,
      "custom_agency.xlsx"
    );

    expect(dataset.deliverables).toHaveLength(2);
    expect(diagnostics.totalRowsRead).toBe(2);

    const row1 = dataset.deliverables[0]!;
    expect(row1.kolCanonicalName).toBe("Budi Santoso");
    expect(row1.followers).toBe(15_000);
    expect(row1.actualViews).toBe(250_000);
    expect(row1.rateIdr).toBe(1_500_000);

    const row2 = dataset.deliverables[1]!;
    expect(row2.platform).toBe("Instagram");
    expect(row2.likes).toBeNull(); // #DIV/0! safely converted to null
    expect(row2.engagement).toBe(57);
  });

  it("handles empty workbook without throwing", () => {
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.aoa_to_sheet([]);
    XLSX.utils.book_append_sheet(wb, ws, "Empty");
    const buf = XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;

    const parsed = parseSpreadsheetBuffer(buf, "empty.xlsx");
    expect(parsed.previews).toHaveLength(0);
    expect(parsed.diagnostics.warnings.length).toBeGreaterThan(0);
  });

  it("auto-identifies contoh-client/kol-report.csv without manual mapping and preserves unavailable null rows", () => {
    expect(fs.existsSync(CLIENT_CSV_PATH)).toBe(true);
    const fileBuf = fs.readFileSync(CLIENT_CSV_PATH);
    const arrayBuf = fileBuf.buffer.slice(
      fileBuf.byteOffset,
      fileBuf.byteOffset + fileBuf.byteLength
    );

    const parsed = parseSpreadsheetBuffer(arrayBuf, "kol-report.csv");
    expect(parsed.mode).toBe("auto-mapped");
    expect(parsed.dataset).not.toBeNull();

    const ds = parsed.dataset!;
    expect(ds.deliverables).toHaveLength(85);
    // Ensure Last Updated was NOT wrongly mapped to postDate!
    expect(ds.deliverables[0]?.postDate).toBeNull();
    expect(ds.deliverables[0]?.lastUpdatedUtc).toContain("2026-12-07T");
    // Ensure row 10 unavailable post keeps null metrics (never invented as 0)
    const unavailableRow = ds.deliverables.find((d) => d.metricsStatus === "unavailable");
    expect(unavailableRow).toBeDefined();
    expect(unavailableRow?.actualViews).toBeNull();
    expect(unavailableRow?.likes).toBeNull();
  });
});
