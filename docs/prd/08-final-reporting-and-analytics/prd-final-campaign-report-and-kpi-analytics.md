---
$schema: "https://raw.githubusercontent.com/irahardianto/awesome-agv/main/.agents/skills/structured-spec/spec-schema.json"
spec_id: "PRD-KOL-FINAL-REPORT-V1"
title: "Final Campaign Report Consolidation, KPI Formulas & Client Export"
doc_type: "prd"
status: "approved"
version: "1.0.0"
owners: ["product-kol-ops", "data-platform-team"]
created: "2026-12-06"
modified: "2026-12-06"
contract_types_used: ["data-schema", "domain-model", "api-contract"]
dependencies:
  specs: ["PRD-KOL-WEEKLY-REPORT-V1", "PRD-KOL-CML-BOOST-V1", "PRD-KOL-GRID-APPROVAL-V1"]
---

# 1. Problem Context

Sheet `Final Report` pada `LDB_LRP_SK_11_26_CICAPLAST - VD.xlsx` adalah dokumen serah-terima akhir (*client deliverable*) yang mengonsolidasikan seluruh **400 konten** (200 TikTok + 200 Instagram Reels) dengan agregat total pada baris 1 (contoh aktual Cicaplast: `Actual Views = 32,951,658`, `Likes = 66,818`, `Comment = 2,736`, `Share = 11,916`, `Save = 7,889`, `Engagement = 73,741`).

Selain itu, `Final Report` (kolom `B–AR`, 44 kolom) dan `Grid` (kolom `W–AC`) mendefinisikan metrik KPI komersial yang wajib dihitung secara konsisten:
- `Organic Views` = `Actual Views - Boosted Views`
- `Engagement` = `Likes + Comment + Share + Save`
- `Achievement (%)` = `Actual Views / KPI Views`
- `ER Content (%)` = `Engagement / Followers` (atau `Engagement / Actual Views` sesuai konfigurasi brand)
- `CPV Target` = `Total Cost / KPI Views`
- `CPV Actual` = `Total Cost / Actual Views`
- `CPE` = `Total Cost / Engagement`
- `Trend Mining` (`YES`/`NO`), `Trend Name` (nama trend atau `NO`), `Yellow Cart Notes` (`YES`/`NO`), `Content Angle`, `Pillar`, `Spark Ads`, `KOL Type`, `Agency`, `Music Availability`, `Proof of IP Right`, `Other Talent`, `Consent Letter`, `Campaign Traackr Link`, dan `Remarks` (`CODEBOOST` via `XLOOKUP`).

Pada workbook aktual, banyak kolom analitik (`Achievement`, `ER Content`, `CPV Target`, `CPV Actual`, `Content Angle`, `Pillar`, `Spark Ads`, `Music Availability`) masih kosong karena belum adanya formula terpusat dan integrasi antara `Grid` (yang menyimpan `KPI Views` dan `Total Cost`) dengan `Final Report`.

## 1.1 Target Users

- **Vendor Account Manager (`DREAM`)**: Melakukan finalisasi, audit kelengkapan seluruh 44 kolom `Final Report`, dan mengekspor laporan final XLSX/CSV/PDF.
- **Agency & Brand Client (`GOAT` & `L'Oréal`)**: Mengevaluasi performa akhir kampanye (`Actual Views`, `CPV Actual`, `CPE`, `Achievement %`, `Traackr Views`, breakdown per `Tier` & `KOL Persona`).

## 1.2 Goals

- Mengonsolidasikan data dari `Grid`, `Monitoring Brief`, `CML & Boost`, dan `Metrics Sync` ke dalam satu tampilan dan ekspor `Final Report` berakurasi 100%.
- Menghitung otomatis `Organic Views`, `Engagement`, `Achievement %`, `ER Content %`, `CPV Target`, `CPV Actual`, dan `CPE` dengan proteksi pembagian nol (*safe division*).
- Memvalidasi kesiapan serah-terima (*Final Sign-Off Checklist*): tepat `Total KOL * 2` deliverables, tidak ada `CODEBOOST` terpotong, dan seluruh URL valid.

## 1.3 Non-Goals

- Tidak membangun modul BI drag-and-drop ad-hoc di luar KPI kampanye standar dan ekspor Excel `Final Report`.

---

# 2. System Architecture

<!-- architecture
  id: ARCH-FINAL-001
  type: c4-component
  title: Final Report Consolidation & KPI Calculation Engine
  supports_requirements: [REQ-FINAL-001, REQ-FINAL-002, REQ-FINAL-003]
-->

```mermaid
flowchart TB
    GRID["Grid Planning Data\n(Rate, Total Cost, KPI Views)"] --> AGG["Final Report Consolidator"]
    DEL["content_deliverables\n(Platform, Deliverable, Link Post, YC)"] --> AGG
    MET["deliverable_current_metrics\n(Actual Views, Likes, Comment, Share, Save)"] --> AGG
    CML["deliverable_cml_and_ads\n(CODEBOOST, CML, IP, Consent)"] --> AGG
    EXT["Manual / Traackr Inputs\n(Traackr Views, Boosted Views, Clicks, Angle, Pillar)"] --> AGG
    AGG --> KPI["KPI Engine\nOrganic Views, Engagement, Achievement%,\nER Content%, CPV Target/Actual, CPE"]
    KPI --> FR[("final_report_snapshots")]
    FR --> EXP["XLSX Export (44-Column Client Format)"]
```

---

# 3. Requirements

## 3.1 Functional Requirements

<!-- requirement
  id: REQ-FINAL-001
  title: Consolidate all campaign deliverables into the 44-column Final Report schema
  priority: must
  category: functional
  rationale: Final Report adalah artefak serah-terima resmi ke Client (L'Oréal) dengan skema 44 kolom spesifik (Campaign s/d Remarks CODEBOOST)
  acceptance: |
    GIVEN kampanye dengan seluruh deliverable berstatus Posted
    WHEN Vendor menghasilkan Final Report
    THEN sistem menghasilkan tepat 1 baris per deliverable dengan seluruh 44 kolom terisi dari sumber kanonik dan totals header (SUM Actual Views, Likes, Comment, Share, Save, Engagement) cocok 100% dengan jumlah baris
-->

<!-- requirement
  id: REQ-FINAL-002
  title: Compute Organic Views, Engagement, Achievement, ER Content, CPV, and CPE safely
  priority: must
  category: functional
  rationale: Kolom AA..AD pada Final Report dan AB..AC pada Grid mendefinisikan efisiensi biaya dan pencapaian KPI kampanye yang harus bebas dari #DIV/0!
  acceptance: |
    GIVEN baris Final Report dengan Rate/Total Cost, KPI Views, Actual Views, Boosted Views, Followers, dan Engagement
    WHEN KPI Engine melakukan perhitungan
    THEN Organic Views = GREATEST(0, Actual Views - Boosted Views), Engagement = Likes + Comment + Share + Save, Achievement = Actual Views / KPI Views, CPV Actual = Total Cost / Actual Views, dan CPE = Total Cost / Engagement (mengembalikan null jika pembagi = 0)
-->

<!-- requirement
  id: REQ-FINAL-003
  title: Validate Final Report completeness before Client lock and XLSX export
  priority: must
  category: operational
  rationale: Mencegah serah-terima laporan dengan kolom wajib kosong seperti CODEBOOST hilang atau data scraper belum complete
  acceptance: |
    GIVEN Final Report draft siap kunci (LOCK_FINAL_REPORT)
    WHEN Vendor atau Agency memicu Final Sign-Off
    THEN sistem memeriksa apakah jumlah baris = target_kol_count * 2, seluruh deliverable memiliki Link Post dan metric status complete, serta menghasilkan laporan readiness sebelum mengizinkan lock & export
-->

---

# 4. Data Contracts & API Contracts

<!-- contract
  id: CT-FINAL-001
  type: domain-model
  title: Final Report KPI Calculation & Safe Division Contract
  stack_category: application-code
  implements_requirements: [REQ-FINAL-002]
-->

```typescript
export interface FinalReportKpiInput {
  followers: number;
  totalCostIdr: number;
  kpiViews: number;
  actualViews: number;
  boostedViews: number;
  likes: number | null;
  comments: number;
  shares: number;
  saves: number | null;
}

export interface FinalReportKpiOutput {
  organicViews: number;
  engagement: number;
  achievementPct: number | null;
  erContentPct: number | null;
  cpvTargetIdr: number | null;
  cpvActualIdr: number | null;
  cpeIdr: number | null;
}

const safeDiv = (num: number, den: number): number | null =>
  den > 0 ? Number((num / den).toFixed(4)) : null;

export function computeFinalReportKpis(input: FinalReportKpiInput): FinalReportKpiOutput {
  const engagement =
    (input.likes ?? 0) + input.comments + input.shares + (input.saves ?? 0);
  const organicViews = Math.max(0, input.actualViews - input.boostedViews);

  return {
    organicViews,
    engagement,
    achievementPct: input.kpiViews > 0 ? Number(((input.actualViews / input.kpiViews) * 100).toFixed(2)) : null,
    erContentPct: input.followers > 0 ? Number(((engagement / input.followers) * 100).toFixed(4)) : null,
    cpvTargetIdr: safeDiv(input.totalCostIdr, input.kpiViews),
    cpvActualIdr: safeDiv(input.totalCostIdr, input.actualViews),
    cpeIdr: safeDiv(input.totalCostIdr, engagement),
  };
}
```

<!-- contract
  id: CT-FINAL-002
  type: data-schema
  title: Final Report Snapshot & Locked Deliverables Table
  stack_category: relational-database
  implements_requirements: [REQ-FINAL-001, REQ-FINAL-003]
-->

```sql
CREATE TABLE final_report_snapshots (
    id UUID PRIMARY KEY,
    campaign_id UUID NOT NULL REFERENCES campaigns(id),
    is_locked BOOLEAN NOT NULL DEFAULT FALSE,
    locked_at TIMESTAMPTZ,
    locked_by UUID,
    total_deliverables INTEGER NOT NULL,
    total_actual_views BIGINT NOT NULL,
    total_boosted_views BIGINT NOT NULL,
    total_organic_views BIGINT NOT NULL,
    total_clicks BIGINT NOT NULL,
    total_likes BIGINT NOT NULL,
    total_comments BIGINT NOT NULL,
    total_shares BIGINT NOT NULL,
    total_saves BIGINT NOT NULL,
    total_engagement BIGINT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE final_report_rows (
    id UUID PRIMARY KEY,
    snapshot_id UUID NOT NULL REFERENCES final_report_snapshots(id),
    deliverable_id UUID NOT NULL REFERENCES content_deliverables(id),
    row_seq INTEGER NOT NULL,
    traackr_views BIGINT NOT NULL DEFAULT 0,
    avg_views BIGINT NOT NULL DEFAULT 0,
    actual_views BIGINT NOT NULL DEFAULT 0,
    boosted_views BIGINT NOT NULL DEFAULT 0,
    organic_views BIGINT NOT NULL DEFAULT 0,
    clicks BIGINT NOT NULL DEFAULT 0,
    engagement BIGINT NOT NULL DEFAULT 0,
    achievement_pct NUMERIC(8, 2),
    er_content_pct NUMERIC(8, 4),
    cpv_target_idr NUMERIC(12, 2),
    cpv_actual_idr NUMERIC(12, 2),
    cpe_idr NUMERIC(12, 2),
    content_angle VARCHAR(120),
    pillar VARCHAR(80),
    spark_ads_flag VARCHAR(20),
    kol_type VARCHAR(40),
    agency_name VARCHAR(60),
    campaign_traackr_link TEXT,
    remarks_codeboost TEXT,
    UNIQUE (snapshot_id, deliverable_id)
);
```

<!-- contract
  id: CT-FINAL-003
  type: api-contract
  title: Final Report Generation, Lock & XLSX Export API
  stack_category: application-code
  implements_requirements: [REQ-FINAL-001, REQ-FINAL-003]
-->

```yaml
openapi: 3.1.0
info:
  title: Final Campaign Report API
  version: 1.0.0
paths:
  /api/v1/campaigns/{campaignId}/final-report/generate:
    post:
      summary: Consolidate all deliverables and compute KPIs into a Final Report snapshot
      responses:
        "201":
          description: Final report snapshot generated with readiness check results
  /api/v1/campaigns/{campaignId}/final-report/export:
    get:
      summary: Download 44-column Final Report as XLSX matching client template
      parameters:
        - name: format
          in: query
          schema: { type: string, enum: [xlsx, csv], default: xlsx }
      responses:
        "200":
          description: Binary XLSX or CSV file
```

---

# 5. Acceptance Tests

<!-- test
  id: TC-FINAL-001
  type: acceptance-test
  title: Compute exact KPI metrics and protect against zero-division
  verifies_requirements: [REQ-FINAL-002]
-->

```gherkin
Scenario: Calculate CPV, CPE, Achievement, and handle zero engagement safely
  Given deliverable "dian.hapsa" TikTok with totalCostIdr=600000, kpiViews=10000, actualViews=5783, boostedViews=0, followers=15000, likes=21, comments=16, shares=6, saves=5
  When computeFinalReportKpis runs
  Then engagement equals 48
  And organicViews equals 5783
  And achievementPct equals 57.83
  And cpvTargetIdr equals 60
  And cpvActualIdr equals 103.7524
  And cpeIdr equals 12500
  When another deliverable "suwongsofamily99" has 0 engagement
  Then cpeIdr is returned as null without throwing division-by-zero
```

<!-- test
  id: TC-FINAL-002
  type: integration-test
  title: Verify Final Report header totals equal sum of 400 deliverable rows
  verifies_requirements: [REQ-FINAL-001, REQ-FINAL-003]
-->

```gherkin
Scenario: Reconcile Final Report aggregate sums across 400 rows
  Given a campaign with 400 Posted deliverables (200 TikTok and 200 IG Reels)
  When POST /api/v1/campaigns/{id}/final-report/generate completes
  Then final_report_snapshots.total_deliverables equals 400
  And total_actual_views equals SUM(final_report_rows.actual_views)
  And total_engagement equals SUM(final_report_rows.engagement)
```

---

# 6. Out of Scope

- Integrasi API real-time berbayar dengan Traackr (nilai `Traackr Views` dan `Campaign Traackr Link` diinput atau diimpor via CSV pada v1).

---

# 7. Open Questions

- Apakah formula `ER Content` pada standar pelaporan L'Oréal menggunakan penyebut `Followers` (`Engagement / Followers`) atau `Actual Views` (`Engagement / Actual Views`)? Platform sebaiknya menyediakan opsi per-kampanye (`er_denominator: 'FOLLOWERS' | 'VIEWS'`).
