# System Design: Multiple Rentals & Assignment-Based tracking

## 1. Core Principles
- **Assignment is the Single Source of Truth**: The relationship between a Tenant and a Flat is stored entirely in an `Assignment` model.
- **Tenant Independence**: The `Tenant` model holds only user profile data (name, email, phone, kyc, family details). It has zero direct dependency on any single flat, rent amount, or lease dates.
- **Assignment-Scoped Financials**: `Rent`, `Payment`, and `Settlement` records belong to an `Assignment` (via `assignmentId`) rather than directly tying to a tenant-flat tuple, allowing a tenant to have overlapping or multiple assignments to the same or different flats.
- **Immutability of History**: Assignments, Rents, Payments, and Settlements are never deleted. They transition through states (e.g., Active -> Completed/Historical).

### Data Flow Diagram
```mermaid
graph TD
    T[Tenant Profile] -->|One to Many| A[Assignment]
    F[Flat] -->|One to Many| A
    A -->|Manages| R[Rent Records]
    A -->|Manages| P[Payment Records]
    A -->|Manages| S[Settlement Records]
    UI[Tenant Dashboard UI] -->|flatId| AP[Tenant Profile API]
    AP -->|Resolves| A
```

## 2. Model Architecture

### New `Assignment` Model
Links a `Tenant` to a `Flat` (and by extension, Building, Owner, Manager).
**Fields:**
- `tenant`, `flat`, `building`, `owner`, `manager` (Foreign Keys)
- `status`: ['Active', 'Completed', 'Cancelled', 'Upcoming']
- `leaseStart`, `leaseEnd`, `moveInDate`, `rentStartDate`
- `rentAmount`, `rentDueDay`
- `securityDeposit` tracking (total, paid, remaining, paymentStatus)
- `conditions` (rent increase rules, payment modes etc.)
- `rentIncreaseHistory`
- `stayInfo` (parking, pets, totalMembers)

### Updated `Tenant` Model
**Removed Fields:** owner, manager, building, flat, rentAmount, leaseStart, leaseEnd, rentDueDay, securityDeposit, rentHistory, parking, totalMembers, petsAllowed, foodPreference, isActiveTenant, rentStatus, conditions, rentIncreaseHistory.
**Kept Fields:** Profile info, familyDetails, workAddress, emergencyContact.

### Updated Financial Models (`Rent`, `Payment`, `Settlement`)
- Replace direct reliance on `tenant` + `flat` logic with `assignment` (ObjectId ref to Assignment).
- Old fields (`tenant`, `flat`, `building`, etc.) can optionally be kept as read-only denormalized snapshot fields, but all querying for "rent for assignment X" will use `assignment` ID.

## 3. Flat Selection Behavior
- When a tenant logs into their dashboard, the App queries all `Active` Assignments for that Tenant via a new API (`GET /api/v1/tenant/assignments`).
- If multiple exist, a "Switch Flat" UI allows toggling between contexts.
- **Tenant Profile API logic**: Instead of changing the request parameters, the existing tenant detail APIs will continue accepting `flatId`. Behind the scenes, the backend uses this `flatId` to resolve the correct `Assignment` and will map `tenantsrentdetails` and `tenantagreement` exclusively from that `Assignment`.
- All backend actions directly modifying an assignment will pass `assignmentId` in request headers or params when necessary.

## 4. API Refactoring Scope
- **Rent, Payment, Settlement**: Replace direct `flatId` and `tenantId` usage with `assignmentId`.
- **Assignment lifecycle**: APIs for assigning and unassigning must act on the `Assignment` entity.
- **Reporting APIs**: Do *NOT* change Report API parameters. Maintain the existing parameter contract but *only* change the internal data retrieval logic to account for the new `Assignment` flow instead of directly querying the `Tenant` flat model.

## 5. Document Change Approval (Edit Conditions)
- The Owner/Manager will have access to an **"Edit Conditions"** option in the Occupied Flat Detailed Screen.
- They will be able to update: Rent start date, Agreement details, and other conditions.
- **Constraint**: If the `rentAmount` and/or `rent startDate` is modified on an active assignment, the system MUST mandate logging this change in `rentIncreaseHistory` to preserve an audit trail.
