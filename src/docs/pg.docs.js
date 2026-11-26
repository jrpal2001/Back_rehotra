export const pgPaths = {
  // ==================== ONBOARDING & BUILDINGS ====================
  '/pg/building/onboard': {
    post: {
      tags: ['PG Management'],
      summary: 'Onboard a PG Building',
      security: [{ bearerAuth: [] }],
      description: 'Owner onboards a PG property with food services, rules, amenities, and photos.',
      responses: {
        201: { description: 'PG Building onboarded successfully' },
      },
    },
  },
  '/pg/building/assign-manager': {
    post: {
      tags: ['PG Management'],
      summary: 'Assign Manager to PG Building',
      security: [{ bearerAuth: [] }],
      responses: {
        200: { description: 'Manager assigned' },
      },
    },
  },
  '/pg/building/unassign-manager': {
    patch: {
      tags: ['PG Management'],
      summary: 'Unassign Manager from PG Building',
      security: [{ bearerAuth: [] }],
      responses: {
        200: { description: 'Manager unassigned' },
      },
    },
  },
  '/pg/owner/pg-buildings-with-managers': {
    get: {
      tags: ['PG Management'],
      summary: 'Get Owner PG Buildings with Assigned Managers',
      security: [{ bearerAuth: [] }],
      responses: {
        200: { description: 'List of buildings with manager associations' },
      },
    },
  },
  '/pg/buildings': {
    get: {
      tags: ['PG Management'],
      summary: 'Get PG Buildings',
      security: [{ bearerAuth: [] }],
      responses: {
        200: { description: 'List of PG properties' },
      },
    },
  },
  '/pg/building/{buildingId}': {
    get: {
      tags: ['PG Management'],
      summary: 'Get PG Building Details',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'buildingId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'PG building detailed info' },
      },
    },
    patch: {
      tags: ['PG Management'],
      summary: 'Update PG Building',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'buildingId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'PG building updated' },
      },
    },
    delete: {
      tags: ['PG Management'],
      summary: 'Delete PG Building',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'buildingId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'PG building deleted' },
      },
    },
  },

  // ==================== ROOMS & BEDS ====================
  '/pg/room/onboard': {
    post: {
      tags: ['PG Management'],
      summary: 'Add Room in PG (Auto-generates Beds)',
      security: [{ bearerAuth: [] }],
      description: 'Creates a room with sharing type (Single, Double, Triple, etc.) and auto-generates beds.',
      responses: {
        201: { description: 'Room and beds created' },
      },
    },
  },
  '/pg/room/{roomId}': {
    get: {
      tags: ['PG Management'],
      summary: 'Get Room Details',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'roomId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Room details' },
      },
    },
    patch: {
      tags: ['PG Management'],
      summary: 'Update Room Details',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'roomId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Room updated' },
      },
    },
    delete: {
      tags: ['PG Management'],
      summary: 'Delete PG Room',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'roomId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Room deleted' },
      },
    },
  },
  '/pg/building/{buildingId}/rooms': {
    get: {
      tags: ['PG Management'],
      summary: 'Get Rooms by PG Building ID',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'buildingId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'List of rooms' },
      },
    },
  },
  '/pg/room/{roomId}/beds': {
    get: {
      tags: ['PG Management'],
      summary: 'Get Beds by Room ID',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'roomId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'List of beds in room' },
      },
    },
  },

  // ==================== PG ASSIGNMENT & TENANCY ====================
  '/pg/assign-bed/buildings': {
    get: {
      tags: ['PG Assignment & Tenancy'],
      summary: 'Get PG Buildings Available for Bed Assignment',
      security: [{ bearerAuth: [] }],
      responses: {
        200: { description: 'Buildings with available bed vacancies' },
      },
    },
  },
  '/pg/assign-bed/building/{buildingId}/empty-beds': {
    get: {
      tags: ['PG Assignment & Tenancy'],
      summary: 'Get Empty Beds for Bed Assignment by Building',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'buildingId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Empty beds ready for resident check-in' },
      },
    },
  },
  '/pg/tolet/empty-beds': {
    get: {
      tags: ['PG Assignment & Tenancy'],
      summary: 'Get Empty Beds Grouped by Room',
      security: [{ bearerAuth: [] }],
      responses: {
        200: { description: 'Grouped empty beds' },
      },
    },
  },
  '/pg/booking/direct-assign': {
    post: {
      tags: ['PG Assignment & Tenancy'],
      summary: 'Directly Assign PG Bed to Tenant',
      security: [{ bearerAuth: [] }],
      description: 'Assigns a vacant bed to a tenant with rent, security deposit, check-in date, and cycle billing date.',
      responses: {
        200: { description: 'Bed assigned and check-in created' },
      },
    },
  },
  '/pg/booking/assigned-beds': {
    get: {
      tags: ['PG Assignment & Tenancy'],
      summary: 'Get List of All Currently Assigned PG Beds',
      security: [{ bearerAuth: [] }],
      responses: {
        200: { description: 'Occupied beds list' },
      },
    },
  },
  '/pg/booking/{checkInId}/assigned-details': {
    get: {
      tags: ['PG Assignment & Tenancy'],
      summary: 'Get Check-In Assignment Details',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'checkInId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Resident assignment details' },
      },
    },
  },
  '/pg/booking/{checkInId}/conditions': {
    get: {
      tags: ['PG Assignment & Tenancy'],
      summary: 'Get Tenancy Conditions for PG Resident',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'checkInId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Rent, notice period, and rules' },
      },
    },
    patch: {
      tags: ['PG Assignment & Tenancy'],
      summary: 'Update PG Tenancy Conditions',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'checkInId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Conditions updated' },
      },
    },
  },
  '/pg/room-change': {
    post: {
      tags: ['PG Assignment & Tenancy'],
      summary: 'Immediate PG Bed / Room Transfer',
      security: [{ bearerAuth: [] }],
      description: 'Instantly transfers an active resident to a new room or bed.',
      responses: {
        200: { description: 'Room transfer applied immediately' },
      },
    },
  },
  '/pg/room-change/schedule': {
    post: {
      tags: ['PG Assignment & Tenancy'],
      summary: 'Schedule Future Room Transfer',
      security: [{ bearerAuth: [] }],
      responses: {
        200: { description: 'Room change scheduled for upcoming date' },
      },
    },
  },
  '/pg/room-change/preview': {
    post: {
      tags: ['PG Assignment & Tenancy'],
      summary: 'Preview Financial Impact of Room Change',
      security: [{ bearerAuth: [] }],
      description: 'Calculates pro-rata rent adjustments and deposit differences before confirming transfer.',
      responses: {
        200: { description: 'Prorated rent and deposit breakdown' },
      },
    },
  },
  '/pg/room-change/apply-scheduled': {
    post: {
      tags: ['PG Assignment & Tenancy'],
      summary: 'Execute Scheduled Room Transfer',
      security: [{ bearerAuth: [] }],
      responses: {
        200: { description: 'Scheduled change applied' },
      },
    },
  },
  '/pg/checkout': {
    post: {
      tags: ['PG Assignment & Tenancy'],
      summary: 'Check Out PG Resident',
      security: [{ bearerAuth: [] }],
      description: 'Terminates check-in, applies deduction, calculates deposit refund, and marks bed vacant.',
      responses: {
        200: { description: 'Resident checked out successfully' },
      },
    },
  },
  '/pg/tenants': {
    get: {
      tags: ['PG Assignment & Tenancy'],
      summary: 'Get All PG Tenants / Residents',
      security: [{ bearerAuth: [] }],
      responses: {
        200: { description: 'List of active PG residents' },
      },
    },
  },
  '/pg/building/{buildingId}/active-tenants': {
    get: {
      tags: ['PG Assignment & Tenancy'],
      summary: 'Get Active Tenants by Building ID',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'buildingId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'List of tenants residing in building' },
      },
    },
  },

  // ==================== BILLING & PAYMENTS ====================
  '/pg/billing/generate-cycle-bills': {
    post: {
      tags: ['PG Management'],
      summary: 'Generate Upcoming Cycle Bills',
      security: [{ bearerAuth: [] }],
      responses: {
        200: { description: 'Cycle bills generated' },
      },
    },
  },
  '/pg/payment/log': {
    post: {
      tags: ['PG Management'],
      summary: 'Log Rent or Deposit Payment',
      security: [{ bearerAuth: [] }],
      responses: {
        200: { description: 'Payment recorded' },
      },
    },
  },
  '/pg/my/bills': {
    get: {
      tags: ['PG Management'],
      summary: 'Tenant Get My Bills',
      security: [{ bearerAuth: [] }],
      responses: {
        200: { description: 'Resident billing ledger' },
      },
    },
  },
  '/pg/my/payments': {
    get: {
      tags: ['PG Management'],
      summary: 'Tenant Get My Payment Receipts',
      security: [{ bearerAuth: [] }],
      responses: {
        200: { description: 'Payment history' },
      },
    },
  },
  '/pg/bill/{billId}/discount': {
    patch: {
      tags: ['PG Management'],
      summary: 'Apply Concession / Discount to Bill',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'billId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Discount applied' },
      },
    },
  },
  '/pg/booking/{checkInId}/security-deposit': {
    get: {
      tags: ['PG Management'],
      summary: 'Get Security Deposit Details for Resident',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'checkInId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Deposit ledger' },
      },
    },
  },
  '/pg/booking/{checkInId}/current-rent': {
    get: {
      tags: ['PG Management'],
      summary: 'Get Current PG Rent Status',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'checkInId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Current rent due and status' },
      },
    },
  },
  '/pg/booking/{checkInId}/payments': {
    get: {
      tags: ['PG Management'],
      summary: 'Get All Payments for Resident Check-In',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'checkInId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Payment records' },
      },
    },
  },

  // ==================== FOOD & MEALS ====================
  '/pg/menu-template': {
    post: {
      tags: ['PG Management'],
      summary: 'Create/Update Weekly Food Menu Template',
      security: [{ bearerAuth: [] }],
      responses: {
        200: { description: 'Food menu template updated' },
      },
    },
  },
  '/pg/building/{buildingId}/menu-template': {
    get: {
      tags: ['PG Management'],
      summary: 'Get Building Food Menu Template',
      parameters: [{ name: 'buildingId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Weekly menu (Breakfast, Lunch, Dinner)' },
      },
    },
  },
  '/pg/meal-optout': {
    post: {
      tags: ['PG Management'],
      summary: 'Tenant Opt-out of Meal (Credit Calculation)',
      security: [{ bearerAuth: [] }],
      responses: {
        200: { description: 'Meal opt-out recorded' },
      },
    },
  },
  '/pg/building/{buildingId}/meal-prep-counts': {
    get: {
      tags: ['PG Management'],
      summary: 'Get Kitchen Meal Preparation Headcounts',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'buildingId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Headcounts for cooking staff' },
      },
    },
  },

  // ==================== LEAVE REQUESTS & VISITORS ====================
  '/pg/leave-request': {
    post: {
      tags: ['PG Management'],
      summary: 'Tenant Submit Leave / Absence Request',
      security: [{ bearerAuth: [] }],
      responses: {
        201: { description: 'Leave request created' },
      },
    },
  },
  '/pg/booking/{checkInId}/leave-requests': {
    get: {
      tags: ['PG Management'],
      summary: 'Get Leave Requests for Resident',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'checkInId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Leave request records' },
      },
    },
  },
  '/pg/leave-request/{leaveRequestId}': {
    post: {
      tags: ['PG Management'],
      summary: 'Approve or Reject Leave Request',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'leaveRequestId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Leave request status updated' },
      },
    },
  },
  '/pg/visitor/check-in': {
    post: {
      tags: ['PG Management'],
      summary: 'Log Visitor Entry',
      security: [{ bearerAuth: [] }],
      responses: {
        201: { description: 'Visitor entry logged' },
      },
    },
  },
  '/pg/visitor/{visitorId}/check-out': {
    post: {
      tags: ['PG Management'],
      summary: 'Log Visitor Exit',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'visitorId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Visitor exit logged' },
      },
    },
  },
  '/pg/dashboard': {
    get: {
      tags: ['PG Management'],
      summary: 'Get PG Dashboard Analytics',
      security: [{ bearerAuth: [] }],
      responses: {
        200: { description: 'Occupancy rate, total beds, pending rents, received amounts' },
      },
    },
  },
  '/pg/report/building/{buildingId}': {
    get: {
      tags: ['PG Management'],
      summary: 'Get Comprehensive PG Financial Report',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'buildingId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'PG building financial and occupancy report' },
      },
    },
  },
};
