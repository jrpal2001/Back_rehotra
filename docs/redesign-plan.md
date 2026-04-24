# Redesign Plan: Multiple Flats per Tenant

## Phase 1: Database Migration & Schema Updates
1. **Create `Assignment.model.js`**: Implement the new schema with all lease/rent specific fields moved from `Tenant`.
2. **Update Financial Models**: Add `assignment: { type: Schema.Types.ObjectId, ref: "Assignment" }` to `Rent`, `Payment`, and `Settlement`.
3. **Data Migration Script**:
   - Query all existing Tenants that are currently assigned to a Flat (where `flat` is not null, or `isActiveTenant = true`).
   - Create a corresponding `Assignment` record for each.
   - Update all existing `Rent`, `Payment`, and `Settlement` records to reference the new `Assignment` ID.
4. **Cleanup `Tenant.model.js`**: Remove the leased specific fields (flat, rentAmount, conditions, etc.).

## Phase 2: Refactoring Repository & Controller Logic
1. **Tenant Assignment Logic**: Update `assignFlat` and `unassignFlat` routes to Create / Terminate `Assignment` records instead of updating the `Tenant` profile.
2. **Rent Generation Cron/Logic**: Refactor `rent.controller.js` to iterate over active `Assignment` records instead of active `Tenant` records.
3. **Payments & Settlements**: Ensure all endpoints expecting `flatId` and `tenantId` are refactored to prioritize `assignmentId`.
4. **Flat Vacancy Calculation**: Ensure Flat attributes (like vacancy/hasVacancy) use the `Assignment` model to determine active occupants.

## Phase 3: API Enhancements for Tenant Dashboard
1. **Get Active Assignments Endpoint**: `GET /tenant/assignments` to list all current flats for a tenant.
2. **Fetch Assignment Context API**: `GET /tenant/assignment/:assignmentId` to pull assignment-scoped rent, payments, and flat details.
3. **Tenant Profile API**: Ensure the existing `GET` profile API continues to receive `flatId` from the frontend, but fetch the `tenantsrentdetails` and `tenantagreement` exclusively based on the new active `Assignment` the `flatId` maps to.
4. **Edit Conditions API (Document Change Approval)**: Create `PUT /assignment/:assignmentId/conditions` (or similar) to allow Owner/Manager to change `rent start date`, `rentAmount`, and agreement details. MUST log rent-related changes to `rentIncreaseHistory`.
5. **Report APIs**: Do *NOT* change parameters for Report endpoint requests; only refactor internal fetching logic to read report values sequentially from `Assignment` tracking.
6. **Flat Expense APIs**: Refactor to consume and process data historically using `assignmentId`.

## Phase 4: Testing & Deployment
1. Evaluate impact on Manager & Owner Dashboards (they need to view Tenants by Assignment).
2. Fix all failing endpoints. 
3. Run tests covering Overlapping Assignments, Backdated assignments (creating a past assignment record), and Re-assignments.
