import Joi from "joi";

export const initiateLeaseSettlementSchema = Joi.object({
  leaseAgreementId: Joi.string().required().messages({
    "string.empty": "leaseAgreementId cannot be empty",
    "any.required": "leaseAgreementId is required",
  }),
  deductions: Joi.array()
    .items(
      Joi.object({
        remark: Joi.string().required().messages({
          "string.empty": "Deduction remark/reason cannot be empty",
          "any.required": "Deduction remark/reason is required",
        }),
        amount: Joi.number().min(0).required().messages({
          "number.min": "Deduction amount cannot be negative",
          "any.required": "Deduction amount is required",
        }),
      }).rename("reason", "remark", { ignoreUndefined: true })
    )
    .optional()
    .default([]),
});

export const updateLeaseDeductionsSchema = Joi.object({
  deductions: Joi.array()
    .items(
      Joi.object({
        remark: Joi.string().required().messages({
          "string.empty": "Deduction remark/reason cannot be empty",
          "any.required": "Deduction remark/reason is required",
        }),
        amount: Joi.number().min(0).required().messages({
          "number.min": "Deduction amount cannot be negative",
          "any.required": "Deduction amount is required",
        }),
      }).rename("reason", "remark", { ignoreUndefined: true })
    )
    .required()
    .messages({
      "any.required": "deductions array is required",
    }),
});

export const leaseSettlementRespondSchema = Joi.object({
  action: Joi.string().valid("accept", "reject").required().messages({
    "any.only": "action must be either accept or reject",
    "any.required": "action is required",
  }),
  reason: Joi.string().allow("", null),
})
  .custom((value, helpers) => {
    if (value.action === "reject" && !value.reason?.trim()) {
      return helpers.error("any.custom", {
        message: "reason is required when action is reject",
      });
    }
    return value;
  })
  .messages({
    "any.custom": "{{#message}}",
  });

export const sendLeaseSettlementToTenantSchema = Joi.object({
  tenantResponseDueAt: Joi.date().iso(),
  hours: Joi.number().integer().min(1).max(720),
})
  .or("tenantResponseDueAt", "hours")
  .messages({
    "object.missing": "Either tenantResponseDueAt or hours is required.",
  });

export const requestLeaseAdminPermissionSchema = Joi.object({
  reason: Joi.string().required().trim().messages({
    "string.empty": "reason cannot be empty",
    "any.required": "reason is required",
  }),
});
