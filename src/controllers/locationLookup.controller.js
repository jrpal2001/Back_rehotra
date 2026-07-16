import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { getAddressByPincode } from "../services/location.service.js";

export const getPincodeDetails = asyncHandler(async (req, res) => {
  const { pincode } = req.params;
  try {
    const addressDetails = await getAddressByPincode(pincode);
    return res.status(200).json(
      ApiResponse.success(addressDetails, "Address fetched successfully.")
    );
  } catch (error) {
    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.message || "Failed to fetch address details."
    });
  }
});
