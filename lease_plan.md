# Lease System Implementation Plan

## 1. Architectural Overview
The Lease System will be built as a standalone module parallel to the Rent System. It will share core entities (`User`, `Building`, `Flat`) but will strictly use its own specific models (`LeaseAgreement`, `LeasePayment`) for tracking logic. 

**Core Rules:**
- **No mixing:** Do NOT use `Assignment`, `Rent`, or `Payment` models for Lease flats.
- **Single Responsibility:** A flat's behavior is dictated by its `usageType`.
- **Source of Truth:** For lease flats, the `LeaseAgreement` is the source of truth, replacing the role of `Assignment` in the rent system.

## 2. Database Schema Updates

### Step 2.1: Enhance Existing Models
**`Building` Model:**
Add a `propertyMode` field to define the operational mode of the building.
```javascript
propertyMode: {
  type: String,
  enum: ["Rent", "Lease", "Both"],
  default: "Both"
}
```

**`Flat` Model:**
Add a `usageType` field to define whether the flat operates under Rent or Lease rules.
```javascript
usageType: {
  type: String,
  enum: ["Rent", "Lease"],
  required: true,
  default: "Rent"
}
```

### Step 2.2: Create New Lease Models
**`LeaseAgreement` Model (`src/lease/LeaseAgreement.model.js`):**
This model will manage the contract, replacing `Assignment`.
- **References:** `Tenant`, `Flat`, `Building`, `Owner`, `Manager`.
- **Dates:** `leaseStartDate`, `leaseEndDate`, `leaseDurationMonths`.
- **Financials:** `leaseAmount`, `securityDeposit`, `paymentStructure` (Monthly, Quarterly, Yearly, OneTime).
- **Terms:** `maintenanceIncluded`, `maintenanceCharges`, `lateFeeApplicable`, `lateFeeDetails`, `electricityIncluded`, `waterIncluded`, `penaltyClause`, `customTerms`.
- **State tracking:** `status` (Active, Completed, Terminated).
- **History:** `history` array for snapshot-based auditing.

**`LeasePayment` Model (`src/lease/LeasePayment.model.js`):**
This model tracks actual payments against the `LeaseAgreement`.
- **References:** `LeaseAgreement`, `Tenant`.
- **Fields:** `amount`, `paymentDate`, `installmentNumber`, `status` (Paid, Pending, Overdue).
- **Breakdown:** Track `baseAmount`, `maintenanceAmount`, `lateFeeAmount`.

## 3. Controller & API Layer Architecture

### Lease Agreement Flow
1. **Create Lease:** API to generate a `LeaseAgreement`. Will validate flat `usageType === 'Lease'`, flat availability, and calculate schedule based on `paymentStructure`.
2. **Update Lease Terms:** API to handle contract amendments. Must push old state to `history` array.
3. **Terminate Lease:** Handle early termination, deposit refund calculations, and set flat back to available.

### Lease Payment Flow
1. **Generate Installments:** Logic to pre-generate or dynamically calculate upcoming `LeasePayment` records based on the agreement's `paymentStructure`.
2. **Process Payment:** Handle incoming transactions, update status, apply optional late fees if applicable based on the agreement terms.

### Separation at the Flat Controller
Modify existing flat retrieval APIs (e.g., `getFlatDetailsWithHistory`):
```javascript
if (flat.usageType === "Lease") {
    // Fetch active LeaseAgreement & LeasePayments
} else {
    // Fetch active Assignment & Rent data
}
```

## 4. Maintenance and Late Fees (Optional)
The lease system needs to handle these distinctly from rent:
- **Maintenance:** Stored in `terms.maintenanceCharges`. Can be added to the scheduled installments if `paymentStructure` is periodic.
- **Late Fees:** Stored in `terms.lateFeeDetails`. Will only trigger if `terms.lateFeeApplicable` is true and a `LeasePayment` misses its due date.

## 5. Development Phases
- **Phase 1 (Models):** Implement schema updates for Building/Flat and create LeaseAgreement/LeasePayment.
- **Phase 2 (Core APIs):** Create CRUD operations for Lease Agreements.
- **Phase 3 (Financial APIs):** Implement Payment generation and processing.
- **Phase 4 (Integration):** Update shared endpoints (Flat Details, Dashboard) to branch logic based on `usageType`.
