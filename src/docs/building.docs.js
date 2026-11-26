export const buildingPaths = {
  '/building': {
    post: {
      tags: ['Building'],
      summary: 'Create Building',
      security: [{ bearerAuth: [] }],
      description: 'Owner creates a new residential/commercial building. Supports multipart image/doc uploads.',
      requestBody: {
        required: true,
        content: {
          'application/json': {
            schema: { $ref: '#/components/schemas/BuildingInput' },
          },
        },
      },
      responses: {
        201: { description: 'Building created successfully' },
        400: { description: 'Validation failed' },
      },
    },
    get: {
      tags: ['Building'],
      summary: 'Get Buildings',
      security: [{ bearerAuth: [] }],
      responses: {
        200: { description: 'List of buildings' },
      },
    },
  },
  '/building/owner': {
    get: {
      tags: ['Building'],
      summary: 'Get Buildings by Logged-in Owner',
      security: [{ bearerAuth: [] }],
      responses: {
        200: { description: 'List of buildings owned by current user' },
      },
    },
  },
  '/building/owner/list': {
    get: {
      tags: ['Building'],
      summary: 'Get Simplified Owner Building List',
      security: [{ bearerAuth: [] }],
      responses: {
        200: { description: 'Shortlist of building IDs and names' },
      },
    },
  },
  '/building/list': {
    get: {
      tags: ['Building'],
      summary: 'Get Simplified Buildings List',
      security: [{ bearerAuth: [] }],
      responses: {
        200: { description: 'Simplified list of buildings for selectors/dropdowns' },
      },
    },
  },
  '/building/detail/{buildingId}': {
    get: {
      tags: ['Building'],
      summary: 'Get Building Detail with Floor-wise Flats',
      security: [{ bearerAuth: [] }],
      parameters: [
        { name: 'buildingId', in: 'path', required: true, schema: { type: 'string' } },
      ],
      responses: {
        200: { description: 'Complete building details with floors and flats' },
      },
    },
  },
  '/building/floors/{buildingId}': {
    get: {
      tags: ['Building'],
      summary: 'Get Building Floors Count & Details',
      security: [{ bearerAuth: [] }],
      parameters: [
        { name: 'buildingId', in: 'path', required: true, schema: { type: 'string' } },
      ],
      responses: {
        200: { description: 'Floor details' },
      },
    },
  },
  '/building/flats/availabletolet': {
    get: {
      tags: ['Building'],
      summary: 'Get Available To-Let Flats in Building',
      security: [{ bearerAuth: [] }],
      responses: {
        200: { description: 'Available flats ready for renting' },
      },
    },
  },
  '/building/{id}': {
    patch: {
      tags: ['Building'],
      summary: 'Update Building',
      security: [{ bearerAuth: [] }],
      parameters: [
        { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
      ],
      responses: {
        200: { description: 'Building updated successfully' },
      },
    },
    delete: {
      tags: ['Building'],
      summary: 'Delete Building',
      security: [{ bearerAuth: [] }],
      parameters: [
        { name: 'id', in: 'path', required: true, schema: { type: 'string' } },
      ],
      responses: {
        200: { description: 'Building deleted successfully' },
      },
    },
  },
};
