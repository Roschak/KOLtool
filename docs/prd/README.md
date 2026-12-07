# Katalog & Struktur PRD — KOL Campaign Management Platform (`KOL_Tools`)

Dokumen ini adalah peta induk (*master catalog*) seluruh **Product Requirement Documents (PRD)** yang dipecah mengikuti alur kerja (*end-to-end workflow*) pengelolaan kampanye KOL berdasarkan sumber dokumentasi aktual:
- Workbook operasional kampanye: `LDB_LRP_SK_11_26_CICAPLAST - VD.xlsx` (14 sheet: `Timeline`, `Monitoring Brief NOV REG`, `Final Report`, `Weekly Report`, `Grid`, `Sheet44`, `Mandatory`, `Sheet43`, `Summary Phase`, `Detail751-RECA`, `Alamat`, `Check DREAM`, `BRIEF`, `tititp fita`)
- Standar spesifikasi dokumen: `awesome-agv-main/awesome-agv-main/.agents/skills/structured-spec/` (**Structured Spec v2.0.0**)

---

## Peta Alur Kerja (*End-to-End Workflow*)

```mermaid
flowchart LR
    S0["00. Master Workflow"] --> S1["01. Setup & Briefing"]
    S1 --> S2["02. Sourcing & Curation"]
    S2 --> S3["03. Fulfillment & Logistics"]
    S3 --> S4["04. Draft Production & QC"]
    S4 --> S5["05. Publishing, CML & Boost"]
    S5 --> S6["06. Metrics Scraping Pipeline"]
    S6 --> S7["07. Phase Pacing & Weekly Report"]
    S7 --> S8["08. Final Report & Analytics"]
```

---

## Daftar Lengkap PRD per Folder (15 PRD di 9 Folder)

| Folder | PRD File | `spec_id` | Sumber Sheet / Sistem | Fokus Workflow |
|---|---|---|---|---|
| `00-overview/` | [`prd-kol-platform-master-workflow.md`](file:///D:/mydokumen/myproject/KOL_Tools/docs/prd/00-overview/prd-kol-platform-master-workflow.md) | `PRD-KOL-MASTER-WORKFLOW-V1` | Seluruh 14 sheet + 3 external Google Sheets | Arsitektur domain, 4 role utama (`Planner`, `Vendor/DREAM`, `Agency/GOAT`, `Client`), entitas inti, dan state machine lintas modul |
| `01-campaign-setup-and-briefing/` | [`prd-campaign-governance-and-timeline.md`](file:///D:/mydokumen/myproject/KOL_Tools/docs/prd/01-campaign-setup-and-briefing/prd-campaign-governance-and-timeline.md) | `PRD-KOL-CAMPAIGN-TIMELINE-V1` | `Mandatory`, `Timeline` | Parameter wajib kampanye (`Budget`, `Total KOL = 200`, `KPI Views`, `Vendor PIC Contact`) dan 8 fase jadwal kerja |
| `01-campaign-setup-and-briefing/` | [`prd-storyline-brief-and-persona-quota.md`](file:///D:/mydokumen/myproject/KOL_Tools/docs/prd/01-campaign-setup-and-briefing/prd-storyline-brief-and-persona-quota.md) | `PRD-KOL-BRIEF-QUOTA-V1` | `BRIEF`, `tititp fita`, `Monitoring Brief NOV REG` (cols U, W, X) | Repositori brief storyline (`REGULAR KATEGORI`, `TREND MINING`, `STITCHING THREADS`, `STITCHING CLIPPERS`), katalog `Trend Name`, dan kuota 7 persona KOL |
| `02-kol-sourcing-and-curation/` | [`prd-kol-master-database-and-dual-platform.md`](file:///D:/mydokumen/myproject/KOL_Tools/docs/prd/02-kol-sourcing-and-curation/prd-kol-master-database-and-dual-platform.md) | `PRD-KOL-MASTER-DB-V1` | `Monitoring Brief NOV REG` (cols A–Q), `Detail751-RECA`, External Master DB (`1ZvVCC...`) | Registrasi KOL dual-platform (`Platform Utama` + `Platform Mirroring`), `DOMISILI`, `ER`, `PIC` (`RECA`, `MNJ`, `FITA`), `STATUS` (`RE ENGAGE` / `NEW LIST`) |
| `02-kol-sourcing-and-curation/` | [`prd-kol-tiering-pricing-and-grid-approval.md`](file:///D:/mydokumen/myproject/KOL_Tools/docs/prd/02-kol-sourcing-and-curation/prd-kol-tiering-pricing-and-grid-approval.md) | `PRD-KOL-GRID-APPROVAL-V1` | `Grid`, `Monitoring Brief NOV REG` (cols R–V) | Kalkulasi `Tier` otomatis, struktur rate card (`Rate Utama` 600rb, `Rate Mirroring` 75rb, `Rate YC`, `Rate Owning`), `Fake Follower %`, `Grid` planning, & alur `Approval` |
| `03-product-fulfillment-and-logistics/` | [`prd-kol-address-and-shipment-tracking.md`](file:///D:/mydokumen/myproject/KOL_Tools/docs/prd/03-product-fulfillment-and-logistics/prd-kol-address-and-shipment-tracking.md) | `PRD-KOL-FULFILLMENT-V1` | `Alamat` | Validasi alamat lengkap (`Kel` & `Kec`), penugasan PIC (`FITA`, `RECA`), ekspedisi & nomor `RESI`, serta 7 status pengiriman (`REQ` s/d `DELIVERED`/`RETURN`) |
| `04-draft-production-and-qc-review/` | [`prd-draft-submission-and-revision-loop.md`](file:///D:/mydokumen/myproject/KOL_Tools/docs/prd/04-draft-production-and-qc-review/prd-draft-submission-and-revision-loop.md) | `PRD-KOL-DRAFT-REVISION-V1` | `Monitoring Brief NOV REG` (cols Y–AN), `Detail751-RECA`, External `CICANOV` (`1998Qf...`) | Sinkronisasi link Google Drive draft, siklus review 2 lapis (`Feedback Dream` & `Feedback Goat`) hingga 6 kali revisi (`Revisi`–`Revisi 6`), & 10 status produksi |
| `04-draft-production-and-qc-review/` | [`prd-content-qc-checklist-and-compliance.md`](file:///D:/mydokumen/myproject/KOL_Tools/docs/prd/04-draft-production-and-qc-review/prd-content-qc-checklist-and-compliance.md) | `PRD-KOL-CONTENT-QC-V1` | `Monitoring Brief NOV REG` (cols Z–AL), `Detail751-RECA` (real QC logs) | Aturan QC terstruktur: pelafalan brand/ingredients (`cicaplast`, `microbiome`, `madecassoside`, `baume b5+`, `panthenol`), product mirroring, competitor blur, larangan autotext & footage anak |
| `05-publishing-cml-and-ads-enablement/` | [`prd-dual-post-publishing-and-yellow-cart.md`](file:///D:/mydokumen/myproject/KOL_Tools/docs/prd/05-publishing-cml-and-ads-enablement/prd-dual-post-publishing-and-yellow-cart.md) | `PRD-KOL-DUAL-POST-YC-V1` | `Monitoring Brief NOV REG` (cols AO–AZ, AW, BB) | Pelacakan posting ganda (`Link Post Utama` + `Link Post Mirorring`), `Posting Date`, auto-deteksi `Platform`/`Deliverable`, dan status Yellow Cart (`YC` / `NO`) |
| `05-publishing-cml-and-ads-enablement/` | [`prd-cml-music-ip-and-boost-code.md`](file:///D:/mydokumen/myproject/KOL_Tools/docs/prd/05-publishing-cml-and-ads-enablement/prd-cml-music-ip-and-boost-code.md) | `PRD-KOL-CML-BOOST-V1` | `Monitoring Brief NOV REG` (cols AV, BA, BC–CB), `Final Report` (cols AG, AM–AP, AR) | Verifikasi Commercial Music Library (7 enum resmi TikTok/IG), bukti IP (`Proof of IP Right`, `Consent Letter`, `Other Talent`), & manajemen `CODEBOOST`/`Spark Ads` (`#...` & `adcode-...`) |
| `06-metrics-scraping-and-data-pipeline/` | [`prd-tiktok-and-instagram-metrics-scraper.md`](file:///D:/mydokumen/myproject/KOL_Tools/docs/prd/06-metrics-scraping-and-data-pipeline/prd-tiktok-and-instagram-metrics-scraper.md) | `PRD-KOL-METRICS-SCRAPER-V1` | `Sheet43`, `Check DREAM`, External `cica nov` (`1DY4Ar...`) | Pipeline ekstraksi TikTok (`__UNIVERSAL_DATA_FOR_REHYDRATION__`) dan Instagram (Public Embed + Apify), penanganan like tersembunyi, `Last Updated` UTC, & `Metric Source` |
| `06-metrics-scraping-and-data-pipeline/` | [`prd-metrics-snapshot-and-deduplication.md`](file:///D:/mydokumen/myproject/KOL_Tools/docs/prd/06-metrics-snapshot-and-data-pipeline/prd-metrics-snapshot-and-deduplication.md) | `PRD-KOL-METRICS-SYNC-V1` | `Sheet44`, `Monitoring Brief NOV REG` (cols AQ–AU, BL–BP), `Weekly Report` | Normalisasi URL posting (`?igsh=`, `?_r=1`), pencocokan snapshot `Sheet44` (`Avg. Views`), dan sinkronisasi metrik multi-tahap (`Utama` vs `Insight`/`Boost`) |
| `07-pacing-and-weekly-reporting/` | [`prd-phase-pacing-and-catchup-tracker.md`](file:///D:/mydokumen/myproject/KOL_Tools/docs/prd/07-pacing-and-weekly-reporting/prd-phase-pacing-and-catchup-tracker.md) | `PRD-KOL-PHASE-PACING-V1` | `Summary Phase` | Perhitungan pacing mingguan Phase 1–4 (`Planned` vs `Actual` `COUNTIFS` kolom `AO` & `AY`), `Time Progress %`, `Actual Progress %`, `Content to catch up daily`, dan variance `lebih` |
| `07-pacing-and-weekly-reporting/` | [`prd-weekly-report-submission-and-reconciliation.md`](file:///D:/mydokumen/myproject/KOL_Tools/docs/prd/07-pacing-and-weekly-reporting/prd-weekly-report-submission-and-reconciliation.md) | `PRD-KOL-WEEKLY-REPORT-V1` | `Weekly Report`, `Monitoring Brief NOV REG` (cols BW, BX) | Skema 44-kolom `Weekly Report` dan rekonsiliasi otomatis `done submit weekly` vs `belum submit` untuk post `Utama` dan `Mirroring` |
| `08-final-reporting-and-analytics/` | [`prd-final-campaign-report-and-kpi-analytics.md`](file:///D:/mydokumen/myproject/KOL_Tools/docs/prd/08-final-reporting-and-analytics/prd-final-campaign-report-and-kpi-analytics.md) | `PRD-KOL-FINAL-REPORT-V1` | `Final Report`, `Grid` (cols W–AC) | Konsolidasi 400 deliverable final, metrik `Traackr Views`, `Boosted`/`Organic Views`, `Engagement`, `Achievement %`, `ER Content`, `CPV Target`/`Actual`, `CPE`, dan merge `CODEBOOST` |

---

## Konvensi Validasi

Seluruh dokumen PRD di atas disusun menggunakan standar **Structured Spec v2.0.0** (`status: "approved"`):
1. Memvalidasi seluruh field YAML frontmatter terhadap `spec-schema.json`.
2. Setiap requirement `must`/`must-not` memiliki minimal satu `<!-- contract -->` (SQL DDL / TypeScript / OpenAPI) yang dapat langsung dieksekusi dan minimal satu `<!-- test -->` (`acceptance-test` / `integration-test` dalam Gherkin).
3. Traceability satu arah dari child (`contract`, `test`, `architecture`, `decision`, `slo`) ke `requirement`.
