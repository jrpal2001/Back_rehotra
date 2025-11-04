import Joi from "joi";
import { validate } from "./validator.validation.js";

 const ownerRegisterSchema = Joi.object({
  fullName: Joi.string().trim().min(3).max(50).required().label("Full Name"),
  phone: Joi.string()
    .trim()
    .pattern(/^[0-9]{10}$/)
    .required()
    .label("Phone Number"),
});

// ✅ Validation Schemas
const sendOtpSchema = Joi.object({
  phone: Joi.string().trim().pattern(/^[0-9]{10}$/).required().label("Phone Number"),
  role: Joi.string().valid('owner', 'manager', 'tenant').required().label("Role")
});

const verifyOtpSchema = Joi.object({
  phone: Joi.string().trim().pattern(/^[0-9]{10}$/).required().label("Phone Number"),
  otp: Joi.string().length(6).required().label("OTP"),
  role: Joi.string()
    .valid("owner", "manager", "tenant")
    .required()
    .label("Role")
    .messages({
      "any.only": "Role must be one of: owner, manager, tenant",
      "string.empty": "Role is required",
    }),
});

const createManagerSchema = Joi.object({
  fullName: Joi.string().trim().min(3).max(50).required().label("Full Name"),
  phone: Joi.string()
    .trim()
    .pattern(/^[0-9]{10}$/)
    .required()
    .label("Phone Number"),
  email: Joi.string().email().lowercase().trim().optional().allow("", null).label("Email"),
  education: Joi.string().trim().optional().allow("", null).label("Education"),
  occupation: Joi.string().trim().optional().allow("", null).label("Occupation"),
  address: Joi.string().trim().optional().allow("", null).label("Address"),
  city: Joi.string().trim().optional().allow("", null).label("City"),
  state: Joi.string().trim().optional().allow("", null).label("State"),
  pincode: Joi.string().trim().optional().allow("", null).label("Pincode"),
  gender: Joi.string().valid('Male', 'Female', 'Other').optional().allow("", null).label("Gender"),
  dateOfBirth: Joi.date().optional().allow(null).label("Date of Birth"),
  religion: Joi.string().valid('Hindu', 'Muslim', 'Christian', 'Sikh', 'Taoism/Shinto', 'Judaism', 'Buddhism', 'Other').optional().allow("", null).label("Religion"),
});

export const validateOwnerRegister = validate(ownerRegisterSchema);
export const validateSendOtp = validate(sendOtpSchema);
export const validateVerifyOtp = validate(verifyOtpSchema);
export const validateCreateManager = validate(createManagerSchema);

// ✅ Tenant creation schema
const createTenantSchema = Joi.object({
  fullName: Joi.string().trim().min(3).max(50).required().label("Full Name"),
  phone: Joi.string()
    .trim()
    .pattern(/^[0-9]{10}$/)
    .required()
    .label("Phone Number"),
  email: Joi.string().email().lowercase().trim().optional().allow("", null).label("Email"),
  address: Joi.string().trim().optional().allow("", null).label("Address"),
  city: Joi.string().trim().optional().allow("", null).label("City"),
  state: Joi.string().trim().optional().allow("", null).label("State"),
  pincode: Joi.string().trim().optional().allow("", null).label("Pincode"),
  gender: Joi.string().valid('Male', 'Female', 'Other').optional().allow("", null).label("Gender"),
  dateOfBirth: Joi.date().optional().allow(null).label("Date of Birth"),
  religion: Joi.string().valid('Hindu', 'Muslim', 'Christian', 'Sikh', 'Taoism/Shinto', 'Judaism', 'Buddhism', 'Other').optional().allow("", null).label("Religion"),
  flatNumber: Joi.string().trim().optional().allow("", null).label("Flat Number"),
  rentAmount: Joi.number().optional().allow(null).label("Rent Amount"),
  leaseStart: Joi.date().optional().allow(null).label("Lease Start"),
  leaseEnd: Joi.date().optional().allow(null).label("Lease End"),
});

export const validateCreateTenant = validate(createTenantSchema);
