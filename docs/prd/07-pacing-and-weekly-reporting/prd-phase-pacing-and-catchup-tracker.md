---
$schema: "https://raw.githubusercontent.com/irahardianto/awesome-agv/main/.agents/skills/structured-spec/spec-schema.json"
spec_id: "PRD-KOL-PHASE-PACING-V1"
title: "Weekly Phase Pacing, Time Progress & Daily Catch-Up Engine"
doc_type: "prd"
status: "approved"
version: "1.0.0"
owners: ["product-kol-ops"]
created: "2026-12-06"
modified: "2026-12-06"
contract_types_used: ["data-schema", "domain-model", "api-contract"]
dependencies:
  specs: ["PRD-KOL-DUAL-POST-YC-V1"]
---

# 1. Problem Context

Sheet `Summary Phase` pada `LDB_LRP_SK_11_26_CICAPLAST - VD.xlsx` bertugas mengawal laju publikasi konten mingguan agar target **400 konten** (200 KOL × 2 deliverable) tercapai tepat waktu dalam 4 fase:
- **Phase 1**: `2026-11-02` s/d `2026-11-08` — `Planned = 120`, `Actual = 132`, `lebih = +12`
- **Phase 2**: `2026-11-09` s/d `2026-11-15` — `Planned = 100`, `Actual = 142`, `lebih = +42`
- **Phase 3**: `2026-11-16` s/d `2026-11-22` — `Planned = 100`, `Actual = 76`, `Content to catch up daily = 24`, `lebih = -24`
- **Phase 4**: `2026-11-23` s/d `2026-11-29` — `Planned = 80`, `Actual = 50`, `Content to catch up daily = 30`, `lebih = -30`

Masalah yang ditemukan pada sheet `Summary Phase`:
- Kolom fase cadangan `F` dan `G` yang belum diisi tanggal/target menghasilkan error `#DIV/0!`, dan beberapa sel referensi eksternal menghasilkan `#REF!`.
- Penghitungan `Actual` bergantung pada dua `COUNTIFS` manual ke kolom `AO` (`Posting Date` Utama) dan `AY` (`Posting Date` Mirroring) pada `Monitoring Brief NOV REG`.

## 1.1 Target Users

- **Vendor Lead (`DREAM`) & PIC (`FITA`, `RECA`, `MNJ`)**: Memantau defisit harian (`Content to catch up daily`) untuk mengejar KOL yang terlambat posting.
- **Planner & Client**: Mengevaluasi realisasi mingguan (`Actual Progress %`) dibandingkan berjalannya waktu (`Time Progress %`).

## 1.2 Goals

- Menghitung `Actual`, `Time Progress %`, `Actual Progress %`, `Content to catch up daily`, dan variance (`lebih`) secara real-time tanpa error `#DIV/0!` atau `#REF!`.
- Mendukung konfigurasi fase dinamis (1 hingga N fase) beserta konversi otomatis total deliverable menjadi ekuivalen jumlah KOL (`total_actual / 2`).

## 1.3 Non-Goals

- Tidak mengatur tanggal jadwal operasional pra-posting seperti `Shipping` dan `Collect Draft` (`PRD-KOL-CAMPAIGN-TIMELINE-V1`).

---

# 2. System Architecture

<!-- architecture
  id: ARCH-PACE-001
  type: flow
  title: Real-Time Phase Pacing Computation Pipeline
  supports_requirements: [REQ-PACE-001, REQ-PACE-002]
-->

```mermaid
flowchart LR
    CFG["campaign_phases\n(Phase 1..N, Start Date, End Date, Planned)"] --> CALC["Pacing Calculator"]
    DEL["content_deliverables\n(posting_date, is_mirroring)"] -->|"COUNT(posting_date BETWEEN start AND end)"| CALC
    CLK["Reference Date (today)"] --> CALC
    CALC --> OUT["Phase Pacing DTO\nActual, TimeProgress%, ActualProgress%,\nCatchUpNeeded, Variance (lebih)"]
```

---

# 3. Requirements

## 3.1 Functional Requirements

<!-- requirement
  id: REQ-PACE-001
  title: Configure dynamic weekly phases with non-overlapping date ranges and planned deliverables
  priority: must
  category: functional
  rationale: Summary Phase mengelola target mingguan Phase 1..4 (total 400 deliverables); kolom F..G yang kosong memicu #DIV/0! karena tidak terikat sebagai entitas fase dinamis
  acceptance: |
    GIVEN sebuah kampanye aktif
    WHEN Planner atau Vendor mendefinisikan daftar fase mingguan (start_date, end_date, planned_count)
    THEN sistem memvalidasi end_date >= start_date, planned_count > 0, dan mencegah pembagian nol pada fase yang belum dikonfigurasi
-->

<!-- requirement
  id: REQ-PACE-002
  title: Compute Actual, Time Progress, Actual Progress, Catch-Up Daily, and Variance matching Summary Phase formulas
  priority: must
  category: functional
  rationale: Rumus aktual di Summary Phase baris 5..10 merupakan KPI pengawasan operasional harian Vendor dan Client
  acceptance: |
    GIVEN fase dengan Start Date, End Date, Planned Count, dan deliverables yang memiliki posting_date dalam rentang fase tersebut
    WHEN sistem menghitung metrik pacing untuk tanggal referensi tertentu
    THEN sistem menghasilkan Actual (jumlah post Utama + Mirroring di rentang tanggal), Time Progress (0%..100%), Actual Progress (Actual / Planned), Content to catch up daily (0 jika Actual Progress >= 100%, selainnya ROUNDUP((TimeProgress - ActualProgress) * Planned, 0)), dan Variance (Actual - Planned)
-->

<!-- requirement
  id: REQ-PACE-003
  title: Aggregate campaign-level pacing totals and KOL equivalent
  priority: must
  category: functional
  rationale: Baris Total (kolom I & J sheet Summary Phase) menampilkan Total Planned (400), Total Actual (400), Remaining (I4-I5 = 0), dan KOL equivalent (I5/2 = 200)
  acceptance: |
    GIVEN seluruh fase dalam satu kampanye
    WHEN dashboard pacing dirender
    THEN sistem menghitung sum(planned), sum(actual), remaining = sum(planned) - sum(actual), dan kol_equivalent = sum(actual) / deliverables_per_kol
-->

---

# 4. Data Contracts

<!-- contract
  id: CT-PACE-001
  type: data-schema
  title: Campaign Weekly Phases Schema
  stack_category: relational-database
  implements_requirements: [REQ-PACE-001]
-->

```sql
CREATE TABLE campaign_phases (
    id UUID PRIMARY KEY,
    campaign_id UUID NOT NULL REFERENCES campaigns(id),
    phase_number SMALLINT NOT NULL CHECK (phase_number > 0),
    phase_name VARCHAR(60) NOT NULL, -- e.g. 'Phase 1', 'Phase 2'
    start_date DATE NOT NULL,
    end_date DATE NOT NULL,
    planned_deliverables INTEGER NOT NULL CHECK (planned_deliverables > 0),
    CHECK (end_date >= start_date),
    UNIQUE (campaign_id, phase_number)
);
```

<!-- contract
  id: CT-PACE-002
  type: domain-model
  title: Exact Phase Pacing Calculation Functions (Summary Phase Formula Parity)
  stack_category: application-code
  implements_requirements: [REQ-PACE-002, REQ-PACE-003]
-->

```typescript
export interface PhasePacingResult {
  phaseNumber: number;
  planned: number;
  actual: number;
  timeProgressPct: number;       // 0..100
  actualProgressPct: number;     // e.g. 110.0, 76.0
  contentToCatchUp: number | null; // null means '-' (target already achieved)
  variance: number;              // 'lebih' = actual - planned
}

export function computePhasePacing(
  phaseNumber: number,
  startDate: Date,
  endDate: Date,
  planned: number,
  actual: number,
  referenceDate: Date,
): PhasePacingResult {
  const msPerDay = 86_400_000;
  const totalDays = Math.floor((endDate.getTime() - startDate.getTime()) / msPerDay) + 1;
  const elapsedDays = Math.floor((referenceDate.getTime() - startDate.getTime()) / msPerDay) + 1;

  let timeProgress = 0;
  if (elapsedDays > 0) {
    timeProgress = Math.min(1, elapsedDays / totalDays);
  }

  const actualProgress = planned > 0 ? actual / planned : 0;
  const contentToCatchUp =
    actualProgress > 1
      ? null
      : Math.max(0, Math.ceil((timeProgress - actualProgress) * planned));

  return {
    phaseNumber,
    planned,
    actual,
    timeProgressPct: Number((timeProgress * 100).toFixed(2)),
    actualProgressPct: Number((actualProgress * 100).toFixed(2)),
    contentToCatchUp,
    variance: actual - planned,
  };
}
```

---

# 5. Acceptance Tests

<!-- test
  id: TC-PACE-001
  type: acceptance-test
  title: Reproduce exact Cicaplast Phase 1..4 pacing numbers from Summary Phase sheet
  verifies_requirements: [REQ-PACE-001, REQ-PACE-002, REQ-PACE-003]
-->

```gherkin
Scenario: Calculate Phase 1 to Phase 4 pacing at end of November 2026
  Given campaign "LDB_LRP_SK_11_26_CICAPLAST - VD" on reference date "2026-12-06"
  And 4 phases with Planned=(120, 100, 100, 80) and Actual=(132, 142, 76, 50)
  When the pacing engine computes Summary Phase metrics
  Then Phase 1 has timeProgressPct=100, actualProgressPct=110, contentToCatchUp=null, variance=+12
  And Phase 2 has timeProgressPct=100, actualProgressPct=142, contentToCatchUp=null, variance=+42
  And Phase 3 has timeProgressPct=100, actualProgressPct=76, contentToCatchUp=24, variance=-24
  And Phase 4 has timeProgressPct=100, actualProgressPct=62.5, contentToCatchUp=30, variance=-30
  And Total Planned=400, Total Actual=400, Remaining=0, and KOL equivalent=200
```

---

# 6. Out of Scope

- Penjadwalan posting otomatis per jam ke akun KOL.

---

# 7. Open Questions

- Untuk deliverable yang tanggal postingnya jatuh di luar rentang Phase 1–4 (sebelum `2 Nov` atau sesudah `29 Nov`), apakah harus masuk ke kategori "Out-of-Phase" pada ringkasan `Summary Phase` agar `Total Actual` selalu rekonsiliasi dengan `Final Report`?
