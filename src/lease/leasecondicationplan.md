# Lease Condition Update API — Final Plan

> **Approved.** Implementation to be done later. This document captures all design decisions.

## Key Design Decisions (from user feedback)

| Decision | Resolution |
|---|---|
| When do new conditions apply? | **After the current `leaseEndDate`** — conditions are stored as `pendingConditions` and applied when lease crosses the end date |
| Maintenance mode change | **Postpaid → Prepaid is NOT allowed.** If any previous balance exists (+/-), it carries forward |
| Tenant notification | **Yes** — send push notification when conditions are updated |
| Recalculate `leaseAmountRemaining`? | **Yes** — same behavior as existing `updateLeaseTerms` |
| Keep old `PATCH /:id/update`? | **Yes** — keep existing `updateLeaseTerms` alongside. New API is `PATCH /:id/conditions` |

---

## Architecture Overview

```
Owner/Manager → PATCH /:id/conditions → Store in pendingConditions + Push history + Notify tenant → 200 OK

Cron (daily): When current date >= leaseEndDate
  → Apply pendingConditions to active fields
  → Regenerate maintenance (if changed)
  → Clear pendingConditions
```

---

## Proposed Changes

### 1. LeaseAgreement Model

#### [MODIFY] src/lease/LeaseAgreement.model.js

Add a new `pendingConditions` field to store upcoming changes:

```js
// 🔮 Pending Conditions (applied after leaseEndDate)
pendingConditions: {
  leaseEndDate: { type: Date, default: null },        // new end date
  leaseAmount: { type: Number, default: null },        // new lease amount
  agreementDocument: { type: String, default: null },  // new document URL
  terms: { type: Object, default: null },              // new terms object
  reason: { type: String, default: null },             // reason for change
  scheduledBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
  scheduledByRole: { type: String, default: null },
  scheduledAt: { type: Date, default: null },
  effectiveAfter: { type: Date, default: null },       // = current leaseEndDate
},
```

Existing `history[]` array stays unchanged — already supports full before/after snapshots.

---

### 2. Service Layer

#### [MODIFY] src/lease/lease.service.js

**Add function: `updateLeaseConditions`**

```
Flow:
1. Validate lease exists, is Active or Pending Acceptance
2. Verify caller is owner/manager of the flat
3. Reject locked fields: flat, leaseStartDate, tenant, building, owner, manager
4. BLOCK postpaid → prepaid switch:
   - If current terms.maintenancePaymentMode === "Postpaid" and body requests "Prepaid" → throw error
5. Take SNAPSHOT of current values (previousSnapshot):
   - leaseEndDate, leaseDurationMonths
   - leaseAmount
   - terms (full object)
   - agreementDocument
6. Build newSnapshot from body (what will apply after leaseEndDate)
7. Store in lease.pendingConditions:
   - All new values from body
   - scheduledBy, scheduledByRole, scheduledAt = now
   - effectiveAfter = lease.leaseEndDate (current end date)
8. Push history entry: { previousSnapshot, newSnapshot, changedBy, reason, changedAt }
9. Save lease
10. Send tenant notification
11. Return lease with pendingConditions visible
```

**Add function: `applyPendingLeaseConditions`** (called by cron or trigger)

```
Flow:
1. Find all leases where:
   - status = "Active"
   - pendingConditions.effectiveAfter <= today
   - pendingConditions is not null/empty
2. For each lease:
   a. Apply pendingConditions to active fields:
      - leaseEndDate → update + recalculate leaseDurationMonths
      - leaseAmount → update + recalculate leaseAmountRemaining
      - terms → deep merge (preserve existing, override changed)
      - agreementDocument → replace (delete old from S3)
   b. Maintenance regeneration (if charges/dueDay changed):
      - Get carry-forward balance from last paid/partially-paid installment
      - Delete future Pending installments
      - Regenerate new schedule with updated charges
      - Set previousBalance on first new installment = carry-forward
      - Run cascadeMaintenancePayments
   c. Sync flat (leaseAmount, leaseMaintenanceAmount, parking, pets, members)
   d. Clear pendingConditions (set to null)
   e. Save lease
```

Export both functions from `leaseService`.

---

### 3. Controller Layer

#### [MODIFY] src/lease/lease.controller.js

Add controller:

```js
/**
 * 🔄 PATCH /lease/:id/conditions
 * Schedule a lease condition update (applies after current leaseEndDate).
 */
export const updateLeaseConditions = asyncHandler(async (req, res) => {
  req.body = parseNestedKeys(req.body);
  if (typeof req.body.terms === "string") {
    req.body.terms = JSON.parse(req.body.terms);
  }

  const result = await leaseService.updateLeaseConditions({
    leaseId: req.params.id,
    user: req.user,
    userType: req.userType,
    body: req.body,
  });

  return res.status(200).json(
    ApiResponse.success(result, "Lease conditions scheduled for update after current lease period.")
  );
});
```

---

### 4. Routes

#### [MODIFY] src/lease/lease.routes.js

Add route:
```js
router.patch("/:id/conditions", updateLeaseConditions);
```

Keep existing `router.patch("/:id/update", updateLeaseTerms);` as is.

---

### 5. Notification

#### [MODIFY] src/services/notification.service.js

Add function `notifyLeaseConditionsUpdated(tenantId, details)`:
- Title: "Lease Conditions Updated"
- Body: "Your lease conditions for {flatNumber} have been updated. New terms will apply after {effectiveAfter}."
- Save to Notification model so tenant can see it even if logged out

---

### 6. Cron Job (apply pending conditions)

#### [NEW] Add to existing cron setup or create trigger

A daily cron (or called at billing time) that runs `applyPendingLeaseConditions()`:
- Finds all active leases with non-null `pendingConditions` where `effectiveAfter <= today`
- Applies the conditions and clears `pendingConditions`

---

## Updatable Fields Summary

| Field | Immediate or Pending? | Notes |
|---|---|---|
| `leaseEndDate` | Pending (after current end) | Recalculates `leaseDurationMonths` |
| `leaseAmount` | Pending | Recalculates `leaseAmountRemaining` on apply |
| `agreementDocument` | Pending | Old S3 file deleted on apply |
| `terms.maintenanceIncluded` | Pending | |
| `terms.maintenanceCharges` | Pending | Triggers maintenance regeneration on apply |
| `terms.maintenanceDueDay` | Pending | Triggers maintenance regeneration on apply |
| `terms.maintenancePaymentMode` | Pending | ⛔ Postpaid → Prepaid **blocked** |
| `terms.lateFee.*` | Pending | enabled, frequency, type, value |
| `terms.electricityIncluded` | Pending | |
| `terms.waterIncluded` | Pending | |
| `terms.penaltyClause` | Pending | |
| `terms.penaltyAmount` | Pending | |
| `terms.customTerms` | Pending | |
| `terms.parking.*` | Pending | car, bike, auto |
| `terms.totalMembers` | Pending | |
| `terms.petsAllowed` | Pending | |
| `terms.foodPreference` | Pending | |

### Locked Fields (cannot be changed)

| Field | Reason |
|---|---|
| `flat` | Core relationship — cannot move tenant |
| `leaseStartDate` | Historical record — cannot backdate |
| `tenant` | Use terminate + create new lease instead |
| `building`, `owner`, `manager` | Derived from flat |

---

## Maintenance Balance Carry-Forward Rules

> **IMPORTANT:** When maintenance conditions change and new installments are generated:

1. Find the **last paid or partially-paid** installment
2. Calculate its `remainingBalance` (could be positive = unpaid, or negative = overpayment/credit)
3. Set the `previousBalance` of the **first new installment** to this carry-forward value
4. Run `cascadeMaintenancePayments` from the first new installment onward

```
Example:
  Last paid installment: remainingBalance = -500 (overpaid by ₹500)
  First new installment: previousBalance = -500 (₹500 credit applied)
  New totalPayable = maintenanceAmount + previousBalance = 3000 + (-500) = ₹2500
```

---

## API Usage Example

**Request:**
```json
PATCH /lease/:id/conditions
{
  "leaseEndDate": "31-12-2026",
  "leaseAmount": 500000,
  "terms": {
    "maintenanceCharges": 3000,
    "maintenanceDueDay": 5,
    "parking": { "car": "1", "bike": "2" },
    "totalMembers": 3,
    "petsAllowed": true,
    "customTerms": "No loud music after 10 PM"
  },
  "reason": "Lease renewal with updated terms"
}
```

**Response:**
```json
{
  "success": true,
  "data": {
    "_id": "...",
    "status": "Active",
    "pendingConditions": {
      "leaseEndDate": "2026-12-31",
      "leaseAmount": 500000,
      "terms": { "maintenanceCharges": 3000, "..." : "..." },
      "effectiveAfter": "2026-06-30",
      "scheduledBy": "owner_id",
      "scheduledAt": "2026-06-05T..."
    },
    "history": [
      {
        "previousSnapshot": { "leaseAmount": 400000, "terms": { "..." : "..." } },
        "newSnapshot": { "leaseAmount": 500000, "terms": { "..." : "..." } },
        "reason": "Lease renewal with updated terms",
        "changedAt": "2026-06-05T..."
      }
    ]
  },
  "message": "Lease conditions scheduled for update after current lease period."
}
```

---

## Verification Plan

### Automated Tests
- `node --check` on all modified files

### Manual Verification
1. Call `PATCH /lease/:id/conditions` — verify `pendingConditions` stored correctly
2. Verify `history[]` has before/after snapshots
3. Verify locked fields are rejected
4. Verify postpaid → prepaid is blocked
5. Verify tenant receives notification
6. Simulate cron: call `applyPendingLeaseConditions` — verify conditions applied, maintenance regenerated, balance carried forward
7. Call `GET /lease/:id` — verify everything visible
