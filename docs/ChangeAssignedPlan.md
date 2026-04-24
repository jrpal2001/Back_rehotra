# Change Assigned Flow Plan

This plan details the three primary workflows for the Tenant Assignment system: **Initial Assignment Acceptance**, **Reassignment (Lease Renewal)**, and **Mid-Lease Condition Updates**. All owner actions can equivalently be performed by a Manager who is assigned to the flat and has the `tenantAssign` permission.

---

## 1. Initial Assignment Acceptance Flow

Currently, creating an assignment immediately makes the flat unavailable and the tenant active. We are moving to a two-step approval flow.

**Flow Description:**
1. **Trigger:** Owner/Manager assigns a tenant to a flat via the "Assigned API".
2. **State Change:** 
   - A new `Assignment` is created with `status: "Pending Acceptance"`.
   - The flat is temporarily marked as unavailable (to prevent double-booking while waiting for a response), but the tenant is NOT yet fully active.
3. **Notification:** Tenant receives a notification indicating they have a pending assignment request.
4. **Tenant Action (Accept):**
   - Tenant accepts the assignment.
   - Assignment `status` changes to `"Active"`.
   - Tenant is marked as `isActiveTenant = true`.
   - The first Rent record is generated.
   - Owner/Manager receives a success notification.
5. **Tenant Action (Reject):**
   - Tenant rejects the assignment.
   - Assignment `status` changes to `"Cancelled"`.
   - Flat becomes available (`isAvailable = true`) again.
   - Owner/Manager receives a rejection notification.

---

## 2. Reassignment Feature (Lease Renewal for "Fixed and Defined")

This flow occurs when a flat is leased under `Fixed and Defined` conditions and the `leaseEnd` date is approaching (usually 1 month before).

**Flow Description:**
1. **Trigger:** Owner/Manager submits a form to extend the lease, providing a new `leaseEnd` date and potentially new conditions.
2. **State Change:** 
   - The `Assignment` model stores this proposal in a new `pendingUpdates` object with `type: "Reassignment"`.
3. **Notification:** Tenant receives a notification about the proposed lease renewal.
4. **Tenant Action (Assent/Accept):**
   - Tenant accepts the new terms.
   - The `leaseEnd` and conditions are immediately updated on the main `Assignment` model.
   - Owner/Manager receives a success notification.
5. **Tenant Action (Reject):**
   - Tenant rejects the new terms.
   - The `pendingUpdates` object is cleared or marked as rejected.
   - Both Owner/Manager and Tenant receive a notification.
   - **Auto-Unassign / Settlement:** A scheduled Cron Job monitors active assignments. When the actual `leaseEnd` date arrives, the system automatically:
     - Triggers a Settlement creation.
     - Completes the Settlement flow.
     - Unassigns the Tenant from the flat.
     - Sends notifications to both Tenant and Owner/Manager confirming the unassignment.

---

## 3. Update Assigned Conditions (Mid-Lease Update)

This flow occurs in the middle of a `"Fixed and Defined"` lease, or at any time for an `"Until Tenant Leaves"` lease.

**Flow Description:**
1. **Trigger:** Owner/Manager wants to change rent amount, rent increase type, etc. They submit an updated condition form.
2. **State Change:**
   - The system stores these changes in the `Assignment`'s `pendingUpdates` object with `type: "ConditionUpdate"`.
   - An `effectiveDate` is set (typically the start of the next month / next rent period).
3. **Notification:** Tenant receives a notification requesting approval for the new conditions.
4. **Tenant Action (Approve):**
   - Tenant approves the condition update.
   - The `pendingUpdates` status changes to `Approved`.
   - **Cron Job / Rent Generator:** At the `effectiveDate` (the start of the next month), a cron job moves the `pendingUpdates` into the active fields of the `Assignment` (and `Flat` if rent changed), and future rent records use the new conditions.
5. **Tenant Action (Reject):**
   - Tenant rejects the condition update.
   - The `pendingUpdates` object is cleared or marked as rejected.
   - The old conditions continue without interruption.
   - Owner/Manager receives a notification.
