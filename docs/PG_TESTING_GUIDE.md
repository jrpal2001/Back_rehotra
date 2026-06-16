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
          },
          "cleaningConfig": {
            "enabled": true,
            "cleaningDays": ["Monday", "Wednesday", "Friday"],
            "startTime": "09:00",
            "endTime": "17:00"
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
        *   `cleaningConfig`: `{"enabled": true, "cleaningDays": ["Monday", "Wednesday", "Friday"], "startTime": "09:00", "endTime": "17:00"}`

*   **Expected Response**: `201 Created` returning the created building details.
*   *Prerequisite*: Save the returned building `_id` as `buildingId`.

### 1.1 Get Building Details (Before Update)
*   **Role**: Owner / Manager
*   **Method**: `GET`
*   **URL**: `{{baseUrl}}/pg/building/{{buildingId}}`
*   **Description**: Fetches the complete details of a specific PG building, including computed total rooms and beds, before performing any updates.
*   **Expected Response**: `200 OK`
    ```json
    {
        "success": true,
        "message": "PG Building details retrieved successfully.",
        "data": {
            "_id": "6a1e977431ce07c843fd8199",
            "name": "Greenwood Boys PG",
            "description": "Premium boys PG with Wi-Fi and 3 meals daily",
            "buildingAddress": "123 Tech Park Road",
            "buildingCity": "Bengaluru",
            "buildingState": "Karnataka",
            "buildingPinCode": "560103",
            "totalRooms": 12,
            "totalBeds": 36
        }
    }
    ```

### 1.2 Update PG Building
*   **Role**: Owner / Manager
*   **Method**: `PATCH`
*   **URL**: `{{baseUrl}}/pg/building/{{buildingId}}`
*   **Description**: Updates building fields. Multipart/form-data or JSON parameters are identical to the onboard endpoint options.
*   **Body (JSON)**:
    ```json
    {
      "name": "Greenwood Premium Boys PG"
    }
    ```
*   **Expected Response**: `200 OK` with the updated PG building object.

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

### 2b. Get Room Details by Building (With Search & Filters)
*   **Role**: Owner / Manager
*   **Method**: `GET`
*   **URL**: `{{baseUrl}}/pg/building/{{buildingId}}/rooms-details`
*   **Query Parameters**:
    *   `search` (Optional, string): Search for a specific room number (e.g., `101`).
    *   `minRent` (Optional, number): Minimum base rent per bed.
    *   `maxRent` (Optional, number): Maximum base rent per bed.
    *   `sharing` (Optional, number): Filter by room sharing capacity (e.g., `3`).
    *   `floor` (Optional, number): Filter by floor number (e.g., `1` for 1st floor).
    *   `page` (Optional, number): Page number for pagination (default: `1`).
    *   `limit` (Optional, number): Number of rooms per page (default: `10`).
*   **Expected Response**: `200 OK` returning paginated room details:
    ```json
    {
      "success": true,
      "message": "Room details retrieved successfully.",
      "data": [...], // Array of room objects
      "meta": {
        "total": 1,
        "page": 1,
        "limit": 10,
        "totalPages": 1
      }
    }
    ```

### 2c. Get Room Details (Before Update)
*   **Role**: Owner / Manager
*   **Method**: `GET`
*   **URL**: `{{baseUrl}}/pg/room/{{roomId}}`
*   **Description**: Retrieves the complete details of a specific PG room (including its beds, current active tenants, and past tenants) before performing any updates.
*   **Expected Response**: `200 OK`
    ```json
    {
      "success": true,
      "message": "Room details retrieved successfully.",
      "data": {
        "room": {
          "roomId": "6a1e97be31ce07c843fd81a1",
          "roomNumber": "101",
          "floorNo": 1,
          "roomType": "AC",
          "bathroomType": "Attached",
          "sharingCapacity": 3,
          "baseRentPerBed": 8500,
          "securityDepositPerBed": 10000,
          "roomAmenities": [{"name": "AC", "count": 1}],
          "roomImages": []
        },
        "beds": [...],
        "activeTenants": [...],
        "lastTenants": [...]
      }
    }
    ```

### 2d. Update PG Room
*   **Role**: Owner / Manager
*   **Method**: `PATCH`
*   **URL**: `{{baseUrl}}/pg/room/{{roomId}}`
*   **Description**: Updates room fields (e.g. rent, sharing, amenities, images). Multipart/form-data or JSON parameters are identical to the onboard room options.
*   **Body (JSON)**:
    ```json
    {
      "baseRentPerBed": 9000
    }
    ```
*   **Expected Response**: `200 OK` with the updated PG room object.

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
*   **Expected Response**: `200 OK` returning the saved menu template along with the building's configured `mealConfig` object.
*   *Note*: Templates are resolved dynamically. Pre-generating schedule rows in advance is no longer done. If `mealConfig` is provided, it will also automatically configure/update the building's meal timings.

### 3b. Patch Menu Template (Partial update or single item update)
*   **Role**: Owner / Manager
*   **Method**: `PATCH`
*   **URL**: `{{baseUrl}}/pg/menu-template/{{buildingId}}`
*   **Description**: Partially updates the weekly menu template (e.g. updating menu items list or meal configurations) or updates a specific item inside the template by its ID.
*   **Sending Request Body Options**:

    #### Option A: Update a single item within the master template by its ID
    *   **Body (JSON)**:
        ```json
        {
          "menuItemId": "6a2f929c9ea0e7b08040ff20",
          "menuItem": "Rava Idli, Sambar & Coconut Chutney",
          "dayOfWeek": ["Monday", "Thursday"],
          "mealType": "Breakfast"
        }
        ```

    #### Option B: Update the entire template array or meal configuration
    *   **Body (JSON)**:
        ```json
        {
          "menuItems": [
            { "dayOfWeek": ["Monday", "Thursday"], "mealType": "Breakfast", "menuItem": "Rava Idli, Sambar & Coconut Chutney" }
          ],
          "mealConfig": {
            "breakfast": { "enabled": true, "startTime": "07:30", "endTime": "09:30" }
          }
        }
        ```

    #### Option C: Remove / Delete one or more menu items by their ID
    *   **Body (JSON)**:
        ```json
        {
          "deleteMenuItemIds": [
            "6a2f929c9ea0e7b08040ff20",
            "6a2f929c9ea0e7b08040ff21"
          ]
        }
        ```

    #### Option D: Remove one or more menu items and add new menu items in the same call
    *   **Body (JSON)**:
        ```json
        {
          "deleteMenuItemIds": [
            "6a2f929c9ea0e7b08040ff20"
          ],
          "addMenuItems": [
            {
              "dayOfWeek": ["Monday", "Thursday"],
              "mealType": "Breakfast",
              "menuItem": "Medu Vada & Sambar"
            }
          ]
        }
        ```
*   **Expected Response**: `200 OK` returning the updated menu template details.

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

### 5b. Direct Bed Assignment
*   **Role**: Owner / Manager
*   **Method**: `POST`
*   **URL**: `{{baseUrl}}/pg/booking/direct-assign`
*   **Body (JSON)**:
    ```json
    {
      "tenant": "{{tenantId}}",
      "pgBed": "{{bedId}}",
      "rentAmount": 8500,
      "securityDepositPaid": 10000,
      "checkInDate": "2026-06-04",
      "expectedCheckOutDate": "2027-06-03", // Optional expected checkout date, can be null
      "rentDueDay": 5, // Optional: Specific day of the month for rent due (1-31). Defaults to checkInDate day.
      "bedAmenities": [{"name": "Wi-Fi"}, {"name": "TV", "count": 1}] // Optional amenities list
    }
    ```
*   **Expected Response**: `200 OK` returning the active `PgCheckIn` record and the initial `Pending` `PgBill` cycle. No payments are auto-generated (they should be added manually). Additionally, a Firebase push notification is triggered to the tenant.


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
*   **Option to Turn Off All Meals (Full Day Off)**:
    You can also turn off all meals for the entire day by passing `"fullDayOff": true` in the body:
    ```json
    {
      "pgBuilding": "{{buildingId}}",
      "date": "2026-06-16",
      "fullDayOff": true
    }
    ```
*   **Expected Response**: `200 OK` returning the saved override document with all meals set to `"OFF"`.
*   *Note*: To turn a meal back **"ON"** (revert it to the standard weekly template), you can send the value `"TEMPLATE"` (case-insensitive) for that meal in the request body (e.g. `"lunch": "TEMPLATE"`). The backend will automatically fetch the corresponding template menu for that day of the week and restore it. When a meal is set to `"OFF"`, the daily portion counts will automatically calculate `0` portions to prepare for that meal.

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
      "pgCheckIn": "{{checkInId}}",
      "expenseType": "AC Remote Replacement",
      "amount": 450,
      "description": "Tenant lost the AC remote controller.",
      "isRecurring": false
    }
    ```
*   **Expected Response**: `201 Created`. Since there is an active check-in at `checkInId`, the building, room, and bed are automatically pulled from it. The expense is added to the current billing cycle (or the next cycle if the current cycle is already paid). The expense `status` remains `"Unpaid"` initially.

### 9b. Get Check-In Unpaid Expenses
*   **Role**: Tenant (own tenancy) or Owner / Manager
*   **Method**: `GET`
*   **URL**: `{{baseUrl}}/pg/booking/{{checkInId}}/expenses`
*   **Expected Response**: `200 OK` returning unpaid expenses logged for the current and next calendar months separated into two arrays.
    ```json
    {
      "success": true,
      "message": "Expenses retrieved successfully.",
      "data": {
        "currentMonthExpenses": [
          {
            "_id": "6a21bbae1a5f6e4b7b1192fc",
            "pgCheckIn": "{{checkInId}}",
            "pgBuilding": "{{buildingId}}",
            "pgRoom": "{{roomId}}",
            "pgBed": "{{bedId}}",
            "pgBill": "{{billId}}",
            "expenseType": "AC Remote Replacement",
            "amount": 450,
            "description": "Tenant lost the AC remote controller.",
            "status": "Unpaid",
            "dateLogged": "2026-06-05T08:35:59.000Z"
          }
        ],
        "nextMonthExpenses": []
      }
    }
    ```

### 9c. Remove / Delete Expense
*   **Role**: Owner / Manager
*   **Method**: `DELETE`
*   **URL**: `{{baseUrl}}/pg/expense/{{expenseId}}`
*   **Description**: Deletes a specific expense by ID. If it was already linked to an unpaid bill, the bill's `expenseCharges` and `totalPayable` are automatically recalculated and updated. Deleted expenses associated with paid bills are rejected.
*   **Expected Response**: `200 OK`
    ```json
    {
      "success": true,
      "message": "Expense removed successfully and bill updated.",
      "data": null
    }
    ```

### 9d. Update Expense
*   **Role**: Owner / Manager
*   **Method**: `PATCH`
*   **URL**: `{{baseUrl}}/pg/expense/{{expenseId}}`
*   **Body (JSON)**:
    ```json
    {
      "expenseType": "Updated Expense Type",
      "amount": 500,
      "isRecurring": false
    }
    ```
*   **Description**: Updates a specific expense record. If the expense is linked to an unpaid bill and the amount changes, the bill's `expenseCharges` and `totalPayable` are automatically adjusted. If the linked bill is paid, the update is rejected. If `isRecurring` is toggled from `true` to `false`, the template is marked as `"Paid"` so it stops spawning concrete invoices for future months.
*   **Expected Response**: `200 OK`
    ```json
    {
      "success": true,
      "message": "Expense updated successfully.",
      "data": {
        "_id": "6a21bbae1a5f6e4b7b1192fc",
        "expenseType": "Updated Expense Type",
        "amount": 500,
        "isRecurring": false,
        "status": "Unpaid"
      }
    }
    ```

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
      "pgBill": "{{billId}}", // Resolves pgCheckIn automatically from the bill. Alternatively, pass pgCheckIn and set pgBill to null for deposits.
      "paymentType": "Rent",
      "amount": 8950, // baseRent (8500) + damageExpense (450)
      "paymentMode": "UPI",
      "paymentDate": "2026-06-08T00:00:00.000Z", // Optional. Defaults to current system date.
      "transactionId": "TXN987654321" // Optional.
    }
    ```
*   **Expected Response**: `201 Created` returning the saved `PgPayment` containing a unique generated receipt code (e.g. `RNT-XXXXXXXX`). The bill status changes to `Paid`, and any expenses linked to this bill (`pgBill`) automatically have their status updated to `"Paid"`.

### 11b. Apply Manual Discount to Bill
*   **Role**: Owner / Manager
*   **Method**: `PATCH`
*   **URL**: `{{baseUrl}}/pg/bill/{{billId}}/discount`
*   **Body (JSON)**:
    ```json
    {
      "discountAmount": 190,
      "remarks": "Special promotional discount"
    }
    ```
*   **Description**: Applies a discount amount and remarks directly to a bill. Recalculates the bill's `totalPayable` and status. If the discount exceeds the total charges, the remainder carries forward to the next month's bill as a credit.
*   **Expected Response**: `200 OK` returning the updated bill details.

### 11c. Get Security Deposit Details
*   **Role**: Owner / Manager / Tenant
*   **Method**: `GET`
*   **URL**: `{{baseUrl}}/pg/booking/{{checkInId}}/security-deposit`
*   **Description**: Retrieves the security deposit breakdown (expected total, paid payments sum, remaining balance, and status) along with all logged payment receipts of type `"Security Deposit"`. Enforces permissions to ensure only authorized Owner, Manager, Admin, or the Tenant themselves can view this data.
*   **Expected Response**: `200 OK`
    ```json
    {
      "success": true,
      "message": "Security deposit details retrieved successfully.",
      "data": {
        "total": 10000,
        "paid": 5000,
        "remaining": 5000,
        "status": "Partially Paid",
        "payments": [
          {
            "_id": "6a21bbae1a5f6e4b7b1192fa",
            "pgCheckIn": "{{checkInId}}",
            "tenant": "{{tenantId}}",
            "pgBill": null,
            "paymentType": "Security Deposit",
            "amount": 5000,
            "paymentDate": "2026-06-06T08:35:59.000Z",
            "paymentMode": "UPI",
            "transactionId": "TXN_ABC123XYZ",
            "receiptNumber": "SDP-XXXXXX"
          }
        ]
      }
    }
    ```

### 11d. Get Current PG Rent/Bill Details
*   **Role**: Owner / Manager / Tenant
*   **Method**: `GET`
*   **URL**: `{{baseUrl}}/pg/booking/{{checkInId}}/current-rent`
*   **Description**: Retrieves the monthly PG bill covering the current system date. If no bill covers today's date, it falls back to returning the latest generated bill. Enforces permissions to ensure only authorized Owner, Manager, Admin, or the Tenant themselves can view this data.
*   **Expected Response**: `200 OK`
    ```json
    {
      "success": true,
      "message": "Current PG rent details retrieved successfully.",
      "data": {
        "_id": "6a21bbae1a5f6e4b7b1192fb",
        "pgCheckIn": "{{checkInId}}",
        "tenant": {
          "_id": "{{tenantId}}",
          "fullName": "Amit Sharma",
          "phone": "9876543210",
          "email": "amit@gmail.com"
        },
        "pgBuilding": {
          "_id": "{{buildingId}}",
          "name": "Greenwood Boys PG"
        },
        "pgRoom": {
          "_id": "{{roomId}}",
          "roomNumber": "101"
        },
        "pgBed": {
          "_id": "{{bedId}}",
          "bedCode": "101-A"
        },
        "month": "June",
        "year": 2026,
        "rentStartDate": "2026-06-01T00:00:00.000Z",
        "rentEndDate": "2026-06-30T23:59:59.000Z",
        "dueDate": "2026-06-05T00:00:00.000Z",
        "baseRent": 8500,
        "foodCharges": 0,
        "electricityCharges": 0,
        "otherCharges": 0,
        "expenseCharges": 0,
        "previousBalance": 0,
        "discountAmount": 0,
        "totalPayable": 8500,
        "totalPaid": 0,
        "status": "Pending",
        "remainingBalance": 8500
      }
    }
    ```

---

## Phase 5: Leave Requests & Automatic Discounts

### 12. Submit Leave Request
*   **Role**: Tenant
*   **Method**: `POST`
*   **URL**: `{{baseUrl}}/pg/leave-request`
*   **Body (JSON)**:
    ```json
    {
      "checkInId": "{{checkInId}}",
      "startDate": "2026-06-20",
      "endDate": "2026-06-25",
      "reason": "Traveling home for holidays"
    }
    ```
*   **Expected Response**: `201 Created` returning the pending leave request. A Firebase push notification is also dispatched to the building's Owner and Manager (if mapped).
*   *Prerequisite*: Save the leave request `_id` as `leaveRequestId`.

### 13. Approve Leave Request (with Discount)
*   **Role**: Owner / Manager
*   **Method**: `POST`
*   **URL**: `{{baseUrl}}/pg/leave-request/{{leaveRequestId}}/approve`
*   **Body (JSON)**:
    ```json
    {
      "leaveDiscountAmount": 1000 // Credit to be applied to the next billing invoice
    }
    ```
*   **Expected Response**: `200 OK` confirming the approval. The system automatically upserts daily `PgAttendance` records for June 20th–25th marking the tenant as `Absent` and turning off meal indicators.

### 13b. Get Leave Requests List (Filter by Status)
*   **Role**: Tenant (own requests) or Owner / Manager / Admin
*   **Method**: `GET`
*   **URL**: `{{baseUrl}}/pg/booking/{{checkInId}}/leave-requests`
*   **Query Parameters**:
    *   `status` (optional): Filter requests by status. Case-insensitive, supports slight typos:
        *   `pending` or `painding` maps to `Pending`
        *   `approved` or `aprove` maps to `Approved`
        *   `rejected` or `reject` maps to `Rejected`
*   **Expected Response**: `200 OK`
    ```json
    {
      "success": true,
      "message": "Leave requests retrieved successfully.",
      "data": [
        {
          "_id": "6a21bbae1a5f6e4b7b1192fc",
          "tenant": {
            "_id": "6a17f753a2042157214cd6e3",
            "fullName": "John Doe",
            "phone": "9876543210",
            "email": "john.doe@example.com"
          },
          "pgCheckIn": "6a21bbae1a5f6e4b7b1192fc",
          "pgBuilding": "6a21bbae1a5f6e4b7b1192fd",
          "pgRoom": "6a21bbae1a5f6e4b7b1192fe",
          "pgBed": "6a21bbae1a5f6e4b7b1192ff",
          "startDate": "2026-06-20T00:00:00.000Z",
          "endDate": "2026-06-25T00:00:00.000Z",
          "reason": "Traveling home for holidays",
          "status": "Approved",
          "leaveDiscountAmount": 1000,
          "leaveDiscountApplied": false,
          "approvedBy": {
            "_id": "6a17f753a2042157214cd6e2",
            "fullName": "Jane Owner",
            "role": "owner"
          },
          "createdAt": "2026-06-05T07:00:00.000Z",
          "updatedAt": "2026-06-05T07:10:00.000Z"
        }
      ]
    }
    ```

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

### 14b. Scheduled Room Change (Apply at end of cycle / next billing cycle)
*   **Role**: Owner / Manager
*   **Method**: `POST`
*   **URL**: `{{baseUrl}}/pg/room-change/schedule`
*   **Body (JSON)**:
    ```json
    {
      "checkInId": "{{checkInId}}",
      "toBedId": "{{anotherBedId}}", // ObjectId of another available bed
      "reason": "Upgrade room starting next month",
      "rentAmount": 9500, // Optional: custom monthly rent rate for the target bed
      "securityDepositPaid": 12000, // Optional: updated security deposit paid
      "bedAmenities": [ // Optional: custom amenities for the target bed
        { "name": "Study Table", "count": 1 },
        { "name": "Wardrobe", "count": 1 }
      ]
    }
    ```
*   **Expected Response**: `200 OK` returning the check-in with the scheduled change details stored inside `pendingUpdates`.

### 14c. Preview Room Change Rent (Calculate amount before making change)
*   **Role**: Owner / Manager
*   **Method**: `POST`
*   **URL**: `{{baseUrl}}/pg/room-change/preview`
*   **Body (JSON)**:
    ```json
    {
      "checkInId": "{{checkInId}}",
      "toBedId": "{{anotherBedId}}", // ObjectId of another available bed
      "rentAmount": 6000 // Optional: custom monthly rent rate to calculate proration for
    }
    ```
*   **Expected Response**: `200 OK` returning the calculated proration segments and the total rent adjustment amount.
    ```json
    {
      "success": true,
      "message": "Room change rent preview calculated successfully.",
      "data": {
        "originalRent": 8500,
        "newRent": 5000,
        "adjustmentAmount": -2100,
        "segments": [
          { "rentRate": 8500, "days": 12 },
          { "rentRate": 5000, "days": 18 }
        ],
        "totalDays": 30,
        "targetRentForCycle": 6400
      }
    }
    ```

### 14d. Apply Scheduled Room Change Immediately (Test utility / manual override)
*   **Role**: Owner / Manager
*   **Method**: `POST`
*   **URL**: `{{baseUrl}}/pg/room-change/apply-scheduled`
*   **Body (JSON)**:
    ```json
    {
      "checkInId": "{{checkInId}}"
    }
    ```
*   **Expected Response**: `200 OK` returning the updated check-in, showing that the scheduled room transfer has been immediately applied (bed references swapped, and log created).

### 15. Checkout Tenant & Deposit Settlement
*   **Role**: Owner / Manager
*   **Method**: `POST`
*   **URL**: `{{baseUrl}}/pg/checkout`
*   **Description**: Checks out a tenant and frees their bed. The behavior differs depending on whether the tenant has paid a security deposit:

    #### Flow A: Settlement with Security Deposit (when `securityDepositPaid > 0`)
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
    *   **Expected Response**: `200 OK` returning the completed check-in and the newly created `checkOut` settlement record. Refund amount will equal `securityDepositPaid - totalDeductions`. The bed status reverts to `"Available"`, and the tenant receives a push notification.
        ```json
        {
          "success": true,
          "message": "Checkout and deposit settlement completed.",
          "data": {
            "checkIn": {
              "_id": "{{checkInId}}",
              "status": "Completed",
              "expectedCheckOutDate": "2026-06-30T00:00:00.000Z"
            },
            "checkOut": {
              "_id": "6a21bbae1a5f6e4b7b1192fd",
              "pgCheckIn": "{{checkInId}}",
              "tenant": "{{tenantId}}",
              "checkOutDate": "2026-06-30T00:00:00.000Z",
              "totalDeductions": 1000,
              "deductionBreakdown": [
                { "reason": "Room wall painting stains", "amount": 800 },
                { "reason": "Water tap damage", "amount": 200 }
              ],
              "refundAmount": 9000,
              "remarks": "Check-out completed, room keys returned.",
              "status": "Completed"
            }
          }
        }
        ```

    #### Flow B: Direct Unassignment (when `securityDepositPaid === 0`)
    *   **Body (JSON)**:
        ```json
        {
          "checkInId": "{{checkInId}}",
          "checkOutDate": "2026-06-30",
          "remarks": "No deposit paid. Direct unassign."
        }
        ```
    *   **Expected Response**: `200 OK` returning the completed check-in and `checkOut: null`. Since no deposit was paid, no settlement `PgCheckOut` record is created. The bed status reverts to `"Available"`, and the tenant receives a push notification.
        ```json
        {
          "success": true,
          "message": "Checkout and deposit settlement completed.",
          "data": {
            "checkIn": {
              "_id": "{{checkInId}}",
              "status": "Completed",
              "expectedCheckOutDate": "2026-06-30T00:00:00.000Z"
            },
            "checkOut": null
          }
        }
        ```

### 15b. Get Tenancy Conditions (Before Update)
*   **Role**: Owner / Manager
*   **Method**: `GET`
*   **URL**: `{{baseUrl}}/pg/booking/{{checkInId}}/conditions`
*   **Description**: Retrieves the current rent, current bed amenities, and any already-scheduled updates (`pendingUpdates`) for an active check-in before performing an update.
*   **Expected Response**: `200 OK`
    ```json
    {
      "success": true,
      "message": "Tenancy conditions retrieved successfully.",
      "data": {
        "checkInId": "6a21bbae1a5f6e4b7b1192fc",
        "rentAmount": 8500,
        "bedAmenities": [
          { "name": "Wi-Fi" }
        ],
        "pendingUpdates": null
      }
    }
    ```

### 15c. Update Tenancy Conditions (Schedule for Next Cycle)
*   **Role**: Owner / Manager
*   **Method**: `PATCH`
*   **URL**: `{{baseUrl}}/pg/booking/{{checkInId}}/conditions`
*   **Description**: Updates the rent and amenities of a check-in. The changes are saved as pending updates and are automatically applied from the start date of the next billing cycle (the day after the current bill ends). A push notification is sent to the tenant.
*   **Body (JSON)**:
    ```json
    {
      "rentAmount": 9500,
      "bedAmenities": [
        { "name": "Wi-Fi" },
        { "name": "TV", "count": 1 }
      ]
    }
    ```
*   **Expected Response**: `200 OK` returning the check-in document with `pendingUpdates` schedule.
    ```json
    {
      "success": true,
      "message": "Tenancy conditions updated and scheduled successfully.",
      "data": {
        "_id": "6a21bbae1a5f6e4b7b1192fc",
        "tenant": "6a17f753a2042157214cd6e3",
        "rentAmount": 8500,
        "pendingUpdates": {
          "rentAmount": 9500,
          "bedAmenities": [
            { "name": "Wi-Fi" },
            { "name": "TV", "count": 1 }
          ],
          "effectiveDate": "2026-07-12T00:00:00.000Z"
        }
      }
    }
    ```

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
      "pgCheckIn": "60a1e97be31ce07c843fd81a2", // Optional: Check-in ID (can also pass as checkInId). If omitted, resolves to active check-in.
      "title": "Wi-Fi Signal Low",
      "description": "The signal strength in Room 101 corner is very weak.",
      "priority": "Medium"
    }
    ```
*   **Expected Response**: `201 Created`.
*   *Prerequisite*: Save the complaint `_id` as `complaintId`.
*   *Notification*: Dispatches Firebase push notifications to the owner and the manager of the building.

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
*   **Expected Response**: `200 OK` returning the base weekly menu template document along with the building's configured `mealConfig` object.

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
 
 ### 23. Get PG Dashboard Drill-downs
 *   **Role**: Owner / Manager
 *   **Method**: `GET`
 *   **URLs**:
     *   `{{baseUrl}}/pg/dashboard/beds/rents/total` -> Lists all PG bills of the current month grouped by room
     *   `{{baseUrl}}/pg/dashboard/beds/rents/received` -> Lists PG bills with payments > 0 grouped by room
     *   `{{baseUrl}}/pg/dashboard/beds/rents/pending` -> Lists PG bills with remaining balance > 0 grouped by room
     *   `{{baseUrl}}/pg/dashboard/beds/rents/last-month-pending` -> Lists last month's PG bills with remaining balance > 0 grouped by room
     *   `{{baseUrl}}/pg/dashboard/beds/rents/on-time` -> Lists PG bills paid on/before the due date grouped by room
     *   `{{baseUrl}}/pg/dashboard/beds/rents/late` -> Lists PG bills paid after the due date grouped by room
     *   `{{baseUrl}}/pg/dashboard/beds/rents/discount` -> Lists PG bills where a discount was applied grouped by room
 *   **Query Parameters (Optional)**:
     *   `month`: Target month name or number (e.g., `June` or `6`). Defaults to current month in IST.
     *   `year`: Target year (e.g., `2026`). Defaults to current year in IST.
     *   `search`: Case-insensitive text search matching on tenant name, building name, room number, or bed code.
     *   `page`: Page number for pagination (e.g. `1`). Defaults to `1`.
     *   `limit`: Number of items per page (e.g. `10`). Defaults to `10`.
 *   **Expected Response**: `200 OK` returning an array of Room objects containing nested matching PG bills, along with pagination metadata and totals where applicable:
     ```json
     {
       "success": true,
       "message": "PG received rents fetched successfully.",
       "data": [
         {
           "roomId": "65e8a7bc7d2a1b001ef09012",
           "roomNumber": "101",
           "roomType": "AC",
           "building": {
             "id": "65e8a7bc7d2a1b001ef05678",
             "name": "Greenwood Boys PG",
             "address": "123 Tech Park Road",
             "city": "Bengaluru"
           },
           "bills": [
             {
               "billId": "65e8a7bc7d2a1b001ef0abcd",
               "month": "June",
               "year": 2026,
               "rentStartDate": "2026-06-15T00:00:00.000Z",
               "rentEndDate": "2026-07-14T23:59:59.000Z",
               "dueDate": "2026-06-15T00:00:00.000Z",
               "baseRent": 8500,
               "foodCharges": 3000,
               "electricityCharges": 0,
               "otherCharges": 0,
               "expenseCharges": 0,
               "previousBalance": 0,
               "discountAmount": 0,
               "totalPayable": 11500,
               "totalPaid": 11500,
               "remainingBalance": 0,
               "status": "Paid",
               "bed": {
                 "id": "65e8a7bc7d2a1b001ef03456",
                 "bedCode": "101-A"
               },
               "tenant": {
                 "id": "65e8a7bc7d2a1b001ef01234",
                 "fullName": "Amit Sharma",
                 "phone": "9876543210",
                 "profilePhoto": "https://rehotra-bucket.s3.amazonaws.com/profile.jpg"
               }
             }
           ]
         }
       ],
       "meta": {
         "total": 1,
         "page": 1,
         "limit": 10,
         "totalPages": 1,
         "selectedMonth": 6,
         "selectedYear": 2026,
         "totalReceivedAmount": 11500
       }
     }
     ```
 
 ### 24. Get PG Dashboard Bed Occupancy Drill-downs
 *   **Role**: Owner / Manager
 *   **Method**: `GET`
 *   **URLs**:
     *   `{{baseUrl}}/pg/dashboard/beds/total` -> Lists all beds in the owner's/manager's buildings grouped by room
     *   `{{baseUrl}}/pg/dashboard/beds/occupied` -> Lists all occupied beds grouped by room
     *   `{{baseUrl}}/pg/dashboard/beds/empty` -> Lists all vacant/available or maintenance beds grouped by room
 *   **Query Parameters (Optional)**:
     *   `search`: Case-insensitive text search matching on bed code, room number, building name, or tenant name.
     *   `page`: Page number for pagination (e.g. `1`). Defaults to `1`.
     *   `limit`: Number of beds per page (e.g. `10`). Defaults to `10`.
 *   **Expected Response**: `200 OK` returning an array of Room objects containing nested matching beds, along with pagination metadata:
     ```json
     {
       "success": true,
       "message": "PG occupied beds fetched successfully.",
       "data": [
         {
           "roomId": "65e8a7bc7d2a1b001ef09012",
           "roomNumber": "101",
           "roomType": "AC",
           "baseRentPerBed": 8500,
           "securityDepositPerBed": 10000,
           "building": {
             "id": "65e8a7bc7d2a1b001ef05678",
             "name": "Greenwood Boys PG",
             "address": "123 Tech Park Road",
             "city": "Bengaluru"
           },
           "beds": [
             {
               "bedId": "65e8a7bc7d2a1b001ef03456",
               "bedCode": "101-A",
               "status": "Occupied",
               "tenant": {
                 "id": "65e8a7bc7d2a1b001ef01234",
                 "fullName": "Amit Sharma",
                 "phone": "9876543210",
                 "profilePhoto": "https://rehotra-bucket.s3.amazonaws.com/profile.jpg"
               },
               "checkIn": {
                 "id": "65e8a7bc7d2a1b001ef07890",
                 "checkInDate": "2026-06-15T00:00:00.000Z",
                 "expectedCheckOutDate": "2027-06-14T23:59:59.000Z",
                 "rentAmount": 8500,
                 "securityDepositPaid": 10000
               }
             }
           ]
         }
       ],
       "meta": {
         "total": 1,
         "page": 1,
         "limit": 10,
         "totalPages": 1
       }
     }
     ```

---

## Phase 9: PG To-Let & Status Management (Owner / Manager / Tenant)

### 25. Get Empty Beds Grouped By Room (To-Let Selection Help)
*   **Role**: Owner / Manager
*   **Method**: `GET`
*   **URL**: `{{baseUrl}}/pg/tolet/empty-beds`
*   **Query Parameters (Optional)**:
    *   `pgBuildingId`: ObjectId of a specific building to filter. If not provided, returns empty beds across all owned/managed buildings.
*   **Expected Response**: `200 OK` returning empty beds (both online and offline) grouped by room, with their to-let status:
    ```json
    {
      "success": true,
      "message": "Empty beds grouped by room fetched successfully.",
      "data": [
        {
          "roomId": "65e8a7bc7d2a1b001ef09012",
          "roomNumber": "101",
          "roomType": "AC",
          "floorNo": 1,
          "baseRentPerBed": 8500,
          "securityDepositPerBed": 10000,
          "isOffline": false,
          "building": {
            "id": "65e8a7bc7d2a1b001ef05678",
            "name": "Greenwood Boys PG",
            "city": "Bengaluru",
            "address": "123 Tech Park Road"
          },
          "beds": [
            {
              "bedId": "65e8a7bc7d2a1b001ef03456",
              "bedCode": "101-A",
              "status": "Available",
              "isOffline": false
            }
          ]
        }
      ]
    }
    ```

### 26. Toggle To-Let Status (Offline / Online)
*   **Role**: Owner / Manager
*   **Method**: `PATCH`
*   **URL**: `{{baseUrl}}/pg/tolet/status`
*   **Body (JSON)**:
    ```json
    {
      "targetType": "room", // "room" or "bed"
      "targetId": "65e8a7bc7d2a1b001ef09012",
      "isOffline": true
    }
    ```
*   **Expected Response**: `200 OK` confirming status change:
    ```json
    {
      "success": true,
      "message": "To-let status updated successfully.",
      "data": {
        "message": "Room 101 and all its beds have been marked offline successfully.",
        "targetType": "room",
        "targetId": "65e8a7bc7d2a1b001ef09012",
        "isOffline": true
      }
    }
    ```

### 27. Get Owner/Manager Online Rooms
*   **Role**: Owner / Manager
*   **Method**: `GET`
*   **URL**: `{{baseUrl}}/pg/tolet/owner/rooms`
*   **Query Parameters (Optional)**:
    *   `pgBuildingId`: ObjectId of a specific building to filter.
*   **Expected Response**: `200 OK` returning online rooms and all their beds:
    ```json
    {
      "success": true,
      "message": "Online rooms fetched successfully.",
      "data": [
        {
          "roomId": "65e8a7bc7d2a1b001ef09012",
          "roomNumber": "101",
          "floorNo": 1,
          "roomType": "AC",
          "bathroomType": "Attached",
          "sharingCapacity": 3,
          "baseRentPerBed": 8500,
          "securityDepositPerBed": 10000,
          "isOffline": false,
          "building": {
            "id": "65e8a7bc7d2a1b001ef05678",
            "name": "Greenwood Boys PG",
            "address": "123 Tech Park Road",
            "city": "Bengaluru"
          },
          "beds": [
            {
              "bedId": "65e8a7bc7d2a1b001ef03456",
              "bedCode": "101-A",
              "status": "Available",
              "isOffline": false
            }
          ]
        }
      ]
    }
    ```

### 28. Get Owner's Own Online Buildings
*   **Role**: Owner / Manager
*   **Method**: `GET`
*   **URL**: `{{baseUrl}}/pg/tolet/owner/buildings`
*   **Query Parameters (Optional)**:
    *   `city`: Filter by city
    *   `genderType`: Filter by gender
    *   `search`: Text search matching building name
*   **Expected Response**: `200 OK` returning the owner's/manager's online buildings:
    ```json
    {
      "success": true,
      "message": "Owner's online buildings fetched successfully.",
      "data": [
        {
          "_id": "65e8a7bc7d2a1b001ef05678",
          "name": "Greenwood Boys PG",
          "description": "Premium boys PG",
          "buildingAddress": "123 Tech Park Road",
          "buildingCity": "Bengaluru",
          "buildingState": "Karnataka",
          "buildingPinCode": "560103",
          "genderType": "Boys",
          "foodAllowType": "Veg",
          "pgImages": [],
          "totalFloors": 4,
          "availableBedsCount": 3,
          "availableRoomsCount": 1
        }
      ]
    }
    ```

### 29. Get Other Owners' Online Buildings (Owner/Manager Perspective)
*   **Role**: Owner / Manager
*   **Method**: `GET`
*   **URL**: `{{baseUrl}}/pg/tolet/other-owners/buildings`
*   **Query Parameters (Optional)**:
    *   `city`: Filter by city (e.g. `Bengaluru`)
    *   `genderType`: Filter by gender (e.g. `Boys`, `Girls`, or `Unisex`)
    *   `search`: Text search matching building name
*   **Expected Response**: `200 OK` returning buildings having online available rooms/beds:
    ```json
    {
      "success": true,
      "message": "Other owners' online buildings fetched successfully.",
      "data": [
        {
          "_id": "65e8a7bc7d2a1b001ef05678",
          "name": "Apex Boys PG",
          "description": "Premium Boys Accommodation",
          "buildingAddress": "5th Main Sector 4",
          "buildingCity": "Bengaluru",
          "buildingState": "Karnataka",
          "buildingPinCode": "560102",
          "genderType": "Boys",
          "foodAllowType": "Both",
          "pgImages": [],
          "totalFloors": 3,
          "availableBedsCount": 5,
          "availableRoomsCount": 2
        }
      ]
    }
    ```

### 29. Get Other Owners' Online Rooms (Drill-down Step 2)
*   **Role**: Owner / Manager
*   **Method**: `GET`
*   **URL**: `{{baseUrl}}/pg/tolet/other-owners/buildings/{{buildingId}}/rooms`
*   **Expected Response**: `200 OK` listing online rooms with counts of available beds:
    ```json
    {
      "success": true,
      "message": "Rooms fetched successfully.",
      "data": [
        {
          "roomId": "65e8a7bc7d2a1b001ef09012",
          "roomNumber": "102",
          "floorNo": 1,
          "roomType": "AC",
          "bathroomType": "Attached",
          "sharingCapacity": 2,
          "baseRentPerBed": 9000,
          "securityDepositPerBed": 12000,
          "roomAmenities": [],
          "roomImages": [],
          "availableBedsCount": 1
        }
      ]
    }
    ```

### 30. Get Other Owners' Online Beds (Drill-down Step 3)
*   **Role**: Owner / Manager
*   **Method**: `GET`
*   **URL**: `{{baseUrl}}/pg/tolet/other-owners/rooms/{{roomId}}/beds`
*   **Expected Response**: `200 OK` listing individual available bed codes:
    ```json
    {
      "success": true,
      "message": "Beds fetched successfully.",
      "data": [
        {
          "bedId": "65e8a7bc7d2a1b001ef03456",
          "bedCode": "102-B",
          "status": "Available",
          "bedAmenities": []
        }
      ]
    }
    ```

### 31. Get Online Buildings (Tenant Perspective)
*   **Role**: Tenant
*   **Method**: `GET`
*   **URL**: `{{baseUrl}}/pg/tolet/tenant/buildings`
*   **Query Parameters (Optional)**: Same as other owners' buildings filter.
*   **Expected Response**: `200 OK` listing all active PGs with available online spaces.

### 32. Get Online Rooms (Tenant Perspective Drill-down Step 2)
*   **Role**: Tenant
*   **Method**: `GET`
*   **URL**: `{{baseUrl}}/pg/tolet/tenant/buildings/{{buildingId}}/rooms`

### 33. Get Online Beds (Tenant Perspective Drill-down Step 3)
*   **Role**: Tenant
*   **Method**: `GET`
*   **URL**: `{{baseUrl}}/pg/tolet/tenant/rooms/{{roomId}}/beds`

### 34. Get PG Tenants List (Paginated & Searchable)
*   **Role**: Owner / Manager / Admin
*   **Method**: `GET`
*   **URL**: `{{baseUrl}}/pg/tenants`
*   **Query Parameters**:
    *   `page`: Page number (default: `1`)
    *   `limit`: Number of items per page (default: `10`)
    *   `search`: Query to filter by name (`fullName`), phone number (`phone`), or Rehotra ID (`rehotraID`).
    *   `buildingId`: Optional ObjectId filter to scope to a specific building.
*   **Expected Response**: `200 OK`
    ```json
    {
      "success": true,
      "message": "Tenants retrieved successfully.",
      "data": {
        "tenants": [
          {
            "_id": "60a1e97be31ce07c843fd81a2",
            "fullName": "Jane Doe",
            "phone": "9876543210",
            "religion": "Hindu",
            "profilePhoto": "https://rehotra-bucket.s3.amazonaws.com/profile-photos/jane.jpg",
            "rehotraID": "REH10023",
            "maritalStatus": "Bachelor"
          }
        ],
        "pagination": {
          "total": 1,
          "page": 1,
          "limit": 10,
          "totalPages": 1
        }
      }
    }
    ```

### 35. Get Buildings list for Bed Assignment
*   **Role**: Owner / Manager
*   **Method**: `GET`
*   **URL**: `{{baseUrl}}/pg/assign-bed/buildings`
*   **Expected Response**: `200 OK` listing the Owner/Manager's buildings with simplified fields:
    ```json
    {
      "success": true,
      "message": "Buildings retrieved successfully for bed assignment.",
      "data": [
        {
          "_id": "60a1e97be31ce07c843fd81a2",
          "name": "Greenwood Boys PG",
          "buildingCity": "Bengaluru",
          "buildingAddress": "123 Tech Park Road"
        }
      ]
    }
    ```

### 36. Get Empty Beds in Building for Bed Assignment
*   **Role**: Owner / Manager
*   **Method**: `GET`
*   **URL**: `{{baseUrl}}/pg/assign-bed/building/{{buildingId}}/empty-beds`
*   **Expected Response**: `200 OK` listing rooms containing only empty (Available) beds:
    ```json
    {
      "success": true,
      "message": "Empty beds grouped by room retrieved successfully.",
      "data": [
        {
          "roomId": "60a1e97be31ce07c843fd81a3",
          "roomNumber": "101",
          "roomType": "AC",
          "floorNo": 1,
          "baseRentPerBed": 8500,
          "securityDepositPerBed": 12000,
          "isOffline": false,
          "building": {
            "id": "60a1e97be31ce07c843fd81a2",
            "name": "Greenwood Boys PG",
            "city": "Bengaluru",
            "address": "123 Tech Park Road"
          },
          "beds": [
            {
              "bedId": "60a1e97be31ce07c843fd81a4",
              "bedCode": "101-A",
              "status": "Available",
              "isOffline": false
            }
          ]
        }
      ]
    }
    ```

---

## Phase 8: PG Building Manager Assignment

### 37. Assign PG Building to Manager
*   **Role**: Owner
*   **Method**: `POST`
*   **URL**: `{{baseUrl}}/pg/building/assign-manager`
*   **Body (JSON)**:
    ```json
    {
      "buildingId": "{{buildingId}}",
      "managerId": "{{managerId}}"
    }
    ```
*   **Description**: Assigns a manager to a specific PG building. Adds the building ID to the manager's `managedBuildings` list and sets `manager` on the `PgBuilding` model.
*   **Expected Response**: `200 OK`
    ```json
    {
      "success": true,
      "message": "Manager assigned successfully to PG building.",
      "data": {
        "buildingId": "6a21bbae1a5f6e4b7b1192fa",
        "managerId": "6a21bbae1a5f6e4b7b1192fb",
        "message": "Manager assigned successfully to PG building"
      }
    }
    ```

### 38. Unassign Manager from PG Building
*   **Role**: Owner
*   **Method**: `PATCH`
*   **URL**: `{{baseUrl}}/pg/building/unassign-manager`
*   **Body (JSON)**:
    ```json
    {
      "buildingId": "{{buildingId}}"
    }
    ```
*   **Description**: Removes the assigned manager from a PG building, setting `manager` on the `PgBuilding` to `null` and removing the building ID from the manager's `managedBuildings` list.
*   **Expected Response**: `200 OK`
    ```json
    {
      "success": true,
      "message": "Manager unassigned successfully from PG building.",
      "data": {
        "buildingId": "6a21bbae1a5f6e4b7b1192fa",
        "message": "Manager unassigned successfully from PG building"
      }
    }
    ```

### 39. Get PG Buildings with Managers
*   **Role**: Owner
*   **Method**: `GET`
*   **URL**: `{{baseUrl}}/pg/owner/pg-buildings-with-managers`
*   **Description**: Retrieves a list of all PG buildings owned by the logged-in owner, showing their name and populated manager details (or `null` if not assigned).
*   **Expected Response**: `200 OK`
    ```json
    {
      "success": true,
      "message": "PG buildings with managers retrieved successfully.",
      "data": [
        {
          "buildingId": "6a21bbae1a5f6e4b7b1192fa",
          "buildingName": "Greenwood Boys PG",
          "manager": {
            "managerId": "6a21bbae1a5f6e4b7b1192fb",
            "managerName": "Rohan Manager",
            "phone": "9876543211",
            "profilePhoto": "https://rehotra-bucket.s3.amazonaws.com/profile-photos/rohan.jpg"
          }
        }
      ]
    }
    ```

---

## Phase 9: Tenant Dashboards & Assigned Beds

### 40. Get Tenant Rent Details
*   **Role**: Tenant / Owner / Manager / Admin
*   **Method**: `GET`
*   **URL**: `{{baseUrl}}/pg/booking/{{checkInId}}/rent-details`
*   **Description**: Returns aggregated rent bill metrics, security deposit breakdown (expected total, paid payments sum, remaining balance, and status), all logged expenses, and leave discounts by check-in ID.
*   **Expected Response**: `200 OK`
    ```json
    {
      "success": true,
      "message": "Rent details retrieved successfully.",
      "data": {
        "checkInId": "6a21bbae1a5f6e4b7b1192fa",
        "totalPayableWithSecurityDeposit": 18500,
        "totalRemainingWithSecurityDeposit": 13500,
        "rent": {
          "billId": "6a21bbae1a5f6e4b7b1192fb",
          "month": "June",
          "year": 2026,
          "baseRent": 8500,
          "totalPayable": 8500,
          "totalPaid": 0,
          "status": "Pending",
          "remainingBalance": 8500
        },
        "securityDeposit": {
          "totalExpected": 10000,
          "totalPaid": 5000,
          "remainingBalance": 5000,
          "status": "Partially Paid",
          "payments": [...]
        },
        "expenses": [...],
        "discounts": [
          {
            "type": "Manual",
            "discountAmount": 190,
            "reason": "Special promotional discount",
            "applied": true
          },
          {
            "type": "Leave",
            "leaveRequestId": "6a21bbae1a5f6e4b7b1192ff",
            "startDate": "2026-06-20T00:00:00.000Z",
            "endDate": "2026-06-25T00:00:00.000Z",
            "reason": "Traveling home for holidays",
            "discountAmount": 1000,
            "applied": false
          }
        ]
      }
    }
    ```

### 41. Get Tenant Assigned Details (Dashboard)
*   **Role**: Tenant / Owner / Manager / Admin
*   **Method**: `GET`
*   **URL**: `{{baseUrl}}/pg/booking/{{checkInId}}/assigned-details`
*   **Description**: Retrieves building specifications, room details (including floor labels), bed details, and tenancy check-in conditions for a check-in ID.
*   **Expected Response**: `200 OK`
    ```json
    {
      "success": true,
      "message": "Assigned details retrieved successfully.",
      "data": {
        "building": {
          "buildingId": "6a21bbae1a5f6e4b7b1192fa",
          "name": "Greenwood Boys PG",
          "buildingAddress": "123 Tech Park Road"
        },
        "room": {
          "roomId": "6a21bbae1a5f6e4b7b1192fb",
          "roomNumber": "101",
          "floorNo": 1,
          "floorLabel": "1st Floor"
        },
        "bed": {
          "bedId": "6a21bbae1a5f6e4b7b1192fc",
          "bedCode": "101-A",
          "status": "Occupied"
        },
        "checkIn": {
          "checkInId": "6a21bbae1a5f6e4b7b1192fd",
          "rentAmount": 8500,
          "securityDepositPaid": 10000,
          "status": "Active"
        }
      }
    }
    ```

### 42. Get All Assigned Beds List
*   **Role**: Tenant / Owner / Manager / Admin
*   **Method**: `GET`
*   **URL**: `{{baseUrl}}/pg/booking/assigned-beds`
*   **Description**: Lists active assigned beds scoped dynamically to the caller's role (Tenants see their own, Owners/Managers see theirs, Admins see all). Includes building name/id, room number/id, bed code/id, check-in ID, and tenant details.
*   **Expected Response**: `200 OK`
    ```json
    {
      "success": true,
      "message": "Assigned beds list retrieved successfully.",
      "data": [
        }
      ]
    }
    ```

---

## Phase 10: PG Financial & Occupancy Reports

These endpoints provide compiled financial summaries, occupancy metrics, and complete payment breakdown details for reporting purposes (including support for multi-payment deposits or installment rent transactions).

### 43. Get PG Building Report
*   **Role**: Owner / Manager / Admin
*   **Method**: `GET`
*   **URL**: `{{baseUrl}}/pg/report/building/{{buildingId}}` (Use `all` in place of `buildingId` to retrieve aggregated reports for all owned/managed PG buildings)
*   **Query Parameters**:
    *   `month` (Optional, string or number): E.g., `June` or `6`.
    *   `year` (Optional, number): E.g., `2026`.
*   **Description**: Retrieves financial summary (expected base rent, food, electric, other charges, total payable, paid, pending, security deposits received, checkout refunds, paid/unpaid expenses, net cash flow) and occupancy statistics (total rooms, total beds, occupied beds, empty beds, occupancy percentage) along with all transaction payment logs for the specified PG building or all buildings.
*   **Expected Response**: `200 OK`
    ```json
    {
      "success": true,
      "message": "Building report retrieved successfully.",
      "data": {
        "period": {
          "month": "June",
          "year": 2026
        },
        "summary": {
          "totalBuildings": 1,
          "financials": {
            "expectedRent": 8500,
            "expectedFood": 3000,
            "expectedElectricity": 0,
            "expectedOther": 500,
            "expectedExpenseCharges": 450,
            "totalDiscounts": 1000,
            "totalPayable": 11450,
            "totalPaid": 11450,
            "totalPending": 0,
            "securityDepositReceived": 10000,
            "securityDepositRefunded": 0,
            "expensesPaid": 450,
            "expensesUnpaid": 0,
            "totalExpenses": 450,
            "netIncome": 21000
          },
          "occupancy": {
            "totalRooms": 1,
            "totalBeds": 3,
            "occupiedBeds": 1,
            "emptyBeds": 2,
            "occupancyPercent": 33
          },
          "payments": [
            {
              "_id": "6a21bbae1a5f6e4b7b1192ff",
              "pgCheckIn": "6a21bbae1a5f6e4b7b1192fd",
              "tenant": {
                "_id": "6a21bbae1a5f6e4b7b1192fe",
                "fullName": "Amit Kumar"
              },
              "paymentType": "Rent",
              "amount": 8950,
              "paymentDate": "2026-06-08T00:00:00.000Z",
              "paymentMode": "UPI",
              "transactionId": "TXN987654321",
              "receiptNumber": "RNT-ABC123XYZ"
            },
            {
              "_id": "6a21bbae1a5f6e4b7b1192fa",
              "pgCheckIn": "6a21bbae1a5f6e4b7b1192fd",
              "tenant": {
                "_id": "6a21bbae1a5f6e4b7b1192fe",
                "fullName": "Amit Kumar"
              },
              "paymentType": "Security Deposit",
              "amount": 10000,
              "paymentDate": "2026-06-06T08:35:59.000Z",
              "paymentMode": "UPI",
              "transactionId": "TXN_ABC123XYZ",
              "receiptNumber": "SDP-XXXXXX"
            }
          ]
        },
        "details": [
          {
            "buildingId": "6a21bbae1a5f6e4b7b1192fa",
            "buildingName": "Greenwood Boys PG",
            "buildingAddress": "123 Tech Park Road",
            "buildingCity": "Bengaluru",
            "financials": { ... },
            "occupancy": { ... },
            "payments": [ ... ]
          }
        ]
      }
    }
    ```

### 44. Get PG Room Report
*   **Role**: Owner / Manager
*   **Method**: `GET`
*   **URL**: `{{baseUrl}}/pg/report/room/{{roomId}}`
*   **Query Parameters**:
    *   `month` (Optional, string or number)
    *   `year` (Optional, number)
*   **Description**: Returns financial, occupancy, and transaction payments history breakdown for a specific room.
*   **Expected Response**: `200 OK`
    ```json
    {
      "success": true,
      "message": "Room report retrieved successfully.",
      "data": {
        "roomId": "6a21bbae1a5f6e4b7b1192fb",
        "roomNumber": "101",
        "floorNo": 1,
        "roomType": "AC",
        "sharingCapacity": 3,
        "baseRentPerBed": 8500,
        "securityDepositPerBed": 10000,
        "period": {
          "month": "June",
          "year": 2026
        },
        "financials": {
          "expectedRent": 8500,
          "expectedFood": 0,
          "expectedElectricity": 0,
          "expectedOther": 0,
          "expectedExpenseCharges": 0,
          "totalDiscounts": 0,
          "totalPayable": 8500,
          "totalPaid": 8500,
          "totalPending": 0,
          "securityDepositReceived": 10000,
          "expensesPaid": 0,
          "expensesUnpaid": 0,
          "totalExpenses": 0,
          "netIncome": 18500
        },
        "occupancy": {
          "totalBeds": 3,
          "occupiedBeds": 1,
          "emptyBeds": 2,
          "occupancyPercent": 33,
          "beds": [
            {
              "bedId": "6a21bbae1a5f6e4b7b1192fc",
              "bedCode": "101-A",
              "status": "Occupied",
              "tenant": {
                "tenantId": "6a21bbae1a5f6e4b7b1192fe",
                "fullName": "Amit Kumar",
                "phone": "9876543210"
              }
            }
          ]
        },
        "payments": [
          {
            "_id": "6a21bbae1a5f6e4b7b1192ff",
            "paymentType": "Rent",
            "amount": 8950,
            "paymentDate": "2026-06-08T00:00:00.000Z",
            "paymentMode": "UPI",
            "receiptNumber": "RNT-ABC123XYZ",
            "tenant": {
              "_id": "6a21bbae1a5f6e4b7b1192fe",
              "fullName": "Amit Kumar"
            }
          }
        ]
      }
    }
    ```

### 45. Get PG Building Tenants List Report
*   **Role**: Owner / Manager
*   **Method**: `GET`
*   **URL**: `{{baseUrl}}/pg/report/building/{{buildingId}}/tenants`
*   **Query Parameters**:
    *   `filter` (Optional, string): E.g., `assigned` (active check-ins), `unassigned` (completed check-ins), or `all` (returns both). Defaults to `all`.
    *   `search` (Optional, string): Search matching tenant name, phone, or email.
*   **Description**: Retrieves assigned active tenants and/or unassigned checked-out tenants for the building, including their detailed individual payment history.
*   **Expected Response**: `200 OK`
    ```json
    {
      "success": true,
      "message": "Tenants list retrieved successfully.",
      "data": {
        "assigned": [
          {
            "checkInId": "6a21bbae1a5f6e4b7b1192fd",
            "checkInDate": "2026-06-04T00:00:00.000Z",
            "rentAmount": 8500,
            "securityDepositPaid": 10000,
            "tenant": {
              "_id": "6a21bbae1a5f6e4b7b1192fe",
              "fullName": "Amit Kumar",
              "phone": "9876543210",
              "email": "amit@gmail.com"
            },
            "room": {
              "roomId": "6a21bbae1a5f6e4b7b1192fb",
              "roomNumber": "101",
              "floorNo": 1,
              "roomType": "AC"
            },
            "bed": {
              "bedId": "6a21bbae1a5f6e4b7b1192fc",
              "bedCode": "101-A"
            },
            "payments": [
              {
                "_id": "6a21bbae1a5f6e4b7b1192ff",
                "paymentType": "Rent",
                "amount": 8950,
                "paymentDate": "2026-06-08T00:00:00.000Z",
                "paymentMode": "UPI",
                "receiptNumber": "RNT-ABC123XYZ"
              }
            ]
          }
        ],
        "unassigned": []
      }
    }
    ```

### 46. Get PG Checkout Settlements Report
*   **Role**: Owner / Manager
*   **Method**: `GET`
*   **URL**: `{{baseUrl}}/pg/report/settlements`
*   **Query Parameters**:
    *   `buildingId` (Optional, string): Filter by building.
    *   `roomId` (Optional, string): Filter by room.
    *   `month` (Optional, string or number): Filter by check-out month.
    *   `year` (Optional, number): Filter by check-out year.
*   **Description**: Retrieves a list of checkout settlement records (`PgCheckOut`) populated with tenant, room, and building details.
*   **Expected Response**: `200 OK`
    ```json
    {
      "success": true,
      "message": "Settlements report retrieved successfully.",
      "data": [
        {
          "checkoutId": "6a21bbae1a5f6e4b7b1193ff",
          "checkOutDate": "2026-06-30T00:00:00.000Z",
          "totalDeductions": 1000,
          "deductionBreakdown": [
            { "reason": "Wall paint damage", "amount": 1000 }
          ],
          "refundAmount": 9000,
          "remarks": "Room keys returned",
          "status": "Completed",
          "tenant": {
            "_id": "6a21bbae1a5f6e4b7b1192fe",
            "fullName": "Amit Kumar",
            "phone": "9876543210"
          },
          "checkIn": {
            "checkInId": "6a21bbae1a5f6e4b7b1192fd",
            "checkInDate": "2026-06-04T00:00:00.000Z",
            "rentAmount": 8500,
            "securityDepositPaid": 10000,
            "building": { "name": "Greenwood Boys PG" },
            "room": { "roomNumber": "101" },
            "bed": { "bedCode": "101-A" }
          }
        }
      ]
    }
    ```

### 47. Get Tenant Self Financial Summary
*   **Role**: Tenant
*   **Method**: `GET`
*   **URL**: `{{baseUrl}}/pg/report/tenant/me`
*   **Description**: Retrieves stay info, active stay financial summary (rent expected vs paid vs pending, security deposits paid, and leave discounts), entire billing history, and a detailed list of all personal transaction payments based on their token.
*   **Expected Response**: `200 OK`
    ```json
    {
      "success": true,
      "message": "Personal stay and financial report retrieved successfully.",
      "data": {
        "hasActiveStay": true,
        "stayDetails": {
          "checkInId": "6a21bbae1a5f6e4b7b1192fd",
          "checkInDate": "2026-06-04T00:00:00.000Z",
          "rentAmount": 8500,
          "building": { "name": "Greenwood Boys PG" },
          "room": { "roomNumber": "101" },
          "bed": { "bedCode": "101-A" }
        },
        "summary": {
          "totalPayable": 8500,
          "totalPaid": 8500,
          "totalPending": 0,
          "totalDiscountReceived": 0,
          "securityDepositPaid": 10000
        },
        "billingHistory": [ ... ],
        "payments": [
          {
            "_id": "6a21bbae1a5f6e4b7b1192ff",
            "paymentType": "Rent",
            "amount": 8950,
            "paymentDate": "2026-06-08T00:00:00.000Z",
            "paymentMode": "UPI",
            "receiptNumber": "RNT-ABC123XYZ"
          }
        ]
      }
    }
    ```

### 48. Get Tenant Self Settlements Report
*   **Role**: Tenant
*   **Method**: `GET`
*   **URL**: `{{baseUrl}}/pg/report/tenant/me/settlements`
*   **Description**: Retrieves personal checkout/settlement records for the authenticated tenant based on their token.
*   **Expected Response**: `200 OK`



