# Lease System Implementation TODO

## Phase 1: Database & Models (Data Layer)
- [ ] **Update `Building` Model:**
  - Add `propertyMode` (`enum: ["Rent", "Lease", "Both"]`, default: `"Rent"`).
- [ ] **Update `Flat` Model:**
  - Add `usageType` (`enum: ["Rent", "Lease"]`, required, default: `"Rent"`).
- [ ] **Create `LeaseAgreement` Model:**
  - File: `src/models/LeaseAgreement.model.js`
  - Implement schema mapping `Tenant`, `Flat`, `Building`, `Owner`, `Manager`.
  - Add financials, dates, `paymentStructure` (`Monthly`, `Quarterly`, `Yearly`, `OneTime`).
  - Add `terms` (optional maintenance charges, optional late fee settings).
  - Add `history` array for state snapshots.
- [ ] **Create `LeasePayment` Model:**
  - File: `src/models/LeasePayment.model.js`
  - Implement schema for tracking individual installments/payments (`amount`, `paymentDate`, `status`, breakdown).

## Phase 2: Core Controllers & APIs (Logic Layer)
- [ ] **Create Lease Agreement Controller (`leaseAgreement.controller.js`):**
  - Implement `createLeaseAgreement` (validate flat `usageType === 'Lease'`, flat is available, set flat to occupied).
  - Implement `getLeaseAgreement` (fetch by ID with populated references).
  - Implement `updateLeaseAgreement` (handle snapshot history on change).
  - Implement `terminateLeaseAgreement` (handle end of contract, set flat to available).
- [ ] **Create Lease Routes (`lease.routes.js`):**
  - Connect controllers to API endpoints.
  - Register route in `server.js` or main router.

## Phase 3: Financial & Payments
- [ ] **Create Lease Payment Controller (`leasePayment.controller.js`):**
  - Implement logic to generate `LeasePayment` records based on the agreement's `paymentStructure`.
  - Implement `processLeasePayment` (handle incoming transactions, update status).
- [ ] **Implement Late Fee & Maintenance Logic:**
  - Add optional maintenance charges to generated installments.
  - Create cron job or dynamic calculator to apply optional late fees to overdue `LeasePayment` records.

## Phase 4: Integration & Branching
- [ ] **Update Flat Details API (`getFlatDetailsWithHistory` in `flat.controller.js`):**
  - Add conditional logic: `if (flat.usageType === "Lease") { ... } else { ... }`.
  - Fetch and format `LeaseAgreement` and `LeasePayment` data for lease flats instead of `Assignment` data.
- [ ] **Update Dashboard/Reporting APIs:**
  - Ensure dashboard stats correctly aggregate both Rent and Lease flats.
  - Prevent Lease flats from appearing in rent-specific queries.

## Phase 5: Testing & Review
- [ ] Verify flat creation with `usageType` flag.
- [ ] Verify Lease Agreement creation does not interact with the `Assignment` collection.
- [ ] Verify Flat Details API correctly returns isolated lease vs. rent data.
- [ ] Test snapshot history logic during a lease term update.
