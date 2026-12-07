---
$schema: "https://raw.githubusercontent.com/irahardianto/awesome-agv/main/.agents/skills/structured-spec/spec-schema.json"
spec_id: "PRD-KOL-WEEKLY-REPORT-V1"
title: "Weekly Report Generation & Automated Submission Reconciliation"
doc_type: "prd"
status: "approved"
version: "1.0.0"
owners: ["product-kol-ops"]
created: "2026-12-06"
modified: "2026-12-06"
contract_types_used: ["data-schema", "api-contract"]
dependencies:
  specs: ["PRD-KOL-METRICS-SYNC-V1", "PRD-KOL-PHASE-PACING-V1"]
---

# 1. Problem Context

Pada `LDB_LRP_SK_11_26_CICAPLAST - VD.xlsx`, terdapat mekanisme kontrol pelaporan mingguan antara `Monitoring Brief NOV REG` dan sheet `Weekly Report`:
1. **`Weekly Report`** (44 kolom `A–AR`, baris data 3–2072): menyimpan setiap deliverable yang sudah disubmit dalam laporan mingguan, termasuk `Campaign`, `Sub Category`, `Grid Month`, `Date Post`, `Phase`, `KOL Name`, `Followers`, `Tier`, `KOL Persona`, `KOL Tribes`, `Deliverable`, `Platform`, `Link Post`, `Rate`, `Traackr Views`, `Avg. Views`, `Actual Views`, `Boosted Views`, `Organic Views`, `Clicks`, `Likes`, `Comment`, `Share`, `Save`, `Engagement`, `Achievement`, `ER Content`, `CPV Target`, `CPV Actual`, `Content Angle`, `Pillar`, `Spark Ads`, `Trend Mining`, `Trend Name`, `Yellow Cart Notes`, `KOL Type`, `Agency`, `Music Availability`, `Proof of IP Right`, `Other Talent`, `Consent Letter`, `Campaign Traackr Link`, `Remarks`.
2. **Rekonsiliasi Submit Mingguan (`Monitoring Brief NOV REG` kolom `BW` & `BX`)**:
   - `Remarks Submit Report (Utama)` (`BW`): `IF(AP="","",IF(COUNTIF('Weekly Report'!N:N, AP)>0, "done submit weekly", "belum submit"))` -> pada snapshot data aktual: `181` `done submit weekly`, `19` `belum submit`.
   - `Remarks Submit Report (Mirroring)` (`BX`): `IF(AZ="","",IF(COUNTIF('Weekly Report'!N:N, AZ)>0, "done submit weekly", "belum submit"))` -> pada snapshot data aktual: `179` `done submit weekly`, `21` `belum submit`.

Tanpa sistem terintegrasi, PIC Vendor sering terlewat menyalin baris dari `Monitoring Brief` ke `Weekly Report` (terbukti dari `19` Utama dan `21` Mirroring yang masih berstatus `belum submit`), serta terjadi duplikasi baris atau ketidakcocokan URL saat `COUNTIF`.

## 1.1 Target Users

- **Vendor Reporting PIC (`DREAM`)**: Membuat snapshot `Weekly Report` mingguan, meninjau daftar post yang masih berstatus `belum submit`, dan mengekspor laporan untuk Agency/Client.
- **Agency / Client Lead**: Mengunduh atau meninjau laporan mingguan terverifikasi per pekan/fase.

## 1.2 Goals

- Mengotomatisasi pembentukan baris `Weekly Report` (44 kolom standar) langsung dari deliverable `Posted` + `deliverable_current_metrics` + `deliverable_cml_and_ads`.
- Menghitung status rekonsiliasi secara eksak (`done submit weekly` vs `belum submit`) per deliverable `Utama` dan `Mirroring` berbasis `deliverable_id` / `canonical_post_url`.
- Menyediakan fitur *one-click batch submit* untuk memasukkan seluruh deliverable berstatus `belum submit` ke rilis `Weekly Report` pekan berjalan.

## 1.3 Non-Goals

- Tidak menggantikan `Final Report` akhir kampanye (`PRD-KOL-FINAL-REPORT-V1`).

---

# 2. System Architecture

<!-- architecture
  id: ARCH-WEEKLY-001
  type: flow
  title: Weekly Report Snapshot Generation & Reconciliation Flow
  supports_requirements: [REQ-WEEK-001, REQ-WEEK-002]
-->

```mermaid
flowchart LR
    PUB["Posted Deliverables\n(Utama & Mirroring)"] --> REC["Reconciliation Engine\nCompare vs Weekly Report Releases"]
    REC -->|"Not in Weekly Report"| PEND["Status: belum submit\n(Utama: 19, Mirroring: 21)"]
    REC -->|"In Weekly Report"| DONE["Status: done submit weekly\n(Utama: 181, Mirroring: 179)"]
    PEND -->|"One-Click Batch Freeze"| WR["weekly_report_entries\n(44-Col Immutable Snapshot)"]
    WR --> EXP["Export XLSX / CSV\n(Weekly Report Format)"]
```

---

# 3. Requirements

## 3.1 Functional Requirements

<!-- requirement
  id: REQ-WEEK-001
  title: Generate immutable weekly report release snapshots with full 44-column fidelity
  priority: must
  category: functional
  rationale: Sheet Weekly Report membekukan status metrik dan atribut konten per minggu untuk diserahkan ke Client, termasuk Engagement = Likes + Comment + Share + Save
  acceptance: |
    GIVEN sekumpulan deliverable berstatus Posted dan memiliki metrik terbaru
    WHEN Vendor PIC membuat rilis Weekly Report untuk minggu/fase tertentu
    THEN sistem membekukan snapshot 44 kolom untuk setiap deliverable terpilih dan mencatat release_date serta created_by
-->

<!-- requirement
  id: REQ-WEEK-002
  title: Reconcile Posted deliverables against submitted Weekly Report entries
  priority: must
  category: functional
  rationale: Kolom BW dan BX pada Monitoring Brief melacak persis post mana saja (Utama maupun Mirroring) yang sudah atau belum masuk Weekly Report
  acceptance: |
    GIVEN seluruh deliverable berstatus Posted dalam suatu kampanye
    WHEN sistem menjalankan rekonsiliasi Weekly Report
    THEN setiap deliverable Utama dan Mirroring ditandai "done submit weekly" jika canonical_post_url / deliverable_id telah terdaftar pada weekly_report_entries, atau "belum submit" jika belum
-->

<!-- requirement
  id: REQ-WEEK-003
  title: Support one-click staging and export of unsubmitted deliverables
  priority: should
  category: ux
  rationale: Mengurangi pekerjaan copy-paste manual dan menghilangkan risiko human error 19-21 baris terlewat seperti pada workbook aktual
  acceptance: |
    GIVEN terdapat N deliverable berstatus "belum submit"
    WHEN Vendor PIC memilih "Include All Unsubmitted" pada halaman Weekly Report Builder
    THEN sistem memprepopulasi seluruh N deliverable tersebut beserta metrik terbarunya untuk direview sebelum diterbitkan
-->

---

# 4. Data Contracts & API Contracts

<!-- contract
  id: CT-WEEK-001
  type: data-schema
  title: Weekly Report Releases & Entries Schema
  stack_category: relational-database
  implements_requirements: [REQ-WEEK-001, REQ-WEEK-002]
-->

```sql
CREATE TABLE weekly_report_releases (
    id UUID PRIMARY KEY,
    campaign_id UUID NOT NULL REFERENCES campaigns(id),
    report_label VARCHAR(80) NOT NULL, -- e.g. 'Nov Week 2'
    phase_id UUID REFERENCES campaign_phases(id),
    cutoff_at TIMESTAMPTZ NOT NULL,
    published_by UUID NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE weekly_report_entries (
    id UUID PRIMARY KEY,
    release_id UUID NOT NULL REFERENCES weekly_report_releases(id),
    deliverable_id UUID NOT NULL REFERENCES content_deliverables(id),
    row_seq INTEGER NOT NULL,
    campaign_name VARCHAR(100) NOT NULL,
    sub_category VARCHAR(100) NOT NULL,
    grid_month VARCHAR(20) NOT NULL,
    date_post DATE NOT NULL,
    phase_label VARCHAR(40),
    kol_name VARCHAR(100) NOT NULL,
    followers INTEGER NOT NULL,
    tier VARCHAR(20) NOT NULL,
    kol_persona VARCHAR(50) NOT NULL,
    kol_tribes VARCHAR(80),
    deliverable_type VARCHAR(20) NOT NULL,
    platform VARCHAR(20) NOT NULL,
    link_post TEXT NOT NULL,
    rate_idr NUMERIC(12, 2) NOT NULL,
    traackr_views BIGINT DEFAULT 0,
    avg_views BIGINT DEFAULT 0,
    actual_views BIGINT NOT NULL DEFAULT 0,
    boosted_views BIGINT NOT NULL DEFAULT 0,
    organic_views BIGINT NOT NULL DEFAULT 0,
    clicks BIGINT NOT NULL DEFAULT 0,
    likes BIGINT DEFAULT 0,
    comments BIGINT NOT NULL DEFAULT 0,
    shares BIGINT NOT NULL DEFAULT 0,
    saves BIGINT DEFAULT 0,
    engagement BIGINT GENERATED ALWAYS AS (
        COALESCE(likes, 0) + comments + shares + COALESCE(saves, 0)
    ) STORED,
    trend_mining_flag VARCHAR(5) NOT NULL,
    trend_name VARCHAR(120) NOT NULL,
    yellow_cart_notes VARCHAR(10) NOT NULL,
    remarks_boost_code TEXT,
    UNIQUE (release_id, deliverable_id)
);
```

<!-- contract
  id: CT-WEEK-002
  type: api-contract
  title: Weekly Report Reconciliation & Generation API
  stack_category: application-code
  implements_requirements: [REQ-WEEK-001, REQ-WEEK-002, REQ-WEEK-003]
-->

```yaml
openapi: 3.1.0
info:
  title: Weekly Report & Reconciliation API
  version: 1.0.0
paths:
  /api/v1/campaigns/{campaignId}/weekly-reports/reconciliation:
    get:
      summary: Return done submit weekly vs belum submit counts and lists for Utama and Mirroring
      responses:
        "200":
          description: Reconciliation summary with Utama and Mirroring status breakdown
  /api/v1/campaigns/{campaignId}/weekly-reports:
    post:
      summary: Freeze a new Weekly Report release from selected/unsubmitted deliverables
      responses:
        "201":
          description: Weekly report release created
```

---

# 5. Acceptance Tests

<!-- test
  id: TC-WEEK-001
  type: acceptance-test
  title: Flag Posted deliverable as belum submit until included in a Weekly Report release
  verifies_requirements: [REQ-WEEK-001, REQ-WEEK-002]
-->

```gherkin
Scenario: Reconcile Utama and Mirroring submission statuses accurately
  Given 200 Posted Utama deliverables and 200 Posted Mirroring deliverables
  And 181 Utama and 179 Mirroring deliverables have been frozen into weekly_report_entries
  When Vendor calls GET /api/v1/campaigns/{id}/weekly-reports/reconciliation
  Then the response reports Utama: done_submit_weekly=181, belum_submit=19
  And Mirroring: done_submit_weekly=179, belum_submit=21
```

<!-- test
  id: TC-WEEK-002
  type: acceptance-test
  title: Compute Engagement automatically in Weekly Report snapshot
  verifies_requirements: [REQ-WEEK-001]
-->

```gherkin
Scenario: Calculate Engagement as sum of Likes, Comment, Share, and Save
  Given deliverable "rara_salimm" has likes=4955, comments=155, shares=0, saves=0
  When it is frozen into weekly_report_entries
  Then engagement equals 5110
```

---

# 6. Out of Scope

- Perhitungan final ROI/CPV akhir kampanye sesudah seluruh periode boosting selesai (`PRD-KOL-FINAL-REPORT-V1`).

---

# 7. Open Questions

- Apakah jika satu deliverable sudah masuk ke rilis Weekly Report Minggu 1, deliverable tersebut boleh dimasukkan lagi ke Weekly Report Minggu 2 untuk memperbarui metrik kumulatif, atau Weekly Report bersifat *incremental delta* per minggu (mengingat di workbook terdapat hingga 2.070 baris template pada `Weekly Report`)?
