import express from "express";
import { getPincodeDetails } from "../controllers/locationLookup.controller.js";
import { validatePincode } from "../validation/location.validation.js";

const router = express.Router();

router.get("/pincode/:pincode", validatePincode, getPincodeDetails);

export default router;
