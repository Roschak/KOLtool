---
$schema: "https://raw.githubusercontent.com/irahardianto/awesome-agv/main/.agents/skills/structured-spec/spec-schema.json"
spec_id: "PRD-KOL-METRICS-SYNC-V1"
title: "Metrics Snapshot Versioning, URL Deduplication & Cross-Module Sync"
doc_type: "prd"
status: "approved"
version: "1.0.0"
owners: ["data-platform-team"]
created: "2026-12-06"
modified: "2026-12-06"
contract_types_used: ["data-schema", "domain-model"]
dependencies:
  specs: ["PRD-KOL-METRICS-SCRAPER-V1"]
---

# 1. Problem Context

Pada workbook `LDB_LRP_SK_11_26_CICAPLAST - VD.xlsx`, terdapat bukti masalah integrasi metrik yang sangat nyata:
1. **`Sheet44` memiliki dua blok tabel berdampingan (`D:I` dan `M:R`)** tanpa key tunggal, dan `Weekly Report` kolom `Q` (`Avg. Views`) melakukan `VLOOKUP(N3, Sheet44!D:I, 2, FALSE)` berbasis **exact string match URL**.
2. **`VLOOKUP` sering gagal atau menghasilkan angka berbeda** karena parameter query tracking TikTok/Instagram (`?_r=1&_t=ZS-...`, `?igsh=...`, `?stkn=...`, `?vrfl=...`) atau perbedaan protokol (`http://` vs `https://` vs tanpa skema) antara `Monitoring Brief NOV REG`, `Sheet43`, `Sheet44`, dan `Weekly Report`.
3. **`Monitoring Brief NOV REG` menyimpan dua grup metrik per KOL**: metrik awal `Utama` (kolom `AQ–AU`: `VIEWS`, `LIKE`, `COMMENT`, `SHARE`, `SAVE`) dan grup kedua `Insight` (kolom `BL–BP`: `VIEWS`, `LIKE`, `COMMENT`, `SHARE`, `SAVE`) yang ditarik dari sheet eksternal `cica nov!a1:AA250` menggunakan `VLOOKUP` atas username kolom `C` (bukan Link Post!). Akibatnya jika satu KOL punya username berbeda atau dua post di platform yang sama, `VLOOKUP` berisiko tertukar.

## 1.1 Target Users

- **Data Engineering & Analytics**: Memastikan setiap hasil scrape terpasang akurat ke `deliverable_id` tanpa error `VLOOKUP`.
- **Vendor Ops**: Melihat histori pertumbuhan metrik (*baseline snapshot* vs *latest snapshot*) dari waktu ke waktu.

## 1.2 Goals

- Menormalisasi setiap `Link Post` ke `canonical_post_url` (tanpa query string tracking) sebelum pencocokan data metrik.
- Menggantikan ketergantungan `VLOOKUP` username (`C15`) dengan `deliverable_id` foreign key yang deterministik.
- Menyimpan *time-series snapshots* metrik sehingga sistem dapat menyajikan `Actual Views` terbaru, `Baseline/Previous Snapshot Views`, dan `Avg. Views` secara akurat.

## 1.3 Non-Goals

- Tidak menjalankan HTTP scraping secara langsung (tanggung jawab `PRD-KOL-METRICS-SCRAPER-V1`).

---

# 2. System Architecture

<!-- architecture
  id: ARCH-SYNC-001
  type: flow
  title: Canonical URL Deduplication & Snapshot Promotion Pipeline
  supports_requirements: [REQ-SYNC-001, REQ-SYNC-002, REQ-SYNC-003]
-->

```mermaid
flowchart LR
    RAW["raw_metric_scrapes\n(Dirty URLs + Timestamps)"] --> CAN["URL Canonicalizer\nStrip ?_r, ?igsh, ?vrfl, ?stkn, ?mdxt"]
    CAN --> MATCH{"Match by\ncanonical_post_url"}
    MATCH -->|"Matched 1 deliverable_id"| HIST["Append deliverable_metric_snapshots\n(tagged: WEEKLY / FINAL / ADHOC)"]
    MATCH -->|"Unmatched"| ORPHAN["Quarantine Table\nunmatched_scrape_records"]
    HIST -->|"Monotonic / Latest Complete"| CUR["Update deliverable_current_metrics\n(Latest Views, Likes, Comment, Share, Save)"]
```

---

# 3. Requirements

## 3.1 Functional Requirements

<!-- requirement
  id: REQ-SYNC-001
  title: Match scrape records to deliverables using canonical post URL instead of mutable username
  priority: must
  category: functional
  rationale: Monitoring Brief men-VLOOKUP metrik lewat Username (C15) yang rawan tertukar saat akun Utama dan Mirroring berbeda, sedangkan Weekly Report men-VLOOKUP Link Post mentah yang gagal jika query parameter berbeda
  acceptance: |
    GIVEN raw scrape record dengan link_post mengandung query string "?_r=1&_t=ZS-9B8shYlonUg" atau "?vrfl=..."
    WHEN pipeline sinkronisasi mencocokkan record ke content_deliverables
    THEN sistem menstrip seluruh tracking query params untuk membentuk canonical_post_url dan mencocokkannya tepat ke 1 deliverable_id
-->

<!-- requirement
  id: REQ-SYNC-002
  title: Preserve historical metric snapshots and compute snapshot deltas
  priority: must
  category: functional
  rationale: Sheet44 dan Weekly Report vs Final Report membandingkan metrik dari dua waktu pengambilan berbeda (mis. dian.hapsa TikTok 279 views di Monitoring Brief vs 5.783 views di Final Report)
  acceptance: |
    GIVEN beberapa hasil scrape berstatus "complete" pada waktu berbeda untuk satu deliverable_id
    WHEN snapshot baru dipromosikan
    THEN sistem menyimpan seluruh riwayat di deliverable_metric_snapshots, memperbarui current_metrics dengan snapshot lengkap terbaru, dan memelihara delta pertumbuhan views antar snapshot
-->

<!-- requirement
  id: REQ-SYNC-003
  title: Quarantine unmatched or anomalous metric drops for manual review
  priority: must
  category: reliability
  rationale: Jika scraper mengembalikan 0 views untuk video yang sebelumnya memiliki ribuan views (contoh di Sheet44 baris 5, 8, 14 menunjukkan Actual Views = 0.0 pada IG embed yang gagal), angka 0 tidak boleh langsung menimpa angka valid
  acceptance: |
    GIVEN deliverable yang sudah memiliki actual_views > 0
    WHEN hasil scrape baru mengembalikan actual_views = 0 atau null atau URL tidak dikenali
    THEN sistem tidak menimpa current_metrics dengan 0 dan mencatat anomali ke sync_anomalies untuk ditinjau operator
-->

---

# 4. Data Contracts

<!-- contract
  id: CT-SYNC-001
  type: data-schema
  title: Metric Snapshots, Current Metrics & Sync Anomaly Tables
  stack_category: relational-database
  implements_requirements: [REQ-SYNC-001, REQ-SYNC-002, REQ-SYNC-003]
-->

```sql
CREATE TYPE snapshot_tag_enum AS ENUM ('WEEKLY_SNAPSHOT', 'FINAL_SNAPSHOT', 'ADHOC_SYNC');

CREATE TABLE deliverable_metric_snapshots (
    id UUID PRIMARY KEY,
    deliverable_id UUID NOT NULL REFERENCES content_deliverables(id),
    raw_scrape_id UUID NOT NULL REFERENCES raw_metric_scrapes(id),
    snapshot_tag snapshot_tag_enum NOT NULL DEFAULT 'ADHOC_SYNC',
    captured_at TIMESTAMPTZ NOT NULL,
    followers INTEGER,
    actual_views BIGINT NOT NULL CHECK (actual_views >= 0),
    likes BIGINT,
    comments BIGINT NOT NULL DEFAULT 0,
    shares BIGINT NOT NULL DEFAULT 0,
    saves BIGINT,
    total_engagement BIGINT GENERATED ALWAYS AS (
        COALESCE(likes, 0) + comments + shares + COALESCE(saves, 0)
    ) STORED
);

CREATE TABLE deliverable_current_metrics (
    deliverable_id UUID PRIMARY KEY REFERENCES content_deliverables(id),
    latest_snapshot_id UUID NOT NULL REFERENCES deliverable_metric_snapshots(id),
    previous_snapshot_views BIGINT,
    actual_views BIGINT NOT NULL,
    likes BIGINT,
    comments BIGINT NOT NULL,
    shares BIGINT NOT NULL,
    saves BIGINT,
    total_engagement BIGINT NOT NULL,
    last_synced_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE sync_anomalies (
    id UUID PRIMARY KEY,
    raw_scrape_id UUID NOT NULL REFERENCES raw_metric_scrapes(id),
    reason VARCHAR(80) NOT NULL, -- e.g. 'ZERO_VIEW_REGRESSION', 'UNMATCHED_CANONICAL_URL'
    details JSONB NOT NULL,
    resolved BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

<!-- contract
  id: CT-SYNC-002
  type: domain-model
  title: Monotonic Regression Guard & URL Canonicalization Policy
  stack_category: application-code
  implements_requirements: [REQ-SYNC-001, REQ-SYNC-003]
-->

```typescript
export function shouldPromoteSnapshot(
  currentViews: number | null,
  incomingViews: number | null,
): { promote: boolean; anomalyReason?: 'ZERO_VIEW_REGRESSION' } {
  if (incomingViews === null) return { promote: false };
  if (currentViews !== null && currentViews > 0 && incomingViews === 0) {
    return { promote: false, anomalyReason: 'ZERO_VIEW_REGRESSION' };
  }
  return { promote: true };
}
```

---

# 5. Acceptance Tests

<!-- test
  id: TC-SYNC-001
  type: acceptance-test
  title: Match scrape URLs despite differing query parameters
  verifies_requirements: [REQ-SYNC-001]
-->

```gherkin
Scenario: Match IG Reel scrape with ?vrfl query param to deliverable registered with ?rpxt param
  Given content_deliverables contains "https://www.instagram.com/reel/DfWK6UisyUH/"
  When a scrape arrives with link_post "https://www.instagram.com/reel/DfWK6UisyUH/?mdxt=M2twZ3hzb25lb2M4" and actual_views 47300
  Then the sync worker matches the canonical URL to that exact deliverable_id
  And updates deliverable_current_metrics.actual_views to 47300
```

<!-- test
  id: TC-SYNC-002
  type: acceptance-test
  title: Preserve prior valid views when Apify returns 0 views for an active post
  verifies_requirements: [REQ-SYNC-002, REQ-SYNC-003]
-->

```gherkin
Scenario: Guard against zero-view overwrite on transient Instagram scrape failure
  Given deliverable "DfpFDNjz7Eh" currently has actual_views = 18164
  When a new scrape arrives with actual_views = 0
  Then deliverable_current_metrics.actual_views remains 18164
  And a sync_anomalies record is created with reason "ZERO_VIEW_REGRESSION"
```

---

# 6. Out of Scope

- Perhitungan `CPV` / `CPE` / `Achievement %` tingkat kampanye (`PRD-KOL-FINAL-REPORT-V1`).
- Rekonsiliasi status `done submit weekly` (`PRD-KOL-WEEKLY-REPORT-V1`).

---

# 7. Open Questions

- Pada kasus `Likes` tersembunyi di tengah kampanye (*hidden likes* setelah sebelumnya sempat terlihat), apakah `likes` harus mempertahankan nilai snapshot terakhir sebelum disembunyikan atau diset `null`?
