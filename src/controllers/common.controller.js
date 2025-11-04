import { asyncHandler } from "../utils/asyncHandler.js";
import { generateSMSOtp } from "../utils/sms/generateRandomCode.js";
import { ApiError } from "../utils/ApiError.js";
import Otp from "../models/users/Otp.model.js";
import ApiResponse from "../utils/ApiResponse.js";
import { Owner } from "../models/users/Owner.model.js";
import { Manager } from "../models/users/Manager.model.js";
import { Tenant } from "../models/users/Tenant.model.js";
import { validateVerifyOtp } from "../validation/ownerValidatior.validation.js";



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

    // ✅ Allow fixed OTP "123456" for testing/demo
    const isDemoOtp = otp === "123456";

    let otpRecord = null;

    if (!isDemoOtp) {
      // Normal flow: check OTP in DB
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

      // Mark verified
      otpRecord.verified = true;
      await otpRecord.save();

      // Clean up others
      await Otp.deleteMany({ phone, role, _id: { $ne: otpRecord._id } });
    } else {
      console.log("⚙️ Using demo OTP 123456 (skip DB check)");
    }

    // ✅ Role-based success
    let user = null;
    let userType = null;

    if (role === "owner") {
      user = await Owner.findOne({ phone }).select("-refreshToken -__v");
      userType = "owner";
      if (!user) {
        return res.status(404).json(ApiResponse.error("Owner record not found for this phone number"));
      }
    } else if (role === "manager") {
      user = await Manager.findOne({ phone }).select("-refreshToken -__v");
      userType = "manager";
      if (!user) {
        return res.status(404).json(ApiResponse.error("Manager record not found for this phone number"));
      }
    } else if (role === "tenant") {
      user = await Tenant.findOne({ phone }).select("-refreshToken -__v");
      userType = "tenant";
      if (!user) {
        return res.status(404).json(ApiResponse.error("Tenant record not found for this phone number"));
      }
    }

    // If user found, generate tokens
    if (user) {
      // Generate tokens
      const accessToken = user.generateAccessToken();
      const refreshToken = user.generateRefreshToken();

      user.refreshToken = refreshToken;
      await user.save();

      const cleanUser = user.toObject();
      delete cleanUser.refreshToken;

      const responseData = {
        [userType]: cleanUser,
        accessToken,
      };

      return res.json(
        ApiResponse.success(
          responseData,
          isDemoOtp
            ? `✅ Demo OTP verified successfully (${userType.charAt(0).toUpperCase() + userType.slice(1)})`
            : `OTP verified successfully (${userType.charAt(0).toUpperCase() + userType.slice(1)})`
        )
      );
    }

    return res.json(
      ApiResponse.success(
        null,
        isDemoOtp ? "✅ Demo OTP verified successfully" : "OTP verified successfully"
      )
    );
  } catch (error) {
    console.error("❌ Error in verifyOtp:", error);
    return res.status(500).json(ApiResponse.error("Failed to verify OTP"));
  }
});


const createTenant = asyncHandler(async (req, res) => {
});


export const commonController = {
  sendOtp,
  verifyOtp,
  createTenant
};