---
$schema: "https://raw.githubusercontent.com/irahardianto/awesome-agv/main/.agents/skills/structured-spec/spec-schema.json"
spec_id: "PRD-KOL-MASTER-DB-V1"
title: "Master KOL Registry & Dual-Platform Identity Management"
doc_type: "prd"
status: "approved"
version: "1.0.0"
owners: ["product-kol-ops", "engineering-platform"]
created: "2026-12-06"
modified: "2026-12-06"
contract_types_used: ["data-schema", "domain-model", "api-contract"]
dependencies:
  specs: ["PRD-KOL-MASTER-WORKFLOW-V1", "PRD-KOL-BRIEF-QUOTA-V1"]
  external_systems:
    - name: "External Master KOL Spreadsheet"
      interface: "Google Sheets IMPORTRANGE (1ZvVCCfYfKaB210W2LakwmNslfLn5MXNb6zjkr6DMGYM, Sheet1!a:az)"
      ownership: "internal"
---

# 1. Problem Context

Pada sheet `Monitoring Brief NOV REG` (kolom `A–Q`) dan `Detail751-RECA` (kolom `A–Q`), setiap KOL didaftarkan dengan dua profil media sosial sekaligus: **Platform Utama** (kolom `B–H`) dan **Platform Mirroring** (kolom `I–O`), sementara kolom `L` (`DOMISILI`) ditarik secara dinamis menggunakan formula `VLOOKUP(C15, IMPORTRANGE("1ZvVCC..."), 4, FALSE)` dari spreadsheet Master KOL eksternal.

Masalah operasional yang ditemukan pada data aktual:
- Username platform utama dan mirroring bisa identik (`dian.hapsa` di TikTok & IG) atau berbeda (`chocolattelova` di TikTok vs `salwaardhn` di IG; `suwongsofamily` di IG vs `suwongsofamily99` di TikTok; `Sinta Dewi` / `its_sdk17` vs `Nurkartika` / `kania1167`).
- Format `ER` tidak konsisten antar baris: ada yang desimal (`0.0012`, `0.0152`, `0.16`), persentase string (`'5,04%'`, `'10,24%'`, `'12,7%'`), hingga angka bulat (`3.0`, `9.0`).
- Penulisan URL profil beragam (`https://www.tiktok.com/@...`, `tiktok.com/@...`, `www.tiktok.com/@...`, atau membawa tracking parameter `?igsh=...`, `?_r=1&_t=...`).

## 1.1 Target Users

- **Vendor PIC (`RECA`, `MNJ`, `FITA`)**: Mencari, memverifikasi, dan mengajukan daftar KOL (`RE ENGAGE` / `NEW LIST`) ke dalam kampanye.
- **Data Ops / Admin**: Memelihara kebersihan data master KOL lintas kampanye (`DOMISILI`, `Gender`, histori performa).

## 1.2 Goals

- Memusatkan Master KOL DB dengan pemisahan identitas pribadi (`kol_profiles`) dan akun platform (`kol_social_accounts`).
- Menormalisasi username (`lowercase`, tanpa `@`), URL profil kanonik, dan format `ER (%)` ke tipe numerik seragam.
- Mendukung migrasi/sinkronisasi awal dari spreadsheet `1ZvVCCfYfKaB210W2LakwmNslfLn5MXNb6zjkr6DMGYM` dan pelacakan `RE ENGAGE` vs `NEW LIST`.

## 1.3 Non-Goals

- Tidak menghitung klasifikasi tier dan harga/rate card (ditangani oleh `PRD-KOL-GRID-APPROVAL-V1`).
- Tidak mengelola alamat lengkap pengiriman barang (ditangani oleh `PRD-KOL-FULFILLMENT-V1`).

---

# 2. System Architecture

<!-- architecture
  id: ARCH-KOLDB-001
  type: flow
  title: KOL Sourcing, Master DB Lookup, and Dual-Platform Binding
  supports_requirements: [REQ-KOLDB-001, REQ-KOLDB-002, REQ-KOLDB-003]
-->

```mermaid
flowchart LR
    EXT["External Master Sheet\n(1ZvVCC... Sheet1!a:az)"] -->|"One-time Sync / Lookup"| DB[("KOL Master DB\nkol_profiles + kol_social_accounts")]
    PIC["Vendor PIC\n(RECA / MNJ / FITA)"] -->|"Nominate KOL + Primary & Mirroring"| VAL["Normalizer & Validator\n(Strip @, Canonical URL, ER%)"]
    VAL --> DB
    DB -->|"Auto-flag RE ENGAGE vs NEW LIST"| NOM["Campaign Nomination\n(campaign_kols)"]
```

---

# 3. Requirements

## 3.1 Functional Requirements

<!-- requirement
  id: REQ-KOLDB-001
  title: Separate KOL master identity from dual-platform social accounts
  priority: must
  category: functional
  rationale: Data aktual Monitoring Brief dan Detail751-RECA membuktikan satu KOL memiliki dua akun berbeda atau identik pada INSTAGRAM REELS dan TIKTOK VIDEO dengan followers serta ER independen
  acceptance: |
    GIVEN data KOL dengan Platform Utama dan Platform Mirroring
    WHEN Vendor mendaftarkan KOL ke Master DB
    THEN sistem menyimpan satu record kol_profiles (Nama, Gender, Domisili) dan dua record kol_social_accounts terpisah untuk TikTok dan Instagram
-->

Atribut wajib yang harus direkam mengacu persis pada kolom `A–Q` `Monitoring Brief NOV REG`:
- Profil Induk: `Nama KOL`, `Gender` (`Male` / `Female`), `DOMISILI` (kota/kabupaten, contoh: `Bogor`, `Sukabumi`, `Medan`, `Palembang`, `Jakarta`, `Bandung`, `Garut`, `Malang`, `Tangerang`, `Depok`, `Lumajang`, `Jogja`, `Tegal Jawa Tengah`, `Cilacap, Jawa Tengah`, `Padang`, `Bojonegoro`).
- Akun Utama: `Username` (tanpa `@`), `Link Profile Platform Utama`, `Platform Utama` (`INSTAGRAM REELS` | `TIKTOK VIDEO`), `Followers`, `ER`.
- Akun Mirroring: `Nama Kol` (alias akun mirroring bila ada), `Username` mirroring, `Link Profile Mirroring`, `Platform Mirroring` (harus berlawanan dengan `Platform Utama`), `Followers` mirroring, `ER Mirroring`.

<!-- requirement
  id: REQ-KOLDB-002
  title: Normalize usernames, profile URLs, and Engagement Rate values
  priority: must
  category: functional
  rationale: Workbook memiliki format ER heterogen ('5,04%', 0.0012, 3.0) dan URL tanpa skema ('tiktok.com/@...') yang merusak VLOOKUP jika tidak dinormalisasi
  acceptance: |
    GIVEN input username "@Dian.Hapsa ", URL "tiktok.com/@dian.hapsa", dan ER "5,04%" atau 0.0504
    WHEN sistem memvalidasi payload nominasi KOL
    THEN username disimpan sebagai "dian.hapsa", URL dinormalisasi menjadi "https://www.tiktok.com/@dian.hapsa", dan ER disimpan dalam skala basis desimal terstandar
-->

<!-- requirement
  id: REQ-KOLDB-003
  title: Auto-detect RE ENGAGE vs NEW LIST sourcing status and assign PIC
  priority: must
  category: functional
  rationale: Kolom P (STATUS) menandai apakah KOL pernah direkrut sebelumnya ('RE ENGAGE', 196 KOL) atau baru ('NEW LIST', 3 KOL), dan kolom Q (PIC) menetapkan pemilik eksekusi (RECA, MNJ, FITA)
  acceptance: |
    GIVEN sebuah username yang sudah memiliki riwayat di kampanye sebelumnya pada Master DB
    WHEN PIC (RECA, MNJ, atau FITA) menominasikan KOL ke kampanye baru
    THEN sistem otomatis mengusulkan sourcing_status = "RE ENGAGE", dan menandai "NEW LIST" jika belum ada riwayat
-->

---

# 4. Data Contracts & API Contracts

<!-- contract
  id: CT-KOLDB-001
  type: data-schema
  title: Master KOL Profile & Social Accounts Schema
  stack_category: relational-database
  implements_requirements: [REQ-KOLDB-001, REQ-KOLDB-002, REQ-KOLDB-003]
-->

```sql
CREATE TYPE gender_enum AS ENUM ('Male', 'Female');
CREATE TYPE pic_code_enum AS ENUM ('RECA', 'MNJ', 'FITA');
CREATE TYPE sourcing_status_enum AS ENUM ('RE ENGAGE', 'NEW LIST');

CREATE TABLE kol_profiles (
    id UUID PRIMARY KEY,
    full_name VARCHAR(150) NOT NULL,
    gender gender_enum NOT NULL,
    domisili VARCHAR(120),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE kol_social_accounts (
    id UUID PRIMARY KEY,
    kol_profile_id UUID NOT NULL REFERENCES kol_profiles(id),
    platform VARCHAR(20) NOT NULL CHECK (platform IN ('INSTAGRAM', 'TIKTOK')),
    username VARCHAR(100) NOT NULL, -- normalized: lowercase, trimmed, no leading '@'
    account_display_name VARCHAR(150),
    profile_url TEXT NOT NULL,
    followers_count INTEGER NOT NULL CHECK (followers_count >= 0),
    engagement_rate_pct NUMERIC(6, 4) NOT NULL CHECK (engagement_rate_pct >= 0),
    last_synced_at TIMESTAMPTZ,
    UNIQUE (platform, username)
);
```

<!-- contract
  id: CT-KOLDB-002
  type: domain-model
  title: Username, URL, and Engagement Rate Normalizers
  stack_category: application-code
  implements_requirements: [REQ-KOLDB-002]
-->

```typescript
export function normalizeUsername(raw: string): string {
  return raw.trim().replace(/^@+/, '').toLowerCase();
}

export function normalizeProfileUrl(rawUrl: string, platform: 'INSTAGRAM' | 'TIKTOK'): string {
  const trimmed = rawUrl.trim();
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  const url = new URL(withScheme);
  if (platform === 'TIKTOK') {
    const cleanPath = url.pathname.replace(/\/+$/, '');
    return `https://www.tiktok.com${cleanPath.startsWith('/@') ? cleanPath : cleanPath}`;
  }
  const cleanPath = url.pathname.replace(/\/+$/, '');
  return `https://www.instagram.com${cleanPath}`;
}

/** Parses '5,04%' -> 5.04, 0.0504 -> 5.04 (when raw <= 1 decimal ratio mode) */
export function parseEngagementRatePct(input: string | number): number {
  if (typeof input === 'string') {
    const cleaned = input.trim().replace('%', '').replace(',', '.');
    const num = Number(cleaned);
    if (Number.isNaN(num) || num < 0) throw new Error(`Invalid ER string: ${input}`);
    return Number(num.toFixed(4));
  }
  if (input < 0) throw new Error(`Negative ER: ${input}`);
  return input <= 1 ? Number((input * 100).toFixed(4)) : Number(input.toFixed(4));
}
```

<!-- contract
  id: CT-KOLDB-003
  type: api-contract
  title: KOL Master Lookup & Campaign Nomination Endpoint
  stack_category: application-code
  implements_requirements: [REQ-KOLDB-001, REQ-KOLDB-003]
-->

```yaml
openapi: 3.1.0
info:
  title: KOL Sourcing & Master Registry API
  version: 1.0.0
paths:
  /api/v1/campaigns/{campaignId}/kols/nominate:
    post:
      summary: Nominate a KOL with Primary and Mirroring accounts
      parameters:
        - name: campaignId
          in: path
          required: true
          schema: { type: string, format: uuid }
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              required: [pic, primaryAccount, mirroringAccount, gender, personaCategory, briefType]
              properties:
                pic: { type: string, enum: [RECA, MNJ, FITA] }
                gender: { type: string, enum: [Male, Female] }
                domisili: { type: string }
                primaryAccount:
                  type: object
                  required: [platform, username, profileUrl, followers, er]
                mirroringAccount:
                  type: object
                  required: [platform, username, profileUrl, followers, er]
      responses:
        "201":
          description: KOL nominated with computed RE ENGAGE / NEW LIST status
        "400":
          description: Platform Utama and Platform Mirroring cannot be identical
```

---

# 5. Acceptance Tests

<!-- test
  id: TC-KOLDB-001
  type: acceptance-test
  title: Reject nomination when Platform Utama and Mirroring are the same platform
  verifies_requirements: [REQ-KOLDB-001]
-->

```gherkin
Scenario: Prevent identical Primary and Mirroring platforms
  Given Vendor PIC "RECA" nominates KOL "silvi.audia"
  When primaryAccount.platform is "TIKTOK VIDEO" and mirroringAccount.platform is "TIKTOK VIDEO"
  Then the API returns HTTP 400 Bad Request with error "Platform Mirroring must differ from Platform Utama"
```

<!-- test
  id: TC-KOLDB-002
  type: acceptance-test
  title: Normalize heterogeneous ER inputs and dirty usernames/URLs
  verifies_requirements: [REQ-KOLDB-002]
-->

```gherkin
Scenario: Normalize username, URL, and comma-decimal ER string
  Given raw KOL input username " Laelamaghfrh ", url "tiktok.com/@laelamaghfrh?_t=ZS-8zDfoUuW9TT", ER "5,04%"
  When the nomination normalizer processes the record
  Then normalized username is "laelamaghfrh"
  And normalized profileUrl is "https://www.tiktok.com/@laelamaghfrh"
  And engagement_rate_pct is 5.0400
```

<!-- test
  id: TC-KOLDB-003
  type: integration-test
  title: Auto-classify RE ENGAGE vs NEW LIST from historical participation
  verifies_requirements: [REQ-KOLDB-003]
-->

```gherkin
Scenario: Detect RE ENGAGE status for returning KOL
  Given KOL "dian.hapsa" already exists in kol_social_accounts with a completed past campaign
  When PIC "FITA" nominates "dian.hapsa" into campaign "LDB_LRP_SK_11_26_CICAPLAST - VD"
  Then campaign_kols.sourcing_status is automatically set to "RE ENGAGE"
```

---

# 6. Out of Scope

- Scraping otomatis angka followers langsung dari TikTok/Instagram pada saat sourcing (dicakup oleh modul scraper atau input manual PIC).
- Pengelolaan alamat pengiriman fisik (`Alamat`).

---

# 7. Open Questions

- Apakah pada ER angka bulat seperti `3.0` atau `9.0` di sheet `Detail751-RECA` (baris 2 & 16) bermakna `3%` atau `300%`? Konvensi standar pada PRD ini memperlakukan angka `<= 1` sebagai rasio desimal (`0.03 -> 3%`) dan `> 1` sebagai persen langsung (`3.0 -> 3%`), namun perlu tombol konfirmasi saat migrasi data historis.
