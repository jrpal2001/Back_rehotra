import Joi from "joi";
import { validate } from "./validator.validation.js";

export const adminCreateSchema = Joi.object({
  name: Joi.string().trim().min(2).max(50).required().label("Name"),
  email: Joi.string().trim().email().required().label("Email"),
  password: Joi.string()
    .min(8)
    .max(128)
    .pattern(new RegExp("(?=.*[a-z])")) // at least one lowercase
    .pattern(new RegExp("(?=.*[A-Z])")) // at least one uppercase
    .pattern(new RegExp("(?=.*[0-9])")) // at least one digit
    .pattern(new RegExp("(?=.*[!@#$%^&*])")) // at least one special char
    .required()
    .label("Password")
    .messages({
      "string.pattern.base":
        "Password must include lowercase, uppercase, number and special character",
    }),
  role: Joi.string().valid("admin", "superadmin").optional().label("Role"),
  phone: Joi.string()
    .pattern(/^[0-9]{7,15}$/)
    .optional()
    .label("Phone")
    .messages({ "string.pattern.base": "Phone must be digits (7-15 chars)" }),
});

/**
 * Admin login
 * - email: required
 * - password: required
 */
export const adminLoginSchema = Joi.object({
  email: Joi.string().trim().email().required().label("Email"),
  password: Joi.string().required().label("Password"),
  fcmToken: Joi.string().trim().allow("", null).optional().label("FCM Token"),
});

/**
 * Admin update profile
 * - allow updating name, phone, role (if authorized), and email (optional)
 * - password update is handled in separate route
 */
export const adminUpdateSchema = Joi.object({
  name: Joi.string().trim().min(2).max(50).optional().label("Name"),
  email: Joi.string().trim().email().optional().label("Email"),
  phone: Joi.string()
    .pattern(/^[0-9]{7,15}$/)
    .optional()
    .label("Phone")
    .messages({ "string.pattern.base": "Phone must be digits (7-15 chars)" }),
  role: Joi.string().valid("admin", "superadmin").optional().label("Role"),
}).min(1); // require at least one field to update

/**
 * Change password
 * - oldPassword: required
 * - newPassword: required and must follow strong rules and not equal oldPassword
 * - confirmPassword: must match newPassword
 */
export const changePasswordSchema = Joi.object({
  oldPassword: Joi.string().required().label("Old password"),
  newPassword: Joi.string()
    .min(8)
    .max(128)
    .pattern(new RegExp("(?=.*[a-z])"))
    .pattern(new RegExp("(?=.*[A-Z])"))
    .pattern(new RegExp("(?=.*[0-9])"))
    .pattern(new RegExp("(?=.*[!@#$%^&*])"))
    .required()
    .label("New password")
    .messages({
      "string.pattern.base":
        "New password must include lowercase, uppercase, number and special character",
    }),
  confirmPassword: Joi.string().required().valid(Joi.ref("newPassword")).messages({
    "any.only": "Confirm password does not match new password",
  }),
}).custom((value, helpers) => {
  if (value.oldPassword && value.oldPassword === value.newPassword) {
    return helpers.message("New password must be different from old password");
  }
  return value;
});

/* ===========================
   Export convenience middlewares
   =========================== */

export const validateAdminCreate = validate(adminCreateSchema);
export const validateAdminLogin = validate(adminLoginSchema);
export const validateAdminUpdate = validate(adminUpdateSchema);
export const validateChangePassword = validate(changePasswordSchema);
