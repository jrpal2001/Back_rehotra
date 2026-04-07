import Joi from "joi";

export const initiateSettlementSchema = Joi.object({
  tenantId: Joi.string().required().messages({
    "string.empty": "tenantId cannot be empty",
    "any.required": "tenantId is required",
  }),
  flatId: Joi.string().required().messages({
    "string.empty": "flatId cannot be empty",
    "any.required": "flatId is required",
  }),
  deductions: Joi.array()
    .items(
      Joi.object({
        remark: Joi.string().required().messages({
          "string.empty": "Deduction remark cannot be empty",
          "any.required": "Deduction remark is required",
        }),
        amount: Joi.number().min(0).required().messages({
          "number.min": "Deduction amount cannot be negative",
          "any.required": "Deduction amount is required",
        }),
      })
    )
    .optional()
    .default([]),
});

export const updateDeductionsSchema = Joi.object({
  deductions: Joi.array()
    .items(
      Joi.object({
        remark: Joi.string().required().messages({
          "string.empty": "Deduction remark cannot be empty",
          "any.required": "Deduction remark is required",
        }),
        amount: Joi.number().min(0).required().messages({
          "number.min": "Deduction amount cannot be negative",
          "any.required": "Deduction amount is required",
        }),
      })
    )
    .required()
    .messages({
      "any.required": "deductions array is required",
    }),
});
