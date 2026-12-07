---
$schema: "https://raw.githubusercontent.com/irahardianto/awesome-agv/main/.agents/skills/structured-spec/spec-schema.json"
spec_id: "PRD-KOL-CONTENT-QC-V1"
title: "Structured Content QC Checklist, Pronunciation & Brand Safety Rules"
doc_type: "prd"
status: "approved"
version: "1.0.0"
owners: ["product-kol-ops"]
created: "2026-12-06"
modified: "2026-12-06"
contract_types_used: ["data-schema", "domain-model"]
dependencies:
  specs: ["PRD-KOL-DRAFT-REVISION-V1"]
---

# 1. Problem Context

Analisis terhadap ratusan catatan revisi nyata di kolom `Feedback Dream` (`Z`, `AC`, `AF`, `AH`, `AJ`, `AL`) pada sheet `Monitoring Brief NOV REG` dan `Detail751-RECA` mengungkap pola kesalahan konten KOL yang sangat spesifik dan berulang:
1. **Kesalahan pelafalan (*pronunciation*) merek & bahan aktif**:
   - `cicaplast` = `sikaplas`
   - `microbiome` = `maykro-bayom` (bukan `bayem`)
   - `madecassoside` = `made-ka-so-said` (bukan `medka`)
   - `baume b5+` = `baum-bi-faiv-ples` / `bom-bi-faiv-ples`
   - `panthenol` = `pan-te-nol`
   - `tribioma` (bukan `trio`)
   - `dupe` = `dup`
   - `now` = `naw`
   - `threads` = `treds` (bukan `trids`)
2. **Kesalahan penulisan teks / typo pada video**: `"posay"` (bukan `poshay`), `"La Roche-Posay"` (bukan `roche` kurang `h`), `"tight"` (bukan `thight` atau kurang `t`), `"moisture"` (bukan `moisturizer`), `"hero"` (bukan `hiro`), `"baume b5+"` (angka `5` tertinggal), `"moist"`, tanda petik `"` yang tidak perlu, atau teks melengkung (wajib horizontal).
3. **Kesalahan visual & produk**: produk terbalik (`mirror product` di detik tertentu), merek kompetitor terlihat (wajib `blur cushion atau ganti footagenya`), atau penggunaan *speedup/slowmo* terlarang (`all footage harus normal 1x jangan di speedup atau slowmo`).
4. **Kepatuhan teks wajib & subtitle**: matikan `autotext/subtitle` bawaan aplikasi, wajib pasang mandatory text (`BEFORE: Dry • Tight • Uncomfortable`, `AFTER: Calm • Moist • Comfortable`, `Aman untuk bayi usia 3 bulan` sesuai brief, CTA `get yours now at La Roche-Posay official store!`), durasi teks tidak boleh menumpuk (*overlapping*).
5. **Keamanan & regulasi iklan**: dilarang menampilkan footage anak/bayi (`ganti footage yg ada anak gaboleh ada ya kaka`, `ganti footage yg ada baby`), audio bebas noise/VO double (`mute all footage/cancel noise vo`), dan wajib musik CML dengan volume rendah agar tidak bertabrakan dengan VO.

Selama ini, reviewer mengetik catatan revisi secara bebas di sel teks, tanpa checklist terstruktur maupun format timestamp standar (`MM.SS`, misal `0.39`, `1.12`).

## 1.1 Target Users

- **QC Reviewer (`DREAM` & `GOAT`)**: Melakukan inspeksi video draft menggunakan daftar periksa standar dengan *quick-insert timestamp* dan kode pelanggaran.
- **Vendor PIC (`FITA`, `RECA`, `MNJ`)**: Mengirimkan poin revisi yang jelas dan terstruktur kepada KOL agar putaran revisi tidak berulang 3–6 kali.

## 1.2 Goals

- Mengubah catatan QC bebas menjadi **checklist terstruktur 6 kategori** (Pronunciation, On-Screen Text/Typo, Visual/Mirror/Competitor, Mandatory Claims, Brand Safety/Child Guardrail, Audio/CML).
- Memastikan setiap item feedback yang ditolak wajib menyertakan timestamp video (`mm:ss` / `0.39`) atau penanda `all footage` serta instruksi perbaikan yang dapat langsung dikirim ke KOL.

## 1.3 Non-Goals

- Tidak mewajibkan pengenalan suara/video AI (*speech-to-text* / *computer vision*) pada v1; seluruh pengecekan tetap diverifikasi oleh reviewer manusia melalui UI checklist (AI pre-check dapat ditambahkan kemudian).

---

# 2. System Architecture

<!-- architecture
  id: ARCH-QC-001
  type: flow
  title: Structured QC Checklist & Feedback Generation Flow
  supports_requirements: [REQ-QC-001, REQ-QC-002]
-->

```mermaid
flowchart TD
    V["KOL Draft Video\n(Google Drive Link)"] --> REV["Reviewer Opens QC Panel"]
    REV --> CHK["6-Category QC Checklist\n1. Pronunciation Guide\n2. Text & Typo\n3. Visual & Mirroring\n4. Mandatory Copy\n5. Brand Safety (No Baby/Child)\n6. Audio & CML"]
    CHK -->|"All Items Pass"| OK["Verdict: APPROVED_OK\nNotes: 'ok'"]
    CHK -->|"Any Item Fails"| FAIL["Attach Timestamp (e.g. 0.39)\n+ Standard Remediation Snippet"]
    FAIL --> REV_OUT["Verdict: REVISION_REQUIRED\nFormatted Bullet List for KOL"]
```

---

# 3. Requirements

## 3.1 Functional Requirements

<!-- requirement
  id: REQ-QC-001
  title: Provide campaign-configurable structured QC checklist covering all 6 compliance domains
  priority: must
  category: functional
  rationale: Data historis Cicaplast menunjukkan 6 kelompok defect berulang yang menyebabkan hingga 6 kali revisi jika tidak diperiksa secara sistematis sejak Draft 0
  acceptance: |
    GIVEN sebuah draft_submission yang sedang direview
    WHEN Reviewer membuka QC Form
    THEN sistem menampilkan checklist terstruktur untuk Pronunciation, Text/Typo, Visual/Mirror/Competitor, Mandatory Copy/CTA, Brand Safety (No Child/Baby Footage), dan Audio/CML
-->

<!-- requirement
  id: REQ-QC-002
  title: Bind timestamped violation items and pronunciation dictionary to revision feedback
  priority: must
  category: functional
  rationale: Reviewer membutuhkan format konsisten seperti "-0.39 madeka-so-said not medka" atau "-ganti footage yg ada anak 0.07-0.17" agar KOL langsung paham titik perbaikannya
  acceptance: |
    GIVEN reviewer menandai satu atau lebih item QC sebagai FAIL
    WHEN reviewer menyimpan hasil QC
    THEN setiap item FAIL wajib memiliki timecode (atau scope "all_video") serta saran perbaikan, dan sistem menghasilkan ringkasan bullet list untuk dikirim ke KOL
-->

<!-- requirement
  id: REQ-QC-003
  title: Enforce zero-tolerance Brand Safety guardrails before Ready To Post
  priority: must-not
  category: compliance
  rationale: Catatan revisi aktual secara tegas melarang footage bayi/anak ("ganti footage yg ada anak gaboleh ada ya kaka") dan penampakan produk kompetitor ("blur cushion atau ganti footagenya")
  acceptance: |
    GIVEN draft dengan item QC kategori BRAND_SAFETY (child/baby footage atau unblurred competitor) berstatus FAIL
    WHEN reviewer mencoba memilih verdict APPROVED_OK
    THEN sistem memblokir approval dan mewajibkan REVISION_REQUIRED
-->

---

# 4. Data Contracts

<!-- contract
  id: CT-QC-001
  type: data-schema
  title: QC Rule Templates, Pronunciation Lexicon & Draft QC Results Schema
  stack_category: relational-database
  implements_requirements: [REQ-QC-001, REQ-QC-002, REQ-QC-003]
-->

```sql
CREATE TYPE qc_category_enum AS ENUM (
    'PRONUNCIATION',
    'TEXT_TYPO',
    'VISUAL_MIRROR_COMPETITOR',
    'MANDATORY_COPY_CTA',
    'BRAND_SAFETY',
    'AUDIO_CML'
);

CREATE TABLE qc_rule_templates (
    id UUID PRIMARY KEY,
    campaign_id UUID REFERENCES campaigns(id), -- NULL = global rule
    category qc_category_enum NOT NULL,
    rule_code VARCHAR(60) NOT NULL UNIQUE,
    label VARCHAR(160) NOT NULL,
    remediation_hint TEXT NOT NULL, -- e.g. 'madecassoside = made-ka-so-said'
    is_hard_blocker BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE draft_qc_findings (
    id UUID PRIMARY KEY,
    draft_review_id UUID NOT NULL REFERENCES draft_reviews(id),
    qc_rule_id UUID NOT NULL REFERENCES qc_rule_templates(id),
    status VARCHAR(10) NOT NULL CHECK (status IN ('PASS', 'FAIL', 'NA')),
    timestamp_start VARCHAR(15), -- e.g. '0.07', '0.39', 'all_video'
    timestamp_end VARCHAR(15),   -- e.g. '0.17'
    custom_note TEXT,
    CHECK (status <> 'FAIL' OR timestamp_start IS NOT NULL)
);
```

<!-- contract
  id: CT-QC-002
  type: config
  title: La Roche-Posay Cicaplast Default Pronunciation & QC Seed Config
  stack_category: application-code
  implements_requirements: [REQ-QC-001, REQ-QC-003]
-->

```yaml
pronunciation_lexicon:
  - term: "Cicaplast"
    phonetic: "sikaplas"
  - term: "Microbiome"
    phonetic: "maykro-bayom"
  - term: "Madecassoside"
    phonetic: "made-ka-so-said"
  - term: "Baume B5+"
    phonetic: "baum-bi-faiv-ples"
  - term: "Panthenol"
    phonetic: "pan-te-nol"
  - term: "Tribioma"
    phonetic: "tri-bi-o-ma (not trio)"
hard_blockers:
  - code: "BS-NO-CHILD-FOOTAGE"
    label: "Tidak boleh ada footage anak atau bayi di dalam video"
  - code: "VIS-BLUR-COMPETITOR"
    label: "Produk kompetitor (mis. cushion) wajib diblur atau diganti footagenya"
  - code: "VIS-NO-MIRROR-PRODUCT"
    label: "Kemasan produk tidak boleh terbalik (mirror)"
  - code: "TXT-NO-AUTOTEXT"
    label: "Matikan autotext/subtitle bawaan TikTok/CapCut; gunakan mandatory text horizontal tanpa typo"
```

---

# 5. Acceptance Tests

<!-- test
  id: TC-QC-001
  type: acceptance-test
  title: Require timecode when marking a QC checklist item as FAIL
  verifies_requirements: [REQ-QC-001, REQ-QC-002]
-->

```gherkin
Scenario: Enforce timecode on failed pronunciation item
  Given Reviewer DREAM opens the QC panel for KOL "dian.hapsa"
  When Reviewer marks rule "PRONUNCIATION: Madecassoside" as FAIL without entering timestamp_start
  Then the system rejects the submission with error "timestamp_start is required for FAIL items"
  When Reviewer sets timestamp_start to "0.39" and submits
  Then the generated feedback text includes "-0.39 madecassoside = made-ka-so-said"
```

<!-- test
  id: TC-QC-002
  type: acceptance-test
  title: Prevent approval when Brand Safety hard blocker fails
  verifies_requirements: [REQ-QC-003]
-->

```gherkin
Scenario: Block APPROVED_OK verdict when child footage is flagged
  Given Reviewer flags "BS-NO-CHILD-FOOTAGE" as FAIL at "0.07" to "0.17"
  When Reviewer attempts to submit review verdict "APPROVED_OK"
  Then the API returns HTTP 422 Unprocessable Entity with error "Cannot approve draft while hard_blocker QC item fails"
```

---

# 6. Out of Scope

- Analisis video otomatis berbasis AI/OCR untuk mendeteksi teks terbalik atau pelafalan secara otomatis (v1 berbasis human-in-the-loop checklist).

---

# 7. Open Questions

- Apakah setiap kategori brief (`moms` vs `Skinfluencer`) memerlukan sub-set aturan `MANDATORY_COPY_CTA` yang berbeda (misal klaim `"Aman untuk bayi usia 3 bulan"` khusus kategori `moms`)?
