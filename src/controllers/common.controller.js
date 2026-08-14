import mongoose from "mongoose";
import jwt from "jsonwebtoken";
import { asyncHandler } from "../utils/asyncHandler.js";
import { generateSMSOtp } from "../utils/sms/generateRandomCode.js";
import { sendOtpSMS } from "../utils/sms/smsProvider.js";
import { ApiError } from "../utils/ApiError.js";
import Otp from "../models/users/Otp.model.js";
import ApiResponse from "../utils/ApiResponse.js";
import { Owner } from "../models/users/Owner.model.js";
import { Manager } from "../models/users/Manager.model.js";
import { Tenant } from "../models/users/Tenant.model.js";
import { Rehotraid } from "../models/users/Rehotraid.model.js";
import { User } from "../models/users/User.model.js";
import { deleteObjectByUrl } from "../utils/Aws/deletObject.js";
import Service from "../models/Services.js";
import FlatModel from "../models/Flat.model.js";
import BuildingModel from "../models/Building.model.js";
import Rent from "../models/rent.model.js";
import FlatExpense from "../models/flatExpense.model.js";
import Assignment from "../models/Assignment.model.js";
import moment from "moment-timezone";
import { notifyNewTenantAdded, notifyAssignmentPending, notifyTenantAssignedDirectly } from "../services/notification.service.js";
import { authService } from "../services/auth.service.js";
import { makePeriod, getReportPeriod } from "./rent.controller.js";
import { BuildingSale } from "../models/PropertySale.model.js";
import { LeaseAgreement } from "../lease/LeaseAgreement.model.js";
import { LandSell } from "../models/landsell.model.js";
import { createOrGetRehotraIdByPhone, normalizePhone } from "../utils/rehotraId.util.js";



const sendOtp = asyncHandler(async (req, res) => {
  try {
    console.log('Raw request body:', req.body);
    console.log('Validated body:', req.validatedBody);

    const { phone, role } = req.validatedBody;
    console.log("Using validated data:", { phone, role });

    // Validate required fields
    if (!phone || !role) {
      return res.status(400).json(ApiResponse.error("Phone and role are required"));
    }

    // Normalize role and validate
    const normalizedRole = role.toString().trim();
    const validRoles = ["Owner", "Manager", "Tenant"];

    if (!validRoles.includes(normalizedRole)) {
      return res.status(400).json(ApiResponse.error(
        `Invalid role provided. Must be one of: ${validRoles.join(', ')}`
      ));
    }

    // Normalize phone number
    const normalizedPhone = phone.toString().trim();

    // Check if phone exists in the corresponding model based on role
    let userExists = false;

    if (normalizedRole === "Owner") {
      const owner = await Owner.findOne({ phone: normalizedPhone });
      userExists = !!owner;
    } else if (normalizedRole === "Manager") {
      const manager = await Manager.findOne({ phone: normalizedPhone });
      userExists = !!manager;
    } else if (normalizedRole === "Tenant") {
      const tenant = await Tenant.findOne({ phone: normalizedPhone });
      userExists = !!tenant;
    }

    // If phone doesn't exist in the corresponding model, don't send OTP
    if (!userExists) {
      return res.status(404).json(ApiResponse.error(
        `Phone number not found in ${normalizedRole} records. Please ensure you are registered as a ${normalizedRole}.`
      ));
    }

    // Generate and save OTP
    const otp = generateSMSOtp();
    console.log(`Generated OTP ${otp} for ${normalizedPhone} (role: ${normalizedRole})`);


    try {
      // 6️⃣ Send SMS via DLT provider (uses .env: SMS_API_KEY, SENDER_ID, TEMPLATE_ID, SMS_BASE_URL)
      await sendOtpSMS({ number: normalizedPhone, otp });

      // 7️⃣ Remove previous OTPs for this phone
      await Otp.deleteMany({ phone: normalizedPhone });
      // 8️⃣ Save OTP with expiry (5 minutes)
      await Otp.create({
        phone: normalizedPhone,
        otp,
        role: normalizedRole,
        expiresAt: new Date(Date.now() + 5 * 60 * 1000),
      });
    } catch (smsError) {
      console.error("SMS sending failed:", smsError);
      return res
        .status(500)
        .json(ApiResponse.error("Failed to send OTP SMS"));
    }

    return res.json(ApiResponse.success(
      { phone: normalizedPhone, role: normalizedRole },
      "OTP sent successfully"
    ));

  } catch (error) {
    console.error('Error in sendOtp:', error);
    return res.status(500).json(ApiResponse.error("Failed to send OTP"));
  }
});

const verifyOtp = asyncHandler(async (req, res) => {
  try {
    const { phone, otp, role } = req.validatedBody || req.body;

    const { data, message } = await authService.verifyOtp({
      phone,
      otp,
      role,
      FcmTokens: req.body?.FcmTokens,
      FcmToken: req.body?.FcmToken,
      deviceInfo: req.body?.deviceInfo || req.header("x-device-info") || "Unknown Device",
    });

    return res.json(ApiResponse.success(data, message));

  } catch (error) {
    if (error instanceof ApiError) {
      return res.status(error.statusCode || 400).json(ApiResponse.error(error.message));
    }

    console.error("❌ Error in verifyOtp:", error);
    return res.status(500).json(ApiResponse.error("Failed to verify OTP"));
  }
});

const createTenant = asyncHandler(async (req, res) => {
});

/**
 * Create or get Rehotra ID. Used by owner after registration (Flutter saves new ID to profile).
 * When existing Rehotra ID is found and logged-in owner has no rehotraID, we save it to their profile.
 */
const createRehotraid = asyncHandler(async (req, res) => {
  try {
    const { phone, role } = req.body;
    const normalizedPhone = normalizePhone(phone);
    const user = req.user;

    if (!user) {
      return res
        .status(401)
        .json(ApiResponse.error("Unauthorized. Please log in first."));
    }

    const allowedCreators = ["Owner", "Manager", "Tenant"];
    if (!allowedCreators.includes(user.role)) {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. Only owners or managers can create Rehotra IDs."));
    }

    if (!normalizedPhone || !role) {
      return res
        .status(400)
        .json(ApiResponse.error("Phone number and role are required."));
    }

    const normalizedRole = role.toLowerCase();
    const roleMap = {
      owner: "Owner",
      manager: "Manager",
      tenant: "Tenant",
    };
    const mappedRole = roleMap[normalizedRole];
    if (!mappedRole) {
      return res.status(400).json(ApiResponse.error("Invalid role."));
    }

    const existingRehotra = await Rehotraid.findOne({
      phonenumber: normalizedPhone,
      role: mappedRole,
    }).lean();

    if (existingRehotra) {
      // Existing ID: if logged-in owner has no rehotraID, save this one to their profile
      if (mappedRole === "Owner" && user.role === "Owner" && user._id) {
        const ownerDoc = await Owner.findById(user._id).select("rehotraID").lean();
        if (ownerDoc && !ownerDoc.rehotraID) {
          await Owner.findByIdAndUpdate(user._id, { rehotraID: existingRehotra.rehotraidId });
        }
      }
      return res
        .status(200)
        .json(ApiResponse.success(
          { ...existingRehotra, isPhoneUsed: true },
          "Existing Rehotra ID already exists for this phone number & role."
        ));
    }

    const rehotraidId = await createOrGetRehotraIdByPhone({
      RehotraidModel: Rehotraid,
      phone: normalizedPhone,
      role: mappedRole,
      roleSuffix: `R${mappedRole[0]}`,
    });

    const newRehotraid = await Rehotraid.findOne({
      phonenumber: normalizedPhone,
      role: mappedRole,
    }).lean();

    const responseData = {
      ...(newRehotraid || {}),
      rehotraidId,
      isPhoneUsed: false,
    };

    return res
      .status(201)
      .json(ApiResponse.success(responseData, "New Rehotra ID created successfully"));
  } catch (error) {
    console.error("❌ Error creating Rehotra ID:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Server error while creating Rehotra ID"));
  }
});

const verifyRehotraid = asyncHandler(async (req, res) => {
  try {
    const { rehotraID } = req.validatedBody || req.body;

    // Accept both FcmToken and FcmTokens for Manager/Tenant login
    const incomingFcmToken =
      req.body.FcmTokens ||
      req.body.FcmToken ||
      "";

    if (!rehotraID) {
      return res.status(400).json(ApiResponse.error("Rehotra ID is required"));
    }

    // Find Rehotra ID record
    const rehotraRecord = await Rehotraid.findOne({
      rehotraidId: rehotraID.trim()
    });

    if (!rehotraRecord) {
      return res.status(404).json(ApiResponse.error("Invalid Rehotra ID. Please check and try again."));
    }

    const normalizedRole = rehotraRecord.role.toLowerCase();

    if (!["manager", "tenant"].includes(normalizedRole)) {
      return res.status(403).json(ApiResponse.error("Rehotra ID verification is only for manager or tenant"));
    }

    // Get user model
    const UserModel = normalizedRole === "manager" ? Manager : Tenant;

    let userQuery = UserModel.findOne({
      rehotraID: rehotraID.trim()
    }).select("-refreshToken -__v");

    if (normalizedRole === "manager") {
      userQuery = userQuery
        .populate({
          path: "owner",
          select: "_id fullName",
        })
        .populate({
          path: "assignedProperties.building",
          select: "_id buildingName floors",
        })
        .populate({
          path: "assignedProperties.flats",
          select: "_id flatNumber floorNumber floorLabel building",
        });
    } else if (normalizedRole === "tenant") {
      // Populate flat details including rental agreement for tenant
      userQuery = userQuery
        .populate({
          path: "owner",
          select: "_id fullName phone email profilePhoto",
        })
        .populate({
          path: "manager",
          select: "_id fullName phone email profilePhoto",
        })
        .populate({
          path: "building",
          select: "_id buildingName buildingAddress buildingCity buildingState buildingPinCode buildingImage amenities propertyDirection",
        })
        .populate({
          path: "flat",
          select: "_id flatNumber flatType floorNumber floorLabel areaInSqFt rent securityDeposit maintenanceCharges isAvailable appliances electronics kitchenAppliances entertainment furnitureItems decorations security other preferences electricity water",
        });
    }

    const user = await userQuery;

    if (!user) {
      return res.status(404).json(ApiResponse.error(`${normalizedRole} record not found for this Rehotra ID`));
    }

    // ✅ BLOCK CHECK
    if (user.isBlocked === true) {
      return res
        .status(403)
        .json(ApiResponse.error("Your account is blocked. Please contact the admin."));
    }

    // ============================================
    //        🔥 SINGLE DEVICE: Replace All FCM Tokens (Manager/Tenant)
    // ============================================
    if (incomingFcmToken && incomingFcmToken.trim() !== "") {
      const tokenToAdd = incomingFcmToken.trim();

      // ✅ Clear all existing FCM tokens and keep only the new one
      user.FcmTokens = [tokenToAdd];
      console.log(`✅ FCM Token replaced (single device) for ${normalizedRole}:`, tokenToAdd);
    } else {
      // No new token received - clear all existing tokens
      user.FcmTokens = [];
      console.log(`⚠️ No FCM token received for ${normalizedRole}. Cleared all existing tokens.`);
    }

    // �🔄 Refresh quick stats for managers so counts are accurate
    if (normalizedRole === "manager" && typeof user.updateManagerStats === "function") {
      try {
        await user.updateManagerStats();
      } catch (statsError) {
        console.error("⚠️ Failed to refresh manager stats:", statsError);
      }
    }

    // Generate tokens only if NOT blocked
    const accessToken = user.generateAccessToken();
    const refreshToken = user.generateRefreshToken();

    // Get device info from request (can be sent from mobile app)
    const deviceInfo = req.body?.deviceInfo || req.header("x-device-info") || "Unknown Device";

    // Single device login - clear all existing tokens and set only the new one
    // This automatically logs out any previous device
    user.refreshTokens = [{
      token: refreshToken,
      deviceInfo: deviceInfo,
      createdAt: new Date()
    }];

    await user.save();

    const cleanUser = user.toObject({ virtuals: true });
    delete cleanUser.refreshTokens;

    cleanUser.profilePhoto = cleanUser.profilePhoto || "";
    cleanUser.lastLogin = cleanUser.lastLogin || "";

    const responseData = {
      [normalizedRole]: cleanUser,
      accessToken,
      refreshToken,
    };

    if (normalizedRole === "manager") {
      const managerResponsibilities = { ...(cleanUser.responsibilities || {}) };
      delete cleanUser.responsibilities;
      if (cleanUser.owner && typeof cleanUser.owner === "object") {
        cleanUser.ownerId = cleanUser.owner._id || "";
        cleanUser.ownerName = cleanUser.owner.fullName || "";
        delete cleanUser.owner;
      }
      if (cleanUser.assignedProperties) {
        delete cleanUser.assignedProperties;
      }

      const safe = (val, fallback = "") => (val === null || val === undefined ? fallback : val);

      const ownerInfo = user.owner
        ? {
          ownerId: user.owner._id,
          ownerName: safe(user.owner.fullName),
        }
        : {
          ownerId: "",
          ownerName: "",
        };

      const uniqueBuildingIds = new Set();
      const uniqueFlatIds = new Set();

      const buildingSummaries = (user.assignedProperties || []).map((prop) => {
        const building = prop.building || {};
        const floorsMeta = Array.isArray(building.floors) ? building.floors : [];

        const floorsMap = {};

        (prop.flats || []).forEach((flatDoc) => {
          const floorNumber = flatDoc.floorNumber ?? 0;
          const floorLabel = flatDoc.floorLabel || floorsMeta.find((f) => f.floorNumber === floorNumber)?.floorLabel || `Floor ${floorNumber}`;
          const floorId = floorsMeta.find((f) => f.floorNumber === floorNumber)?._id || "";

          if (!floorsMap[floorNumber]) {
            floorsMap[floorNumber] = {
              floorId,
              floorNumber,
              floorLabel,
              flats: [],
            };
          }

          floorsMap[floorNumber].flats.push({
            flatId: flatDoc._id,
            flatNumber: safe(flatDoc.flatNumber),
          });

          if (flatDoc._id) {
            uniqueFlatIds.add(flatDoc._id.toString());
          }
        });

        if (building._id) {
          uniqueBuildingIds.add(building._id.toString());
        }

        return {
          buildingId: building._id || "",
          buildingName: safe(building.buildingName),
          responsibilities: managerResponsibilities,
          floors: Object.values(floorsMap).sort((a, b) => a.floorNumber - b.floorNumber),
        };
      });

      // Reflect real counts from current assignment snapshot
      cleanUser.buildingCount = uniqueBuildingIds.size || cleanUser.managedBuildings?.length || 0;
      cleanUser.flatCount = uniqueFlatIds.size || cleanUser.managedFlats?.length || 0;

      responseData.managerMeta = {
        owner: ownerInfo,
        assignedBuildings: buildingSummaries,
      };
    }

    // Add tenant meta with flat details and rental agreement
    if (normalizedRole === "tenant") {
      const safe = (val, fallback = "") => (val === null || val === undefined ? fallback : val);

      const flatDetails = user.flat ? {
        flatId: user.flat._id || "",
        flatNumber: safe(user.flat.flatNumber),
        flatType: safe(user.flat.flatType),
        floorNumber: user.flat.floorNumber ?? 0,
        floorLabel: safe(user.flat.floorLabel),
        areaInSqFt: user.flat.areaInSqFt || 0,
        rent: user.flat.rent || 0,
        securityDeposit: user.flat.securityDeposit || 0,
        maintenanceCharges: user.flat.maintenanceCharges || 0,
        isAvailable: user.flat.isAvailable ?? true,
        appliances: user.flat.appliances || {},
        electronics: user.flat.electronics || {},
        kitchenAppliances: user.flat.kitchenAppliances || {},
        entertainment: user.flat.entertainment || {},
        furnitureItems: user.flat.furnitureItems || {},
        decorations: user.flat.decorations || {},
        security: user.flat.security || {},
        other: user.flat.other || {},
        fitments: user.flat.fitments || {},
        parking: user.flat.parking || {},
        preferences: user.flat.preferences || {},
        electricity: user.flat.electricity || {},
        water: user.flat.water || {},
      } : null;

      const buildingDetails = user.building ? {
        buildingId: user.building._id || "",
        buildingName: safe(user.building.buildingName),
        buildingAddress: safe(user.building.buildingAddress),
        buildingCity: safe(user.building.buildingCity),
        buildingState: safe(user.building.buildingState),
        buildingPinCode: safe(user.building.buildingPinCode),
        buildingImage: user.building.buildingImage || [],
        amenities: user.building.amenities || {},
      } : null;

      const ownerDetails = user.owner ? {
        ownerId: user.owner._id || "",
        fullName: safe(user.owner.fullName),
        phone: safe(user.owner.phone),
        email: safe(user.owner.email),
        profilePhoto: safe(user.owner.profilePhoto),
      } : null;

      const managerDetails = user.manager ? {
        managerId: user.manager._id || "",
        fullName: safe(user.manager.fullName),
        phone: safe(user.manager.phone),
        email: safe(user.manager.email),
        profilePhoto: safe(user.manager.profilePhoto),
      } : null;

      // Rental agreement and conditions from tenant document
      const rentalDetails = {
        rentAmount: cleanUser.rentAmount || 0,
        rentDueDay: cleanUser.rentDueDay || 5,
        rentStatus: safe(cleanUser.rentStatus),
        leaseStart: cleanUser.leaseStart || null,
        leaseEnd: cleanUser.leaseEnd || null,
        securityDeposit: cleanUser.securityDeposit || {},
        conditions: cleanUser.conditions || {},
        parking: cleanUser.parking || {},
        petsAllowed: cleanUser.petsAllowed || false,
        foodPreference: safe(cleanUser.foodPreference),
        totalMembers: cleanUser.totalMembers || 1,
      };

      responseData.tenantMeta = {
        flat: flatDetails,
        building: buildingDetails,
        owner: ownerDetails,
        manager: managerDetails,
        rentalDetails: rentalDetails,
      };
    }

    return res.json(
      ApiResponse.success(
        responseData,
        `Rehotra ID verified successfully. Welcome, ${cleanUser.fullName}!`
      )
    );
  } catch (error) {
    console.error("❌ Error in verifyRehotraid:", error);
    console.error("❌ Error Stack:", error.stack);
    return res.status(500).json(ApiResponse.error("Failed to verify Rehotra ID", error.message));
  }
});

const refreshAccessToken = asyncHandler(async (req, res) => {
  try {
    // Get refresh token from body, cookies, or header
    const incomingRefreshToken =
      req.body?.refreshToken ||
      req.cookies?.refreshToken ||
      req.header("x-refresh-token");

    if (!incomingRefreshToken) {
      return res.status(401).json(
        ApiResponse.error("Refresh token is required")
      );
    }

    // Verify refresh token
    let decoded;
    try {
      decoded = jwt.verify(incomingRefreshToken, process.env.REFRESH_TOKEN_SECRET);
    } catch (err) {
      console.error("❌ Refresh token verification failed:", err.message);
      return res.status(403).json({
        ...ApiResponse.error("Invalid or expired refresh token. Please login again."),
        statusCode: 403
      });
    }

    const { _id } = decoded;

    if (!_id) {
      return res.status(401).json(
        ApiResponse.error("Invalid refresh token payload")
      );
    }

    // Find user by ID (check all user types)
    let user = await Owner.findById(_id);
    if (!user) user = await Manager.findById(_id);
    if (!user) user = await Tenant.findById(_id);

    if (!user) {
      return res.status(401).json(
        ApiResponse.error("User not found. Please login again.")
      );
    }

    // Find the refresh token in the array
    if (!user.refreshTokens) user.refreshTokens = [];
    const tokenIndex = user.refreshTokens.findIndex(
      (t) => t.token === incomingRefreshToken
    );

    if (tokenIndex === -1) {
      return res.status(403).json({
        ...ApiResponse.error("Refresh token not found. Please login again."),
        statusCode: 403
      });
    }

    // Check if user is blocked
    if (user.isBlocked === true) {
      return res.status(403).json(
        ApiResponse.error("Your account is blocked. Please contact the admin.")
      );
    }

    // Generate new tokens
    const newAccessToken = user.generateAccessToken();
    const newRefreshToken = user.generateRefreshToken();

    // Get device info (keep from old token or get new)
    const deviceInfo = user.refreshTokens[tokenIndex].deviceInfo ||
      req.body?.deviceInfo ||
      req.header("x-device-info") ||
      "Unknown Device";

    // Single device login - replace all tokens with new one (token rotation)
    // This ensures only the current device stays logged in
    user.refreshTokens = [{
      token: newRefreshToken,
      deviceInfo: deviceInfo,
      createdAt: new Date()
    }];

    await user.save();

    console.log(`✅ Access token refreshed for ${user.role}: ${user.phone}`);

    return res.status(200).json(
      ApiResponse.success(
        {
          accessToken: newAccessToken,
          refreshToken: newRefreshToken,
        },
        "Access token refreshed successfully"
      )
    );
  } catch (error) {
    console.error("❌ Error in refreshAccessToken:", error);
    return res.status(500).json(
      ApiResponse.error("Failed to refresh access token", error.message)
    );
  }
});

const getFlatsByBuilding = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { buildingId } = req.params;

    if (!buildingId) {
      return res.status(400).json(ApiResponse.error("Building ID is required."));
    }

    const building = await BuildingModel.findOne({
      _id: buildingId,
      owner: user._id,
    });

    if (!building) {
      return res
        .status(404)
        .json(ApiResponse.error("Building not found or not owned by you."));
    }

    const flats = await FlatModel.find({ building: buildingId })
      .select(
        "_id flatNumber floorNumber floorLabel isAvailable rent securityDeposit rentNegotiable maintenanceCharges membersAllowed"
      )
      .sort({ floorNumber: 1, flatNumber: 1 });

    if (flats.length === 0) {
      return res.status(200).json(
        ApiResponse.success({}, "No flats found in this building", null)
      );
    }

    // Group flats by floor
    const grouped = flats.reduce((acc, flat) => {
      const floorKey = flat.floorLabel || `Floor ${flat.floorNumber}`;
      if (!acc[floorKey]) acc[floorKey] = [];
      acc[floorKey].push(flat);
      return acc;
    }, {});

    return res.status(200).json(
      ApiResponse.success(grouped, "Flats fetched successfully", null)
    );

  } catch (error) {
    console.error("❌ Error fetching flats:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch flats", error.message));
  }
});

const getTenantById = asyncHandler(async (req, res) => {
  try {
    const { id: tenantId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(tenantId)) {
      return res.status(400).json(ApiResponse.error("Invalid tenant ID"));
    }

    const tenant = await Tenant.findById(tenantId)
      .populate("owner", "_id fullName phone")
      .populate("manager", "_id fullName phone")
      .populate("building", "buildingName address city state pinCode")
      .populate("flat", "flatNumber floorNumber floorLabel flatType areaInSqFt rent securityDeposit")
      .populate("rentHistory");

    if (!tenant) {
      return res.status(404).json(ApiResponse.error("Tenant not found"));
    }

    /* ============================================================
       🧠 Family Details Check Logic
    ============================================================ */
    let familyDetailsProvided = false;

    if (Array.isArray(tenant.familyDetails) && tenant.familyDetails.length > 0) {
      // Both Bachelor and Family tenants can have family members
      familyDetailsProvided = tenant.familyDetails.every((member) => member.name && member.relation);
    } else if (tenant.maritalStatus === "Family") {
      // Family tenants MUST provide details
      familyDetailsProvided = false;
    } else {
      // Bachelor without family members - no requirement
      familyDetailsProvided = true;
    }

    // 🛠️ FIX 1: Recalculate Total Members for all tenants
    const familyCount = Array.isArray(tenant.familyDetails) ? tenant.familyDetails.length : 0;
    tenant.totalMembers = familyCount + 1; // +1 for the tenant themselves

    // 🛠️ FIX 2: Reset Rent/Security details if Unassigned
    if (!tenant.isActiveTenant) {
      tenant.rentAmount = 0;
      tenant.rentDueDay = 0; // or null/default
      tenant.leaseStart = null;
      tenant.leaseEnd = null;
      tenant.rentStatus = null;
      tenant.flat = null; // Ensure flat reference is cleared if unassigned
      tenant.building = null;
      tenant.owner = tenant.createdBy ? { _id: tenant.createdBy, role: tenant.createdByRole } : null; // Fallback to creator if owner link is cut

      // Clear security deposit for unassigned
      tenant.securityDeposit = {
        totalDeposit: 0,
        paidDeposit: 0,
        remainingDeposit: 0,
        paymentStatus: "Inactive", // ✅ Changed from "Pending" to "Inactive"
        payments: []
      };
    }

    const responseData = {
      tenant,
      familyDetailsProvided,
    };

    return res
      .status(200)
      .json(ApiResponse.success(responseData, "Tenant details fetched successfully"));
  } catch (error) {
    console.error("❌ Error fetching tenant:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch tenant details", error.message));
  }
});

const assignTenant = asyncHandler(async (req, res) => {
  try {
    const user = req.user; // owner or manager
    const { buildingId, flatId, tenantId, rentAmount, leaseEnd, conditions, parking, securityDeposit, maintenanceCharges } = req.body;

    // Get agreement file URL from S3 upload middleware (if uploaded)
    const agreementUrl = req.s3Uploads?.agreement?.url || null;

    if (!buildingId || !flatId || !tenantId || !rentAmount) {
      return res.status(400).json(ApiResponse.error("Required fields missing."));
    }

    // 🧩 Check building and flat
    const building = await BuildingModel.findById(buildingId);
    const flat = await FlatModel.findById(flatId);

    if (!building || !flat) {
      return res.status(404).json(ApiResponse.error("Building or Flat not found."));
    }

    // 🧩 Check permission
    if (user.role === "Manager") {
      const manager = await Manager.findById(user._id);
      if (!manager.responsibilities?.tenantAssign) {
        return res.status(403).json(ApiResponse.error("Access denied: tenant assignment not allowed for this manager."));
      }
    }

    // 🧩 Prepare tenant record
    const tenant = await Tenant.findById(tenantId);
    if (!tenant) return res.status(404).json(ApiResponse.error("Tenant not found."));
    if (!tenant.maritalStatus) {
      return res.status(400).json(ApiResponse.error("Tenant maritalStatus is required (Bachelor or Family) before assignment."));
    }

    // Family details validation (for both Bachelor and Family tenants)
    if (tenant.familyDetails && tenant.familyDetails.length > 0) {
      const expectedTotalMembers = 1 + tenant.familyDetails.length;
      if (tenant.totalMembers && tenant.totalMembers !== expectedTotalMembers) {
        return res.status(400).json(ApiResponse.error(`Total members mismatch. Tenant has ${tenant.familyDetails.length} family members, expected total: ${expectedTotalMembers}, but got: ${tenant.totalMembers}`));
      }
    } else if (tenant.maritalStatus === "Family") {
      return res.status(400).json(ApiResponse.error("Family details are required for Family tenants before assignment."));
    }

    // ==============================
    // 🕉️ Religion Validation logic
    // ==============================
    const religionPrefs = flat.preferences?.religion || {};
    // Check if ANY religion restriction exists (i.e. at least one specific religion is set to true)
    const isReligionRestricted = Object.values(religionPrefs).some(val => val === true);

    if (isReligionRestricted) {
      if (!tenant.religion) {
        return res.status(400).json(ApiResponse.error("Tenant religion must be specified because this flat has religious restrictions."));
      }

      const tenantReligion = tenant.religion.toLowerCase();
      // Check if the tenant's religion is allowed
      // Note: flat prefs keys are lowercase (hindu, muslim...)
      // tenant.religion values are Title Case (Hindu, Muslim...) -> converted to lower for match
      if (!religionPrefs[tenantReligion]) {
        return res.status(400).json(ApiResponse.error(`This flat does not allow tenants of religion: ${tenant.religion}. Allowed religions only.`));
      }
    }

    // ==============================
    // 💰 Handle Rent Negotiation & Maintenance Charges
    // ==============================
    console.log("Assign Tenant Body:", JSON.stringify(req.body, null, 2));
    console.log("Flat Rent Negotiable:", flat.rentNegotiable);

    let finalRentAmount = rentAmount;
    let finalSecurityDeposit = flat.securityDeposit;
    let finalMaintenanceCharges = flat.maintenanceCharges;

    // Allow maintenance charges customization during assignment regardless of rentNegotiable setting
    if (maintenanceCharges !== undefined && maintenanceCharges !== null) {
      finalMaintenanceCharges = Number(maintenanceCharges);
      flat.maintenanceCharges = finalMaintenanceCharges;
    }

    if (flat.rentNegotiable) {
      console.log("Negotiation Active. Inputs:", { rentAmount, securityDeposit, maintenanceCharges });
      // When negotiable, allow custom values for rent and security deposit
      finalRentAmount = Number(rentAmount);
      flat.rent = finalRentAmount;

      // Allow security deposit negotiation if provided
      if (securityDeposit !== undefined && securityDeposit !== null) {
        finalSecurityDeposit = Number(securityDeposit);
        flat.securityDeposit = finalSecurityDeposit;
      }
    } else {
      // When not negotiable, use flat's fixed values for rent and security deposit
      finalRentAmount = flat.rent;
      finalSecurityDeposit = flat.securityDeposit;
    }

    // ==============================
    // 👥 Bachelor-sharing logic
    // ==============================
    const prefs = flat.preferences || {};
    const allowsBachelorShare = prefs?.maritalStatus?.Bachelor === true;
    const allowsFamily = prefs?.maritalStatus?.Family === true;

    // const enforceMaritalRules = allowsBachelorShare || allowsFamily;

    // if (enforceMaritalRules) {
    //   if (tenant.maritalStatus === "Bachelor" && !allowsBachelorShare) {
    //     return res.status(400).json(ApiResponse.error("Bachelors are not allowed for this flat as per preferences."));
    //   }
    //   if (tenant.maritalStatus === "Family" && !allowsFamily) {
    //     return res.status(400).json(ApiResponse.error("Family tenants are not allowed for this flat as per preferences."));
    //   }
    // }

    const activeTenants = await Tenant.find({ flat: flatId, isActiveTenant: true }).select("maritalStatus totalMembers");
    const currentMembers = activeTenants.reduce((sum, t) => sum + (Number(t.totalMembers) || 1), 0);
    let incomingMembers = Number(conditions?.totalMembers) || 1;
    // 🛠️ FIX: Use actual family size for BOTH Bachelor and Family tenants
    if (Array.isArray(tenant.familyDetails) && tenant.familyDetails.length > 0) {
      incomingMembers = tenant.familyDetails.length + 1;
    }
    const newTotalMembers = currentMembers + incomingMembers;

    if (activeTenants.length > 0) {
      if (!allowsBachelorShare) {
        return res.status(400).json(ApiResponse.error("This flat is already occupied and does not allow bachelor sharing."));
      }

      const hasFamilyOccupant = activeTenants.some((t) => t.maritalStatus === "Family");
      if (hasFamilyOccupant) {
        return res.status(400).json(ApiResponse.error("This flat is occupied by a family. Additional tenants are not allowed."));
      }

      if (tenant.maritalStatus !== "Bachelor") {
        return res.status(400).json(ApiResponse.error("Only Bachelor tenants can be assigned to a shared flat."));
      }
    } else {
      // Empty flat - allow any valid assignment
      // Check member capacity for any tenant with family members
      if (incomingMembers > flat.membersAllowed) {
        return res.status(400).json(ApiResponse.error(`Members allowed exceeded. Capacity: ${flat.membersAllowed}, requested: ${incomingMembers}`));
      }
      // ✅ FIX: Single bachelor can always be assigned to an empty flat
      // The allowsBachelorShare preference is ONLY for allowing MULTIPLE bachelors to share
      // It should NOT block a single bachelor from being the first/only tenant
    }

    if (newTotalMembers > flat.membersAllowed) {
      return res.status(400).json(ApiResponse.error(`Members allowed exceeded. Capacity: ${flat.membersAllowed}, current: ${currentMembers}, incoming: ${incomingMembers}`));
    }

    // Assign tenant - handle owner transfer if different owner
    // const { Owner } = await import("../models/users/Owner.model.js");

    // If tenant was previously owned by a different owner, remove from their array
    // if (tenant.owner && tenant.owner.toString() !== flat.owner.toString()) {
    //   await Owner.findByIdAndUpdate(tenant.owner, {
    //     $pull: { tenants: tenant._id }
    //   });
    // }

    // Add to new owner's tenants array
    // await Owner.findByIdAndUpdate(flat.owner, {
    //   $addToSet: { tenants: tenant._id }
    // });

    // ==============================
    // 🆕 Create Assignment Record directly as "Active" (Source of Truth)
    // ==============================
    const paymentMode = conditions?.paymentMode || "Postpaid";
    const paidDateForEveryMonth = conditions?.paidDateForEveryMonth || 5;

    const depositTotal = finalSecurityDeposit || 0;
    const depositPaid = Number(conditions?.securityDepositPaid) || 0;
    const depositRemaining = Math.max(0, depositTotal - depositPaid);
    let depositStatus = "Pending";
    if (depositPaid >= depositTotal) depositStatus = "Paid";
    else if (depositPaid > 0) depositStatus = "Partially Paid";

    const rentStartDateForDueDay = conditions?.rentStartDate ? new Date(conditions.rentStartDate) : new Date();

    const assignment = await Assignment.create({
      tenant: tenant._id,
      flat: flatId,
      building: buildingId,
      owner: flat.owner,
      manager: flat.manager || null,
      createdBy: user._id,
      createdByRole: user.role,
      tenantType: "Primary",
      status: "Active",  // 🆕 Direct active
      rentAmount: finalRentAmount,
      leaseStart: conditions?.rentStartDate || new Date(),
      leaseEnd: conditions?.leaseEnd || leaseEnd || null,
      rentDueDay: conditions?.rentDueDay || rentStartDateForDueDay.getDate(),
      securityDeposit: {
        totalDeposit: depositTotal,
        paidDeposit: depositPaid,
        remainingDeposit: depositRemaining,
        paymentStatus: depositStatus,
        payments: [],
      },
      parking: {
        car: parking?.car || null,
        bike: parking?.bike || null,
        auto: parking?.auto || null,
      },
      totalMembers: incomingMembers,
      petsAllowed: conditions?.petsAllowed || false,
      foodPreference: conditions?.foodPreference || "No Preference",
      rentStatus: "Pending",
      conditions: {
        rentIncreaseAfterMonths: conditions?.rentIncreaseAfterMonths || 12,
        rentIncreaseType: conditions?.rentIncreaseType || "Percent",
        rentIncreaseValue: conditions?.rentIncreaseValue || 0,
        paymentMode,
        paidDateForEveryMonth,
        securityDepositAmount: finalSecurityDeposit,
        securityDepositDate: conditions?.securityDepositDate || null,
        moveInDate: conditions?.moveInDate || new Date(),
        rentStartDate: conditions?.rentStartDate || new Date(),
        leaseType: conditions?.leaseType || "Until Tenant Leaves",
        lastIncreaseDate: null,
        agreement: agreementUrl ?? null,
        maintenanceCharges: finalMaintenanceCharges || 0,
        lateFee: {
          enabled: conditions?.lateFee?.enabled || false,
          frequency: conditions?.lateFee?.frequency || "Weekly",
          type: conditions?.lateFee?.type || "Flat",
          value: Number(conditions?.lateFee?.value) || 0,
        },
      },
      rentIncreaseHistory: [],
      rentHistory: [],
    });

    // ==============================
    // 🔒 Lock Flat and Set Active Tenant
    // ==============================
    flat.isAvailable = false;
    if (tenant.maritalStatus === "Bachelor" && flat.membersAllowed > 1) {
      flat.hasVacancy = newTotalMembers < flat.membersAllowed;
    } else {
      flat.hasVacancy = false;
    }
    flat.tolet = false;
    flat.flatImage = [];
    flat.toletSince = null;
    flat.tenant = tenant._id; // Set tenant reference immediately
    await flat.save();

    await building.updateFlatStats();

    // ==============================
    // 🔄 Backward Compat: Update Tenant deprecated fields
    // ==============================
    tenant.building = buildingId;
    tenant.flat = flatId;
    // tenant.owner = flat.owner; // Keep original creator/owner as-is (do not switch)
    tenant.manager = flat.manager || null;
    tenant.rentAmount = finalRentAmount;
    tenant.leaseStart = conditions?.rentStartDate || new Date();
    tenant.leaseEnd = conditions?.leaseEnd || leaseEnd || null;
    tenant.rentDueDay = conditions?.rentDueDay || rentStartDateForDueDay.getDate();

    tenant.parking = {
      car: parking?.car || null,
      bike: parking?.bike || null,
      auto: parking?.auto || null
    };

    tenant.totalMembers = incomingMembers;
    tenant.petsAllowed = conditions?.petsAllowed || false;
    tenant.foodPreference = conditions?.foodPreference || "No Preference";

    tenant.conditions = {
      rentIncreaseAfterMonths: conditions?.rentIncreaseAfterMonths || 12,
      rentIncreaseType: conditions?.rentIncreaseType || "Percent",
      rentIncreaseValue: conditions?.rentIncreaseValue || 0,
      paymentMode,
      paidDateForEveryMonth,
      securityDepositAmount: finalSecurityDeposit,
      securityDepositDate: conditions?.securityDepositDate || null,
      moveInDate: conditions?.moveInDate || new Date(),
      rentStartDate: conditions?.rentStartDate || new Date(),
      leaseType: conditions?.leaseType || "Until Tenant Leaves",
      lastIncreaseDate: null,
      agreement: agreementUrl ?? null,
      maintenanceCharges: finalMaintenanceCharges || 0,
      lateFee: {
        enabled: conditions?.lateFee?.enabled || false,
        frequency: conditions?.lateFee?.frequency || "Weekly",
        type: conditions?.lateFee?.type || "Flat",
        value: Number(conditions?.lateFee?.value) || 0,
      },
    };

    tenant.securityDeposit = {
      totalDeposit: depositTotal,
      paidDeposit: depositPaid,
      remainingDeposit: depositRemaining,
      paymentStatus: depositStatus,
      payments: [],
    };

    tenant.isActiveTenant = true; // Directly active
    tenant.rentStatus = "Pending";
    await tenant.save();

    // ==============================
    // 📅 Auto-generate first rent record
    // ==============================
    const tempTenantForPeriod = {
      conditions: {
        rentStartDate: conditions?.rentStartDate || assignment.leaseStart || new Date(),
        paymentMode: paymentMode,
        paidDateForEveryMonth: paidDateForEveryMonth,
      },
      leaseStart: assignment.leaseStart || new Date(),
    };

    const rentStartDateForPeriod = conditions?.rentStartDate
      ? new Date(conditions.rentStartDate)
      : new Date();
    const firstPeriod = makePeriod(tempTenantForPeriod, rentStartDateForPeriod);

    const { reportMonth, reportYear } = getReportPeriod(paymentMode, firstPeriod.month, firstPeriod.year);

    const firstRent = await Rent.create({
      tenant: tenant._id,
      flat: flatId,
      building: buildingId,
      owner: flat.owner,
      manager: flat.manager || null,
      assignment: assignment._id,
      month: firstPeriod.month,
      year: firstPeriod.year,
      reportMonth,
      reportYear,
      rentStartDate: firstPeriod.rentStartDate,
      rentEndDate: firstPeriod.rentEndDate,
      rentDueDate: firstPeriod.rentDueDate,
      baseRent: assignment.rentAmount,
      maintenanceCharges: finalMaintenanceCharges || 0,
      previousBalance: 0,
      expenses: 0,
      totalPaid: 0,
      totalPayable: assignment.rentAmount + (finalMaintenanceCharges || 0),
      remainingBalance: assignment.rentAmount + (finalMaintenanceCharges || 0),
      paymentStatus: "Pending",
    });

    assignment.rentHistory.push(firstRent._id);
    await assignment.save();

    // 📱 Send notifications
    try {
      const ownerDoc = await Owner.findById(flat.owner).select("fullName").lean();
      await notifyTenantAssignedDirectly(tenant._id, {
        flatNumber: flat.flatNumber,
        buildingName: building.buildingName,
        ownerName: ownerDoc?.fullName || "Owner",
      });
      // Legacy notification to owner/manager
      await notifyNewTenantAdded(
        flat.owner,
        flat.manager || null,
        tenant.fullName || "Tenant",
        flat.flatNumber
      );
    } catch (notifyErr) {
      console.error("⚠️ Push notification failed (continuing):", notifyErr.message);
    }

    return res.status(200).json(
      ApiResponse.success(
        {
          tenantId: tenant._id,
          flatId: flat._id,
          buildingId: building._id,
          assignmentId: assignment._id,
          assignmentStatus: "Active",
          rentAmount: finalRentAmount,
          securityDeposit: finalSecurityDeposit,
          maintenanceCharges: finalMaintenanceCharges,
          rentNegotiated: flat.rentNegotiable,
          conditions,
          firstRent: {
            rentId: firstRent._id,
            month: firstRent.month,
            year: firstRent.year,
            dueDate: firstPeriod.rentDueDate,
            paymentMode,
          }
        },
        "Tenant assigned directly and assignment is now active.",
        null
      )
    );

  } catch (error) {
    console.error("❌ Error assigning tenant:", error);
    return res.status(500).json(ApiResponse.error("Failed to assign tenant", error.message));
  }
});

// Update assigned tenant details (Mid-Lease)
const updateAssignedTenant = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { assignmentId } = req.params;
    let { rentAmount, leaseEnd, conditions, parking } = req.body;

    // Form-data may send conditions as JSON string; parse if needed
    if (typeof conditions === "string") {
      try {
        conditions = JSON.parse(conditions);
      } catch {
        conditions = undefined;
      }
    }

    // Agreement: new file from S3 (upload), or use same field "agreement" to delete (form-data)
    const agreementUrl = req.s3Uploads?.agreement?.url || null;
    const agreementField = req.body.agreement;
    const agreementMeansDelete =
      agreementField === "delete" ||
      agreementField === "null" ||
      (typeof agreementField === "string" && agreementField.trim().toLowerCase() === "delete") ||
      agreementField === "";
    const deleteAgreement =
      agreementMeansDelete ||
      req.body.deleteAgreement === true ||
      req.body.deleteAgreement === "true" ||
      req.body.deleteAgreement === "1" ||
      req.body.deleteAgreement === "yes" ||
      conditions?.deleteAgreement === true ||
      conditions?.deleteAgreement === "true" ||
      conditions?.agreement === null;

    if (!assignmentId) {
      return res.status(400).json(ApiResponse.error("Assignment ID is required."));
    }

    // Fetch assignment
    const assignment = await Assignment.findById(assignmentId);
    if (!assignment) {
      return res.status(404).json(ApiResponse.error("Assignment not found"));
    }

    // Tenant must be assigned
    if (assignment.status !== "Active" && assignment.status !== "Pending Acceptance") {
      return res.status(400).json(ApiResponse.error("Assignment is not active."));
    }

    // Fetch tenant
    const tenant = await Tenant.findById(assignment.tenant);
    if (!tenant) {
      return res.status(404).json(ApiResponse.error("Tenant not found"));
    }

    // Fetch flat for permission check
    const flat = await FlatModel.findById(assignment.flat);
    if (!flat) {
      return res.status(404).json(ApiResponse.error("Flat not found"));
    }

    // Permission check for Owner
    if (user.role === "Owner") {
      if (flat.owner.toString() !== user._id.toString()) {
        return res.status(403).json(ApiResponse.error("Access denied. You do not own this flat."));
      }
    }

    // Permission check for Manager
    if (user.role === "Manager") {
      const manager = await Manager.findById(user._id);
      if (!manager.responsibilities?.tenantAssign) {
        return res.status(403).json(ApiResponse.error("Access denied. Tenant update permission missing."));
      }
      if (flat.manager?.toString() !== user._id.toString()) {
        return res.status(403).json(ApiResponse.error("Access denied. You are not assigned to this flat."));
      }
    }

    // Update assignment values
    if (rentAmount !== undefined) {
      assignment.rentAmount = Number(rentAmount);
      // Synchronize flat master rent if this is the primary tenant
      if (assignment.tenantType === "Primary") {
        flat.rent = assignment.rentAmount;
        await flat.save();
      }
    }

    if (leaseEnd !== undefined) assignment.leaseEnd = leaseEnd;
    if (parking) {
      assignment.parking = {
        car: parking.car !== undefined ? parking.car : assignment.parking?.car || null,
        bike: parking.bike !== undefined ? parking.bike : assignment.parking?.bike || null,
        auto: parking.auto !== undefined ? parking.auto : assignment.parking?.auto || null,
      };
    }

    // Agreement
    const resolveAgreement = () => {
      if (deleteAgreement) return null;
      if (agreementUrl) return agreementUrl;
      return assignment.conditions?.agreement ?? null;
    };

    if (conditions) {
      assignment.conditions = {
        rentIncreaseAfterMonths: conditions.rentIncreaseAfterMonths ?? assignment.conditions?.rentIncreaseAfterMonths,
        rentIncreaseType: conditions.rentIncreaseType ?? assignment.conditions?.rentIncreaseType,
        rentIncreaseValue: conditions.rentIncreaseValue ?? assignment.conditions?.rentIncreaseValue,
        paymentMode: conditions.paymentMode ?? assignment.conditions?.paymentMode,
        paidDateForEveryMonth: conditions.paidDateForEveryMonth ?? assignment.conditions?.paidDateForEveryMonth,
        securityDepositAmount: conditions.securityDepositAmount ?? assignment.conditions?.securityDepositAmount,
        securityDepositDate: conditions.securityDepositDate ?? assignment.conditions?.securityDepositDate,
        moveInDate: conditions.moveInDate ?? assignment.conditions?.moveInDate,
        rentStartDate: conditions.rentStartDate ?? assignment.conditions?.rentStartDate,
        leaseType: conditions.leaseType ?? assignment.conditions?.leaseType,
        lastIncreaseDate: conditions.lastIncreaseDate ?? assignment.conditions?.lastIncreaseDate,
        agreement: resolveAgreement(),
        lateFee: conditions.lateFee ? {
          enabled: conditions.lateFee.enabled ?? assignment.conditions?.lateFee?.enabled ?? false,
          frequency: conditions.lateFee.frequency ?? assignment.conditions?.lateFee?.frequency ?? "Weekly",
          type: conditions.lateFee.type ?? assignment.conditions?.lateFee?.type ?? "Flat",
          value: conditions.lateFee.value !== undefined ? Number(conditions.lateFee.value) : (assignment.conditions?.lateFee?.value || 0),
        } : assignment.conditions?.lateFee,
      };
    } else if (agreementUrl || deleteAgreement) {
      assignment.conditions = {
        ...(assignment.conditions || {}),
        agreement: resolveAgreement(),
      };
    }

    // Total members handling stays primarily on the assignment but bleeds backwards
    if (conditions?.totalMembers !== undefined) {
      assignment.totalMembers = Number(conditions.totalMembers);
      tenant.totalMembers = Number(conditions.totalMembers);
    }
    if (conditions?.petsAllowed !== undefined) tenant.petsAllowed = conditions.petsAllowed;
    if (conditions?.foodPreference !== undefined) tenant.foodPreference = conditions.foodPreference;
    if (conditions?.rentDueDay !== undefined) tenant.rentDueDay = conditions.rentDueDay;

    // Backward compat safety fallback: mirror onto tenant profile
    tenant.rentAmount = assignment.rentAmount;
    tenant.leaseEnd = assignment.leaseEnd;
    tenant.parking = assignment.parking;
    tenant.conditions = assignment.conditions;
    await tenant.save();
    await assignment.save();

    return res.status(200).json(
      ApiResponse.success(
        {
          assignmentId: assignment._id,
          tenantId: assignment.tenant,
          flatId: assignment.flat,
          buildingId: assignment.building,
          rentAmount: assignment.rentAmount,
          leaseEnd: assignment.leaseEnd,
          parking: assignment.parking,
          conditions: assignment.conditions,
        },
        "Tenant assignment updated successfully"
      )
    );

  } catch (error) {
    console.error("❌ Error updating assigned tenant:", error);
    return res.status(500).json(ApiResponse.error("Failed to update tenant assignment", error.message));
  }
});

const unassignTenant = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { assignmentId } = req.params;
    const { moveOutDate } = req.body; // Optional: custom move-out date

    if (!assignmentId) {
      return res.status(400).json(ApiResponse.error("Assignment ID is required."));
    }

    // ✅ Find active Assignment
    const activeAssignment = await Assignment.findById(assignmentId);
    if (!activeAssignment) {
      return res.status(404).json(ApiResponse.error("Active Assignment not found"));
    }
    if (activeAssignment.status !== "Active") {
      return res
        .status(400)
        .json(
          ApiResponse.error(
            `Assignment is already ${activeAssignment.status}. It can be unassigned only once when status is Active.`
          )
        );
    }

    // Fetch tenant
    const tenant = await Tenant.findById(activeAssignment.tenant);
    if (!tenant) {
      return res.status(404).json(ApiResponse.error("Tenant not found"));
    }

    // Fetch flat
    const flat = await FlatModel.findById(activeAssignment.flat);
    if (!flat) {
      return res.status(404).json(ApiResponse.error("Flat not found"));
    }

    // Fetch building
    const building = await BuildingModel.findById(tenant.building);


    // Determine user roles logic stays same
    if (user.role === "Owner") {
      if (flat.owner.toString() !== user._id.toString()) {
        return res.status(403).json(ApiResponse.error("Access denied. You do not own this flat."));
      }
    }

    if (user.role === "Manager") {
      const manager = await Manager.findById(user._id);

      if (!manager.responsibilities?.removeTenant) {
        return res.status(403).json(ApiResponse.error("Access denied. removeTenant permission missing."));
      }

      if (manager.owner.toString() !== flat.owner.toString()) {
        return res.status(403).json(ApiResponse.error("Access denied. You do not manage this flat."));
      }
    }

    const actualMoveOutDate = moveOutDate ? new Date(moveOutDate) : new Date();

    if (activeAssignment) {
      activeAssignment.status = "Completed";
      activeAssignment.conditions.moveOutDate = actualMoveOutDate;
      activeAssignment.leaseEnd = actualMoveOutDate;

      // Archive rent records linked to this assignment
      await Rent.updateMany(
        { assignment: activeAssignment._id, status: "Active" },
        { $set: { status: "Cancelled" } }
      );

      await activeAssignment.save();
      console.log(`📋 Assignment ${activeAssignment._id} marked as Completed`);
    }

    // ✅ Add tenant to previousTenants history before unassigning
    const tenantRentAmount = activeAssignment?.rentAmount || tenant.rentAmount || 0;

    const previousTenantRecord = {
      assignment: activeAssignment._id,
      tenant: tenant._id,
      moveInDate: activeAssignment?.conditions?.moveInDate || tenant.conditions?.moveInDate || tenant.leaseStart || tenant.createdAt,
      moveOutDate: actualMoveOutDate,
      rentAmount: tenantRentAmount,
      addedAt: new Date(),
    };
    const alreadyLoggedForAssignment = flat.previousTenants.some(
      (record) =>
        record.assignment &&
        record.assignment.toString() === activeAssignment._id.toString()
    );
    if (!alreadyLoggedForAssignment) {
      flat.previousTenants.push(previousTenantRecord);
    }

    console.log(`✅ Tenant ${tenant.fullName || tenant._id} added to previousTenants history for flat ${flat.flatNumber}`);

    // ✅ Backward compat: Clear tenant deprecated fields
    tenant.isActiveTenant = false;
    tenant.rentStatus = null;
    tenant.flat = null;
    tenant.building = null;
    // NOTE: Do NOT set tenant.owner = null - keep owner reference
    tenant.manager = null;
    tenant.totalMembers = 0;
    tenant.parking = {};
    tenant.conditions = {};
    tenant.rentAmount = 0;
    tenant.leaseStart = null;
    tenant.leaseEnd = null;
    tenant.tenantType = null;

    await tenant.save();

    // ✅ Also archive any rent records not linked to assignment (legacy data)
    const archivedRentsResult = await Rent.updateMany(
      {
        tenant: tenant._id,
        flat: flat._id,
        status: "Active",
        assignment: null, // Only legacy records without assignment link
      },
      {
        $set: { status: "Cancelled" },
      }
    );
    if (archivedRentsResult.modifiedCount > 0) {
      console.log(`📦 Archived ${archivedRentsResult.modifiedCount} legacy rent records for tenant ${tenant.fullName || tenant._id}`);
    }

    // ✅ Persist rent increase to Flat model
    if (tenantRentAmount > 0 && flat.rent !== tenantRentAmount) {
      console.log(`📈 Persisting rent increase: Flat rent updated from ${flat.rent} to ${tenantRentAmount}`);
      flat.rent = tenantRentAmount;
    }

    // ✅ Check if this is the PRIMARY tenant being unassigned
    const isPrimaryTenant =
      (activeAssignment?.tenantType === "Primary") ||
      (tenant.tenantType === "Primary") ||
      (flat.tenant && flat.tenant.toString() === tenant._id.toString());

    // ✅ If primary tenant is being unassigned, also unassign all roommates
    if (isPrimaryTenant) {
      // Find all roommate assignments for this flat
      const roommateAssignments = await Assignment.find({
        flat: flat._id,
        tenant: { $ne: tenant._id },
        status: "Active",
      });

      const roommatesToUnassign = await Tenant.find({
        flat: flat._id,
        _id: { $ne: tenant._id },
        isActiveTenant: true,
      });

      console.log(`🏠 Primary tenant unassigned. Cascading to ${roommatesToUnassign.length} roommates...`);

      for (const roommate of roommatesToUnassign) {
        // Complete roommate's assignment
        const roommateAssignment = roommateAssignments.find(
          a => a.tenant.toString() === roommate._id.toString()
        );
        if (roommateAssignment) {
          roommateAssignment.status = "Completed";
          roommateAssignment.conditions.moveOutDate = actualMoveOutDate;
          roommateAssignment.leaseEnd = actualMoveOutDate;
          await Rent.updateMany(
            { assignment: roommateAssignment._id, status: "Active" },
            { $set: { status: "Cancelled" } }
          );
          await roommateAssignment.save();
        }

        // Add roommate to previousTenants history
        const roommateAlreadyLogged = roommateAssignment
          ? flat.previousTenants.some(
            (record) =>
              record.assignment &&
              record.assignment.toString() === roommateAssignment._id.toString()
          )
          : false;
        if (!roommateAlreadyLogged) {
          flat.previousTenants.push({
            assignment: roommateAssignment?._id || null,
            tenant: roommate._id,
            moveInDate: roommateAssignment?.conditions?.moveInDate || roommate.conditions?.moveInDate || roommate.leaseStart,
            moveOutDate: actualMoveOutDate,
            rentAmount: roommateAssignment?.rentAmount || roommate.rentAmount,
            addedAt: new Date(),
          });
        }

        // Archive roommate's legacy rent records
        await Rent.updateMany(
          { tenant: roommate._id, flat: flat._id, status: "Active", assignment: null },
          { $set: { status: "Cancelled" } }
        );

        // Reset roommate deprecated fields
        roommate.isActiveTenant = false;
        roommate.rentStatus = null;
        roommate.flat = null;
        roommate.building = null;
        roommate.manager = null;
        roommate.totalMembers = 0;
        roommate.parking = {};
        roommate.conditions = {};
        roommate.rentAmount = 0;
        roommate.leaseStart = null;
        roommate.leaseEnd = null;
        roommate.tenantType = null;

        await roommate.save();
        console.log(`  ✅ Roommate ${roommate.fullName || roommate._id} unassigned`);
      }

      // Flat is now completely empty
      flat.isAvailable = true;
      flat.tenant = null;
      flat.hasVacancy = true;
    } else {
      // This is a roommate being unassigned (not primary)
      const activeTenants = await Tenant.find({
        flat: flat._id,
        isActiveTenant: true,
      });

      if (activeTenants.length === 0) {
        flat.isAvailable = true;
        flat.tenant = null;
      } else {
        const totalMembers = activeTenants.reduce(
          (sum, t) => sum + (Number(t.totalMembers) || 1),
          0
        );
        flat.isAvailable = totalMembers < flat.membersAllowed;
        flat.tenant = activeTenants[activeTenants.length - 1]._id;
      }
    }

    await flat.save();

    if (building) {
      await building.updateFlatStats();
    }

    return res.status(200).json(
      ApiResponse.success(
        {
          tenantId: tenant._id,
          flatId: flat._id,
          buildingId: building?._id || null,
          assignmentId: activeAssignment?._id || null,
          moveOutDate: actualMoveOutDate,
        },
        "Tenant removed successfully and added to history"
      )
    );

  } catch (error) {
    console.error("❌ Error unassigning tenant:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to unassign tenant", error.message));
  }
});


// Add Additional Bachelor Tenant to Shared Flat

const addBachelorToSharedFlat = asyncHandler(async (req, res) => {
  try {
    const user = req.user; // owner or manager
    const { flatId, tenantId } = req.body;

    if (!flatId || !tenantId) {
      return res.status(400).json(ApiResponse.error("flatId and tenantId are required."));
    }

    // 🧩 Check flat
    const flat = await FlatModel.findById(flatId).populate('building');
    if (!flat) {
      return res.status(404).json(ApiResponse.error("Flat not found."));
    }

    const building = flat.building;
    if (!building) {
      return res.status(404).json(ApiResponse.error("Building not found."));
    }

    // 🧩 Check permission
    if (user.role === "Manager") {
      const manager = await Manager.findById(user._id);
      if (!manager.responsibilities?.tenantAssign) {
        return res.status(403).json(ApiResponse.error("Access denied: tenant assignment not allowed for this manager."));
      }
    }

    // 🧩 Prepare new tenant record
    const tenant = await Tenant.findById(tenantId);
    if (!tenant) return res.status(404).json(ApiResponse.error("Tenant not found."));

    // ✅ Check if tenant already has an active assignment IN THIS FLAT
    const existingAssignmentInFlat = await Assignment.findOne({
      tenant: tenantId,
      flat: flatId,
      status: { $in: ["Active", "Pending Acceptance"] },
    });
    if (existingAssignmentInFlat) {
      return res.status(400).json(ApiResponse.error("Tenant is already assigned to this flat."));
    }

    // ✅ Ensure tenant is Bachelor
    if (!tenant.maritalStatus || tenant.maritalStatus !== "Bachelor") {
      return res.status(400).json(ApiResponse.error("Only Bachelor tenants can be added to a shared flat."));
    }

    // ==============================
    // 👥 Bachelor-sharing validation
    // ==============================
    const prefs = flat.preferences || {};
    const allowsBachelorShare = prefs?.maritalStatus?.Bachelor === true;

    if (!allowsBachelorShare) {
      return res.status(400).json(ApiResponse.error("This flat does not allow bachelor sharing."));
    }

    // ✅ Count current active occupants via Assignments
    const activeAssignments = await Assignment.find({
      flat: flatId,
      status: { $in: ["Active", "Pending Acceptance"] }
    }).populate("tenant", "maritalStatus");

    // Ensure flat is already occupied
    if (activeAssignments.length === 0) {
      return res.status(400).json(ApiResponse.error("This flat has no tenants yet. Use the main assignTenant API for the first tenant."));
    }

    // Find the Primary Assignment
    const primaryAssignment = activeAssignments.find(a => a.isFinancialOwner === true);
    if (!primaryAssignment) {
      return res.status(400).json(ApiResponse.error("No primary financial owner found for this flat."));
    }

    // Check if any family tenant exists
    const hasFamilyOccupant = activeAssignments.some((a) => a.tenant?.maritalStatus === "Family");
    if (hasFamilyOccupant) {
      return res.status(400).json(ApiResponse.error("This flat is occupied by a family. Additional tenants cannot be assigned."));
    }

    // ✅ Validate tenant has required details already set
    if (!tenant.totalMembers) {
      return res.status(400).json(ApiResponse.error("Tenant must have totalMembers set before assignment."));
    }

    // ✅ Calculate total members
    const currentMembers = activeAssignments.reduce(
      (sum, a) => sum + (Number(a.totalMembers) || 1),
      0
    );

    const incomingMembers = Number(tenant.totalMembers) || 1;
    const newTotalMembers = currentMembers + incomingMembers;
    // ✅ Check capacity
    if (newTotalMembers > flat.membersAllowed) {
      return res.status(400).json(
        ApiResponse.error(
          `Members allowed exceeded. Capacity: ${flat.membersAllowed}, current: ${currentMembers}, incoming: ${incomingMembers}, total would be: ${newTotalMembers}`
        )
      );
    }

    // ✅ Create roommate Assignment
    // ✅ Create roommate Assignment
    const roommateAssignment = await Assignment.create({
      tenant: tenant._id,
      flat: flat._id,
      building: building._id,
      owner: flat.owner,
      manager: flat.manager || null,
      createdBy: user._id,
      createdByRole: user.role,
      tenantType: "Roommate",
      isFinancialOwner: false,
      primaryAssignment: primaryAssignment._id,
      status: "Pending Acceptance", // 🆕 Requires roommate acceptance
      rentAmount: 0,
      leaseStart: primaryAssignment.leaseStart,
      leaseEnd: primaryAssignment.leaseEnd,
      conditions: primaryAssignment.conditions,
      totalMembers: incomingMembers,
      petsAllowed: tenant.petsAllowed || false,
      foodPreference: tenant.foodPreference || "No Preference",
    });

    // ✅ Update tenant deprecated fields (but NOT activation)
    tenant.building = building._id;
    tenant.flat = flatId;
    // tenant.owner = flat.owner; // Keep original creator/owner as-is (do not switch)
    tenant.manager = flat.manager || null;
    tenant.isActiveTenant = false; // 🆕 Wait for acceptance
    tenant.tenantType = "Roommate";
    await tenant.save();

    // ✅ Update flat vacancy based on new capacity (locks the slot)
    flat.isAvailable = false;
    if (tenant.maritalStatus === "Bachelor" && flat.membersAllowed > 1) {
      flat.hasVacancy = newTotalMembers < flat.membersAllowed;
    } else {
      flat.hasVacancy = false;
    }

    if (!flat.hasVacancy) {
      flat.tolet = false;
      flat.flatImage = [];
      flat.toletSince = null;
    }
    await flat.save();

    // ✅ Update building stats
    await building.updateFlatStats();

    // 📱 Notify roommate for acceptance
    try {
      const { Owner } = await import("../models/users/Owner.model.js");
      const ownerDoc = await Owner.findById(flat.owner).select("fullName").lean();
      await notifyAssignmentPending(tenant._id, {
        flatNumber: flat.flatNumber,
        buildingName: building.buildingName,
        ownerName: ownerDoc?.fullName || "Owner",
      });
    } catch (notifyErr) {
      console.error("⚠️ Push notification failed (continuing):", notifyErr.message);
    }

    return res.status(200).json(
      ApiResponse.success(
        {
          assignmentId: roommateAssignment._id,
          status: "Pending Acceptance",
          tenantName: tenant.fullName,
          flatNumber: flat.flatNumber
        },
        "Roommate invitation sent successfully. Waiting for tenant acceptance."
      )
    );
  } catch (error) {
    console.error("❌ Error adding bachelor to shared flat:", error);
    return res.status(500).json(ApiResponse.error("Failed to add bachelor tenant", error.message));
  }
});
// ==============================
// 🚪 Unassign Roommate (No Settlement)
// ==============================

const unassignRoommate = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { assignmentId } = req.params;

    if (!assignmentId) {
      return res.status(400).json(ApiResponse.error("Assignment ID is required."));
    }

    // 1. Fetch assignment
    const assignment = await Assignment.findById(assignmentId).populate("flat");
    if (!assignment) {
      return res.status(404).json(ApiResponse.error("Assignment not found"));
    }

    if (assignment.isFinancialOwner || assignment.tenantType === "Primary") {
      return res.status(400).json(ApiResponse.error("Cannot unassign a primary financial owner using this API. Use the standard unassign flow."));
    }

    if (assignment.status !== "Active" && assignment.status !== "Pending Acceptance") {
      return res.status(400).json(ApiResponse.error("Assignment is already inactive or completed."));
    }

    const flat = assignment.flat;
    if (!flat) {
      return res.status(404).json(ApiResponse.error("Flat not found"));
    }

    // 2. Permission check
    if (user.role === "Owner" && flat.owner.toString() !== user._id.toString()) {
      return res.status(403).json(ApiResponse.error("Access denied. You do not own this flat."));
    }

    if (user.role === "Manager") {
      const manager = await Manager.findById(user._id);
      if (!manager.responsibilities?.tenantAssign) {
        return res.status(403).json(ApiResponse.error("Access denied. Tenant unassign permission missing."));
      }
      if (flat.manager?.toString() !== user._id.toString()) {
        return res.status(403).json(ApiResponse.error("Access denied. You are not assigned to this flat."));
      }
    }

    // 3. Mark Assignment as Completed
    assignment.status = "Completed";
    assignment.conditions = assignment.conditions || {};
    assignment.conditions.moveOutDate = new Date();
    assignment.leaseEnd = new Date();
    await assignment.save();

    // 4. Update Tenant details (backward compatibility)
    const tenant = await Tenant.findById(assignment.tenant);
    if (tenant) {
      tenant.isActiveTenant = false;
      tenant.rentStatus = null;
      tenant.flat = null;
      tenant.building = null;
      tenant.manager = null;
      tenant.tenantType = null;
      await tenant.save();
    }

    // 5. Check if flat has vacancy now
    const activeAssignments = await Assignment.countDocuments({
      flat: flat._id,
      status: { $in: ["Active", "Pending Acceptance"] }
    });

    // We removed one roommate. Let's see if the remaining totalMembers is less than capacity.
    // Wait, the activeAssignments count gives us the number of assignments, but total members might be different.
    // We can just rely on standard vacancy check or leave `hasVacancy` to true if >0 occupants but under limit.
    const allActive = await Assignment.find({ flat: flat._id, status: { $in: ["Active", "Pending Acceptance"] } });
    const currentMembers = allActive.reduce((sum, a) => sum + (Number(a.totalMembers) || 1), 0);

    if (currentMembers < flat.membersAllowed) {
      flat.hasVacancy = true;
      await flat.save();
    }

    const building = await BuildingModel.findById(flat.building);
    if (building) {
      await building.updateFlatStats();
    }

    return res.status(200).json(ApiResponse.success("Roommate unassigned successfully", {
      assignmentId: assignment._id,
      tenantId: tenant ? tenant._id : null
    }));

  } catch (error) {
    console.error("❌ Error unassigning roommate:", error);
    return res.status(500).json(ApiResponse.error("Failed to unassign roommate", error.message));
  }
});


// ==============================
// 💰 FLAT EXPENSE MANAGEMENT APIs
// ==============================


//  Add Flat Expense

const addFlatExpense = asyncHandler(async (req, res) => {
  try {
    const user = req.user; // owner or manager
    let {
      assignmentId,
      flatId,
      tenantId,
      serviceType,
      amount,
      remark,
      addEveryMonth,
      expenseDate  // NEW: Optional date for the expense
    } = req.body;

    // Validate required fields
    if (!assignmentId && (!flatId || !tenantId)) {
      return res.status(400).json(
        ApiResponse.success(
          {},
          "assignmentId OR (flatId and tenantId) are required."
        )
      );
    }

    if (!serviceType || amount === undefined) {
      return res.status(400).json(
        ApiResponse.success(
          {},
          "serviceType and amount are required."
        )
      );
    }

    // Resolve assignment
    let assignment = null;
    if (assignmentId) {
      assignment = await Assignment.findById(assignmentId);
      if (!assignment) {
        return res.status(404).json(ApiResponse.success({}, "Assignment not found."));
      }
      flatId = assignment.flat.toString();
      tenantId = assignment.tenant.toString();
    } else if (flatId && tenantId) {
      // Find active/pending assignment for this tenant & flat (supports tenants with multiple assignments)
      assignment = await Assignment.findOne({
        tenant: tenantId,
        flat: flatId,
        status: { $in: ["Active", "Pending Acceptance"] }
      });
      if (assignment) {
        assignmentId = assignment._id.toString();
      }
    }

    // Get flat and building details
    const flat = await FlatModel.findById(flatId).populate("building");
    if (!flat) {
      return res.status(404).json(ApiResponse.success({}, "Flat not found."));
    }

    const building = flat.building;
    if (!building) {
      return res.status(404).json(ApiResponse.success({}, "Building not found."));
    }

    // Verify tenant
    const tenant = await Tenant.findById(tenantId);
    if (!tenant) {
      return res.status(404).json(ApiResponse.success({}, "Tenant not found."));
    }

    // Verify tenant is assigned to this flat (skip if assignmentId was provided — Assignment is source of truth)
    if (!assignmentId && tenant.flat?.toString() !== flatId) {
      return res
        .status(400)
        .json(ApiResponse.success({}, "Tenant is not assigned to this flat."));
    }

    // Check permission for manager (using maintenanceOversight for expense management)
    if (user.role === "Manager") {
      const manager = await Manager.findById(user._id);
      if (!manager?.responsibilities?.maintenanceOversight) {
        return res.status(403).json(
          ApiResponse.success(
            {},
            "Access denied: expense management not allowed for this manager."
          )
        );
      }
    }

    // ----------------------------------------------------------------------
    // ⭐ Check current rent status and validate expense date
    // ----------------------------------------------------------------------
    // ----------------------------------------------------------------------
    // ⭐ Validate expense date and find target rent
    // ----------------------------------------------------------------------
    const now = new Date();

    // Parse expense date if provided (supports multiple formats)
    let parsedExpenseDate = now;
    if (expenseDate) {
      let mDate;
      // If it is in DD-MM-YYYY or DD/MM/YYYY format
      if (/^\d{2}[-/]\d{2}[-/]\d{4}$/.test(expenseDate)) {
        mDate = moment.tz(expenseDate, ["DD-MM-YYYY", "DD/MM/YYYY"], true, "Asia/Kolkata");
      } else if (/^\d{4}[-/]\d{2}[-/]\d{2}$/.test(expenseDate)) {
        // YYYY-MM-DD or YYYY/MM/DD
        mDate = moment.tz(expenseDate, ["YYYY-MM-DD", "YYYY/MM/DD"], true, "Asia/Kolkata");
      } else {
        // Fallback for other formats (like ISO)
        mDate = moment.tz(expenseDate, "Asia/Kolkata");
      }

      if (!mDate.isValid()) {
        return res.status(400).json(
          ApiResponse.success({}, "Invalid expenseDate format. Use DD-MM-YYYY or YYYY-MM-DD.")
        );
      }
      parsedExpenseDate = mDate.toDate();
    }

    // Use parsed expense date directly (already in IST from moment.tz parsing)
    const expenseDateNormalized = parsedExpenseDate;

    // ----------------------------------------------------------------------
    // ⭐ LOGIC: AUTOMATICALLY ROLLOVER EXPENSE IF PERIOD IS PAID
    // ----------------------------------------------------------------------
    // If we try to add an expense to a "Paid" period, we automatically shift
    // the expense date to the START of the Next Period.
    // We repeat this check until we find a "Pending" period or a future date with no rent.

    let finalExpenseDate = new Date(expenseDateNormalized);
    let attempts = 0;
    const MAX_ATTEMPTS = 12; // Prevent infinite loops (max 1 year lookahead)

    while (attempts < MAX_ATTEMPTS) {
      // Find Active rent covering this date
      const rentQuery = {
        rentStartDate: { $lte: finalExpenseDate },
        rentEndDate: { $gte: finalExpenseDate },
        status: "Active"
      };
      if (assignmentId) {
        rentQuery.assignment = assignmentId;
      } else {
        rentQuery.flat = flatId;
        rentQuery.tenant = tenantId;
      }

      const targetRent = await Rent.findOne(rentQuery);

      if (!targetRent) {
        // No active rent found for this date.
        // It might be a future date (rent not generated yet)
        // OR a gap period.
        // In either case, we accept this date.
        break;
      }

      // Rent found. Check if it is PAID.
      if (targetRent.paymentStatus === "Paid") {
        // ❌ This period is closed. We cannot add expense here.
        // Action: Move date to the NEXT day after this rent ends.
        // const nextPeriodStart = moment.tz(targetRent.rentEndDate, "Asia/Kolkata").add(1, "day").startOf("day").toDate();
        const nextPeriodStart = new Date(targetRent.rentEndDate);
        nextPeriodStart.setDate(nextPeriodStart.getDate() + 1);
        nextPeriodStart.setHours(0, 0, 0, 0);

        finalExpenseDate = nextPeriodStart;
        attempts++;
      } else {
        // ✅ Rent is Pending/Overdue/Partially Paid.
        // We can add expense to this open bill.
        break;
      }
    }

    if (attempts >= MAX_ATTEMPTS) {
      // Failsafe
      return res.status(400).json(
        ApiResponse.error("Cannot add expense: All future rent periods seem to be paid.")
      );
    }

    // We re-query Rent because we might have shifted the date
    const finalRentQuery = {
      rentStartDate: { $lte: finalExpenseDate },
      rentEndDate: { $gte: finalExpenseDate },
      status: "Active"
    };
    if (assignmentId) {
      finalRentQuery.assignment = assignmentId;
    } else {
      finalRentQuery.flat = flatId;
      finalRentQuery.tenant = tenantId;
    }

    let targetRent = await Rent.findOne(finalRentQuery);

    let isFutureExpense = false;
    let allowedPeriodInfo = null;

    if (!targetRent) {
      const latestRentQuery = assignmentId
        ? { assignment: assignmentId }
        : { flat: flatId, tenant: tenantId };

      const latestRent = await Rent.findOne(latestRentQuery).sort({ rentEndDate: -1 });

      if (latestRent) {
        if (finalExpenseDate > latestRent.rentEndDate) {
          isFutureExpense = true;
          // Ideally we would set targetRent = latestRent IF we want to attach it to the latest rent as "future expense"
          // But usually future expenses are stored and added when the next rent is generated.
          // For now, allow it.
        } else {
          // Date is in the past/range but no rent found (maybe gap between leases?)
          return res.status(400).json(
            ApiResponse.success(
              {
                isPeriodMismatch: true,
                message: "Expense date does not fall within any active rent period.",
              },
              "Expense date mismatch."
            )
          );
        }
      }
    } else {
      // Rent found (and guaranteed NOT PAID due to loop above)
      allowedPeriodInfo = {
        month: targetRent.month,
        year: targetRent.year,
        period: `${moment(targetRent.rentStartDate).format("MMM DD")} - ${moment(targetRent.rentEndDate).format("MMM DD")}`
      };
    }

    // Create Expense
    const newExpense = await FlatExpense.create({
      assignment: assignmentId || null,
      flat: flatId,
      tenant: tenantId,
      owner: assignment?.owner || flat.owner || tenant.owner, // ✅ Fallback to assignment/flat owner if tenant.owner is null
      building: flat.building, // ✅ Added required field
      createdBy: user.role, // ✅ Fixed: Schema expects String Enum ("Owner" | "Manager")
      serviceType,
      amount,
      remark,
      addEveryMonth: addEveryMonth || false,
      expenseDate: finalExpenseDate
    });
    // ----------------------------------------------------------------------
    // ⭐ Convert all null → "" only for API response
    // ----------------------------------------------------------------------
    const cleanedExpense = JSON.parse(
      JSON.stringify(newExpense, (key, value) => (value === null ? "" : value))
    );

    // ✅ NEW FIX: If a Rent record exists for this date and is NOT paid, update the Rent amount!
    // This ensures expenses added LATER are reflected in the Rent's totalPayable and remainingBalance (Arrears)
    if (targetRent && targetRent.paymentStatus !== "Paid") {
      // Re-fetch rent to be safe (in case of race conditions, though rare here)
      const rentToUpdate = await Rent.findById(targetRent._id);

      if (rentToUpdate) {
        console.log(`💸 Updating Rent ${rentToUpdate._id} with new expense: ${amount}`);

        rentToUpdate.expenses = (rentToUpdate.expenses || 0) + amount;
        rentToUpdate.totalPayable = (rentToUpdate.totalPayable || 0) + amount;
        rentToUpdate.remainingBalance = (rentToUpdate.remainingBalance || 0) + amount;

        await rentToUpdate.save();
        console.log(`✅ Rent updated. New Balance: ${rentToUpdate.remainingBalance}`);

        // ✅ CASCADE: Recalculate all SUBSEQUENT rents after this one
        // When an expense changes a rent's totalPayable/remainingBalance,
        // all future rents need their previousBalance updated too.
        const subsequentRentQuery = {
          status: "Active",
          rentStartDate: { $gt: rentToUpdate.rentStartDate },
        };
        if (assignmentId) {
          subsequentRentQuery.assignment = assignmentId;
        } else {
          subsequentRentQuery.flat = flatId;
          subsequentRentQuery.tenant = tenantId;
        }

        const subsequentRents = await Rent.find(subsequentRentQuery)
          .sort({ rentStartDate: 1 }); // ASC: oldest first

        let prevRemaining;
        if (rentToUpdate.carryForwardBalance > 0) {
          prevRemaining = -(rentToUpdate.carryForwardBalance);
        } else {
          prevRemaining = (rentToUpdate.totalPayable || 0) - (rentToUpdate.totalPaid || 0);
        }
        for (const futureRent of subsequentRents) {
          // Recalculate expenses for this future rent period
          const futureExpensesQuery = {
            flat: flatId,
            tenant: tenantId,
            includeInRent: true,
            $or: [
              { addEveryMonth: true },
              {
                expenseDate: {
                  $gte: new Date(futureRent.rentStartDate),
                  $lte: new Date(futureRent.rentEndDate)
                }
              }
            ]
          };
          if (assignmentId) {
            futureExpensesQuery.assignment = assignmentId;
          }
          const futureExpensesList = await FlatExpense.find(futureExpensesQuery).lean();
          const futureExpenseTotal = futureExpensesList.reduce((sum, exp) => sum + (exp.amount || 0), 0);

          const oldPreviousBalance = futureRent.previousBalance || 0;
          const oldExpenses = futureRent.expenses || 0;

          if (Math.abs(oldPreviousBalance - prevRemaining) > 0.01 || Math.abs(oldExpenses - futureExpenseTotal) > 0.01) {
            futureRent.previousBalance = prevRemaining;
            futureRent.expenses = futureExpenseTotal;
            futureRent.markModified("previousBalance");
            futureRent.markModified("expenses");
            await futureRent.save();
            console.log(`🔄 Cascaded rent ${futureRent._id} (${futureRent.month} ${futureRent.year}): previousBalance ${oldPreviousBalance} → ${prevRemaining}, expenses ${oldExpenses} → ${futureExpenseTotal}`);
          }

          if (futureRent.carryForwardBalance > 0) {
            prevRemaining = -(futureRent.carryForwardBalance);
          } else {
            prevRemaining = (futureRent.totalPayable || 0) - (futureRent.totalPaid || 0);
          }
        }
      }
    }

    let message = "Flat expense added successfully";
    // Check if we shifted the date
    if (finalExpenseDate.getTime() !== expenseDateNormalized.getTime()) {
      message = `Current month rent is already paid. Expense automatically moved to next unpaid period (${moment(finalExpenseDate).format("MMM DD, YYYY")}).`;
    }

    return res.status(201).json(
      ApiResponse.success(
        cleanedExpense,
        message
      )
    );
  } catch (error) {
    console.error("❌ Error adding flat expense:", error);

    return res.status(500).json(
      ApiResponse.error(
        "Failed to add flat expense",
        error.message || ""
      )
    );
  }
});


// Get Service Types

const getServiceTypes = asyncHandler(async (req, res) => {
  try {
    let { page = 1, limit = 10 } = req.query;

    page = Number(page);
    limit = Number(limit);

    // Fetch enum values from schema
    const serviceTypes = FlatExpense.schema.path("serviceType").enumValues || [];

    const totalCount = serviceTypes.length;
    const totalPages = Math.ceil(totalCount / limit) || 1;

    // Apply pagination
    const startIndex = (page - 1) * limit;
    const endIndex = startIndex + limit;

    const paginatedData = serviceTypes.slice(startIndex, endIndex);

    const responseData = {
      serviceTypes: paginatedData.length ? paginatedData : [],
      totalCount,
      currentPage: page,
      totalPages,
      limit
    };

    return res.status(200).json(
      ApiResponse.success(
        responseData,
        "Service types retrieved successfully"
      )
    );
  } catch (error) {
    console.error("❌ Error fetching service types:", error);
    return res.status(500).json(
      ApiResponse.error(
        "Failed to fetch service types",
        error.message || ""
      )
    );
  }
});

//  Get Flat Expenses

const getFlatExpenses = asyncHandler(async (req, res) => {
  try {
    const { flatId } = req.params;
    const { assignmentId } = req.query; // ✅ Natively pull assignment

    if (!flatId && !assignmentId) {
      return res.status(400).json(ApiResponse.error("flatId or assignmentId is required."));
    }

    let searchFlatId = flatId;
    let activeTenantId = null;
    let currentAssignmentStart = new Date(0);
    let activeTenant = null;

    // ✅ Use Assignment primarily if provided
    if (assignmentId) {
      const assignment = await Assignment.findById(assignmentId);
      if (!assignment) {
        return res.status(404).json(ApiResponse.error("Assignment not found"));
      }
      activeTenantId = assignment.tenant;
      searchFlatId = assignment.flat;
      currentAssignmentStart = assignment.createdAt;
    } else {
      // ✅ Fallback to Legacy Flow (but check if flatId is actually an assignmentId)
      let flat = await FlatModel.findById(flatId);
      let assignment = null;

      if (!flat) {
        assignment = await Assignment.findById(flatId);
        if (assignment) {
          flat = await FlatModel.findById(assignment.flat);
          searchFlatId = assignment.flat;
          activeTenantId = assignment.tenant;
          currentAssignmentStart = assignment.createdAt;
        }
      }

      if (!flat) {
        return res.status(404).json(ApiResponse.error("Flat not found"));
      }

      if (flat.usageType === "Lease") {
        return res.status(200).json(ApiResponse.success({
          expenses: [],
          targetPeriod: { label: "Lease Period", message: "Lease flats do not have rent expenses." },
          showingNextMonth: false,
          summary: { totalExpenses: 0, includedInRent: 0, excludedFromRent: 0, recurringCount: 0, oneTimeCount: 0, totalCount: 0, hiddenPaidExpenses: 0 }
        }, "Lease flats do not have rent expenses."));
      }

      if (!assignment) {
        activeTenantId = flat.tenant;

        if (!activeTenantId) {
          return res.status(200).json(
            ApiResponse.success([], "No active tenant in this flat.")
          );
        }

        activeTenant = await Tenant.findById(activeTenantId)
          .select("conditions.moveInDate conditions.paymentMode leaseStart createdAt")
          .lean();

        const oldestActiveRent = await Rent.findOne({
          flat: flatId,
          tenant: activeTenantId,
          status: "Active"
        })
          .sort({ createdAt: 1 }) // Oldest first
          .select("createdAt")
          .lean();

        currentAssignmentStart = oldestActiveRent?.createdAt || activeTenant?.createdAt || new Date(0);
      }
    }

    // ✅ Filter expenses by CURRENT active tenant AND created during THIS assignment
    const expenseQuery = {
      flat: searchFlatId,
      tenant: activeTenantId, // STRICTLY current tenant
      // Only expenses created on or after current assignment start (latest rent createdAt)
      createdAt: { $gte: currentAssignmentStart }
    };

    if (assignmentId) {
      // Also grab records explicitly tagged with this assignment
      expenseQuery.$or = [
        { assignment: assignmentId },
        { createdAt: { $gte: currentAssignmentStart }, assignment: null }
      ];
      // Clean up overlaps
      delete expenseQuery.createdAt;
    }

    const expenses = await FlatExpense.find(expenseQuery)
      .populate("tenant", "fullName email phone")
      .populate("flat", "flatNumber rent")
      .populate("building", "buildingName buildingAddress")
      .sort({ createdAt: -1 });

    // Fetch the latest active rent for period calculations
    const currentRentQuery = { status: "Active" };
    if (assignmentId) {
      currentRentQuery.assignment = assignmentId;
    } else {
      currentRentQuery.flat = searchFlatId;
      currentRentQuery.tenant = activeTenantId;
    }
    const currentRent = await Rent.findOne(currentRentQuery).sort({ rentStartDate: -1 }).lean();

    // If assignmentId path was used, activeTenant is still null — fetch it now
    if (!activeTenant && activeTenantId) {
      activeTenant = await Tenant.findById(activeTenantId).select("conditions.paymentMode").lean();
    }

    // ✅ Determine target periods for expenses
    // Prepaid: single period (current or next if paid)
    // Postpaid: potentially multiple periods (current + previous if unpaid)
    let targetPeriods = [];
    // ✅ Response helpers (were previously referenced but never defined)
    let showingNextMonth = false;
    let targetPeriodInfo = null;
    const paymentMode = activeTenant?.conditions?.paymentMode || "Postpaid";

    if (currentRent) {
      const currentRentStart = new Date(currentRent.rentStartDate);
      const currentRentEnd = new Date(currentRent.rentEndDate);

      if (currentRent.paymentStatus === "Paid") {
        showingNextMonth = true;
        // ✅ Current rent is paid - show NEXT month expenses (same for both modes)
        // Calculate next month period logic (same as existing) ...
        const nextMonthStart = new Date(currentRentEnd);
        nextMonthStart.setDate(nextMonthStart.getDate() + 1);
        nextMonthStart.setHours(0, 0, 0, 0);

        const nextMonthEnd = new Date(nextMonthStart);
        nextMonthEnd.setMonth(nextMonthEnd.getMonth() + 1);
        nextMonthEnd.setDate(nextMonthEnd.getDate() - 1);
        nextMonthEnd.setHours(23, 59, 59, 999);

        targetPeriods.push({
          start: nextMonthStart,
          end: nextMonthEnd,
          label: "Next Month"
        });
      } else {
        showingNextMonth = false;
        // ✅ Current rent is pending/partial

        // Always add Current Period
        targetPeriods.push({
          start: currentRentStart,
          end: currentRentEnd,
          label: "Current Month"
        });

        // 🌟 POSTPAID SPECIAL LOGIC: Also show PREVIOUS period if unpaid
        // This corresponds to logic: "for post paid show the jan expcencess and the fab expcencess"
        // if we are in valid view window.
        // Actually, let's keep it simple: Show expenses for ALL periods that are effectively "current" relative to payment cycle

        // If Postpaid, we might be in a "waiting" period where previous rent is due but current is accruing
        // Let's add previous rent period if it exists and is unpaid
        if (paymentMode === "Postpaid") {
          // Find previous rent
          const previousRent = await Rent.findOne({
            flat: flatId,
            rentStartDate: { $lt: currentRentStart },
            status: "Active"
          }).sort({ rentStartDate: -1 }).lean();

          // ✅ CHECK: Only show previous month if it is NOT PAID
          // "if i paid the total rent of that month then dont show that month expcencess"
          if (previousRent && previousRent.paymentStatus !== "Paid") {
            targetPeriods.push({
              start: new Date(previousRent.rentStartDate),
              end: new Date(previousRent.rentEndDate),
              label: "Previous Month"
            });
          }
        }
      }
    }

    // ✅ Build targetPeriodInfo for response (keeps API stable and prevents crash)
    if (targetPeriods.length === 1) {
      const p = targetPeriods[0];
      targetPeriodInfo = {
        label: p.label,
        start: p.start,
        end: p.end,
        message: `Showing ${p.label} expenses`,
      };
    } else if (targetPeriods.length > 1) {
      targetPeriodInfo = {
        label: "Multiple Periods",
        periods: targetPeriods,
        message: "Showing expenses for multiple periods",
      };
    } else {
      targetPeriodInfo = {
        label: "No Period",
        message: "No rent period found for this tenant",
      };
    }

    // ✅ Determine the LATEST end date among all target periods to define "Future" start
    const latestPeriodEnd = targetPeriods.reduce((latest, p) => {
      const pEnd = new Date(p.end);
      return pEnd > latest ? pEnd : latest;
    }, new Date(0));

    // ✅ Filter expenses: Include if it falls in ANY of the target periods OR is in the FUTURE
    const filteredExpenses = expenses.filter(exp => {
      // Always show recurring expenses
      if (exp.addEveryMonth) {
        return true;
      }

      // For one-time expenses
      const expenseIST = moment(exp.expenseDate || exp.createdAt).tz("Asia/Kolkata");
      const expenseDateStr = expenseIST.format("YYYY-MM-DD");

      // Check against target periods
      const isInTargetPeriod = targetPeriods.some(period => {
        const startIST = moment(period.start).tz("Asia/Kolkata");
        const endIST = moment(period.end).tz("Asia/Kolkata");
        const startStr = startIST.format("YYYY-MM-DD");
        const endStr = endIST.format("YYYY-MM-DD");

        return expenseDateStr >= startStr && expenseDateStr <= endStr;
      });

      if (isInTargetPeriod) return true;

      // ✅ Check if it is a FUTURE expense (after the latest relevant period)
      // "feature expcencess" -> Future Expenses
      const latestEndIST = moment(latestPeriodEnd).tz("Asia/Kolkata");
      const latestEndStr = latestEndIST.format("YYYY-MM-DD");

      return expenseDateStr > latestEndStr;
    });

    // Format expenses with date/month information
    const formattedExpenses = filteredExpenses.map(exp => {
      const expenseObj = exp.toObject();
      const addedDate = new Date(exp.expenseDate || exp.createdAt);

      // expenseDateIST: same format as expenseDate but in IST (for Flutter - drop-in replacement)
      const expenseDateIST = moment(exp.expenseDate || exp.createdAt)
        .tz("Asia/Kolkata")
        .format("YYYY-MM-DDTHH:mm:ss.SSSZ");

      // Check if future
      const expenseIST = moment(exp.expenseDate || exp.createdAt).tz("Asia/Kolkata");
      const latestEndIST = moment(latestPeriodEnd).tz("Asia/Kolkata");
      const isFuture = expenseIST.isAfter(latestEndIST, 'day'); // Compares dates ignoring time components if latestEndIST is inclusive, but latestPeriodEnd is a Date. Safest is day comparison.

      // Format date info
      const dateInfo = {
        addedDate: exp.expenseDate || exp.createdAt,
        addedDay: addedDate.getDate(),
        addedMonth: addedDate.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' }),
        isFuture: isFuture // ✅ Added flag
      };

      if (exp.addEveryMonth) {
        // Recurring expense - applies every month from the date it was added
        return {
          ...expenseObj,
          expenseDateIST,
          isFuture: false, // Recurring is always relevant
          dateInfo: {
            ...dateInfo,
            type: "Recurring",
            description: `Added on ${addedDate.getDate()} ${addedDate.toLocaleDateString('en-IN', { month: 'short' })} - Continues every month`,
            appliesFrom: addedDate,
            appliesUntil: null, // Ongoing
          }
        };
      } else {
        // One-time expense
        // Determine appliesFrom/appliesUntil based on period logic (simplified)
        // If future, say "Upcoming" or "Future"

        let description = `For ${dateInfo.addedMonth} only`;
        if (isFuture) {
          description = `Upcoming: For ${dateInfo.addedMonth}`;
        }

        // Calculate specific period it applies to (usually the rental month containing the date)
        const appliesFrom = new Date(addedDate);
        appliesFrom.setDate(1); // tentative start of month logic if not tied to rent period, 
        // actually better to align with rent cycles but complexity is high. 
        // keeping current logic simple.

        // Fix existing logic for one-time
        // We need to find which period it belongs to if any, or just use month boundaries

        // Find matching target period for precise dates
        const matchedPeriod = targetPeriods.find(p => {
          const start = new Date(p.start);
          const end = new Date(p.end);
          return addedDate >= start && addedDate <= end;
        });

        let finalAppliesFrom = matchedPeriod ? matchedPeriod.start : null;
        let finalAppliesUntil = matchedPeriod ? matchedPeriod.end : null;

        // ✅ Determine Period Label for easier frontend grouping
        let periodLabel = isFuture ? "Future" : "Unknown Period";
        if (matchedPeriod) {
          periodLabel = matchedPeriod.label; // e.g., "Current Month", "Previous Month"
        } else if (!isFuture) {
          // Fallback logic if date falls outside target periods but isn't future (e.g. historical gap)
          periodLabel = "Past Expense";
        }

        if (!matchedPeriod) {
          // It's a future expense outside target periods
          // Estimate based on rental cycle logic if possible, or just use the expense date month?
          // Let's reuse logic from `addFlatExpense` helper if available? No.
          // Just use calendar month containing the date for display purposes if no rent period matches
          const mStart = new Date(addedDate);
          if (currentRent) {
            // Try to align with rent start day (e.g. 5th)
            const rentDay = new Date(currentRent.rentStartDate).getDate();
            mStart.setDate(rentDay);
            // If resulting date > addedDate, subtract month? 
            // Logic is complex. Let's stick to simple month or just leave null if future.
            // Actually, client uses `appliesFrom`?
            // Let's set it to the expense month start/end roughly.
            mStart.setDate(1);
          }
          finalAppliesFrom = mStart; // Fallback
        }

        return {
          ...expenseObj,
          expenseDateIST,
          isFuture: isFuture, // ✅ Added flag to root
          periodLabel: periodLabel, // ✅ Added period label to root for grouping
          dateInfo: {
            ...dateInfo,
            type: isFuture ? "Future" : "One-time", // ✅ Differentiate type
            description: description,
            appliesFrom: finalAppliesFrom, // metadata
            appliesUntil: finalAppliesUntil,
            periodLabel: periodLabel // Also in dateInfo for completeness
          }
        };
      }
    });

    // Totals (based on filtered expenses)
    const totalExpenses = filteredExpenses.reduce((sum, exp) => sum + exp.amount, 0);
    const includedInRent = filteredExpenses
      .filter((exp) => exp.includeInRent)
      .reduce((sum, exp) => sum + exp.amount, 0);
    const recurringExpenses = filteredExpenses.filter((exp) => exp.addEveryMonth);
    const oneTimeExpenses = filteredExpenses.filter((exp) => !exp.addEveryMonth);

    // Count of hidden expenses (one-time from paid months)
    const hiddenExpensesCount = expenses.length - filteredExpenses.length;

    // Correct API response format
    return res.status(200).json(
      ApiResponse.success(
        {
          expenses: formattedExpenses,
          targetPeriod: targetPeriodInfo, // ✅ Shows which period expenses are for
          showingNextMonth: showingNextMonth, // ✅ Flag to indicate if showing next month
          summary: {
            totalExpenses,
            includedInRent,
            excludedFromRent: totalExpenses - includedInRent,
            recurringCount: recurringExpenses.length,
            oneTimeCount: oneTimeExpenses.length,
            totalCount: filteredExpenses.length,
            hiddenPaidExpenses: hiddenExpensesCount, // One-time expenses hidden because rent was paid
          },
        },
        targetPeriodInfo?.message || "Flat expenses retrieved successfully"
      )
    );
  } catch (error) {
    console.error("❌ Error fetching flat expenses:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch flat expenses", error.message));
  }
});

//  Update Flat Expense

const updateFlatExpense = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { expenseId } = req.params;
    const updates = req.body;

    if (!expenseId) {
      return res.status(400).json(ApiResponse.error("expenseId is required."));
    }

    const expense = await FlatExpense.findById(expenseId);
    if (!expense) {
      return res.status(404).json(ApiResponse.error("Expense not found."));
    }

    // Check permission
    // Check permission for manager (using maintenanceOversight for expense management)
    if (user.role === "Manager") {
      const manager = await Manager.findById(user._id);
      if (!manager.responsibilities?.maintenanceOversight) {
        return res.status(403).json(
          ApiResponse.error("Access denied: expense management not allowed.")
        );
      }
    }

    // Track if amount, includeInRent or expenseDate changed to update rent record
    const oldAmount = expense.amount;
    const oldIncludeInRent = expense.includeInRent;
    const oldExpenseDate = moment.tz(expense.expenseDate || new Date(), "Asia/Kolkata").startOf("day").toDate();

    // Update fields
    Object.keys(updates).forEach(key => {
      if (updates[key] !== undefined && key !== '_id') {
        // Parse expenseDate as IST before saving
        if (key === 'expenseDate' && updates[key]) {
          let mDate;
          const val = updates[key];
          if (/^\d{2}[-/]\d{2}[-/]\d{4}$/.test(val)) {
            mDate = moment.tz(val, ["DD-MM-YYYY", "DD/MM/YYYY"], true, "Asia/Kolkata");
          } else if (/^\d{4}[-/]\d{2}[-/]\d{2}$/.test(val)) {
            mDate = moment.tz(val, ["YYYY-MM-DD", "YYYY/MM/DD"], true, "Asia/Kolkata");
          } else {
            mDate = moment.tz(val, "Asia/Kolkata");
          }
          if (mDate.isValid()) {
            expense[key] = mDate.toDate();
          } else {
            expense[key] = updates[key];
          }
        } else {
          expense[key] = updates[key];
        }
      }
    });

    await expense.save();

    // Update rent record: subtract from rent containing old date, add to rent containing new date (same logic as add/delete)
    if (oldIncludeInRent !== expense.includeInRent || oldAmount !== expense.amount || (oldExpenseDate.getTime() !== (expense.expenseDate ? new Date(expense.expenseDate) : new Date()).getTime())) {
      const byPeriod = (date) => {
        const d = moment.tz(date, "Asia/Kolkata").startOf("day").toDate();
        return Rent.findOne({
          tenant: expense.tenant,
          flat: expense.flat,
          rentStartDate: { $lte: d },
          rentEndDate: { $gte: d },
          status: "Active",
        });
      };

      if (oldIncludeInRent) {
        const oldRent = await byPeriod(oldExpenseDate);
        if (oldRent) {
          oldRent.expenses = Math.max(0, (oldRent.expenses || 0) - oldAmount);
          await oldRent.save();
        }
      }
      if (expense.includeInRent) {
        const newDate = moment.tz(expense.expenseDate || new Date(), "Asia/Kolkata").startOf("day").toDate();
        const newRent = await Rent.findOne({
          tenant: expense.tenant,
          flat: expense.flat,
          rentStartDate: { $lte: newDate },
          rentEndDate: { $gte: newDate },
          status: "Active",
        });
        // Don't add to a closed (Paid) period — same rule as add-expense
        if (newRent && newRent.paymentStatus !== "Paid") {
          newRent.expenses = (newRent.expenses || 0) + expense.amount;
          await newRent.save();
        }
      }
    }

    return res.status(200).json(
      ApiResponse.success("Flat expense updated successfully", { expense })
    );
  } catch (error) {
    console.error("❌ Error updating flat expense:", error);
    return res.status(500).json(
      ApiResponse.error("Failed to update flat expense", error.message)
    );
  }
});

//  Delete Flat Expense (Remove from Rent & Delete)

const deleteFlatExpense = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { expenseId } = req.params;

    if (!expenseId) {
      return res
        .status(400)
        .json(ApiResponse.error("expenseId is required."));
    }

    const expense = await FlatExpense.findById(expenseId);
    if (!expense) {
      return res
        .status(404)
        .json(ApiResponse.error("Expense not found."));
    }

    // Manager permission check
    // Check permission for manager (using maintenanceOversight for expense management)
    if (user.role === "Manager") {
      const manager = await Manager.findById(user._id);
      if (!manager.responsibilities?.maintenanceOversight) {
        return res.status(403).json(
          ApiResponse.error("Access denied: expense management not allowed.")
        );
      }
    }

    // If included in rent → Adjust the rent whose period contains this expense (same logic as add)
    let removedFromRent = false;
    let removedAmount = 0;

    if (expense.includeInRent) {
      const expenseDate = moment.tz(expense.expenseDate || new Date(), "Asia/Kolkata").startOf("day").toDate();
      const targetRent = await Rent.findOne({
        tenant: expense.tenant,
        flat: expense.flat,
        rentStartDate: { $lte: expenseDate },
        rentEndDate: { $gte: expenseDate },
        status: "Active",
      });

      if (targetRent) {
        removedFromRent = true;
        removedAmount = expense.amount;

        targetRent.expenses = Math.max(
          0,
          (targetRent.expenses || 0) - removedAmount
        );
        targetRent.totalPayable = (targetRent.baseRent || 0) + (targetRent.previousBalance || 0) + (targetRent.maintenanceCharges || 0) + targetRent.expenses - (targetRent.discountAmount || 0) + (targetRent.lateFeeAmount || 0);
        targetRent.remainingBalance = Math.max(0, targetRent.totalPayable - (targetRent.totalPaid || 0));

        let newStatus = targetRent.paymentStatus;
        if (targetRent.remainingBalance <= 0 && targetRent.totalPayable > 0) {
          newStatus = "Paid";
        } else if (targetRent.remainingBalance > 0 && targetRent.remainingBalance < targetRent.totalPayable) {
          newStatus = targetRent.totalPaid > 0 ? "Partially Paid" : "Pending";
        } else if (targetRent.remainingBalance === targetRent.totalPayable) {
          newStatus = "Pending";
        }
        targetRent.paymentStatus = newStatus;

        await targetRent.save();

        // ✅ CASCADE: Recalculate subsequent rents for this assignment
        const subsequentRentQuery = {
          status: "Active",
          rentStartDate: { $gt: targetRent.rentStartDate },
        };
        if (expense.assignment) {
          subsequentRentQuery.assignment = expense.assignment;
        } else {
          subsequentRentQuery.flat = expense.flat;
          subsequentRentQuery.tenant = expense.tenant;
        }

        const subsequentRents = await Rent.find(subsequentRentQuery).sort({ rentStartDate: 1 });
        let prevRemaining = Math.max(0, (targetRent.totalPayable || 0) - (targetRent.totalPaid || 0));
        if (targetRent.carryForwardBalance > 0) {
          prevRemaining = -(targetRent.carryForwardBalance);
        }

        for (const futureRent of subsequentRents) {
          futureRent.previousBalance = prevRemaining;
          futureRent.totalPayable = (futureRent.baseRent || 0) + prevRemaining + (futureRent.maintenanceCharges || 0) + (futureRent.expenses || 0) - (futureRent.discountAmount || 0) + (futureRent.lateFeeAmount || 0);
          futureRent.remainingBalance = Math.max(0, futureRent.totalPayable - (futureRent.totalPaid || 0));
          await futureRent.save();
          prevRemaining = Math.max(0, (futureRent.totalPayable || 0) - (futureRent.totalPaid || 0));
          if (futureRent.carryForwardBalance > 0) prevRemaining = -(futureRent.carryForwardBalance);
        }
      }
    }

    // Delete the expense
    await FlatExpense.findByIdAndDelete(expenseId);

    // Final proper response
    return res.status(200).json(
      ApiResponse.success(
        {
          deletedExpenseId: expenseId,
          removedFromRent,
          removedAmount
        },
        "Flat expense deleted successfully"
      )
    );
  } catch (error) {
    console.error("❌ Error deleting flat expense:", error);
    return res.status(500).json(
      ApiResponse.error("Failed to delete flat expense", error.message)
    );
  }
});

//  Create Service Provider (Auth Required)

const createServices = asyncHandler(async (req, res) => {
  try {
    const user = req.user;

    if (!user || !["owner", "manager", "admin", "tenant"].includes(user.role?.toLowerCase())) {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. Please login to create a service provider."));
    }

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

    // Parse fields
    req.body.serviceCharges = parseMaybeJSON(req.body.serviceCharges);
    req.body.workingHours = parseMaybeJSON(req.body.workingHours);
    req.body.location = parseMaybeJSON(req.body.location);

    if (req.body.serviceRangeKm) {
      req.body.serviceRangeKm = Number(req.body.serviceRangeKm);
    }

    const {
      fullName,
      phoneNumber,
      dateOfBirth,
      gender,
      religion,
      serviceProvided,
      serviceType,
      serviceCharges,
      workingHours,
      serviceAreaAvailability,
      serviceRangeKm,
      location,
      licenseNumber,
      experience,
    } = req.body;

    // Required fields
    if (
      !fullName ||
      !phoneNumber ||
      !serviceProvided ||
      !serviceType ||
      !serviceCharges ||
      !workingHours ||
      !serviceAreaAvailability ||
      !serviceRangeKm ||
      !location
    ) {
      return res
        .status(400)
        .json(ApiResponse.error("All required service fields must be provided."));
    }

    // --------------------------------------------
    // ✅ Validate Working Hours Format
    // --------------------------------------------
    const validDays = [
      "Monday", "Tuesday", "Wednesday", "Thursday",
      "Friday", "Saturday", "Sunday"
    ];

    const formattedWorkingHours = {};

    for (const day of validDays) {
      const dayData = workingHours[day];

      if (!dayData) continue; // skip days not provided

      if (
        !dayData.start ||
        !dayData.end
      ) {
        return res.status(400).json(
          ApiResponse.error(`Working hours for ${day} must include start and end time.`)
        );
      }

      formattedWorkingHours[day] = {
        start: dayData.start,
        end: dayData.end,
      };
    }

    // --------------------------------------------
    // Upload Files
    // --------------------------------------------
    const uploads = req.s3Uploads || {};

    const getUploadUrl = (upload) => {
      if (!upload) return null;
      if (Array.isArray(upload)) return upload[0]?.url || null;
      return upload.url || null;
    };

    const profileImage = getUploadUrl(uploads.profileImage);
    const idProof = getUploadUrl(uploads.idProof);
    const addressProof = getUploadUrl(uploads.addressProof);
    const licenseNumberImage = getUploadUrl(uploads.licenseNumberImage);
    const panCard = getUploadUrl(uploads.panCard);

    // --------------------------------------------
    // Create Service Provider
    // --------------------------------------------

    const newService = await Service.create({
      createdBy: user._id,  // ✅ Added to track who created this service provider
      fullName,
      phoneNumber,
      dateOfBirth,
      gender,
      religion,
      profileImage,
      idProof,
      addressProof,
      licenseNumber,
      licenseNumberImage,
      panCard,
      experience: experience || null,
      serviceProvided,
      serviceType,
      serviceCharges,
      workingHours: formattedWorkingHours, // <-- updated
      serviceAreaAvailability,
      serviceRangeKm,
      serviceRangeKm,
      location: (() => {
        // 🌍 Normalize Location to GeoJSON Point
        let lat, lon;

        if (Array.isArray(location) && location.length === 2) {
          [lon, lat] = location;
        } else if (location && typeof location === "object") {
          if (Array.isArray(location.coordinates) && location.coordinates.length === 2) {
            [lon, lat] = location.coordinates;
          } else {
            lat = location.latitude || location.lat;
            lon = location.longitude || location.lng || location.lon;
          }
        }

        // Validate coordinates
        if (!lat || !lon || isNaN(lat) || isNaN(lon)) {
          throw new Error("Invalid location coordinates. Please provide valid latitude and longitude.");
        }

        return {
          type: "Point",
          coordinates: [Number(lon), Number(lat)], // [longitude, latitude]
        };
      })(),
      isVerified: user.role.toLowerCase() === "admin",
    });

    console.log("✅ Service Created Successfully:", newService._id, "Location:", newService.location);

    return res.status(201).json(
      ApiResponse.success(
        { service: newService },
        "Service provider added successfully"
      )
    );

  } catch (error) {
    console.error("❌ Error creating service:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to create service", error.message));
  }
});

//  Get All Services (Auth Required)

const getServices = asyncHandler(async (req, res) => {
  try {
    const user = req.user;

    if (!user || !["owner", "manager", "admin", "tenant"].includes(user.role?.toLowerCase())) {
      return res.status(403).json(ApiResponse.error("Unauthorized access"));
    }

    const filters = {}

    if (req.query.serviceProvided) {
      filters.serviceProvided = req.query.serviceProvided;
    }

    if (req.query.isAvailable !== undefined) {
      filters.isAvailable = req.query.isAvailable === "true";
    }

    const services = await Service.find(filters).sort({ createdAt: -1 });

    return res.status(200).json(
      ApiResponse.success(
        { services },               // <-- data
        "Services fetched successfully"  // <-- message
      )
    );

  } catch (error) {
    console.error("❌ Error fetching services:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch services", error.message));
  }
});

//  Update Service (Auth Required)

const updateServices = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { id } = req.params;

    if (!user || !["owner", "manager", "admin", "tenant"].includes(user.role?.toLowerCase())) {
      return res.status(403).json(ApiResponse.error("Unauthorized access"));
    }

    const existingService = await Service.findById(id);
    if (!existingService)
      return res.status(404).json(ApiResponse.error("Service not found"));

    // Parse JSON fields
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

    req.body.serviceCharges = parseMaybeJSON(req.body.serviceCharges);
    req.body.workingHours = parseMaybeJSON(req.body.workingHours);
    req.body.location = parseMaybeJSON(req.body.location);
    req.body.experience = parseMaybeJSON(req.body.experience);

    // ------------------------------
    // Format working hours (same as create)
    // ------------------------------
    let formattedWorkingHours = existingService.workingHours;

    if (req.body.workingHours) {
      const validDays = [
        "Monday", "Tuesday", "Wednesday", "Thursday",
        "Friday", "Saturday", "Sunday"
      ];

      formattedWorkingHours = {};

      for (const day of validDays) {
        const dayData = req.body.workingHours[day];
        if (!dayData) continue;

        if (!dayData.start || !dayData.end) {
          return res.status(400).json(
            ApiResponse.error(`Working hours for ${day} must include start & end time`)
          );
        }

        formattedWorkingHours[day] = {
          start: dayData.start,
          end: dayData.end,
        };
      }
    }

    // Handle files
    const uploads = req.s3Uploads || {};

    // ✅ Helper to extract URL from uploads (handles both array and object formats)
    const getUploadUrl = (upload) => {
      if (!upload) return null;
      if (Array.isArray(upload)) return upload[0]?.url || null;
      return upload.url || null;
    };

    const profileImage = getUploadUrl(uploads.profileImage);
    const idProof = getUploadUrl(uploads.idProof);
    const addressProof = getUploadUrl(uploads.addressProof);
    const licenseNumberImage = getUploadUrl(uploads.licenseNumberImage);
    const panCard = getUploadUrl(uploads.panCard);

    if (profileImage && existingService.profileImage) await deleteObjectByUrl(existingService.profileImage);
    if (idProof && existingService.idProof) await deleteObjectByUrl(existingService.idProof);
    if (addressProof && existingService.addressProof) await deleteObjectByUrl(existingService.addressProof);
    if (licenseNumberImage && existingService.licenseNumberImage) await deleteObjectByUrl(existingService.licenseNumberImage);
    if (panCard && existingService.panCard) await deleteObjectByUrl(existingService.panCard);

    const updatedData = {
      ...req.body,
      workingHours: formattedWorkingHours,
      experience: req.body.experience || existingService.experience,
      profileImage: profileImage || existingService.profileImage,
      idProof: idProof || existingService.idProof,
      addressProof: addressProof || existingService.addressProof,
      licenseNumberImage: licenseNumberImage || existingService.licenseNumberImage,
      panCard: panCard || existingService.panCard,
    };

    const updatedService = await Service.findByIdAndUpdate(id, updatedData, {
      new: true,
      runValidators: true,
    });

    return res
      .status(200)
      .json(ApiResponse.success(
        { service: updatedService },
        "Service updated successfully"
      ));

  } catch (error) {
    console.error("❌ Error updating service:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to update service", error.message));
  }
});

//  Delete Service (Auth Required)

const deleteServices = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { id } = req.params;

    if (!user || !["owner", "manager", "admin", "tenant"].includes(user.role?.toLowerCase())) {
      return res.status(403).json(ApiResponse.error("Unauthorized access"));
    }

    const service = await Service.findById(id);
    if (!service)
      return res.status(404).json(ApiResponse.error("Service not found"));

    if (service.profileImage) await deleteObjectByUrl(service.profileImage);
    if (service.idProof) await deleteObjectByUrl(service.idProof);
    if (service.addressProof) await deleteObjectByUrl(service.addressProof);
    if (service.licenseNumberImage) await deleteObjectByUrl(service.licenseNumberImage);
    if (service.panCard) await deleteObjectByUrl(service.panCard);

    await service.deleteOne();

    return res
      .status(200)
      .json(ApiResponse.success("Service deleted successfully"));
  } catch (error) {
    console.error("❌ Error deleting service:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to delete service", error.message));
  }
});

const getServiceProvided = asyncHandler(async (req, res) => {
  try {
    const serviceProvidedEnum =
      Service.schema.path("serviceProvided").enumValues;

    return res.status(200).json(
      ApiResponse.success(
        { serviceProvided: serviceProvidedEnum },
        "List of available services"
      )
    );
  } catch (error) {
    console.error("❌ Error fetching services:", error);
    throw new ApiError(500, "Failed to fetch service list");
  }
});

const getServiceDays = asyncHandler(async (req, res) => {
  try {
    const daysEnum =
      Service.schema.path("workingHours.days").caster.enumValues;

    return res.status(200).json(
      ApiResponse.success(
        { days: daysEnum },
        "List of available working days"
      )
    );
  } catch (error) {
    console.error("❌ Error fetching days:", error);
    throw new ApiError(500, "Failed to fetch working days");
  }
});

/**
 * 🚪 Logout API for Mobile
 * Removes specific refresh token from array (device-specific logout)
 * Or clears all tokens if logoutAll: true
 */
const logout = asyncHandler(async (req, res) => {
  try {
    const authUser = req.user;

    if (!authUser) {
      return res.status(401).json(
        ApiResponse.error("Unauthorized - Please login first")
      );
    }

    // Get options from request
    const fcmTokenToRemove = req.body?.FcmToken || req.body?.FcmTokens || null;
    const refreshTokenToRemove = req.body?.refreshToken || req.header("x-refresh-token") || null;
    const logoutAll = req.body?.logoutAll === true;

    // Build the update query
    const updateQuery = {};

    // If FCM token provided, remove it from array
    if (fcmTokenToRemove) {
      if (!updateQuery.$pull) updateQuery.$pull = {};
      updateQuery.$pull.FcmTokens = fcmTokenToRemove;
      console.log(`🗑️ FCM Token to remove for ${authUser.role}: ${fcmTokenToRemove}`);
    }

    if (logoutAll) {
      // Clear ALL refresh tokens (logout from all devices)
      updateQuery.$set = { refreshTokens: [] };
      console.log(`🚪 Logging out ${authUser.role} from ALL devices`);
    } else if (refreshTokenToRemove) {
      // Remove specific refresh token (device-specific logout)
      if (!updateQuery.$pull) updateQuery.$pull = {};
      updateQuery.$pull.refreshTokens = { token: refreshTokenToRemove };
      console.log(`🚪 Logging out ${authUser.role} from specific device`);
    } else {
      // No token specified - just remove FCM token if provided
      console.log(`⚠️ No refresh token provided for logout - only FCM token removed`);
    }

    // Update based on role
    const { User } = await import("../models/users/User.model.js");
    await User.findByIdAndUpdate(authUser._id, updateQuery);

    console.log(`✅ User logged out: ${authUser.role} - ${authUser.phone}`);

    return res.status(200).json(
      ApiResponse.success(
        null,
        logoutAll ? "Logged out from all devices successfully" : "Logged out successfully"
      )
    );
  } catch (error) {
    console.error("❌ Error in logout:", error);
    return res.status(500).json(
      ApiResponse.error("Failed to logout", error.message)
    );
  }
});

/**
 * 🏠 GET /flat/getVacantFlats/:buildingId
 * Get vacant flats (no tenant) by building ID
 * - Owner: All vacant flats in their building
 * - Manager: Only vacant flats from assigned flats
 */
const getVacantFlats = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { buildingId } = req.params;

    if (!user) {
      return res.status(401).json(ApiResponse.error("Unauthorized"));
    }

    if (!mongoose.Types.ObjectId.isValid(buildingId)) {
      return res.status(400).json(ApiResponse.error("Invalid Building ID"));
    }

    const building = await BuildingModel.findById(buildingId);
    if (!building) {
      return res.status(404).json(ApiResponse.error("Building not found"));
    }

    const type = String(req.query.type || req.query.usageType || "").toLowerCase();

    let flatFilter = {
      building: buildingId,
      isAvailable: true, // ✅ Exclude flats with Pending Acceptance assignments
      $or: [
        { tenant: null },
        { tenant: { $exists: false } }
      ]
    };

    if (type === "lease") {
      flatFilter.usageType = "Lease";
    } else if (type === "rent") {
      flatFilter.usageType = "Rent";
    }

    // If Manager, filter only assigned flats for this building
    if (user.role === "Manager") {
      const manager = await Manager.findOne({ _id: user._id });
      if (!manager) {
        return res.status(200).json(
          ApiResponse.success({ floors: [] }, "Manager not found")
        );
      }

      // Get assigned flat IDs from assignedProperties for this specific building
      let assignedFlatIds = [];

      // Check assignedProperties array
      if (manager.assignedProperties && manager.assignedProperties.length > 0) {
        const buildingProperty = manager.assignedProperties.find(
          (prop) => prop.building?.toString() === buildingId
        );
        if (buildingProperty && buildingProperty.flats) {
          assignedFlatIds = buildingProperty.flats.map(id => id.toString());
        }
      }

      // Also check managedFlats if exists (for backward compatibility)
      if (manager.managedFlats && manager.managedFlats.length > 0) {
        manager.managedFlats.forEach(id => {
          if (!assignedFlatIds.includes(id.toString())) {
            assignedFlatIds.push(id.toString());
          }
        });
      }

      if (assignedFlatIds.length === 0) {
        return res.status(200).json(
          ApiResponse.success({ floors: [] }, "No assigned flats found for this building")
        );
      }

      flatFilter._id = { $in: assignedFlatIds };
    } else if (user.role === "Owner") {
      // Verify owner owns this building
      if (building.owner.toString() !== user._id.toString()) {
        return res.status(403).json(ApiResponse.error("You don't own this building"));
      }
    } else {
      return res.status(403).json(ApiResponse.error("Access denied"));
    }

    const vacantFlats = await FlatModel.find(flatFilter)
      .select("_id flatNumber floorNumber floorLabel flatType isAvailable rent securityDeposit rentNegotiable maintenanceCharges leaseAmount leaseMaintenanceAmount usageType")
      .sort({ floorNumber: 1, flatNumber: 1 });

    // Group by floor
    const grouped = building.floors.map((floor) => {
      return {
        floorNumber: floor.floorNumber,
        floorLabel: floor.floorLabel,
        flats: vacantFlats
          .filter((f) => f.floorNumber === floor.floorNumber)
          .map((f) => ({
            flatId: f._id,
            flatNumber: f.flatNumber,
            flatType: f.flatType,
            isAvailable: f.isAvailable,
            usageType: f.usageType || "Rent",
            rent: f.rent,
            securityDeposit: f.securityDeposit,
            rentNegotiable: f.rentNegotiable || false,
            maintenanceCharges: f.maintenanceCharges || 0,
            leaseAmount: f.leaseAmount || 0,
            leaseMaintenanceAmount: f.leaseMaintenanceAmount || 0,
          })),
      };
    }).filter(floor => floor.flats.length > 0); // Only show floors with vacant flats

    return res.status(200).json(
      ApiResponse.success(
        {
          totalVacant: vacantFlats.length,
          floors: grouped,
        },
        "Vacant flats fetched successfully"
      )
    );

  } catch (error) {
    console.error("❌ Error fetching vacant flats:", error);
    return res.status(500).json(ApiResponse.error("Failed to fetch vacant flats", error.message));
  }
});

/**
 * @desc    Validate session - Check if device refresh token matches MongoDB
 * @route   POST /api/user/validate-session
 * @access  Public (no JWT required, uses refresh token)
 * @body    { refreshToken: string }
 * @returns { isValid: boolean } or 401 if invalid
 */
const validateSession = asyncHandler(async (req, res) => {
  try {
    const { refreshToken } = req.body;

    if (!refreshToken) {
      return res.status(400).json(
        ApiResponse.error("Refresh token is required")
      );
    }

    // Verify the refresh token
    let decoded;
    try {
      decoded = jwt.verify(refreshToken, process.env.REFRESH_TOKEN_SECRET);
    } catch (err) {
      // Token is expired or invalid
      return res.status(401).json(
        ApiResponse.error("Session expired. Please login again.", { isValid: false })
      );
    }

    const { _id } = decoded;

    // Find user across all collections
    let user = await Owner.findById(_id);
    if (!user) user = await Manager.findById(_id);
    if (!user) user = await Tenant.findById(_id);

    if (!user) {
      return res.status(401).json(
        ApiResponse.error("User not found. Please login again.", { isValid: false })
      );
    }

    // Check if the refresh token exists in the user's refreshTokens array
    if (!user.refreshTokens || user.refreshTokens.length === 0) {
      return res.status(401).json(
        ApiResponse.error("Session invalid. Please login again.", { isValid: false })
      );
    }

    const tokenExists = user.refreshTokens.some(t => t.token === refreshToken);

    if (!tokenExists) {
      // Token not found - another device has logged in
      return res.status(401).json(
        ApiResponse.error("Session invalid. You have been logged out because another device logged in.", { isValid: false })
      );
    }

    // Check if user is blocked
    if (user.isBlocked === true) {
      return res.status(403).json(
        ApiResponse.error("Your account is blocked. Please contact the admin.", { isValid: false })
      );
    }

    // Session is valid
    return res.status(200).json(
      ApiResponse.success(
        { isValid: true },
        "Session is valid"
      )
    );

  } catch (error) {
    console.error("❌ Error in validateSession:", error);
    return res.status(500).json(
      ApiResponse.error("Failed to validate session", error.message)
    );
  }
});

/**
 * 🧰 GET MY SERVICE PROVIDERS login user
 */
const getMyServiceProviders = asyncHandler(async (req, res) => {
  try {
    const user = req.user;

    if (!user || !["Owner", "Manager", "Tenant"].includes(user.role)) {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied."));
    }

    // Pagination
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 10;
    const skip = (page - 1) * limit;

    // Search filter
    const search = req.query.search ? req.query.search.trim() : "";
    const serviceType = req.query.serviceType || null;

    // Build query
    const query = { createdBy: user._id };

    if (search) {
      query.$or = [
        { fullName: { $regex: search, $options: "i" } },
        { serviceProvided: { $regex: search, $options: "i" } },
        { serviceAreaAvailability: { $regex: search, $options: "i" } },
        { phoneNumber: { $regex: search, $options: "i" } },
      ];
    }

    if (serviceType) {
      query.serviceProvided = serviceType;
    }

    // Get total count
    const totalProviders = await Service.countDocuments(query);

    // Fetch service providers
    const serviceProviders = await Service.find(query)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean();

    // Format response like getNearbyServiceProviders
    const providers = serviceProviders.map(provider => ({
      _id: provider._id,
      fullName: provider.fullName,
      phoneNumber: provider.phoneNumber,
      serviceProvided: provider.serviceProvided,
      serviceType: provider.serviceType,
      serviceCharges: provider.serviceCharges,
      workingHours: provider.workingHours,
      serviceAreaAvailability: provider.serviceAreaAvailability,
      serviceRangeKm: provider.serviceRangeKm,
      profileImage: provider.profileImage,
      isVerified: provider.isVerified,
      isAvailable: provider.isAvailable,
      experience: provider.experience,
      gender: provider.gender,
      location: provider.location ? {
        latitude: provider.location.coordinates?.[1] || null,
        longitude: provider.location.coordinates?.[0] || null,
      } : null,
      createdAt: provider.createdAt,
    }));

    return res.status(200).json(
      ApiResponse.success(
        {
          totalProviders,
          providers,
        },
        "Your service providers retrieved successfully",
        {
          pagination: {
            page,
            limit,
            totalProviders,
            totalPages: Math.ceil(totalProviders / limit),
          },
        }
      )
    );

  } catch (error) {
    console.error("❌ Error fetching my service providers:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch service providers", error.message));
  }
});

/**
 * 🧰 GET SERVICE PROVIDER BY ID
 */
const getServiceProviderById = asyncHandler(async (req, res) => {
  try {
    const { id } = req.params;

    if (!id) {
      return res.status(400).json(ApiResponse.error("Service provider ID is required"));
    }

    const serviceProvider = await Service.findById(id).lean();

    if (!serviceProvider) {
      return res.status(404).json(ApiResponse.error("Service provider not found"));
    }

    return res.status(200).json(
      ApiResponse.success(serviceProvider, "Service provider details fetched successfully")
    );

  } catch (error) {
    console.error("❌ Error fetching service provider:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch service provider", error.message));
  }
});

/**
 * 🚫 Check Block Status API
 * Checks if the logged-in user is blocked or inactive
 * If blocked/inactive: Clears all FCM tokens and refresh tokens, returns shouldLogout: true
 * If active: Returns shouldLogout: false
 */
const checkBlockStatus = asyncHandler(async (req, res) => {
  try {
    const authUser = req.user;

    if (!authUser) {
      return res.status(401).json(
        ApiResponse.error("Unauthorized - Please login first")
      );
    }

    // Get fresh user data from database
    const { User } = await import("../models/users/User.model.js");
    const user = await User.findById(authUser._id);

    if (!user) {
      return res.status(404).json(
        ApiResponse.error("User not found", { shouldLogout: true })
      );
    }

    // Check if user is blocked or inactive
    const isBlocked = user.isBlocked === true;
    const isInactive = user.isActive === false;

    if (isBlocked || isInactive) {
      // Clear ALL FCM tokens and refresh tokens
      await User.findByIdAndUpdate(user._id, {
        $set: {
          FcmTokens: [],
          refreshTokens: [],
        }
      });

      const message = isBlocked
        ? "Your account has been blocked. Please contact support."
        : "Your account is inactive. Please contact support.";

      console.log(`🚫 User ${user.role} (${user.phone}) is ${isBlocked ? 'blocked' : 'inactive'} - tokens cleared`);

      return res.status(403).json(
        ApiResponse.error(message, {
          shouldLogout: true,
          reason: isBlocked ? "blocked" : "inactive",
        })
      );
    }

    // User is active and not blocked
    return res.status(200).json(
      ApiResponse.success(
        {
          shouldLogout: false,
          isActive: true,
          isBlocked: false,
        },
        "Account is active"
      )
    );

  } catch (error) {
    console.error("❌ Error in checkBlockStatus:", error);
    return res.status(500).json(
      ApiResponse.error("Failed to check block status", error.message)
    );
  }
});

/**
 * DELETE /auth/account
 * Deletes the logged-in user's account (Owner, Manager, or Tenant).
 * Admin cannot use this; use admin flows to manage users.
 * Rehotra ID is NOT deleted (Rehotraid collection is untouched) so when the user
 * registers or is created again with the same Aadhaar + role, they get the same rehotraID.
 */
const deleteAccount = asyncHandler(async (req, res) => {
  const user = req.user;
  if (!user || !user._id) {
    return res.status(401).json(ApiResponse.error("Unauthorized"));
  }

  const role = (user.role || "").toLowerCase();
  if (!["owner", "manager", "tenant"].includes(role)) {
    return res.status(403).json(
      ApiResponse.error("Account deletion is not allowed for this role. Use admin panel if needed.")
    );
  }

  const userId = user._id;
  let deleted = null;

  // Only delete the user document. Do NOT delete Rehotraid – same rehotraID is reused on re-register/create.
  if (role === "tenant") {
    const tenant = await Tenant.findById(userId);
    if (tenant) {
      if (tenant.profilePhoto) await deleteObjectByUrl(tenant.profilePhoto);
      if (tenant.idProof) await deleteObjectByUrl(tenant.idProof);
      if (tenant.addressProof) await deleteObjectByUrl(tenant.addressProof);
      if (tenant.panCard) await deleteObjectByUrl(tenant.panCard);
      if (tenant.bankDetails?.signature) await deleteObjectByUrl(tenant.bankDetails.signature);
      if (tenant.familyDetails && Array.isArray(tenant.familyDetails)) {
        for (const member of tenant.familyDetails) {
          if (member.familyPhoto) await deleteObjectByUrl(member.familyPhoto);
        }
      }
      deleted = await Tenant.findByIdAndDelete(userId);
    }
  } else if (role === "manager") {
    const manager = await Manager.findById(userId);
    if (manager) {
      if (manager.profilePhoto) await deleteObjectByUrl(manager.profilePhoto);
      if (manager.idProof) await deleteObjectByUrl(manager.idProof);
      if (manager.addressProof) await deleteObjectByUrl(manager.addressProof);
      if (manager.panCard) await deleteObjectByUrl(manager.panCard);
      if (manager.bankDetails?.signature) await deleteObjectByUrl(manager.bankDetails.signature);
      deleted = await Manager.findByIdAndDelete(userId);
    }
  } else if (role === "owner") {
    const owner = await Owner.findById(userId);
    if (owner) {
      if (owner.profilePhoto) await deleteObjectByUrl(owner.profilePhoto);
      if (owner.idProof) await deleteObjectByUrl(owner.idProof);
      if (owner.addressProof) await deleteObjectByUrl(owner.addressProof);
      if (owner.panCard) await deleteObjectByUrl(owner.panCard);
      if (owner.bankDetails?.signature) await deleteObjectByUrl(owner.bankDetails.signature);
      deleted = await Owner.findByIdAndDelete(userId);
    }
  }

  if (!deleted) {
    return res.status(404).json(ApiResponse.error("Account not found or already deleted."));
  }

  return res.status(200).json(
    ApiResponse.success(
      { deleted: true, role: user.role },
      "Account deleted successfully"
    )
  );
});

export const commonController = {
  sendOtp,
  verifyOtp,
  createTenant,
  createRehotraid,
  verifyRehotraid,
  refreshAccessToken,
  validateSession,
  logout,
  checkBlockStatus, // ✅ Check if user is blocked/inactive
  deleteAccount,
  createServices,
  getServices,
  updateServices,
  deleteServices,
  getFlatsByBuilding,
  assignTenant,
  updateAssignedTenant,
  unassignTenant,
  addBachelorToSharedFlat,
  unassignRoommate,
  addFlatExpense,
  getServiceTypes,
  getFlatExpenses,
  updateFlatExpense,
  deleteFlatExpense,
  getServiceProvided,
  getServiceDays,
  getTenantById,
  getVacantFlats,
  getMyServiceProviders,
  getServiceProviderById,
};
