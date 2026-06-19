import Joi from "joi";

const objectIdPattern = /^[0-9a-fA-F]{24}$/;

const objectIdSchema = Joi.string().regex(objectIdPattern).messages({
  "string.pattern.base": "Invalid ObjectId format."
});

const amenitySchema = Joi.object({
  name: Joi.string().required().trim().messages({
    "any.required": "Amenity name is required."
  }),
  count: Joi.number().integer().min(0).allow(null).optional()
});

const mealTimeSchema = Joi.object({
  enabled: Joi.boolean().default(true),
  startTime: Joi.string().regex(/^([0-9]|0[0-9]|1[0-9]|2[0-3]):[0-5][0-9]$/).default("08:00").messages({
    "string.pattern.base": "startTime must be in HH:MM format."
  }),
  endTime: Joi.string().regex(/^([0-9]|0[0-9]|1[0-9]|2[0-3]):[0-5][0-9]$/).default("10:00").messages({
    "string.pattern.base": "endTime must be in HH:MM format."
  })
});

const cleaningConfigSchema = Joi.object({
  enabled: Joi.boolean().default(false),
  cleaningDays: Joi.array().items(
    Joi.string().valid("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")
  ).optional(),
  startTime: Joi.string().regex(/^([0-9]|0[0-9]|1[0-9]|2[0-3]):[0-5][0-9]$/).default("09:00").messages({
    "string.pattern.base": "startTime must be in HH:MM format."
  }),
  endTime: Joi.string().regex(/^([0-9]|0[0-9]|1[0-9]|2[0-3]):[0-5][0-9]$/).default("17:00").messages({
    "string.pattern.base": "endTime must be in HH:MM format."
  })
});

// 🏢 Building Setup Schema
export const onboardBuildingSchema = Joi.object({
  name: Joi.string().required().trim().messages({
    "any.required": "Building name is required."
  }),
  description: Joi.string().trim().allow("").optional(),
  buildingAddress: Joi.string().required().trim().messages({
    "any.required": "Building address is required."
  }),
  buildingCity: Joi.string().required().trim().messages({
    "any.required": "City is required."
  }),
  buildingState: Joi.string().required().trim().messages({
    "any.required": "State is required."
  }),
  buildingPinCode: Joi.string().required().trim().messages({
    "any.required": "Pin code is required."
  }),
  buildingLocation: Joi.object({
    type: Joi.string().valid("Point").default("Point"),
    coordinates: Joi.array().items(Joi.number()).length(2).required()
  }).optional(),
  buildingLocationImage: Joi.string().trim().allow(null, "").optional(),
  genderType: Joi.string().valid("Boys", "Girls", "Unisex").required().messages({
    "any.required": "Gender type is required.",
    "any.only": "Gender type must be Boys, Girls, or Unisex."
  }),
  foodAllowType: Joi.string().valid("Veg", "Non-Veg", "Both").required().messages({
    "any.required": "Food allow type is required.",
    "any.only": "Food allow type must be Veg, Non-Veg, or Both."
  }),
  rules: Joi.array().items(Joi.string().trim()).optional(),
  pgImages: Joi.array().items(Joi.string().trim()).optional(),
  totalFloors: Joi.number().integer().min(1).required().messages({
    "any.required": "Total floors count is required.",
    "number.min": "Total floors must be at least 1."
  }),
  commonAmenities: Joi.array().items(amenitySchema).optional(),
  caretaker: Joi.object({
    name: Joi.string().required().trim().messages({
      "any.required": "Caretaker name is required."
    }),
    phone: Joi.string().required().trim().messages({
      "any.required": "Caretaker phone is required."
    }),
    alternatePhone: Joi.string().trim().allow("").optional(),
    email: Joi.string().email().trim().allow("").optional()
  }).required().messages({
    "any.required": "Caretaker details are required."
  }),
  mealConfig: Joi.object({
    breakfast: mealTimeSchema,
    lunch: mealTimeSchema,
    snacks: mealTimeSchema,
    dinner: mealTimeSchema
  }).optional(),
  cleaningConfig: cleaningConfigSchema.optional()
});

// 🏢 Update Building Setup Schema
export const updatePgBuildingSchema = Joi.object({
  name: Joi.string().trim().optional(),
  description: Joi.string().trim().allow("").optional(),
  buildingAddress: Joi.string().trim().optional(),
  buildingCity: Joi.string().trim().optional(),
  buildingState: Joi.string().trim().optional(),
  buildingPinCode: Joi.string().trim().optional(),
  buildingLocation: Joi.object({
    type: Joi.string().valid("Point").default("Point"),
    coordinates: Joi.array().items(Joi.number()).length(2).required()
  }).optional(),
  buildingLocationImage: Joi.string().trim().allow(null, "").optional(),
  genderType: Joi.string().valid("Boys", "Girls", "Unisex").optional().messages({
    "any.only": "Gender type must be Boys, Girls, or Unisex."
  }),
  foodAllowType: Joi.string().valid("Veg", "Non-Veg", "Both").optional().messages({
    "any.only": "Food allow type must be Veg, Non-Veg, or Both."
  }),
  rules: Joi.array().items(Joi.string().trim()).optional(),
  pgImages: Joi.array().items(Joi.string().trim()).optional(),
  totalFloors: Joi.number().integer().min(1).optional().messages({
    "number.min": "Total floors must be at least 1."
  }),
  commonAmenities: Joi.array().items(amenitySchema).optional(),
  caretaker: Joi.object({
    name: Joi.string().trim().optional(),
    phone: Joi.string().trim().optional(),
    alternatePhone: Joi.string().trim().allow("").optional(),
    email: Joi.string().email().trim().allow("").optional()
  }).optional(),
  mealConfig: Joi.object({
    breakfast: mealTimeSchema,
    lunch: mealTimeSchema,
    snacks: mealTimeSchema,
    dinner: mealTimeSchema
  }).optional(),
  cleaningConfig: cleaningConfigSchema.optional()
});

// 🚪 Room Setup Schema
export const onboardRoomSchema = Joi.object({
  pgBuilding: objectIdSchema.required().messages({
    "any.required": "pgBuilding ID is required."
  }),
  roomNumber: Joi.string().required().trim().messages({
    "any.required": "Room number is required."
  }),
  floorNo: Joi.number().integer().min(0).required().messages({
    "any.required": "Floor number is required.",
    "number.min": "Floor number cannot be negative."
  }),
  roomType: Joi.string().valid("AC", "Non-AC").required().messages({
    "any.required": "Room type is required.",
    "any.only": "Room type must be AC or Non-AC."
  }),
  bathroomType: Joi.string().valid("Attached", "Common").required().messages({
    "any.required": "Bathroom type is required.",
    "any.only": "Bathroom type must be Attached or Common."
  }),
  sharingCapacity: Joi.number().integer().min(1).required().messages({
    "any.required": "Sharing capacity is required.",
    "number.min": "Sharing capacity must be at least 1."
  }),
  baseRentPerBed: Joi.number().min(0).required().messages({
    "any.required": "Base rent per bed is required.",
    "number.min": "Base rent cannot be negative."
  }),
  securityDepositPerBed: Joi.number().min(0).required().messages({
    "any.required": "Security deposit per bed is required.",
    "number.min": "Security deposit cannot be negative."
  }),
  roomAmenities: Joi.array().items(amenitySchema).optional(),
  roomImages: Joi.array().items(Joi.string().trim()).optional()
});

// 🚪 Update Room Schema
export const updateRoomSchema = Joi.object({
  roomNumber: Joi.string().trim().optional(),
  floorNo: Joi.number().integer().min(0).optional().messages({
    "number.min": "Floor number cannot be negative."
  }),
  roomType: Joi.string().valid("AC", "Non-AC").optional().messages({
    "any.only": "Room type must be AC or Non-AC."
  }),
  bathroomType: Joi.string().valid("Attached", "Common").optional().messages({
    "any.only": "Bathroom type must be Attached or Common."
  }),
  sharingCapacity: Joi.number().integer().min(1).optional().messages({
    "number.min": "Sharing capacity must be at least 1."
  }),
  baseRentPerBed: Joi.number().min(0).optional().messages({
    "number.min": "Base rent cannot be negative."
  }),
  securityDepositPerBed: Joi.number().min(0).optional().messages({
    "number.min": "Security deposit cannot be negative."
  }),
  roomAmenities: Joi.array().items(amenitySchema).optional(),
  roomImages: Joi.array().items(Joi.string().trim()).optional()
});

// 📅 Booking Proposal Schema
export const createBookingProposalSchema = Joi.object({
  tenant: objectIdSchema.required().messages({
    "any.required": "Tenant ID is required."
  }),
  pgBed: objectIdSchema.required().messages({
    "any.required": "pgBed ID is required."
  }),
  proposedRent: Joi.number().min(0).required().messages({
    "any.required": "Proposed rent is required.",
    "number.min": "Proposed rent cannot be negative."
  }),
  proposedDeposit: Joi.number().min(0).required().messages({
    "any.required": "Proposed deposit is required.",
    "number.min": "Proposed deposit cannot be negative."
  }),
  targetCheckInDate: Joi.date().required().messages({
    "any.required": "Target check-in date is required.",
    "date.base": "Invalid target check-in date."
  })
});

// 🔐 Confirm Check-In Schema
export const confirmCheckInSchema = Joi.object({
  checkoutDate: Joi.date().iso().allow(null).optional().messages({
    "date.format": "checkoutDate must be a valid ISO date."
  }),
  addOns: Joi.object({
    food: Joi.object({
      enabled: Joi.boolean().default(false),
      plan: Joi.string().valid("2-Meals", "3-Meals", "None").default("None"),
      monthlyCharges: Joi.number().min(0).default(0)
    }).optional(),
    laundry: Joi.object({
      enabled: Joi.boolean().default(false),
      monthlyCharges: Joi.number().min(0).default(0)
    }).optional()
  }).optional()
});

// 🔁 Room Change Schema
export const changeRoomSchema = Joi.object({
  checkInId: objectIdSchema.required().messages({
    "any.required": "checkInId is required."
  }),
  toBedId: objectIdSchema.required().messages({
    "any.required": "toBedId is required."
  }),
  reason: Joi.string().trim().allow("").optional(),
  rentAmount: Joi.number().min(0).optional(),
  securityDepositPaid: Joi.number().min(0).optional(),
  bedAmenities: Joi.array().items(
    Joi.object({
      name: Joi.string().required(),
      count: Joi.number().integer().min(1).allow(null).optional()
    })
  ).optional()
});

export const applyScheduledRoomChangeSchema = Joi.object({
  checkInId: objectIdSchema.required().messages({
    "any.required": "checkInId is required."
  })
});

// 🚪 Checkout Tenant Schema
export const checkoutTenantSchema = Joi.object({
  checkInId: objectIdSchema.required().messages({
    "any.required": "checkInId is required."
  }),
  checkOutDate: Joi.date().required().messages({
    "any.required": "checkOutDate is required."
  }),
  deductions: Joi.array().items(
    Joi.object({
      reason: Joi.string().required().trim().messages({
        "any.required": "Deduction reason is required."
      }),
      amount: Joi.number().min(0).required().messages({
        "any.required": "Deduction amount is required.",
        "number.min": "Deduction amount cannot be negative."
      })
    })
  ).optional(),
  remarks: Joi.string().trim().allow("").optional()
});

// 🍳 Menu Template Schema
export const menuTemplateSchema = Joi.object({
  pgBuilding: objectIdSchema.required().messages({
    "any.required": "pgBuilding ID is required."
  }),
  menuItems: Joi.array().items(
    Joi.object({
      dayOfWeek: Joi.array().items(
        Joi.string().valid("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")
      ).min(1).required().messages({
        "any.required": "Day of week is required.",
        "array.min": "At least one day of week is required."
      }),
      mealType: Joi.string().valid("Breakfast", "Lunch", "Snacks", "Dinner").required().messages({
        "any.required": "Meal type is required."
      }),
      menuItem: Joi.string().required().trim().messages({
        "any.required": "Menu item description is required."
      })
    })
  ).required().messages({
    "any.required": "menuItems array is required."
  }),
  mealConfig: Joi.object({
    breakfast: mealTimeSchema,
    lunch: mealTimeSchema,
    snacks: mealTimeSchema,
    dinner: mealTimeSchema
  }).optional()
});

// 🍳 Menu Override Schema
export const menuOverrideSchema = Joi.object({
  pgBuilding: objectIdSchema.required().messages({
    "any.required": "pgBuilding ID is required."
  }),
  date: Joi.date().required().messages({
    "any.required": "Date is required."
  }),
  breakfast: Joi.string().allow("").optional(),
  lunch: Joi.string().allow("").optional(),
  snacks: Joi.string().allow("").optional(),
  dinner: Joi.string().allow("").optional(),
  fullDayOff: Joi.boolean().optional()
});


// 📅 Meal Opt-Out Schema
export const mealOptOutSchema = Joi.object({
  date: Joi.date().required().messages({
    "any.required": "Date is required."
  }),
  mealType: Joi.string().valid("breakfast", "lunch", "snacks", "dinner").required().messages({
    "any.only": "mealType must be breakfast, lunch, snacks, or dinner.",
    "any.required": "mealType is required."
  }),
  optOut: Joi.boolean().required().messages({
    "any.required": "optOut boolean status is required."
  }),
  foodChoice: Joi.string().valid("Veg", "Non-Veg").optional()
});

// 🌴 Leave Request Schema
export const createLeaveRequestSchema = Joi.object({
  checkInId: objectIdSchema.required().messages({
    "any.required": "checkInId is required."
  }),
  startDate: Joi.date().required().messages({
    "any.required": "startDate is required."
  }),
  endDate: Joi.date().min(Joi.ref("startDate")).required().messages({
    "any.required": "endDate is required.",
    "date.min": "endDate must be on or after startDate."
  }),
  reason: Joi.string().trim().allow("").optional()
});

// 🌴 Approve Leave Request Schema
export const approveLeaveRequestSchema = Joi.object({
  action: Joi.string().valid("approve", "reject").required().messages({
    "any.required": "action is required (approve or reject).",
    "any.only": "action must be either 'approve' or 'reject'."
  }),
  leaveDiscountAmount: Joi.number().min(0).optional().default(0).messages({
    "number.min": "leaveDiscountAmount cannot be negative."
  }),
  rejectionReason: Joi.string().trim().max(500).optional().allow("").messages({
    "string.max": "rejectionReason cannot exceed 500 characters."
  })
});

// 💳 Log Payment Schema
export const logPaymentSchema = Joi.object({
  pgCheckIn: objectIdSchema.optional(),
  pgBill: objectIdSchema.optional(),
  paymentType: Joi.string().valid("Rent", "Security Deposit", "Expense").required().messages({
    "any.required": "paymentType is required."
  }),
  amount: Joi.number().min(0).required().messages({
    "any.required": "Amount is required.",
    "number.min": "Amount cannot be negative."
  }),
  paymentDate: Joi.date().default(() => new Date()),
  paymentMode: Joi.string().required().trim().messages({
    "any.required": "paymentMode is required."
  }),
  transactionId: Joi.string().trim().allow("").optional()
}).or("pgCheckIn", "pgBill").messages({
  "object.missing": "At least one of pgCheckIn or pgBill must be provided."
});

// 🔧 Log Expense Schema
export const logExpenseSchema = Joi.object({
  pgCheckIn: objectIdSchema.required().messages({
    "any.required": "pgCheckIn ID is required."
  }),
  expenseType: Joi.string().required().trim().messages({
    "any.required": "expenseType is required."
  }),
  amount: Joi.number().min(0).required().messages({
    "any.required": "Amount is required.",
    "number.min": "Amount cannot be negative."
  }),
  description: Joi.string().trim().allow("").optional(),
  isRecurring: Joi.boolean().default(false).optional()
});

export const updateExpenseSchema = Joi.object({
  expenseType: Joi.string().trim().optional(),
  amount: Joi.number().min(0).optional().messages({
    "number.min": "Amount cannot be negative."
  }),
  description: Joi.string().trim().allow("").optional(),
  isRecurring: Joi.boolean().optional()
});

// 👤 Visitor Schema
export const logVisitorSchema = Joi.object({
  tenant: objectIdSchema.required().messages({
    "any.required": "tenant ID is required."
  }),
  visitorName: Joi.string().required().trim().messages({
    "any.required": "visitorName is required."
  }),
  relation: Joi.string().required().trim().messages({
    "any.required": "relation is required."
  }),
  checkInTime: Joi.date().default(() => new Date()),
  checkOutTime: Joi.date().optional(),
  purpose: Joi.string().trim().allow("").optional()
});

// 🏠 Tolet Status Schema
export const toggleToletStatusSchema = Joi.object({
  targetType: Joi.string().valid("room", "bed").required().messages({
    "any.required": "targetType is required.",
    "any.only": "targetType must be room or bed."
  }),
  targetId: objectIdSchema.required().messages({
    "any.required": "targetId is required."
  }),
  isOffline: Joi.boolean().required().messages({
    "any.required": "isOffline boolean status is required."
  })
});

export const directAssignBedSchema = Joi.object({
  tenant: objectIdSchema.required().messages({
    "any.required": "Tenant ID is required."
  }),
  pgBed: objectIdSchema.required().messages({
    "any.required": "pgBed ID is required."
  }),
  rentAmount: Joi.number().min(0).required().messages({
    "any.required": "Rent amount is required.",
    "number.min": "Rent amount cannot be negative."
  }),
  securityDepositPaid: Joi.number().min(0).required().messages({
    "any.required": "Security deposit paid is required.",
    "number.min": "Security deposit cannot be negative."
  }),
  checkInDate: Joi.date().required().messages({
    "any.required": "Check-in date is required.",
    "date.base": "Invalid check-in date."
  }),
  expectedCheckOutDate: Joi.date().iso().allow(null).optional().messages({
    "date.format": "expectedCheckOutDate must be a valid ISO date."
  }),
  rentDueDay: Joi.number().integer().min(1).max(31).optional().messages({
    "number.min": "rentDueDay must be at least 1.",
    "number.max": "rentDueDay cannot exceed 31."
  }),
  bedAmenities: Joi.array().items(amenitySchema).optional()
});

export const updateTenancyConditionsSchema = Joi.object({
  rentAmount: Joi.number().min(0).optional().messages({
    "number.min": "Rent amount cannot be negative."
  }),
  bedAmenities: Joi.array().items(amenitySchema).optional(),
  immediate: Joi.boolean().optional()
}).or("rentAmount", "bedAmenities").messages({
  "object.missing": "At least one of rentAmount or bedAmenities must be provided."
});

export const applyDiscountSchema = Joi.object({
  discountAmount: Joi.number().min(0).required().messages({
    "any.required": "discountAmount is required.",
    "number.min": "discountAmount cannot be negative."
  }),
  remarks: Joi.string().trim().allow("").optional()
});

export const assignPgBuildingManagerSchema = Joi.object({
  buildingId: objectIdSchema.required().messages({
    "any.required": "buildingId is required."
  }),
  managerId: objectIdSchema.required().messages({
    "any.required": "managerId is required."
  })
});

export const unassignPgBuildingManagerSchema = Joi.object({
  buildingId: objectIdSchema.required().messages({
    "any.required": "buildingId is required."
  })
});

const patchMealTimeSchema = Joi.object({
  enabled: Joi.boolean().optional(),
  startTime: Joi.string().regex(/^([0-9]|0[0-9]|1[0-9]|2[0-3]):[0-5][0-9]$/).optional().messages({
    "string.pattern.base": "startTime must be in HH:MM format."
  }),
  endTime: Joi.string().regex(/^([0-9]|0[0-9]|1[0-9]|2[0-3]):[0-5][0-9]$/).optional().messages({
    "string.pattern.base": "endTime must be in HH:MM format."
  })
});

export const patchMenuTemplateSchema = Joi.object({
  menuItemId: objectIdSchema.optional(),
  dayOfWeek: Joi.array().items(
    Joi.string().valid("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")
  ).optional(),
  mealType: Joi.string().valid("Breakfast", "Lunch", "Snacks", "Dinner").optional(),
  menuItem: Joi.string().trim().optional(),
  deleteMenuItemIds: Joi.array().items(objectIdSchema).optional(),
  addMenuItems: Joi.array().items(
    Joi.object({
      dayOfWeek: Joi.array().items(
        Joi.string().valid("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")
      ).min(1).required(),
      mealType: Joi.string().valid("Breakfast", "Lunch", "Snacks", "Dinner").required(),
      menuItem: Joi.string().required().trim()
    })
  ).optional(),
  menuItems: Joi.array().items(
    Joi.object({
      dayOfWeek: Joi.array().items(
        Joi.string().valid("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")
      ).min(1).required(),
      mealType: Joi.string().valid("Breakfast", "Lunch", "Snacks", "Dinner").required(),
      menuItem: Joi.string().required().trim()
    })
  ).optional(),
  mealConfig: Joi.object({
    breakfast: patchMealTimeSchema.optional(),
    lunch: patchMealTimeSchema.optional(),
    snacks: patchMealTimeSchema.optional(),
    dinner: patchMealTimeSchema.optional()
  }).optional()
});



