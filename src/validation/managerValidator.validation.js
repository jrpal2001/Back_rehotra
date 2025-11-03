export const managerLoginSchema = Joi.object({
  email: Joi.string().trim().email().required().label("Email"),
  password: Joi.string().required().label("Password"),
});