---
$schema: "https://raw.githubusercontent.com/irahardianto/awesome-agv/main/.agents/skills/structured-spec/spec-schema.json"
spec_id: "PRD-KOL-CML-BOOST-V1"
title: "Commercial Music Library (CML), IP Rights & Spark Ads / Codeboost Management"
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

Untuk kebutuhan iklan berbayar (*Spark Ads* / *Partnership Ads* / *Boosting*) oleh L'Oréal, setiap konten TikTok dan Instagram Reels yang sudah tayang wajib lolos audit **Commercial Music Library (CML)**, **IP Rights / Consent Letter**, dan memiliki **Boost Code** yang valid. Di sheet `Monitoring Brief NOV REG` (kolom `AV`, `BA`, `BC–CB`) dan `Final Report` (kolom `AG`, `AM–AP`, `AR`), proses ini mencakup:
- **Boost Codes**: `CODEBOOST` (`AV`) dan `CODEBOOST Mirorring` (`BA`), yang di-merge ke `Final Report` kolom `AR` (`Remarks`) lewat formula `XLOOKUP` berdasarkan link post. Format aktual:
  - TikTok Spark Ads Code diawali `#` (contoh: `#udMiS9aBDAFwexZHp5bZgyA9JzY8LoybegMYOuIVmKzoPZSkDHXQUnDg6PIc7jU=`).
  - Instagram Partnership Ad Code diawali `adcode-` (contoh: `adcode-Q9jTBBnonz8WU7bPnUq3EDh7S7cYVJ0ZmvyTu5PV4iNgf8OLa3d9SD9_3Mu0qKKVCw`).
- **CML Status Validation** (Data Validation kolom `BZ` & `CB` pada `Monitoring Brief NOV REG`, tepat 7 nilai resmi):
  1. `Sound Available On TikTok Commercial Music Library`
  2. `Original Sound By KOL`
  3. `Not On TikTok Commercial Music Library`
  4. `Video Is Not Available`
  5. `Sound Is Not Available`
  6. `Not On Instagram Commercial Music Library`
  7. `Sound Available On Instagram Commercial Music Library`
- **CML Audit Trail & Evidence**: `Proof CML By Dream`, `Remarks CML By Dream post utama`, `Status By Dream`, `Proof CML Mirroring By Dream`, `Remarks CML Mirrorring By Dream Post Mirorring`, `Notes from GOAT`, `Submit Boost`, `Insight`, `Proof of Link Post Utama`, `Proof Link Post Mirroring`.
- **IP & Talent Compliance (`Final Report` cols `AN–AP`)**: `Proof of IP Right`, `Other Talent`, `Consent Letter`.

## 1.1 Target Users

- **Vendor Ops (`DREAM`)**: Mengumpulkan `CODEBOOST`, mengunggah screenshot bukti CML (`Proof CML By Dream`), dan mengisi status musik per deliverable.
- **Agency Ads Team (`GOAT`)**: Memverifikasi kelayakan ads (`Notes from GOAT`, `Submit Boost`) sebelum konten dijalankan di TikTok/Meta Ads Manager.

## 1.2 Goals

- Memvalidasi format `CODEBOOST` sesuai platform (`#...` untuk TikTok, `adcode-...` untuk Instagram) dan mencegah kode terpotong/duplikat.
- Mengunci status `Music Availability` ke 7 nilai CML resmi serta memisahkan eligibility boosting (`ELIGIBLE_FOR_BOOST` vs `BLOCKED_NON_CML`).
- Menyimpan bukti IP (`Proof of IP Right`, `Consent Letter`) apabila konten melibatkan talent lain (`Other Talent`).

## 1.3 Non-Goals

- Tidak memanggil API eksternal TikTok Ads Manager / Meta Marketing API untuk memvalidasi expiry atau menjalankan kampanye iklan berbayar secara otomatis.

---

# 2. System Architecture

<!-- architecture
  id: ARCH-CML-001
  type: flow
  title: CML Music Compliance & Spark Ads Eligibility Gate
  supports_requirements: [REQ-CML-001, REQ-CML-002, REQ-CML-003]
-->

```mermaid
flowchart TD
    POST["Published Deliverable\n(TikTok / Instagram)"] --> CODE["Boost Code Validator\nTikTok: ^#.+  |  IG: ^adcode-.+"]
    POST --> CML["CML Audit (7 Official Enums)\n+ Proof Screenshot URL"]
    POST --> IP["IP & Talent Check\n(Other Talent -> Consent Letter Mandatory)"]
    CML -->|"Not On CML / Video Unavailable / Sound Unavailable"| BLK["Boost Eligibility: BLOCKED\nNotes from GOAT"]
    CML -->|"Available on CML / Original Sound"| ELG{"Code + IP Valid?"}
    CODE --> ELG
    IP --> ELG
    ELG -->|"Yes"| RDY["Submit Boost = READY / SUBMITTED"]
```

---

# 3. Requirements

## 3.1 Functional Requirements

<!-- requirement
  id: REQ-CML-001
  title: Validate platform-specific Spark Ads / Boost Code format
  priority: must
  category: functional
  rationale: Data aktual menunjukkan seluruh kode boosting TikTok diawali '#' (base64-like) dan kode Instagram diawali 'adcode-'; kode yang salah menyebabkan kegagalan XLOOKUP dan penolakan saat upload iklan
  acceptance: |
    GIVEN deliverable yang telah tayang di TikTok atau Instagram
    WHEN Vendor menginput codeboost untuk deliverable tersebut
    THEN sistem memvalidasi awalan '#' untuk TikTok dan 'adcode-' untuk Instagram (setelah trimming whitespace) dan menolak format yang salah
-->

<!-- requirement
  id: REQ-CML-002
  title: Enforce 7 official CML status enums and compute ads eligibility
  priority: must
  category: compliance
  rationale: Data Validation BZ15:BZ214 & CB15:CB214 mendefinisikan 7 status CML resmi yang menentukan apakah video aman digunakan sebagai Spark Ads / Partnership Ads
  acceptance: |
    GIVEN hasil pengecekan audio pada deliverable TikTok atau Instagram
    WHEN Reviewer DREAM mencatat cml_status dan proof_cml_url
    THEN sistem hanya menerima salah satu dari 7 nilai enum CML resmi yang sesuai platform dan menandai is_ads_eligible = false jika statusnya "Not On ... Commercial Music Library", "Video Is Not Available", atau "Sound Is Not Available"
-->

<!-- requirement
  id: REQ-CML-003
  title: Require Consent Letter when Other Talent appears in content
  priority: must
  category: compliance
  rationale: Final Report kolom AN-AP (Proof of IP Right, Other Talent, Consent Letter) memastikan tidak ada pelanggaran hak cipta atau hak citra talent ketiga saat konten di-boost
  acceptance: |
    GIVEN deliverable yang ditandai has_other_talent = true
    WHEN status diubah menjadi Submit Boost
    THEN sistem mewajibkan consent_letter_url dan proof_of_ip_right_url terisi sebelum boosting diizinkan
-->

---

# 4. Data Contracts

<!-- contract
  id: CT-CML-001
  type: data-schema
  title: CML Compliance, IP Rights, and Boost Code Schema
  stack_category: relational-database
  implements_requirements: [REQ-CML-001, REQ-CML-002, REQ-CML-003]
-->

```sql
CREATE TYPE cml_status_enum AS ENUM (
    'Sound Available On TikTok Commercial Music Library',
    'Original Sound By KOL',
    'Not On TikTok Commercial Music Library',
    'Video Is Not Available',
    'Sound Is Not Available',
    'Not On Instagram Commercial Music Library',
    'Sound Available On Instagram Commercial Music Library'
);

CREATE TABLE deliverable_cml_and_ads (
    deliverable_id UUID PRIMARY KEY REFERENCES content_deliverables(id),
    boost_code TEXT,
    boost_code_valid BOOLEAN NOT NULL DEFAULT FALSE,
    cml_status cml_status_enum,
    proof_cml_url TEXT,
    proof_link_post_url TEXT,
    remarks_cml_by_dream TEXT,
    status_by_dream VARCHAR(40),
    notes_from_goat TEXT,
    submit_boost_status VARCHAR(40), -- e.g. 'PENDING', 'SUBMITTED', 'REJECTED'
    has_other_talent BOOLEAN NOT NULL DEFAULT FALSE,
    proof_of_ip_right_url TEXT,
    consent_letter_url TEXT,
    is_ads_eligible BOOLEAN NOT NULL DEFAULT FALSE,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_consent_when_other_talent CHECK (
        NOT has_other_talent OR (consent_letter_url IS NOT NULL AND proof_of_ip_right_url IS NOT NULL)
    )
);
```

<!-- contract
  id: CT-CML-002
  type: domain-model
  title: Boost Code Format & CML Eligibility Validator
  stack_category: application-code
  implements_requirements: [REQ-CML-001, REQ-CML-002]
-->

```typescript
const ELIGIBLE_CML = new Set([
  'Sound Available On TikTok Commercial Music Library',
  'Original Sound By KOL',
  'Sound Available On Instagram Commercial Music Library',
]);

export function validateBoostCode(platform: 'TikTok' | 'Instagram', rawCode: string): string {
  const code = rawCode.trim();
  if (platform === 'TikTok' && !/^#[A-Za-z0-9+/=_-]{16,}$/.test(code)) {
    throw new Error('TikTok CODEBOOST must start with "#" followed by a valid authorization token');
  }
  if (platform === 'Instagram' && !/^adcode-[A-Za-z0-9_-]{16,}$/.test(code)) {
    throw new Error('Instagram CODEBOOST must start with "adcode-" followed by a valid partnership ad token');
  }
  return code;
}

export function isCmlEligibleForAds(cmlStatus: string): boolean {
  return ELIGIBLE_CML.has(cmlStatus);
}
```

---

# 5. Acceptance Tests

<!-- test
  id: TC-CML-001
  type: acceptance-test
  title: Reject mismatched platform boost code format
  verifies_requirements: [REQ-CML-001]
-->

```gherkin
Scenario: Enforce platform-specific CODEBOOST prefix
  Given an Instagram Reels deliverable for "dian.hapsa"
  When Vendor submits boost_code "#udMiS9aBDAFwexZHp5bZgyA9JzY8LoybegMYOuIVmKzoPZSkDHXQUnDg6PIc7jU="
  Then the API returns HTTP 400 Bad Request with error "Instagram CODEBOOST must start with \"adcode-\""
```

<!-- test
  id: TC-CML-002
  type: acceptance-test
  title: Block ads boosting when CML status is Not On Commercial Music Library
  verifies_requirements: [REQ-CML-002]
-->

```gherkin
Scenario: Mark deliverable ineligible for Spark Ads when non-CML audio is used
  Given a TikTok deliverable with valid boost_code
  When Reviewer DREAM sets cml_status to "Not On TikTok Commercial Music Library"
  Then is_ads_eligible is computed as false
  And Submit Boost cannot transition to "SUBMITTED"
```

<!-- test
  id: TC-CML-003
  type: acceptance-test
  title: Require Consent Letter if Other Talent is flagged
  verifies_requirements: [REQ-CML-003]
-->

```gherkin
Scenario: Block Submit Boost when Other Talent has no Consent Letter
  Given a deliverable with has_other_talent = true and cml_status = "Original Sound By KOL"
  When Vendor attempts to mark submit_boost_status as "SUBMITTED" with consent_letter_url null
  Then the API returns HTTP 422 Unprocessable Entity with error "consent_letter_url and proof_of_ip_right_url are required when Other Talent is present"
```

---

# 6. Out of Scope

- Pembuatan otomatis dokumen perjanjian Consent Letter PDF (hanya penyimpanan link/file bukti).
- Pengelolaan anggaran belanja iklan (*ad spend*) di Meta/TikTok Ads Manager.

---

# 7. Open Questions

- Apakah masa berlaku Spark Ads authorization code (mis. 30/60/365 hari) perlu dicatat sebagai `boost_code_expires_at` pada versi berikutnya?
