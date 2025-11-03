export const validate = (schema) => (req, res, next) => {
  const options = {
    abortEarly: false,    // return all errors
    allowUnknown: false,  // disallow unknown keys
    stripUnknown: true,   // remove unknown keys
  };

  const { error, value } = schema.validate(req.body, options);

  if (error) {
    // Format Joi errors
    const details = error.details.map((d) => ({
      message: d.message.replace(/["]/g, ""),
      path: d.path.join("."),
    }));

    return res.status(422).json({
      success: false,
      message: "Validation error",
      errors: details,
    });
  }

  // replace req.body with the validated & sanitized value
  req.body = value;
  next();
};
