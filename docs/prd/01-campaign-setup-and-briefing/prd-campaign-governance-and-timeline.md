---
$schema: "https://raw.githubusercontent.com/irahardianto/awesome-agv/main/.agents/skills/structured-spec/spec-schema.json"
spec_id: "PRD-KOL-CAMPAIGN-TIMELINE-V1"
title: "Campaign Governance Parameters & 8-Stage Milestone Timeline"
doc_type: "prd"
status: "approved"
version: "1.0.0"
owners: ["product-kol-ops"]
created: "2026-12-06"
modified: "2026-12-06"
contract_types_used: ["data-schema", "api-contract"]
dependencies:
  specs: ["PRD-KOL-MASTER-WORKFLOW-V1"]
---

# 1. Problem Context

Berdasarkan sheet `Mandatory` dan `Timeline` pada workbook `LDB_LRP_SK_11_26_CICAPLAST - VD.xlsx`, setiap kampanye harus diawali dengan penetapan parameter tata kelola wajib (antara `Planner` dan `Vendor`) serta kalender operasional harian (*Gantt timeline*) yang memetakan 8 milestone inti lintas bulan (contoh pada sheet `Timeline`: Juli–Agustus–Juni). Tanpa modul setup yang terstruktur, parameter wajib seperti `KPI Views`, `Budget`, dan `Vendor PIC Contact` sering tertinggal kosong (seperti terlihat pada sel `Budget`, `KPI Views`, dan `Actual Views` yang kosong pada sheet `Mandatory`), dan jadwal operasional hanya berupa angka tanggal tanpa validasi rentang.

## 1.1 Target Users

- **Campaign Planner**: Mengisi `Campaign Name`, `Budget`, `Total KOL`, dan melampirkan `Brief files`.
- **Vendor Lead (`DREAM`)**: Mengisi `Vendor PIC Contact` (contoh: `Gathy - 087845616855`), `KPI Views`, dan menyusun tanggal mulai/selesai 8 milestone di `Timeline`.

## 1.2 Goals

- Memastikan seluruh parameter wajib kampanye (`Mandatory`) tervalidasi sebelum kampanye dapat dibuka untuk sourcing KOL.
- Menyediakan manajemen kalender 8-stage timeline operasional dengan tanggal mulai/selesai eksak (menggantikan grid angka 1–31 manual per bulan di sheet `Timeline`).

## 1.3 Non-Goals

- Tidak mencakup alokasi kuota per persona KOL (diatur pada `PRD-KOL-BRIEF-QUOTA-V1`).
- Tidak mencakup perhitungan pacing konten mingguan Phase 1–4 (diatur pada `PRD-KOL-PHASE-PACING-V1`).

---

# 2. System Architecture

<!-- architecture
  id: ARCH-TIMELINE-001
  type: sequence
  title: Campaign Governance & Timeline Initialization Sequence
  supports_requirements: [REQ-GOV-001, REQ-GOV-002]
-->

```mermaid
sequenceDiagram
    participant P as Planner
    participant API as Campaign Setup API
    participant V as Vendor PIC
    P->>API: POST /campaigns (project_code, brand, sub_category, budget, total_kol=200)
    API-->>P: Campaign created (status=DRAFT_SETUP)
    P->>API: PUT /campaigns/{id}/brief-files
    V->>API: PATCH /campaigns/{id}/vendor-governance (pic_contact, kpi_views)
    V->>API: PUT /campaigns/{id}/timeline (8 mandatory milestones)
    API->>API: Validate all Mandatory fields & milestone dates
    API-->>V: Campaign status = ACTIVE_SOURCING
```

---

# 3. Requirements

## 3.1 Functional Requirements

<!-- requirement
  id: REQ-GOV-001
  title: Enforce mandatory campaign governance fields before activation
  priority: must
  category: functional
  rationale: Sheet Mandatory mendefinisikan 7 atribut kunci dengan pemisahan PIC (Planner vs Vendor) sebagai kontrak kerja kampanye
  acceptance: |
    GIVEN sebuah campaign baru dalam status DRAFT_SETUP
    WHEN Planner atau Vendor memicu aktivasi campaign
    THEN sistem memastikan Campaign Name, Budget, Total KOL, Brief files, KPI Views, dan Vendor PIC Contact sudah terisi lengkap
-->

Modul setup wajib memodelkan seluruh field dari sheet `Mandatory` beserta kepemilikan pengisiannya:
- `Campaign Name` (contoh: `CICAPLAST`) — diisi oleh **Planner**
- `Budget` (IDR) — diisi oleh **Planner**
- `Total KOL` (contoh: `200`) — diisi oleh **Planner**
- `Brief files` — diisi oleh **Planner**
- `KPI Views` — diisi oleh **Vendor**
- `Actual Views` — dihitung otomatis (*read-only*) dari agregasi metrik aktual (menggantikan input manual Vendor di sheet `Mandatory`)
- `Vendor PIC Contact` (nama & nomor kontak, contoh: `Gathy - 087845616855`) — diisi oleh **Vendor**

<!-- requirement
  id: REQ-GOV-002
  title: Track 8 standard campaign operational milestones
  priority: must
  category: functional
  rationale: Sheet Timeline mendefinisikan tepat 8 baris milestone operasional yang menjadi acuan jadwal eksekusi Vendor dan Client
  acceptance: |
    GIVEN campaign yang sedang dikonfigurasi
    WHEN sistem menginisialisasi template timeline
    THEN terbentuk 8 stage standar dengan start_date <= end_date dan status tracking
-->

Delapan tahap milestone standar yang wajib tersedia (mengacu persis pada baris 3–10 sheet `Timeline`):
1. `List KOL Submit`
2. `KOL Review (On Going List)`
3. `Fullfilment`
4. `Shipping`
5. `Collect Draft`
6. `Sample draft sent to client`
7. `Draft managed by Dream`
8. `Timeline content post`

<!-- requirement
  id: REQ-GOV-003
  title: Support multi-month Gantt timeline view and delay alerts
  priority: should
  category: ux
  rationale: Sheet Timeline menampilkan kalender harian lintas bulan (Juni, Juli, Agustus) dalam satu tampilan horizontal
  acceptance: |
    GIVEN 8 milestone dengan rentang tanggal lintas bulan
    WHEN user membuka halaman Campaign Timeline
    THEN UI merender Gantt chart harian per bulan dengan penanda hari ini dan indikator keterlambatan
-->

---

# 4. Data Contracts & API Contracts

<!-- contract
  id: CT-GOV-001
  type: data-schema
  title: Campaign Governance & Milestone Timeline Tables
  stack_category: relational-database
  implements_requirements: [REQ-GOV-001, REQ-GOV-002]
-->

```sql
CREATE TYPE campaign_status AS ENUM ('DRAFT_SETUP', 'ACTIVE_SOURCING', 'IN_EXECUTION', 'COMPLETED', 'ARCHIVED');
CREATE TYPE milestone_stage_code AS ENUM (
    'LIST_KOL_SUBMIT',
    'KOL_REVIEW',
    'FULLFILMENT',
    'SHIPPING',
    'COLLECT_DRAFT',
    'SAMPLE_DRAFT_TO_CLIENT',
    'DRAFT_MANAGED_BY_DREAM',
    'TIMELINE_CONTENT_POST'
);

CREATE TABLE campaign_governance (
    campaign_id UUID PRIMARY KEY REFERENCES campaigns(id),
    campaign_display_name VARCHAR(100) NOT NULL, -- 'CICAPLAST'
    budget_idr NUMERIC(15, 2) NOT NULL CHECK (budget_idr > 0),
    total_kol_target INTEGER NOT NULL CHECK (total_kol_target > 0),
    brief_folder_url TEXT NOT NULL,
    kpi_views_target BIGINT NOT NULL CHECK (kpi_views_target > 0),
    vendor_pic_name VARCHAR(80) NOT NULL,
    vendor_pic_phone VARCHAR(30) NOT NULL,
    status campaign_status NOT NULL DEFAULT 'DRAFT_SETUP',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE campaign_timeline_milestones (
    id UUID PRIMARY KEY,
    campaign_id UUID NOT NULL REFERENCES campaigns(id),
    stage_order SMALLINT NOT NULL CHECK (stage_order BETWEEN 1 AND 8),
    stage_code milestone_stage_code NOT NULL,
    stage_label VARCHAR(80) NOT NULL,
    start_date DATE NOT NULL,
    end_date DATE NOT NULL,
    CHECK (end_date >= start_date),
    UNIQUE (campaign_id, stage_code)
);
```

<!-- contract
  id: CT-GOV-002
  type: api-contract
  title: Campaign Activation & Timeline API
  stack_category: application-code
  implements_requirements: [REQ-GOV-001, REQ-GOV-002]
-->

```yaml
openapi: 3.1.0
info:
  title: Campaign Governance & Timeline API
  version: 1.0.0
paths:
  /api/v1/campaigns/{campaignId}/activate:
    post:
      summary: Validate mandatory governance parameters & 8 milestones, then activate campaign
      parameters:
        - name: campaignId
          in: path
          required: true
          schema: { type: string, format: uuid }
      responses:
        "200":
          description: Campaign activated
        "422":
          description: Missing mandatory governance field or incomplete 8-stage timeline
```

---

# 5. Acceptance Tests

<!-- test
  id: TC-GOV-001
  type: acceptance-test
  title: Block campaign activation when KPI Views or Budget is missing
  verifies_requirements: [REQ-GOV-001]
-->

```gherkin
Scenario: Activation blocked if Vendor KPI Views or Planner Budget is missing
  Given a campaign "CICAPLAST" in status "DRAFT_SETUP"
  And "budget_idr" is 150000000 and "total_kol_target" is 200
  And "kpi_views_target" is null
  When Planner calls POST /api/v1/campaigns/{id}/activate
  Then the API returns HTTP 422 Unprocessable Entity
  And the error details include "kpi_views_target is required (Filled by Vendor)"
```

<!-- test
  id: TC-GOV-002
  type: acceptance-test
  title: Reject timeline milestone with end_date earlier than start_date
  verifies_requirements: [REQ-GOV-002]
-->

```gherkin
Scenario: Validate chronological dates across 8 milestones
  Given a campaign "CICAPLAST"
  When Vendor submits milestone "Shipping" with start_date "2026-10-25" and end_date "2026-10-20"
  Then the API returns HTTP 400 Bad Request with message "end_date must be >= start_date"
```

---

# 6. Out of Scope

- Pengaturan target mingguan Phase 1–4 berbasis tanggal posting (`Summary Phase`).
- Pengaturan template dokumen storyline per kategori (`BRIEF`).

---

# 7. Open Questions

- Apakah `Actual Views` pada tampilan `Mandatory` harus dihitung dari jumlah `Actual Views` terbaru seluruh post atau dibatasi hanya post yang sudah tervalidasi `Complete` di scraper?
