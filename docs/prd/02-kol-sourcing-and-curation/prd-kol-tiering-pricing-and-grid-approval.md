---
$schema: "https://raw.githubusercontent.com/irahardianto/awesome-agv/main/.agents/skills/structured-spec/spec-schema.json"
spec_id: "PRD-KOL-GRID-APPROVAL-V1"
title: "KOL Tiering Engine, Rate Card Pricing & Grid Client Approval"
doc_type: "prd"
status: "approved"
version: "1.0.0"
owners: ["product-kol-ops"]
created: "2026-12-06"
modified: "2026-12-06"
contract_types_used: ["data-schema", "domain-model", "api-contract"]
dependencies:
  specs: ["PRD-KOL-MASTER-DB-V1"]
---

# 1. Problem Context

Pada workbook `LDB_LRP_SK_11_26_CICAPLAST - VD.xlsx`, terdapat dua mekanisme penilaian, penetapan harga, dan persetujuan client:
1. Sheet `Grid` (kolom `A–T`, baris 1–1347): format grid pengajuan ke client dengan `Channel`, `Vendor Name` (`DREAM`), `Campaign Name`, `Hashtag` (contoh: `#CancelJerawat #LaRochePosayID #SkinLifeChanger`), `Mentions` (`larocheposayid`), `Tier (Formula Based on Column L)`, `Category`, `Skin Type`, `Skin Concern`, `Username without "@"`, `Link`, `Followers`, `Approval`, `ER (%) - MANDATORY`, `Fake Follower (%) MANDATORY`, `Price`, `Rate YC`, `Rate Owning (If Any)`, `KPI. Views (Can be put in bulk)`, `Total Cost`.
2. Sheet `Monitoring Brief NOV REG` (kolom `R–V`): `Tier`, `Approval` (`Approve`, `Reject`, `buffer`/`BUFFER`, `Need Approval Client`, `CANCEL`), `Note`, `Kategori brief`, `Remarks Goat`.

Selain itu, ditemukan **inkonsistensi aturan Tiering** antar sheet di workbook:
- **Standard Report/Grid Tiering (`Grid`, `Weekly Report`, `Final Report`)**: `<10,000 = NANO`, `<50,000 = MICRO`, `<250,000 = MID`, `<1,000,000 = MACRO`, `<5,000,000 = TOP`, `>=5,000,000 = VIP`.
- **Legacy Monitoring Tiering (`Monitoring Brief NOV REG` formula baris 17/20)**: `0 = NONE`, `<10,001 = NANO`, `<100,001 = MIKRO`, `<1,000,001 = MAKRO`, `<5,000,001 = MEGA`, `>5,000,000 = CELEB` (dan dropdown manual `Nano`, `Micro`, `Makro`).

PRD ini mengunci aturan tiering kanonik, rate card (`600,000 IDR` untuk deliverable utama & `75,000 IDR` untuk deliverable mirroring pada campaign Cicaplast), dan alur approval client/agency secara eksak.

## 1.1 Target Users

- **Vendor PIC (`DREAM`)**: Menyusun grid pengajuan KOL beserta `Price`, `Rate YC`, `Rate Owning`, `Fake Follower (%)`, dan `KPI Views`.
- **Agency Reviewer (`GOAT`)**: Mengisi `Remarks Goat` sebelum diajukan ke client.
- **Client (`L'Oréal / La Roche-Posay`)**: Menyetujui atau menolak KOL per baris (`Approve`, `Reject`, `buffer`, `Need Approval Client`, `CANCEL`) beserta `Note`.

## 1.2 Goals

- Menghilangkan inkonsistensi kalkulasi tier dengan menetapkan aturan tiering resmi berbasis konfigurasi kampanye (default 6-tier `Grid`/`Final Report`).
- Menghitung `Total Cost` secara deterministik (`Price + Rate YC + Rate Owning`).
- Menyediakan state machine `Approval` yang mendukung status cadangan (`buffer`) dan pembatalan (`CANCEL`).

## 1.3 Non-Goals

- Tidak menangani proses negosiasi kontrak legal atau pembuatan Purchase Order (PO) ke finance.

---

# 2. System Architecture

<!-- architecture
  id: ARCH-GRID-001
  type: stateDiagram-v2
  title: Client KOL Approval State Machine
  supports_requirements: [REQ-GRID-003]
-->

```mermaid
stateDiagram-v2
    [*] --> Need_Approval_Client : Nominated in Grid
    Need_Approval_Client --> Approve : Client approves
    Need_Approval_Client --> Reject : Client rejects
    Need_Approval_Client --> buffer : Hold as backup KOL
    buffer --> Approve : Activate replacement slot
    buffer --> CANCEL : Campaign quota full
    Approve --> CANCEL : KOL drops out / cancelled
```

---

# 3. Requirements

## 3.1 Functional Requirements

<!-- requirement
  id: REQ-GRID-001
  title: Compute follower tier deterministically per campaign tier profile
  priority: must
  category: functional
  rationale: Sheet Grid, Weekly Report, dan Final Report memakai 6-tier threshold (<10k NANO, <50k MICRO, <250k MID, <1M MACRO, <5M TOP, >=5M VIP), sementara Monitoring Brief memiliki threshold alternatif
  acceptance: |
    GIVEN jumlah followers akun sosial KOL dan profil tier kampanye
    WHEN sistem menghitung Tier KOL
    THEN followers < 10000 menghasilkan NANO, 10000..49999 menghasilkan MICRO, 50000..249999 menghasilkan MID, 250000..999999 menghasilkan MACRO, 1000000..4999999 menghasilkan TOP, dan >= 5000000 menghasilkan VIP
-->

<!-- requirement
  id: REQ-GRID-002
  title: Enforce mandatory Grid submission metrics and Total Cost calculation
  priority: must
  category: functional
  rationale: Sheet Grid menandai ER (%) - MANDATORY dan Fake Follower (%) - MANDATORY serta memisahkan Price, Rate YC, Rate Owning, KPI Views, dan Total Cost
  acceptance: |
    GIVEN submission KOL ke Client Grid
    WHEN ER (%), Fake Follower (%), Price, Rate YC, dan Rate Owning diinput
    THEN sistem menolak jika ER atau Fake Follower kosong, dan menghitung Total Cost = Price + COALESCE(Rate YC, 0) + COALESCE(Rate Owning, 0)
-->

Pada data aktual kampanye Cicaplast (`Final Report` & `Weekly Report`), rate standar per deliverable adalah:
- **Deliverable Utama**: `600,000` IDR (`Rate`)
- **Deliverable Mirroring**: `75,000` IDR (`Rate`)
Sistem harus mendukung nilai rate default per tipe deliverable maupun override per KOL.

<!-- requirement
  id: REQ-GRID-003
  title: Manage multi-state Client Approval with buffer replacement and audit note
  priority: must
  category: functional
  rationale: Data validation Monitoring Brief memiliki 5 status (Approve, Reject, buffer, Need Approval Client, CANCEL) untuk mengelola kuota 200 KOL dan cadangan
  acceptance: |
    GIVEN KOL dengan approval_status "Need Approval Client" atau "buffer"
    WHEN Client mengubah approval_status menjadi "Approve", "Reject", "buffer", atau "CANCEL"
    THEN sistem memvalidasi Note (wajib diisi jika Reject atau CANCEL) dan memperbarui slot kuota persona secara real-time
-->

---

# 4. Data Contracts & API Contracts

<!-- contract
  id: CT-GRID-001
  type: data-schema
  title: Grid Submissions, Tier Profiles & Approval Schema
  stack_category: relational-database
  implements_requirements: [REQ-GRID-001, REQ-GRID-002, REQ-GRID-003]
-->

```sql
CREATE TYPE approval_status_enum AS ENUM (
    'Need Approval Client',
    'Approve',
    'Reject',
    'buffer',
    'CANCEL'
);

CREATE TYPE kol_tier_enum AS ENUM ('NONE', 'NANO', 'MICRO', 'MID', 'MACRO', 'TOP', 'VIP');

CREATE TABLE campaign_grid_entries (
    id UUID PRIMARY KEY,
    campaign_kol_id UUID NOT NULL REFERENCES campaign_kols(id),
    deliverable_id UUID NOT NULL REFERENCES content_deliverables(id),
    channel VARCHAR(30) NOT NULL,               -- e.g. 'TikTok', 'Instagram'
    hashtag TEXT NOT NULL,                      -- e.g. '#CancelJerawat #LaRochePosayID #SkinLifeChanger'
    mentions VARCHAR(150) NOT NULL,             -- e.g. 'larocheposayid'
    skin_type VARCHAR(80),                      -- optional: 'Only filled If Needed'
    skin_concern VARCHAR(120),                  -- optional: 'Only filled if needed'
    followers_snapshot INTEGER NOT NULL CHECK (followers_snapshot >= 0),
    computed_tier kol_tier_enum NOT NULL,
    er_pct NUMERIC(6, 4) NOT NULL,              -- MANDATORY
    fake_follower_pct NUMERIC(5, 2) NOT NULL CHECK (fake_follower_pct BETWEEN 0 AND 100), -- MANDATORY
    base_price_idr NUMERIC(12, 2) NOT NULL CHECK (base_price_idr >= 0),
    rate_yc_idr NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (rate_yc_idr >= 0),
    rate_owning_idr NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (rate_owning_idr >= 0),
    total_cost_idr NUMERIC(12, 2) GENERATED ALWAYS AS (base_price_idr + rate_yc_idr + rate_owning_idr) STORED,
    kpi_views BIGINT NOT NULL CHECK (kpi_views >= 0),
    approval_status approval_status_enum NOT NULL DEFAULT 'Need Approval Client',
    client_note TEXT,
    remarks_goat TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (deliverable_id)
);
```

<!-- contract
  id: CT-GRID-002
  type: domain-model
  title: Canonical Tier Calculation Function (Matching Grid & Final Report Formula)
  stack_category: application-code
  implements_requirements: [REQ-GRID-001]
-->

```typescript
export type CanonicalTier = 'NONE' | 'NANO' | 'MICRO' | 'MID' | 'MACRO' | 'TOP' | 'VIP';

/**
 * Exact match to Excel formula in Grid/Final Report/Weekly Report:
 * IFS(H="","",H<10000,"NANO",H<50000,"MICRO",H<250000,"MID",H<1000000,"MACRO",H<5000000,"TOP",H>=5000000,"VIP")
 */
export function computeCanonicalTier(followers: number | null): CanonicalTier {
  if (followers === null || followers <= 0) return 'NONE';
  if (followers < 10_000) return 'NANO';
  if (followers < 50_000) return 'MICRO';
  if (followers < 250_000) return 'MID';
  if (followers < 1_000_000) return 'MACRO';
  if (followers < 5_000_000) return 'TOP';
  return 'VIP';
}
```

---

# 5. Acceptance Tests

<!-- test
  id: TC-GRID-001
  type: acceptance-test
  title: Verify boundary conditions of 6-tier follower classification
  verifies_requirements: [REQ-GRID-001]
-->

```gherkin
Scenario Outline: Compute exact KOL tier at threshold boundaries
  Given a KOL social account with <followers> followers
  When the tiering engine computes the canonical tier
  Then the computed tier is "<expected_tier>"

  Examples:
    | followers | expected_tier |
    | 4600      | NANO          |
    | 9999      | NANO          |
    | 10000     | MICRO         |
    | 49999     | MICRO         |
    | 50000     | MID           |
    | 249999    | MID           |
    | 250000    | MACRO         |
    | 999999    | MACRO         |
    | 1000000   | TOP           |
    | 5000000   | VIP           |
```

<!-- test
  id: TC-GRID-002
  type: acceptance-test
  title: Reject Grid submission missing Fake Follower % and verify Total Cost
  verifies_requirements: [REQ-GRID-002]
-->

```gherkin
Scenario: Enforce mandatory Fake Follower % and compute Total Cost
  Given a Grid submission for KOL "dian.hapsa" with base_price_idr 600000, rate_yc_idr 50000, rate_owning_idr 0
  When fake_follower_pct is null
  Then the system rejects the Grid entry with "Fake Follower (%) is MANDATORY"
  When fake_follower_pct is 8.50
  Then total_cost_idr is stored as 650000
```

<!-- test
  id: TC-GRID-003
  type: acceptance-test
  title: Require rejection reason when Client rejects or cancels a KOL
  verifies_requirements: [REQ-GRID-003]
-->

```gherkin
Scenario: Client approval transitions to Reject require a Note
  Given a Grid entry with approval_status "Need Approval Client"
  When Client updates approval_status to "Reject" without providing client_note
  Then the API returns HTTP 422 Unprocessable Entity with error "client_note is required when rejecting or cancelling a KOL"
```

---

# 6. Out of Scope

- Penilaian kelayakan konten video/draft (dicakup pada `PRD-KOL-CONTENT-QC-V1`).
- Perhitungan CPV/CPE aktual pasca-posting (`PRD-KOL-FINAL-REPORT-V1`).

---

# 7. Open Questions

- Apakah sistem tetap perlu menampilkan label `Tier` versi legacy (`MIKRO` hingga 100k, `MAKRO` hingga 1M) pada tampilan tabel `Monitoring Brief`, atau diseragamkan penuh ke standar 6-tier (`NANO`/`MICRO`/`MID`/`MACRO`/`TOP`/`VIP`)?
