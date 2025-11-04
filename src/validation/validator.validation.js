export const validate = (schema) => (req, res, next) => {
  try {
    if (!req.body) {
      return res.status(400).json({
        success: false,
        message: 'Request body is required',
        data: null
      });
    }

    const options = {
      abortEarly: false,    // return all errors
      allowUnknown: false,  // disallow unknown keys
      stripUnknown: true,   // remove unknown keys
    };

    const { error, value } = schema.validate(req.body, options);

    if (error) {
      // Format Joi errors
      const details = error.details.map((d) => ({
        message: d.message.replace(/"/g, ""),
        path: d.path.join("."),
      }));

      return res.status(422).json({
        success: false,
        message: "Validation error",
        errors: details,
      });
    }

    // Store validated data in req.validatedBody instead of replacing req.body
    req.validatedBody = value;
    next();
  } catch (err) {
    console.error('Validation middleware error:', err);
    return res.status(500).json({
      success: false,
      message: 'Internal server error during validation',
      data: null
    });
  }
};
