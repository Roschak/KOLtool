---
$schema: "https://raw.githubusercontent.com/irahardianto/awesome-agv/main/.agents/skills/structured-spec/spec-schema.json"
spec_id: "PRD-KOL-FULFILLMENT-V1"
title: "KOL Product Fulfillment, Address Validation & Shipment Tracking"
doc_type: "prd"
status: "approved"
version: "1.0.0"
owners: ["product-kol-ops"]
created: "2026-12-06"
modified: "2026-12-06"
contract_types_used: ["data-schema", "domain-model", "api-contract"]
dependencies:
  specs: ["PRD-KOL-GRID-APPROVAL-V1"]
---

# 1. Problem Context

Setelah KOL berstatus `Approve`, tahap ke-3 dan ke-4 pada `Timeline` adalah `Fullfilment` dan `Shipping`, yang dikelola pada sheet `Alamat`. Struktur kolom aktual pada sheet `Alamat` (baris 2) meliputi:
`No`, `Username`, `LINK PLATFORM UTAMA`, `Nama`, `No Telf`, `Alamat (format lengkap : tulis Kel dan Kec ya)`, `PIC`, `RESI`, `Status`, `Ekspedisi`, `Req Date`, disertai ringkasan `STATUS DELIVERY`.

Pada praktik spreadsheet, PIC sering menerima alamat tidak lengkap (tanpa Kelurahan/Kecamatan), nomor telepon invalid, dan kesulitan melacak status pengiriman 7 tahap (`REQ`, `AWB`, `ON PROCESS`, `OTW`, `DELIVERED`, `HOLD`, `RETURN`) serta menghubungkannya dengan status draft `Waiting Product` pada sheet `Monitoring Brief NOV REG`.

## 1.1 Target Users

- **Vendor PIC (`FITA`, `RECA` — sesuai validasi `Alamat!G3:G241`)**: Mengumpulkan & memverifikasi alamat KOL, mengajukan request pengiriman (`REQ`), dan memantau resi.
- **Warehouse / Logistics Admin**: Memproses packing, menerbitkan `AWB`/`RESI`, mencatat nama `Ekspedisi`, dan memperbarui status hingga `DELIVERED` atau menangani `HOLD`/`RETURN`.

## 1.2 Goals

- Memvalidasi kelengkapan alamat (wajib mencakup Kelurahan & Kecamatan) dan format nomor telepon KOL sebelum status `REQ` dapat diproses.
- Mengelola siklus hidup pengiriman 7 status (`REQ`, `AWB`, `ON PROCESS`, `OTW`, `DELIVERED`, `HOLD`, `RETURN`) secara ketat.
- Menghubungkan status `DELIVERED` secara otomatis ke modul produksi draft agar status KOL dapat berpindah dari `Waiting Product` ke `Waiting Draft`.

## 1.3 Non-Goals

- Tidak mencakup manajemen stok SKU gudang ERP eksternal atau API kurir berbayar secara real-time di v1 (nomor `RESI` dan status dapat diinput manual atau via bulk CSV import).

---

# 2. System Architecture

<!-- architecture
  id: ARCH-SHIP-001
  type: stateDiagram-v2
  title: 7-State Product Shipment Lifecycle (Sheet Alamat)
  supports_requirements: [REQ-SHIP-002, REQ-SHIP-003]
-->

```mermaid
stateDiagram-v2
    [*] --> REQ : Address verified & Req Date set
    REQ --> AWB : Airway bill generated
    AWB --> ON_PROCESS : Packing & courier pickup
    ON_PROCESS --> OTW : In transit (RESI + Ekspedisi active)
    OTW --> DELIVERED : Received by KOL
    OTW --> HOLD : Address / recipient issue
    HOLD --> OTW : Resolved & re-dispatched
    HOLD --> RETURN : Failed delivery
    OTW --> RETURN : Returned to sender
    DELIVERED --> [*]
```

---

# 3. Requirements

## 3.1 Functional Requirements

<!-- requirement
  id: REQ-SHIP-001
  title: Collect and validate complete KOL shipping address with Kelurahan and Kecamatan
  priority: must
  category: functional
  rationale: "Header kolom F sheet Alamat secara eksplisit mewajibkan Alamat (format lengkap, tulis Kel dan Kec ya) beserta Nama, No Telf, Username, dan Link Platform Utama"
  acceptance: |
    GIVEN KOL yang sudah berstatus Approval = Approve
    WHEN Vendor PIC menginput data pengiriman pada modul Fulfillment
    THEN sistem mewajibkan Nama penerima, No Telf valid (format Indonesia 08/62), Alamat lengkap yang mengandung informasi Kelurahan dan Kecamatan, serta PIC (FITA atau RECA)
-->

<!-- requirement
  id: REQ-SHIP-002
  title: Enforce 7-state shipment workflow with waybill and courier constraints
  priority: must
  category: functional
  rationale: "Data Validation Alamat!I3:I241 menetapkan tepat 7 status (OTW, DELIVERED, ON PROCESS, HOLD, RETURN, AWB, REQ)"
  acceptance: |
    GIVEN record pengiriman dengan status REQ
    WHEN status diubah menjadi OTW atau DELIVERED
    THEN sistem mewajibkan kolom Ekspedisi dan nomor RESI sudah terisi
-->

<!-- requirement
  id: REQ-SHIP-003
  title: Trigger production readiness event when shipment reaches DELIVERED
  priority: must
  category: functional
  rationale: Sheet Monitoring Brief memiliki status produksi "Waiting Product" yang bergantung pada sampainya produk ke KOL sebelum deadline Collect Draft
  acceptance: |
    GIVEN KOL dengan production_status "Waiting Product"
    WHEN status pengiriman berubah menjadi "DELIVERED"
    THEN sistem memicu transisi atau notifikasi bahwa produk telah tiba sehingga production_status dapat masuk ke "Waiting Draft"
-->

<!-- requirement
  id: REQ-SHIP-004
  title: Render live delivery summary breakdown by status
  priority: should
  category: functional
  rationale: Sheet Alamat N7:O9 menyediakan tabel agregasi STATUS DELIVERY Grand Total untuk memantau bottleneck pengiriman
  acceptance: |
    GIVEN daftar pengiriman dalam satu kampanye
    WHEN PIC membuka halaman Fulfillment Dashboard
    THEN sistem menampilkan jumlah record per status (REQ, AWB, ON PROCESS, OTW, DELIVERED, HOLD, RETURN) dan Grand Total
-->

---

# 4. Data Contracts & API Contracts

<!-- contract
  id: CT-SHIP-001
  type: data-schema
  title: Product Shipments & Delivery Status Schema
  stack_category: relational-database
  implements_requirements: [REQ-SHIP-001, REQ-SHIP-002]
-->

```sql
CREATE TYPE shipment_status_enum AS ENUM (
    'REQ',
    'AWB',
    'ON PROCESS',
    'OTW',
    'DELIVERED',
    'HOLD',
    'RETURN'
);

CREATE TABLE product_shipments (
    id UUID PRIMARY KEY,
    campaign_kol_id UUID NOT NULL UNIQUE REFERENCES campaign_kols(id),
    username VARCHAR(100) NOT NULL,
    primary_profile_url TEXT NOT NULL,
    recipient_name VARCHAR(150) NOT NULL,
    phone_number VARCHAR(25) NOT NULL,
    full_address TEXT NOT NULL,
    subdistrict_kecamatan VARCHAR(100) NOT NULL,
    urban_village_kelurahan VARCHAR(100) NOT NULL,
    fulfillment_pic VARCHAR(20) NOT NULL CHECK (fulfillment_pic IN ('FITA', 'RECA')),
    courier_ekspedisi VARCHAR(60),
    waybill_resi VARCHAR(80),
    status shipment_status_enum NOT NULL DEFAULT 'REQ',
    req_date DATE NOT NULL DEFAULT CURRENT_DATE,
    delivered_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_waybill_when_dispatched CHECK (
        status NOT IN ('OTW', 'DELIVERED', 'RETURN')
        OR (courier_ekspedisi IS NOT NULL AND waybill_resi IS NOT NULL)
    )
);
```

<!-- contract
  id: CT-SHIP-002
  type: api-contract
  title: Shipment Status Transition & Summary API
  stack_category: application-code
  implements_requirements: [REQ-SHIP-002, REQ-SHIP-003, REQ-SHIP-004]
-->

```yaml
openapi: 3.1.0
info:
  title: KOL Product Fulfillment API
  version: 1.0.0
paths:
  /api/v1/campaigns/{campaignId}/shipments/{shipmentId}/status:
    patch:
      summary: Update shipment status (e.g. REQ -> AWB -> ON PROCESS -> OTW -> DELIVERED)
      requestBody:
        required: true
        content:
          application/json:
            schema:
              type: object
              required: [status]
              properties:
                status: { type: string, enum: [REQ, AWB, ON PROCESS, OTW, DELIVERED, HOLD, RETURN] }
                courierEkspedisi: { type: string }
                waybillResi: { type: string }
      responses:
        "200":
          description: Shipment updated and production_status notified if DELIVERED
        "422":
          description: Missing RESI/Ekspedisi for OTW or DELIVERED transition
```

---

# 5. Acceptance Tests

<!-- test
  id: TC-SHIP-001
  type: acceptance-test
  title: Reject shipping address missing Kelurahan or Kecamatan
  verifies_requirements: [REQ-SHIP-001]
-->

```gherkin
Scenario: Enforce complete address with Kelurahan and Kecamatan
  Given an approved KOL "dian.hapsa"
  When PIC "FITA" submits shipping details with urban_village_kelurahan "" and subdistrict_kecamatan "Bogor Tengah"
  Then the API returns HTTP 400 Bad Request with error "Alamat lengkap wajib mencantumkan Kelurahan (Kel) dan Kecamatan (Kec)"
```

<!-- test
  id: TC-SHIP-002
  type: acceptance-test
  title: Require Ekspedisi and RESI before marking shipment OTW or DELIVERED
  verifies_requirements: [REQ-SHIP-002]
-->

```gherkin
Scenario: Block OTW status transition without courier and waybill
  Given a shipment record in status "ON PROCESS" with waybill_resi null
  When Warehouse Admin updates status to "OTW"
  Then the API returns HTTP 422 Unprocessable Entity with error "courierEkspedisi and waybillResi are required for OTW"
```

<!-- test
  id: TC-SHIP-003
  type: integration-test
  title: Notify draft production workflow when shipment becomes DELIVERED
  verifies_requirements: [REQ-SHIP-003]
-->

```gherkin
Scenario: Transition KOL production readiness upon delivery
  Given KOL "dian.hapsa" has production_status "Waiting Product"
  And shipment status is "OTW" with courierEkspedisi "JNE" and waybill_resi "JNE123456789"
  When Warehouse Admin updates shipment status to "DELIVERED"
  Then shipment delivered_at timestamp is recorded
  And the KOL production_status transitions to "Waiting Draft"
```

---

# 6. Out of Scope

- Integrasi webhook tracking otomatis dengan API JNE/J&T/SiCepat/Anteraja pada fase v1.
- Cetak label pengiriman termal (thermal airbill printer).

---

# 7. Open Questions

- Apakah seluruh 200 KOL selalu membutuhkan pengiriman produk fisik, atau sebagian KOL (`RE ENGAGE`) dapat di-bypass dengan status `Self-Owned Product`?
