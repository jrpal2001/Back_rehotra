export const expensePaths = {
  // ==================== FLAT EXPENSES (OWNER) ====================
  '/auth/owner/flat/service-types': {
    get: {
      tags: ['Expenses'],
      summary: 'Get Flat Expense Service Types',
      security: [{ bearerAuth: [] }],
      responses: {
        200: { description: 'List of service/expense categories (Plumbing, Electrical, Painting, Repairs, etc.)' },
      },
    },
  },
  '/auth/owner/flat/expense': {
    post: {
      tags: ['Expenses'],
      summary: 'Owner Add Flat Expense',
      security: [{ bearerAuth: [] }],
      description: 'Log an expenditure incurred on a flat (repair, painting, replacement, maintenance).',
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: {
              type: 'object',
              required: ['flatId', 'serviceType', 'amount', 'expenseDate'],
              properties: {
                flatId: { type: 'string', example: '6523abc12345678901234567' },
                serviceType: { type: 'string', example: 'Plumbing' },
                amount: { type: 'number', example: 1200 },
                expenseDate: { type: 'string', format: 'date', example: '2026-11-20' },
                description: { type: 'string', example: 'Replaced bathroom mixer tap' },
              },
            },
          },
        },
      },
      responses: {
        201: { description: 'Expense recorded successfully' },
      },
    },
  },
  '/auth/owner/flat/expense/{flatId}': {
    get: {
      tags: ['Expenses'],
      summary: 'Owner Get Expenses for a Flat',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'flatId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'List of expenses logged for flat' },
      },
    },
  },
  '/auth/owner/flat/expense/{expenseId}': {
    patch: {
      tags: ['Expenses'],
      summary: 'Owner Update Flat Expense',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'expenseId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Expense updated' },
      },
    },
    delete: {
      tags: ['Expenses'],
      summary: 'Owner Delete Flat Expense',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'expenseId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Expense deleted' },
      },
    },
  },

  // ==================== FLAT EXPENSES (MANAGER) ====================
  '/auth/manager/flat/service-types': {
    get: {
      tags: ['Expenses'],
      summary: 'Manager Get Flat Expense Service Types',
      security: [{ bearerAuth: [] }],
      responses: {
        200: { description: 'List of service types' },
      },
    },
  },
  '/auth/manager/flat/expense': {
    post: {
      tags: ['Expenses'],
      summary: 'Manager Add Flat Expense',
      security: [{ bearerAuth: [] }],
      responses: {
        201: { description: 'Expense added by manager' },
      },
    },
  },
  '/auth/manager/flat/expense/{flatId}': {
    get: {
      tags: ['Expenses'],
      summary: 'Manager Get Expenses for a Flat',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'flatId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'List of expenses' },
      },
    },
  },
  '/auth/manager/flat/expense/{expenseId}': {
    patch: {
      tags: ['Expenses'],
      summary: 'Manager Update Flat Expense',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'expenseId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Expense updated' },
      },
    },
    delete: {
      tags: ['Expenses'],
      summary: 'Manager Delete Flat Expense',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'expenseId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Expense deleted' },
      },
    },
  },

  // ==================== LEASE EXPENSES ====================
  '/lease/expense/add': {
    post: {
      tags: ['Expenses'],
      summary: 'Add Standalone Lease Expense',
      security: [{ bearerAuth: [] }],
      description: 'Records an ad-hoc expense attached to a specific lease agreement.',
      responses: {
        201: { description: 'Lease expense recorded' },
      },
    },
  },
  '/lease/{id}/expenses': {
    get: {
      tags: ['Expenses'],
      summary: 'Get All Expenses for a Lease Agreement',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' }, description: 'Lease Agreement ID' }],
      responses: {
        200: { description: 'List of lease expenses' },
      },
    },
  },
  '/lease/{id}/expenses/pay': {
    post: {
      tags: ['Expenses'],
      summary: 'Pay Standalone Lease Expenses',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Expense payment processed' },
      },
    },
  },
  '/lease/expense/{expenseId}': {
    delete: {
      tags: ['Expenses'],
      summary: 'Delete Lease Expense',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'expenseId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Lease expense removed' },
      },
    },
  },
  '/lease/{id}/expense-payments': {
    get: {
      tags: ['Expenses'],
      summary: 'Get Expense Payment History for Lease',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Payment records for lease expenses' },
      },
    },
  },
  '/lease/{id}/expenses-with-payments': {
    get: {
      tags: ['Expenses'],
      summary: 'Get Combined Lease Expenses & Settlements',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Complete expense breakdown and payment status' },
      },
    },
  },

  // ==================== PG EXPENSES ====================
  '/pg/expense/log': {
    post: {
      tags: ['Expenses'],
      summary: 'Log PG Resident / Room Expense',
      security: [{ bearerAuth: [] }],
      description: 'Logs an expense on a PG resident check-in (e.g. key replacement, room damage).',
      responses: {
        201: { description: 'PG expense recorded' },
      },
    },
  },
  '/pg/booking/{checkInId}/expenses': {
    get: {
      tags: ['Expenses'],
      summary: 'Get Expenses for PG Check-In',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'checkInId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'List of check-in expenses' },
      },
    },
  },
  '/pg/expense/{expenseId}': {
    patch: {
      tags: ['Expenses'],
      summary: 'Update PG Expense',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'expenseId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'PG expense updated' },
      },
    },
    delete: {
      tags: ['Expenses'],
      summary: 'Delete PG Expense',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'expenseId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'PG expense deleted' },
      },
    },
  },
};
