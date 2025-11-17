import { LandSell } from "../models/landsell.model.js";
import ApiError from "../utils/ApiError.js";
import ApiResponse from "../utils/ApiResponse.js";
import { asyncHandler } from "../utils/asyncHandler.js";

const landsell = asyncHandler(async (req, res) => {
  try {
    const user = req.user; // from verifyJWT

    // Only Owner or Tenant can list land
    if (!user || !["Owner", "Tenant"].includes(user.role)) {
      throw new ApiError(403, "Only Owners or Tenants can list land for sale");
    }

    // Extract body data
    let {
      propertyName,
      propertyType,
      address,
      city,
      state,
      pinCode,
      location,
      propertyLength,
      propertyWidth,
      totalAreaSqft,
      pricePerSqft,
      totalPrice,
      propertyDirection,
      additionalDetails,
      ownerName,
      ownerPhone,
      nearbyLandmarks,
    } = req.body;

    // Convert numbers
    if (propertyLength) propertyLength = Number(propertyLength);
    if (propertyWidth) propertyWidth = Number(propertyWidth);
    if (totalAreaSqft) totalAreaSqft = Number(totalAreaSqft);
    if (pricePerSqft) pricePerSqft = Number(pricePerSqft);
    if (totalPrice) totalPrice = Number(totalPrice);

    // Parse Nearby Landmarks if Flutter sends JSON string
    if (nearbyLandmarks) {
      try {
        nearbyLandmarks =
          typeof nearbyLandmarks === "string"
            ? JSON.parse(nearbyLandmarks)
            : nearbyLandmarks;
      } catch (err) {
        throw new ApiError(400, "Invalid nearbyLandmarks format");
      }
    }

    // Handle S3 image uploads
    let propertyImages = [];
    if (req.s3Uploads?.propertyImages) {
      const imgs = req.s3Uploads.propertyImages;
      propertyImages = Array.isArray(imgs)
        ? imgs.map((i) => i.url)
        : [imgs.url];
    }

    // Create Land Sale entry
    const land = await LandSell.create({
      listedBy: user._id,
      propertyName,
      propertyType,
      address,
      city,
      state,
      pinCode,
      location,
      propertyLength,
      propertyWidth,
      totalAreaSqft,
      pricePerSqft,
      totalPrice,
      propertyDirection,
      additionalDetails,
      ownerName,
      ownerPhone,
      propertyImages,
      nearbyLandmarks,
    });

    return res
      .status(201)
      .json(
        ApiResponse.success(land, "Land listed for sale successfully")
      );
  } catch (err) {
    console.error("❌ Land Sell Error:", err);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to list land", err.message));
  }
});




export const sell = {
landsell,
};