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
  types: Joi.string()
});

const verifyOtpSchema = Joi.object({
  phone: Joi.string().trim().pattern(/^[0-9]{10}$/).required().label("Phone Number"),
  otp: Joi.string().length(6).required().label("OTP"),
});

export const validateOwnerRegister = validate(ownerRegisterSchema);
export const validateSendOtp = validate(sendOtpSchema);
export const validateVerifyOtp = validate(verifyOtpSchema);
