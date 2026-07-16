import Joi from "joi";

const pincodeSchema = Joi.object({
  pincode: Joi.string()
    .trim()
    .length(6)
    .pattern(/^[0-9]+$/)
    .required(),
});

export const validatePincode = (req, res, next) => {
  const { error } = pincodeSchema.validate(req.params);
  if (error) {
    return res.status(400).json({
      success: false,
      message: "Invalid PIN code.",
    });
  }
  next();
};
