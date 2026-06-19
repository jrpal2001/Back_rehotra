# PG Room Change Flow & Postman Testing Guide

This guide describes how the Room Change flow works in the PG Tenancy module, how it interacts with the database models, how it reflects on the PG Reports/Dashboards, and how to verify the entire flow using Postman.

---

## 🗺️ Architectural Flow Diagram

```mermaid
graph TD
    A[Start Room Change Request] --> B{Choose Flow Type}
    
    B -->|Immediate / Mid-Cycle| C[POST /pg/room-change]
    B -->|Scheduled / Cycle-End| D[POST /pg/room-change/schedule]
    
    %% Immediate Flow Details
    C --> C1[Release Old Bed: Set 'Available']
    C --> C2[Occupy New Bed: Set 'Occupied']
    C --> C3[Calculate Prorated Rent Adjustments]
    C3 --> C4[Upsert PgExpense: 'Room Change Rent Adjustment']
    C4 --> C5[Adjust Current Cycle Active PgBill Dues]
    C5 --> C6[Log PgRoomChange History]
    C6 --> C7[Update Active PgCheckIn Bed & Rent]
    
    %% Scheduled Flow Details
    D --> D1[Validate Target Bed Availability]
    D --> D2[Save Target details to PgCheckIn.pendingUpdates]
    D2 --> D3{Wait for trigger}
    D3 -->|A: Daily Billing Cron / Manual Trigger| E[POST /pg/billing/generate-cycle-bills]
    D3 -->|B: Manual Override / Test Utility| F[POST /pg/room-change/apply-scheduled]
    
    E --> G[Process Swap, Update Check-In, Log Room Change, Generate Bill with New Rent]
    F --> G
```

---

## 🛠️ How It Works (Behind the Scenes)

The system supports two distinct methods for room/bed changes:

### 1. Mid-Cycle Immediate Room Change (`POST /pg/room-change`)
Used when a tenant is relocated to another bed **immediately** mid-cycle.
*   **Bed Swapping**: The system releases the tenant's current bed (sets status to `"Available"`, removes `currentTenant` and `currentCheckIn` references) and occupies the target bed (sets status to `"Occupied"`, sets `currentTenant` and `currentCheckIn` to the active tenant and check-in ID).
*   **Prorated Rent Adjustment**: 
    1.  The active bill covering the current cycle is retrieved.
    2.  The cycle is split into segments based on the change date:
        *   **Segment 1**: Rent rate of the old room for the number of days spent in the old room.
        *   **Segment 2**: Rent rate of the new room for the remaining days of the billing cycle.
    3.  A total targeted cycle rent is calculated from these segments.
    4.  An adjustment amount is derived: `Adjustment = Prorated Cycle Rent - Original Base Rent`.
    5.  A `PgExpense` record of type `"Room Change Rent Adjustment"` is created/updated for this bill:
        *   If the adjustment is positive (rent increase), it increases the bill's `expenseCharges` and `totalPayable`.
        *   If the adjustment is negative (rent decrease), it reduces the bill's `expenseCharges` and `totalPayable`.
*   **Logging**: A historical snapshot is recorded in the `PgRoomChange` collection containing the previous and new building, room, bed, rent, and capacity parameters.

### 2. Scheduled Room Change (`POST /pg/room-change/schedule`)
Used when a tenant is scheduled to change rooms at the **end of their current billing cycle**.
*   **Scheduling**: Instead of executing changes immediately, details are stored inside `checkIn.pendingUpdates` with the target room, bed, custom rent amount, deposit, bed amenities, and an `effectiveDate` (set to the first day of the next billing cycle).
*   **Execution**:
    *   **Automated (Cron)**: During daily billing generation (`/pg/billing/generate-cycle-bills`), if `checkIn.pendingUpdates` is due on or before the next cycle start, the system performs the bed swap, updates the check-in parameters to the new room/bed/rent, logs the `PgRoomChange` document, clears `pendingUpdates`, and generates the next monthly bill using the new rent amount as the `baseRent`.
    *   **Manual Override**: Building owners or managers can force-apply the scheduled change immediately via `/pg/room-change/apply-scheduled`.

---

## 📊 How it Reflects on PG Reports

### 1. Occupancy & Bed Statistics
*   **Building Report (`GET /pg/report/building/:buildingId`)** and **Room Report (`GET /pg/report/room/:roomId`)**:
    *   The occupancy counts (`totalBeds`, `occupiedBeds`, `emptyBeds`, `occupancyPercent`) are computed in real-time by querying `PgBed` documents.
    *   As soon as a room change is processed (immediately for direct changes, or at cycle end/force-apply for scheduled changes), the bed counts shift instantly.
*   **Building Tenants List (`GET /pg/report/building/:buildingId/tenants`)**:
    *   The tenant's record moves from their old room to the new room on the dashboard.

### 2. Financial Metrics
*   **Building & Room Financial Summary**:
    *   For **Immediate Changes**, the prorated rent adjustment is logged as a `PgExpense` of type `"Room Change Rent Adjustment"` linked to the active `PgBill`.
    *   This is captured in the reports under **Expected Expense Charges** (`expectedExpenseCharges`) and **Total Payable** (`totalPayable`).
    *   For **Scheduled Changes**, the new rent rate is billed directly as `baseRent` on the next monthly bill. It will reflect under **Expected Rent** (`expectedRent`) starting from the next cycle's report.

---

## 🚀 Postman Testing Walkthrough

Ensure you pass the **JWT Authorization token** (`Authorization: Bearer <token>`) in the header for all requests. The user initiating these requests must be the **Owner** or **Manager** of the building.

### 📁 Step 1: Preview Room Change (Optional)
Calculate the prorated rent adjustment before making the change.

*   **Role**: Owner / Manager
*   **HTTP Method**: `POST`
*   **URL**: `{{baseUrl}}/pg/room-change/preview`
*   **Headers**: 
    *   `Content-Type: application/json`
*   **Body (JSON)**:
    ```json
    {
      "checkInId": "65e8a7bc7d2a1b001ef0abcd", // Active check-in ID
      "toBedId": "65e8a7bc7d2a1b001ef05678",   // Target available bed ID
      "rentAmount": 9000                       // Optional: Custom rent amount (defaults to new room's rent)
    }
    ```
*   **Expected Response (`200 OK`)**:
    ```json
    {
      "success": true,
      "message": "Room change rent preview calculated successfully.",
      "data": {
        "originalRent": 8500,
        "newRent": 9000,
        "adjustmentAmount": 350,
        "segments": [
          { "rentRate": 8500, "days": 9 },
          { "rentRate": 9000, "days": 21 }
        ],
        "totalDays": 30,
        "targetRentForCycle": 8850
      }
    }
    ```

---

### 📁 Step 2a: Execute Immediate Room Change
Relocate the tenant to the new bed immediately and adjust the current bill.

*   **Role**: Owner / Manager
*   **HTTP Method**: `POST`
*   **URL**: `{{baseUrl}}/pg/room-change`
*   **Headers**: 
    *   `Content-Type: application/json`
*   **Body (JSON)**:
    ```json
    {
      "checkInId": "65e8a7bc7d2a1b001ef0abcd", // Active check-in ID
      "toBedId": "65e8a7bc7d2a1b001ef05678",   // Target available bed ID
      "reason": "Tenant requested single room on lower floor",
      "rentAmount": 9000,                      // Optional: Custom rent amount
      "securityDepositPaid": 12000,            // Optional: New security deposit paid
      "bedAmenities": [                        // Optional: Custom bed amenities
        { "name": "Study Table", "count": 1 }
      ]
    }
    ```
*   **Expected Response (`200 OK`)**:
    ```json
    {
      "success": true,
      "message": "Room change completed successfully.",
      "data": {
        "checkIn": {
          "_id": "65e8a7bc7d2a1b001ef0abcd",
          "pgBuilding": "65e8a7bc7d2a1b001ef0bbbb",
          "pgRoom": "65e8a7bc7d2a1b001ef0rrrr",
          "pgBed": "65e8a7bc7d2a1b001ef05678",
          "rentAmount": 9000,
          "status": "Active"
        },
        "roomChange": {
          "_id": "65e8a7bc7d2a1b001ef0cccc",
          "tenant": "65e8a7bc7d2a1b001ef01234",
          "fromRoom": "65e8a7bc7d2a1b001ef0aaaa",
          "toRoom": "65e8a7bc7d2a1b001ef0rrrr",
          "fromBed": "65e8a7bc7d2a1b001ef0oldb",
          "toBed": "65e8a7bc7d2a1b001ef05678",
          "fromRent": 8500,
          "toRent": 9000,
          "reason": "Tenant requested single room on lower floor",
          "changeDate": "2026-06-19T09:30:00.000Z"
        },
        "adjustmentAmount": 350
      }
    }
    ```

---

### 📁 Step 2b: Schedule Room Change (Alternative)
Schedule the change to apply automatically at the end of the billing cycle.

*   **Role**: Owner / Manager
*   **HTTP Method**: `POST`
*   **URL**: `{{baseUrl}}/pg/room-change/schedule`
*   **Headers**: 
    *   `Content-Type: application/json`
*   **Body (JSON)**:
    ```json
    {
      "checkInId": "65e8a7bc7d2a1b001ef0abcd", // Active check-in ID
      "toBedId": "65e8a7bc7d2a1b001ef05678",   // Target available bed ID
      "reason": "Upgrading to premium room next cycle",
      "rentAmount": 9500,                      // Optional: Custom rent amount
      "securityDepositPaid": 12000,            // Optional: New security deposit paid
      "bedAmenities": [                        // Optional: Custom bed amenities
        { "name": "Study Table", "count": 1 }
      ]
    }
    ```
*   **Expected Response (`200 OK`)**:
    ```json
    {
      "success": true,
      "message": "Room change scheduled successfully.",
      "data": {
        "_id": "65e8a7bc7d2a1b001ef0abcd",
        "pendingUpdates": {
          "pgRoom": "65e8a7bc7d2a1b001ef0rrrr",
          "pgBed": "65e8a7bc7d2a1b001ef05678",
          "rentAmount": 9500,
          "securityDepositPaid": 12000,
          "bedAmenities": [
            { "name": "Study Table", "count": 1 }
          ],
          "effectiveDate": "2026-07-01T00:00:00.000Z"
        }
      }
    }
    ```

---

### 📁 Step 3: Trigger Billing Cycle / Apply Scheduled Change
Once a room change is scheduled, it can be executed in two ways:

#### Option A: Trigger Bill Generation (Simulates daily cron)
Generates next cycle bills and processes pending room updates due on that cycle start date.

*   **Role**: Owner / Manager / Admin
*   **HTTP Method**: `POST`
*   **URL**: `{{baseUrl}}/pg/billing/generate-cycle-bills`
*   **Expected Response (`200 OK`)**:
    ```json
    {
      "success": true,
      "message": "Billing cycle run processed.",
      "data": {
        "count": 1,
        "bills": [
          {
            "pgCheckIn": "65e8a7bc7d2a1b001ef0abcd",
            "baseRent": 9500, // Reflects the new rent amount
            "pgRoom": "65e8a7bc7d2a1b001ef0rrrr", // Linked to the new room
            "pgBed": "65e8a7bc7d2a1b001ef05678", // Linked to the new bed
            "status": "Pending"
          }
        ]
      }
    }
    ```

#### Option B: Force-Apply Immediately (Manual Override)
Apply the scheduled change immediately without waiting for the billing cycle start.

*   **Role**: Owner / Manager
*   **HTTP Method**: `POST`
*   **URL**: `{{baseUrl}}/pg/room-change/apply-scheduled`
*   **Headers**: 
    *   `Content-Type: application/json`
*   **Body (JSON)**:
    ```json
    {
      "checkInId": "65e8a7bc7d2a1b001ef0abcd" // Active check-in ID
    }
    ```
*   **Expected Response (`200 OK`)**:
    ```json
    {
      "success": true,
      "message": "Scheduled room change applied immediately.",
      "data": {
        "checkIn": {
          "_id": "65e8a7bc7d2a1b001ef0abcd",
          "pgRoom": "65e8a7bc7d2a1b001ef0rrrr",
          "pgBed": "65e8a7bc7d2a1b001ef05678",
          "rentAmount": 9500,
          "pendingUpdates": null
        },
        "roomChange": {
          "_id": "65e8a7bc7d2a1b001ef0dddd",
          "fromRoom": "65e8a7bc7d2a1b001ef0aaaa",
          "toRoom": "65e8a7bc7d2a1b001ef0rrrr",
          "reason": "Scheduled room change applied immediately (manually triggered)"
        }
      }
    }
    ```

---

### 📁 Step 4: Verify Reports & Dashboard Updates

Run these reports to confirm room change details are logged and calculated correctly.

#### 1. Verify Building Occupancy and Financials
*   **HTTP Method**: `GET`
*   **URL**: `{{baseUrl}}/pg/report/building/{{buildingId}}?month=June&year=2026`
*   **Response Details**:
    *   Verify `summary.occupancy.occupiedBeds` and `summary.occupancy.emptyBeds` are updated.
    *   Under `details`, locate the target building and verify `financials.expectedExpenseCharges` includes the prorated adjustment amount (if mid-cycle).
    *   Check `financials.expectedRent` matches the new rent starting from the next cycle.

#### 2. Verify Room-Specific Reports
*   **HTTP Method**: `GET`
*   **URL**: `{{baseUrl}}/pg/report/room/{{roomId}}?month=June&year=2026`
*   **Response Details**:
    *   The `occupancy.beds` list should show the tenant linked to the new bed.
    *   The old room should show the corresponding bed status reset to `"Available"`.
    *   Under `financials.expensesPaid` or `financials.expensesUnpaid`, check that the prorated `"Room Change Rent Adjustment"` expense is listed.

#### 3. Verify Active Tenant Placement
*   **HTTP Method**: `GET`
*   **URL**: `{{baseUrl}}/pg/report/building/{{buildingId}}/tenants?filter=assigned`
*   **Response Details**:
    *   Verify the tenant object inside the `assigned` list shows the new `room` and `bed` properties.

---

### 📁 Step 5: View Current and Scheduled (Next Month) Tenancy Conditions
You can query this endpoint using the tenant's token or the owner/manager token to view a detailed comparison of the current assignment and the scheduled room/bed change details that will take effect next month.

*   **Role**: Owner / Manager / Tenant
*   **HTTP Method**: `GET`
*   **URL**: `{{baseUrl}}/pg/booking/{{checkInId}}/conditions`
*   **Headers**:
    *   `Authorization`: `Bearer {{token}}`
*   **Expected Response (`200 OK`)**:
    ```json
    {
      "success": true,
      "message": "Tenancy conditions retrieved successfully.",
      "data": {
        "checkInId": "6a21bbae1a5f6e4b7b1192fc",
        "currentAssignment": {
          "building": {
            "_id": "6a1e977431ce07c843fd8199",
            "name": "Greenwood coliving PG",
            "buildingAddress": "123 Tech Park Road",
            "buildingCity": "Bengaluru"
          },
          "room": {
            "_id": "6a1e97be31ce07c843fd81a1",
            "roomNumber": "001",
            "floorNo": 0,
            "roomType": "Non-AC",
            "sharingCapacity": 4
          },
          "bed": {
            "_id": "6a1e97be31ce07c843fd81a5",
            "bedCode": "001-B",
            "bedAmenities": [
              { "name": "Wi-Fi", "count": null },
              { "name": "TV", "count": 1 }
            ]
          },
          "rentAmount": 9500,
          "securityDepositPaid": 10000
        },
        "pendingUpdates": {
          "room": {
            "_id": "6a1e97be31ce07c843fd81a1",
            "roomNumber": "001",
            "floorNo": 0,
            "roomType": "Non-AC",
            "sharingCapacity": 4
          },
          "bed": {
            "_id": "6a293540344add9142cb5cfb",
            "bedCode": "001-C",
            "bedAmenities": [
              { "name": "Study Table", "count": 1 }
            ]
          },
          "rentAmount": 9569,
          "securityDepositPaid": 12000,
          "effectiveDate": "2026-06-03T18:30:00.000Z"
        }
      }
    }
    ```

---

### 📁 Step 6: Update Tenancy Conditions Immediately
If you do not want to schedule updates for next month and want to change the rent or amenities of the active assignment **immediately/directly**, you can pass `"immediate": true` in the update payload.

*   **Role**: Owner / Manager
*   **HTTP Method**: `PATCH`
*   **URL**: `{{baseUrl}}/pg/booking/{{checkInId}}/conditions`
*   **Headers**:
    *   `Authorization`: `Bearer {{token}}`
    *   `Content-Type`: `application/json`
*   **Body (JSON)**:
    ```json
    {
      "rentAmount": 9700,                      // Optional: New rent rate to apply immediately
      "bedAmenities": [                        // Optional: New amenities to apply immediately
        { "name": "Study Table", "count": 1 },
        { "name": "Air Purifier", "count": 1 }
      ],
      "immediate": true                        // Apply changes directly/instantly
    }
    ```
*   **Expected Response (`200 OK`)**:
    ```json
    {
      "success": true,
      "message": "Tenancy conditions updated immediately.",
      "data": {
        "addOns": {
          "food": { "enabled": false, "plan": "None", "monthlyCharges": 0 },
          "laundry": { "enabled": false, "monthlyCharges": 0 }
        },
        "pendingUpdates": null,
        "_id": "6a21bbae1a5f6e4b7b1192fc",
        "tenant": "6a17f753a2042157214cd6e3",
        "pgBuilding": "6a1e977431ce07c843fd8199",
        "pgRoom": "6a1e97be31ce07c843fd81a1",
        "pgBed": {
          "_id": "6a293540344add9142cb5cfb",
          "bedCode": "001-C",
          "bedAmenities": [
            { "name": "Study Table", "count": 1 },
            { "name": "Air Purifier", "count": 1 }
          ]
        },
        "checkInDate": "2026-05-04T00:00:00.000Z",
        "rentAmount": 9700,
        "securityDepositPaid": 12000,
        "status": "Active"
      }
    }
    ```

---

### 📁 Step 7: Get Lightweight PG Buildings List (Mini)
Retrieve a lightweight list of owned or managed buildings containing only the name and ID of each building.

*   **Role**: Owner / Manager / Admin
*   **HTTP Method**: `GET`
*   **URL**: `{{baseUrl}}/pg/buildings/mini`
*   **Headers**:
    *   `Authorization`: `Bearer {{token}}`
*   **Expected Response (`200 OK`)**:
    ```json
    {
      "success": true,
      "message": "Buildings list (mini) retrieved successfully.",
      "data": [
        {
          "_id": "6a1e977431ce07c843fd8199",
          "name": "Greenwood coliving PG"
        }
      ],
      "meta": null
    }
    ```
