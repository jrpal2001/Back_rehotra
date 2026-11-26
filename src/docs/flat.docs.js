export const flatPaths = {
  '/flat': {
    post: {
      tags: ['Flat'],
      summary: 'Create a Flat',
      security: [{ bearerAuth: [] }],
      description: 'Creates a flat inside a building. Supports file uploads for flat photos.',
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: { $ref: '#/components/schemas/FlatInput' },
          },
        },
      },
      responses: {
        201: { description: 'Flat created successfully' },
      },
    },
    get: {
      tags: ['Flat'],
      summary: 'Get Flats',
      security: [{ bearerAuth: [] }],
      responses: {
        200: { description: 'List of flats' },
      },
    },
  },
  '/flat/{id}': {
    get: {
      tags: ['Flat'],
      summary: 'Get Flat by ID',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Flat details returned' },
      },
    },
    patch: {
      tags: ['Flat'],
      summary: 'Update Flat by ID',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Flat updated' },
      },
    },
    delete: {
      tags: ['Flat'],
      summary: 'Delete Flat by ID',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Flat deleted' },
      },
    },
  },
  '/flat/types': {
    get: {
      tags: ['Flat'],
      summary: 'Get Flat Types',
      description: 'Returns available flat configurations (1RK, 1BHK, 2BHK, 3BHK, etc.).',
      responses: {
        200: { description: 'List of flat types' },
      },
    },
  },
  '/flat/dashboard/flats/{buildingId}': {
    get: {
      tags: ['Flat'],
      summary: 'Get Dashboard Flats for Building',
      parameters: [{ name: 'buildingId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Flats summary for the dashboard' },
      },
    },
  },
  '/flat/getFlatsByBuilding/{buildingId}': {
    get: {
      tags: ['Flat'],
      summary: 'Get All Flats by Building ID',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'buildingId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Flats belonging to building' },
      },
    },
  },
  '/flat/getVacantFlats/{buildingId}': {
    get: {
      tags: ['Flat'],
      summary: 'Get Vacant Flats by Building ID',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'buildingId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'List of unoccupied flats' },
      },
    },
  },
  '/flat/details/{flatId}': {
    get: {
      tags: ['Flat'],
      summary: 'Get Flat Details with Tenancy & Payment History',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'flatId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Comprehensive flat details' },
      },
    },
  },
  '/flat/tolet/{id}': {
    patch: {
      tags: ['Flat'],
      summary: 'Toggle Flat To-Let Listing',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'To-let status updated' },
      },
    },
  },
  '/flat/tolet/all': {
    get: {
      tags: ['Flat'],
      summary: 'Get All To-Let Flats for Renters / Public',
      security: [{ bearerAuth: [] }],
      responses: {
        200: { description: 'Available flats on the market' },
      },
    },
  },
  '/flat/tolet/details/{flatId}': {
    get: {
      tags: ['Flat'],
      summary: 'Get To-Let Flat Details for Prospective Tenant',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'flatId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Detailed to-let flat information' },
      },
    },
  },
};
