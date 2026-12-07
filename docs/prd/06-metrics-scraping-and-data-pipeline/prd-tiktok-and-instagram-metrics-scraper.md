---
$schema: "https://raw.githubusercontent.com/irahardianto/awesome-agv/main/.agents/skills/structured-spec/spec-schema.json"
spec_id: "PRD-KOL-METRICS-SCRAPER-V1"
title: "Automated Social Metrics Scraper (TikTok Rehydration & Instagram Embed/Apify)"
doc_type: "prd"
status: "approved"
version: "1.0.0"
owners: ["data-platform-team", "engineering-platform"]
created: "2026-12-06"
modified: "2026-12-06"
contract_types_used: ["data-schema", "api-contract", "operational"]
dependencies:
  specs: ["PRD-KOL-DUAL-POST-YC-V1"]
  external_systems:
    - name: "TikTok Web Video Detail"
      interface: "HTML __UNIVERSAL_DATA_FOR_REHYDRATION__.__DEFAULT_SCOPE__.webapp.video-detail.itemInfo.itemStruct"
      ownership: "third-party"
    - name: "Instagram Public Embed + Apify Scraper"
      interface: "Instagram public embed page + Apify Actor API"
      ownership: "third-party"
    - name: "External Scraper Sync Sheet (cica nov)"
      interface: "Google Sheets IMPORTRANGE (1DY4ArBLMbJQ9NF6nydWIDTkgvlbBbHkJIq3jK0Z5OHA, cica nov!a1:AA250)"
      ownership: "internal"
risk_assessment:
  - risk: "Instagram public embed tidak mengekspos views, shares, saves, atau followers, serta beberapa post menyembunyikan jumlah likes"
    severity: "medium"
    mitigation: "Menggunakan Apify sebagai sumber views/shares Instagram dan mencatat disclaimer eksplisit di kolom Remarks & Metric Source seperti di Sheet43/Check DREAM"
    owner: "data-platform-team"
  - risk: "Kebijakan dan pembatasan META yang sangat ketat menyebabkan penarikan metrik performa Instagram melalui Apify (meskipun sudah menggunakan official app IG) terkadang tetap gagal atau tidak lengkap"
    severity: "high"
    mitigation: "Menandai hasil scrape yang terblokir/tidak lengkap sebagai partial atau failed dengan keterangan eksplisit di Remarks, serta menyediakan fallback input manual atau retry terjadwal"
    owner: "data-platform-team"
---

# 1. Problem Context

Bukti nyata pada sheet `Sheet43` dan `Check DREAM` menunjukkan bahwa sistem pelaporan saat ini sudah mengandalkan otomasi scraping dengan struktur skema dan sumber metrik yang sangat spesifik:
- Kolom standar hasil scraping (`Sheet43` & `Check DREAM` cols `A–N`):
  `KOL Name`, `Followers`, `Deliverable` (`Video` | `Reels` | `Post`), `Platform` (`TikTok` | `Instagram`), `Link Post`, `Actual Views`, `Likes`, `Comment`, `Share`, `Save`, `Remarks`, `Last Updated` (ISO-8601 UTC, mis. `2026-11-09T05:15:47.511Z`), `Status` (`complete`), `Metric Source`.
- **Sumber Metrik TikTok**: `__UNIVERSAL_DATA_FOR_REHYDRATION__.__DEFAULT_SCOPE__.webapp.video-detail.itemInfo.itemStruct` — menghasilkan `Followers`, `Actual Views`, `Likes`, `Comment`, `Share`, dan `Save` secara utuh.
- **Sumber Metrik Instagram**: `Instagram public embed page` atau `Instagram public embed page; views from Apify` — di mana public embed tidak memverifikasi `views`, `shares`, `saves`, atau `followers` (sehingga `Followers` dan `Save` dapat bernilai null), dan apabila pemilik akun menyembunyikan like count, sistem mencatat `"The like count appears to be hidden on this post."` di `Remarks`. **Kendala operasional saat ini**: meskipun sudah menggunakan Apify (termasuk sebagai official app dari IG), penarikan metrik performa konten Instagram terkadang tetap gagal atau tidak ketarik karena kebijakan dan pembatasan META yang sangat ketat.

Saat ini hasil scrape masih ditempel ke `Sheet43` / `Check DREAM` / workbook eksternal `cica nov` (`1DY4ArBLMbJQ9NF6nydWIDTkgvlbBbHkJIq3jK0Z5OHA`) lalu di-`VLOOKUP`. Pipeline scraping terintegrasi harus menggantikan alur manual tersebut dengan keandalan dan lineage yang terukur.

## 1.1 Target Users

- **Data Ops / Vendor Reporting Team**: Menjalankan batch scraping harian/mingguan atas seluruh post berstatus `Posted` tanpa copy-paste URL manual.
- **Account / Client Lead**: Memeriksa keabsahan sumber angka metrik (`Metric Source` & `Remarks`) per post.

## 1.2 Goals

- Mengotomatisasi ekstraksi metrik TikTok (`itemStruct`) dan Instagram (`Embed` + `Apify`) untuk seluruh deliverable berstatus `Posted`.
- Menjaga transparansi *data lineage* dengan menyimpan `metric_source`, `remarks`, `scrape_status`, dan `last_updated_utc` di setiap hasil ekstraksi.
- Menangani kasus *hidden likes*, video dihapus/privat, dan rate-limit dengan retry terstruktur.

## 1.3 Non-Goals

- Tidak mengambil data iklan berbayar (`Boosted Views` / `Clicks`) yang berasal dari Ads Manager atau `Traackr` (`PRD-KOL-FINAL-REPORT-V1`).
- Tidak melakukan deduplikasi atau komparasi antar-snapshot (`PRD-KOL-METRICS-SYNC-V1`).

---

# 2. System Architecture

<!-- architecture
  id: ARCH-SCRAPE-001
  type: c4-container
  title: Dual-Platform Social Metrics Scraping Pipeline
  supports_requirements: [REQ-SCRAPE-001, REQ-SCRAPE-002, REQ-SCRAPE-003]
-->

```mermaid
flowchart LR
    SCHED["Batch Scheduler / Manual Trigger"] --> QUEUE["Scrape Job Queue\n(Posted Deliverables)"]
    QUEUE -->|"Platform = TikTok"| TT["TikTok Rehydration Extractor\n(__UNIVERSAL_DATA_FOR_REHYDRATION__.itemStruct)"]
    QUEUE -->|"Platform = Instagram"| IG["Instagram Hybrid Extractor\n(Public Embed + Apify Actor)"]
    TT --> NORM["Metric Normalizer\n& Hidden-Like Handler"]
    IG --> NORM
    NORM --> STORE[("raw_metric_scrapes\n(14-Col Lineage Schema)")]
```

---

# 3. Requirements

## 3.1 Functional Requirements

<!-- requirement
  id: REQ-SCRAPE-001
  title: Extract full TikTok engagement metrics from video-detail itemStruct
  priority: must
  category: functional
  rationale: Sheet43 dan Check DREAM mencatat Metric Source resmi TikTok berasal dari __UNIVERSAL_DATA_FOR_REHYDRATION__.__DEFAULT_SCOPE__.webapp.video-detail.itemInfo.itemStruct
  acceptance: |
    GIVEN deliverable TikTok berstatus Posted dengan Link Post valid
    WHEN TikTok scraper mengeksekusi ekstraksi
    THEN sistem mengekstrak Followers, Actual Views, Likes, Comment, Share, dan Save, mengisi metric_source = "__UNIVERSAL_DATA_FOR_REHYDRATION__.__DEFAULT_SCOPE__.webapp.video-detail.itemInfo.itemStruct", dan status = "complete"
-->

<!-- requirement
  id: REQ-SCRAPE-002
  title: Extract Instagram Reels/Post metrics via Public Embed and Apify fallback with explicit remarks
  priority: must
  category: functional
  rationale: Public Instagram embed tidak mengekspos views, shares, saves, atau followers dan dapat menyembunyikan likes; Sheet43/Check DREAM mewajibkan transparansi lineage via Remarks dan Metric Source
  acceptance: |
    GIVEN deliverable Instagram Reels atau Post
    WHEN Instagram scraper memproses public embed dan Apify actor
    THEN sistem menyimpan Actual Views dan Share dari Apify, Likes dan Comment dari embed/Apify, membiarkan Save/Followers nullable jika tidak tersedia, mencatat disclaimer standar di Remarks (termasuk deteksi hidden like count), dan mengisi metric_source = "Instagram public embed page; views from Apify"
-->

<!-- requirement
  id: REQ-SCRAPE-003
  title: Record scrape execution status, UTC timestamp, and failure states
  priority: must
  category: reliability
  rationale: Batch scraping terhadap ratusan URL rawan post terhapus, private account, atau timeout; error parsial tidak boleh menghentikan seluruh batch
  acceptance: |
    GIVEN batch job scraping berisi N deliverable URLs
    WHEN satu URL gagal diambil (mis. post deleted atau timeout setelah retry)
    THEN URL tersebut ditandai status "failed" atau "unavailable" dengan pesan error di Remarks, sementara sisa N-1 URL tetap diproses dan disimpan dengan last_updated_utc ISO-8601
-->

## 3.2 Operational & Performance Requirements

<!-- requirement
  id: REQ-SCRAPE-004
  title: Guarantee batch scraping SLA for 400 campaign deliverables
  priority: must
  category: performance
  rationale: Laporan mingguan (Weekly Report) dan Final Report membutuhkan pembaruan angka 400 post dalam satu jendela eksekusi yang terukur
  acceptance: |
    GIVEN 400 URL deliverable dalam satu kampanye
    WHEN batch scraper dijalankan
    THEN minimal 95% URL yang masih publik berstatus "complete" dalam waktu di bawah 15 menit
-->

---

# 4. Data Contracts & Operational SLO

<!-- contract
  id: CT-SCRAPE-001
  type: data-schema
  title: Raw Social Metric Scrapes Table (Matching Sheet43 & Check DREAM)
  stack_category: relational-database
  implements_requirements: [REQ-SCRAPE-001, REQ-SCRAPE-002, REQ-SCRAPE-003]
-->

```sql
CREATE TYPE scrape_status_enum AS ENUM ('pending', 'complete', 'partial', 'unavailable', 'failed');

CREATE TABLE raw_metric_scrapes (
    id UUID PRIMARY KEY,
    scrape_batch_id UUID NOT NULL,
    deliverable_id UUID NOT NULL REFERENCES content_deliverables(id),
    kol_name VARCHAR(100) NOT NULL,
    followers INTEGER,                      -- nullable for IG embed
    deliverable_type VARCHAR(20) NOT NULL CHECK (deliverable_type IN ('Video', 'Reels', 'Post')),
    platform VARCHAR(20) NOT NULL CHECK (platform IN ('TikTok', 'Instagram')),
    link_post TEXT NOT NULL,
    actual_views BIGINT,
    likes BIGINT,                           -- nullable when hidden on IG
    comments BIGINT,
    shares BIGINT,
    saves BIGINT,                           -- nullable for IG embed
    remarks TEXT,
    last_updated_utc TIMESTAMPTZ NOT NULL,
    status scrape_status_enum NOT NULL,
    metric_source TEXT NOT NULL
);

CREATE INDEX idx_raw_scrapes_deliverable_time
    ON raw_metric_scrapes (deliverable_id, last_updated_utc DESC);
```

<!-- contract
  id: CT-SCRAPE-002
  type: api-contract
  title: Trigger Batch Scrape & Fetch Scrape Job Status API
  stack_category: application-code
  implements_requirements: [REQ-SCRAPE-001, REQ-SCRAPE-002, REQ-SCRAPE-003]
-->

```yaml
openapi: 3.1.0
info:
  title: Social Metrics Scraper API
  version: 1.0.0
paths:
  /api/v1/campaigns/{campaignId}/scrapes:
    post:
      summary: Enqueue scraping job for all Posted deliverables (or filtered subset)
      requestBody:
        required: false
        content:
          application/json:
            schema:
              type: object
              properties:
                platforms: { type: array, items: { type: string, enum: [TikTok, Instagram] } }
                deliverableIds: { type: array, items: { type: string, format: uuid } }
      responses:
        "202":
          description: Batch scrape job accepted
```

<!-- slo
  id: SLO-SCRAPE-001
  title: 400-deliverable batch scrape completion time & success rate
  target: ">= 95% public URLs complete within 15 minutes per batch"
  measurement: Batch job duration and complete/(complete+failed) ratio in raw_metric_scrapes
  alert_threshold: success_rate < 90% OR batch_duration > 20m
  constrains_requirements: [REQ-SCRAPE-004]
-->

---

# 5. Acceptance Tests

<!-- test
  id: TC-SCRAPE-001
  type: integration-test
  title: Scrape TikTok post via itemStruct and persist full metrics
  verifies_requirements: [REQ-SCRAPE-001]
-->

```gherkin
Scenario: Extract complete TikTok metrics using rehydration itemStruct
  Given a Posted TikTok deliverable "https://www.tiktok.com/@_aaakiraaa/video/7703935332617620754"
  When the TikTok scraper executes for this deliverable
  Then raw_metric_scrapes stores followers, actual_views, likes, comments, shares, and saves as non-null integers
  And metric_source equals "__UNIVERSAL_DATA_FOR_REHYDRATION__.__DEFAULT_SCOPE__.webapp.video-detail.itemInfo.itemStruct"
  And status equals "complete"
```

<!-- test
  id: TC-SCRAPE-002
  type: integration-test
  title: Scrape Instagram Reel with hidden likes and Apify views
  verifies_requirements: [REQ-SCRAPE-002, REQ-SCRAPE-003]
-->

```gherkin
Scenario: Handle hidden Instagram like count and Apify view sourcing
  Given a Posted Instagram Reel "https://www.instagram.com/reel/DfQ4aYWhBfn/" whose like count is hidden
  When the Instagram hybrid scraper runs
  Then actual_views and shares are populated from Apify
  And likes and saves are stored as null
  And remarks contains "The public Instagram embed does not verify views, shares, saves or followers. The like count appears to be hidden on this post. Views and shares were collected through Apify."
  And metric_source equals "Instagram public embed page; views from Apify"
```

<!-- test
  id: TC-SCRAPE-003
  type: integration-test
  title: Isolate single-URL failure within a 400-deliverable batch
  verifies_requirements: [REQ-SCRAPE-003, REQ-SCRAPE-004]
-->

```gherkin
Scenario: Batch scrape continues when an individual post is deleted
  Given a scrape batch containing 10 URLs where 1 URL returns HTTP 404 (post deleted)
  When the batch finishes
  Then 9 records have status "complete"
  And the deleted post record has status "unavailable" with error details in remarks
```

---

# 6. Out of Scope

- Bypass CAPTCHA atau autentikasi akun pribadi KOL untuk mengakses Instagram Insights privat (hanya data publik embed + Apify).
- Kalkulasi KPI kampanye seperti CPV dan CPE (`PRD-KOL-FINAL-REPORT-V1`).

---

# 7. Open Questions

- Apakah jadwal *cron* scraping otomatis perlu dijalankan harian (mis. pukul 05:00 UTC seperti pola timestamp di `Sheet43` & `Check DREAM`: `05:02Z` / `05:15Z`) atau mingguan menjelang cut-off `Weekly Report`?
