# PG System Development TODO List

## 1. Database Schemas / Models (100% Completed)
- [x] `PgBuilding.model.js` (Address, caretaker, meal timings, cleaning configuration, rules)
- [x] `PgRoom.model.js` (Sharing capacity, room type AC/Non-AC, base rents, amenities)
- [x] `PgBed.model.js` (Rentable bed status, bed-level amenities)
- [x] `PgBooking.model.js` (Allocation proposals)
- [x] `PgCheckIn.model.js` (Active prepaid agreement, food/laundry add-ons)
- [x] `PgCheckOut.model.js` (Inspection deductions, settlement, refund calculation)
- [x] `PgBill.model.js` (Monthly prepaid invoices, anniversary billing cycle, carry-forwards, leaves, dynamic expenses)
- [x] `PgPayment.model.js` (Rent, security deposit, expense payments, receipt generation)
- [x] `PgExpense.model.js` (Bed/room/building expenses)
- [x] `PgComplaint.model.js` (Tenant complaints tracking)
- [x] `PgVisitor.model.js` (Visitor check-in/out logging)
- [x] `PgAttendance.model.js` (Meal opt-outs, attendance presence)
- [x] `PgLeaveRequest.model.js` (Temporary leaves, discount amounts, automatic absent attendance logging)
- [x] `PgMenuTemplate.model.js` (7-day itemized base menu)
- [x] `PgMenuSchedule.model.js` (Date-specific generated meal schedule)
- [x] `PgRoomChange.model.js` (Tenant bed-to-bed room changes with historical config logging)

---

## 2. Business Logic Layer (Services & Repositories)
- [x] **Database Repositories (`src/pg/repository/pg.repository.js`)**:
  - [x] Implement database CRUD methods for Buildings, Rooms, Beds, Bookings, Check-ins, Check-outs.
  - [x] Implement query helpers for Bills, Payments, Expenses, Complaints, Visitors, and Attendance.
- [x] **Helper Utilities (`src/pg/utils/pgHelper.js`)**:
  - [x] Implement anniversary-based billing cycle calculators (e.g. 15 May - 14 June start/end date helpers).
  - [x] Implement receipt number generator helper.
- [x] **Onboarding & Configuration Services (`src/pg/services/pgSetup.service.js`)**:
  - [x] Implement PgBuilding and PgRoom onboarding.
  - [x] Automatically generate `PgBed` records whenever a room is created based on its sharing capacity.
- [x] **Tenancy Lifecycle Services (`src/pg/services/pgTenancy.service.js`)**:
  - [x] Implement booking proposal creation and approval workflows.
  - [x] Implement prepaid check-in confirmation (setting bed status to Occupied, recording initial security deposit & rent payment).
  - [x] Implement Room Change transfer service routine:
    - [x] Update active check-in bed links.
    - [x] Set old bed to `"Available"`, new bed to `"Occupied"`.
    - [x] Calculate current month pro-rated rent adjustments (e.g. moving from 3-sharing Non-AC to 2-sharing AC) and record the difference.
    - [x] Log room change snapshotted parameters to `PgRoomChange`.
  - [x] Implement check-out deduction settlement, deposit refund calculations, and releasing beds.
- [x] **Mess & Meal Services (`src/pg/services/pgFood.service.js`)**:
  - [x] Implement 6-month menu generator (translating weekly `PgMenuTemplate` into 180 days of daily `PgMenuSchedule` entries).
  - [x] Implement daily meal attendance status updates with previous-day cutoff time verification.
  - [x] Calculate zero-waste meal prep counts for mess managers.
- [x] **Billing Engine Services (`src/pg/services/pgBilling.service.js`)**:
  - [x] Implement daily cron-triggered prepaid bill generator (generating invoices 3-5 days before the cycle anniversary date).
  - [x] Implement carry-forward balance computation (carrying forward previous billing dues/credits).
  - [x] Implement approved leave request discount processing.
  - [x] Implement dynamic mid-cycle expense integration (appending new `PgExpense` records directly to existing pending bills in real-time).

---

## 3. Controllers and API Endpoints (`src/pg/controllers/`)
- [x] **Validators (`src/pg/validation/pg.validation.js`)**:
  - [x] Implement Joi schemas/validation rules for all onboarding, booking, leave request, checkout, and room change parameters.
- [x] **Middlewares (`src/pg/Middlewares/pg.middleware.js`)**:
  - [x] Implement verification rules for Owner, Manager, and Tenant roles within the PG module.
- [x] **Controllers (`src/pg/controllers/pg.controllers.js`)**:
  - [x] Expose endpoints for:
    - [x] Building/Room setup.
    - [x] Booking proposals & check-in approvals.
    - [x] Meal templates, 6-month menu schedules, and attendance meal opt-outs.
    - [x] Daily prep counts query.
    - [x] Payment logging & receipt generation.
    - [x] Leave requests submissions & approvals.
    - [x] Room Change transfer invocation.
    - [x] Check-out inspection settlement.

---

## 4. Routes and Server Integration (`src/pg/routes/`)
- [x] **Routes Configuration (`src/pg/routes/pg.routes.js`)**:
  - [x] Wire up routes to endpoints using validator and role middlewares.
- [x] **Server Setup (`src/app.js`)**:
  - [x] Integrate PG router into the main Express application routing scheme.
- [x] **Cron Scheduler (`src/utils/cron/`)**:
  - [x] Wire the daily billing engine cron job into the start system.

---

## 5. Verification & Testing
- [x] Run syntax validation commands (`node -c`).
- [ ] Validate database index performance and concurrency-safe bed allocation locks.
