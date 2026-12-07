import { describe, expect, it } from "vitest";
import { exportCampaignPdfBlob, exportCampaignPptxBlob } from "./reportExport";
import { createEmptyCampaignDataset, createSampleCampaignDataset } from "../data/sampleCampaign";

describe("Client Report Exporters (PPTX & PDF)", () => {
  it("exports a valid 5-slide PowerPoint (.pptx) blob for campaign data", async () => {
    const ds = createSampleCampaignDataset();
    const blob = await exportCampaignPptxBlob(ds);
    expect(blob.size).toBeGreaterThan(15_000);

    const bytes = new Uint8Array(await blob.arrayBuffer());
    // PPTX is a ZIP archive starting with PK (0x50, 0x4B)
    expect(bytes[0]).toBe(0x50);
    expect(bytes[1]).toBe(0x4b);
  });

  it("exports a valid PDF (.pdf) blob for campaign data", async () => {
    const ds = createSampleCampaignDataset();
    const blob = exportCampaignPdfBlob(ds);
    expect(blob.size).toBeGreaterThan(1_000);

    const header = new TextDecoder().decode(new Uint8Array(await blob.arrayBuffer()).slice(0, 5));
    expect(header).toBe("%PDF-");
  });

  it("exports PPTX and PDF safely on empty dataset without throwing", async () => {
    const empty = createEmptyCampaignDataset();
    const pptxBlob = await exportCampaignPptxBlob(empty);
    const pdfBlob = exportCampaignPdfBlob(empty);
    expect(pptxBlob.size).toBeGreaterThan(5_000);
    expect(pdfBlob.size).toBeGreaterThan(500);
  });
});
