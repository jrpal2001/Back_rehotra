import mongoose from "mongoose";
import moment from "moment-timezone";
import { asyncHandler } from "../../utils/asyncHandler.js";
import { ApiResponse } from "../../utils/ApiResponse.js";
import { ApiError } from "../../utils/ApiError.js";
import Flat from "../../models/Flat.model.js";
import Building from "../../models/Building.model.js";
import FlatModel from "../../models/Flat.model.js";
import Rent from "../../models/rent.model.js";
import { Manager } from "../../models/users/Manager.model.js";
import { Tenant } from "../../models/users/Tenant.model.js";
import { Owner } from "../../models/users/Owner.model.js";
import { deleteObjectByUrl } from "../../utils/Aws/deletObject.js";
import Assignment from "../../models/Assignment.model.js";
import { formatDateCorrectlyIST } from "../../utils/dateUtils.js";
import { leaseService } from "../../lease/lease.service.js";
import { LeaseAgreement } from "../../lease/LeaseAgreement.model.js";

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

// 🧠 Helper: Convert floor number → readable floor label
const getFloorLabel = (num) => {
  if (num === -1) return "Basement";
  if (num === 0) return "Ground Floor";
  const suffix =
    num % 10 === 1 && num !== 11
      ? "st"
      : num % 10 === 2 && num !== 12
        ? "nd"
        : num % 10 === 3 && num !== 13
          ? "rd"
          : "th";
  return `${num}${suffix} Floor`;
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
      layout,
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
      other,
      fitments,
      petsAllowed,
      parking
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
    layoutDetails = parseMaybeJSON(layoutDetails || layout);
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
    fitments = parseMaybeJSON(fitments);
    parking = parseMaybeJSON(parking);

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

      // Only include layoutDetails for custom "BHK" type and BHK-derived types, set null for all others
      layoutDetails: (flatType === "BHK" || flatType?.includes("BHK")) ? layoutDetails : null,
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
      fitments,

      petsAllowed: petsAllowed === "true" || petsAllowed === true,
      parking,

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
      for (const imgUrl of flat.flatImage || []) {
        if (imgUrl) await deleteObjectByUrl(imgUrl);
      }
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

        // Delete removed images
        const keptImagesSet = new Set(keptImages);
        for (const imgUrl of flat.flatImage || []) {
          if (imgUrl && !keptImagesSet.has(imgUrl)) {
            await deleteObjectByUrl(imgUrl);
          }
        }
      } else {
        flatImage = uploadedImages;
        // User didn't send flatImage body, but sent new files. Meaning they are replacing all.
        for (const imgUrl of flat.flatImage || []) {
          if (imgUrl) await deleteObjectByUrl(imgUrl);
        }
      }
    }
    // Check if images are passed in body (as URLs array for delete/reorder)
    else if (req.body.flatImage !== undefined) {
      if (req.body.flatImage === "" ||
        (Array.isArray(req.body.flatImage) && req.body.flatImage.length === 0)) {
        flatImage = [];
        for (const imgUrl of flat.flatImage || []) {
          if (imgUrl) await deleteObjectByUrl(imgUrl);
        }
      } else {
        const images = Array.isArray(req.body.flatImage)
          ? req.body.flatImage
          : [req.body.flatImage];
        flatImage = images.filter(img => img && img.trim());

        const keptImagesSet = new Set(flatImage);
        for (const imgUrl of flat.flatImage || []) {
          if (imgUrl && !keptImagesSet.has(imgUrl)) {
            await deleteObjectByUrl(imgUrl);
          }
        }
      }
    }

    // ✅ Parse JSON fields if they come from form-data
    sanitizePayload(req.body);
    const parsedBody = { ...req.body };
    const jsonFields = [
      'layoutDetails', 'preferences', 'electricity', 'water',
      'appliances', 'electronnics', 'kitchenAppliances', 'furnitureItems',
      'entertainment', 'decorations', 'security', 'other', 'fitments', 'parking'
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
    if (parsedBody.membersAllowed !== undefined) {
      const numMembers = Number(parsedBody.membersAllowed);
      parsedBody.membersAllowed = (isNaN(numMembers) || numMembers < 1) ? 1 : numMembers;
    }
    if (parsedBody.floorNumber !== undefined) {
      parsedBody.floorNumber = Number(parsedBody.floorNumber);
      parsedBody.floorLabel = getFloorLabel(parsedBody.floorNumber);
    }
    if (parsedBody.rentNegotiable !== undefined) {
      parsedBody.rentNegotiable = parsedBody.rentNegotiable === 'true' || parsedBody.rentNegotiable === true;
    }
    if (parsedBody.petsAllowed !== undefined) {
      parsedBody.petsAllowed = parsedBody.petsAllowed === 'true' || parsedBody.petsAllowed === true;
    }
    if (parsedBody.leaseAmount !== undefined) {
      parsedBody.leaseAmount = Number(parsedBody.leaseAmount) || 0;
    }
    if (parsedBody.leaseMaintenanceAmount !== undefined) {
      parsedBody.leaseMaintenanceAmount = Number(parsedBody.leaseMaintenanceAmount) || 0;
    }

    // ✅ Restrict fields based on tenant assignment
    // Fields that can ALWAYS be updated (even with tenant)
    const allowedFieldsWithTenant = [
      'electricity', 'water', 'appliances', 'electronnics', 'kitchenAppliances',
      'entertainment', 'furnitureItems', 'decorations', 'security', 'other', 'fitments'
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

    // ✅ Delete S3 files
    if (flat.flatImage && Array.isArray(flat.flatImage)) {
      for (const imgUrl of flat.flatImage) {
        if (imgUrl) await deleteObjectByUrl(imgUrl);
      }
    }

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

    const flatObj = {
      ...flat.toObject(),
      isLease: flat.usageType === "Lease",
      fitments: {
        flushTank: flat.fitments?.flushTank || null,
        washBasin: flat.fitments?.washBasin || null,
        westernCommond: flat.fitments?.westernCommond || null,
        angloIndianCommode: flat.fitments?.angloIndianCommode || null,
        toiletSprayGunPlastic: flat.fitments?.toiletSprayGunPlastic || null,
        toiletSprayGunStainlessSteel: flat.fitments?.toiletSprayGunStainlessSteel || null,
        toiletSprayGunBrass: flat.fitments?.toiletSprayGunBrass || null,
        plasticTap: flat.fitments?.plasticTap || null,
        stainlessSteelTap: flat.fitments?.stainlessSteelTap || null,
        brassTap: flat.fitments?.brassTap || null,
        kitchenSinkPlasticTap: flat.fitments?.kitchenSinkPlasticTap || null,
        kitchenSinkStainlessSteelTap: flat.fitments?.kitchenSinkStainlessSteelTap || null,
        kitchenSinkBrassTap: flat.fitments?.kitchenSinkBrassTap || null,
        showerPlastic: flat.fitments?.showerPlastic || null,
        showerStainlessSteel: flat.fitments?.showerStainlessSteel || null,
        showerBrass: flat.fitments?.showerBrass || null,
        waterPumpMotor: flat.fitments?.waterPumpMotor || null,
      }
    };

    return res
      .status(200)
      .json(ApiResponse.success(flatObj, "Flat details fetched successfully"));

  } catch (error) {
    console.error("❌ Error fetching flat by ID:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch flat details", error.message));
  }
});

const getFlatInventoryPublic = asyncHandler(async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      throw new ApiError(400, "Invalid flat ID");
    }

    const flat = await Flat.findById(id).select(
      "appliances electronnics kitchenAppliances entertainment furnitureItems decorations security other fitments"
    );

    if (!flat) {
      throw new ApiError(404, "Flat not found");
    }

    return res.status(200).json(
      ApiResponse.success(flat, "Flat inventory details fetched successfully")
    );
  } catch (error) {
    console.error("❌ Error in getFlatInventoryPublic:", error);
    return res.status(error.statusCode || 500).json(
      ApiResponse.error(error.message || "Failed to fetch flat inventory")
    );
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
      .populate("tenant", "_id fullName phone email address workAddress rehotraID totalMembers maritalStatus profilePhoto idProof addressProof panCard conditions leaseStart familyDetails dateOfBirth gender religion education")
      .populate("owner", "_id fullName phone email")
      .populate("manager", "_id fullName phone email")
      .populate({
        path: "previousTenants.tenant",
        select: "fullName phone totalMembers rehotraID idProof profilePhoto email address workAddress dateOfBirth gender religion education",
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
      assignedId: "", // new assignedId
      email: "",
      address: "",
      dob: "",
      gender: "",
      religion: "",
      education: "",
      leaseStartDate: "",
      leaseEndDate: "",
      maintenanceDueDay: "",
      agreementDocument: "",
      leaseAgreementId: "",
      leaseAmountPaid: 0,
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
        paidDateForEveryMonth: 5,
        rentStartDate: "",
        fastrentStartDate: "",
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

    // ---------------------------------------------------------
    // 🛡️ DETECT CURRENT OCCUPANTS (Assignment-First approach)
    // ---------------------------------------------------------
    // 1. Find all active and pending assignments for this flat
    const activeAssignments = await Assignment.find({
      flat: flatId,
      status: { $in: ["Active", "Pending Acceptance"] },
    }).populate("tenant").lean();

    // 2. Identify Primary vs Roommates from Assignments
    let primaryAssignment = activeAssignments.find(a => a.tenantType === "Primary") || activeAssignments[0];
    let otherAssignments = activeAssignments.filter(a => String(a._id) !== String(primaryAssignment?._id));

    // 3. Fallback to legacy "isActiveTenant" if no assignments found
    let legacyTenants = [];
    if (activeAssignments.length === 0) {
      legacyTenants = await Tenant.find({
        flat: flatId,
        isActiveTenant: true,
      }).lean();
    }

    // 4. Determine "Effective" data for main display
    const effectiveAssignment = primaryAssignment || null;
    const effectiveTenant = effectiveAssignment?.tenant || legacyTenants[0] || flat.tenant || null;

    if (effectiveTenant) {
      const Rent = mongoose.model("Rent");
      // Find latest rent for the effective assignment (or tenant as fallback)
      const latestRent = await Rent.findOne({
        flat: flatId,
        tenant: effectiveTenant._id,
        ...(effectiveAssignment && { assignment: effectiveAssignment._id })
      })
        .sort({ createdAt: -1 })
        .lean();

      const isBachelor = effectiveTenant.maritalStatus === "Bachelor";
      const tenantConditions = effectiveTenant.conditions || {};

      // 🗓️ Stable IST Date Parsing & Formatting
      const dueDateIST = formatDateCorrectlyIST(latestRent?.rentDueDate);
      const rentStartIST = formatDateCorrectlyIST(latestRent?.rentStartDate || effectiveAssignment?.conditions?.rentStartDate || tenantConditions.rentStartDate);
      const fastRentStartIST = formatDateCorrectlyIST(effectiveAssignment?.conditions?.rentStartDate || tenantConditions.rentStartDate);
      const rentEndIST = formatDateCorrectlyIST(latestRent?.rentEndDate || effectiveAssignment?.conditions?.moveOutDate);
      const leaseStartIST = formatDateCorrectlyIST(effectiveTenant.leaseStart || effectiveAssignment?.leaseStart);
      const leaseEndIST = formatDateCorrectlyIST(effectiveTenant.leaseEnd || effectiveAssignment?.leaseEnd);
      const lastPaymentIST = formatDateCorrectlyIST(latestRent?.lastPaymentDate);
      const moveInIST = formatDateCorrectlyIST(effectiveAssignment?.conditions?.moveInDate || tenantConditions.moveInDate || effectiveTenant.leaseStart);
      const paidDateForEveryMonth = effectiveAssignment?.conditions?.paidDateForEveryMonth ?? tenantConditions?.paidDateForEveryMonth ?? 5;
      const fastrentStartDate = fastRentStartIST?.format("YYYY-MM-DD") || "";

      // Build comprehensive rent details
      const rentDetails = {
        rentAmount: effectiveAssignment?.rentAmount || effectiveTenant.rentAmount || flat.rent || "",
        rentDueDate: dueDateIST?.format("YYYY-MM-DD") || "",
        rentDueDateFormatted: dueDateIST?.format("D MMM YYYY") || "",
        rentDueDay: effectiveAssignment?.rentDueDay || effectiveTenant.rentDueDay || "",
        paidDateForEveryMonth,
        fastrentStartDate,
        dueAmount: latestRent?.remainingBalance || "",
        // Security Deposit (Prioritize Assignment tracking)
        advanceAmount: effectiveAssignment?.securityDeposit?.totalDeposit || tenantConditions.securityDepositAmount || flat.securityDeposit || "",
        securityDepositTotal: effectiveAssignment?.securityDeposit?.totalDeposit || effectiveTenant.securityDeposit?.totalDeposit || 0,
        securityDepositPaid: effectiveAssignment?.securityDeposit?.paidDeposit || effectiveTenant.securityDeposit?.paidDeposit || 0,
        securityDepositRemaining: effectiveAssignment?.securityDeposit?.remainingDeposit || effectiveTenant.securityDeposit?.remainingDeposit || 0,
        // Balances
        totalPayable: latestRent?.totalPayable || "",
        totalPaid: latestRent?.totalPaid || "",
        remainingBalance: latestRent?.remainingBalance || "",
        baseRent: latestRent?.baseRent || "",
        expenses: latestRent?.expenses || "",
        previousBalance: latestRent?.previousBalance || "",
        paymentMode: effectiveAssignment?.conditions?.paymentMode || tenantConditions.paymentMode || "",
        // Dates
        rentStartDate: rentStartIST?.format("YYYY-MM-DD") || "",
        rentStartDateFormatted: rentStartIST?.format("D MMM YYYY") || "",
        rentEndDate: rentEndIST?.format("YYYY-MM-DD") || "",
        rentEndDateFormatted: rentEndIST?.format("D MMM YYYY") || "",
        rentPeriodMonth: latestRent?.month || "",
        rentPeriodYear: latestRent?.year || "",
        leaseStart: leaseStartIST?.format("YYYY-MM-DD") || "",
        leaseStartFormatted: leaseStartIST?.format("D MMM YYYY") || "",
        leaseEnd: leaseEndIST?.format("YYYY-MM-DD") || "",
        leaseEndFormatted: leaseEndIST?.format("D MMM YYYY") || "",
        leaseType: effectiveAssignment?.conditions?.leaseType || tenantConditions.leaseType || "",
        delayDays: latestRent?.delayDays || 0,
        lastPaymentDate: lastPaymentIST?.format("YYYY-MM-DD") || "",
        lastPaymentDateFormatted: lastPaymentIST?.format("D MMM YYYY") || "",
        // 🔥 Late Fee details
        lateFee: {
          enabled: effectiveAssignment?.conditions?.lateFee?.enabled || tenantConditions?.lateFee?.enabled || false,
          frequency: effectiveAssignment?.conditions?.lateFee?.frequency || tenantConditions?.lateFee?.frequency || "Weekly",
          type: effectiveAssignment?.conditions?.lateFee?.type || tenantConditions?.lateFee?.type || "Flat",
          value: effectiveAssignment?.conditions?.lateFee?.value || tenantConditions?.lateFee?.value || 0,
        },
        lateFeeAmount: latestRent?.lateFeeAmount || 0,
        // 📈 Rent Increase Configuration
        rentIncreaseAfterMonths: effectiveAssignment?.conditions?.rentIncreaseAfterMonths || tenantConditions?.rentIncreaseAfterMonths || null,
        rentIncreaseType: effectiveAssignment?.conditions?.rentIncreaseType || tenantConditions?.rentIncreaseType || null,
        rentIncreaseValue: effectiveAssignment?.conditions?.rentIncreaseValue || tenantConditions?.rentIncreaseValue || null,
      };

      // 🔍 Fetch Lease Agreement details if this is a lease flat
      let leaseStartDate = "";
      let leaseEndDate = "";
      let agreementDocument = "";
      let maintenanceDueDay = undefined;
      let leaseAgreementId = null;
      let leaseAmountPaid = 0;

      if (flat.usageType === "Lease") {
        const leaseQuery = {
          flat: flatId,
          status: { $in: ["Active", "Pending Acceptance"] },
        };
        if (effectiveTenant?._id) {
          leaseQuery.tenant = effectiveTenant._id;
        }

        const leaseDoc = await LeaseAgreement.findOne(leaseQuery).lean();

        if (leaseDoc) {
          leaseStartDate = formatDateCorrectlyIST(leaseDoc.leaseStartDate)?.format("YYYY-MM-DD") || "";
          leaseEndDate = formatDateCorrectlyIST(leaseDoc.leaseEndDate)?.format("YYYY-MM-DD") || "";
          agreementDocument = leaseDoc.agreementDocument || "";
          leaseAgreementId = leaseDoc._id;
          leaseAmountPaid = leaseDoc.leaseAmountPaid || 0;
          if (leaseDoc.terms?.maintenanceIncluded) {
            const dueDayVal = leaseDoc.terms?.maintenanceDueDay || 10;
            // Get current month and year in IST
            const nowIST = moment.tz("Asia/Kolkata");
            // Construct the due date for the current month and year using the dueDayVal
            const dueDateMoment = moment.tz({
              year: nowIST.year(),
              month: nowIST.month(), // 0-indexed in moment
              day: dueDayVal
            }, "Asia/Kolkata");
            
            maintenanceDueDay = dueDateMoment.format("YYYY-MM-DD");
          }
        }
      }

      currentTenantDetails = {
        id: effectiveTenant._id || "",
        name: effectiveTenant.fullName || "",
        rehotraID: effectiveTenant.rehotraID || "",
        phone: effectiveTenant.phone || "",
        profilePhoto: effectiveTenant.profilePhoto || "",
        maritalStatus: effectiveTenant.maritalStatus || "",
        familyMembers: effectiveTenant.maritalStatus === "Family"
          ? (Array.isArray(effectiveTenant.familyDetails) ? effectiveTenant.familyDetails.length + 1 : effectiveTenant.totalMembers || 1)
          : effectiveTenant.totalMembers || 1,
        idProofs: effectiveTenant.idProof || "",
        addressProof: effectiveTenant.addressProof || "",
        panCard: effectiveTenant.panCard || "",
        otherBachelorMembers: isBachelor ? Math.max(0, (effectiveTenant.totalMembers || 1) - 1) : "",
        moveInDate: moveInIST?.format("YYYY-MM-DD") || "",
        moveInDateFormatted: moveInIST?.format("D MMM YYYY") || "",
        moveOutDate: "N/A",
        paymentStatus: latestRent ? latestRent.paymentStatus : "Pending",
        rentDetails: rentDetails,
        assignmentId: effectiveAssignment?._id || leaseAgreementId || null,
        assignmentStatus: effectiveAssignment?.status || (leaseAgreementId ? "Active" : "Active"),
        // 🚘 Parking Info
        parking: {
          car: effectiveAssignment?.parking?.car || effectiveTenant.parking?.car || null,
          bike: effectiveAssignment?.parking?.bike || effectiveTenant.parking?.bike || null,
          auto: effectiveAssignment?.parking?.auto || effectiveTenant.parking?.auto || null,
        },
        // 🏠 Stay Info
        totalMembers: effectiveAssignment?.totalMembers || effectiveTenant.totalMembers || 1,
        petsAllowed: effectiveAssignment?.petsAllowed ?? effectiveTenant.petsAllowed ?? false,
        foodPreference: effectiveAssignment?.foodPreference || effectiveTenant.foodPreference || "No Preference",
        tenantType: effectiveAssignment?.tenantType || "Primary",
        isFinancialOwner: effectiveAssignment?.isFinancialOwner ?? true,
        email: effectiveTenant.email || "",
        address: effectiveTenant.address || "",
        workAddress: effectiveTenant.workAddress || "",
        dob: formatDateCorrectlyIST(effectiveTenant.dateOfBirth)?.format("YYYY-MM-DD") || "",
        gender: effectiveTenant.gender || "",
        religion: effectiveTenant.religion || "",
        education: effectiveTenant.education || "",
        leaseStartDate,
        leaseEndDate,
        agreementDocument,
        leaseAgreementId: leaseAgreementId || "",
        leaseAmountPaid,
        ...(maintenanceDueDay !== undefined ? { maintenanceDueDay } : {}),
      };
    }

    // ------------------------------------
    // PREVIOUS TENANTS (ALWAYS ARRAY WITH OBJECT)
    // ------------------------------------
    let previousTenants = [];
    if (flat.previousTenants?.length > 0) {
      previousTenants = flat.previousTenants
        .map((t) => {
          const isLease = !!t.leaseAgreement;
          const common = {
            id: t.tenant?._id || "",
            name: t.tenant?.fullName || "",
            rehotraID: t.tenant?.rehotraID || "",
            phone: t.tenant?.phone || "",
            profilePhoto: t.tenant?.profilePhoto || "",
            familyMembers: t.tenant?.totalMembers || "",
            idProofs: t.tenant?.idProof || "",
            email: t.tenant?.email || "",
            address: t.tenant?.address || "",
            workAddress: t.tenant?.workAddress || "",
            dob: formatDateCorrectlyIST(t.tenant?.dateOfBirth)?.format("YYYY-MM-DD") || "",
            gender: t.tenant?.gender || "",
            religion: t.tenant?.religion || "",
            education: t.tenant?.education || "",
            isLease,
          };

          if (isLease) {
            return {
              ...common,
              leaseAgreementId: t.leaseAgreement || "",
              leaseStartDate: formatDateCorrectlyIST(t.leaseStartDate)?.format("YYYY-MM-DD") || "",
              leaseEndDate: formatDateCorrectlyIST(t.leaseEndDate)?.format("YYYY-MM-DD") || "",
              leaseAmount: t.leaseAmount || "",
            };
          } else {
            return {
              ...common,
              moveInDate: formatDateCorrectlyIST(t.moveInDate)?.format("YYYY-MM-DD") || "",
              moveOutDate: formatDateCorrectlyIST(t.moveOutDate)?.format("YYYY-MM-DD") || "",
              rentAmount: t.rentAmount || "",
              assignedId: t.assignment || "",
            };
          }
        })
        .filter((t) => t.id || t.name || t.rehotraID || t.phone)
        .sort((a, b) => {
          const dateA = a.isLease ? a.leaseEndDate : a.moveOutDate;
          const dateB = b.isLease ? b.leaseEndDate : b.moveOutDate;
          return new Date(dateB) - new Date(dateA);
        });
    }

    // ------------------------------------
    // ROOMMATES LIST (From Active Assignments)
    // ------------------------------------
    const roommatesList = otherAssignments.map(a => ({
      id: a.tenant?._id || "",
      name: a.tenant?.fullName || "",
      phone: a.tenant?.phone || "",
      rehotraID: a.tenant?.rehotraID || "",
      profilePhoto: a.tenant?.profilePhoto || "",
      maritalStatus: a.tenant?.maritalStatus || "",
      tenantType: a.tenantType || "Roommate",
      isFinancialOwner: a.isFinancialOwner ?? false,
      assignmentId: a._id,
      assignmentStatus: a.status || "Active", // ✅ Added status
      primaryAssignmentId: a.primaryAssignment || null,
      moveInDate: formatDateCorrectlyIST(a.conditions?.moveInDate || a.leaseStart)?.format("YYYY-MM-DD") || "",
      // 🚘 Parking Info
      parking: {
        car: a.parking?.car || null,
        bike: a.parking?.bike || null,
        auto: a.parking?.auto || null,
      },
      totalMembers: a.totalMembers || 1,
      petsAllowed: a.petsAllowed ?? false,
      foodPreference: a.foodPreference || "No Preference",
      email: a.tenant?.email || "",
      address: a.tenant?.address || "",
      workAddress: a.tenant?.workAddress || "",
      dob: formatDateCorrectlyIST(a.tenant?.dateOfBirth)?.format("YYYY-MM-DD") || "",
      gender: a.tenant?.gender || "",
      religion: a.tenant?.religion || "",
      education: a.tenant?.education || "",
    }));

    // Calculate capacity info (use totalMembers sum, not assignment count)
    const maxMembers = flat.membersAllowed || 1;
    const currentMembersCount = activeAssignments.length > 0
      ? activeAssignments.reduce((sum, a) => sum + (Number(a.totalMembers) || 1), 0)
      : (effectiveTenant ? (effectiveTenant.totalMembers || 1) : 0);
    const availableSlots = Math.max(0, maxMembers - currentMembersCount);

    const capacityInfo = {
      maxMembers: maxMembers,
      currentMembers: currentMembersCount,
      totalAssignments: activeAssignments.length,
      availableSlots: availableSlots,
      isFull: availableSlots === 0,
      hasVacancy: availableSlots > 0,
      isSharedFlat: maxMembers > 1,
    };

    // ------------------------------------
    // FINAL RESPONSE
    // ------------------------------------
    const responseData = {
      ...flat,
      owner: flat.owner || null,
      manager: flat.manager || null,
      tenant: effectiveTenant ? {
        id: effectiveTenant._id || "",
        name: effectiveTenant.fullName || "",
        rehotraID: effectiveTenant.rehotraID || "",
        phone: effectiveTenant.phone || "",
        profilePhoto: effectiveTenant.profilePhoto || "",
        tenantType: effectiveAssignment?.tenantType || "Primary",
        agreement: effectiveAssignment?.conditions?.agreement || effectiveTenant.conditions?.agreement || null,
        email: effectiveTenant.email || "",
        address: effectiveTenant.address || "",
        workAddress: effectiveTenant.workAddress || "",
        dob: formatDateCorrectlyIST(effectiveTenant.dateOfBirth)?.format("YYYY-MM-DD") || "",
        gender: effectiveTenant.gender || "",
        religion: effectiveTenant.religion || "",
        education: effectiveTenant.education || "",
        familyDetails: effectiveTenant.familyDetails || [],
      } : null,
      currentTenant: currentTenantDetails,
      previousTenants: previousTenants,
      roommates: roommatesList,
      totalRoommates: roommatesList.length,
      capacityInfo: capacityInfo,
      allCurrentTenants: activeAssignments.map(a => ({
        id: a.tenant?._id || "",
        name: a.tenant?.fullName || "",
        phone: a.tenant?.phone || "",
        rehotraID: a.tenant?.rehotraID || "",
        profilePhoto: a.tenant?.profilePhoto || "",
        tenantType: a.tenantType || "Primary",
        assignmentId: a._id,
        email: a.tenant?.email || "",
        address: a.tenant?.address || "",
        workAddress: a.tenant?.workAddress || "",
        dob: formatDateCorrectlyIST(a.tenant?.dateOfBirth)?.format("YYYY-MM-DD") || "",
        gender: a.tenant?.gender || "",
        religion: a.tenant?.religion || "",
        education: a.tenant?.education || "",
      })),
      fitments: {
        flushTank: flat.fitments?.flushTank || null,
        washBasin: flat.fitments?.washBasin || null,
        westernCommond: flat.fitments?.westernCommond || null,
        angloIndianCommode: flat.fitments?.angloIndianCommode || null,
        toiletSprayGunPlastic: flat.fitments?.toiletSprayGunPlastic || null,
        toiletSprayGunStainlessSteel: flat.fitments?.toiletSprayGunStainlessSteel || null,
        toiletSprayGunBrass: flat.fitments?.toiletSprayGunBrass || null,
        plasticTap: flat.fitments?.plasticTap || null,
        stainlessSteelTap: flat.fitments?.stainlessSteelTap || null,
        brassTap: flat.fitments?.brassTap || null,
        kitchenSinkPlasticTap: flat.fitments?.kitchenSinkPlasticTap || null,
        kitchenSinkStainlessSteelTap: flat.fitments?.kitchenSinkStainlessSteelTap || null,
        kitchenSinkBrassTap: flat.fitments?.kitchenSinkBrassTap || null,
        showerPlastic: flat.fitments?.showerPlastic || null,
        showerStainlessSteel: flat.fitments?.showerStainlessSteel || null,
        showerBrass: flat.fitments?.showerBrass || null,
        waterPumpMotor: flat.fitments?.waterPumpMotor || null,
      },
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
    const {
      page = 1,
      limit = 10,
      flatNo = "",
      search = "",           // Search across tenant name, phone, address, flat number
      status = "all",        // all | occupied | empty
      minRent,
      maxRent,
      minSecurityDeposit,
      maxSecurityDeposit,
      preferenceVegetarian,
      preferenceNonVegetarian,
      preferenceVegan,
      preferenceBachelor,
      preferenceFamily,
    } = req.query;

    if (!buildingId || !mongoose.Types.ObjectId.isValid(buildingId)) {
      throw new ApiError(400, "Valid building ID is required");
    }

    const building = await Building.findById(buildingId).lean();
    if (!building) throw new ApiError(404, "Building not found");

    // Build query filter
    const query = { building: buildingId };

    // Legacy flatNo filter (kept for backwards compat)
    if (flatNo) {
      query.flatNumber = { $regex: flatNo, $options: "i" };
    }

    // Rent range filter
    if (minRent || maxRent) {
      query.rent = {};
      if (minRent) query.rent.$gte = parseInt(minRent);
      if (maxRent) query.rent.$lte = parseInt(maxRent);
    }

    // Security deposit range filter
    if (minSecurityDeposit || maxSecurityDeposit) {
      query.securityDeposit = {};
      if (minSecurityDeposit) query.securityDeposit.$gte = parseInt(minSecurityDeposit);
      if (maxSecurityDeposit) query.securityDeposit.$lte = parseInt(maxSecurityDeposit);
    }

    // Preferences filters
    if (preferenceVegetarian === "true") query["preferences.food.vegetarian"] = true;
    if (preferenceNonVegetarian === "true") query["preferences.food.nonVegetarian"] = true;
    if (preferenceVegan === "true") query["preferences.food.vegan"] = true;
    if (preferenceBachelor === "true") query["preferences.maritalStatus.Bachelor"] = true;
    if (preferenceFamily === "true") query["preferences.maritalStatus.Family"] = true;

    // Search: Find matching tenants by name/phone/address
    let matchingTenantIds = [];
    if (search && search.trim()) {
      const searchRegex = { $regex: search.trim(), $options: "i" };
      const matchingTenants = await Tenant.find({
        building: buildingId,
        $or: [
          { fullName: searchRegex },
          { phone: searchRegex },
          { address: searchRegex },
        ]
      }).select("_id").lean();
      matchingTenantIds = matchingTenants.map(t => t._id);

      // Search by flat number OR tenant match
      const flatNoRegex = { $regex: search.trim(), $options: "i" };
      query.$or = [
        { flatNumber: flatNoRegex },
        ...(matchingTenantIds.length ? [{ tenant: { $in: matchingTenantIds } }] : []),
      ];
    }

    // Pagination
    const skip = (Number(page) - 1) * Number(limit);
    const totalFlats = await Flat.countDocuments(query);

    const flats = await Flat.find(query)
      .populate({
        path: "tenant",
        select: "fullName phone address rehotraID profilePhoto refreshTokens",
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
      // 🆕 Find the active or pending assignment for this flat
      const assignment = await Assignment.findOne({
        flat: flat._id,
        status: { $in: ["Active", "Pending Acceptance"] },
      }).populate({
        path: "tenant",
        select: "fullName phone address rehotraID profilePhoto rentAmount conditions refreshTokens",
      }).lean();

      let lease = null;
      if (flat.usageType === "Lease") {
        lease = await LeaseAgreement.findOne({
          flat: flat._id,
          status: { $in: ["Active", "Pending Acceptance"] },
        }).populate({
          path: "tenant",
          select: "fullName phone address rehotraID profilePhoto rentAmount conditions refreshTokens",
        }).lean();
      }

      // ---------------- OCCUPIED FLATS ----------------
      if (flat.tenant || assignment || lease) {
        const activeTenant = assignment?.tenant || lease?.tenant || flat.tenant;
        const paymentMode = assignment?.conditions?.paymentMode || lease?.terms?.maintenancePaymentMode || activeTenant?.conditions?.paymentMode || "Prepaid";
        const assignmentStatus = lease ? lease.status : (assignment?.status || (flat.tenant ? "Active" : "Unknown"));

        // ---------------------------------------------------------
        // ✅ FIX: Improved Status Calculation & Postpaid Handling
        // ---------------------------------------------------------
        const allTenantRents = await Rent.find({
          flat: flat._id,
          tenant: activeTenant._id,
          status: "Active"
        }).lean();

        // Deduplicate (Handle Re-assignment Overlaps) - Keep Latest Created per Month
        allTenantRents.sort((a, b) => new Date(a.createdAt || 0) - new Date(b.createdAt || 0));
        const uniqueRentsMap = new Map();
        allTenantRents.forEach(r => {
          const d = new Date(r.rentStartDate);
          const key = `${d.getMonth()}-${d.getFullYear()}`;
          uniqueRentsMap.set(key, r);
        });
        const distinctRents = Array.from(uniqueRentsMap.values());

        // Sort by RentStartDate DESC (Latest First)
        distinctRents.sort((a, b) => new Date(b.rentStartDate) - new Date(a.rentStartDate));

        // 1. Filter Valid Rents for Display
        let validRents = distinctRents;
        if (paymentMode === "Postpaid") {
          // Postpaid: Only show rents where usage period has ended
          validRents = distinctRents.filter(r => new Date(r.rentEndDate) <= new Date());
        }

        // 2. Select Display Rent
        let displayRent = null;

        if (validRents.length > 0) {
          if (paymentMode === "Prepaid") {
            // ✅ Prepaid: Always show the LATEST rent (current billing period)
            displayRent = validRents[0]; // validRents sorted DESC, [0] is latest
          } else {
            // Postpaid: Check if Latest Valid Rent is Paid
            const latestValid = validRents[0];
            const latestRem = (latestValid.totalPayable || 0) - (latestValid.totalPaid || 0);

            if (latestRem <= 0 || latestValid.paymentStatus === "Paid") {
              // Latest is paid -> All previous should be considered settled
              displayRent = latestValid;
            } else {
              // Latest has dues -> Find the oldest broken link (Oldest Pending/Overdue)
              const pendingRents = validRents.filter(r =>
                r.paymentStatus === "Pending" || r.paymentStatus === "Partially Paid" || r.paymentStatus === "Overdue"
              );

              if (pendingRents.length > 0) {
                // Show Oldest Pending
                pendingRents.sort((a, b) => new Date(a.rentStartDate) - new Date(b.rentStartDate));
                displayRent = pendingRents[0];
              } else {
                displayRent = latestValid;
              }
            }
          }
        } else {
          // No valid rents (e.g. New Postpaid tenant, first month not over)
          // Fallback to Future Rent (distinctRents[0]) if exists
          displayRent = distinctRents.length > 0 ? distinctRents[0] : null;
        }

        let latestRent = displayRent;
        let paymentStatus = displayRent ? displayRent.paymentStatus : "";

        // 3. Simple Balance Check
        if (displayRent) {
          const effectiveRemaining = (displayRent.totalPayable || 0) - (displayRent.totalPaid || 0);
          if (effectiveRemaining <= 0) {
            paymentStatus = "Paid";
          } else if ((displayRent.totalPaid || 0) > 0) {
            paymentStatus = "Partially Paid";
          }
        }

        // ✅ Postpaid Fix: Use latest valid rent's due date AND status (current billing period)
        // displayRent may be the oldest pending rent, but for Postpaid the dashboard
        // should reflect the current/latest billing period to match /auth/current
        let dueDateSource = latestRent;
        if (paymentMode === "Postpaid" && validRents.length > 0) {
          dueDateSource = validRents[0]; // validRents is sorted DESC, so [0] is latest
          // Also update paymentStatus from the latest valid rent
          const latestRemaining = (dueDateSource.totalPayable || 0) - (dueDateSource.totalPaid || 0);
          if (latestRemaining <= 0) {
            paymentStatus = "Paid";
          } else if ((dueDateSource.totalPaid || 0) > 0) {
            paymentStatus = "Partially Paid";
          } else {
            paymentStatus = dueDateSource.paymentStatus || "Pending";
          }
        }

        // ✅ FIX: Runtime correction - if due date hasn't fully passed, it's not Overdue yet
        if (paymentStatus === "Overdue" && dueDateSource?.rentDueDate) {
          const dueDateEndOfDay = moment(dueDateSource.rentDueDate).tz("Asia/Kolkata").endOf("day").toDate();
          if (new Date() <= dueDateEndOfDay) {
            paymentStatus = "Pending";
          }
        }

        const dueDateISTMoment = dueDateSource?.rentDueDate
          ? formatDateCorrectlyIST(dueDateSource.rentDueDate)
          : null;

        let leaseAmountPaymentStatus = null;
        let maintenancePaymentStatus = undefined;
        let finalDueDate = dueDateSource ? dueDateSource.rentDueDate : "";
        let finalDueDateIST = dueDateISTMoment?.format("YYYY-MM-DD") || null;
        let finalDueDateFormatted = dueDateISTMoment?.format("D MMM YYYY") || null;
        let maintObj = null;

        if (lease) {
          leaseAmountPaymentStatus = lease.leasePaymentStatus || "Pending";
          const maintenanceIncluded = lease.terms?.maintenanceIncluded || false;
          if (maintenanceIncluded) {
            try {
              maintObj = await leaseService.getCurrentMaintenance({ leaseId: lease._id });
              maintenancePaymentStatus = maintObj?.status || "Pending";
              if (maintObj) {
                finalDueDate = maintObj.dueDate || "";
                finalDueDateIST = maintObj.dueDateIST || null;
                finalDueDateFormatted = maintObj.dueDateFormatted || null;
              }
            } catch (error) {
              maintenancePaymentStatus = "Error";
            }
          }
        }
        //maintenance hide for farst month
        // ✅ Postpaid rent visibility logic
        const isRentHidden = flat.usageType !== "Lease" && paymentMode === "Postpaid" && (!dueDateSource || new Date(dueDateSource.rentEndDate) > new Date());

        // ✅ Postpaid maintenance visibility logic
        let isMaintenanceHidden = false;
        if (lease && lease.terms?.maintenanceIncluded) {
          isMaintenanceHidden = maintObj?.isRentHidden || false;
        }

        if (isRentHidden) {
          finalDueDate = "";
          finalDueDateIST = null;
          finalDueDateFormatted = null;
          paymentStatus = "Paid";
        }

        if (isMaintenanceHidden) {
          finalDueDate = "";
          finalDueDateIST = null;
          finalDueDateFormatted = null;
          maintenancePaymentStatus = "Paid";
        }
        //maintenance hide for farst month
        occupiedFlats.push({
          flatId: flat._id,
          flatNo: flat.flatNumber || "",
          tenantId: activeTenant?._id || "",
          assignmentId: lease ? lease._id : (assignment?._id || null), // 🆕 Assignment ID / Lease ID
          assignmentStatus: assignmentStatus, // 🆕 Active | Pending Acceptance
          name: activeTenant?.fullName || "",
          floor: flat.floorLabel || "",
          rent: flat.rent || "",
          leaseAmount: flat.leaseAmount || 0,
          leaseMaintenanceAmount: flat.leaseMaintenanceAmount || 0,
          usageType: flat.usageType || "Rent",
          isLease: flat.usageType === "Lease",
          maintenanceIncluded: lease?.terms?.maintenanceIncluded || false,
          roomType: flat.flatType || "",
          ...(flat.flatType?.includes("BHK") && { layoutDetails: flat.layoutDetails || null }),
          dueDate: finalDueDate,
          // ✅ New fields: avoid UTC date shift in UI
          dueDateIST: finalDueDateIST,
          dueDateFormatted: finalDueDateFormatted,
          paymentStatus: paymentStatus,
          totalPayable: lease ? (maintObj?.totalPayable || 0) : (isRentHidden ? 0 : (dueDateSource?.totalPayable || 0)),
          leaseAmountPaymentStatus,
          ...(maintenancePaymentStatus !== undefined && { maintenancePaymentStatus }),
          rentAmount: assignment?.rentAmount || activeTenant?.rentAmount || flat.rent || "",
          paymentMode: paymentMode,
          isRentHidden: isRentHidden,
          isMaintenanceHidden: isMaintenanceHidden,
          isLoggedIn: Boolean(activeTenant?.refreshTokens && activeTenant.refreshTokens.length > 0),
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
            leaseAmount: flat.leaseAmount || 0,
            leaseMaintenanceAmount: flat.leaseMaintenanceAmount || 0,
            usageType: flat.usageType || "Rent",
            isLease: flat.usageType === "Lease",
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
            leaseAmount: flat.leaseAmount || 0,
            leaseMaintenanceAmount: flat.leaseMaintenanceAmount || 0,
            usageType: flat.usageType || "Rent",
            isLease: flat.usageType === "Lease",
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
    let finalOccupied = occupiedFlats.length > 0 ? occupiedFlats : [];
    let finalEmpty = emptyFlats.length > 0 ? emptyFlats : [];

    // Apply status filter
    if (status === "occupied") {
      finalEmpty = [];
    } else if (status === "empty") {
      finalOccupied = [];
    }
    // status === "all" - return both arrays as-is

    // Pagination meta
    const paginationMeta = {
      currentPage: Number(page),
      totalPages: Math.ceil(totalFlats / Number(limit)) || 1,
      totalFlats,
      limit: Number(limit),
      appliedFilters: {
        search: search || null,
        status,
        minRent: minRent || null,
        maxRent: maxRent || null,
        minSecurityDeposit: minSecurityDeposit || null,
        maxSecurityDeposit: maxSecurityDeposit || null,
      }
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
    const {
      page = 1,
      limit = 10,
      flatNo = "",
      search = "",           // Search across tenant name, phone, address, flat number
      status = "all",        // all | occupied | empty
      minRent,
      maxRent,
      minSecurityDeposit,
      maxSecurityDeposit,
      preferenceVegetarian,
      preferenceNonVegetarian,
      preferenceVegan,
      preferenceBachelor,
      preferenceFamily,
    } = req.query;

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

    // Legacy flatNo filter (kept for backwards compat)
    if (flatNo) {
      query.flatNumber = { $regex: flatNo, $options: "i" };
    }

    // Rent range filter
    if (minRent || maxRent) {
      query.rent = {};
      if (minRent) query.rent.$gte = parseInt(minRent);
      if (maxRent) query.rent.$lte = parseInt(maxRent);
    }

    // Security deposit range filter
    if (minSecurityDeposit || maxSecurityDeposit) {
      query.securityDeposit = {};
      if (minSecurityDeposit) query.securityDeposit.$gte = parseInt(minSecurityDeposit);
      if (maxSecurityDeposit) query.securityDeposit.$lte = parseInt(maxSecurityDeposit);
    }

    // Preferences filters
    if (preferenceVegetarian === "true") query["preferences.food.vegetarian"] = true;
    if (preferenceNonVegetarian === "true") query["preferences.food.nonVegetarian"] = true;
    if (preferenceVegan === "true") query["preferences.food.vegan"] = true;
    if (preferenceBachelor === "true") query["preferences.maritalStatus.Bachelor"] = true;
    if (preferenceFamily === "true") query["preferences.maritalStatus.Family"] = true;

    // Search: Find matching tenants by name/phone/address
    let matchingTenantIds = [];
    if (search && search.trim()) {
      const searchRegex = { $regex: search.trim(), $options: "i" };
      const matchingTenants = await Tenant.find({
        building: buildingId,
        $or: [
          { fullName: searchRegex },
          { phone: searchRegex },
          { address: searchRegex },
        ]
      }).select("_id").lean();
      matchingTenantIds = matchingTenants.map(t => t._id);

      // Search by flat number OR tenant match
      const flatNoRegex = { $regex: search.trim(), $options: "i" };
      query.$or = [
        { flatNumber: flatNoRegex },
        ...(matchingTenantIds.length ? [{ tenant: { $in: matchingTenantIds } }] : []),
      ];
    }

    // Pagination
    const skip = (Number(page) - 1) * Number(limit);
    const totalFlats = await Flat.countDocuments(query);

    const flats = await Flat.find(query)
      .populate({
        path: "tenant",
        select: "fullName phone address rehotraID profilePhoto refreshTokens",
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
        // ✅ FIX: Prioritize the OLDEST Pending/Partially Paid rent to show the immediate due date
        // If all paid, then show the latest future rent.
        // 🆕 Look up active assignment for this tenant+flat with full details
        const activeAssignment = await Assignment.findOne({
          tenant: flat.tenant._id,
          flat: flat._id,
          status: "Active",
        }).select("_id rentAmount rentDueDay totalMembers conditions").lean();

        let lease = null;
        if (flat.usageType === "Lease") {
          lease = await LeaseAgreement.findOne({
            tenant: flat.tenant._id,
            flat: flat._id,
            status: "Active",
          }).select("_id terms status").lean();
        }

        // ✅ Use Assignment or Lease data instead of Tenant data
        const paymentMode = activeAssignment?.conditions?.paymentMode || lease?.terms?.maintenancePaymentMode || flat.tenant?.conditions?.paymentMode || "Prepaid";


        // ✅ FIX: Prioritize the OLDEST Pending/Partially Paid rent to show the immediate due date
        // If all paid, then show the latest rent.

        const pendingQuery = {
          flat: flat._id,
          tenant: flat.tenant._id,
          status: "Active",
          paymentStatus: { $in: ["Pending", "Partially Paid"] }
        };

        // For Postpaid, only show rents where usage period has ended
        if (paymentMode === "Postpaid") {
          pendingQuery.rentEndDate = { $lte: new Date() };
        }

        const pendingRent = await Rent.findOne(pendingQuery)
          .sort({ rentStartDate: 1 }) // Oldest first (Immediate Due)
          .lean();

        let latestRent;
        // ✅ Prepaid Fix: Always show LATEST rent (current period).
        // Only use pendingRent (oldest) for Postpaid to show arrears/broken link.
        if (paymentMode === "Postpaid" && pendingRent) {
          latestRent = pendingRent;
        } else {
          // Fallback: If everything is paid, show the latest rent info
          const latestQuery = {
            flat: flat._id,
            tenant: flat.tenant._id,
            status: "Active",
          };

          // For Postpaid, only show rents where usage period has ended (to show "Paid" for last bill)
          if (paymentMode === "Postpaid") {
            latestQuery.rentEndDate = { $lte: new Date() };
          }

          latestRent = await Rent.findOne(latestQuery)
            .sort({ rentStartDate: -1 })
            .lean();
        }

        const dueDateISTMoment = latestRent?.rentDueDate
          ? formatDateCorrectlyIST(latestRent.rentDueDate)
          : null;

        // ✅ Postpaid Fix: Use latest valid rent's due date AND status (current billing period)
        // latestRent may be the oldest pending rent, but for Postpaid the dashboard
        // should reflect the current/latest billing period to match /auth/current
        let dueDateSource = latestRent;
        if (paymentMode === "Postpaid" && pendingRent) {
          // pendingRent exists = oldest pending was selected for status
          // But we need the latest valid rent's due date and status
          const latestValidQuery = {
            flat: flat._id,
            tenant: flat.tenant._id,
            status: "Active",
            rentEndDate: { $lte: new Date() },
          };
          const latestValidRent = await Rent.findOne(latestValidQuery)
            .sort({ rentStartDate: -1 })
            .select("rentDueDate totalPayable totalPaid paymentStatus")
            .lean();
          if (latestValidRent) {
            dueDateSource = latestValidRent;
          }
        }

        const finalDueDateISTMoment = dueDateSource?.rentDueDate
          ? formatDateCorrectlyIST(dueDateSource.rentDueDate)
          : dueDateISTMoment;

        // ✅ Fix Payment Status based on remaining balance
        // For Postpaid: use latest valid rent's status; for Prepaid: use latestRent
        let paymentStatus = latestRent ? latestRent.paymentStatus : "";
        const statusSource = (paymentMode === "Postpaid" && dueDateSource) ? dueDateSource : latestRent;
        if (statusSource) {
          const calculatedRemaining = (statusSource.totalPayable || 0) - (statusSource.totalPaid || 0);
          if (calculatedRemaining <= 0) {
            paymentStatus = "Paid";
          } else if (statusSource.totalPaid > 0) {
            paymentStatus = "Partially Paid";
          } else {
            paymentStatus = statusSource.paymentStatus || "Pending";
          }
        }

        // ✅ FIX: Runtime correction - if due date hasn't fully passed, it's not Overdue yet
        if (paymentStatus === "Overdue" && dueDateSource?.rentDueDate) {
          const dueDateEndOfDay = moment(dueDateSource.rentDueDate).tz("Asia/Kolkata").endOf("day").toDate();
          if (new Date() <= dueDateEndOfDay) {
            paymentStatus = "Pending";
          }
        }


        let leaseAmountPaymentStatus = null;
        let maintenancePaymentStatus = undefined;
        let finalDueDate = dueDateSource ? dueDateSource.rentDueDate : "";
        let finalDueDateIST = finalDueDateISTMoment?.format("YYYY-MM-DD") || null;
        let finalDueDateFormatted = finalDueDateISTMoment?.format("D MMM YYYY") || null;
        let maintObj = null;

        if (lease) {
          leaseAmountPaymentStatus = lease.leasePaymentStatus || "Pending";
          const maintenanceIncluded = lease.terms?.maintenanceIncluded || false;
          if (maintenanceIncluded) {
            try {
              maintObj = await leaseService.getCurrentMaintenance({ leaseId: lease._id });
              maintenancePaymentStatus = maintObj?.status || "Pending";
              if (maintObj) {
                finalDueDate = maintObj.dueDate || "";
                finalDueDateIST = maintObj.dueDateIST || null;
                finalDueDateFormatted = maintObj.dueDateFormatted || null;
              }
            } catch (error) {
              maintenancePaymentStatus = "Error";
            }
          }
        }
        //maintenance hide for farst month
        // ✅ Postpaid rent visibility logic
        const isRentHidden = flat.usageType !== "Lease" && paymentMode === "Postpaid" && (!dueDateSource || new Date(dueDateSource.rentEndDate) > new Date());

        // ✅ Postpaid maintenance visibility logic
        let isMaintenanceHidden = false;
        if (lease && lease.terms?.maintenanceIncluded) {
          isMaintenanceHidden = maintObj?.isRentHidden || false;
        }

        if (isRentHidden) {
          finalDueDate = "";
          finalDueDateIST = null;
          finalDueDateFormatted = null;
          paymentStatus = "Paid";
        }

        if (isMaintenanceHidden) {
          finalDueDate = "";
          finalDueDateIST = null;
          finalDueDateFormatted = null;
          maintenancePaymentStatus = "Paid";
        }
        //maintenance hide for farst month

        occupiedFlats.push({
          flatId: flat._id,
          flatNo: flat.flatNumber || "",
          tenantId: flat.tenant?._id || "",
          assignmentId: lease ? lease._id : (activeAssignment?._id || null), // 🆕 Assignment ID / Lease ID
          assignmentStatus: lease ? lease.status : (activeAssignment ? "Active" : "Active"),
          name: flat.tenant?.fullName || "",
          floor: flat.floorLabel || "",
          rent: flat.rent || "",
          leaseAmount: flat.leaseAmount || 0,
          leaseMaintenanceAmount: flat.leaseMaintenanceAmount || 0,
          usageType: flat.usageType || "Rent",
          isLease: flat.usageType === "Lease",
          maintenanceIncluded: lease?.terms?.maintenanceIncluded || false,
          roomType: flat.flatType || "",
          ...(flat.flatType?.includes("BHK") && { layoutDetails: flat.layoutDetails || null }),
          dueDate: finalDueDate,
          // ✅ New fields: avoid UTC date shift in UI
          dueDateIST: finalDueDateIST,
          dueDateFormatted: finalDueDateFormatted,
          paymentStatus: paymentStatus,
          totalPayable: lease ? (maintObj?.totalPayable || 0) : (isRentHidden ? 0 : (dueDateSource?.totalPayable || 0)),
          leaseAmountPaymentStatus,
          ...(maintenancePaymentStatus !== undefined && { maintenancePaymentStatus }),
          rentAmount: activeAssignment?.rentAmount || flat.tenant?.rentAmount || flat.rent || "",
          paymentMode: paymentMode,
          isRentHidden: isRentHidden,
          isMaintenanceHidden: isMaintenanceHidden,
          isLoggedIn: Boolean(flat.tenant?.refreshTokens && flat.tenant.refreshTokens.length > 0),
        });
      }

      // ---------------- EMPTY FLATS ----------------
      else {
        if (flat.previousTenants?.length > 0) {
          const lastTenant = flat.previousTenants[flat.previousTenants.length - 1];

          emptyFlats.push({
            flatId: flat._id,
            type: "vacated",
            vacatedDate: lastTenant.moveOutDate || lastTenant.leaseEndDate || "",
            flatNo: flat.flatNumber || "",
            lastTenant: lastTenant.tenant?.fullName ?? "",
            floor: flat.floorLabel || "",
            rent: flat.rent || "",
            leaseAmount: flat.leaseAmount || 0,
            leaseMaintenanceAmount: flat.leaseMaintenanceAmount || 0,
            usageType: flat.usageType || "Rent",
            isLease: flat.usageType === "Lease",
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
            leaseAmount: flat.leaseAmount || 0,
            leaseMaintenanceAmount: flat.leaseMaintenanceAmount || 0,
            usageType: flat.usageType || "Rent",
            isLease: flat.usageType === "Lease",
            roomType: flat.flatType || "",
            ...(flat.flatType?.includes("BHK") && { layoutDetails: flat.layoutDetails || null }),
          });
        }
      }
    }

    // ---------------- FIX: Always return array (never null, never empty object) ----------------
    let finalOccupied = occupiedFlats.length > 0 ? occupiedFlats : [];
    let finalEmpty = emptyFlats.length > 0 ? emptyFlats : [];

    // Apply status filter
    if (status === "occupied") {
      finalEmpty = [];
    } else if (status === "empty") {
      finalOccupied = [];
    }
    // status === "all" - return both arrays as-is

    // Pagination meta
    const paginationMeta = {
      currentPage: Number(page),
      totalPages: Math.ceil(totalFlats / Number(limit)) || 1,
      totalFlats,
      limit: Number(limit),
      appliedFilters: {
        search: search || null,
        status,
        minRent: minRent || null,
        maxRent: maxRent || null,
        minSecurityDeposit: minSecurityDeposit || null,
        maxSecurityDeposit: maxSecurityDeposit || null,
      }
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

/**
 * @desc    Get all tolet flats for Tenant (public listing)
 * @route   GET /api/flat/tolet/all
 * @access  Tenant
 */
const getAllToletFlatsForTenant = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const userType = req.userType?.toLowerCase();

    // Allow tenants to access
    if (!user || (userType !== "tenant" && user.role !== "Tenant")) {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. Only tenants can view tolet flats."));
    }

    // Pagination and filters
    const {
      search = "",
      page = 1,
      limit = 10,
      letter,
      city,
      state,
      address,
      flatType,
      flatNo,
      minRent,
      maxRent,
      ownerName,
      ownerPhone,
      managerName,
      managerPhone,
      buildingName,
      updatedAfter,
      updatedBefore,
      sortBy = "toletSince",
      sortOrder = "desc",
      // Preferences filters
      preferenceVegetarian,
      preferenceNonVegetarian,
      preferenceVegan,
      preferenceBachelor,
      preferenceFamily,
      // Amenities filters (all 21)
      amenityGatedSecurity,
      amenityLift,
      amenityPowerBackup,
      amenityCarParking,
      amenityBikeParking,
      amenityWater24x7,
      amenityCCTV,
      amenityWasteDisposal,
      amenityMaintenanceStaff,
      amenitySolarHeater,
      amenitySolarPanel,
      amenityRainWaterHarvesting,
      amenityKidsPlayArea,
      amenityPetFriendly,
      amenityGym,
      amenityGarden,
      amenityCommunityHall,
      amenityVisitorParking,
      amenityHospitalNearby,
      amenityMarketNearby,
      amenitySchoolNearby
    } = req.query;

    const currentPage = parseInt(page);
    const perPage = parseInt(limit);
    const searchTrimmed = search.trim();

    // ===== HELPER FUNCTIONS =====
    const normalizeFlatType = (type) => {
      if (!type) return null;
      const normalized = type.trim().toUpperCase().replace(/\s+/g, "");
      const match = normalized.match(/^(\d+)\s*(BHK|RK)$/i);
      if (match) {
        return match[2].toUpperCase() === "RK" ? `${match[1]}RK` : `${match[1]} BHK`;
      }
      const directMatches = {
        "1RK": "1RK", "BHK": "BHK", "FLAT": "Flat", "OFFICE": "Office",
        "SHOP": "Shop", "STALL": "Stall", "RESTAURANT": "Restaurant",
        "WAREHOUSE": "Warehouse", "HOSPITAL": "Hospital", "FACTORY": "Factory",
        "COMPANY": "Company", "SHOWROOM": "Showroom", "GARAGE": "Garage",
        "BASEMENT": "Basement", "CABIN": "Cabin", "VILLA": "Villa", "OTHER": "Other"
      };
      return directMatches[normalized] || type.trim();
    };

    const extractBedroomCount = (type) => {
      if (!type) return null;
      const match = type.trim().match(/^(\d+)\s*bhk$/i);
      return match ? parseInt(match[1]) : null;
    };

    // ===== BUILD BASE FLAT QUERY =====
    let flatQuery = { isAvailable: true, tolet: true };
    let buildingQuery = {};

    // ===== PARALLEL LOOKUP FOR OWNER/MANAGER (if needed) =====
    const needsOwnerSearch = ownerName?.trim() || ownerPhone?.trim() || searchTrimmed;
    const needsManagerSearch = managerName?.trim() || managerPhone?.trim() || searchTrimmed;

    // Import Owner model once
    const { Owner } = await import("../../models/users/Owner.model.js");

    // Run parallel queries for better performance
    const [ownerResults, managerResults] = await Promise.all([
      // Owner search (combined name + phone)
      (needsOwnerSearch && (ownerName?.trim() || ownerPhone?.trim()))
        ? Owner.find({
          $or: [
            ...(ownerName?.trim() ? [{ fullName: { $regex: ownerName.trim(), $options: "i" } }] : []),
            ...(ownerPhone?.trim() ? [{ phone: { $regex: ownerPhone.trim(), $options: "i" } }] : [])
          ]
        }).select("_id").lean()
        : Promise.resolve(null),

      // Manager search (combined name + phone)
      (needsManagerSearch && (managerName?.trim() || managerPhone?.trim()))
        ? Manager.find({
          $or: [
            ...(managerName?.trim() ? [{ fullName: { $regex: managerName.trim(), $options: "i" } }] : []),
            ...(managerPhone?.trim() ? [{ phone: { $regex: managerPhone.trim(), $options: "i" } }] : [])
          ]
        }).select("_id").lean()
        : Promise.resolve(null)
    ]);

    // ===== BUILDING FILTERS =====
    if (letter?.trim()) {
      const letterChar = letter.trim()[0];
      if (/^[a-z]$/i.test(letterChar)) {
        buildingQuery.buildingName = { $regex: new RegExp(`^${letterChar}`, "i") };
      }
    }
    if (buildingName?.trim()) buildingQuery.buildingName = { $regex: buildingName.trim(), $options: "i" };
    if (city?.trim()) buildingQuery.buildingCity = { $regex: city.trim(), $options: "i" };
    if (state?.trim()) buildingQuery.buildingState = { $regex: state.trim(), $options: "i" };
    if (address?.trim()) buildingQuery.buildingAddress = { $regex: address.trim(), $options: "i" };
    if (ownerResults?.length) buildingQuery.owner = { $in: ownerResults.map(o => o._id) };

    // ===== AMENITIES FILTERS (Building level - all 21) =====
    if (amenityGatedSecurity === "true") buildingQuery["amenities.gatedSecurity"] = true;
    if (amenityLift === "true") buildingQuery["amenities.lift"] = true;
    if (amenityPowerBackup === "true") buildingQuery["amenities.powerBackup"] = true;
    if (amenityCarParking === "true") buildingQuery["amenities.carParking"] = true;
    if (amenityBikeParking === "true") buildingQuery["amenities.bikeParking"] = true;
    if (amenityWater24x7 === "true") buildingQuery["amenities.water24x7"] = true;
    if (amenityCCTV === "true") buildingQuery["amenities.cctv"] = true;
    if (amenityWasteDisposal === "true") buildingQuery["amenities.wasteDisposal"] = true;
    if (amenityMaintenanceStaff === "true") buildingQuery["amenities.maintenanceStaff"] = true;
    if (amenitySolarHeater === "true") buildingQuery["amenities.solarHeater"] = true;
    if (amenitySolarPanel === "true") buildingQuery["amenities.solarPanel"] = true;
    if (amenityRainWaterHarvesting === "true") buildingQuery["amenities.rainWaterHarvesting"] = true;
    if (amenityKidsPlayArea === "true") buildingQuery["amenities.kidsPlayArea"] = true;
    if (amenityPetFriendly === "true") buildingQuery["amenities.petFriendly"] = true;
    if (amenityGym === "true") buildingQuery["amenities.gym"] = true;
    if (amenityGarden === "true") buildingQuery["amenities.garden"] = true;
    if (amenityCommunityHall === "true") buildingQuery["amenities.communityHall"] = true;
    if (amenityVisitorParking === "true") buildingQuery["amenities.visitorParking"] = true;
    if (amenityHospitalNearby === "true") buildingQuery["amenities.hospitalNearby"] = true;
    if (amenityMarketNearby === "true") buildingQuery["amenities.marketNearby"] = true;
    if (amenitySchoolNearby === "true") buildingQuery["amenities.schoolNearby"] = true;

    // ===== MANAGER FILTER ON FLAT =====
    if (managerResults?.length) {
      flatQuery.manager = { $in: managerResults.map(m => m._id) };
    }

    // ===== PREFERENCES FILTERS (Flat level) =====
    if (preferenceVegetarian === "true") flatQuery["preferences.food.vegetarian"] = true;
    if (preferenceNonVegetarian === "true") flatQuery["preferences.food.nonVegetarian"] = true;
    if (preferenceVegan === "true") flatQuery["preferences.food.vegan"] = true;
    if (preferenceBachelor === "true") flatQuery["preferences.maritalStatus.Bachelor"] = true;
    if (preferenceFamily === "true") flatQuery["preferences.maritalStatus.Family"] = true;

    // ===== GET BUILDING IDS IF BUILDING FILTERS EXIST =====
    if (Object.keys(buildingQuery).length > 0) {
      const buildings = await Building.find(buildingQuery).select("_id").lean();
      if (!buildings.length) {
        return res.status(200).json(
          ApiResponse.success([], "No tolet flats found", {
            page: currentPage, limit: perPage, total: 0, totalPages: 0
          })
        );
      }
      flatQuery.building = { $in: buildings.map(b => b._id) };
    }

    // ===== FLAT FILTERS =====
    if (flatNo?.trim()) flatQuery.flatNumber = { $regex: flatNo.trim(), $options: "i" };

    // Rent range
    if (minRent || maxRent) {
      flatQuery.rent = {};
      if (minRent) flatQuery.rent.$gte = parseInt(minRent);
      if (maxRent) flatQuery.rent.$lte = parseInt(maxRent);
    }

    // Date filter
    if (updatedAfter || updatedBefore) {
      flatQuery.updatedAt = {};
      if (updatedAfter) flatQuery.updatedAt.$gte = new Date(updatedAfter);
      if (updatedBefore) flatQuery.updatedAt.$lte = new Date(updatedBefore);
    }

    // ===== FLAT TYPE FILTER (with bedroom count matching) =====
    if (flatType?.trim()) {
      const normalizedType = normalizeFlatType(flatType);
      const bedroomCount = extractBedroomCount(flatType);

      if (bedroomCount) {
        const typeConditions = [
          { flatType: normalizedType },
          { flatType: "BHK", "layoutDetails.bedroomCount": bedroomCount }
        ];
        flatQuery.$or = flatQuery.$or ? [...flatQuery.$or, ...typeConditions] : typeConditions;
      } else {
        flatQuery.flatType = normalizedType;
      }
    }

    // ===== SEARCH (if provided) =====
    if (searchTrimmed) {
      const searchConditions = [];

      // Flat field searches
      searchConditions.push({ flatNumber: { $regex: searchTrimmed, $options: "i" } });
      searchConditions.push({ flatType: { $regex: searchTrimmed, $options: "i" } });

      const normalizedSearch = normalizeFlatType(searchTrimmed);
      if (normalizedSearch) searchConditions.push({ flatType: normalizedSearch });

      // Bedroom count search
      const bedroomCount = extractBedroomCount(searchTrimmed);
      if (bedroomCount) {
        searchConditions.push({ flatType: "BHK", "layoutDetails.bedroomCount": bedroomCount });
      }

      // Building search (single query with $or)
      const matchedBuildings = await Building.find({
        $or: [
          { buildingName: { $regex: searchTrimmed, $options: "i" } },
          { buildingCity: { $regex: searchTrimmed, $options: "i" } },
          { buildingState: { $regex: searchTrimmed, $options: "i" } },
          { buildingAddress: { $regex: searchTrimmed, $options: "i" } },
          { phoneNumber: { $regex: searchTrimmed, $options: "i" } },
          { buildingOwnerName: { $regex: searchTrimmed, $options: "i" } },
        ]
      }).select("_id").lean();

      if (matchedBuildings.length) {
        searchConditions.push({ building: { $in: matchedBuildings.map(b => b._id) } });
      }

      // Owner search in search query
      if (searchTrimmed.length >= 2) {
        const searchOwners = await Owner.find({
          $or: [
            { fullName: { $regex: searchTrimmed, $options: "i" } },
            { phone: { $regex: searchTrimmed, $options: "i" } }
          ]
        }).select("_id").lean();

        if (searchOwners.length) {
          const ownerBuildings = await Building.find({
            owner: { $in: searchOwners.map(o => o._id) }
          }).select("_id").lean();
          if (ownerBuildings.length) {
            searchConditions.push({ building: { $in: ownerBuildings.map(b => b._id) } });
          }
        }

        // Manager search
        const searchManagers = await Manager.find({
          $or: [
            { fullName: { $regex: searchTrimmed, $options: "i" } },
            { phone: { $regex: searchTrimmed, $options: "i" } }
          ]
        }).select("_id").lean();

        if (searchManagers.length) {
          searchConditions.push({ manager: { $in: searchManagers.map(m => m._id) } });
        }
      }

      // Combine with existing $or or create new
      if (searchConditions.length) {
        if (flatQuery.$or) {
          // AND the existing type filter with search
          flatQuery.$and = [{ $or: flatQuery.$or }, { $or: searchConditions }];
          delete flatQuery.$or;
        } else {
          flatQuery.$or = searchConditions;
        }
      }
    }

    // ===== SORTING =====
    const sortOptions = {};
    const validSortFields = ["rent", "areaInSqFt", "toletSince", "updatedAt", "createdAt"];
    sortOptions[validSortFields.includes(sortBy) ? sortBy : "toletSince"] = sortOrder === "asc" ? 1 : -1;

    // ===== EXECUTE QUERIES (parallel count + fetch) =====
    const [total, flats] = await Promise.all([
      Flat.countDocuments(flatQuery),
      Flat.find(flatQuery)
        .populate({
          path: "building",
          select: "buildingName buildingImage buildingAddress buildingCity buildingState buildingPinCode propertyDirection amenities owner managers",
          populate: [
            { path: "owner", select: "fullName phone email rehotraID profilePhoto" },
            { path: "managers", select: "fullName phone email rehotraID profilePhoto" }
          ]
        })
        .populate("owner", "fullName phone email rehotraID profilePhoto")
        .populate("manager", "fullName phone email rehotraID profilePhoto")
        .select("flatNumber flatType floorLabel floorNumber rent securityDeposit maintenanceCharges membersAllowed areaInSqFt layoutDetails flatImage preferences toletSince rentNegotiable updatedAt manager leaseAmount leaseMaintenanceAmount usageType")
        .sort(sortOptions)
        .skip((currentPage - 1) * perPage)
        .limit(perPage)
        .lean()
    ]);

    const totalPages = Math.ceil(total / perPage);

    // ===== FORMAT RESPONSE =====
    const formattedFlats = flats.map(flat => ({
      flatId: flat._id,
      flatNumber: flat.flatNumber,
      flatType: flat.flatType,
      floorLabel: flat.floorLabel,
      floorNumber: flat.floorNumber,
      rent: flat.rent,
      leaseAmount: flat.leaseAmount || 0,
      leaseMaintenanceAmount: flat.leaseMaintenanceAmount || 0,
      usageType: flat.usageType || "Rent",
      isLease: flat.usageType === "Lease",
      securityDeposit: flat.securityDeposit,
      maintenanceCharges: flat.maintenanceCharges || 0,
      totalMonthlyAmount: (flat.rent || 0) + (flat.maintenanceCharges || 0),
      rentNegotiable: flat.rentNegotiable || false,
      membersAllowed: flat.membersAllowed || 1,
      areaInSqFt: flat.areaInSqFt,
      layoutDetails: flat.layoutDetails,
      flatImages: flat.flatImage || [],
      preferences: flat.preferences || {},
      toletSince: flat.toletSince,
      updatedAt: flat.updatedAt,
      // Building
      buildingId: flat.building?._id,
      buildingName: flat.building?.buildingName,
      buildingImage: flat.building?.buildingImage,
      buildingAddress: flat.building?.buildingAddress,
      buildingCity: flat.building?.buildingCity,
      buildingState: flat.building?.buildingState,
      buildingPinCode: flat.building?.buildingPinCode,
      propertyDirection: flat.building?.propertyDirection,
      buildingAmenities: flat.building?.amenities || {},
      // Owner
      ownerId: flat.building?.owner?._id || flat.owner?._id,
      ownerName: flat.building?.owner?.fullName || flat.owner?.fullName,
      ownerPhone: flat.building?.owner?.phone || flat.owner?.phone,
      ownerEmail: flat.building?.owner?.email || flat.owner?.email,
      ownerRehotraID: flat.building?.owner?.rehotraID || flat.owner?.rehotraID,
      ownerProfilePhoto: flat.building?.owner?.profilePhoto || flat.owner?.profilePhoto || "",
      // Manager
      managerId: flat.manager?._id || flat.building?.managers?.[0]?._id || null,
      managerName: flat.manager?.fullName || flat.building?.managers?.[0]?.fullName || "",
      managerPhone: flat.manager?.phone || flat.building?.managers?.[0]?.phone || "",
      managerEmail: flat.manager?.email || flat.building?.managers?.[0]?.email || "",
      managerRehotraID: flat.manager?.rehotraID || flat.building?.managers?.[0]?.rehotraID || "",
      managerProfilePhoto: flat.manager?.profilePhoto || flat.building?.managers?.[0]?.profilePhoto || "",
    }));

    return res.status(200).json(
      ApiResponse.success(formattedFlats, formattedFlats.length ? "All tolet flats fetched successfully" : "No tolet flats found", {
        page: currentPage,
        limit: perPage,
        total,
        totalPages,
        sortBy: validSortFields.includes(sortBy) ? sortBy : "toletSince",
        sortOrder
      })
    );
  } catch (error) {
    console.error("❌ Error fetching tolet flats for tenant:", error);
    return res.status(500).json(ApiResponse.error("Failed to fetch tolet flats", error.message));
  }
});

/**
 * @desc    Get complete to-let flat details by flatId for Tenant
 * @route   GET /api/flat/tolet/details/:flatId
 * @access  Tenant
 */
const getToletFlatDetailsForTenant = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { flatId } = req.params;

    // Allow any authenticated user to access
    if (!user) {
      return res
        .status(401)
        .json(ApiResponse.error("Unauthorized. Please login to view flat details."));
    }

    // Validate flatId
    if (!flatId || !mongoose.Types.ObjectId.isValid(flatId)) {
      return res.status(400).json(ApiResponse.error("Invalid flat ID"));
    }

    // Fetch flat with complete details
    const flat = await Flat.findById(flatId)
      .populate({
        path: "building",
        select: "buildingName buildingImage buildingAddress buildingCity buildingState buildingPinCode buildingLocation buildingLocationImage buildingOwnerName phoneNumber amenities electricity water propertyDirection numberOfFloors totalFlats occupiedFlats vacantFlats createdAt updatedAt owner managers",
        populate: [
          {
            path: "owner",
            select: "fullName phone email rehotraID profilePhoto address"
          },
          {
            path: "managers",
            select: "fullName phone email rehotraID profilePhoto address"
          }
        ]
      })
      .populate("owner", "fullName phone email rehotraID profilePhoto address")
      .populate("manager", "fullName phone email rehotraID profilePhoto address")
      .lean();

    if (!flat) {
      return res.status(404).json(ApiResponse.error("Flat not found"));
    }

    // Check if flat is available for to-let
    if (!flat.isAvailable || !flat.tolet) {
      return res.status(400).json(ApiResponse.error("This flat is not available for to-let"));
    }

    // Format response with complete details
    const response = {
      // ===== FLAT DETAILS =====
      flat: {
        flatId: flat._id,
        flatNumber: flat.flatNumber,
        flatType: flat.flatType,
        floorNumber: flat.floorNumber,
        floorLabel: flat.floorLabel,
        areaInSqFt: flat.areaInSqFt,
        rent: flat.rent,
        leaseAmount: flat.leaseAmount || 0,
        leaseMaintenanceAmount: flat.leaseMaintenanceAmount || 0,
        usageType: flat.usageType || "Rent",
        isLease: flat.usageType === "Lease",
        securityDeposit: flat.securityDeposit,
        maintenanceCharges: flat.maintenanceCharges || 0,
        totalMonthlyAmount: flat.usageType === "Lease"
          ? (flat.leaseMaintenanceAmount || 0)
          : (flat.rent || 0) + (flat.maintenanceCharges || 0),
        rentNegotiable: flat.rentNegotiable || false,
        membersAllowed: flat.membersAllowed || 1,
        isAvailable: flat.isAvailable,
        tolet: flat.tolet,
        toletSince: flat.toletSince,
        hasVacancy: flat.hasVacancy || false,
        flatImages: flat.flatImage || [],
        layoutDetails: flat.layoutDetails || null,
        preferences: flat.preferences || {},
        electricity: flat.electricity || {},
        water: flat.water || {},
        // Appliances & Amenities
        appliances: flat.appliances || {},
        electronics: flat.electronnics || {},
        kitchenAppliances: flat.kitchenAppliances || {},
        entertainment: flat.entertainment || {},
        furnitureItems: flat.furnitureItems || {},
        decorations: flat.decorations || {},
        security: flat.security || {},
        other: flat.other || {},
        fitments: flat.fitments || {},
        createdAt: flat.createdAt,
        updatedAt: flat.updatedAt,
      },

      // ===== BUILDING DETAILS =====
      building: {
        buildingId: flat.building?._id,
        buildingName: flat.building?.buildingName,
        buildingOwnerName: flat.building?.buildingOwnerName || flat.building?.owner?.fullName || "",
        phoneNumber: flat.building?.phoneNumber,
        buildingImage: flat.building?.buildingImage || [],
        buildingAddress: flat.building?.buildingAddress,
        buildingCity: flat.building?.buildingCity,
        buildingState: flat.building?.buildingState,
        buildingPinCode: flat.building?.buildingPinCode,
        buildingLocation: flat.building?.buildingLocation || "",
        buildingLocationImage: flat.building?.buildingLocationImage || "",
        propertyDirection: flat.building?.propertyDirection || "",
        numberOfFloors: flat.building?.numberOfFloors || 0,
        totalFlats: flat.building?.totalFlats || 0,
        occupiedFlats: flat.building?.occupiedFlats || 0,
        vacantFlats: flat.building?.vacantFlats || 0,
        amenities: flat.building?.amenities || {},
        electricity: flat.building?.electricity || {},
        water: flat.building?.water || {},
      },

      // ===== OWNER DETAILS =====
      owner: {
        ownerId: flat.building?.owner?._id || flat.owner?._id || "",
        fullName: flat.building?.owner?.fullName || flat.owner?.fullName || "",
        phone: flat.building?.owner?.phone || flat.owner?.phone || "",
        email: flat.building?.owner?.email || flat.owner?.email || "",
        rehotraID: flat.building?.owner?.rehotraID || flat.owner?.rehotraID || "",
        profilePhoto: flat.building?.owner?.profilePhoto || flat.owner?.profilePhoto || "",
        address: flat.building?.owner?.address || flat.owner?.address || "",
      },

      // ===== MANAGER DETAILS =====
      manager: flat.manager ? {
        managerId: flat.manager._id,
        fullName: flat.manager.fullName || "",
        phone: flat.manager.phone || "",
        email: flat.manager.email || "",
        rehotraID: flat.manager.rehotraID || "",
        profilePhoto: flat.manager.profilePhoto || "",
        address: flat.manager.address || "",
      } : (flat.building?.managers?.length > 0 ? {
        managerId: flat.building.managers[0]._id,
        fullName: flat.building.managers[0].fullName || "",
        phone: flat.building.managers[0].phone || "",
        email: flat.building.managers[0].email || "",
        rehotraID: flat.building.managers[0].rehotraID || "",
        profilePhoto: flat.building.managers[0].profilePhoto || "",
        address: flat.building.managers[0].address || "",
      } : null),
    };

    return res.status(200).json(
      ApiResponse.success(
        response,
        "Flat details fetched successfully"
      )
    );
  } catch (error) {
    console.error("❌ Error fetching flat details for tenant:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch flat details", error.message));
  }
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
  getAllToletFlatsForTenant,
  getToletFlatDetailsForTenant, // ✅ NEW
  getFlatInventoryPublic,
};