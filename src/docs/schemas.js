export const commonSchemas = {
  ApiResponse: {
    type: 'object',
    properties: {
      success: { type: 'boolean', example: true },
      message: { type: 'string', example: 'Operation completed successfully' },
      data: { type: 'object', nullable: true },
    },
  },
  ApiErrorResponse: {
    type: 'object',
    properties: {
      success: { type: 'boolean', example: false },
      message: { type: 'string', example: 'Error message description' },
      statusCode: { type: 'number', example: 400 },
      errors: { type: 'array', items: { type: 'string' }, nullable: true },
    },
  },
  SendOtpRequest: {
    type: 'object',
    required: ['phone'],
    properties: {
      phone: { type: 'string', example: '9876543210' },
      role: { type: 'string', enum: ['owner', 'manager', 'tenant'], example: 'owner' },
    },
  },
  VerifyOtpRequest: {
    type: 'object',
    required: ['phone', 'otp'],
    properties: {
      phone: { type: 'string', example: '9876543210' },
      otp: { type: 'string', example: '123456' },
      fcmToken: { type: 'string', example: 'fcm_token_string...' },
    },
  },
  AdminLoginRequest: {
    type: 'object',
    required: ['email', 'password'],
    properties: {
      email: { type: 'string', format: 'email', example: 'admin@rehotra.com' },
      password: { type: 'string', example: 'AdminPass123#' },
    },
  },
  TenantRegisterRequest: {
    type: 'object',
    required: ['name', 'phone', 'email'],
    properties: {
      name: { type: 'string', example: 'Rahul Sharma' },
      phone: { type: 'string', example: '9876543210' },
      email: { type: 'string', format: 'email', example: 'rahul@example.com' },
      gender: { type: 'string', example: 'Male' },
      maritalStatus: { type: 'string', example: 'Single' },
      foodPreference: { type: 'string', example: 'Vegetarian' },
    },
  },
  OwnerRegisterRequest: {
    type: 'object',
    required: ['name', 'phone', 'email'],
    properties: {
      name: { type: 'string', example: 'Venkatesh Rao' },
      phone: { type: 'string', example: '9876543210' },
      email: { type: 'string', format: 'email', example: 'venkatesh@example.com' },
    },
  },
  BuildingInput: {
    type: 'object',
    required: ['buildingName', 'address', 'city', 'state', 'pincode'],
    properties: {
      buildingName: { type: 'string', example: 'Rehotra Heights' },
      address: { type: 'string', example: '123 Green Valley Road' },
      city: { type: 'string', example: 'Bengaluru' },
      state: { type: 'string', example: 'Karnataka' },
      pincode: { type: 'string', example: '560001' },
      floorsCount: { type: 'number', example: 4 },
      totalFlats: { type: 'number', example: 16 },
    },
  },
  FlatInput: {
    type: 'object',
    required: ['flatNumber', 'buildingId', 'flatType', 'rentAmount'],
    properties: {
      flatNumber: { type: 'string', example: '101' },
      buildingId: { type: 'string', example: '6523abc12345678901234567' },
      floor: { type: 'number', example: 1 },
      flatType: { type: 'string', example: '2BHK' },
      rentAmount: { type: 'number', example: 18000 },
      securityDeposit: { type: 'number', example: 50000 },
      maintenanceAmount: { type: 'number', example: 2000 },
    },
  },
  FeedbackInput: {
    type: 'object',
    required: ['type', 'subject', 'message'],
    properties: {
      type: { type: 'string', enum: ['complaint', 'suggestion'], example: 'complaint' },
      category: { type: 'string', example: 'Maintenance' },
      subject: { type: 'string', example: 'Water tap leaking' },
      message: { type: 'string', example: 'The bathroom tap in flat 201 has a leak.' },
      building: { type: 'string', example: '6523abc12345678901234567' },
      flat: { type: 'string', example: '6523def12345678901234567' },
    },
  },
};
