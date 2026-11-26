export const authPaths = {
  '/auth/tenant/register': {
    post: {
      tags: ['Auth & Users'],
      summary: 'Register a new Tenant',
      description: 'Public endpoint to register a new tenant account.',
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: { $ref: '#/components/schemas/TenantRegisterRequest' },
          },
        },
      },
      responses: {
        201: { description: 'Tenant registered successfully' },
        400: { description: 'Validation failed or tenant already exists' },
      },
    },
  },
  '/auth/owner/register': {
    post: {
      tags: ['Auth & Users'],
      summary: 'Register a new Owner',
      description: 'Public endpoint to register a new property owner account.',
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: { $ref: '#/components/schemas/OwnerRegisterRequest' },
          },
        },
      },
      responses: {
        201: { description: 'Owner registered successfully' },
        400: { description: 'Validation error' },
      },
    },
  },
  '/auth/send-otp': {
    post: {
      tags: ['Auth & Users'],
      summary: 'Send OTP for Authentication',
      description: 'Sends a 6-digit one-time password to the requested phone number.',
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: { $ref: '#/components/schemas/SendOtpRequest' },
          },
        },
      },
      responses: {
        200: { description: 'OTP sent successfully' },
        400: { description: 'Invalid phone or parameters' },
      },
    },
  },
  '/auth/verify-otp': {
    post: {
      tags: ['Auth & Users'],
      summary: 'Verify OTP and Login',
      description: 'Validates the submitted OTP. Returns JWT access and refresh tokens upon success.',
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: { $ref: '#/components/schemas/VerifyOtpRequest' },
          },
        },
      },
      responses: {
        200: { description: 'OTP verified. Access & refresh tokens returned.' },
        400: { description: 'Invalid or expired OTP' },
      },
    },
  },
  '/auth/refresh-token': {
    post: {
      tags: ['Auth & Users'],
      summary: 'Refresh Access Token',
      description: 'Generates a fresh JWT access token using a valid refresh token.',
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: {
              type: 'object',
              required: ['refreshToken'],
              properties: {
                refreshToken: { type: 'string', example: 'eyJhbGciOiJIUzI1Ni...' },
              },
            },
          },
        },
      },
      responses: {
        200: { description: 'New access token generated' },
        401: { description: 'Invalid or expired refresh token' },
      },
    },
  },
  '/auth/validate-session': {
    post: {
      tags: ['Auth & Users'],
      summary: 'Validate Session',
      description: 'Checks if the user session/refresh token is active.',
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: {
              type: 'object',
              properties: {
                refreshToken: { type: 'string' },
              },
            },
          },
        },
      },
      responses: {
        200: { description: 'Session is valid' },
        401: { description: 'Session expired' },
      },
    },
  },
  '/auth/states': {
    get: {
      tags: ['Auth & Users'],
      summary: 'Get Indian States',
      description: 'Returns list of Indian states.',
      responses: {
        200: { description: 'List of states' },
      },
    },
  },
  '/auth/cities/{stateCode}': {
    get: {
      tags: ['Auth & Users'],
      summary: 'Get Cities by State Code',
      parameters: [
        {
          name: 'stateCode',
          in: 'path',
          required: true,
          schema: { type: 'string', example: 'KA' },
          description: 'State code (e.g., KA for Karnataka, MH for Maharashtra)',
        },
      ],
      responses: {
        200: { description: 'List of cities in the specified state' },
      },
    },
  },
  '/auth/owner/profile': {
    get: {
      tags: ['Auth & Users'],
      summary: 'Get Owner Profile',
      security: [{ bearerAuth: [] }],
      responses: {
        200: { description: 'Owner profile returned' },
        401: { description: 'Unauthorized' },
      },
    },
  },
  '/auth/owner/dashboard': {
    get: {
      tags: ['Auth & Users'],
      summary: 'Get Owner Dashboard',
      security: [{ bearerAuth: [] }],
      responses: {
        200: { description: 'Owner dashboard metrics (buildings, flats, rents, balances)' },
        401: { description: 'Unauthorized' },
      },
    },
  },
  '/auth/owner/createmanager': {
    post: {
      tags: ['Auth & Users'],
      summary: 'Create Manager under Owner',
      security: [{ bearerAuth: [] }],
      description: 'Allows an owner to create and assign a property manager (multipart/form-data supported for documents).',
      responses: {
        201: { description: 'Manager created successfully' },
        400: { description: 'Validation failed' },
      },
    },
  },
  '/auth/owner/createtenant': {
    post: {
      tags: ['Auth & Users'],
      summary: 'Create Tenant under Owner',
      security: [{ bearerAuth: [] }],
      description: 'Allows an owner to onboard a tenant directly with agreement and documents.',
      responses: {
        201: { description: 'Tenant onboarded successfully' },
        400: { description: 'Validation failed' },
      },
    },
  },
  '/auth/tenant/profile': {
    get: {
      tags: ['Auth & Users'],
      summary: 'Get Tenant Profile',
      security: [{ bearerAuth: [] }],
      responses: {
        200: { description: 'Tenant profile retrieved' },
      },
    },
  },
  '/auth/tenant/dashboard': {
    get: {
      tags: ['Auth & Users'],
      summary: 'Get Tenant Dashboard',
      security: [{ bearerAuth: [] }],
      responses: {
        200: { description: 'Tenant dashboard data (current assignment, pending rent, notices)' },
      },
    },
  },
  '/auth/manager/profile': {
    get: {
      tags: ['Auth & Users'],
      summary: 'Get Manager Profile',
      security: [{ bearerAuth: [] }],
      responses: {
        200: { description: 'Manager profile retrieved' },
      },
    },
  },
  '/auth/manager/dashboard': {
    get: {
      tags: ['Auth & Users'],
      summary: 'Get Manager Dashboard',
      security: [{ bearerAuth: [] }],
      responses: {
        200: { description: 'Manager dashboard data' },
      },
    },
  },
  '/auth/logout': {
    post: {
      tags: ['Auth & Users'],
      summary: 'Logout User',
      security: [{ bearerAuth: [] }],
      responses: {
        200: { description: 'Logged out successfully' },
      },
    },
  },
  '/auth/account': {
    delete: {
      tags: ['Auth & Users'],
      summary: 'Delete Account',
      security: [{ bearerAuth: [] }],
      description: 'Deletes the logged-in user account (Owner, Manager, or Tenant).',
      responses: {
        200: { description: 'Account deleted' },
      },
    },
  },
  '/auth/check-block-status': {
    get: {
      tags: ['Auth & Users'],
      summary: 'Check User Block Status',
      security: [{ bearerAuth: [] }],
      responses: {
        200: { description: 'User active/blocked status' },
      },
    },
  },
  '/auth/location/update': {
    post: {
      tags: ['Location'],
      summary: 'Update User Geolocation',
      security: [{ bearerAuth: [] }],
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: {
              type: 'object',
              required: ['latitude', 'longitude'],
              properties: {
                latitude: { type: 'number', example: 12.9716 },
                longitude: { type: 'number', example: 77.5946 },
                address: { type: 'string', example: 'MG Road, Bangalore' },
              },
            },
          },
        },
      },
      responses: {
        200: { description: 'Location updated successfully' },
      },
    },
  },
  '/auth/location/me': {
    get: {
      tags: ['Location'],
      summary: 'Get Current User Location',
      security: [{ bearerAuth: [] }],
      responses: {
        200: { description: 'User coordinates and address' },
      },
    },
  },
};
