import mongoose from "mongoose";
import { asyncHandler } from "../../utils/asyncHandler.js";
import { ApiResponse } from "../../utils/ApiResponse.js";
import { ApiError } from "../../utils/ApiError.js";
import Flat from "../../models/Flat.model.js";
import Building from "../../models/Building.model.js";
import FlatModel from "../../models/Flat.model.js";
import Rent from "../../models/rent.model.js";
import { Manager } from "../../models/users/Manager.model.js";
import { Tenant } from "../../models/users/Tenant.model.js";

// 🧹 Helper: Remove empty string fields recursively
const sanitizePayload = (obj) => {
  if (!obj || typeof obj !== "object") return obj;
  if (Array.isArray(obj)) {
    return obj.map(item => sanitizePayload(item)).filter(item => item !== undefined);
  }
  Object.keys(obj).forEach((key) => {
    if (obj[key] === "" || obj[key] === "null" || obj[key] === "undefined") {
      delete obj[key];
    } else if (typeof obj[key] === "object") {
      sanitizePayload(obj[key]);
    }
  });
  return obj;
};

// 🧠 Helper: safely parse JSON in case fields come as string (form-data from Postman)
//
const parseMaybeJSON = (value) => {
  if (typeof value === "string") {
    try {
      return JSON.parse(value);
    } catch {
      return value;
    }
  }
  return value;
};


const getFlatTypes = asyncHandler(async (req, res) => {
  try {
    // 🔥 Dynamically extract enum values from schema
    const flatTypeList = Flat.schema.path("flatType").enumValues;

    return res.status(200).json(
      ApiResponse.success(flatTypeList, "Flat types fetched successfully")
    );
  } catch (error) {
    console.error("❌ Error in getFlatTypes:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch flat types"));
  }
});

const createFlat = asyncHandler(async (req, res) => {
  try {
    const user = req.user;

    // 1️⃣ Only Owner can create flats
    if (!user || user.role.toLowerCase() !== "owner") {
      throw new ApiError(403, "Only owners can create flats.");
    }

    // 2️⃣ Extract Body Fields
    let {
      building,
      floorNumber,
      flatNumber,
      flatType,
      layoutDetails,
      areaInSqFt,
      rent,
      securityDeposit,
      rentNegotiable,
      maintenanceCharges,
      membersAllowed,

      preferences,
      electricity,
      water,

      appliances,
      electronnics,
      kitchenAppliances,
      entertainment,
      furnitureItems,
      decorations,
      security,
      other
    } = sanitizePayload(req.body);

    // JSON parser helper
    const parseMaybeJSON = (v) => {
      try {
        return typeof v === "string" ? JSON.parse(v) : v;
      } catch {
        return undefined;
      }
    };

    // Parse object fields
    layoutDetails = parseMaybeJSON(layoutDetails);
    preferences = parseMaybeJSON(preferences);
    electricity = parseMaybeJSON(electricity);
    water = parseMaybeJSON(water);

    appliances = parseMaybeJSON(appliances);
    electronnics = parseMaybeJSON(electronnics);
    kitchenAppliances = parseMaybeJSON(kitchenAppliances);
    entertainment = parseMaybeJSON(entertainment);
    furnitureItems = parseMaybeJSON(furnitureItems);
    decorations = parseMaybeJSON(decorations);
    security = parseMaybeJSON(security);
    other = parseMaybeJSON(other);

    // 3️⃣ Validate Required Fields
    if (
      !building ||
      !floorNumber ||
      !flatNumber ||
      !flatType ||
      !areaInSqFt ||
      !rent ||
      !securityDeposit
    ) {
      throw new ApiError(
        400,
        "Missing required fields: building, floorNumber, flatNumber, flatType, areaInSqFt, rent, securityDeposit"
      );
    }

    // 4️⃣ Check Building Exists
    const buildingRecord = await Building.findById(building);
    if (!buildingRecord) {
      throw new ApiError(404, "Building not found.");
    }

    // 5️⃣ Check Duplicate Flat (flatNumber + floor + building)
    const existingFlat = await Flat.findOne({
      building,
      floorNumber,
      flatNumber,
    });

    if (existingFlat) {
      throw new ApiError(400, "Flat already exists on this floor.");
    }

    // 6️⃣ Handle S3 flatImage (now an array)
    let flatImage = [];
    if (req.s3Uploads?.flatImage) {
      flatImage = Array.isArray(req.s3Uploads.flatImage)
        ? req.s3Uploads.flatImage.map(img => img.url)
        : [req.s3Uploads.flatImage.url];
    }

    // 7️⃣ Create Flat
    const newFlat = await Flat.create({
      building,
      owner: user._id,
      manager: buildingRecord.manager || null,

      floorNumber: Number(floorNumber),
      flatNumber: flatNumber.trim(),
      flatType,

      // Only include layoutDetails for custom "BHK" type, set null for all others
      layoutDetails: flatType === "BHK" ? layoutDetails : null,
      areaInSqFt: Number(areaInSqFt),

      rent: Number(rent),
      securityDeposit: Number(securityDeposit),
      rentNegotiable:
        rentNegotiable === "true" || rentNegotiable === true,

      maintenanceCharges: Number(maintenanceCharges) || 0,
      membersAllowed: Number(membersAllowed) || 1,

      preferences,
      electricity,
      water,

      appliances,
      electronnics,
      kitchenAppliances,
      entertainment,
      furnitureItems,
      decorations,
      security,
      other,

      flatImage
    });

    // 8️⃣ Update Building Stats
    buildingRecord.flats.push(newFlat._id);
    await buildingRecord.updateFlatStats();

    // ✅ Update Owner's totalFlats count
    const { Owner } = await import("../../models/users/Owner.model.js");
    await Owner.findByIdAndUpdate(user._id, {
      $inc: { totalFlats: 1 }, // Increment totalFlats by 1
    });

    // 9️⃣ Response
    return res.status(201).json(
      ApiResponse.success(
        { flat: newFlat },
        "Flat created successfully"
      )
    );
  } catch (error) {
    console.error("❌ Error creating flat:", error);
    return res
      .status(500)
      .json(ApiResponse.error(error.message || "Failed to create flat"));
  }
});


// export const createFlat = asyncHandler(async (req, res) => {
//   try {
//     const user = req.user; // from verifyJWT middleware

//     // ✅ Step 1: Only Owners can create flats
//     if (!user || user.role?.toLowerCase() !== "owner") {
//       return res
//         .status(403)
//         .json(ApiResponse.error("Access denied. Only owners can create flats."));
//     }

//     // ✅ Step 2: Extract fields
//     let {
//       building,
//       floorNumber,
//       flatNumber,
//       flatType,
//       layoutDetails,
//       areaInSqFt,
//       rent,
//       securityDeposit,
//       rentNegotiable,
//       maintenanceCharges,
//       membersAllowed,
//       preferences,
//       electricity,
//       water,
//       appliances,
//       kitchenAppliances,
//       furnitureItems,
//       entertainment,
//       decorations,
//       securityItems,
//       otherItems,
//     } = req.body;

//     // ✅ Step 3: Parse JSON fields if coming from multipart/form-data
//     layoutDetails = parseMaybeJSON(layoutDetails);
//     preferences = parseMaybeJSON(preferences);
//     electricity = parseMaybeJSON(electricity);
//     water = parseMaybeJSON(water);
//     appliances = parseMaybeJSON(appliances);
//     kitchenAppliances = parseMaybeJSON(kitchenAppliances);
//     furnitureItems = parseMaybeJSON(furnitureItems);
//     entertainment = parseMaybeJSON(entertainment);
//     decorations = parseMaybeJSON(decorations);
//     securityItems = parseMaybeJSON(securityItems);
//     otherItems = parseMaybeJSON(otherItems);

//     // ✅ Step 4: Validate required fields
//     if (
//       !building ||
//       !floorNumber?.toString().trim() ||
//       !flatNumber ||
//       !flatType ||
//       !areaInSqFt ||
//       !rent ||
//       !securityDeposit
//     ) {
//       return res
//         .status(400)
//         .json(ApiResponse.error("Required fields missing. Please check flat details."));
//     }

//     // ✅ Step 5: Validate building
//     const buildingRecord = await Building.findById(building);
//     if (!buildingRecord) {
//       return res.status(404).json(ApiResponse.error("Building not found."));
//     }

//     // ✅ Step 6: Check for duplicate flat in same floor & building
//     const existingFlat = await Flat.findOne({ building, floorNumber, flatNumber });
//     if (existingFlat) {
//       return res
//         .status(400)
//         .json(ApiResponse.error("Flat with same number already exists on this floor."));
//     }

//     // ✅ Step 7: Handle Flat Image (from S3)
//     let flatImage = null;
//     if (req.s3Uploads && req.s3Uploads.flatImage) {
//       flatImage = Array.isArray(req.s3Uploads.flatImage)
//         ? req.s3Uploads.flatImage[0].url
//         : req.s3Uploads.flatImage.url;
//     }

//     // ✅ Step 8: Create Flat
//     const newFlat = await Flat.create({
//       building,
//       owner: user._id,
//       manager: req.body.manager || buildingRecord.manager || null,
//       floorNumber: Number(floorNumber),
//       flatNumber: flatNumber.trim(),
//       flatType,
//       layoutDetails: flatType === "BHK" ? layoutDetails : undefined,
//       areaInSqFt: Number(areaInSqFt),
//       rent: Number(rent),
//       securityDeposit: Number(securityDeposit),
//       rentNegotiable:
//         rentNegotiable === "true" || rentNegotiable === true ? true : false,
//       maintenanceCharges: Number(maintenanceCharges) || 0,
//       membersAllowed: Number(membersAllowed) || 1,
//       preferences,
//       electricity,
//       water,
//       appliances,
//       kitchenAppliances,
//       furnitureItems,
//       entertainment,
//       decorations,
//       securityItems,
//       otherItems,
//       flatImage,
//     });

//     // ✅ Step 9: Link Flat with Building
//     buildingRecord.flats.push(newFlat._id);
//     await buildingRecord.updateFlatStats();

//     // ✅ Step 10: Return Success Response with complete flat details
//     const flatResponse = {
//       _id: newFlat._id,
//       building: newFlat.building,
//       owner: newFlat.owner,
//       manager: newFlat.manager,
//       floorNumber: newFlat.floorNumber,
//       flatNumber: newFlat.flatNumber,
//       flatType: newFlat.flatType,
//       layoutDetails: newFlat.layoutDetails,
//       areaInSqFt: newFlat.areaInSqFt,
//       rent: newFlat.rent,
//       securityDeposit: newFlat.securityDeposit,
//       rentNegotiable: newFlat.rentNegotiable,
//       maintenanceCharges: newFlat.maintenanceCharges,
//       membersAllowed: newFlat.membersAllowed,
//       preferences: newFlat.preferences,
//       electricity: newFlat.electricity,
//       water: newFlat.water,
//       appliances: newFlat.appliances,
//       kitchenAppliances: newFlat.kitchenAppliances,
//       furnitureItems: newFlat.furnitureItems,
//       entertainment: newFlat.entertainment,
//       decorations: newFlat.decorations,
//       securityItems: newFlat.securityItems,
//       otherItems: newFlat.otherItems,
//       flatImage: newFlat.flatImage,
//       isAvailable: newFlat.isAvailable,
//       tenant: newFlat.tenant,
//       createdAt: newFlat.createdAt,
//       updatedAt: newFlat.updatedAt,
//     };

//     return res
//       .status(201)
//       .json(ApiResponse.success(flatResponse, "Flat created successfully"));
//   } catch (error) {
//     console.error("❌ Error creating flat:", error);
//     return res
//       .status(500)
//       .json(ApiResponse.error("Failed to create flat", error.message));
//   }
// });

const getFlat = asyncHandler(async (req, res) => {
  try {
    const user = req.user;

    // ✅ Only Owner or Manager can view flats
    if (!["owner", "manager"].includes(user.role?.toLowerCase())) {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. Only owners or managers can view flats."));
    }

    const query = {};
    if (user.role.toLowerCase() === "owner") query.owner = user._id;
    if (user.role.toLowerCase() === "manager") query.manager = user._id;

    const flats = await Flat.find(query)
      .populate("building", "buildingName buildingAddress buildingCity propertyDirection")
      .populate("tenant", "fullName phone")
      .sort({ createdAt: -1 });

    return res
      .status(200)
      .json(ApiResponse.success("Flats fetched successfully", flats));
  } catch (error) {
    console.error("❌ Error fetching flats:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch flats", error.message));
  }
});
const updateFlat = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { id } = req.params;

    // ✅ Verify flat exists
    const flat = await Flat.findById(id);
    if (!flat) {
      return res.status(404).json(ApiResponse.error("Flat not found"));
    }

    // ✅ Authorization — only owner who created it can edit
    if (flat.owner.toString() !== user._id.toString()) {
      return res.status(403).json(ApiResponse.error("Access denied. You cannot update this flat."));
    }

    // ✅ Handle image update (same pattern as toletFlat)
    let flatImage = flat.flatImage || [];

    // Check if user wants to clear all images
    const clearImages = req.body.clearImages === true || req.body.clearImages === "true";

    if (clearImages) {
      flatImage = [];
    }
    // Check for images from S3 upload middleware (add new images)
    else if (req.s3Uploads && req.s3Uploads.flatImage) {
      const uploadedImages = Array.isArray(req.s3Uploads.flatImage)
        ? req.s3Uploads.flatImage.map(img => img.url)
        : [req.s3Uploads.flatImage.url];
      // Append new images to existing (or replace if body has flatImage)
      if (req.body.flatImage !== undefined) {
        // User sent URLs to keep, append new uploads
        const keptImages = Array.isArray(req.body.flatImage)
          ? req.body.flatImage.filter(img => img && img.trim())
          : (req.body.flatImage ? [req.body.flatImage] : []);
        flatImage = [...keptImages, ...uploadedImages];
      } else {
        flatImage = uploadedImages;
      }
    }
    // Check if images are passed in body (as URLs array for delete/reorder)
    else if (req.body.flatImage !== undefined) {
      if (req.body.flatImage === "" ||
        (Array.isArray(req.body.flatImage) && req.body.flatImage.length === 0)) {
        flatImage = [];
      } else {
        const images = Array.isArray(req.body.flatImage)
          ? req.body.flatImage
          : [req.body.flatImage];
        flatImage = images.filter(img => img && img.trim());
      }
    }

    // ✅ Parse JSON fields if they come from form-data
    sanitizePayload(req.body);
    const parsedBody = { ...req.body };
    const jsonFields = [
      'layoutDetails', 'preferences', 'electricity', 'water',
      'appliances', 'electronnics', 'kitchenAppliances', 'furnitureItems',
      'entertainment', 'decorations', 'security', 'other'
    ];

    jsonFields.forEach(field => {
      if (parsedBody[field]) {
        parsedBody[field] = parseMaybeJSON(parsedBody[field]);
      }
    });

    // ✅ Coerce numeric/boolean fields
    if (parsedBody.areaInSqFt !== undefined) parsedBody.areaInSqFt = Number(parsedBody.areaInSqFt);
    if (parsedBody.rent !== undefined) parsedBody.rent = Number(parsedBody.rent);
    if (parsedBody.securityDeposit !== undefined) parsedBody.securityDeposit = Number(parsedBody.securityDeposit);
    if (parsedBody.maintenanceCharges !== undefined) parsedBody.maintenanceCharges = Number(parsedBody.maintenanceCharges);
    if (parsedBody.membersAllowed !== undefined) parsedBody.membersAllowed = Number(parsedBody.membersAllowed);
    if (parsedBody.floorNumber !== undefined) parsedBody.floorNumber = Number(parsedBody.floorNumber);
    if (parsedBody.membersAllowed && parsedBody.membersAllowed < 1) parsedBody.membersAllowed = 1;
    if (parsedBody.rentNegotiable !== undefined) {
      parsedBody.rentNegotiable = parsedBody.rentNegotiable === 'true' || parsedBody.rentNegotiable === true;
    }

    // ✅ Restrict fields based on tenant assignment
    // Fields that can ALWAYS be updated (even with tenant)
    const allowedFieldsWithTenant = [
      'electricity', 'water', 'appliances', 'electronnics', 'kitchenAppliances',
      'entertainment', 'furnitureItems', 'decorations', 'security', 'other'
    ];

    // Fields that can NEVER be updated
    const neverAllowedFields = [
      'building', 'owner', 'tenant', 'previousTenants', 'isAvailable', 'hasVacancy',
      '_id', 'createdAt', 'updatedAt'
    ];

    // Always remove these fields
    neverAllowedFields.forEach(field => delete parsedBody[field]);

    // If tenant is assigned, only allow specific inventory/appliance fields
    if (flat.tenant) {
      const restrictedFields = Object.keys(parsedBody).filter(
        key => !allowedFieldsWithTenant.includes(key)
      );

      if (restrictedFields.length > 0) {
        return res.status(400).json(ApiResponse.error(
          "Cannot update these fields when tenant is assigned",
          {
            restrictedFields,
            message: "Unassign tenant first to update: " + restrictedFields.join(", "),
            allowedFields: allowedFieldsWithTenant
          }
        ));
      }
    }

    // ✅ Update data
    const updatedData = {
      ...parsedBody,
      flatImage: flat.tenant ? flat.flatImage : flatImage, // Don't change image if tenant assigned
    };

    const updatedFlat = await Flat.findByIdAndUpdate(id, updatedData, {
      new: true,
      runValidators: true,
    });

    return res
      .status(200)
      .json(ApiResponse.success(updatedFlat, "Flat updated successfully"));
  } catch (error) {
    console.error("❌ Error updating flat:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to update flat", error.message));
  }
});
const deleteFlat = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { id } = req.params;

    const flat = await Flat.findById(id)
      .populate("tenant", "_id fullName phone rehotraID");

    if (!flat) {
      return res.status(404).json(ApiResponse.error("Flat not found"));
    }

    // ✅ Authorization
    if (flat.owner.toString() !== user._id.toString()) {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. You cannot delete this flat."));
    }

    // ✅ Check if tenant is assigned
    if (flat.tenant) {
      const blockers = {
        message: "Cannot delete flat. Please unassign the tenant first:",
        assignedTenant: {
          id: flat.tenant._id,
          name: flat.tenant.fullName,
          phone: flat.tenant.phone,
          rehotraID: flat.tenant.rehotraID,
          flatNumber: flat.flatNumber
        }
      };

      return res.status(400).json(ApiResponse.error(
        "Cannot delete flat with assigned tenant",
        blockers
      ));
    }

    // ✅ Delete all rent records for this flat
    await Rent.deleteMany({ flat: flat._id });

    // ✅ Remove reference from building
    await Building.findByIdAndUpdate(flat.building, {
      $pull: { flats: flat._id },
    });

    const buildingId = flat.building;
    const flatNumber = flat.flatNumber;

    // ✅ Delete the flat
    await flat.deleteOne();

    // ✅ Update building stats
    const building = await Building.findById(buildingId);
    if (building) {
      await building.updateFlatStats();
    }

    return res
      .status(200)
      .json(ApiResponse.success({
        deletedFlat: flatNumber,
        buildingId: buildingId
      }, "Flat and associated records deleted successfully"));
  } catch (error) {
    console.error("❌ Error deleting flat:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to delete flat", error.message));
  }
});

const toletFlat = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { id } = req.params;   // flatId
    const { tolet } = req.body;  // expects boolean or "true" / "false"

    // Validate input
    if (tolet === undefined) {
      return res.status(400).json(ApiResponse.error("tolet field is required"));
    }

    // Allow only Owner
    if (!user || user.role !== "Owner") {
      return res.status(403).json(ApiResponse.error("Access denied. Only owners can update tolet status."));
    }

    // Find flat
    const flat = await Flat.findById(id);
    if (!flat) {
      return res.status(404).json(ApiResponse.error("Flat not found"));
    }

    // Check ownership
    if (flat.owner.toString() !== user._id.toString()) {
      return res.status(403).json(ApiResponse.error("Access denied. You do not own this flat."));
    }

    // Determine boolean value
    const isTolet = (tolet === true || tolet === "true");

    // Update 'tolet' field
    flat.tolet = isTolet;

    // Handle flatImage based on tolet status
    if (isTolet) {
      // 🔥 Check if user wants to clear images
      const clearImages = req.body.clearImages === true || req.body.clearImages === "true";

      if (clearImages) {
        // 🔥 Clear all images (delete functionality)
        flat.flatImage = [];
      }
      // Check for images from S3 upload middleware
      else if (req.s3Uploads && req.s3Uploads.flatImage) {
        const uploadedImages = Array.isArray(req.s3Uploads.flatImage)
          ? req.s3Uploads.flatImage.map(img => img.url)
          : [req.s3Uploads.flatImage.url];
        flat.flatImage = uploadedImages;
      }
      // Also check if images are passed in body (as URLs array)
      else if (req.body.flatImage !== undefined) {
        // If empty array or empty string sent, clear images
        if (req.body.flatImage === "" ||
          (Array.isArray(req.body.flatImage) && req.body.flatImage.length === 0)) {
          flat.flatImage = [];
        } else {
          const images = Array.isArray(req.body.flatImage)
            ? req.body.flatImage
            : [req.body.flatImage];
          flat.flatImage = images.filter(img => img && img.trim());
        }
      }
      // Set toletSince if not already set
      if (!flat.toletSince) {
        flat.toletSince = new Date();
      }
    } else {
      // 🔥 tolet = false: Clear images and toletSince
      flat.flatImage = [];
      flat.toletSince = null;
    }

    await flat.save();

    return res.status(200).json(
      ApiResponse.success(
        {
          flatId: flat._id,
          tolet: flat.tolet,
          flatImage: flat.flatImage,
          toletSince: flat.toletSince,
        },
        isTolet
          ? "Flat marked for to-let successfully"
          : "Flat removed from to-let listing"
      )
    );

  } catch (error) {
    console.error("❌ Error updating tolet:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to update tolet field", error.message));
  }
});

const getdashboardtolet = asyncHandler(async (req, res) => {
  try {
    const user = req.user;

    if (!user || user.role !== "Owner") {
      return res.status(403).json(ApiResponse.error("Access denied. Only owners can view this."));
    }

    const flats = await Flat.find({
      owner: user._id,
      tolet: true
    })
      .populate("building")   // fetch full building details
      .sort({ updatedAt: -1 });

    return res
      .status(200)
      .json(ApiResponse.success(flats, "Tolet flats fetched successfully"));

  } catch (error) {
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch tolet flats", error.message));
  }
});

const getFlatById = asyncHandler(async (req, res) => {
  try {
    const { id } = req.params;

    // Validate ID
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json(ApiResponse.error("Invalid flat ID"));
    }

    // Fetch flat with all dependencies populated
    const flat = await FlatModel.findById(id)
      .populate("building")                        // Full building details
      .populate("owner", "_id fullName phone")      // Owner info
      .populate("manager", "_id fullName phone")    // Optional manager
      .populate("tenant", "_id fullName phone isActiveTenant"); // Optional tenant

    if (!flat) {
      return res.status(404).json(ApiResponse.error("Flat not found"));
    }

    return res
      .status(200)
      .json(ApiResponse.success(flat, "Flat details fetched successfully"));

  } catch (error) {
    console.error("❌ Error fetching flat by ID:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch flat details", error.message));
  }
});

const getFlatDetailsWithHistory = asyncHandler(async (req, res) => {
  try {
    const { flatId } = req.params;

    if (!flatId || !mongoose.Types.ObjectId.isValid(flatId)) {
      throw new ApiError(400, "Valid flat ID is required");
    }

    // Fetch flat with relations
    const flat = await Flat.findById(flatId)
      .populate("tenant", "_id fullName phone rehotraID totalMembers maritalStatus profilePhoto idProof addressProof panCard conditions leaseStart")
      .populate("owner", "_id fullName phone email")
      .populate("manager", "_id fullName phone email")
      .populate({
        path: "previousTenants.tenant",
        select: "fullName phone totalMembers rehotraID idProof profilePhoto",
      })
      .lean();

    if (!flat) throw new ApiError(404, "Flat not found");

    // ------------------------------------
    // CURRENT TENANT DETAILS (ALWAYS OBJECT)
    // ------------------------------------
    let currentTenantDetails = {
      id: "",
      name: "",
      rehotraID: "",
      phone: "",
      profilePhoto: "",
      maritalStatus: "",  // ✅ Added marital status
      familyMembers: "",
      idProofs: "",
      otherBachelorMembers: "",
      moveInDate: "",
      moveOutDate: "N/A",
      paymentStatus: "",
      // Rent-related fields
      rentDetails: {
        rentAmount: "",
        rentDueDate: "",
        rentDueDay: "",
        dueAmount: "",
        advanceAmount: "",
        securityDepositTotal: "",
        securityDepositPaid: "",
        securityDepositRemaining: "",
        totalPayable: "",
        totalPaid: "",
        remainingBalance: "",
        baseRent: "",
        expenses: "",
        previousBalance: "",
        paymentMode: "",
        rentStartDate: "",
        rentEndDate: "",
        rentPeriodMonth: "",
        rentPeriodYear: "",
        leaseStart: "",
        leaseEnd: "",
        leaseType: "",
        delayDays: "",
        lastPaymentDate: "",
      },
    };

    if (flat.tenant) {
      const Rent = mongoose.model("Rent");
      const latestRent = await Rent.findOne({
        flat: flatId,
        tenant: flat.tenant._id,
      })
        .sort({ createdAt: -1 })
        .lean();

      const isBachelor = flat.tenant.maritalStatus === "Bachelor";

      // Extract tenant conditions
      const tenantConditions = flat.tenant.conditions || {};

      // Build comprehensive rent details
      const rentDetails = {
        // Rent amount from tenant
        rentAmount: flat.tenant.rentAmount || flat.rent || "",
        // Due date and day
        rentDueDate: latestRent?.rentDueDate || "",
        rentDueDay: flat.tenant.rentDueDay || "",
        // Due/remaining amount
        dueAmount: latestRent?.remainingBalance || "",
        // Security/Advance deposit
        advanceAmount: tenantConditions.securityDepositAmount || flat.securityDeposit || "",
        securityDepositTotal: flat.tenant.securityDeposit?.totalDeposit || "",
        securityDepositPaid: flat.tenant.securityDeposit?.paidDeposit || "",
        securityDepositRemaining: flat.tenant.securityDeposit?.remainingDeposit || "",
        // Payment totals
        totalPayable: latestRent?.totalPayable || "",
        totalPaid: latestRent?.totalPaid || "",
        remainingBalance: latestRent?.remainingBalance || "",
        // Rent breakdown
        baseRent: latestRent?.baseRent || "",
        expenses: latestRent?.expenses || "",
        previousBalance: latestRent?.previousBalance || "",
        // Payment mode (Prepaid/Postpaid)
        paymentMode: tenantConditions.paymentMode || "",
        // Rent period dates
        rentStartDate: latestRent?.rentStartDate || tenantConditions.rentStartDate || "",
        rentEndDate: latestRent?.rentEndDate || "",
        rentPeriodMonth: latestRent?.month || "",
        rentPeriodYear: latestRent?.year || "",
        // Lease info
        leaseStart: flat.tenant.leaseStart || "",
        leaseEnd: flat.tenant.leaseEnd || "",
        leaseType: tenantConditions.leaseType || "",
        // Delay info
        delayDays: latestRent?.delayDays || 0,
        lastPaymentDate: latestRent?.lastPaymentDate || "",
      };

      currentTenantDetails = {
        id: flat.tenant._id || "",
        name: flat.tenant.fullName || "",
        rehotraID: flat.tenant.rehotraID || "",
        phone: flat.tenant.phone || "",
        profilePhoto: flat.tenant.profilePhoto || "",
        maritalStatus: flat.tenant.maritalStatus || "",  // ✅ Added marital status
        familyMembers: flat.tenant.totalMembers || "",
        idProofs: flat.tenant.idProof || "",
        addressProof: flat.tenant.addressProof || "",
        panCard: flat.tenant.panCard || "",
        otherBachelorMembers: isBachelor
          ? (flat.tenant.totalMembers > 1
            ? flat.tenant.totalMembers - 1
            : 0)
          : "",
        moveInDate:
          flat.tenant.conditions?.moveInDate ||
          flat.tenant.leaseStart ||
          "",
        moveOutDate: "N/A",
        paymentStatus: latestRent ? latestRent.paymentStatus : "Pending",
        // Include all rent details
        rentDetails: rentDetails,
      };
    }

    // ------------------------------------
    // PREVIOUS TENANTS (ALWAYS ARRAY WITH OBJECT)
    // ------------------------------------
    let previousTenants = [];

    if (flat.previousTenants?.length > 0) {
      previousTenants = flat.previousTenants.map((t) => ({
        id: t.tenant?._id || "",
        name: t.tenant?.fullName || "",
        rehotraID: t.tenant?.rehotraID || "",
        phone: t.tenant?.phone || "",
        profilePhoto: t.tenant?.profilePhoto || "",
        familyMembers: t.tenant?.totalMembers || "",
        idProofs: t.tenant?.idProof || "",
        moveInDate: t.moveInDate || "",
        moveOutDate: t.moveOutDate || "",
        rentAmount: t.rentAmount || "",
      }));
    } else {
      previousTenants = [
        {
          id: "",
          name: "",
          rehotraID: "",
          phone: "",
          profilePhoto: "",
          familyMembers: "",
          idProofs: "",
          moveInDate: "",
          moveOutDate: "",
          rentAmount: "",
        },
      ];
    }

    // ------------------------------------
    // ROOMMATES & CAPACITY INFO
    // ------------------------------------
    // Get all active tenants assigned to this flat (for shared flats)
    const allFlatTenants = await Tenant.find({
      flat: flatId,
      isActiveTenant: true,
    })
      .select("_id fullName phone rehotraID profilePhoto maritalStatus tenantType conditions.moveInDate")
      .lean();

    // Separate primary tenant and roommates
    const primaryTenant = allFlatTenants.find(t => t.tenantType === "Primary" || !t.tenantType);
    const roommates = allFlatTenants.filter(t => t.tenantType === "Roommate");

    // Format roommates list
    const roommatesList = roommates.map(r => ({
      id: r._id || "",
      name: r.fullName || "",
      phone: r.phone || "",
      rehotraID: r.rehotraID || "",
      profilePhoto: r.profilePhoto || "",
      maritalStatus: r.maritalStatus || "",
      tenantType: r.tenantType || "Roommate",
      moveInDate: r.conditions?.moveInDate || "",
    }));

    // Calculate capacity info
    const maxMembers = flat.membersAllowed || 1;
    const currentMembers = allFlatTenants.length;
    const availableSlots = Math.max(0, maxMembers - currentMembers);

    const capacityInfo = {
      maxMembers: maxMembers,
      currentMembers: currentMembers,
      availableSlots: availableSlots,
      isFull: availableSlots === 0,
      hasVacancy: availableSlots > 0,
      isSharedFlat: maxMembers > 1,
    };

    // ------------------------------------
    // FINAL RESPONSE - Clean structure
    // ------------------------------------
    const responseData = {
      ...flat,
      owner: flat.owner || null,
      manager: flat.manager || null,
      tenant: flat.tenant ? {
        id: flat.tenant._id || "",
        name: flat.tenant.fullName || "",
        rehotraID: flat.tenant.rehotraID || "",
        phone: flat.tenant.phone || "",
        profilePhoto: flat.tenant.profilePhoto || "",
        tenantType: flat.tenant.tenantType || "Primary",
      } : null,
      currentTenant: currentTenantDetails,
      previousTenants: previousTenants,
      // NEW: Roommates and capacity info
      roommates: roommatesList,
      totalRoommates: roommatesList.length,
      capacityInfo: capacityInfo,
      allCurrentTenants: allFlatTenants.map(t => ({
        id: t._id || "",
        name: t.fullName || "",
        phone: t.phone || "",
        rehotraID: t.rehotraID || "",
        profilePhoto: t.profilePhoto || "",
        tenantType: t.tenantType || "Primary",
      })),
    };

    return res.status(200).json(
      ApiResponse.success(
        responseData,
        "Flat details with history fetched successfully"
      )
    );
  } catch (error) {
    console.error("❌ Error in getFlatDetailsWithHistory:", error);
    return res
      .status(error.statusCode || 500)
      .json(
        ApiResponse.error(
          error.message || "Failed to fetch flat details with history",
          error.message
        )
      );
  }
});


const getDashboardAllFlats = asyncHandler(async (req, res) => {
  try {
    const { buildingId } = req.params;
    const { page = 1, limit = 10, flatNo = "" } = req.query;

    if (!buildingId || !mongoose.Types.ObjectId.isValid(buildingId)) {
      throw new ApiError(400, "Valid building ID is required");
    }

    const building = await Building.findById(buildingId).lean();
    if (!building) throw new ApiError(404, "Building not found");

    // Build query filter
    const query = { building: buildingId };
    if (flatNo) {
      query.flatNumber = { $regex: flatNo, $options: "i" };
    }

    // Pagination
    const skip = (Number(page) - 1) * Number(limit);
    const totalFlats = await Flat.countDocuments(query);

    const flats = await Flat.find(query)
      .populate({
        path: "tenant",
        select: "fullName phone rentAmount rentDueDay totalMembers conditions",
      })
      .populate({
        path: "manager",
        select: "_id fullName phone email profilePhoto",
      })
      .populate({
        path: "previousTenants.tenant",
        select: "fullName",
      })
      .skip(skip)
      .limit(Number(limit))
      .lean();

    const occupiedFlats = [];
    const emptyFlats = [];

    for (const flat of flats) {
      // ---------------- OCCUPIED FLATS ----------------
      if (flat.tenant) {
        const latestRent = await Rent.findOne({
          flat: flat._id,
          tenant: flat.tenant._id,
        })
          .sort({ createdAt: -1 })
          .lean();

        occupiedFlats.push({
          flatId: flat._id,
          flatNo: flat.flatNumber || "",
          tenantId: flat.tenant._id || "",
          name: flat.tenant.fullName || "",
          floor: flat.floorLabel || "",
          rent: flat.rent || "",
          roomType: flat.flatType || "",
          ...(flat.flatType?.includes("BHK") && { layoutDetails: flat.layoutDetails || null }),
          dueDate: latestRent ? latestRent.rentDueDate : "",
          paymentStatus: latestRent ? latestRent.paymentStatus : "",
          rentAmount: flat.tenant.rentAmount || flat.rent || "",
          paymentMode: flat.tenant?.conditions?.paymentMode || "",
          manager: flat.manager ? {
            managerId: flat.manager._id || "",
            fullName: flat.manager.fullName || "",
            phone: flat.manager.phone || "",
            email: flat.manager.email || "",
            profilePhoto: flat.manager.profilePhoto || "",
          } : null,
        });
      }

      // ---------------- EMPTY FLATS ----------------
      else {
        if (flat.previousTenants?.length > 0) {
          const lastTenant = flat.previousTenants[flat.previousTenants.length - 1];

          emptyFlats.push({
            flatId: flat._id,
            type: "vacated",
            vacatedDate: lastTenant.moveOutDate || "",
            flatNo: flat.flatNumber || "",
            lastTenant: lastTenant.tenant?.fullName ?? "",
            floor: flat.floorLabel || "",
            rent: flat.rent || "",
            roomType: flat.flatType || "",
            ...(flat.flatType?.includes("BHK") && { layoutDetails: flat.layoutDetails || null }),
            manager: flat.manager ? {
              managerId: flat.manager._id || "",
              fullName: flat.manager.fullName || "",
              phone: flat.manager.phone || "",
              email: flat.manager.email || "",
              profilePhoto: flat.manager.profilePhoto || "",
            } : null,
          });
        } else {
          emptyFlats.push({
            flatId: flat._id,
            type: "new",
            flatNo: flat.flatNumber || "",
            lastTenant: "",
            floor: flat.floorLabel || "",
            rent: flat.rent || "",
            roomType: flat.flatType || "",
            ...(flat.flatType?.includes("BHK") && { layoutDetails: flat.layoutDetails || null }),
            manager: flat.manager ? {
              managerId: flat.manager._id || "",
              fullName: flat.manager.fullName || "",
              phone: flat.manager.phone || "",
              email: flat.manager.email || "",
              profilePhoto: flat.manager.profilePhoto || "",
            } : null,
          });
        }
      }
    }

    // ---------------- FIX: Always return array (never null, never empty object) ----------------
    const finalOccupied = occupiedFlats.length > 0 ? occupiedFlats : [];
    const finalEmpty = emptyFlats.length > 0 ? emptyFlats : [];

    // Pagination meta
    const paginationMeta = {
      currentPage: Number(page),
      totalPages: Math.ceil(totalFlats / Number(limit)) || 1,
      totalFlats,
      limit: Number(limit),
    };

    // ---------------- RETURN RESPONSE ----------------
    return res.status(200).json(
      ApiResponse.success(
        {
          buildingName: building.buildingName,
          buildingId: building._id,
          occupiedFlats: finalOccupied,
          emptyFlats: finalEmpty,
        },
        "Dashboard flat details fetched successfully",
        paginationMeta
      )
    );
  } catch (error) {
    console.error("❌ Error in getDashboardAllFlats:", error);
    return res.status(500).json(ApiResponse.error(error.message));
  }
});

const getManagerDashboardFlats = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { buildingId } = req.params;
    const { page = 1, limit = 10, flatNo = "" } = req.query;

    // Verify user is a manager
    if (!user || user.role !== "Manager") {
      throw new ApiError(403, "Access denied. Only managers can access this endpoint.");
    }

    if (!buildingId || !mongoose.Types.ObjectId.isValid(buildingId)) {
      throw new ApiError(400, "Valid building ID is required");
    }

    const building = await Building.findById(buildingId).lean();
    if (!building) throw new ApiError(404, "Building not found");

    // Get manager details
    const manager = await Manager.findById(user._id).lean();
    if (!manager) {
      throw new ApiError(403, "Manager not found");
    }

    // Find the assignedProperties entry for this building
    const assignedProp = manager.assignedProperties?.find(
      (prop) => prop.building?.toString() === buildingId.toString()
    );

    if (!assignedProp || !assignedProp.flats?.length) {
      // Manager has no flats assigned in this building
      return res.status(200).json(
        ApiResponse.success(
          {
            buildingName: building.buildingName,
            buildingId: building._id,
            occupiedFlats: [],
            emptyFlats: [],
          },
          "Dashboard flat details fetched successfully",
          {
            currentPage: Number(page),
            totalPages: 0,
            totalFlats: 0,
            limit: Number(limit),
          }
        )
      );
    }

    // Build query filter - restrict to assigned flats only
    const query = {
      building: buildingId,
      _id: { $in: assignedProp.flats },
    };

    if (flatNo) {
      query.flatNumber = { $regex: flatNo, $options: "i" };
    }

    // Pagination
    const skip = (Number(page) - 1) * Number(limit);
    const totalFlats = await Flat.countDocuments(query);

    const flats = await Flat.find(query)
      .populate({
        path: "tenant",
        select: "fullName phone rentAmount rentDueDay totalMembers conditions",
      })
      .populate({
        path: "previousTenants.tenant",
        select: "fullName",
      })
      .skip(skip)
      .limit(Number(limit))
      .lean();

    const occupiedFlats = [];
    const emptyFlats = [];

    for (const flat of flats) {
      // ---------------- OCCUPIED FLATS ----------------
      if (flat.tenant) {
        const latestRent = await Rent.findOne({
          flat: flat._id,
          tenant: flat.tenant._id,
        })
          .sort({ createdAt: -1 })
          .lean();

        occupiedFlats.push({
          flatId: flat._id,
          flatNo: flat.flatNumber || "",
          tenantId: flat.tenant._id || "",
          name: flat.tenant.fullName || "",
          floor: flat.floorLabel || "",
          rent: flat.rent || "",
          roomType: flat.flatType || "",
          ...(flat.flatType?.includes("BHK") && { layoutDetails: flat.layoutDetails || null }),
          dueDate: latestRent ? latestRent.rentDueDate : "",
          paymentStatus: latestRent ? latestRent.paymentStatus : "",
          rentAmount: flat.tenant.rentAmount || flat.rent || "",
          paymentMode: flat.tenant?.conditions?.paymentMode || "",
        });
      }

      // ---------------- EMPTY FLATS ----------------
      else {
        if (flat.previousTenants?.length > 0) {
          const lastTenant = flat.previousTenants[flat.previousTenants.length - 1];

          emptyFlats.push({
            flatId: flat._id,
            type: "vacated",
            vacatedDate: lastTenant.moveOutDate || "",
            flatNo: flat.flatNumber || "",
            lastTenant: lastTenant.tenant?.fullName ?? "",
            floor: flat.floorLabel || "",
            rent: flat.rent || "",
            roomType: flat.flatType || "",
            ...(flat.flatType?.includes("BHK") && { layoutDetails: flat.layoutDetails || null }),
          });
        } else {
          emptyFlats.push({
            flatId: flat._id,
            type: "new",
            flatNo: flat.flatNumber || "",
            lastTenant: "",
            floor: flat.floorLabel || "",
            rent: flat.rent || "",
            roomType: flat.flatType || "",
            ...(flat.flatType?.includes("BHK") && { layoutDetails: flat.layoutDetails || null }),
          });
        }
      }
    }

    // ---------------- FIX: Always return array (never null, never empty object) ----------------
    const finalOccupied = occupiedFlats.length > 0 ? occupiedFlats : [];
    const finalEmpty = emptyFlats.length > 0 ? emptyFlats : [];

    // Pagination meta
    const paginationMeta = {
      currentPage: Number(page),
      totalPages: Math.ceil(totalFlats / Number(limit)) || 1,
      totalFlats,
      limit: Number(limit),
    };

    // ---------------- RETURN RESPONSE ----------------
    return res.status(200).json(
      ApiResponse.success(
        {
          buildingName: building.buildingName,
          buildingId: building._id,
          occupiedFlats: finalOccupied,
          emptyFlats: finalEmpty,
        },
        "Dashboard flat details fetched successfully",
        paginationMeta
      )
    );
  } catch (error) {
    console.error("❌ Error in getManagerDashboardFlats:", error);
    return res.status(500).json(ApiResponse.error(error.message));
  }
});

const getownertotalflat = asyncHandler(async (req, res) => {

});

export const flatController = {
  getFlatTypes,
  createFlat,
  getFlat,
  updateFlat,
  deleteFlat,
  toletFlat,
  getdashboardtolet,
  getFlatById,
  getFlatDetailsWithHistory,
  getDashboardAllFlats,
  getManagerDashboardFlats,
  getownertotalflat,
};