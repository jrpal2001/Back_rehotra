export const leasePaths = {
  '/lease/create': {
    post: {
      tags: ['Lease System'],
      summary: 'Create Lease Agreement',
      security: [{ bearerAuth: [] }],
      description: 'Creates a formal lease agreement between Owner and Tenant for a flat. Supports document upload.',
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: {
              type: 'object',
              required: ['flatId', 'tenantId', 'leaseAmount', 'startDate', 'endDate'],
              properties: {
                flatId: { type: 'string', example: '6523abc12345678901234567' },
                tenantId: { type: 'string', example: '6523def12345678901234567' },
                leaseAmount: { type: 'number', example: 500000 },
                monthlyMaintenance: { type: 'number', example: 2500 },
                startDate: { type: 'string', format: 'date', example: '2026-01-01' },
                endDate: { type: 'string', format: 'date', example: '2027-01-01' },
                lockInMonths: { type: 'number', example: 12 },
                noticePeriodDays: { type: 'number', example: 30 },
              },
            },
          },
        },
      },
      responses: {
        201: { description: 'Lease agreement created' },
      },
    },
  },
  '/lease/my': {
    get: {
      tags: ['Lease System'],
      summary: 'Get My Active Leases',
      security: [{ bearerAuth: [] }],
      description: 'Returns active leases for current logged-in Owner or Tenant.',
      responses: {
        200: { description: 'List of user leases' },
      },
    },
  },
  '/lease/{id}': {
    get: {
      tags: ['Lease System'],
      summary: 'Get Lease Details by ID',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Full lease agreement details' },
      },
    },
  },
  '/lease/{id}/accept': {
    post: {
      tags: ['Lease System'],
      summary: 'Tenant Accept Lease Agreement',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Lease accepted by tenant' },
      },
    },
  },
  '/lease/{id}/reject': {
    post: {
      tags: ['Lease System'],
      summary: 'Tenant Reject Lease Agreement',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Lease rejected' },
      },
    },
  },
  '/lease/{id}/terminate': {
    post: {
      tags: ['Lease System'],
      summary: 'Terminate Lease Agreement',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Lease terminated' },
      },
    },
  },
  '/lease/amount-payment': {
    post: {
      tags: ['Lease System'],
      summary: 'Record Lease Amount Payment',
      security: [{ bearerAuth: [] }],
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: {
              type: 'object',
              required: ['leaseAgreementId', 'amount', 'paymentMode'],
              properties: {
                leaseAgreementId: { type: 'string' },
                amount: { type: 'number', example: 100000 },
                paymentMode: { type: 'string', example: 'UPI' },
                transactionReference: { type: 'string', example: 'UPI-9876543210' },
              },
            },
          },
        },
      },
      responses: {
        200: { description: 'Payment recorded' },
      },
    },
  },
  '/lease/{id}/maintenance-payments': {
    get: {
      tags: ['Lease System'],
      summary: 'Get Maintenance Payment History',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'List of maintenance records' },
      },
    },
  },
  '/lease/expense/add': {
    post: {
      tags: ['Lease System'],
      summary: 'Add Standalone Lease Expense',
      security: [{ bearerAuth: [] }],
      responses: {
        201: { description: 'Expense added to lease record' },
      },
    },
  },
  '/lease/settlement/initiate': {
    post: {
      tags: ['Lease System'],
      summary: 'Initiate Lease Settlement',
      security: [{ bearerAuth: [] }],
      description: 'Owner/Manager initiates lease end settlement for returning deposit minus deductions.',
      responses: {
        200: { description: 'Lease settlement initiated' },
      },
    },
  },
  '/lease/settlement/admin/escalated': {
    get: {
      tags: ['Lease System'],
      summary: 'Get Escalated Lease Settlements for Admin',
      security: [{ bearerAuth: [] }],
      responses: {
        200: { description: 'List of disputes escalated to admin' },
      },
    },
  },
};
