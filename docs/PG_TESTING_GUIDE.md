# PG System API Postman Testing Guide

This guide outlines the step-by-step flow to test all endpoints within the PG Module. All endpoints require a valid JWT bearer token provided in the `Authorization` header.

## Global Headers
For all requests:
*   **Key**: `Authorization` | **Value**: `Bearer <token>` (JWT Token of the matching role: Owner, Manager, or Tenant)
*   **Key**: `Content-Type` | **Value**: `application/json`

---

## 🛠️ Step-by-Step API Execution Flow

```mermaid
graph TD
    A[1. Onboard Building - Owner] --> B[2. Onboard Room - Owner/Manager]
    B --> C[3. Save Menu Template - Owner/Manager]
    C --> D[4. Propose Booking - Owner/Manager]
    D --> E[5. Confirm Check-In - Owner/Manager]
    E --> F[6. Save Menu Override - Owner/Manager]
    E --> G[7. Log Bed Damage Expense - Owner/Manager]
    E --> H[8. Submit Leave Request - Tenant]
    E --> I[9. Visitor Check-In - Tenant]
    E --> J[10. Submit Complaint - Tenant]
    
    H --> K[11. Approve Leave Request - Owner/Manager]
    G --> L[12. Get Active Bill - Tenant]
    K --> L
    L --> M[13. Log Bill Payment - Owner/Manager]
    E --> N[14. Mid-Cycle Room Change - Owner/Manager]
    E --> O[15. Checkout Tenant - Owner/Manager]
```

---

## Phase 1: Onboarding & Configuration (Owner / Manager)

### 1. Onboard Building
*   **Role**: Owner
*   **Method**: `POST`
*   **URL**: `{{baseUrl}}/pg/building/onboard`
*   **Sending Images Options**:

    #### Option A: JSON Body (Already uploaded URLs)
    Provide pre-uploaded image URL strings directly inside the body.
    *   **Body (JSON)**:
        ```json
        {
          "name": "Greenwood Boys PG",
          "description": "Premium boys PG with Wi-Fi and 3 meals daily",
          "buildingAddress": "123 Tech Park Road",
          "buildingCity": "Bengaluru",
          "buildingState": "Karnataka",
          "buildingPinCode": "560103",
          "genderType": "Boys",
          "foodAllowType": "Veg",
          "rules": [
            "No smoking inside the premises",
            "Entry gate closes at 10:30 PM daily"
          ],
          "pgImages": [
            "https://rehotra-bucket.s3.amazonaws.com/buildings/img1.jpg",
            "https://rehotra-bucket.s3.amazonaws.com/buildings/img2.jpg"
          ],
          "buildingLocationImage": "https://rehotra-bucket.s3.amazonaws.com/locations/loc1.jpg",
          "buildingLocation": {
            "type": "Point",
            "coordinates": [77.6103, 12.9348]
          },
          "totalFloors": 4,
          "commonAmenities": [
            { "name": "Gym", "count": 1 },
            { "name": "Washing Machines", "count": 3 },
            { "name": "Wi-Fi router", "count": 6 }
          ],
          "caretaker": {
            "name": "Ramesh Kumar",
            "phone": "9876543210",
            "email": "ramesh@care.com"
          },
          "mealConfig": {
            "breakfast": { "enabled": true, "startTime": "07:30", "endTime": "09:30" },
            "lunch": { "enabled": true, "startTime": "12:30", "endTime": "14:30" },
            "snacks": { "enabled": false, "startTime": "17:00", "endTime": "18:00" },
            "dinner": { "enabled": true, "startTime": "20:00", "endTime": "22:00" }
          }
        }
        ```

    #### Option B: Multipart Form-Data (Direct File Upload in Postman)
    *   Set **Body type** to `form-data`.
    *   **File parameters**:
        *   `pgImages` (select type: **File**, select one or more image files to upload)
        *   `buildingLocationImage` (select type: **File**, select one image file to upload)
    *   **Text parameters**:
        *   `name`: `Greenwood Boys PG`
        *   `description`: `Premium boys PG with Wi-Fi`
        *   `buildingAddress`: `123 Tech Park Road`
        *   `buildingCity`: `Bengaluru`
        *   `buildingState`: `Karnataka`
        *   `buildingPinCode`: `560103`
        *   `genderType`: `Boys`
        *   `foodAllowType`: `Veg`
        *   `totalFloors`: `4`
    *   **JSON-Stringified nested parameters**:
        *   `rules`: `["No smoking inside the premises", "Entry gate closes at 10:30 PM daily"]`
        *   `commonAmenities`: `[{"name": "Gym", "count": 1}, {"name": "Washing Machines", "count": 3}]`
        *   `caretaker`: `{"name": "Ramesh Kumar", "phone": "9876543210", "email": "ramesh@care.com"}`
        *   `mealConfig`: `{"breakfast": {"enabled": true, "startTime": "07:30", "endTime": "09:30"}, "lunch": {"enabled": true, "startTime": "12:30", "endTime": "14:30"}, "snacks": {"enabled": false, "startTime": "17:00", "endTime": "18:00"}, "dinner": {"enabled": true, "startTime": "20:00", "endTime": "22:00"}}`
        *   `buildingLocation`: `{"type": "Point", "coordinates": [77.6103, 12.9348]}`

*   **Expected Response**: `201 Created` returning the created building details.
*   *Prerequisite*: Save the returned building `_id` as `buildingId`.

### 2. Onboard Room
*   **Role**: Owner / Manager
*   **Method**: `POST`
*   **URL**: `{{baseUrl}}/pg/room/onboard`
*   **Sending Images Options**:

    #### Option A: JSON Body (Already uploaded URLs)
    *   **Body (JSON)**:
        ```json
        {
          "pgBuilding": "{{buildingId}}",
          "roomNumber": "101",
          "roomType": "AC",
          "bathroomType": "Attached",
          "sharingCapacity": 3,
          "baseRentPerBed": 8500,
          "securityDepositPerBed": 10000,
          "roomAmenities": [
            { "name": "AC", "count": 1 },
            { "name": "Geyser", "count": 1 }
          ],
          "roomImages": [
            "https://rehotra-bucket.s3.amazonaws.com/rooms/room101.jpg"
          ]
        }
        ```

    #### Option B: Multipart Form-Data (Direct File Upload in Postman)
    *   Set **Body type** to `form-data`.
    *   **File parameters**:
        *   `roomImages` (select type: **File**, select one or more image files to upload)
    *   **Text parameters**:
        *   `pgBuilding`: `{{buildingId}}`
        *   `roomNumber`: `101`
        *   `roomType`: `AC`
        *   `bathroomType`: `Attached`
        *   `sharingCapacity`: `3`
        *   `baseRentPerBed`: `8500`
        *   `securityDepositPerBed`: `10000`
    *   **JSON-Stringified nested parameters**:
        *   `roomAmenities`: `[{"name": "AC", "count": 1}, {"name": "Geyser", "count": 1}]`

*   **Expected Response**: `201 Created` returning the saved room details alongside **3 auto-generated beds** (`101-A`, `101-B`, and `101-C`).
*   *Prerequisite*: Save the first bed `_id` as `bedId` and the room `_id` as `roomId`.

### 3. Save Menu Template
*   **Role**: Owner / Manager
*   **Method**: `POST`
*   **URL**: `{{baseUrl}}/pg/menu-template`
*   **Body (JSON)**:
    ```json
    {
      "pgBuilding": "{{buildingId}}",
      "menuItems": [
        { "dayOfWeek": ["Monday", "Thursday"], "mealType": "Breakfast", "menuItem": "Idli, Sambar & Chutney" },
        { "dayOfWeek": ["Tuesday", "Friday"], "mealType": "Breakfast", "menuItem": "Poha & Sev with Sprouts" },
        { "dayOfWeek": ["Wednesday", "Saturday"], "mealType": "Breakfast", "menuItem": "Aloo Paratha & Curd" },
        { "dayOfWeek": ["Sunday"], "mealType": "Breakfast", "menuItem": "Chole Bhature" },

        { "dayOfWeek": ["Monday", "Thursday"], "mealType": "Lunch", "menuItem": "Veg: Paneer Makhani, Rice, Roti, Dal | Non-Veg: Chicken Kadai, Rice, Roti, Dal" },
        { "dayOfWeek": ["Tuesday", "Friday"], "mealType": "Lunch", "menuItem": "Veg: Aloo Gobi Masala, Rice, Roti, Dal Fry | Non-Veg: Egg Curry, Rice, Roti, Dal Fry" },
        { "dayOfWeek": ["Wednesday", "Saturday"], "mealType": "Lunch", "menuItem": "Veg: Kadhai Paneer, Veg Pulav, Roti, Salad | Non-Veg: Egg Masala, Chicken Pulav, Roti, Salad" },
        { "dayOfWeek": ["Sunday"], "mealType": "Lunch", "menuItem": "Veg: Special Paneer Biryani & Veg Raita | Non-Veg: Special Chicken Biryani & Onion Raita" },

        { "dayOfWeek": ["Monday", "Tuesday", "Wednesday"], "mealType": "Snacks", "menuItem": "Tea & Hot Samosa" },
        { "dayOfWeek": ["Thursday", "Friday", "Saturday"], "mealType": "Snacks", "menuItem": "Tea & Mix Veg Pakoda" },
        { "dayOfWeek": ["Sunday"], "mealType": "Snacks", "menuItem": "Tea/Coffee & Grilled Sandwich" },

        { "dayOfWeek": ["Monday", "Wednesday"], "mealType": "Dinner", "menuItem": "Veg: Veg Kolhapuri, Roti, Jeera Rice | Non-Veg: Mutton Curry, Roti, Jeera Rice" },
        { "dayOfWeek": ["Tuesday", "Thursday"], "mealType": "Dinner", "menuItem": "Veg: Mushroom Masala, Roti, Steamed Rice | Non-Veg: Butter Chicken, Roti, Steamed Rice" },
        { "dayOfWeek": ["Friday", "Saturday"], "mealType": "Dinner", "menuItem": "Veg: Kadhai Paneer, Roti, Rice, Dal Tadka | Non-Veg: Fish Curry, Roti, Rice, Dal Tadka" },
        { "dayOfWeek": ["Sunday"], "mealType": "Dinner", "menuItem": "Veg: Dal Makhani, Jeera Rice, Garlic Naan | Non-Veg: Chicken Tikka Masala, Jeera Rice, Garlic Naan" }
      ],
      "mealConfig": {
        "breakfast": { "enabled": true, "startTime": "07:30", "endTime": "09:30" },
        "lunch": { "enabled": true, "startTime": "12:30", "endTime": "14:30" },
        "snacks": { "enabled": false, "startTime": "17:00", "endTime": "18:00" },
        "dinner": { "enabled": true, "startTime": "20:00", "endTime": "22:00" }
      }
    }
    ```
*   **Expected Response**: `200 OK` returning the saved menu template.
*   *Note*: Templates are resolved dynamically. Pre-generating schedule rows in advance is no longer done. If `mealConfig` is provided, it will also automatically configure/update the building's meal timings.

---

## Phase 2: Tenancy Lifecycle (Owner / Manager / Tenant)

### 4. Propose Booking
*   **Role**: Owner / Manager
*   **Method**: `POST`
*   **URL**: `{{baseUrl}}/pg/booking/propose`
*   **Body (JSON)**:
    ```json
    {
      "tenant": "{{tenantId}}", // ObjectId of the Tenant user
      "pgBed": "{{bedId}}",
      "proposedRent": 8500,
      "proposedDeposit": 10000,
      "targetCheckInDate": "2026-06-15"
    }
    ```
*   **Expected Response**: `201 Created` returning the pending `PgBooking` details.
*   *Prerequisite*: Save the booking `_id` as `bookingId`.

### 5. Confirm Check-In
*   **Role**: Owner / Manager
*   **Method**: `POST`
*   **URL**: `{{baseUrl}}/pg/booking/{{bookingId}}/confirm`
*   **Body (JSON)**:
    ```json
    {
      "checkoutDate": "2027-06-14", // Optional expected checkout date
      "addOns": {
        "food": {
          "enabled": true,
          "plan": "3-Meals",
          "monthlyCharges": 3000
        },
        "laundry": {
          "enabled": true,
          "monthlyCharges": 500
        }
      }
    }
    ```
*   **Expected Response**: `200 OK` returning the active `PgCheckIn` record, initial deposit `PgPayment` log, first rent `PgPayment` log, and initial `Paid` `PgBill` cycle.
*   *Prerequisite*: Save the active `PgCheckIn` `_id` as `checkInId`.

### 6. Save Menu Override (Holiday / Special Date Menu)
*   **Role**: Owner / Manager
*   **Method**: `POST`
*   **URL**: `{{baseUrl}}/pg/menu-override`
*   **Body (JSON)**:
    ```json
    {
      "pgBuilding": "{{buildingId}}",
      "date": "2026-06-16",
      "breakfast": "Special Paneer Paratha",
      "lunch": "OFF", // Turn off lunch for a special occasion or holiday
      "snacks": "Samosa",
      "dinner": "Special Thali"
    }
    ```
*   **Expected Response**: `200 OK` returning the saved override document with `isOverride: true`.
*   *Note*: To turn a meal back **"ON"** (revert it to the standard weekly template), you can send the value `"TEMPLATE"` (case-insensitive) for that meal in the request body (e.g. `"lunch": "TEMPLATE"`). The backend will automatically fetch the corresponding template menu for that day of the week and restore it.

---

## Phase 3: Daily Food Operations & Attendance

### 7. Tenant Meal Opt-Out
*   **Role**: Tenant
*   **Method**: `POST`
*   **URL**: `{{baseUrl}}/pg/meal-optout`
*   **Body (JSON)**:
    ```json
    {
      "date": "2026-06-16", // Tomorrow's date
      "mealType": "dinner",
      "optOut": false, // false to eat, true to skip
      "foodChoice": "Veg" // Optional: "Veg" or "Non-Veg". Defaults to tenant's user profile preference.
    }
    ```
*   **Expected Response**: `200 OK` showing `optOutSubmitted: true` and `meals.dinner: "Veg"`.
*   *Note*: The request will fail with `400 Bad Request` if made after the 8:00 PM cutoff time on the day prior. If `optOut` is `true`, `meals.dinner` will be set to `false`.

### 8. Get Mess Portion Counts
*   **Role**: Owner / Manager
*   **Method**: `GET`
*   **URL**: `{{baseUrl}}/pg/building/{{buildingId}}/meal-prep-counts?date=2026-06-16`
*   **Expected Response**: `200 OK` returning headcount statistics:
    ```json
    {
      "success": true,
      "message": "Meal prep portions count retrieved successfully.",
      "data": {
        "date": "2026-06-16",
        "totalStaying": 25,
        "breakfast": { "eating": 23, "skipping": 2, "veg": 18, "nonVeg": 5 },
        "lunch": { "eating": 20, "skipping": 5, "veg": 15, "nonVeg": 5 },
        "snacks": { "eating": 22, "skipping": 3, "veg": 22, "nonVeg": 0 },
        "dinner": { "eating": 24, "skipping": 1, "veg": 19, "nonVeg": 5 }
      }
    }
    ```

---

## Phase 4: Billing, Payments, and Real-Time Expenses

### 9. Log Bed/Room Damage Expense
*   **Role**: Owner / Manager
*   **Method**: `POST`
*   **URL**: `{{baseUrl}}/pg/expense/log`
*   **Body (JSON)**:
    ```json
    {
      "pgBuilding": "{{buildingId}}",
      "pgRoom": "{{roomId}}",
      "pgBed": "{{bedId}}",
      "expenseType": "AC Remote Replacement",
      "amount": 450,
      "description": "Tenant lost the AC remote controller."
    }
    ```
*   **Expected Response**: `201 Created`. Since there is an active check-in at `bedId`, this expense is automatically marked `Paid` and appended to the current cycle's pending bill under `expenseCharges`.

### 10. Get Tenant Bills
*   **Role**: Tenant
*   **Method**: `GET`
*   **URL**: `{{baseUrl}}/pg/my/bills`
*   **Expected Response**: `200 OK` returning invoices. The current cycle invoice will show `expenseCharges` updated by `450` in real-time.
*   *Prerequisite*: Save the active pending bill `_id` as `billId`.

### 11. Log Payment Against Bill
*   **Role**: Owner / Manager
*   **Method**: `POST`
*   **URL**: `{{baseUrl}}/pg/payment/log`
*   **Body (JSON)**:
    ```json
    {
      "pgCheckIn": "{{checkInId}}",
      "pgBill": "{{billId}}",
      "paymentType": "Rent",
      "amount": 8950, // baseRent (8500) + damageExpense (450)
      "paymentMode": "UPI",
      "transactionId": "TXN987654321"
    }
    ```
*   **Expected Response**: `201 Created` returning the saved `PgPayment` containing a unique generated receipt code (e.g. `RNT-XXXXXXXX`). The bill status changes to `Paid`.

---

## Phase 5: Leave Requests & Automatic Discounts

### 12. Submit Leave Request
*   **Role**: Tenant
*   **Method**: `POST`
*   **URL**: `{{baseUrl}}/pg/leave-request`
*   **Body (JSON)**:
    ```json
    {
      "startDate": "2026-06-20",
      "endDate": "2026-06-25",
      "reason": "Traveling home for holidays"
    }
    ```
*   **Expected Response**: `201 Created` returning the pending leave request.
*   *Prerequisite*: Save the leave request `_id` as `leaveRequestId`.

### 13. Approve Leave Request (with Discount)
*   **Role**: Owner / Manager
*   **Method**: `POST`
*   **URL**: `{{baseUrl}}/pg/leave-request/{{leaveRequestId}}/approve`
*   **Body (JSON)**:
    ```json
    {
      "discountAmount": 1000 // Credit to be applied to the next billing invoice
    }
    ```
*   **Expected Response**: `200 OK` confirming the approval. The system automatically upserts daily `PgAttendance` records for June 20th–25th marking the tenant as `Absent` and turning off meal indicators.

---

## Phase 6: Mid-Cycle Changes & Checkout Settlement

### 14. Mid-Cycle Room Change (AC to AC, or sharing capacity changes)
*   **Role**: Owner / Manager
*   **Method**: `POST`
*   **URL**: `{{baseUrl}}/pg/room-change`
*   **Body (JSON)**:
    ```json
    {
      "checkInId": "{{checkInId}}",
      "toBedId": "{{anotherBedId}}", // ObjectId of another available bed
      "reason": "Requested lower floor room"
    }
    ```
*   **Expected Response**: `200 OK` returning the updated check-in, logged `PgRoomChange` snapshot, and calculated pro-rated rent adjustments.

### 15. Checkout Tenant & Deposit Settlement
*   **Role**: Owner / Manager
*   **Method**: `POST`
*   **URL**: `{{baseUrl}}/pg/checkout`
*   **Body (JSON)**:
    ```json
    {
      "checkInId": "{{checkInId}}",
      "checkOutDate": "2026-06-30",
      "deductions": [
        { "reason": "Room wall painting stains", "amount": 800 },
        { "reason": "Water tap damage", "amount": 200 }
      ],
      "remarks": "Check-out completed, room keys returned."
    }
    ```
*   **Expected Response**: `200 OK` returning the completed checkout document. Refund amount will equal `securityDepositPaid - 1000`. The bed status reverts to `"Available"`.

---

## Phase 7: Complaints & Visitor Logs

### 16. Log Visitor Check-In
*   **Role**: Tenant
*   **Method**: `POST`
*   **URL**: `{{baseUrl}}/pg/visitor/check-in`
*   **Body (JSON)**:
    ```json
    {
      "visitorName": "John Doe",
      "relation": "Friend",
      "purpose": "Study session"
    }
    ```
*   **Expected Response**: `201 Created`.
*   *Prerequisite*: Save the visitor `_id` as `visitorId`.

### 17. Log Visitor Check-Out
*   **Role**: Tenant
*   **Method**: `POST`
*   **URL**: `{{baseUrl}}/pg/visitor/{{visitorId}}/check-out`
*   **Expected Response**: `200 OK` updating the checkout timestamp.

### 18. Submit Tenant Complaint
*   **Role**: Tenant
*   **Method**: `POST`
*   **URL**: `{{baseUrl}}/pg/complaint/create`
*   **Body (JSON)**:
    ```json
    {
      "title": "Wi-Fi Signal Low",
      "description": "The signal strength in Room 101 corner is very weak.",
      "priority": "Medium"
    }
    ```
*   **Expected Response**: `201 Created`.
*   *Prerequisite*: Save the complaint `_id` as `complaintId`.

### 19. Get Complaints by Building
*   **Role**: Owner / Manager
*   **Method**: `GET`
*   **URL**: `{{baseUrl}}/pg/building/{{buildingId}}/complaints`
*   **Expected Response**: `200 OK` returning list of active complaints.

### 20. Get Menu Schedule (With Filters)
*   **Role**: Owner / Manager / Tenant
*   **Method**: `GET`
*   **URL**: `{{baseUrl}}/pg/building/{{buildingId}}/menu-schedule`
*   **Query Parameters (Optional)**:
      *   `date`: Fetch menu schedule for a specific date (e.g. `2026-06-16`).
      *   `day`: Filter menu items by day of the week (e.g. `Monday`).
      *   `mealType`: Filter menu items by meal type (e.g. `Breakfast`, `Lunch`, `Snacks`, or `Dinner`).
      *   `startDate` / `endDate`: Fetch menu schedule for a range of dates.
      *   `page`: Fetch menu schedule for a specific 7-day week offset relative to today in IST (e.g., `0` for today to today+6 days, `1` for the next 7 days, `2` for the following 7 days, etc.). Useful for pagination/scrolling weekly view in frontend.
*   **Expected Response**: `200 OK` returning the matched menu schedule objects resolved dynamically in-memory. If an override for a date exists in `PgMenuSchedule`, it is used; otherwise, it falls back to the repeating weekly template. If `mealType` is filtered, each schedule entry will be projected to only return that specific meal description (e.g. under `menuItem`).

### 21. Get Weekly Menu Template
*   **Role**: Owner / Manager / Tenant
*   **Method**: `GET`
*   **URL**: `{{baseUrl}}/pg/building/{{buildingId}}/menu-template`
*   **Expected Response**: `200 OK` returning the base weekly menu template document.

---

## Phase 8: PG Dashboard Metrics (Owner / Manager)

### 22. Get PG Dashboard
*   **Role**: Owner / Manager
*   **Method**: `GET`
*   **URL**: `{{baseUrl}}/pg/dashboard`
*   **Query Parameters (Optional)**:
    *   `date`: Target date for daily food preparation portions calculations in `YYYY-MM-DD` format (e.g., `2026-06-16`). Defaults to today's date in Indian Standard Time (IST).
    *   `month`: Target month name or number for monthly financial metrics (e.g., `June` or `6`). Defaults to current month in IST.
    *   `year`: Target year for monthly financial metrics (e.g., `2026`). Defaults to current year in IST.
*   **Expected Response**: `200 OK` returning aggregated metrics for owned or managed properties:
    ```json
    {
      "success": true,
      "message": "PG Dashboard metrics retrieved successfully.",
      "data": {
        "period": {
          "month": "June",
          "year": 2026,
          "date": "2026-06-16"
        },
        "buildings": { "total": 1, "active": 1, "inactive": 0 },
        "rooms": { "total": 1 },
        "beds": {
          "totalBeds": 3,
          "occupiedBeds": 1,
          "emptyBeds": 2,
          "availableBeds": 2,
          "maintenanceBeds": 0,
          "occupancyPercent": 33
        },
        "rent": {
          "currentMonthTotalRent": { "amount": 11500, "percent": 100, "beds": 1 },
          "currentMonthReceivedRent": { "amount": 11500, "percent": 100, "beds": 1 },
          "currentMonthRemainingRent": { "amount": 0, "percent": 0, "beds": 0 },
          "lastMonthRemainingRent": { "amount": 0, "percent": 0, "beds": 0 }
        },
        "payments": {
          "onTime": { "count": 1, "amount": 11500, "percent": 100, "beds": 1 },
          "late": { "count": 0, "amount": 0, "percent": 0, "beds": 0 }
        },
        "discount": { "amount": 0, "count": 0, "percent": 0, "beds": 0 },
        "bookings": { "total": 1, "pending": 0, "approved": 1, "rejected": 0, "cancelled": 0 },
        "complaints": { "total": 1, "open": 0, "inProgress": 1, "resolved": 0 },
        "leaves": { "total": 1, "pending": 0, "approved": 1, "rejected": 0 },
        "food": {
          "date": "2026-06-16",
          "totalStaying": 1,
          "breakfast": { "eating": 1, "skipping": 0, "veg": 1, "nonVeg": 0 },
          "lunch": { "eating": 1, "skipping": 0, "veg": 1, "nonVeg": 0 },
          "snacks": { "eating": 1, "skipping": 0, "veg": 1, "nonVeg": 0 },
          "dinner": { "eating": 1, "skipping": 0, "veg": 1, "nonVeg": 0 }
        },
        "financials": {
          "collectionEfficiency": 100,
          "breakdown": {
            "baseRent": 8500,
            "foodCharges": 3000,
            "electricityCharges": 0,
            "otherCharges": 0,
            "expenseCharges": 0,
            "previousBalance": 0,
            "discountAmount": 0
          }
        }
      }
    }
    ```
