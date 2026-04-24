import Joi from "joi";
import { validate } from "./validator.validation.js";

/* ------------------------ OWNER REGISTRATION ------------------------ */
const ownerRegisterSchema = Joi.object({
  fullName: Joi.string().trim().min(3).max(50).required().label("Full Name"),
  phone: Joi.string()
    .trim()
    .pattern(/^[0-9]{10}$/)
    .required()
    .label("Phone Number"),
});
export const validateOwnerRegister = validate(ownerRegisterSchema);
/* ------------------------ TENANT REGISTRATION ------------------------ */
const tenantRegisterSchema = Joi.object({
  fullName: Joi.string().trim().min(3).max(50).required().label("Full Name"),
  phone: Joi.string()
    .trim()
    .pattern(/^[0-9]{10}$/)
    .required()
    .label("Phone Number"),
});
export const validateTenantRegister = validate(tenantRegisterSchema);

/* ----------------------------- SEND OTP ----------------------------- */
const sendOtpSchema = Joi.object({
  phone: Joi.string().trim().pattern(/^[0-9]{10}$/).required().label("Phone Number"),
  role: Joi.string().valid("Owner", "Manager", "Tenant").required().label("Role"),
});
export const validateSendOtp = validate(sendOtpSchema);

/* ----------------------------- VERIFY OTP --------------------------- */
const verifyOtpSchema = Joi.object({
  phone: Joi.string().trim().pattern(/^[0-9]{10}$/).required().label("Phone Number"),
  otp: Joi.string().length(6).required().label("OTP"),
  FcmTokens: Joi.string().optional(),
  role: Joi.string()
    .valid("Owner", "Manager", "Tenant")
    .required()
    .label("Role")
    .messages({
      "any.only": "Role must be one of: Owner, Manager, Tenant",
      "string.empty": "Role is required",
    }),
});
export const validateVerifyOtp = validate(verifyOtpSchema);

/* -------------------------- CREATE MANAGER -------------------------- */
const createManagerSchema = Joi.object({
  fullName: Joi.string().trim().min(3).max(50).required().label("Full Name"),
  phone: Joi.string().trim().pattern(/^[0-9]{10}$/).required().label("Phone Number"),
  email: Joi.string().email().lowercase().trim().optional().allow("", null).label("Email"),
  education: Joi.string().trim().optional().allow("", null).label("Education"),
  occupation: Joi.string().trim().optional().allow("", null).label("Occupation"),
  address: Joi.string().trim().optional().allow("", null).label("Address"),
  city: Joi.string().trim().optional().allow("", null).label("City"),
  state: Joi.string().trim().optional().allow("", null).label("State"),
  pincode: Joi.string().trim().optional().allow("", null).label("Pincode"),
  gender: Joi.string().valid("Male", "Female", "Other").optional().allow("", null).label("Gender"),
  dateOfBirth: Joi.date().optional().allow("", null).label("Date of Birth"),
  religion: Joi.string()
    .valid("Hindu", "Muslim", "Christian", "Sikh", "Buddhist", "Jainism", "Taoism", "Shinto", "Other")
    .optional()
    .allow("", null)
    .label("Religion"),
  rehotraID: Joi.string().trim().optional().allow("", null).label("Rehotra ID"),

  role: Joi.string().valid("Owner", "Manager", "Tenant", "owner", "manager", "tenant").required().label("Role"),

  // 📸 Profile Photo (optional - can be file upload or URL)
  profilePhoto: Joi.string().uri().optional().allow("", null).label("Profile Photo"),

  // 🏦 Bank Details - nested object
  bankDetails: Joi.object({
    bankName: Joi.string().trim().optional().allow("", null).label("Bank Name"),
    accountNumber: Joi.string().trim().optional().allow("", null).label("Account Number"),
    ifscCode: Joi.string().trim().optional().allow("", null).label("IFSC Code"),
    accountHolderName: Joi.string().trim().optional().allow("", null).label("Account Holder Name"),
    upiId: Joi.string().trim().optional().allow("", null).label("UPI ID"),
    signature: Joi.string().uri().optional().allow("", null).label("Signature"),
  }).optional().label("Bank Details"),

  // 🏦 Bank Details - bracket notation fields from form-data
  "bankDetails[bankName]": Joi.string().trim().optional().allow("", null),
  "bankDetails[accountNumber]": Joi.string().trim().optional().allow("", null),
  "bankDetails[ifscCode]": Joi.string().trim().optional().allow("", null),
  "bankDetails[accountHolderName]": Joi.string().trim().optional().allow("", null),
  "bankDetails[upiId]": Joi.string().trim().optional().allow("", null),
}).unknown(true); // Allow unknown keys for file uploads like idProof, addressProof, panCard, profilePhoto
export const validateCreateManager = validate(createManagerSchema);

/* --------------------------- CREATE TENANT -------------------------- */
const createTenantSchema = Joi.object({
  fullName: Joi.string().trim().min(3).max(50).required().label("Full Name"),
  phone: Joi.string().trim().pattern(/^[0-9]{10}$/).required().label("Phone Number"),
  email: Joi.string().email().lowercase().trim().optional().allow("", null).label("Email"),
  address: Joi.string().trim().optional().allow("", null).label("Address"),
  city: Joi.string().trim().optional().allow("", null).label("City"),
  state: Joi.string().trim().optional().allow("", null).label("State"),
  pincode: Joi.string().trim().optional().allow("", null).label("Pincode"),
  gender: Joi.string().valid("Male", "Female", "Other").optional().allow("", null).label("Gender"),
  dateOfBirth: Joi.date().optional().allow("", null).label("Date of Birth"),
  religion: Joi.string()
    .valid("Hindu", "Muslim", "Christian", "Sikh", "Buddhist", "Jainism", "Taoism", "Shinto", "Other")
    .optional()
    .allow("", null)
    .label("Religion"),
  flatNumber: Joi.string().trim().optional().allow("", null).label("Flat Number"),
  rentAmount: Joi.number().optional().allow("", null).label("Rent Amount"),
  leaseStart: Joi.date().optional().allow("", null).label("Lease Start"),
  leaseEnd: Joi.date().optional().allow("", null).label("Lease End"),
  maritalStatus: Joi.string()
    .trim()
    .valid("Bachelor", "Family")
    .optional()
    .allow("", null)
    .label("Marital Status"),
  rehotraID: Joi.string().trim().optional().allow("", null).label("Rehotra ID"),
  workAddress: Joi.string().trim().optional().allow("", null).label("Work Address"),
  totalMembers: Joi.alternatives().try(Joi.number(), Joi.string()).optional().allow("", null).label("Total Members"),
  owner: Joi.string().trim().optional().allow("", null).label("Owner ID"),
  manager: Joi.string().trim().optional().allow("", null).label("Manager ID"),
  building: Joi.string().trim().optional().allow("", null).label("Building ID"),
  flat: Joi.string().trim().optional().allow("", null).label("Flat ID"),

  // 🆔 Role for Rehotra ID generation
  role: Joi.string().valid("Owner", "Manager", "Tenant", "owner", "manager", "tenant").required().label("Role"),

  // 👨‍👩‍👧‍👦 Family Details - JSON string or array
  familyDetails: Joi.alternatives().try(
    Joi.string(),
    Joi.array().items(Joi.object({
      name: Joi.string().trim().optional().allow("", null),
      relation: Joi.string().trim().optional().allow("", null),
      phone: Joi.string().trim().optional().allow("", null),
      familyPhoto: Joi.string().uri().optional().allow("", null),
    }))
  ).optional().label("Family Details"),

  // 🏦 Bank Details - nested object
  bankDetails: Joi.object({
    bankName: Joi.string().trim().optional().allow("", null).label("Bank Name"),
    accountNumber: Joi.string().trim().optional().allow("", null).label("Account Number"),
    ifscCode: Joi.string().trim().optional().allow("", null).label("IFSC Code"),
    accountHolderName: Joi.string().trim().optional().allow("", null).label("Account Holder Name"),
    upiId: Joi.string().trim().optional().allow("", null).label("UPI ID"),
    signature: Joi.string().uri().optional().allow("", null).label("Signature"),
  }).optional().label("Bank Details"),

  // 🏦 Bank Details - bracket notation fields from form-data
  "bankDetails[bankName]": Joi.string().trim().optional().allow("", null),
  "bankDetails[accountNumber]": Joi.string().trim().optional().allow("", null),
  "bankDetails[ifscCode]": Joi.string().trim().optional().allow("", null),
  "bankDetails[accountHolderName]": Joi.string().trim().optional().allow("", null),
  "bankDetails[upiId]": Joi.string().trim().optional().allow("", null),
}).unknown(true); // Allow unknown keys for familyDetails[0][familyPhoto] etc.
export const validateCreateTenant = validate(createTenantSchema);

/* -------------------------- VERIFY REHOTRA ID ------------------------ */
const verifyRehotraidSchema = Joi.object({
  rehotraID: Joi.string().trim().required().label("Rehotra ID"),
});
export const validateVerifyRehotraid = validate(verifyRehotraidSchema);

/* ------------------------- OWNER EDIT PROFILE ---------------------- */
const ownerEditProfileSchema = Joi.object({
  fullName: Joi.string().trim().min(3).max(50).optional().label("Full Name"),
  phone: Joi.string().trim().pattern(/^[0-9]{10}$/).optional().label("Phone Number"),
  email: Joi.string().email().lowercase().trim().optional().allow("", null).label("Email"),
  address: Joi.string().trim().optional().allow("", null).label("Address"),
  isActive: Joi.boolean().optional().label("Is Active"),
  religion: Joi.string()
    .valid("Hindu", "Muslim", "Christian", "Sikh", "Buddhist", "Jainism", "Taoism", "Shinto", "Other")
    .optional()
    .allow("", null)
    .label("Religion"),
  gender: Joi.string()
    .valid("Male", "Female", "Other")
    .optional()
    .allow("", null)
    .label("Gender"),
  dateOfBirth: Joi.date().optional().allow("", null).label("Date of Birth"),
  education: Joi.string().trim().optional().allow("", null).label("Education"),
  occupation: Joi.string().trim().optional().allow("", null).label("Occupation"),

  // 🧾 Proofs and media (S3 URLs)
  idProof: Joi.string().uri().optional().allow("", null).label("ID Proof"),
  addressProof: Joi.string().uri().optional().allow("", null).label("Address Proof"),
  panCard: Joi.string().uri().optional().allow("", null).label("PAN Card"),
  profilePhoto: Joi.string().uri().optional().allow("", null).label("Profile Photo"),
  rehotraID: Joi.string().trim().optional().allow("", null).label("Rehotra ID"),

  // 🏦 Bank Details (no QR code) - removed pattern validation
  bankDetails: Joi.object({
    bankName: Joi.string().trim().optional().allow("", null).label("Bank Name"),
    accountNumber: Joi.string().trim().optional().allow("", null).label("Account Number"),
    ifscCode: Joi.string().trim().optional().allow("", null).label("IFSC Code"),
    accountHolderName: Joi.string().trim().optional().allow("", null).label("Account Holder Name"),
    upiId: Joi.string().trim().optional().allow("", null).label("UPI ID"),
    signature: Joi.string().uri().optional().allow("", null).label("Signature"),
  })
    .optional()
    .label("Bank Details"),
});
export const validateOwnerEditProfile = validate(ownerEditProfileSchema);
