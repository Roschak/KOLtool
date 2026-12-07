---
$schema: "https://raw.githubusercontent.com/irahardianto/awesome-agv/main/.agents/skills/structured-spec/spec-schema.json"
spec_id: "PRD-KOL-DUAL-POST-YC-V1"
title: "Dual-Deliverable Publishing Tracker & Yellow Cart Compliance"
doc_type: "prd"
status: "approved"
version: "1.0.0"
owners: ["product-kol-ops"]
created: "2026-12-06"
modified: "2026-12-06"
contract_types_used: ["data-schema", "domain-model", "api-contract"]
dependencies:
  specs: ["PRD-KOL-DRAFT-REVISION-V1"]
---

# 1. Problem Context

Ketika draft berstatus `Ready To Post`, KOL mempublikasikan dua konten terpisah:
1. **Post Utama** (`Monitoring Brief NOV REG` kolom `AO–AW`): `Posting Date` (`AO`), `Link Post Utama` (`AP`), `YC UTAMA` (`AW`).
2. **Post Mirroring** (`Monitoring Brief NOV REG` kolom `AX–BB`): `Platform Mirroring` (`AX`), `Posting Date` (`AY`), `Link Post Mirorring` (`AZ`), `YC MIRRORING` (`BB`).

Pada `Final Report` dan `Weekly Report`, sistem spreadsheet menurunkan kolom `Deliverable` (`TikTok` vs `IG Reels`) dan `Platform` (`TikTok` vs `Instagram`) menggunakan `ARRAYFORMULA(REGEXMATCH(LOWER(N3:N402), "tiktok")...)`. Namun ditemukan beberapa anomali di data aktual:
- Link Instagram terkadang tidak diawali `https://` (misal: `instagram.com/reel/DgRMKOJhwZG/...`), atau berupa `/p/...` alih-alih `/reel/...`.
- Nilai Yellow Cart berbeda antara `Monitoring Brief` (`YC` / `NO`) dan `Final Report` (`YES` / `NO`), bahkan di `Weekly Report` bercampur (`NO`: 338, `YES`: 36, `YC`: 2).

## 1.1 Target Users

- **Vendor PIC (`DREAM`)**: Menginput atau memvalidasi tanggal tayang dan URL posting utama + mirroring beserta status Yellow Cart.
- **Planner / Client**: Memastikan kepatuhan tanggal tayang sesuai fase dan rasio konten bertautan Yellow Cart (TikTok Shop / affiliate basket).

## 1.2 Goals

- Memvalidasi dan menormalisasi URL posting TikTok & Instagram untuk deliverable `Utama` dan `Mirroring`, serta mendeteksi `Platform` dan `Deliverable` secara otomatis.
- Menstandardisasi flag Yellow Cart menjadi boolean/enum kanonik (`YC` / `NO` dengan ekspor `YES`/`NO` konsisten di report).
- Memperbarui `production_status` ke `Posted` secara otomatis ketika minimal post utama (atau kedua post sesuai konfigurasi kampanye) telah terpublikasi.

## 1.3 Non-Goals

- Tidak memverifikasi lisensi musik CML atau validitas kode Spark Ads (`PRD-KOL-CML-BOOST-V1`).
- Tidak mengambil jumlah views/likes/comments (`PRD-KOL-METRICS-SCRAPER-V1`).

---

# 2. System Architecture

<!-- architecture
  id: ARCH-POST-001
  type: flow
  title: Dual-Post URL Parsing, Platform Detection & Yellow Cart Normalization
  supports_requirements: [REQ-POST-001, REQ-POST-002, REQ-POST-003]
-->

```mermaid
flowchart LR
    IN["Vendor Submits Post\n(Utama & Mirroring URL + Posting Date + YC)"] --> PARSE["URL Parser\nNormalize https:// & Strip Tracking"]
    PARSE --> DET["Platform & Deliverable Detector\ntiktok.com -> TikTok / TikTok\ninstagram.com/reel -> Instagram / IG Reels\ninstagram.com/p -> Instagram / Post"]
    DET --> YC["YC Flag Mapper\nYC / YES -> true\nNO -> false"]
    YC --> DB[("content_deliverables")]
    DB -->|"Utama & Mirroring Posted"| STAT["Update campaign_kols.production_status = Posted"]
```

---

# 3. Requirements

## 3.1 Functional Requirements

<!-- requirement
  id: REQ-POST-001
  title: Require Ready To Post gate and parse dual-deliverable URLs automatically
  priority: must
  category: functional
  rationale: Final Report dan Weekly Report menurunkan Deliverable dan Platform langsung dari Link Post lewat REGEXMATCH; URL tanpa https:// atau salah platform menyebabkan data mismatch
  acceptance: |
    GIVEN KOL dengan production_status "Ready To Post"
    WHEN Vendor menginput link_post dan posting_date untuk deliverable Utama atau Mirroring
    THEN sistem memvalidasi domain URL cocok dengan platform deliverable, mendeteksi deliverable_type (TikTok, IG Reels, atau IG Post), dan mencegah duplikasi link_post antar deliverable
-->

<!-- requirement
  id: REQ-POST-002
  title: Standardize Yellow Cart (YC) status across Monitoring and Reporting views
  priority: must
  category: functional
  rationale: Workbook menggunakan "YC"/"NO" di Monitoring Brief namun "YES"/"NO" di Final Report dan tercampur ("YC"/"YES"/"NO") di Weekly Report
  acceptance: |
    GIVEN input status Yellow Cart dari Vendor atau import spreadsheet ("YC", "YES", atau "NO")
    WHEN data disimpan ke content_deliverables
    THEN sistem menyimpannya sebagai boolean has_yellow_cart dan mengekspor label kanonik ("YC" pada Monitoring Brief, "YES"/"NO" pada Weekly/Final Report)
-->

<!-- requirement
  id: REQ-POST-003
  title: Auto-transition production_status to Posted upon publishing
  priority: must
  category: functional
  rationale: Di sheet Monitoring Brief, seluruh 200 KOL yang telah mengisi Link Post Utama dan Mirroring berstatus AN = "Posted"
  acceptance: |
    GIVEN KOL berstatus "Ready To Post"
    WHEN link_post dan posting_date untuk deliverable Utama dan Mirroring terisi valid
    THEN production_status otomatis berubah menjadi "Posted"
-->

---

# 4. Data Contracts & API Contracts

<!-- contract
  id: CT-POST-001
  type: domain-model
  title: Post URL Classifier & Yellow Cart Normalizer
  stack_category: application-code
  implements_requirements: [REQ-POST-001, REQ-POST-002]
-->

```typescript
export type DetectedPlatform = 'TikTok' | 'Instagram';
export type DetectedDeliverable = 'TikTok' | 'IG Reels' | 'Post';

export interface ParsedPostMetadata {
  canonicalUrl: string;
  platform: DetectedPlatform;
  deliverable: DetectedDeliverable;
  externalPostId: string;
}

export function parseDeliverablePostUrl(rawUrl: string): ParsedPostMetadata {
  const withScheme = /^https?:\/\//i.test(rawUrl.trim()) ? rawUrl.trim() : `https://${rawUrl.trim()}`;
  const url = new URL(withScheme);
  const host = url.hostname.toLowerCase();

  if (host.includes('tiktok.com')) {
    const match = url.pathname.match(/\/video\/(\d+)/);
    if (!match) throw new Error('Invalid TikTok video URL: missing /video/{id}');
    return {
      canonicalUrl: `https://www.tiktok.com${url.pathname}`,
      platform: 'TikTok',
      deliverable: 'TikTok',
      externalPostId: match[1],
    };
  }

  if (host.includes('instagram.com')) {
    const reelMatch = url.pathname.match(/\/reel\/([A-Za-z0-9_-]+)/);
    if (reelMatch) {
      return {
        canonicalUrl: `https://www.instagram.com/reel/${reelMatch[1]}/`,
        platform: 'Instagram',
        deliverable: 'IG Reels',
        externalPostId: reelMatch[1],
      };
    }
    const postMatch = url.pathname.match(/\/p\/([A-Za-z0-9_-]+)/);
    if (postMatch) {
      return {
        canonicalUrl: `https://www.instagram.com/p/${postMatch[1]}/`,
        platform: 'Instagram',
        deliverable: 'Post',
        externalPostId: postMatch[1],
      };
    }
    throw new Error('Invalid Instagram post URL: expected /reel/{code} or /p/{code}');
  }

  throw new Error(`Unsupported post domain: ${host}`);
}

export function normalizeYellowCartFlag(raw: string | boolean): boolean {
  if (typeof raw === 'boolean') return raw;
  const val = raw.trim().toUpperCase();
  if (val === 'YC' || val === 'YES' || val === 'TRUE') return true;
  if (val === 'NO' || val === 'FALSE') return false;
  throw new Error(`Invalid Yellow Cart value: ${raw}`);
}
```

<!-- contract
  id: CT-POST-002
  type: data-schema
  title: Publishing Columns & Constraints on Content Deliverables
  stack_category: relational-database
  implements_requirements: [REQ-POST-001, REQ-POST-002, REQ-POST-003]
-->

```sql
ALTER TABLE content_deliverables
    ADD COLUMN IF NOT EXISTS canonical_post_url TEXT,
    ADD COLUMN IF NOT EXISTS external_post_id VARCHAR(80),
    ADD COLUMN IF NOT EXISTS deliverable_label VARCHAR(20) CHECK (deliverable_label IN ('TikTok', 'IG Reels', 'Post')),
    ADD COLUMN IF NOT EXISTS has_yellow_cart BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS published_recorded_at TIMESTAMPTZ;

CREATE UNIQUE INDEX IF NOT EXISTS uq_deliverable_canonical_url
    ON content_deliverables (canonical_post_url)
    WHERE canonical_post_url IS NOT NULL;
```

---

# 5. Acceptance Tests

<!-- test
  id: TC-POST-001
  type: acceptance-test
  title: Auto-detect TikTok and IG Reels from post URLs including schemeless URLs
  verifies_requirements: [REQ-POST-001]
-->

```gherkin
Scenario: Normalize schemeless Instagram Reel URL and classify deliverable
  Given KOL "aurelliawinataa" has production_status "Ready To Post"
  When Vendor submits mirroring post URL "instagram.com/reel/DgRMKOJhwZG/?fqnt=Ymc2ZjVvZHNnZXpx"
  Then canonical_post_url is stored as "https://www.instagram.com/reel/DgRMKOJhwZG/"
  And platform is "Instagram" and deliverable_label is "IG Reels"
```

<!-- test
  id: TC-POST-002
  type: acceptance-test
  title: Normalize YC/YES/NO and transition KOL to Posted once both deliverables live
  verifies_requirements: [REQ-POST-002, REQ-POST-003]
-->

```gherkin
Scenario: Dual-post submission completes publishing workflow
  Given KOL "dian.hapsa" has Utama deliverable on TikTok and Mirroring on IG Reels
  When Vendor submits Utama post with YC="YC" and Mirroring post with YC="NO"
  Then Utama has_yellow_cart is true and Mirroring has_yellow_cart is false
  And campaign_kols.production_status transitions from "Ready To Post" to "Posted"
```

---

# 6. Out of Scope

- Verifikasi status iklan komersial musik (CML) dan `CODEBOOST` (`PRD-KOL-CML-BOOST-V1`).
- Penarikan views/likes dari TikTok atau Apify (`PRD-KOL-METRICS-SCRAPER-V1`).

---

# 7. Open Questions

- Apakah pada deliverable `Mirroring` (misalnya Instagram Reels) status `Posted` harus menunggu kedua post tayang atau langsung berubah saat `Utama` tayang (`Posting Date` utama vs mirroring bisa berbeda hari, contoh `anggiajeng` TikTok `16 Nov` vs IG `18 Nov`)?
