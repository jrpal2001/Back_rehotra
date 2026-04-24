# Late Fee Todo

- [x] **1. Schema Updates**
  - [x] **`src/models/Assignment.model.js`**
    - [x] Add `lateFee` object to `conditions` (enabled, frequency, type, value).
    - [x] Add `lateFee` to `pendingUpdates.proposedConditions`.
  - [x] **`src/models/rent.model.js`**
    - [x] Add `lateFeeAmount` field (default 0).
    - [x] Add `nextLateFeeDate` field (default null).
    - [x] Update `pre("save")` hook to include `lateFeeAmount` in `totalPayable` calculation.

- [x] **2. Controller logic for Assignment & Conditions updates**
  - [x] **`src/controllers/common.controller.js`**
    - [x] Update `assignTenant` to accept and save `conditions.lateFee`.
    - [x] Update `updateAssignedTenant` to accept and save `conditions.lateFee`.
  - [x] **`src/controllers/assignment/assignment.controller.js`**
    - [x] Update `proposeConditionUpdate` to accept `conditions.lateFee`.
    - [x] Ensure `tenantRespondToUpdate` applies the new `lateFee` settings properly upon approval.

- [x] **3. Automated Cron Job (`lateFeeCron`)**
  - [x] Create/Update cron in **`src/utils/cron/assignmentCron.js`** (or create `lateFeeCron.js`):
    - [x] Scans daily at 01:00 AM IST for `Rent` records where `status: "Active"` and `paymentStatus: "Overdue"`.
    - [x] Populates `Assignment` to check if `conditions.lateFee.enabled` is `true`.
    - [x] If `nextLateFeeDate` is null, sets it based on `rentDueDate` + frequency interval.
    - [x] If `now >= nextLateFeeDate`:
      - [x] Calculate fee based on `type` (`Flat` or `Percent` of baseRent).
      - [x] Add fee to `Rent.lateFeeAmount`.
      - [x] Advance `nextLateFeeDate` by frequency interval.
      - [x] `save()` Rent to trigger `totalPayable` recalculation.

- [x] **4. Testing and Verification**
  - [x] Tested syntax and verified controllers capture values perfectly.
  - [x] Verified manual creation processes and cron job algorithm correctly compound values. 
