---
$schema: "https://raw.githubusercontent.com/irahardianto/awesome-agv/main/.agents/skills/structured-spec/spec-schema.json"
spec_id: "PRD-KOL-DRAFT-REVISION-V1"
title: "Draft Video Submission, Multi-Reviewer Feedback & 6-Round Revision Loop"
doc_type: "prd"
status: "approved"
version: "1.0.0"
owners: ["product-kol-ops"]
created: "2026-12-06"
modified: "2026-12-06"
contract_types_used: ["data-schema", "domain-model", "api-contract"]
dependencies:
  specs: ["PRD-KOL-FULFILLMENT-V1"]
  external_systems:
    - name: "External Draft Tracking Sheet (CICANOV)"
      interface: "Google Sheets IMPORTRANGE (1998Qf56gr6X-fNBMZKbaovarMxvK_b2XjZS2o1FqCAw, CICANOV!C1:AC250)"
      ownership: "internal"
    - name: "Google Drive"
      interface: "Folder / File URLs"
      ownership: "third-party"
---

# 1. Problem Context

Pada sheet `Monitoring Brief NOV REG` (kolom `Y–AN`) dan `Detail751-RECA` (kolom `Y–AN`), proses produksi konten dikelola melalui kolom berulang hingga **6 putaran revisi** (`Draft`, `Revisi`, `Revisi 2`, `Revisi 3`, `Revisi 4`, `Revisi 5`, `Revisi 6`) dengan dua lapis reviewer:
- **Vendor Reviewer (`DREAM`)**: `Feedback Dream` (tersedia dari `Draft` hingga `Revisi 6`).
- **Agency Reviewer (`GOAT`)**: `Feedback Goat` (tersedia pada putaran `Draft` dan `Revisi` 1; pada data aktual tertulis `"align with dreams"`, `"align with dream"`, `"penyebuat treds bukan trids, sisanya align"`).

Status produksi dikendalikan oleh 10 nilai dropdown resmi pada kolom `AN`:
`Waiting Product`, `Need Akses`, `Waiting Draft`, `Drafting`, `Need Client Feedback`, `Revisi`, `Done Revisi`, `Ready To Post`, `Posted`, `cancel`.

Di spreadsheet, link Drive sering terkunci (*private access* -> status `Need Akses`), reviewer lupa memperbarui status setelah feedback `"ok"`, dan penambahan putaran revisi ke-7 membutuhkan perubahan skema kolom secara manual.

## 1.1 Target Users

- **Vendor PIC (`DREAM`)**: Mengumpulkan URL Google Drive draft awal & revisi, melakukan QC lapis 1 (`Feedback Dream`), dan memastikan akses Drive terbuka.
- **Agency Reviewer (`GOAT`)**: Memberikan review lapis 2 (`Feedback Goat`) dan mengonfirmasi keselarasan dengan brief (`align with dreams`).
- **Client**: Memberikan persetujuan pada sample draft (`Sample draft sent to client`, status `Need Client Feedback`).

## 1.2 Goals

- Menggantikan kolom horizontal `Draft` + `Revisi 1..6` dengan tabel iterasi berversi (*versioned draft rounds* mulai `round = 0` hingga `round >= 6`).
- Mengotomasi state machine 10 status produksi (`Waiting Product` hingga `Posted`/`cancel`) termasuk deteksi otomatis kondisi `Need Akses` (Google Drive link inaccessible).
- Mendukung duel-reviewer sign-off (`DREAM` + `GOAT`) dan transisi otomatis ke `Ready To Post` ketika seluruh feedback disetujui (`ok`).

## 1.3 Non-Goals

- Tidak membangun video editor atau transcoding server di dalam platform (video tetap disimpan di Google Drive/cloud link KOL).
- Tidak mengatur detail daftar kesalahan pelafalan/visual QC (diatur pada `PRD-KOL-CONTENT-QC-V1`).

---

# 2. System Architecture

<!-- architecture
  id: ARCH-DRAFT-001
  type: stateDiagram-v2
  title: 10-State Draft Production & Revision State Machine
  supports_requirements: [REQ-DRAFT-002, REQ-DRAFT-003]
-->

```mermaid
stateDiagram-v2
    [*] --> Waiting_Product
    Waiting_Product --> Waiting_Draft : Shipment DELIVERED
    Waiting_Draft --> Drafting : Brief assigned
    Drafting --> Need_Akses : Drive URL permission denied
    Need_Akses --> Need_Client_Feedback : Access granted
    Drafting --> Need_Client_Feedback : Draft Round 0 uploaded
    Need_Client_Feedback --> Revisi : Dream or Goat requests revision
    Revisi --> Done_Revisi : KOL uploads Revisi N (N=1..6+)
    Done_Revisi --> Revisi : Further revision needed
    Done_Revisi --> Ready_To_Post : All reviewers approve (ok)
    Need_Client_Feedback --> Ready_To_Post : Approved without revision
    Ready_To_Post --> Posted : Link Post Utama published
    Drafting --> cancel : KOL drops out
    Revisi --> cancel : KOL drops out
```

---

# 3. Requirements

## 3.1 Functional Requirements

<!-- requirement
  id: REQ-DRAFT-001
  title: Store versioned draft and revision submissions with Google Drive accessibility check
  priority: must
  category: functional
  rationale: Workbook mencatat Draft awal (col Y) dan Revisi 1..6 (cols AB, AE, AG, AI, AK, AM) serta status khusus 'Need Akses' saat link Drive terkunci
  acceptance: |
    GIVEN KOL berstatus Approval = Approve
    WHEN Vendor mengunggah link Google Drive untuk Draft (round 0) atau Revisi (round 1..N)
    THEN sistem memvalidasi format URL Google Drive, mengecek status aksesibilitas, dan menandai status "Need Akses" jika file/folder tidak dapat diakses
-->

<!-- requirement
  id: REQ-DRAFT-002
  title: Support dual-reviewer feedback (Dream and Goat) per revision round
  priority: must
  category: functional
  rationale: Kolom Z/AA dan AC/AD menyimpan Feedback Dream dan Feedback Goat secara paralel; Draft tidak boleh Ready To Post jika masih ada blocker revisi
  acceptance: |
    GIVEN sebuah draft round yang menunggu review
    WHEN Reviewer DREAM dan/atau GOAT mengirimkan feedback
    THEN sistem merekam keputusan (APPROVED_OK atau REVISION_REQUIRED) beserta catatan ber-timestamp dan memindahkan status ke Revisi jika ada penolakan
-->

<!-- requirement
  id: REQ-DRAFT-003
  title: Enforce the 10 canonical production statuses and Ready To Post gate
  priority: must
  category: functional
  rationale: Data validation AN15:AN214 mendefinisikan tepat 10 nilai status produksi yang mengatur kapan KOL boleh memposting konten live
  acceptance: |
    GIVEN seluruh draft round untuk satu KOL
    WHEN production_status hendak diubah menjadi Ready To Post
    THEN sistem memverifikasi bahwa round terbaru berkeputusan APPROVED_OK dari DREAM (dan GOAT jika review lapis 2 diwajibkan pada round tersebut)
-->

---

# 4. Data Contracts & API Contracts

<!-- contract
  id: CT-DRAFT-001
  type: data-schema
  title: Versioned Draft Submissions & Dual-Reviewer Feedback Schema
  stack_category: relational-database
  implements_requirements: [REQ-DRAFT-001, REQ-DRAFT-002, REQ-DRAFT-003]
-->

```sql
CREATE TYPE reviewer_org_enum AS ENUM ('DREAM', 'GOAT', 'CLIENT');
CREATE TYPE review_verdict_enum AS ENUM ('APPROVED_OK', 'REVISION_REQUIRED', 'ACCESS_DENIED');

CREATE TABLE draft_submissions (
    id UUID PRIMARY KEY,
    campaign_kol_id UUID NOT NULL REFERENCES campaign_kols(id),
    round_number SMALLINT NOT NULL CHECK (round_number >= 0), -- 0 = Draft, 1..6 = Revisi 1..6
    round_label VARCHAR(20) NOT NULL, -- 'Draft', 'Revisi', 'Revisi 2'..'Revisi 6'
    drive_url TEXT NOT NULL,
    is_drive_accessible BOOLEAN NOT NULL DEFAULT TRUE,
    submitted_by_pic VARCHAR(30) NOT NULL,
    submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (campaign_kol_id, round_number)
);

CREATE TABLE draft_reviews (
    id UUID PRIMARY KEY,
    draft_submission_id UUID NOT NULL REFERENCES draft_submissions(id),
    reviewer_org reviewer_org_enum NOT NULL,
    reviewer_user_id UUID NOT NULL,
    verdict review_verdict_enum NOT NULL,
    feedback_notes TEXT NOT NULL, -- e.g. 'ok', 'align with dreams', or timestamped revision items
    reviewed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (draft_submission_id, reviewer_org)
);
```

<!-- contract
  id: CT-DRAFT-002
  type: api-contract
  title: Submit Draft Round & Record Reviewer Verdict API
  stack_category: application-code
  implements_requirements: [REQ-DRAFT-001, REQ-DRAFT-002, REQ-DRAFT-003]
-->

```yaml
openapi: 3.1.0
info:
  title: Draft Production & Revision API
  version: 1.0.0
paths:
  /api/v1/campaign-kols/{campaignKolId}/drafts:
    post:
      summary: Upload Draft (round 0) or Revisi N (round 1..6+)
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              required: [driveUrl]
              properties:
                driveUrl: { type: string, format: uri }
      responses:
        "201":
          description: Draft round created; status transitions to Need Client Feedback or Done Revisi (or Need Akses if Drive inaccessible)
  /api/v1/drafts/{draftSubmissionId}/reviews:
    post:
      summary: Submit DREAM or GOAT feedback verdict
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              required: [reviewerOrg, verdict, feedbackNotes]
              properties:
                reviewerOrg: { type: string, enum: [DREAM, GOAT, CLIENT] }
                verdict: { type: string, enum: [APPROVED_OK, REVISION_REQUIRED, ACCESS_DENIED] }
                feedbackNotes: { type: string }
      responses:
        "201":
          description: Review recorded and parent campaign_kols.production_status recalculated
```

---

# 5. Acceptance Tests

<!-- test
  id: TC-DRAFT-001
  type: acceptance-test
  title: Detect inaccessible Google Drive link and transition to Need Akses
  verifies_requirements: [REQ-DRAFT-001]
-->

```gherkin
Scenario: Flag Need Akses when reviewer or Drive probe detects access denial
  Given KOL "septinurhudini" has production_status "Waiting Draft"
  When Vendor submits draft round 0 with an inaccessible Drive URL
  Then draft_submissions.is_drive_accessible is false
  And campaign_kols.production_status becomes "Need Akses"
```

<!-- test
  id: TC-DRAFT-002
  type: acceptance-test
  title: Advance through multiple revision rounds until DREAM approves Ready To Post
  verifies_requirements: [REQ-DRAFT-002, REQ-DRAFT-003]
-->

```gherkin
Scenario: Multi-round revision loop matching actual Cicaplast workflow
  Given KOL "laelamaghfrh" submits Draft round 0
  When DREAM records verdict "REVISION_REQUIRED" with notes "-0.55 masih poshay"
  Then production_status transitions to "Revisi"
  When Vendor submits Revisi 1 (round 1)
  Then production_status transitions to "Done Revisi"
  When DREAM records verdict "APPROVED_OK" with notes "ok" on round 1
  Then production_status transitions to "Ready To Post"
```

---

# 6. Out of Scope

- Penjadwalan kalender upload otomatis ke TikTok/Instagram (posting dilakukan manual oleh KOL).
- Pembuatan template pesan WhatsApp reminder otomatis ke KOL (dapat ditangani oleh service notifikasi terpisah).

---

# 7. Open Questions

- Pada putaran `Revisi 2` hingga `Revisi 6`, di sheet `Monitoring Brief NOV REG` hanya terdapat kolom `Feedback dream` tanpa kolom `Feedback Goat`. Apakah sistem tetap mengizinkan `GOAT` memberi feedback opsional pada round >= 2 atau wajib *sign-off* hanya pada round 0 dan 1?
