# Late Fee Automation System

## Overview
This plan outlines the architecture for introducing an optional, automated late fee mechanic for tenant assignments. When a tenant fails to pay by the due date, the system will start accumulating late fees according to the frequency and amount specified by the owner. At the end of the month, any unpaid base rent plus accumulated late fees will roll over into the new month's `previousBalance`. The new month itself will not incur late fees until its own due date has passed.

## 1. Schema Modifications

### `Assignment.model.js` Modifications
We will add a new `lateFee` object to the `conditions` object, and also to the `pendingUpdates.proposedConditions` object, so it can be enabled during initial assignment or modified mid-lease.

```javascript
lateFee: {
  enabled: { type: Boolean, default: false },
  frequency: { type: String, enum: ["Daily", "Weekly", "Monthly"], default: "Weekly" },
  type: { type: String, enum: ["Flat", "Percent"], default: "Flat" },
  value: { type: Number, default: 0 }
}
```

### `rent.model.js` Modifications
We need to track how much late fee has been accumulated for a specific rent record to correctly calculate the `totalPayable`, and we need a timer to know when to run the next accumulation.

```diff
  // 💰 Rent details
  baseRent: { type: Number, required: true },
  previousBalance: { type: Number, default: 0 },
  maintenanceCharges: { type: Number, default: 0 },
  expenses: { type: Number, default: 0 },
  discountAmount: { type: Number, default: 0, min: 0 },
+ lateFeeAmount: { type: Number, default: 0 }, // Total late fees accumulated THIS month

  // 📆 Due & delay info
  rentDueDate: { type: Date, required: true },
  lastPaymentDate: { type: Date, default: null },
  delayDays: { type: Number, default: 0 },
+ nextLateFeeDate: { type: Date, default: null } // When the cron should apply the next fee
```

The `pre("save")` hook in `rent.model.js` will also be updated:
`this.totalPayable = this.baseRent + this.previousBalance + this.maintenanceCharges + this.expenses + this.lateFeeAmount - this.discountAmount`

## 2. Controller Updates

### `src/controllers/common.controller.js` (`assignTenant`, `updateAssignedTenant`)
- Update the assignment creation logic to read and store `conditions.lateFee` from the frontend request.
- Ensure the legacy `tenant.conditions` is also updated for backward compatibility.

### `src/controllers/assignment/assignment.controller.js` (`proposeConditionUpdate`)
- Update the mid-lease condition proposal system to allow the owner/manager to propose changes to the late fee rules. The tenant will need to approve these changes as usual.

## 3. Automation (Cron Job)

### `src/utils/cron/assignmentCron.js` (or a dedicated `lateFeeCron.js`)
We will create a daily cron job that runs shortly after midnight (e.g., 01:00 AM IST) after the system has already safely marked expired rents as "Overdue" (which happens at 00:00).

**Cron Logic Requirements:**
1. Fetch all `Rent` records where `status: "Active"` and `paymentStatus: "Overdue"`.
2. Populate the `Assignment` to check `conditions.lateFee.enabled`.
3. If `lateFee` is NOT enabled, skip.
4. If `nextLateFeeDate` is `null`, initialize it. (For example, if the due date was the 15th, and frequency is Weekly, the first `nextLateFeeDate` is the 22nd).
5. If `now >= nextLateFeeDate`:
   - Calculate the fee amount based on `lateFee.type` (`Flat` vs `Percent`).
   - Add the fee to `Rent.lateFeeAmount`.
   - Calculate the exact *next* timestamp by adding the frequency (1 day, 7 days, or 1 month) to the current `nextLateFeeDate`.
   - Save the rent record. The `pre-save` hook automatically updates `totalPayable` and `remainingBalance`.

## 4. Rent Generation Continuity (Already Supported)
Because the `lateFeeAmount` increments the `totalPayable` on the overdue rent, when the the monthly `ensureCurrentRent` cron generates the *next* month's rent, it will see the `totalPayable` and correctly transfer the unpaid amount (including the late fees) directly into the new month's `previousBalance`. No logic needs to change here! The system naturally supports compounding unpaid balances.
