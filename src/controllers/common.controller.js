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


export const verifyOtp = asyncHandler(async (req, res) => {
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
      const model = role === "manager" ? Manager : Tenant;
      const user = await model.findOne({ phone });
      if (!user) {
        return res.status(404).json(ApiResponse.error(`${role} record not found for this phone number`));
      }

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


const createRehotraid = async (req, res) => {
  try {
    const { aadharCard, role } = req.body;

    // ✅ Basic validation
    if (!aadharCard || !role) {
      return res.status(400).json({ message: "Aadhar card and role are required" });
    }

    // ✅ Role validation
    const roleMap = { owner: "O", manager: "M", tenant: "T" };
    if (!roleMap[role]) {
      return res.status(400).json({ message: "Invalid role" });
    }

    // ✅ Step 1: Check if Rehotra ID already exists for this Aadhaar & Role
    const existingRehotra = await Rehotraid.findOne({
      aaddharCard: aadharCard,
      role,
    });

    if (existingRehotra) {
      return res.status(200).json({
        message: "Existing Rehotra ID already exists for this Aadhaar & role",
        data: existingRehotra,
      });
    }

    // ✅ Step 2: Generate a new Rehotra ID
    const totalUsers = await Rehotraid.countDocuments();
    const last4 = aadharCard.slice(-4);
    const rehotraidId = `${last4}R${roleMap[role]}${(totalUsers + 1)
      .toString()
      .padStart(3, "0")}`;

    // ✅ Step 3: Save new record
    const newRehotraid = await Rehotraid.create({
      rehotraidId,
      role,
      aaddharCard: aadharCard,
    });

    return res.status(201).json({
      message: "New Rehotra ID created successfully",
      data: newRehotraid,
    });
  } catch (error) {
    console.error("Error creating Rehotra ID:", error);
    return res.status(500).json({
      message: "Server error while creating Rehotra ID",
      error: error.message,
    });
  }
};

const verifyRehotraid = async (req, res) => {
  try {
    const { rehotraidId } = req.body;

    // ✅ Basic validation
    if (!rehotraidId) {
      return res.status(400).json({ message: "Rehotra ID is required" });
    }

    // ✅ Check if Rehotra ID exists
    const rehotraRecord = await Rehotraid.findOne({ rehotraidId });

    if (!rehotraRecord) {
      return res
        .status(404)
        .json({ message: "Invalid Rehotra ID. Please check and try again." });
    }

    // ✅ If found
    return res
      .status(200)
      .json({ message: "Rehotra ID verified successfully" });
  } catch (error) {
    console.error("Error verifying Rehotra ID:", error);
    return res.status(500).json({
      message: "Server error while verifying Rehotra ID",
      error: error.message,
    });
  }
};



export const commonController = {
  sendOtp,
  verifyOtp,
  createTenant,
  createRehotraid,
  verifyRehotraid
};