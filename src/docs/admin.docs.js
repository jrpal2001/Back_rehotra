export const adminPaths = {
  '/admin/login': {
    post: {
      tags: ['Admin'],
      summary: 'Admin Login',
      description: 'Logs in a system administrator with email and password.',
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: { $ref: '#/components/schemas/AdminLoginRequest' },
          },
        },
      },
      responses: {
        200: { description: 'Admin login successful. Returns token and profile.' },
        401: { description: 'Invalid email or password' },
      },
    },
  },
  '/admin/logout': {
    post: {
      tags: ['Admin'],
      summary: 'Admin Logout',
      responses: {
        200: { description: 'Admin logged out' },
      },
    },
  },
  '/admin/refresh-token': {
    post: {
      tags: ['Admin'],
      summary: 'Refresh Admin Access Token',
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: {
              type: 'object',
              required: ['refreshToken'],
              properties: {
                refreshToken: { type: 'string' },
              },
            },
          },
        },
      },
      responses: {
        200: { description: 'New admin token generated' },
      },
    },
  },
  '/admin/profile': {
    get: {
      tags: ['Admin'],
      summary: 'Get Admin Profile',
      security: [{ bearerAuth: [] }],
      responses: {
        200: { description: 'Admin profile returned' },
      },
    },
  },
  '/admin/dashboard': {
    get: {
      tags: ['Admin'],
      summary: 'Get Admin System Dashboard',
      security: [{ bearerAuth: [] }],
      responses: {
        200: { description: 'System-wide metrics: total owners, tenants, managers, buildings, revenue' },
      },
    },
  },
  '/admin/owners': {
    get: {
      tags: ['Admin'],
      summary: 'List All Registered Owners',
      security: [{ bearerAuth: [] }],
      parameters: [
        { name: 'page', in: 'query', schema: { type: 'number', default: 1 } },
        { name: 'limit', in: 'query', schema: { type: 'number', default: 10 } },
        { name: 'search', in: 'query', schema: { type: 'string' } },
      ],
      responses: {
        200: { description: 'Paginated list of owners' },
      },
    },
  },
  '/admin/managers': {
    get: {
      tags: ['Admin'],
      summary: 'List All Property Managers',
      security: [{ bearerAuth: [] }],
      responses: {
        200: { description: 'List of managers' },
      },
    },
  },
  '/admin/tenants': {
    get: {
      tags: ['Admin'],
      summary: 'List All Tenants',
      security: [{ bearerAuth: [] }],
      responses: {
        200: { description: 'List of tenants across the platform' },
      },
    },
  },
  '/admin/service-providers': {
    get: {
      tags: ['Admin'],
      summary: 'List All Service Providers',
      security: [{ bearerAuth: [] }],
      responses: {
        200: { description: 'List of service providers' },
      },
    },
  },
  '/admin/service-provider/verify/{id}': {
    patch: {
      tags: ['Admin'],
      summary: 'Verify Service Provider',
      security: [{ bearerAuth: [] }],
      parameters: [
        { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
      ],
      responses: {
        200: { description: 'Service provider verification status updated' },
      },
    },
  },
  '/admin/block-unblock/{id}': {
    patch: {
      tags: ['Admin'],
      summary: 'Block or Unblock User',
      security: [{ bearerAuth: [] }],
      parameters: [
        { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
      ],
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: {
              type: 'object',
              required: ['isBlocked'],
              properties: {
                isBlocked: { type: 'boolean', example: true },
                reason: { type: 'string', example: 'Violation of community guidelines' },
              },
            },
          },
        },
      },
      responses: {
        200: { description: 'User block status updated' },
      },
    },
  },
  '/admin/buildings': {
    get: {
      tags: ['Admin'],
      summary: 'List All Buildings Across Platform',
      security: [{ bearerAuth: [] }],
      responses: {
        200: { description: 'List of all buildings' },
      },
    },
  },
  '/admin/messages/send': {
    post: {
      tags: ['Admin'],
      summary: 'Send Broadcast Notification Message',
      security: [{ bearerAuth: [] }],
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: {
              type: 'object',
              required: ['title', 'message', 'targetRole'],
              properties: {
                title: { type: 'string', example: 'System Maintenance Notice' },
                message: { type: 'string', example: 'Server maintenance will occur tonight at 2 AM.' },
                targetRole: { type: 'string', enum: ['ALL', 'OWNER', 'TENANT', 'MANAGER'], example: 'ALL' },
              },
            },
          },
        },
      },
      responses: {
        200: { description: 'Broadcast message sent' },
      },
    },
  },
};
