# Change Assigned Todo

- [x] **1. Schema Updates (`src/models/Assignment.model.js`)**
  - [x] Add `"Pending Acceptance"` to the `status` enum array.
  - [x] Add `pendingUpdates` sub-document to support Reassignment and ConditionUpdate proposals (with `type`, `status`, `effectiveDate`, `proposedLeaseEnd`, `proposedRentAmount`, `proposedConditions`, `proposedBy`, `proposedByRole`, `proposedAt`, `respondedAt`).

- [x] **2. Initial Assignment Acceptance Flow**
  - [x] Modify `assignTenant` (in `src/controllers/common.controller.js`):
    - Create `Assignment` with status `"Pending Acceptance"`.
    - Do NOT generate `"Rent"` yet.
    - Keep `flat.isAvailable = false` (to lock the flat) but do not mark `tenant.isActiveTenant = true`. 
    - Send Notification to Tenant for approval.
  - [x] Create `acceptAssignment` API (for Tenant):
    - Update `Assignment` status to `"Active"`.
    - Set `tenant.isActiveTenant = true`.
    - Generate the first `Rent` record.
    - Send success notification to Owner/Manager.
  - [x] Create `rejectAssignment` API (for Tenant):
    - Update `Assignment` status to `"Cancelled"`.
    - Set `flat.isAvailable = true`, etc.
    - Send rejection notification to Owner/Manager.

- [x] **3. Reassignment Feature (Lease Renewal)**
  - [x] Create `proposeReassignment` API (for Owner/Manager):
    - Validate permission (Owner, or Manager with `tenantAssign` on the specific flat).
    - Insert data into `Assignment.pendingUpdates` with type `"Reassignment"`.
    - Send Notification to Tenant.
  - [x] Create `tenantRespondToUpdate` API (for Tenant) — handles both Reassignment and ConditionUpdate:
    - If Approved Reassignment: Copy `proposedLeaseEnd` and conditions to actual fields, clear `pendingUpdates`, notify Owner/Manager.
    - If Rejected: Clear `pendingUpdates`, notify Owner/Manager.
  - [x] Create Cron Job (`AutoUnassignJob` in `src/utils/cron/assignmentCron.js`):
    - Runs daily at 00:30 AM IST.
    - Find all active assignments where `leaseEnd` < today AND leaseType is "Fixed and Defined" and no approved reassignment.
    - For each: Auto-create Settlement, trigger unassign logic, send notifications.

- [x] **4. Update Assigned Conditions (Mid-Lease Update)**
  - [x] Replaced `updateAssignmentConditions` with `proposeConditionUpdate` API (for Owner/Manager):
    - Stop immediate updates if the assignment is active.
    - Instead, validate permissions, and set `Assignment.pendingUpdates` with type `"ConditionUpdate"`.
    - Determine `effectiveDate` (1st of the next month).
    - Send Notification to Tenant.
  - [x] `tenantRespondToUpdate` API also handles ConditionUpdate:
    - If Approved: Set `pendingUpdates.status = "Approved"`.
    - If Rejected: Clear `pendingUpdates`, notify Owner/Manager.
  - [x] Create Monthly Cron Job (`ConditionEffectiveJob` in `src/utils/cron/assignmentCron.js`):
    - Runs daily at 00:45 AM IST.
    - Scans for `pendingUpdates.status === "Approved"` where `effectiveDate` <= today.
    - Applies the new Rent and Conditions to the actual `Assignment` fields.
    - Clears `pendingUpdates`.

- [x] **5. Notifications**
  - [x] `notifyAssignmentPending` — sent to tenant when assignment created.
  - [x] `notifyAssignmentAccepted` — sent to owner/manager when tenant accepts.
  - [x] `notifyAssignmentRejected` — sent to owner/manager when tenant rejects.
  - [x] `notifyReassignmentProposed` — sent to tenant when lease renewal proposed.
  - [x] `notifyConditionUpdateProposed` — sent to tenant when condition update proposed.
  - [x] `notifyUpdateResponse` — sent to owner/manager when tenant responds to any update.
  - [x] `notifyAutoUnassign` — sent to all parties when auto-unassign happens at lease end.

- [x] **6. Routes**
  - [x] `POST /tenant/assignment/:assignmentId/accept`
  - [x] `POST /tenant/assignment/:assignmentId/reject`
  - [x] `GET /tenant/assignment/:assignmentId/pending-update`
  - [x] `POST /tenant/assignment/:assignmentId/respond-update`
  - [x] `POST /owner/assignment/:assignmentId/propose-reassignment`
  - [x] `POST /manager/assignment/:assignmentId/propose-reassignment`
  - [x] `PUT /owner/assignment/:assignmentId/conditions` (now proposes, not direct update)
  - [x] `PUT /manager/assignment/:assignmentId/conditions` (now proposes, not direct update)

- [ ] **7. Verification & Final Polish**
  - [ ] Verify Manager permissions work on all new endpoints.
  - [ ] Verify Mobile App compatibility (ensure backward compatibility for GET APIs).
  - [ ] Test the cron jobs locally by manipulating the system date.
