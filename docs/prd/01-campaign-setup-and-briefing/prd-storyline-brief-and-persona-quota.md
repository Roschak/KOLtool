---
$schema: "https://raw.githubusercontent.com/irahardianto/awesome-agv/main/.agents/skills/structured-spec/spec-schema.json"
spec_id: "PRD-KOL-BRIEF-QUOTA-V1"
title: "Storyline Brief Repository & 7-Persona Quota Allocation"
doc_type: "prd"
status: "approved"
version: "1.0.0"
owners: ["product-kol-ops"]
created: "2026-12-06"
modified: "2026-12-06"
contract_types_used: ["data-schema", "domain-model"]
dependencies:
  specs: ["PRD-KOL-CAMPAIGN-TIMELINE-V1"]
---

# 1. Problem Context

Pada workbook `LDB_LRP_SK_11_26_CICAPLAST - VD.xlsx`, pengaturan brief dan alokasi target KOL tersebar di tiga tempat:
1. Sheet `BRIEF`: daftar link Google Docs storyline untuk setiap persona dan tipe brief (mis. `STORYLINE LRP CICAPLAST BAUME B5+ - *STITCHING THREADS*`, `*LIFESTYLE ACTIVE SPORT*`, `LIFESTYLE ACTIVE DAILY BURN (suka masak/chef)`, `*SKINFLUENCER*`, `*BEAUTY AND MAKE UP USER*`, `*MOM'S*`, `*TRAVELLING*`, `*TATTOO USER*`).
2. Sheet `Monitoring Brief NOV REG` (kolom `U`, `W`, `X` beserta dropdown data validation): daftar `Kategori brief`, `Brief`, dan `Trend Name`.
3. Sheet `tititp fita` (baris 2–10 & 22–28): tabel kontrol kuota per persona dengan formula variance `=F3-G3` (Actual vs Target) dan distribusi `Trend Name`.

Ketidakseragaman penulisan string di spreadsheet — seperti spasi di awal `' chef, foodies'` dan `' tattoo user'` atau spasi di akhir `'STITCHING THREADS '` — menyebabkan error pivot dan ketidakcocokan lookup. Sistem harus menormalisasi master brief, trend catalog, dan kuota persona secara ketat.

## 1.1 Target Users

- **Campaign Planner**: Menyusun dokumen storyline brief (Google Docs/PDF), menetapkan tipe brief (`REGULAR KATEGORI`, `TREND MINING`, `STITCHING THREADS`, `STITCHING CLIPPERS`), serta menetapkan target kuota per persona.
- **Vendor PIC (`FITA`, `RECA`, `MNJ`)**: Memantau sisa kuota per persona (`Actual - Target`) saat melakukan sourcing agar distribusi 200 KOL seimbang.

## 1.2 Goals

- Menyimpan repositori storyline brief terindeks berdasarkan `Brief Type` dan `Persona Category`.
- Mengelola katalog `Trend Name` yang terikat pada tipe brief `TREND MINING` atau `STITCHING THREADS`.
- Menghitung real-time quota variance per persona (`Actual`, `Target`, `Variance = Actual - Target`) seperti sheet `tititp fita`.

## 1.3 Non-Goals

- Tidak berfungsi sebagai editor dokumen teks Google Docs internal (hanya menyimpan metadata, versi, dan tautan/lampiran brief).

---

# 2. System Architecture

<!-- architecture
  id: ARCH-BRIEF-001
  type: flow
  title: Brief Mapping & Persona Quota Enforcement Flow
  supports_requirements: [REQ-BRIEF-001, REQ-BRIEF-002, REQ-BRIEF-003]
-->

```mermaid
flowchart LR
    B["Storyline Brief Repository\n(4 Brief Types x 7 Personas)"] --> T["Trend Name Catalog\n(TM.* & STITCH THREADS: *)"]
    Q["Persona Quota Config\n(Total Target = 200 KOL)"] --> V["Real-Time Variance Engine\n(Variance = Approved - Target)"]
    K["KOL Nomination"] -->|"Select Persona + Brief + Trend"| V
    V -->|"Variance > 0 Warning / Cap"| K
```

---

# 3. Requirements

## 3.1 Functional Requirements

<!-- requirement
  id: REQ-BRIEF-001
  title: Manage storyline brief catalog by brief type and persona
  priority: must
  category: functional
  rationale: Sheet BRIEF dan validasi Monitoring Brief membagi konten ke dalam 4 tipe brief dan 7 persona utama dengan dokumen Google Docs spesifik
  acceptance: |
    GIVEN sebuah campaign aktif
    WHEN Planner mendaftarkan storyline brief dengan brief_type, persona_category, dan document_url
    THEN sistem menyimpan versi brief dan menampilkannya sebagai referensi saat sourcing & QC draft
-->

Nilai resmi `Brief Type` (dari Data Validation kolom `W` sheet `Monitoring Brief NOV REG`, dinormalisasi tanpa trailing space):
- `REGULAR KATEGORI` (163 KOL pada data Cicaplast Nov)
- `TREND MINING` (27 KOL pada data Cicaplast Nov)
- `STITCHING THREADS` (10 KOL pada data Cicaplast Nov)
- `STITCHING CLIPPERS`

Nilai resmi `Persona Category` / `Kategori brief` (dari Data Validation kolom `U` & sheet `tititp fita`):
- `Skinfluencer`
- `Make up User and MUA`
- `Lifestyle` (termasuk sub-brief `LIFESTYLE ACTIVE SPORT`)
- `moms`
- `travelling`
- `chef, foodies` (di workbook tertulis `' chef, foodies'`, dinormalisasi dengan trimming + canonical key)
- `tattoo user` (di workbook tertulis `' tattoo user'`, dinormalisasi dengan trimming + canonical key)

<!-- requirement
  id: REQ-BRIEF-002
  title: Bind Trend Name catalog strictly to Trend Mining and Stitching briefs
  priority: must
  category: functional
  rationale: Pada Monitoring Brief kolom X, Trend Name hanya relevan untuk brief TREND MINING atau STITCHING THREADS dan di Final Report diisi 'NO' jika bukan Trend Mining
  acceptance: |
    GIVEN KOL dengan brief_type "TREND MINING" atau "STITCHING THREADS"
    WHEN Vendor menyimpan data KOL tanpa memilih trend_name aktif
    THEN sistem menolak penyimpanan dan mewajibkan pemilihan trend_name yang sesuai tipe brief
-->

Katalog `Trend Name` aktual yang tercatat di workbook (kolom `X` & `tititp fita` baris 24–27):
- Untuk `TREND MINING`: `TM.0%TO 100% GRWM`, `TM. ZOOM TEXT`, `TM: WHY YOUR PHONE STORAGE IS FULL ALREADY?`, `TM: CATEGORY + ALPHABET / YG JAWAB DULUAN DI BELIIN`, `TM:MY TOP HORROR MOVIES`, `TM: SEPORSI KEKALAHAN`
- Untuk `STITCHING THREADS`: `STITCH THREADS: @revaniashab`, `STITCH THREADS: regiiregina`
- Untuk `REGULAR KATEGORI`: `RK.HCP: THE WRONG WAY`, `RK.HCP: THE RIGHT WAY` (opsional / `NO` pada Final Report)

<!-- requirement
  id: REQ-BRIEF-003
  title: Calculate real-time persona quota and variance dashboard
  priority: must
  category: functional
  rationale: Sheet tititp fita menampilkan tabel kontrol persis (Actual vs Target vs Selisih) untuk mencegah kelebihan/kekurangan kuota per persona
  acceptance: |
    GIVEN target kuota persona (total 200 KOL) dan daftar KOL berstatus Approve
    WHEN Vendor atau Planner membuka Quota Dashboard
    THEN sistem menghitung actual_count, target_count, dan variance = actual_count - target_count per persona dan per trend_name
-->

Konfigurasi kuota referensi Cicaplast (sheet `tititp fita` baris 3–10):
- `chef, foodies`: Target `10`
- `tattoo user`: Target `10`
- `Lifestyle`: Target `40`
- `Make up User and MUA`: Target `50`
- `moms`: Target `20`
- `Skinfluencer`: Target `50`
- `travelling`: Target `20`
- **Grand Total**: `200` KOL.

---

# 4. Data Contracts

<!-- contract
  id: CT-BRIEF-001
  type: data-schema
  title: Storyline Briefs, Trend Catalog, and Persona Quota Schema
  stack_category: relational-database
  implements_requirements: [REQ-BRIEF-001, REQ-BRIEF-002, REQ-BRIEF-003]
-->

```sql
CREATE TYPE brief_type_enum AS ENUM (
    'REGULAR KATEGORI',
    'TREND MINING',
    'STITCHING THREADS',
    'STITCHING CLIPPERS'
);

CREATE TYPE persona_category_enum AS ENUM (
    'Skinfluencer',
    'Make up User and MUA',
    'Lifestyle',
    'moms',
    'travelling',
    'chef, foodies',
    'tattoo user'
);

CREATE TABLE storyline_briefs (
    id UUID PRIMARY KEY,
    campaign_id UUID NOT NULL REFERENCES campaigns(id),
    brief_type brief_type_enum NOT NULL,
    persona_category persona_category_enum,
    title VARCHAR(180) NOT NULL,
    document_url TEXT NOT NULL,
    brief_month VARCHAR(30),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE campaign_trends (
    id UUID PRIMARY KEY,
    campaign_id UUID NOT NULL REFERENCES campaigns(id),
    brief_type brief_type_enum NOT NULL,
    trend_code VARCHAR(150) NOT NULL,
    target_count INTEGER,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    UNIQUE (campaign_id, trend_code)
);

CREATE TABLE persona_quotas (
    id UUID PRIMARY KEY,
    campaign_id UUID NOT NULL REFERENCES campaigns(id),
    persona_category persona_category_enum NOT NULL,
    target_kol_count INTEGER NOT NULL CHECK (target_kol_count >= 0),
    UNIQUE (campaign_id, persona_category)
);
```

<!-- contract
  id: CT-BRIEF-002
  type: domain-model
  title: Persona Quota Variance Calculation Model
  stack_category: application-code
  implements_requirements: [REQ-BRIEF-003]
-->

```typescript
export interface PersonaQuotaSummary {
  personaCategory:
    | 'Skinfluencer'
    | 'Make up User and MUA'
    | 'Lifestyle'
    | 'moms'
    | 'travelling'
    | 'chef, foodies'
    | 'tattoo user';
  targetCount: number;
  approvedCount: number;
  /** Positive means over-quota (e.g. +1), negative means remaining slot (e.g. -2) */
  variance: number;
}

export function computeQuotaVariance(targetCount: number, approvedCount: number): number {
  return approvedCount - targetCount;
}
```

---

# 5. Acceptance Tests

<!-- test
  id: TC-BRIEF-001
  type: acceptance-test
  title: Require trend_name when brief_type is TREND MINING
  verifies_requirements: [REQ-BRIEF-002]
-->

```gherkin
Scenario: Enforce trend_name selection for TREND MINING brief
  Given a campaign "CICAPLAST" with active trend "TM.0%TO 100% GRWM"
  When Vendor submits KOL "anggiajeng" with brief_type "TREND MINING" and trend_name null
  Then the system rejects the submission with error "trend_name is required for TREND MINING"
```

<!-- test
  id: TC-BRIEF-002
  type: acceptance-test
  title: Compute exact persona quota variance matching tititp fita sheet
  verifies_requirements: [REQ-BRIEF-001, REQ-BRIEF-003]
-->

```gherkin
Scenario: Calculate quota variance per persona across 200 approved KOLs
  Given persona targets: Skinfluencer=50, Make up User and MUA=50, Lifestyle=40, moms=20, travelling=20, chef foodies=10, tattoo user=10
  And approved KOL counts: Skinfluencer=51, Make up User and MUA=48, Lifestyle=41, moms=21, travelling=21, chef foodies=10, tattoo user=8
  When the user queries GET /api/v1/campaigns/{id}/persona-quotas
  Then the variances returned are Skinfluencer=+1, Make up User and MUA=-2, Lifestyle=+1, moms=+1, travelling=+1, chef foodies=0, tattoo user=-2
  And total target=200 and total approved=200
```

---

# 6. Out of Scope

- Pembuatan naskah kreatif berbasis AI secara otomatis di dalam platform.
- Pengaturan komposisi brief untuk platform di luar TikTok dan Instagram Reels.

---

# 7. Open Questions

- Apakah sistem harus menerapkan *hard block* saat `approvedCount > targetCount` atau cukup *soft warning* (mengingat pada data aktual `tititp fita`, `Skinfluencer` mencapai 51/50 dan `tattoo user` 8/10 untuk mengompensasi satu sama lain)?
