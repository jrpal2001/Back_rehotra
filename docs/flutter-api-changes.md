# React Native / Flutter API Workflow Lifecycle
**Multi-Flat Architecture & Assignment Flow**

This guide documents the end-to-end lifecycle of a tenancy using the new `Assignment` multi-flat architecture. 
Below are **TWO complete flows**:
1. **Flow A**: Standard current month move-in.
2. **Flow B**: Backdated move-in (a lease started 6 months ago).

---

# Flow A: Standard Current Month Workflow
*(Scenario: A tenant is assigned a flat today. They receive the rent, a discount is manually applied, they are late so a late fee accumulates, they pay it, and eventually move out.)*

### 1a. Owner Assigns Tenant
```http
POST /api/v1/flat/assign-tenant
```
**Body:**
```json
{
  "buildingId": "65123...",
  "flatId": "65124...",
  "tenantId": "65125...",
  "rentAmount": 10000,
  "conditions": {
    "rentStartDate": "2024-04-16T00:00:00.000Z", // Starts today
    "moveInDate": "2024-04-16T00:00:00.000Z",
    "lateFee": {
      "enabled": true,
      "frequency": "Weekly", 
      "type": "Percent", 
      "value": 5
    }
  }
}
```
*Action: Assignment created with status `"Pending Acceptance"`.*

### 1b. Tenant Switches into Flat Context & Accepts
*(To get `assignmentId`)*
```http
GET /api/v1/tenant/pending-requests
```
*(Accept the move in)*
```http
POST /api/v1/tenant/assignment/:assignmentId/accept
```
*Action: This instantly generates Month 1 rent.*

### 1c. Monthly Context Dashboard (Rent Query)
```http
GET /api/v1/rent/tenant/:tenantId?assignmentId=66444...
```
*(Returns an invoice for the current month)*:
```json
{
  "_id": "67abcd...",
  "baseRent": 10000,
  "previousBalance": 0,
  "discountAmount": 0,
  "lateFeeAmount": 0,
  "totalPayable": 10000,
  "paymentStatus": "Pending"
}
```

### 1d. Manager Applies a Manual Discount
```http
PUT /api/v1/rent/apply-discount/67abcd...
```
**Body: `{ "discountAmount": 1000 }`**
*Action: `totalPayable` dynamically updates to `9000`.*

### 1e. Due Date Passes & Cron Automates Late Fee
If the due date passes unpaid, the `assignmentCron` automatically steps in.
Based on the conditions set previously: 5% of default `baseRent` applied weekly.
*Action: On day 8 overdue, `lateFeeAmount` jumps from `0` to `500`.*
```json
{
  "totalPayable": 9500, // (base + prev + latefee - discount)
  "paymentStatus": "Overdue"
}
```

### 1f. Tenant Makes Payment
```http
POST /api/v1/payments
```
**Body:**
```json
{
  "rentId": "67abcd...",
  "amountPaid": 9500,
  "paymentMethod": "UPI"
}
```

### 1g. Move Out Settlement & Unassign
```http
POST /api/v1/settlement/initiate
```
**Body:** `{ "tenantId": "...", "flatId": "...", "assignmentId": "66444", "deductions": [] }`

*(Tenant Confirms Settlement)*
```http
POST /api/v1/settlement/:settlementId/confirm
```

*(Owner Fully Vacates Property)*
```http
DELETE /api/v1/flat/unassign-tenant/66444...
```

---

# Flow B: 6-Month Backdated Workflow 
*(Scenario: A tenant physically moved in 6 months ago, but the Owner is digitally uploading the assignment today to catch up on financial records. 6 months of unpaid Rent is generated rapidly and compounded together).*

### 2a. Owner Assigns Tenant Backdated
```http
POST /api/v1/flat/assign-tenant
```
**Body:**
```json
{
  "buildingId": "65123...",
  "flatId": "65124...",
  "tenantId": "65125...",
  "rentAmount": 10000,
  "conditions": {
    "rentStartDate": "2023-10-01T00:00:00.000Z", // 🔙 EXACTLY 6 Months Ago
    "moveInDate": "2023-10-01T00:00:00.000Z"
  }
}
```

### 2b. Tenant Accepts Initialization
```http
POST /api/v1/tenant/assignment/:assignmentId/accept
```
*Action: Instantly creates rent for Month 1 (October). Since October is already deeply in the past, its `paymentStatus` registers as `"Overdue"`.*

### 2c. Cron Simulates Catch-Up
The backend monthly rent cron (`ensureCurrentRent`) recognizes that the tenant is 6 months behind. Month 1 (October) remains unpaid, so at the end of October, 10,000 gets pushed to Month 2's `previousBalance`. So Month 2 generates as:
```json
{ "baseRent": 10000, "previousBalance": 10000, "totalPayable": 20000 }
```
This loop replicates across the next 4 months naturally. 
By the time the timeline catches up to the **Current Active Month (Month 6):**
```http
GET /api/v1/rent/tenant/:tenantId?assignmentId=66444...
```
Returns Month 6:
```json
{
  "_id": "67zxy...",
  "baseRent": 10000,
  "previousBalance": 50000, // 💵 Accurate math! 5 months compounding unpaid
  "totalPayable": 60000,
  "paymentStatus": "Pending" // Current month hasn't reached due date yet!
}
```

### 2d. Paying Bulk Historical Catch-Up
If the tenant pays the full sum today:
```http
POST /api/v1/payments
```
**Body:**
```json
{
  "rentId": "67zxy...", // Passing Current Month 6 ID
  "amountPaid": 60000,
  "paymentMethod": "Cash" // Standard
}
```
*Action: The backend seamlessly tracks their account as fully up to date, successfully syncing their physical ledger into the digital system!*

### 2e. Settlement & Unassign
*(Identical to Flow A)*

### 3. Settlement

Settlement API Integration Guide for Flutter
This document outlines the various settlement flows and the specific backend APIs that the Flutter application should call at each step.

Below, you will find three main scenarios as requested, identifying what the Owner/Manager does and what the Tenant does.

Scenario 1: Smooth Settlement & Unassign (Tenant Accepts)
In this happy path, the owner initiates the settlement, the tenant accepts the terms, and the owner unassigns the tenant.

Owner/Manager Initiates Settlement

Endpoint: POST /api/settlement/initiate
Body: { "assignmentId": "...", "deductions": [...] }
Auth: Owner or Manager token.
Tenant Views the Request

Endpoint: GET /api/settlement/my/:flatId/active
Auth: Tenant token.
Usage: Call this when the tenant opens their flat dashboard to see if there is a pending settlement for them to respond to.
Tenant Accepts the Settlement

Endpoint: POST /api/settlement/:id/respond
Body: { "action": "accept" }
Auth: Tenant token.
What happens: The status changes to tenant_accepted and is now closed.
Owner Checks Settlement Status

Endpoint: GET /api/settlement/flat/:flatId/active OR GET /api/settlement/:id
Auth: Owner/Manager token.
Usage: Poll or refresh this to see that isComplete is true and status is tenant_accepted.
Owner Unassigns the Tenant

Endpoint: PATCH /api/v1/user/owner/unassign/:assignmentId (or /api/v1/user/manager/unassign/... for managers).
Auth: Owner/Manager token.
Usage: Once the settlement is accepted and verified in step 4, the owner can safely trigger the unassign flow.
Scenario 2: Tenant Rejects -> Owner Updates & Resends
In this path, the tenant is unhappy with the deductions. The owner reviews the feedback, updates the deductions, and resends it.

Owner Initiates

Same as Scenario 1, Step 1.
Tenant Rejects the Settlement

Endpoint: POST /api/settlement/:id/respond
Body: { "action": "reject", "reason": "Deductions for painting are too high." }
Auth: Tenant token.
What happens: The state changes to tenant_rejected. At this point, the settlement is technically closed from the tenant's side until the owner acts.
Owner Views Rejection & Reason

Endpoint: GET /api/settlement/:id
Auth: Owner/Manager token.
Usage: The owner will see status: "tenant_rejected" and read tenantRejectionReason to understand the negotiation.
Owner Updates the Deductions

Endpoint: PATCH /api/settlement/:id/deductions
Body: { "deductions": [ { "remark": "Painting", "amount": 200 } ] }
Auth: Owner/Manager token.
Owner Resends to Tenant

Endpoint: POST /api/settlement/:id/resend-to-tenant
Auth: Owner/Manager token.
What happens: The status flips back to owner_requested. The settlement returns to the tenant's court as an active pending request.
Tenant Accepts

The flow resumes from Scenario 1, Step 3.
Scenario 3: Admin Escalation & Final Rejection
If the tenant simply isn't responding, the owner can escalate it. If the tenant still rejects it after the admin forces a deadline, the owner is permanently blocked from resending.

Owner Initiates

Same as Scenario 1, Step 1.
Owner Escalates to Admin (Due to No Tenant Response)

Endpoint: POST /api/settlement/:id/send-to-admin
Auth: Owner/Manager token.
What happens: Status becomes escalated_to_admin.
Admin Steps In

Endpoint: POST /api/settlement/:id/send-to-tenant
Body: { "hours": 48 } (Give tenant 48 hours to respond)
Auth: Admin token.
What happens: Status becomes admin_sent_to_tenant.
Tenant Rejects the Settlement (Final)

Endpoint: POST /api/settlement/:id/respond
Body: { "action": "reject", "reason": "The price is still unfair" }
Auth: Tenant token.
What happens: The status becomes tenant_rejected. However, because the admin was involved, the backend permanently tags this with resolutionSource: "tenant_after_admin". At this point, the Admin receives a notification about the rejection, and the Tenant receives a push notification containing the Support/Admin contact info to settle the matter offline.

Owner Attempts to Update/Resend (Backend Validation Blocks This)

Endpoint: PATCH /api/settlement/:id/deductions OR POST /api/settlement/:id/resend-to-tenant
Result: The backend strictly throws a 400 Bad Request with the message: "Cannot resend settlement. This settlement was rejected by the tenant after admin mediation and is final. Please contact support."
Flutter Action: Flutter should catch this 400 error and show a dialog/toast explaining that admin-mediated rejections cannot be renegotiated through the app—support must be contacted.

Admin Manually Resolves (After Offline Negotiation)

Endpoint: POST /api/settlement/:id/admin-resolve
Auth: Admin token.
Requirement: Can only be executed on a settlement that has `resolutionSource: "tenant_after_admin"`.
What happens: The admin marks the settlement as resolved ("admin_auto_accepted"). The owner is now unblocked and can immediately proceed to unassign the tenant as normal.

Scenario 4: Admin Timeout Auto-Accept
If the admin sends the settlement with a required deadline and the tenant provides no response at all, the settlement will be automatically accepted once the time expires.

Owner Initiates
Same as Scenario 1, Step 1.

Owner Escalates to Admin (Due to No Tenant Response)
Endpoint: POST /api/settlement/:id/send-to-admin
Auth: Owner/Manager token.
What happens: Status becomes escalated_to_admin.

Admin Steps In
Endpoint: POST /api/settlement/:id/send-to-tenant
Body: { "hours": 48 } (Give tenant 48 hours to respond)
Auth: Admin token.
What happens: Status becomes admin_sent_to_tenant.

Tenant Gives No Response (Time Expires)
Action: No API is called by the frontend. The backend cron job (`autoAcceptExpiredSettlements`) runs periodically.
What happens: Once the 48 hours pass, the cron job automatically changes the status to admin_auto_accepted (which is a completed/closed state). It tags resolutionSource as "admin_auto". The Owner/Manager can then proceed to unassign the tenant as they normally would in Scenario 1.

API Summary Quick-Reference (GETs)
Whenever you need to render the UI, use these GET endpoints to fetch the state:

For Dashboard Listing (Owner/Manager): GET /api/settlement/flat/:flatId (Returns a list of all settlements for a specific flat, both active and historical)

For Active Settlement Banner (Owner/Manager): GET /api/settlement/flat/:flatId/active (Returns only the current open/active settlement)

For Tenant's Screen: GET /api/settlement/my/:flatId/active (Returns the settlement the tenant needs to act on)

For Specific Details: GET /api/settlement/:id (Returns the full document, including deductions, statuses, reasons, and timestamps)



1. In which API does the Admin send their contact info?
The admin does not have to call any manual API to send their contact info—it is completely automated! When the Tenant explicitly taps the reject button for the final time (POST /api/settlement/:id/respond), the backend catches that it was sent by an admin and instantly fires notifySettlementSupportContact. This automatically pushes your system's SUPPORT_PHONE directly to the tenant's phone so they can contact you/support without you having to lift a finger.

2. How does the Admin forcefully accept the settlement after offline talks?
Previously we lacked an API for the Admin to force-close an offline problem, but I just built one for you.

I added a brand new API just for Admin use:

Endpoint: POST /api/settlement/:id/admin-resolve
What it does: Allows the admin to instantly change the status of that strictly stubborn settlement to "admin_auto_accepted".
Result: The owner is finally unblocked, and can simply tap "Unassign Tenant" to evict and remove them from the app.