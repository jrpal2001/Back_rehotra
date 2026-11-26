export const rentPaths = {
  // ==================== RENT MANAGEMENT & PAYMENTS ====================
  '/auth/ensure/assignment/{assignmentId}': {
    post: {
      tags: ['Rent & Payments'],
      summary: 'Ensure Current Month Rent Record Exists',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'assignmentId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Current month rent record checked/generated' },
      },
    },
  },
  '/auth/payment/assignment/{assignmentId}': {
    post: {
      tags: ['Rent & Payments'],
      summary: 'Record Rent Payment for Flat Assignment',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'assignmentId', in: 'path', required: true, schema: { type: 'string' } }],
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: {
              type: 'object',
              required: ['amount', 'paymentMode'],
              properties: {
                amount: { type: 'number', example: 18000 },
                paymentMode: { type: 'string', enum: ['CASH', 'UPI', 'BANK_TRANSFER', 'CHEQUE'], example: 'UPI' },
                transactionReference: { type: 'string', example: 'UPI-123456789' },
                paymentDate: { type: 'string', format: 'date', example: '2026-11-20' },
              },
            },
          },
        },
      },
      responses: {
        200: { description: 'Rent payment logged and receipt generated' },
      },
    },
  },
  '/auth/rent/backdated-payment/assignment/{assignmentId}': {
    post: {
      tags: ['Rent & Payments'],
      summary: 'Record Backdated Rent Payment',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'assignmentId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Backdated rent recorded with strict audit trail' },
      },
    },
  },
  '/auth/rent/apply-discount/{rentId}': {
    post: {
      tags: ['Rent & Payments'],
      summary: 'Apply Rent Discount / Waiver',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'rentId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Discount applied to rent invoice' },
      },
    },
  },
  '/auth/generate-next/assignment/{assignmentId}': {
    post: {
      tags: ['Rent & Payments'],
      summary: 'Generate Next Month Rent Ahead of Schedule',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'assignmentId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Next month rent invoice prepared' },
      },
    },
  },
  '/auth/current/assignment/{assignmentId}': {
    get: {
      tags: ['Rent & Payments'],
      summary: 'Get Current Month Rent Status & Due',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'assignmentId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Current invoice status, paid amount, pending balance, and late fee' },
      },
    },
  },
  '/auth/rent/generate-by-month/assignment/{assignmentId}': {
    post: {
      tags: ['Rent & Payments'],
      summary: 'Generate Rent for Specific Month/Year',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'assignmentId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Specified month rent invoice generated' },
      },
    },
  },
  '/auth/rent/show-by-month/assignment/{assignmentId}': {
    get: {
      tags: ['Rent & Payments'],
      summary: 'View Rent Invoice for Specific Month',
      security: [{ bearerAuth: [] }],
      parameters: [
        { name: 'assignmentId', in: 'path', required: true, schema: { type: 'string' } },
        { name: 'month', in: 'query', schema: { type: 'number', example: 11 } },
        { name: 'year', in: 'query', schema: { type: 'number', example: 2026 } },
      ],
      responses: {
        200: { description: 'Monthly rent details' },
      },
    },
  },
  '/auth/rent/list-by-assignment/{assignmentId}': {
    get: {
      tags: ['Rent & Payments'],
      summary: 'List All Rent Invoices for Assignment',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'assignmentId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Historical rent ledger' },
      },
    },
  },
  '/auth/rent/shared-flat-history/assignment/{assignmentId}': {
    get: {
      tags: ['Rent & Payments'],
      summary: 'Get Shared Flat Roommate Rent Breakdown',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'assignmentId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Roommate split payments and balances' },
      },
    },
  },

  // ==================== SECURITY DEPOSIT ====================
  '/auth/owner/assignment/{assignmentId}/security-deposit': {
    get: {
      tags: ['Rent & Payments'],
      summary: 'Get Assignment Security Deposit Status',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'assignmentId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Security deposit total, collected, and pending balance' },
      },
    },
  },
  '/auth/owner/assignment/{assignmentId}/security-deposit/payment': {
    post: {
      tags: ['Rent & Payments'],
      summary: 'Record Security Deposit Payment Receipt',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'assignmentId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Deposit payment logged' },
      },
    },
  },

  // ==================== FINANCIAL & AUDIT REPORTS ====================
  '/auth/report/buildings': {
    get: {
      tags: ['Financial & Audit Reports'],
      summary: 'Get Building Overview Report',
      security: [{ bearerAuth: [] }],
      responses: {
        200: { description: 'Summary of buildings with occupancies' },
      },
    },
  },
  '/auth/report/tenants/{buildingId}': {
    get: {
      tags: ['Financial & Audit Reports'],
      summary: 'Get Tenants Report by Building',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'buildingId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Active tenants list and contact details' },
      },
    },
  },
  '/auth/report/all-buildings-tenants': {
    get: {
      tags: ['Financial & Audit Reports'],
      summary: 'Get Master Tenants Report (All Buildings)',
      security: [{ bearerAuth: [] }],
      responses: {
        200: { description: 'Consolidated list of all tenants across properties' },
      },
    },
  },
  '/auth/report/security-deposits/{buildingId}': {
    get: {
      tags: ['Financial & Audit Reports'],
      summary: 'Get Security Deposits Report by Building',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'buildingId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Total deposits held and outstanding balances' },
      },
    },
  },
  '/auth/report/building-rent-dashboard': {
    get: {
      tags: ['Financial & Audit Reports'],
      summary: 'Get Financial Rent Analytics Dashboard',
      security: [{ bearerAuth: [] }],
      responses: {
        200: { description: 'Aggregated total rents, collected, pending, and overdue rates' },
      },
    },
  },
  '/auth/report/rent-details/{buildingId}': {
    get: {
      tags: ['Financial & Audit Reports'],
      summary: 'Get Itemized Rent Details for Building',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'buildingId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Flat-by-flat payment status' },
      },
    },
  },
  '/auth/report/tenant/rent-details/assignment/{assignmentId}': {
    get: {
      tags: ['Financial & Audit Reports'],
      summary: 'Get Individual Tenant Complete Rent Report',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'assignmentId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Complete payment statements for assignment' },
      },
    },
  },
  '/auth/report/settlement/assignment/{assignmentId}': {
    get: {
      tags: ['Financial & Audit Reports'],
      summary: 'Get Settlement Report for Assignment',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'assignmentId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Deposit refund, deductions, and settlement outcome' },
      },
    },
  },
};
