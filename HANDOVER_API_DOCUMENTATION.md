# 📘 Rehotra Backend (Phase-2) – Developer Handover & API Documentation

Welcome to the **Rehotra Backend** project. This document serves as the complete technical onboarding and handover manual for the incoming developer.

---

## 📌 1. Project Overview & Architecture

**Rehotra Phase-2** is an enterprise-grade property management backend serving:
1. **Standard Flat & Building Rentals**: Rental agreements, monthly rent collection, assignments, condition tracking, and move-out settlements.
2. **Flat Assignment & Tenancy Lifecycle**: Assigning flats to families or bachelors, roommate additions, condition update proposals, and agreement uploads.
3. **Multi-tier Expense Tracking**: Itemized expenses for individual flats, long-term lease properties, and PG rooms/residents.
4. **PG (Paying Guest / Hostel) Living**: Building onboarding, rooms, beds, empty bed discovery, room transfers (preview & scheduled), food menus, meal opt-outs, and cyclic billing.
5. **Lease Management**: Long-term lease contracts, lump-sum security payments, recurring monthly maintenance, and dispute resolution.
6. **Services Marketplace**: Handyman and service providers (plumbing, electrical, carpentry, cleaning) with geolocation discovery.
7. **Property Sales**: Direct marketplace for buying/selling land, flats, and commercial buildings.
8. **Financial & Audit Reporting**: Consolidated reports on rents, tenants, deposits, and settlement outcomes.
9. **Admin Control Center**: Operations dashboard, user block/unblock, document verification, broadcast messaging, and repair scripts.

### 🛠 Tech Stack
- **Runtime & Language**: Node.js (v20+), ES Modules (`"type": "module"`)
- **Web Framework**: Express 5 (`express@^5.1.0`)
- **Database & ODM**: MongoDB with Mongoose (`mongoose@^8.19.2`)
- **File Storage**: AWS S3 (`@aws-sdk/client-s3`, Multer, Sharp for image processing)
- **Push Notifications**: Firebase Admin SDK (`firebase-admin@^13.6.0`)
- **Background Schedulers**: Node-Cron (`node-cron@^4.2.1`)
- **API Documentation**: OpenAPI 3.0 via `swagger-jsdoc` and `swagger-ui-express` (192 documented endpoints)

---

## 🚀 2. Getting Started & Running the Project

### Environment Setup
Ensure you have a `.env` file in the root directory with the following keys:
```env
PORT=5000
MONGO_URI=mongodb+srv://<username>:<password>@cluster.mongodb.net/rehotra?retryWrites=true&w=majority
JWT_SECRET=your_super_secret_jwt_key
JWT_REFRESH_SECRET=your_jwt_refresh_secret

# AWS S3 Configuration
AWS_ACCESS_KEY_ID=your_aws_key
AWS_SECRET_ACCESS_KEY=your_aws_secret
AWS_REGION=ap-south-1
AWS_BUCKET_NAME=rehotra-documents

# Firebase Admin
FIREBASE_SERVICE_ACCOUNT_PATH=./src/config/firebase-service-account.json
```

### Installation & Execution
```bash
# 1. Install dependencies
npm install

# 2. Run in development mode (with nodemon auto-reload)
npm run dev

# 3. Run in production mode
npm start
```

---

## 📖 3. Interactive Swagger API Documentation

Swagger UI is mounted and pre-configured with **192 documented endpoints**:

- **Interactive UI**: [http://localhost:5000/api-docs](http://localhost:5000/api-docs)
- **Raw OpenAPI 3.0 JSON**: [http://localhost:5000/api-docs.json](http://localhost:5000/api-docs.json) (import directly into Postman, Insomnia, or SwaggerHub)

### How to Authenticate in Swagger UI:
1. Call `POST /rehotra/api/auth/verify-otp` (for users) or `POST /rehotra/api/admin/login` (for admin).
2. Copy the `accessToken` from the response.
3. Click the **Authorize 🔓** button at the top right of the Swagger UI.
4. Enter: `Bearer <your_token>` and click **Authorize**.
5. All protected endpoints can now be executed directly via the **"Try it out"** button.

---

## 📋 4. Complete API Endpoint Catalog (Base URL: `/rehotra/api`)

### 1. Flat Assignment & Tenancy (`/auth/...`)
| Method | Endpoint | Access | Description |
|---|---|---|---|
| `POST` | `/auth/owner/flat/assignTenant` | Protected (Owner) | Assign flat to tenant with rent, deposit & agreement |
| `POST` | `/auth/manager/flat/assignTenant` | Protected (Manager) | Manager assigns flat to tenant |
| `PATCH`| `/auth/owner/flat/updateAssignedTenant/:assignmentId` | Protected (Owner) | Update assigned tenant conditions |
| `PATCH`| `/auth/manager/flat/updateAssignedTenant/:assignmentId`| Protected (Manager) | Manager updates assigned tenant |
| `PATCH`| `/auth/owner/unassign/:assignmentId` | Protected (Owner) | Unassign tenant and mark flat vacant |
| `PATCH`| `/auth/manager/unassign/:assignmentId` | Protected (Manager) | Manager unassigns tenant |
| `PATCH`| `/auth/owner/unassignRoommate/:assignmentId` | Protected (Owner) | Unassign specific roommate in shared flat |
| `PATCH`| `/auth/manager/unassignRoommate/:assignmentId` | Protected (Manager) | Manager unassigns roommate |
| `PATCH`| `/auth/owner/flat/addBachelor` | Protected (Owner) | Add bachelor roommate to shared flat |
| `GET` | `/auth/owner/assigned-flats` | Protected (Owner) | List all occupied/assigned flats |
| `GET` | `/auth/tenant/assignments` | Protected (Tenant) | List tenant assignments (Switch Flat) |
| `GET` | `/auth/tenant/assignment/:assignmentId` | Protected (Tenant) | Assignment details and rent conditions |
| `POST` | `/auth/tenant/assignment/:assignmentId/accept` | Protected (Tenant) | Tenant accepts flat assignment |
| `POST` | `/auth/tenant/assignment/:assignmentId/reject` | Protected (Tenant) | Tenant rejects flat assignment |
| `GET` | `/auth/owner/assignment-requests` | Protected (Owner) | View pending assignment requests |
| `GET` | `/auth/tenant/assignment-requests` | Protected (Tenant) | Tenant view pending assignments |
| `POST` | `/auth/owner/assignment/:assignmentId/propose-reassignment` | Protected (Owner) | Propose lease renewal / reassignment |
| `POST` | `/auth/owner/assignment/:assignmentId/change-request` | Protected (Owner) | Request tenant permission for condition change |
| `PATCH`| `/auth/tenant/assignment/:assignmentId/respond-permission` | Protected (Tenant) | Tenant accept/reject condition change permission |
| `PATCH`| `/auth/owner/assignment/:assignmentId/conditions` | Protected (Owner) | Propose new rent, deposit, or notice period |
| `PATCH`| `/auth/owner/assignment/:assignmentId/agreement` | Protected (Owner) | Upload signed agreement document |
| `GET` | `/auth/assignment/:assignmentId/conditions-history` | Protected | Audit history timeline of condition changes |

---

### 2. Expense Tracking (Flats, Leases, PG)
| Method | Endpoint | Access | Domain | Description |
|---|---|---|---|---|
| `GET` | `/auth/owner/flat/service-types` | Protected (Owner) | Flat | List flat expense categories (Plumbing, Repairs) |
| `POST` | `/auth/owner/flat/expense` | Protected (Owner) | Flat | Log repair or maintenance expense for flat |
| `GET` | `/auth/owner/flat/expense/:flatId` | Protected (Owner) | Flat | List all expenses incurred on a flat |
| `PATCH`| `/auth/owner/flat/expense/:expenseId` | Protected (Owner) | Flat | Update flat expense record |
| `DELETE`| `/auth/owner/flat/expense/:expenseId` | Protected (Owner) | Flat | Delete flat expense record |
| `GET` | `/auth/manager/flat/service-types` | Protected (Manager)| Flat | Manager get service types |
| `POST` | `/auth/manager/flat/expense` | Protected (Manager)| Flat | Manager add flat expense |
| `GET` | `/auth/manager/flat/expense/:flatId` | Protected (Manager)| Flat | Manager get flat expenses |
| `PATCH`| `/auth/manager/flat/expense/:expenseId` | Protected (Manager)| Flat | Manager update flat expense |
| `DELETE`| `/auth/manager/flat/expense/:expenseId`| Protected (Manager)| Flat | Manager delete flat expense |
| `POST` | `/lease/expense/add` | Protected | Lease | Add standalone expense to lease contract |
| `GET` | `/lease/:id/expenses` | Protected | Lease | List expenses for lease agreement |
| `POST` | `/lease/:id/expenses/pay` | Protected | Lease | Process payment for lease expenses |
| `DELETE`| `/lease/expense/:expenseId` | Protected | Lease | Delete lease expense |
| `GET` | `/lease/:id/expense-payments` | Protected | Lease | Expense payment receipts for lease |
| `GET` | `/lease/:id/expenses-with-payments` | Protected | Lease | Combined expenses and payments breakdown |
| `POST` | `/pg/expense/log` | Protected (Owner/Mgr) | PG | Log resident or room expense (key, repairs) |
| `GET` | `/pg/booking/:checkInId/expenses` | Protected | PG | Get expenses logged for PG check-in |
| `PATCH`| `/pg/expense/:expenseId` | Protected (Owner/Mgr) | PG | Update PG expense |
| `DELETE`| `/pg/expense/:expenseId` | Protected (Owner/Mgr) | PG | Delete PG expense |

---

### 3. PG Assignment & Bed Management (`/pg/...`)
| Method | Endpoint | Access | Description |
|---|---|---|---|
| `GET` | `/pg/assign-bed/buildings` | Protected (Owner/Mgr) | Buildings with bed vacancies |
| `GET` | `/pg/assign-bed/building/:buildingId/empty-beds` | Protected (Owner/Mgr) | Empty beds list ready for assignment |
| `GET` | `/pg/tolet/empty-beds` | Protected (Owner/Mgr) | Empty beds grouped by room |
| `POST` | `/pg/booking/direct-assign` | Protected (Owner/Mgr) | Directly assign vacant bed to resident |
| `GET` | `/pg/booking/assigned-beds` | Protected | List of all occupied PG beds |
| `GET` | `/pg/booking/:checkInId/assigned-details` | Protected | Detailed resident check-in information |
| `GET` | `/pg/booking/:checkInId/conditions` | Protected | View PG tenancy conditions (rent, notice) |
| `PATCH`| `/pg/booking/:checkInId/conditions` | Protected (Owner/Mgr) | Update PG tenancy conditions |
| `POST` | `/pg/room-change` | Protected (Owner/Mgr) | Immediate room or bed transfer |
| `POST` | `/pg/room-change/schedule` | Protected (Owner/Mgr) | Schedule future bed transfer |
| `POST` | `/pg/room-change/preview` | Protected (Owner/Mgr) | Preview rent & deposit adjustment before transfer |
| `POST` | `/pg/room-change/apply-scheduled` | Protected (Owner/Mgr) | Execute scheduled room transfer |
| `POST` | `/pg/checkout` | Protected (Owner/Mgr) | Check out resident, apply deductions & free bed |
| `GET` | `/pg/tenants` | Protected (Owner/Mgr/Admin)| List of all active PG residents |
| `GET` | `/pg/building/:buildingId/active-tenants` | Protected (Owner/Mgr) | Active residents residing in building |

---

### 4. Rent Collections & Payments (`/auth/...`)
| Method | Endpoint | Access | Description |
|---|---|---|---|
| `POST` | `/auth/ensure/assignment/:assignmentId` | Protected | Ensure current month invoice exists |
| `POST` | `/auth/payment/assignment/:assignmentId` | Protected | Record rent payment (Cash/UPI/Transfer) |
| `POST` | `/auth/rent/backdated-payment/assignment/:assignmentId` | Protected | Record backdated payment with audit trail |
| `POST` | `/auth/rent/apply-discount/:rentId` | Protected | Apply concession/discount to rent invoice |
| `POST` | `/auth/generate-next/assignment/:assignmentId` | Protected | Generate next month invoice ahead of schedule |
| `GET` | `/auth/current/assignment/:assignmentId` | Protected | Current invoice status, due date, late fees |
| `POST` | `/auth/rent/generate-by-month/assignment/:assignmentId` | Protected | Generate rent for specific month/year |
| `GET` | `/auth/rent/show-by-month/assignment/:assignmentId` | Protected | View invoice for specific month |
| `GET` | `/auth/rent/list-by-assignment/:assignmentId` | Protected | Complete historical rent ledger |
| `GET` | `/auth/rent/shared-flat-history/assignment/:assignmentId` | Protected | Roommate payment breakdown |
| `GET` | `/auth/owner/assignment/:assignmentId/security-deposit` | Protected (Owner) | Security deposit ledger |
| `POST` | `/auth/owner/assignment/:assignmentId/security-deposit/payment` | Protected (Owner) | Record deposit payment receipt |

---

### 5. Financial & Audit Reports (`/auth/report/...`)
| Method | Endpoint | Access | Description |
|---|---|---|---|
| `GET` | `/auth/report/buildings` | Protected | Building overview and occupancy counts |
| `GET` | `/auth/report/tenants/:buildingId` | Protected | Active tenants contact and flat report |
| `GET` | `/auth/report/all-buildings-tenants` | Protected | Master tenant list across all properties |
| `GET` | `/auth/report/security-deposits/:buildingId`| Protected | Total deposits held and pending balances |
| `GET` | `/auth/report/building-rent-dashboard` | Protected | Overall financial rent analytics |
| `GET` | `/auth/report/rent-details/:buildingId` | Protected | Itemized flat-by-flat payment status |
| `GET` | `/auth/report/tenant/rent-details/assignment/:assignmentId` | Protected | Individual tenant rent statement |
| `GET` | `/auth/report/settlement/assignment/:assignmentId` | Protected | Move-out settlement audit report |

---

### 6. Auth, Users & Profiles (`/auth/...`)
| Method | Endpoint | Access | Description |
|---|---|---|---|
| `POST` | `/auth/tenant/register` | Public | Register new tenant |
| `POST` | `/auth/owner/register` | Public | Register new owner |
| `POST` | `/auth/send-otp` | Public | Request SMS OTP for login |
| `POST` | `/auth/verify-otp` | Public | Verify OTP and receive JWT |
| `POST` | `/auth/refresh-token` | Public | Refresh expired access token |
| `POST` | `/auth/validate-session` | Public | Check if refresh token is valid |
| `GET` | `/auth/states` | Public | List of Indian states |
| `GET` | `/auth/cities/:stateCode` | Public | List of cities by state code |
| `POST` | `/auth/logout` | Protected | Logout user session |
| `DELETE`| `/auth/account` | Protected | Delete user account |
| `GET` | `/auth/owner/profile` | Protected (Owner) | Get owner profile |
| `GET` | `/auth/owner/dashboard` | Protected (Owner) | Owner dashboard metrics |
| `POST` | `/auth/owner/createmanager` | Protected (Owner) | Create and assign manager |
| `POST` | `/auth/owner/createtenant` | Protected (Owner) | Onboard tenant with documents |
| `GET` | `/auth/tenant/profile` | Protected (Tenant) | Get tenant profile |
| `GET` | `/auth/tenant/dashboard` | Protected (Tenant) | Tenant assignments and pending dues |
| `GET` | `/auth/manager/profile` | Protected (Manager) | Get manager profile |
| `GET` | `/auth/manager/dashboard` | Protected (Manager) | Manager dashboard |
| `POST` | `/auth/location/update` | Protected | Update user coordinates |
| `GET` | `/auth/location/me` | Protected | Retrieve stored user coordinates |

---

### 7. Admin Operations (`/admin/...`)
| Method | Endpoint | Access | Description |
|---|---|---|---|
| `POST` | `/admin/login` | Public | Admin login with email/password |
| `POST` | `/admin/logout` | Protected (Admin) | Admin logout |
| `POST` | `/admin/refresh-token` | Public | Refresh admin JWT |
| `GET` | `/admin/dashboard` | Protected (Admin) | System-wide analytics & totals |
| `GET` | `/admin/owners` | Protected (Admin) | Paginated list of owners |
| `GET` | `/admin/managers` | Protected (Admin) | List of property managers |
| `GET` | `/admin/tenants` | Protected (Admin) | List of tenants |
| `GET` | `/admin/service-providers` | Protected (Admin) | List of service providers |
| `PATCH`| `/admin/service-provider/verify/:id` | Protected (Admin) | Verify/approve service provider |
| `PATCH`| `/admin/block-unblock/:id` | Protected (Admin) | Block or activate user account |
| `GET` | `/admin/buildings` | Protected (Admin) | All buildings across platform |
| `POST` | `/admin/messages/send` | Protected (Admin) | Broadcast notification message |

---

### 8. Buildings & Flats (`/building` & `/flat`)
| Method | Endpoint | Access | Description |
|---|---|---|---|
| `POST` | `/building/` | Protected (Owner) | Create building (with images/docs) |
| `GET` | `/building/` | Protected | List buildings |
| `GET` | `/building/detail/:buildingId` | Protected | Full building details with floor-wise flats |
| `GET` | `/building/floors/:buildingId` | Protected | Floor details |
| `GET` | `/building/flats/availabletolet`| Protected | Vacant flats in building |
| `PATCH`| `/building/:id` | Protected (Owner) | Update building metadata |
| `DELETE`| `/building/:id`| Protected (Owner) | Delete building |
| `POST` | `/flat/` | Protected (Owner/Mgr) | Create a flat in building |
| `GET` | `/flat/:id` | Protected | Get flat by ID |
| `PATCH`| `/flat/:id` | Protected (Owner/Mgr) | Update flat details |
| `DELETE`| `/flat/:id`| Protected (Owner/Mgr) | Delete flat |
| `GET` | `/flat/types` | Public | List flat types (1BHK, 2BHK, etc.) |
| `GET` | `/flat/getVacantFlats/:buildingId` | Protected | List vacant flats for assignment |
| `GET` | `/flat/details/:flatId` | Protected | Detailed flat history & tenancy |
| `PATCH`| `/flat/tolet/:id` | Protected (Owner/Mgr) | Toggle to-let market listing |
| `GET` | `/flat/tolet/all` | Protected | All available flats on to-let market |

---

### 9. Lease System (`/lease/...`)
| Method | Endpoint | Access | Description |
|---|---|---|---|
| `POST` | `/lease/create` | Protected (Owner/Mgr) | Create formal lease contract |
| `GET` | `/lease/my` | Protected | Get active leases for logged-in user |
| `GET` | `/lease/:id` | Protected | Get lease contract details |
| `POST` | `/lease/:id/accept` | Protected (Tenant) | Tenant accepts lease agreement |
| `POST` | `/lease/:id/reject` | Protected (Tenant) | Tenant rejects lease agreement |
| `POST` | `/lease/:id/terminate` | Protected (Owner) | Terminate lease agreement |
| `POST` | `/lease/amount-payment`| Protected | Record lump-sum lease payment |
| `GET` | `/lease/:id/maintenance-payments` | Protected | Maintenance payment ledger |
| `POST` | `/lease/maintenance/:paymentId/process` | Protected | Process maintenance collection |
| `POST` | `/lease/settlement/initiate` | Protected (Owner/Mgr) | Initiate lease deposit return settlement |
| `GET` | `/lease/settlement/admin/escalated` | Protected (Admin) | View escalated lease disputes |

---

### 10. Value-Added Services, Sales, Visits & Complaints
| Module | Method | Endpoint | Access | Description |
|---|---|---|---|---|
| **Services** | `GET` | `/services/service-provided` | Public | Category list (Plumber, Electrician) |
| **Services** | `POST` | `/services/` | Protected | Register a new service provider |
| **Services** | `GET` | `/services/:id` | Protected | Get service provider details |
| **Sell** | `POST` | `/sell/land/sell` | Protected | Post land plot for sale |
| **Sell** | `POST` | `/sell/property/sell` | Protected | Post flat/building for sale |
| **Sell** | `GET` | `/sell/all` | Protected | Browse all sale listings |
| **Settlement** | `POST` | `/settlement/initiate` | Protected (Owner/Mgr) | Start deposit return settlement |
| **Settlement** | `PATCH`| `/settlement/:id/deductions` | Protected (Owner/Mgr) | Update repair deductions |
| **Settlement** | `POST` | `/settlement/:id/respond` | Protected (Tenant) | Accept or dispute deductions |
| **Settlement** | `POST` | `/settlement/:id/send-to-admin`| Protected (Owner/Mgr) | Escalate dispute to Admin |
| **Settlement** | `POST` | `/settlement/:id/admin-resolve`| Protected (Admin) | Admin binding decision |
| **Visits** | `POST` | `/visit-request/initiate` | Protected | Schedule tour of flat/property |
| **Visits** | `PATCH`| `/visit-request/:requestId/accept` | Protected | Accept visit time |
| **Visits** | `PATCH`| `/visit-request/:requestId/reject` | Protected | Reject visit time |
| **Feedback** | `POST` | `/feedback/` | Protected | Submit complaint or suggestion |
| **Feedback** | `GET` | `/feedback/` | Protected | User's feedback history |
| **Location** | `GET` | `/location/pincode/:pincode` | Public | Indian 6-digit pincode lookup |
| **FCM** | `POST` | `/notifications/subscribeToken` | Public | Subscribe FCM device token |

---

## ⏰ 5. Background Cron Jobs Reference

1. **`startRentCron()` (`src/utils/cron/rentCron.js`)**: Auto-generates rent invoices on the 1st of every month, evaluates grace period, calculates late fees, and dispatches push reminders.
2. **`startAssignmentCrons()` (`src/utils/cron/assignmentCron.js`)**: Automatically expires ended tenancy contracts, unassigns flats, and synchronizes notice periods.
3. **`startLeaseMaintenanceCron()` (`src/utils/cron/leaseMaintenanceCron.js`)**: Recurring maintenance bill generator for active long-term leases with overdue penalties.
4. **`startPgCron()` (`src/utils/cron/pgCron.js`)**: Cyclic billing processor for hostel/PG occupants based on individual check-in dates minus meal opt-out credits.
