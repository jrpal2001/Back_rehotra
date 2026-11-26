export const commonPaths = {
  // ==================== SERVICES ====================
  '/services': {
    post: {
      tags: ['Services'],
      summary: 'Register a Service Provider',
      security: [{ bearerAuth: [] }],
      responses: {
        201: { description: 'Service provider registered' },
      },
    },
    get: {
      tags: ['Services'],
      summary: 'Get All Registered Services',
      security: [{ bearerAuth: [] }],
      responses: {
        200: { description: 'List of services' },
      },
    },
  },
  '/services/service-provided': {
    get: {
      tags: ['Services'],
      summary: 'List Available Service Categories',
      description: 'Plumbing, Electrical, Carpentry, Cleaning, Painting, etc.',
      responses: {
        200: { description: 'Service categories list' },
      },
    },
  },
  '/services/working-days': {
    get: {
      tags: ['Services'],
      summary: 'Get Working Days Enum / Options',
      responses: {
        200: { description: 'Working days list' },
      },
    },
  },
  '/services/{id}': {
    get: {
      tags: ['Services'],
      summary: 'Get Service Provider by ID',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Service provider details' },
      },
    },
    patch: {
      tags: ['Services'],
      summary: 'Update Service Provider Details',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Service provider updated' },
      },
    },
    delete: {
      tags: ['Services'],
      summary: 'Delete Service Provider',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Service provider deleted' },
      },
    },
  },

  // ==================== SELL PROPERTIES ====================
  '/sell/property-types': {
    get: {
      tags: ['Sell & Properties'],
      summary: 'Get Property Types for Sale',
      responses: {
        200: { description: 'Residential, Commercial, Land, Villa, etc.' },
      },
    },
  },
  '/sell/land/sell': {
    post: {
      tags: ['Sell & Properties'],
      summary: 'Post Land for Sale',
      security: [{ bearerAuth: [] }],
      responses: {
        201: { description: 'Land listing created' },
      },
    },
  },
  '/sell/land/list': {
    get: {
      tags: ['Sell & Properties'],
      summary: 'List Lands Posted by Logged-in User',
      security: [{ bearerAuth: [] }],
      responses: {
        200: { description: 'List of land listings' },
      },
    },
  },
  '/sell/property/sell': {
    post: {
      tags: ['Sell & Properties'],
      summary: 'Post Building or Flat for Sale',
      security: [{ bearerAuth: [] }],
      responses: {
        201: { description: 'Property sale listing created' },
      },
    },
  },
  '/sell/property/list': {
    get: {
      tags: ['Sell & Properties'],
      summary: 'List Properties for Sale by Current User',
      security: [{ bearerAuth: [] }],
      responses: {
        200: { description: 'User sale listings' },
      },
    },
  },
  '/sell/all': {
    get: {
      tags: ['Sell & Properties'],
      summary: 'Browse All Properties and Lands for Sale',
      security: [{ bearerAuth: [] }],
      responses: {
        200: { description: 'All active listings' },
      },
    },
  },

  // ==================== SETTLEMENT ====================
  '/settlement/initiate': {
    post: {
      tags: ['Settlement'],
      summary: 'Initiate Flat Deposit Settlement',
      security: [{ bearerAuth: [] }],
      description: 'Owner initiates move-out settlement to calculate damage deductions and deposit refund.',
      responses: {
        200: { description: 'Settlement initiated' },
      },
    },
  },
  '/settlement/admin/escalated': {
    get: {
      tags: ['Settlement'],
      summary: 'Get All Escalated Settlements for Admin',
      security: [{ bearerAuth: [] }],
      responses: {
        200: { description: 'Escalated settlements requiring admin intervention' },
      },
    },
  },
  '/settlement/{id}/deductions': {
    patch: {
      tags: ['Settlement'],
      summary: 'Update Settlement Deductions',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Deductions updated' },
      },
    },
  },
  '/settlement/{id}/respond': {
    post: {
      tags: ['Settlement'],
      summary: 'Tenant Accept or Reject Settlement Offer',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Response recorded' },
      },
    },
  },
  '/settlement/{id}': {
    get: {
      tags: ['Settlement'],
      summary: 'Get Settlement Details by ID',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Settlement status, itemized deductions, and refund amount' },
      },
    },
  },

  // ==================== VISIT REQUESTS ====================
  '/visit-request/initiate': {
    post: {
      tags: ['Visit Requests'],
      summary: 'Schedule a Visit to Flat or Building',
      security: [{ bearerAuth: [] }],
      responses: {
        201: { description: 'Visit request created' },
      },
    },
  },
  '/visit-request/{requestId}/accept': {
    patch: {
      tags: ['Visit Requests'],
      summary: 'Tenant Accept Visit Request',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'requestId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Visit request accepted' },
      },
    },
  },
  '/visit-request/{requestId}/reject': {
    patch: {
      tags: ['Visit Requests'],
      summary: 'Tenant Reject Visit Request',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'requestId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Visit request rejected' },
      },
    },
  },
  '/visit-request/{requestId}/complete': {
    patch: {
      tags: ['Visit Requests'],
      summary: 'Mark Visit Request Complete',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'requestId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Visit marked completed' },
      },
    },
  },
  '/visit-request/list/{assignmentId}': {
    get: {
      tags: ['Visit Requests'],
      summary: 'Get Visit Requests for Assignment',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'assignmentId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'List of visits' },
      },
    },
  },

  // ==================== FEEDBACK / COMPLAINTS ====================
  '/feedback': {
    post: {
      tags: ['Feedback & Complaints'],
      summary: 'Submit a Complaint or Suggestion',
      security: [{ bearerAuth: [] }],
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: { $ref: '#/components/schemas/FeedbackInput' },
          },
        },
      },
      responses: {
        201: { description: 'Feedback submitted successfully' },
      },
    },
    get: {
      tags: ['Feedback & Complaints'],
      summary: 'Get Feedback History of Current User',
      security: [{ bearerAuth: [] }],
      responses: {
        200: { description: 'List of complaints and suggestions' },
      },
    },
  },
  '/feedback/{id}': {
    get: {
      tags: ['Feedback & Complaints'],
      summary: 'Get Feedback Details by ID',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Feedback details' },
      },
    },
  },

  // ==================== LOCATION ====================
  '/location/pincode/{pincode}': {
    get: {
      tags: ['Location'],
      summary: 'Lookup Post Office & City by Pincode',
      parameters: [{ name: 'pincode', in: 'path', required: true, schema: { type: 'string', example: '560001' } }],
      responses: {
        200: { description: 'Location details with state, district, city' },
      },
    },
  },

  // ==================== DEMO IMAGES ====================
  '/demo-images': {
    get: {
      tags: ['Demo Images'],
      summary: 'Get All Demo Image Categories',
      responses: {
        200: { description: 'List of demo image categories' },
      },
    },
    post: {
      tags: ['Demo Images'],
      summary: 'Create Demo Image Category',
      security: [{ bearerAuth: [] }],
      responses: {
        201: { description: 'Category created' },
      },
    },
  },

  // ==================== NOTIFICATIONS ====================
  '/notifications': {
    get: {
      tags: ['Notifications'],
      summary: 'Get Notifications',
      responses: {
        200: { description: 'List of system notifications' },
      },
    },
    post: {
      tags: ['Notifications'],
      summary: 'Send Targeted Notification',
      responses: {
        200: { description: 'Notification queued/sent' },
      },
    },
  },
  '/notifications/all': {
    post: {
      tags: ['Notifications'],
      summary: 'Broadcast Push Notification to All Devices',
      responses: {
        200: { description: 'Broadcast sent' },
      },
    },
  },
  '/notifications/my': {
    get: {
      tags: ['Notifications'],
      summary: 'Get Current User Push Notifications',
      security: [{ bearerAuth: [] }],
      responses: {
        200: { description: 'Notifications for logged-in user' },
      },
    },
    delete: {
      tags: ['Notifications'],
      summary: 'Delete Notifications for Logged-in User',
      security: [{ bearerAuth: [] }],
      responses: {
        200: { description: 'Notifications removed' },
      },
    },
  },
  '/notifications/subscribeToken': {
    post: {
      tags: ['Notifications'],
      summary: 'Subscribe FCM Device Token',
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: {
              type: 'object',
              required: ['token'],
              properties: {
                token: { type: 'string', example: 'fcm_device_token_string' },
              },
            },
          },
        },
      },
      responses: {
        200: { description: 'Device token subscribed' },
      },
    },
  },
};
