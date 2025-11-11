import { asyncHandler } from "../utils/asyncHandler.js";
import { generateSMSOtp } from "../utils/sms/generateRandomCode.js";
import { ApiError } from "../utils/ApiError.js";
import Otp from "../models/users/Otp.model.js";
import ApiResponse from "../utils/ApiResponse.js";
import { Owner } from "../models/users/Owner.model.js";
import { Manager } from "../models/users/Manager.model.js";
import { Tenant } from "../models/users/Tenant.model.js";
import { validateVerifyOtp } from "../validation/ownerValidatior.validation.js";
import { Rehotraid } from "../models/users/Rehotraid.model.js";
import { User } from "../models/users/User.model.js";
import Service from "../models/Services.js";
import FlatModel from "../models/Flat.model.js";
import BuildingModel from "../models/Building.model.js";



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

    // Normalize role to lowercase and validate
    const normalizedRole = role.toString().toLowerCase().trim();
    const validRoles = ["owner", "manager", "tenant"];
    
    if (!validRoles.includes(normalizedRole)) {
      return res.status(400).json(ApiResponse.error(
        `Invalid role provided. Must be one of: ${validRoles.join(', ')}`
      ));
    }

    // Normalize phone number
    const normalizedPhone = phone.toString().trim();

    // Check if phone exists in the corresponding model based on role
    let userExists = false;
    
    if (normalizedRole === "owner") {
      const owner = await Owner.findOne({ phone: normalizedPhone });
      userExists = !!owner;
    } else if (normalizedRole === "manager") {
      const manager = await Manager.findOne({ phone: normalizedPhone });
      userExists = !!manager;
    } else if (normalizedRole === "tenant") {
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

    await Otp.create({
      phone: normalizedPhone,
      otp,
      role: normalizedRole,
    });

    // Uncomment and implement actual SMS sending when ready
    // await sendSms(normalizedPhone, `Your OTP is ${otp}`);
    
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
    const currentTime = new Date();

    console.log('🔑 Verifying OTP with:', { phone, otp, role, currentTime });

    // Allow fixed demo OTP
    const isDemoOtp = otp === "123456";
    let otpRecord = null;

    if (!isDemoOtp) {
      otpRecord = await Otp.findOne({ phone, otp, role });
      if (!otpRecord) {
        return res.status(400).json(ApiResponse.error("Invalid OTP or already used"));
      }

      if (otpRecord.verified) {
        return res.status(400).json(ApiResponse.error("This OTP has already been used. Please request a new one."));
      }

      if (otpRecord.expiresAt < currentTime) {
        await Otp.findByIdAndDelete(otpRecord._id);
        return res.status(400).json(ApiResponse.error("OTP has expired. Please request a new one."));
      }

      // Mark OTP as verified and cleanup
      otpRecord.verified = true;
      await otpRecord.save();
      await Otp.deleteMany({ phone, role, _id: { $ne: otpRecord._id } });
    } else {
      console.log("⚙️ Using demo OTP 123456 (skip DB check)");
    }

    // === Role-specific handling ===
    if (role === "owner") {
      const user = await Owner.findOne({ phone }).select("-refreshToken -__v");
      if (!user) return res.status(404).json(ApiResponse.error("Owner record not found"));

      const accessToken = user.generateAccessToken();
      const refreshToken = user.generateRefreshToken();

      user.refreshToken = refreshToken;
      await user.save();

      const cleanUser = user.toObject();
      delete cleanUser.refreshToken;

      return res.json(
        ApiResponse.success(
          { owner: cleanUser, accessToken },
          isDemoOtp ? "✅ Demo OTP verified successfully (Owner)" : "OTP verified successfully (Owner)"
        )
      );
    }

    if (role === "manager" || role === "tenant") {
      // For manager/tenant, just verify OTP success - don't return any data
      // User will need to verify Rehotra ID in next step
      return res.json(
        ApiResponse.success(
          null,
          isDemoOtp
            ? "✅ Demo OTP verified successfully. Please verify the Rehotra ID."
            : "OTP verified successfully. Please verify the Rehotra ID."
        )
      );
    }

    return res.status(400).json(ApiResponse.error("Invalid role"));
  } catch (error) {
    console.error("❌ Error in verifyOtp:", error);
    return res.status(500).json(ApiResponse.error("Failed to verify OTP"));
  }
});



const createTenant = asyncHandler(async (req, res) => {
});

const createRehotraid = asyncHandler(async (req, res) => {
  try {
    const { aadharCard, role } = req.body;
    const user = req.user; // Added from verifyJWT middleware

    // ✅ Step 1: Check if user is logged in
    if (!user) {
      return res
        .status(401)
        .json(ApiResponse.error("Unauthorized. Please log in first."));
    }

    // ✅ Step 2: Only allow Owners to create Rehotra IDs
    if (user.role !== "Owner") {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. Only owners can create Rehotra IDs."));
    }

    // ✅ Step 3: Basic validation
    if (!aadharCard || !role) {
      return res
        .status(400)
        .json(ApiResponse.error("Aadhar card and role are required."));
    }

    // ✅ Step 4: Validate role (Rehotra ID can be for Owner/Manager/Tenant)
    const roleMap = { owner: "O", manager: "M", tenant: "T" };
    if (!roleMap[role]) {
      return res.status(400).json(ApiResponse.error("Invalid role."));
    }

    // ✅ Step 5: Check for existing Rehotra ID
    const existingRehotra = await Rehotraid.findOne({
      aaddharCard: aadharCard,
      role,
    });

    if (existingRehotra) {
      return res
        .status(200)
        .json(ApiResponse.success(existingRehotra, "Existing Rehotra ID already exists for this Aadhaar & role."));
    }

    // ✅ Step 6: Generate new Rehotra ID
    const totalUsers = await Rehotraid.countDocuments();
    const last4 = aadharCard.slice(-4);
    const rehotraidId = `${last4}R${roleMap[role]}${(totalUsers + 1)
      .toString()
      .padStart(3, "0")}`;

    // ✅ Step 7: Save to DB
    const newRehotraid = await Rehotraid.create({
      rehotraidId,
      role,
      aaddharCard: aadharCard,
      createdBy: user._id, // 👈 optional — track which owner created it
    });

    return res
      .status(201)
      .json(ApiResponse.success(newRehotraid, "New Rehotra ID created successfully"));
  } catch (error) {
    console.error("❌ Error creating Rehotra ID:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Server error while creating Rehotra ID"));
  }
});

const verifyRehotraid = asyncHandler(async (req, res) => {
  try {
    // ✅ Get validated data from request
    const { rehotraID } = req.validatedBody || req.body;

    // ✅ Basic validation
    if (!rehotraID) {
      return res.status(400).json(ApiResponse.error("Rehotra ID is required"));
    }

    // ✅ Find Rehotra ID record
    const rehotraRecord = await Rehotraid.findOne({ 
      rehotraidId: rehotraID.trim()
    });

    if (!rehotraRecord) {
      return res.status(404).json(ApiResponse.error("Invalid Rehotra ID. Please check and try again."));
    }

    const normalizedRole = rehotraRecord.role.toLowerCase();

    // ✅ Only allow manager and tenant roles
    if (!["manager", "tenant"].includes(normalizedRole)) {
      return res.status(403).json(ApiResponse.error("Rehotra ID verification is only for manager or tenant"));
    }

    // ✅ Find the user by matching rehotraID with the role
    const UserModel = normalizedRole === "manager" ? Manager : Tenant;
    const user = await UserModel.findOne({ 
      rehotraID: rehotraID.trim()
    }).select("-refreshToken -__v");

    if (!user) {
      return res.status(404).json(ApiResponse.error(`${normalizedRole} record not found for this Rehotra ID`));
    }

    // ✅ Generate tokens
    const accessToken = user.generateAccessToken();
    const refreshToken = user.generateRefreshToken();

    user.refreshToken = refreshToken;
    await user.save();

    // ✅ Prepare response data
    const cleanUser = user.toObject();
    delete cleanUser.refreshToken;

    const responseData = {
      [normalizedRole]: cleanUser,
      accessToken,
    };

    return res.json(
      ApiResponse.success(
        responseData,
        `Rehotra ID verified successfully. Welcome, ${cleanUser.fullName}!`
      )
    );
  } catch (error) {
    console.error("❌ Error in verifyRehotraid:", error);
    return res.status(500).json(ApiResponse.error("Failed to verify Rehotra ID"));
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
    if (!building)
      return res
        .status(404)
        .json(ApiResponse.error("Building not found or not owned by you."));

    const flats = await FlatModel.find({ building: buildingId })
      .select("_id flatNumber floorNumber floorLabel isAvailable")
      .sort({ floorNumber: 1, flatNumber: 1 });

    // Group flats by floor for UI
    const grouped = flats.reduce((acc, flat) => {
      const floorKey = flat.floorLabel || `Floor ${flat.floorNumber}`;
      if (!acc[floorKey]) acc[floorKey] = [];
      acc[floorKey].push(flat);
      return acc;
    }, {});

    return res
      .status(200)
      .json(ApiResponse.success("Flats fetched successfully", grouped));
  } catch (error) {
    console.error("❌ Error fetching flats:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch flats", error.message));
  }
});

const assignTenant = asyncHandler(async (req, res) => {
  try {
    const user = req.user; // owner or manager
    const { buildingId, flatId, tenantId, rentAmount, leaseEnd, conditions, parking } = req.body;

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
      return res
        .status(400)
        .json(
          ApiResponse.error(
            "Tenant maritalStatus is required (Bachelor or Family) before assignment."
          )
        );
    }

    // ==============================
    // 👥 Bachelor-sharing logic
    // ==============================
    // Allow multiple tenants only if flat.preferences.maritalStatus.Bachelor === true
    const prefs = flat.preferences || {};
    const allowsBachelorShare = prefs?.maritalStatus?.Bachelor === true;
    const allowsFamily = prefs?.maritalStatus?.Family === true;
    const enforceMaritalRules = allowsBachelorShare || allowsFamily;

    // Validate tenant marital status against preferences when enabled
    if (enforceMaritalRules) {
      if (tenant.maritalStatus === "Bachelor" && !allowsBachelorShare) {
        return res
          .status(400)
          .json(ApiResponse.error("Bachelors are not allowed for this flat as per preferences."));
      }
      if (tenant.maritalStatus === "Family" && !allowsFamily) {
        return res
          .status(400)
          .json(ApiResponse.error("Family tenants are not allowed for this flat as per preferences."));
      }
    }

    // Count current active occupants using totalMembers to respect capacity
    const activeTenants = await Tenant.find({ flat: flatId, isActiveTenant: true }).select(
      "maritalStatus totalMembers"
    );
    const currentMembers = activeTenants.reduce(
      (sum, t) => sum + (Number(t.totalMembers) || 1),
      0
    );

    const incomingMembers = Number(conditions?.totalMembers) || 1;
    const newTotalMembers = currentMembers + incomingMembers;

    // If flat is already partially or fully occupied
    if (activeTenants.length > 0) {
      // If bachelor sharing not allowed, then any existing tenant makes the flat unavailable
      if (!allowsBachelorShare) {
        return res
          .status(400)
          .json(ApiResponse.error("This flat is already occupied and does not allow bachelor sharing."));
      }

      // Shared flats must only host bachelors
      const hasFamilyOccupant = activeTenants.some((t) => t.maritalStatus === "Family");
      if (hasFamilyOccupant) {
        return res
          .status(400)
          .json(ApiResponse.error("This flat is occupied by a family. Additional tenants are not allowed."));
      }

      if (tenant.maritalStatus !== "Bachelor") {
        return res
          .status(400)
          .json(ApiResponse.error("Only Bachelor tenants can be assigned to a shared flat."));
      }
    } else {
      // First occupant rules
      if (tenant.maritalStatus === "Family") {
        // For family, ensure total members do not exceed capacity
        if (incomingMembers > flat.membersAllowed) {
          return res
            .status(400)
            .json(
              ApiResponse.error(
                `Members allowed exceeded. Capacity: ${flat.membersAllowed}, requested: ${incomingMembers}`
              )
            );
        }
      } else if (tenant.maritalStatus === "Bachelor") {
        // For first bachelor, require that bachelor sharing be on
        if (!allowsBachelorShare) {
          return res
            .status(400)
            .json(ApiResponse.error("Bachelor sharing is not enabled for this flat."));
        }
      }
    }

    // Capacity check for all cases (sum of members cannot exceed allowed)
    if (newTotalMembers > flat.membersAllowed) {
      return res
        .status(400)
        .json(
          ApiResponse.error(
            `Members allowed exceeded. Capacity: ${flat.membersAllowed}, current: ${currentMembers}, incoming: ${incomingMembers}`
          )
        );
    }

    // ✅ Assign flat and building
    tenant.building = buildingId;
    tenant.flat = flatId;
    tenant.owner = flat.owner;
    tenant.manager = flat.manager || null;
    
    // ✅ Set rent details
    tenant.rentAmount = rentAmount;
    tenant.leaseStart = conditions?.rentStartDate || new Date();
    tenant.leaseEnd = leaseEnd || null;
    tenant.rentDueDay = conditions?.rentDueDay || 5;
    
    // ✅ Set parking info with defaults
    tenant.parking = {
      car: parking?.car || false,
      bike: parking?.bike || false,
      auto: parking?.auto || false,
    };
    
    // ✅ Set stay info with defaults
    tenant.totalMembers = conditions?.totalMembers || 1;
    tenant.petsAllowed = conditions?.petsAllowed || false;
    tenant.foodPreference = conditions?.foodPreference || "No Preference";
    
    // ✅ Set conditions with defaults
    tenant.conditions = {
      rentIncreaseAfterMonths: conditions?.rentIncreaseAfterMonths || 12,
      rentIncreaseType: conditions?.rentIncreaseType || "Percent",
      rentIncreaseValue: conditions?.rentIncreaseValue || 0,
      paymentMode: conditions?.paymentMode || "Postpaid",
      advanceAmount: conditions?.advanceAmount || 0,
      advanceDate: conditions?.advanceDate || null,
      moveInDate: conditions?.moveInDate || new Date(),
      rentStartDate: conditions?.rentStartDate || new Date(),
      leaseType: conditions?.leaseType || "Until Tenant Leaves",
      lastIncreaseDate: null,
    };
    
    // ✅ Set status
    tenant.isActiveTenant = true;
    tenant.rentStatus = "Pending";

    await tenant.save();

    // ✅ Update flat status based on capacity and rules
    // If family assigned, make flat unavailable for further tenants
    if (tenant.maritalStatus === "Family") {
      flat.isAvailable = false;
    } else {
      // Bachelor sharing: available until capacity is fully reached
      flat.isAvailable = newTotalMembers < flat.membersAllowed;
    }
    flat.tenant = tenant._id; // keep latest tenant reference for compatibility
    await flat.save();

    // 🧩 Update building stats
    await building.updateFlatStats();

    return res.status(200).json(ApiResponse.success("Tenant assigned successfully", {
      tenantId: tenant._id,
      flatId: flat._id,
      buildingId: building._id,
      rentAmount,
      conditions,
    }));
  } catch (error) {
    console.error("❌ Error assigning tenant:", error);
    return res.status(500).json(ApiResponse.error("Failed to assign tenant", error.message));
  }
});



/**
 *Create Service Provider (Auth Required)
 */
const createServices = asyncHandler(async (req, res) => {
  try {
    const user = req.user; // from verifyJWT middleware

    // ✅ Allow only logged-in users (Owner, Manager, Admin)
    if (!user || !["owner", "manager", "admin"].includes(user.role?.toLowerCase())) {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. Please login to create a service provider."));
    }

    // 🧠 Helper to safely parse JSON strings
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

    // 🧩 Normalize nested fields for form-data uploads
    req.body.serviceCharges = parseMaybeJSON(req.body.serviceCharges);
    req.body.workingHours = parseMaybeJSON(req.body.workingHours);

    // convert number fields if they come as strings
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
    } = req.body;

    // ✅ Validate required fields
    if (
      !fullName ||
      !phoneNumber ||
      !serviceProvided ||
      !serviceType ||
      !serviceCharges ||
      !workingHours ||
      !serviceAreaAvailability ||
      !serviceRangeKm
    ) {
      return res
        .status(400)
        .json(ApiResponse.error("All required service fields must be provided."));
    }

    // ✅ Handle uploaded images (S3)
    const uploads = req.s3Uploads || {};
    const profileImage = uploads.profileImage?.[0]?.url || null;
    const idProof = uploads.idProof?.[0]?.url || null;
    const addressProof = uploads.addressProof?.[0]?.url || null;
    const licenseNumberImage = uploads.licenseNumberImage?.[0]?.url || null;
    const panCard = uploads.panCard?.[0]?.url || null;

    // ✅ Create service record
    const newService = await Service.create({
      fullName,
      phoneNumber,
      dateOfBirth,
      gender,
      religion,
      profileImage,
      idProof,
      addressProof,
      licenseNumberImage,
      panCard,
      serviceProvided,
      serviceType,
      serviceCharges,
      workingHours,
      serviceAreaAvailability,
      serviceRangeKm,
      isVerified: user.role.toLowerCase() === "admin", // auto verify if admin adds
    });

    return res
      .status(201)
      .json(ApiResponse.success("Service provider added successfully", newService));
  } catch (error) {
    console.error("❌ Error creating service:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to create service", error.message));
  }
});


/**
 * Get All Services (Auth Required)
 */
const getServices = asyncHandler(async (req, res) => {
  try {
    const user = req.user;

    if (!user || !["owner", "manager", "admin"].includes(user.role?.toLowerCase())) {
      return res.status(403).json(ApiResponse.error("Unauthorized access"));
    }

    const filters = {};
    if (req.query.serviceProvided)
      filters.serviceProvided = req.query.serviceProvided;
    if (req.query.isAvailable !== undefined)
      filters.isAvailable = req.query.isAvailable === "true";

    const services = await Service.find(filters).sort({ createdAt: -1 });

    return res
      .status(200)
      .json(ApiResponse.success("Services fetched successfully", services));
  } catch (error) {
    console.error("❌ Error fetching services:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch services", error.message));
  }
});

/**
 * 🛠️ Update Service (Auth Required)
 */
const updateServices = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { id } = req.params;

    if (!user || !["owner", "manager", "admin"].includes(user.role?.toLowerCase())) {
      return res.status(403).json(ApiResponse.error("Unauthorized access"));
    }

    const existingService = await Service.findById(id);
    if (!existingService)
      return res.status(404).json(ApiResponse.error("Service not found"));

    const uploads = req.s3Uploads || {};
    const updatedData = {
      ...req.body,
      profileImage: uploads.profileImage?.[0]?.url || existingService.profileImage,
      idProof: uploads.idProof?.[0]?.url || existingService.idProof,
      addressProof: uploads.addressProof?.[0]?.url || existingService.addressProof,
      licenseNumberImage:
        uploads.licenseNumberImage?.[0]?.url || existingService.licenseNumberImage,
      panCard: uploads.panCard?.[0]?.url || existingService.panCard,
    };

    const updatedService = await Service.findByIdAndUpdate(id, updatedData, {
      new: true,
      runValidators: true,
    });

    return res
      .status(200)
      .json(ApiResponse.success("Service updated successfully", updatedService));
  } catch (error) {
    console.error("❌ Error updating service:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to update service", error.message));
  }
});

/**
 * 🗑️ Delete Service (Auth Required)
 */
const deleteServices = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { id } = req.params;

    if (!user || !["owner", "manager", "admin"].includes(user.role?.toLowerCase())) {
      return res.status(403).json(ApiResponse.error("Unauthorized access"));
    }

    const service = await Service.findById(id);
    if (!service)
      return res.status(404).json(ApiResponse.error("Service not found"));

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




export const commonController = {
  sendOtp,
  verifyOtp,
  createTenant,
  createRehotraid,
  verifyRehotraid,
  createServices,
  getServices,
  updateServices,
  deleteServices,
  getFlatsByBuilding,
  assignTenant
};