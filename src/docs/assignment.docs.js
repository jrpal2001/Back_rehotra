export const assignmentPaths = {
  // ==================== OWNER & MANAGER ASSIGNMENT ====================
  '/auth/owner/flat/assignTenant': {
    post: {
      tags: ['Flat Assignment & Tenancy'],
      summary: 'Owner Assign Flat to Tenant',
      security: [{ bearerAuth: [] }],
      description: 'Owner assigns a flat to a tenant with rent, security deposit, maintenance, move-in date, and agreement document.',
      responses: {
        201: { description: 'Tenant assigned to flat successfully' },
        400: { description: 'Validation error or flat occupied' },
      },
    },
  },
  '/auth/manager/flat/assignTenant': {
    post: {
      tags: ['Flat Assignment & Tenancy'],
      summary: 'Manager Assign Flat to Tenant',
      security: [{ bearerAuth: [] }],
      description: 'Manager assigns a flat to a tenant for assigned buildings.',
      responses: {
        201: { description: 'Tenant assigned successfully' },
      },
    },
  },
  '/auth/owner/flat/updateAssignedTenant/{assignmentId}': {
    patch: {
      tags: ['Flat Assignment & Tenancy'],
      summary: 'Owner Update Assigned Tenant Details',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'assignmentId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Assigned tenant details updated' },
      },
    },
  },
  '/auth/manager/flat/updateAssignedTenant/{assignmentId}': {
    patch: {
      tags: ['Flat Assignment & Tenancy'],
      summary: 'Manager Update Assigned Tenant Details',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'assignmentId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Assigned tenant details updated' },
      },
    },
  },
  '/auth/owner/unassign/{assignmentId}': {
    patch: {
      tags: ['Flat Assignment & Tenancy'],
      summary: 'Owner Unassign Tenant from Flat',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'assignmentId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Tenant unassigned and flat marked vacant' },
      },
    },
  },
  '/auth/manager/unassign/{assignmentId}': {
    patch: {
      tags: ['Flat Assignment & Tenancy'],
      summary: 'Manager Unassign Tenant from Flat',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'assignmentId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Tenant unassigned' },
      },
    },
  },
  '/auth/owner/unassignRoommate/{assignmentId}': {
    patch: {
      tags: ['Flat Assignment & Tenancy'],
      summary: 'Owner Unassign Specific Roommate from Shared Flat',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'assignmentId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Roommate unassigned' },
      },
    },
  },
  '/auth/manager/unassignRoommate/{assignmentId}': {
    patch: {
      tags: ['Flat Assignment & Tenancy'],
      summary: 'Manager Unassign Specific Roommate from Shared Flat',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'assignmentId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Roommate unassigned' },
      },
    },
  },
  '/auth/owner/flat/addBachelor': {
    patch: {
      tags: ['Flat Assignment & Tenancy'],
      summary: 'Add Bachelor Roommate to Shared Flat',
      security: [{ bearerAuth: [] }],
      responses: {
        200: { description: 'Bachelor roommate added' },
      },
    },
  },
  '/auth/owner/assigned-flats': {
    get: {
      tags: ['Flat Assignment & Tenancy'],
      summary: 'Get Owner Assigned Flats',
      security: [{ bearerAuth: [] }],
      responses: {
        200: { description: 'List of flats currently assigned to tenants' },
      },
    },
  },

  // ==================== TENANT ASSIGNMENT ACTIONS ====================
  '/auth/tenant/assignments': {
    get: {
      tags: ['Flat Assignment & Tenancy'],
      summary: 'Tenant Get My Assignments (Switch Flat)',
      security: [{ bearerAuth: [] }],
      description: 'Returns all current and past flat assignments for the logged-in tenant.',
      responses: {
        200: { description: 'List of tenant assignments' },
      },
    },
  },
  '/auth/tenant/assignment/{assignmentId}': {
    get: {
      tags: ['Flat Assignment & Tenancy'],
      summary: 'Tenant Get Assignment Details',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'assignmentId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Full assignment details including rent and conditions' },
      },
    },
  },
  '/auth/tenant/assignment/{assignmentId}/accept': {
    post: {
      tags: ['Flat Assignment & Tenancy'],
      summary: 'Tenant Accept Flat Assignment',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'assignmentId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Assignment accepted by tenant' },
      },
    },
  },
  '/auth/tenant/assignment/{assignmentId}/reject': {
    post: {
      tags: ['Flat Assignment & Tenancy'],
      summary: 'Tenant Reject Flat Assignment',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'assignmentId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Assignment rejected' },
      },
    },
  },
  '/auth/owner/assignment-requests': {
    get: {
      tags: ['Flat Assignment & Tenancy'],
      summary: 'Owner View Pending Assignment Requests',
      security: [{ bearerAuth: [] }],
      responses: {
        200: { description: 'List of pending assignment requests' },
      },
    },
  },
  '/auth/tenant/assignment-requests': {
    get: {
      tags: ['Flat Assignment & Tenancy'],
      summary: 'Tenant View Pending Assignment Requests',
      security: [{ bearerAuth: [] }],
      responses: {
        200: { description: 'List of pending assignments awaiting tenant action' },
      },
    },
  },
  '/auth/owner/assignment/{assignmentId}/propose-reassignment': {
    post: {
      tags: ['Flat Assignment & Tenancy'],
      summary: 'Propose Reassignment (Lease Renewal)',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'assignmentId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Renewal proposal created' },
      },
    },
  },
  '/auth/owner/assignment/{assignmentId}/change-request': {
    post: {
      tags: ['Flat Assignment & Tenancy'],
      summary: 'Request Permission for Condition Update',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'assignmentId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Change request sent to tenant' },
      },
    },
  },
  '/auth/tenant/assignment/{assignmentId}/respond-permission': {
    patch: {
      tags: ['Flat Assignment & Tenancy'],
      summary: 'Tenant Respond to Condition Change Request',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'assignmentId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Permission accepted or rejected' },
      },
    },
  },
  '/auth/owner/assignment/{assignmentId}/conditions': {
    patch: {
      tags: ['Flat Assignment & Tenancy'],
      summary: 'Owner Propose Updated Tenancy Conditions (Rent, Deposit)',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'assignmentId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Updated conditions proposed' },
      },
    },
  },
  '/auth/owner/assignment/{assignmentId}/agreement': {
    patch: {
      tags: ['Flat Assignment & Tenancy'],
      summary: 'Upload Signed Agreement Document',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'assignmentId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Agreement document uploaded' },
      },
    },
  },
  '/auth/assignment/{assignmentId}/conditions-history': {
    get: {
      tags: ['Flat Assignment & Tenancy'],
      summary: 'Get Tenancy Conditions Audit History',
      security: [{ bearerAuth: [] }],
      parameters: [{ name: 'assignmentId', in: 'path', required: true, schema: { type: 'string' } }],
      responses: {
        200: { description: 'Audit timeline of all condition changes' },
      },
    },
  },
};
