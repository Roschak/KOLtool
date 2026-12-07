---
$schema: "https://raw.githubusercontent.com/irahardianto/awesome-agv/main/.agents/skills/structured-spec/spec-schema.json"
spec_id: "PRD-KOL-MASTER-WORKFLOW-V1"
title: "Master Workflow & Domain Architecture — KOL Campaign Management Platform"
doc_type: "prd"
status: "approved"
version: "1.0.0"
owners: ["product-kol-ops", "engineering-platform"]
created: "2026-12-06"
modified: "2026-12-06"
stakeholders:
  - name: "Planner Team"
    role: "product-manager"
    team: "Brand & Campaign Planning"
  - name: "Vendor DREAM (FITA, RECA, MNJ)"
    role: "other"
    team: "KOL Operations & Fulfillment"
  - name: "Agency GOAT"
    role: "other"
    team: "Creative & Client Liaison"
contract_types_used: ["data-schema", "domain-model", "security-policy"]
dependencies:
  external_systems:
    - name: "Google Sheets / External Master KOL DB"
      interface: "IMPORTRANGE / Google Sheets API (1ZvVCCfYfKaB210W2LakwmNslfLn5MXNb6zjkr6DMGYM)"
      ownership: "internal"
    - name: "Google Drive"
      interface: "Google Drive File/Folder Links"
      ownership: "third-party"
    - name: "Traackr"
      interface: "Campaign Traackr Link & Traackr Views export"
      ownership: "third-party"
risk_assessment:
  - risk: "Desinkronisasi data antara spreadsheet vendor, sheet internal, dan report client akibat VLOOKUP/IMPORTRANGE manual"
    severity: "high"
    mitigation: "Menjadikan canonical database relasional sebagai single source of truth dengan state machine tervalidasi"
    owner: "engineering-platform"
  - risk: "Duplikasi atau mismatch username KOL antara platform utama (TikTok) dan platform mirroring (Instagram)"
    severity: "medium"
    mitigation: "Memisahkan entitas kol_profiles dan kol_social_accounts dengan relasi 1-to-many berdasarkan platform"
    owner: "product-kol-ops"
---

# 1. Problem Context

Operasional kampanye KOL skala besar — seperti kampanye **La Roche-Posay Cicaplast (`LDB_LRP_SK_11_26_CICAPLAST - VD`)** dengan target **200 KOL** dan **400 konten deliverable** (200 post utama + 200 post mirroring) — saat ini dijalankan melalui 14 tab spreadsheet yang saling terhubung dengan formula rapuh (`IMPORTRANGE` ke 3 workbook eksternal, `VLOOKUP`, `XLOOKUP`, `ARRAYFORMULA`, `COUNTIFS`). Ketergantungan pada spreadsheet menyebabkan:
- Tidak adanya *single source of truth* atas status KOL dari kurasi hingga pelaporan akhir.
- Kesalahan input enum dan duplikasi data antar sheet (`Monitoring Brief NOV REG`, `Detail751-RECA`, `Weekly Report`, `Final Report`, `Alamat`).
- Ketidakkonsistenan aturan tiering antar modul (`Monitoring Brief` vs `Final Report`/`Grid`).

Dokumen induk ini mendefinisikan **arsitektur alur kerja end-to-end**, **peran pengguna (RBAC)**, **model entitas inti**, dan **peta dekomposisi 14 PRD turunan** agar platform dapat dibangun secara modular dengan akurasi 100%.

## 1.1 Target Users

- **Campaign Planner (Brand/Agency Planner)**: Menetapkan `Campaign Name`, `Budget`, `Total KOL`, `Brief files`, kuota persona, dan timeline kampanye.
- **Vendor PIC (`DREAM` — contoh PIC: `FITA`, `RECA`, `MNJ`)**: Melakukan sourcing KOL (`RE ENGAGE` / `NEW LIST`), input `Alamat` pengiriman produk, mengumpulkan draft ke folder Drive, menginput link post, `CODEBOOST`, serta menyusun `Weekly Report` dan `Final Report`.
- **Agency Reviewer (`GOAT`)**: Melakukan review draft paralel (`Feedback Goat`), approval list KOL (`Remarks Goat`), dan koordinasi feedback ke client.
- **Client / Brand (`L'Oréal / La Roche-Posay`)**: Memberikan final approval KOL (`Approve`/`Reject`/`buffer`/`CANCEL`), menyetujui sample draft, dan memantau `Final Report` & `Summary Phase`.

## 1.2 Goals

- Menyatukan seluruh alur kerja kampanye KOL ke dalam **8 tahap sekuensial terstruktur** dengan transisi status yang diaudit.
- Memodelkan relasi **1 Campaign -> N KOL Engagement -> 2 Content Deliverables (Utama & Mirroring)** secara eksak sesuai workbook `LDB_LRP_SK_11_26_CICAPLAST - VD.xlsx`.
- Menetapkan batas tanggung jawab dan hak akses (RBAC) yang tegas antara `Planner`, `Vendor`, `Agency`, dan `Client`.

## 1.3 Non-Goals

- Dokumen ini tidak mendefinisikan detail algoritma scraper TikTok/Instagram (dibahas di `PRD-KOL-METRICS-SCRAPER-V1`).
- Dokumen ini tidak mengatur sistem akuntansi/invoicing pajak atau payment gateway pembayaran KOL di luar pencatatan `Rate` dan `Total Cost`.

---

# 2. System Architecture

<!-- architecture
  id: ARCH-MASTER-001
  type: flow
  title: End-to-End 8-Stage KOL Campaign Workflow
  supports_requirements: [REQ-MASTER-001, REQ-MASTER-002]
-->

```mermaid
flowchart TD
    ST1["Stage 1: Setup & Briefing\n(Mandatory, Timeline, BRIEF)"] --> ST2["Stage 2: KOL Sourcing & Grid Approval\n(Monitoring Brief, Grid, tititp fita)"]
    ST2 -->|"Approval = Approve"| ST3["Stage 3: Product Fulfillment & Shipping\n(Alamat: REQ -> AWB -> DELIVERED)"]
    ST3 -->|"Product Delivered / Ready"| ST4["Stage 4: Draft Production & QC Loop\n(Draft + Revisi 1..6, Feedback Dream & Goat)"]
    ST4 -->|"Status = Ready To Post"| ST5["Stage 5: Dual Publishing, CML & Boost\n(Post Utama + Mirroring, YC, CML, CODEBOOST)"]
    ST5 -->|"Status = Posted"| ST6["Stage 6: Metrics Scraping & Sync\n(TikTok Struct + IG Embed/Apify -> Sheet43/44)"]
    ST6 --> ST7["Stage 7: Phase Pacing & Weekly Report\n(Summary Phase, Weekly Report, Reconciliation)"]
    ST7 --> ST8["Stage 8: Final Report & KPI Analytics\n(Final Report 400 Deliverables, CPV/CPE/ER)"]
```

<!-- architecture
  id: ARCH-MASTER-002
  type: er
  title: Core Domain Entity Relationships
  supports_requirements: [REQ-MASTER-002, REQ-MASTER-003]
-->

```mermaid
erDiagram
    CAMPAIGN ||--o{ CAMPAIGN_MILESTONE : has
    CAMPAIGN ||--o{ STORYLINE_BRIEF : defines
    CAMPAIGN ||--o{ PERSONA_QUOTA : allocates
    CAMPAIGN ||--o{ CAMPAIGN_KOL : enrolls
    KOL_MASTER ||--o{ KOL_SOCIAL_ACCOUNT : owns
    KOL_MASTER ||--o{ CAMPAIGN_KOL : participates_in
    CAMPAIGN_KOL ||--o| PRODUCT_SHIPMENT : receives
    CAMPAIGN_KOL ||--o{ DRAFT_SUBMISSION : submits
    DRAFT_SUBMISSION ||--o{ DRAFT_FEEDBACK : receives
    CAMPAIGN_KOL ||--|{ CONTENT_DELIVERABLE : produces
    CONTENT_DELIVERABLE ||--o| CML_COMPLIANCE : verified_by
    CONTENT_DELIVERABLE ||--o{ METRIC_SNAPSHOT : measured_by
    CAMPAIGN ||--o{ CAMPAIGN_PHASE : paced_by
```

---

# 3. Requirements

## 3.1 Functional Requirements

<!-- requirement
  id: REQ-MASTER-001
  title: Enforce 8-stage sequential campaign lifecycle
  priority: must
  category: functional
  rationale: Workbook Timeline dan Monitoring Brief menunjukkan ketergantungan ketat antar fase dari List KOL Submit hingga Content Post & Final Report
  acceptance: |
    GIVEN sebuah campaign aktif dengan total KOL target terdaftar
    WHEN status operasional KOL berpindah dari Sourcing ke Shipping, Drafting, hingga Posted
    THEN sistem hanya mengizinkan transisi ke tahap berikutnya jika prasyarat tahap sebelumnya terpenuhi
-->

Setiap KOL yang terdaftar dalam kampanye (`CAMPAIGN_KOL`) wajib mengikuti siklus hidup terurut:
1. **Setup & Briefing**: Campaign memiliki minimal 1 `STORYLINE_BRIEF` dan kuota persona.
2. **Sourcing & Client Approval**: KOL disubmit oleh PIC (`RECA`, `MNJ`, `FITA`) dan wajib berstatus `Approve` sebelum masuk pemenuhan produk. KOL berstatus `Reject` atau `CANCEL` tidak dapat diproses ke pengiriman maupun draft.
3. **Fulfillment & Shipping**: Pengiriman produk dicatat pada modul logistik (`Alamat`) hingga `DELIVERED` (atau status dibebaskan jika KOL menggunakan produk sendiri / non-seeding).
4. **Draft Production & QC**: KOL mengunggah draft hingga 6 iterasi revisi dengan status akhir `Ready To Post`.
5. **Dual Publishing & Compliance**: KOL menerbitkan 2 deliverable (`Utama` dan `Mirroring`), melengkapi bukti `CML`, `YC`, dan `CODEBOOST`.
6. **Metrics Scraping**: Pipeline mengambil metrik views & engagement secara berkala.
7. **Phase Pacing & Weekly Reporting**: Pacing dihitung mingguan dan link diverifikasi sudah masuk `Weekly Report`.
8. **Final Reporting**: Seluruh deliverable dikonsolidasikan ke `Final Report`.

<!-- requirement
  id: REQ-MASTER-002
  title: Model dual-deliverable engagement per approved KOL
  priority: must
  category: functional
  rationale: Data aktual workbook menunjukkan 200 KOL menghasilkan tepat 400 baris deliverable (200 Utama + 200 Mirroring) dengan username yang bisa berbeda antar platform
  acceptance: |
    GIVEN satu record CAMPAIGN_KOL yang disetujui dengan Platform Utama dan Platform Mirroring
    WHEN sistem menginisialisasi slot deliverable kampanye
    THEN terbuat tepat dua slot CONTENT_DELIVERABLE (is_mirroring=false dan is_mirroring=true) dengan masing-masing akun sosial, rate, tanggal posting, link post, YC flag, dan codeboost independen
-->

Satu KOL dalam satu kampanye memiliki **akun utama** (`Platform Utama`: `INSTAGRAM REELS` atau `TIKTOK VIDEO`) dan **akun mirroring** (`Platform Mirroring`: platform lawan), di mana `Username` utama dan mirroring dapat berbeda (contoh aktual: `chocolattelova` di TikTok vs `salwaardhn` di Instagram; `suwongsofamily` di IG vs `suwongsofamily99` di TikTok) serta memiliki jumlah `Followers`, `ER`, `Rate` (contoh: Rp 600.000 utama vs Rp 75.000 mirroring), `Posting Date`, `Link Post`, `CODEBOOST`, dan status `YC` masing-masing.

<!-- requirement
  id: REQ-MASTER-003
  title: Maintain immutable cross-module audit trail and external ID mapping
  priority: must
  category: functional
  rationale: Data berpindah antar sheet vendor (CICANOV), sheet scraper (cica nov), dan report final; tanpa audit trail sulit melacak siapa mengubah approval, feedback, atau angka views
  acceptance: |
    GIVEN perubahan status approval, status draft, atau update metrik dari scraper
    WHEN mutasi data disimpan ke database
    THEN sistem mencatat actor_id, role, timestamp UTC, old_value, new_value, dan source_system
-->

## 3.2 Security & Role-Based Access Control

<!-- requirement
  id: REQ-MASTER-004
  title: Enforce strict RBAC across Planner, Vendor, Agency, and Client roles
  priority: must
  category: security
  rationale: Sheet Mandatory dan Monitoring Brief memisahkan kolom yang diisi Planner, Vendor (DREAM), Agency (GOAT), dan Client (Approval)
  acceptance: |
    GIVEN user login dengan role tertentu (Planner, Vendor, Agency, Client)
    WHEN user mencoba memodifikasi field di luar otoritas rolenya
    THEN sistem menolak request dengan HTTP 403 Forbidden
-->

---

# 4. Data Contracts

<!-- contract
  id: CT-MASTER-001
  type: data-schema
  title: Core Campaign, KOL, and Engagement Relational Schema
  stack_category: relational-database
  implements_requirements: [REQ-MASTER-001, REQ-MASTER-002, REQ-MASTER-003]
-->

```sql
CREATE TYPE user_role AS ENUM ('planner', 'vendor', 'agency', 'client', 'admin');
CREATE TYPE social_platform AS ENUM ('INSTAGRAM REELS', 'TIKTOK VIDEO');

CREATE TABLE campaigns (
    id UUID PRIMARY KEY,
    project_code VARCHAR(80) NOT NULL UNIQUE, -- e.g. 'LDB_LRP_SK_11_26_CICAPLAST - VD'
    brand_name VARCHAR(100) NOT NULL,         -- e.g. 'LA ROCHE POSAY'
    sub_category VARCHAR(100) NOT NULL,       -- e.g. 'Cicaplast'
    grid_month VARCHAR(20) NOT NULL,          -- e.g. 'Nov'
    budget_idr NUMERIC(15, 2),
    target_kol_count INTEGER NOT NULL CHECK (target_kol_count > 0),
    target_kpi_views BIGINT,
    vendor_name VARCHAR(80) NOT NULL,         -- e.g. 'DREAM'
    vendor_pic_contact VARCHAR(120),          -- e.g. 'Gathy - 087845616855'
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE campaign_kols (
    id UUID PRIMARY KEY,
    campaign_id UUID NOT NULL REFERENCES campaigns(id),
    kol_master_id UUID NOT NULL,
    pic_name VARCHAR(30) NOT NULL CHECK (pic_name IN ('RECA', 'MNJ', 'FITA')),
    sourcing_status VARCHAR(20) NOT NULL CHECK (sourcing_status IN ('RE ENGAGE', 'NEW LIST')),
    approval_status VARCHAR(30) NOT NULL CHECK (approval_status IN ('Need Approval Client', 'Approve', 'Reject', 'buffer', 'CANCEL')),
    production_status VARCHAR(30) NOT NULL CHECK (production_status IN (
        'Waiting Product', 'Need Akses', 'Waiting Draft', 'Drafting',
        'Need Client Feedback', 'Revisi', 'Done Revisi', 'Ready To Post', 'Posted', 'cancel'
    )),
    persona_category VARCHAR(50) NOT NULL,
    brief_type VARCHAR(40) NOT NULL,
    trend_name VARCHAR(120),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE content_deliverables (
    id UUID PRIMARY KEY,
    campaign_kol_id UUID NOT NULL REFERENCES campaign_kols(id),
    is_mirroring BOOLEAN NOT NULL,
    platform social_platform NOT NULL,
    username VARCHAR(100) NOT NULL,
    followers_at_booking INTEGER NOT NULL CHECK (followers_at_booking >= 0),
    tier_code VARCHAR(20) NOT NULL,
    rate_idr NUMERIC(12, 2) NOT NULL CHECK (rate_idr >= 0),
    posting_date DATE,
    link_post TEXT,
    yellow_cart_flag VARCHAR(10) CHECK (yellow_cart_flag IN ('YC', 'YES', 'NO')),
    codeboost TEXT,
    UNIQUE (campaign_kol_id, is_mirroring)
);

CREATE TABLE audit_logs (
    id BIGSERIAL PRIMARY KEY,
    entity_type VARCHAR(60) NOT NULL,
    entity_id UUID NOT NULL,
    actor_id UUID NOT NULL,
    actor_role user_role NOT NULL,
    action VARCHAR(40) NOT NULL,
    old_payload JSONB,
    new_payload JSONB,
    source_system VARCHAR(60) NOT NULL DEFAULT 'web-app',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

<!-- contract
  id: CT-MASTER-002
  type: security-policy
  title: Role-Based Field Authority Matrix
  stack_category: application-code
  implements_requirements: [REQ-MASTER-004]
-->

```json
{
  "version": "1.0.0",
  "roles": {
    "planner": {
      "can_write": ["campaigns.budget_idr", "campaigns.target_kol_count", "storyline_briefs", "persona_quotas", "campaign_phases"]
    },
    "vendor": {
      "can_write": ["campaign_kols.nomination", "product_shipments", "draft_submissions", "feedback_dream", "content_deliverables.link_post", "content_deliverables.codeboost", "weekly_reports", "final_reports"]
    },
    "agency": {
      "can_write": ["campaign_kols.remarks_goat", "feedback_goat", "cml_notes_from_goat"]
    },
    "client": {
      "can_write": ["campaign_kols.approval_status", "campaign_kols.approval_note", "draft_client_sample_signoff"]
    }
  }
}
```

---

# 5. Acceptance Tests

<!-- test
  id: TC-MASTER-001
  type: acceptance-test
  title: Reject transition to Shipping or Drafting for unapproved KOL
  verifies_requirements: [REQ-MASTER-001]
-->

```gherkin
Scenario: Prevent product shipment and draft submission for unapproved KOL
  Given a campaign "LDB_LRP_SK_11_26_CICAPLAST - VD"
  And a nominated KOL "example_kol" with approval_status "Need Approval Client"
  When Vendor PIC "FITA" attempts to create a shipment request or upload a draft link
  Then the system rejects the transition with validation error "KOL must have approval_status = Approve"
  And no record is written to product_shipments or draft_submissions
```

<!-- test
  id: TC-MASTER-002
  type: acceptance-test
  title: Automatically provision 2 deliverables per approved KOL
  verifies_requirements: [REQ-MASTER-002]
-->

```gherkin
Scenario: Create Utama and Mirroring deliverables upon KOL approval
  Given a nominated KOL "dian.hapsa" with Platform Utama "TIKTOK VIDEO" and Platform Mirroring "INSTAGRAM REELS"
  When Client changes approval_status to "Approve"
  Then the system creates 1 primary deliverable (is_mirroring=false, platform="TIKTOK VIDEO")
  And creates 1 mirroring deliverable (is_mirroring=true, platform="INSTAGRAM REELS")
  And writes an audit_logs entry recording actor_role "client"
```

<!-- test
  id: TC-MASTER-003
  type: integration-test
  title: Enforce audit log creation and RBAC boundary on approval mutation
  verifies_requirements: [REQ-MASTER-003, REQ-MASTER-004]
-->

```gherkin
Scenario: Vendor cannot approve their own nominated KOL
  Given an authenticated user with role "vendor" and PIC "RECA"
  When the user sends PATCH /api/campaign-kols/{id}/approval with status "Approve"
  Then the API responds with HTTP 403 Forbidden
  And the audit_logs table records the denied attempt or remains unchanged for approval_status
```

---

# 6. Out of Scope

- Otomasi pembayaran komisi atau e-invoicing ke KOL secara langsung.
- Integrasi langsung ke API iklan berbayar TikTok Ads Manager / Meta Ads Manager untuk eksekusi boosting (sistem hanya menyimpan dan memvalidasi `CODEBOOST` / `adcode`).

---

# 7. Open Questions

- Apakah pada kampanye tertentu di luar Cicaplast jumlah deliverable per KOL dapat bersifat dinamis (1 atau 3 deliverable) selain pola default 2 deliverable (Utama + Mirroring)?

---

# 8. Architecture Decisions

<!-- decision
  id: ADR-MASTER-001
  title: Model dual-platform KOL engagement as two normalized content_deliverables rows
  status: accepted
  context: Sheet Monitoring Brief NOV REG menyimpan Utama dan Mirroring dalam satu baris lebar (120 kolom), sedangkan Weekly Report dan Final Report memecahnya menjadi 2 baris terpisah (400 baris untuk 200 KOL)
  alternatives: ["Single wide row with primary_* and mirroring_* columns", "Normalized campaign_kols parent + 2 content_deliverables child rows"]
  rationale: Pemodelan 1 parent + 2 child deliverables menghilangkan duplikasi logika agregasi views, rate, CPV, dan scraping, sambil tetap mendukung tampilan pivot/wide-table di UI monitoring
  consequences: Query tampilan Monitoring Brief memerlukan join/pivot terhadap 2 child rows, namun Weekly Report dan Final Report dapat membaca langsung dari content_deliverables tanpa unpivot
  affects_requirements: [REQ-MASTER-002]
-->
