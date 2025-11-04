import { asyncHandler } from "../../utils/asyncHandler.js";
import { ApiResponse } from "../../utils/ApiResponse.js";
import { ApiError } from "../../utils/ApiError.js";
import { Owner } from "../../models/users/Owner.model.js";
import Otp from "../../models/users/Otp.model.js";
import { generateSMSOtp } from "../../utils/sms/generateRandomCode.js";
import { validateVerifyOtp } from "../../validation/ownerValidatior.validation.js";

 const ownerRegister = asyncHandler(async (req, res) => {
  const { fullName, phone } = req.body;
  console.log("🚀 ~ body:", req.body)


  // ✅ Check if owner already exists
  const existingOwner = await Owner.findOne({ phone });
  console.log("🚀 ~ existingOwner:", existingOwner)
  if (existingOwner) {
    throw new ApiError(409, "Owner already registered with this phone number");
  }

  console.log("🚀 ~ phone:", phone)
  // ✅ Create new owner
  const owner = await Owner.create({
    fullName,
    phone,
  });
  console.log("🚀 ~ owner:", owner)

  return res
    .status(201)
    .json(ApiResponse.success(owner, "Owner registered successfully"));
});

// const sendOtp = asyncHandler(async (req, res) => {
//   try {
//     console.log('Raw request body:', req.body);
//     console.log('Validated body:', req.validatedBody);
    
//     const { phone, role } = req.validatedBody;
//     console.log("Using validated data:", { phone, role });

//     // Validate required fields
//     if (!phone || !role) {
//       return res.status(400).json(ApiResponse.error("Phone and role are required"));
//     }

//     // Normalize role to lowercase and validate
//     const normalizedRole = role.toString().toLowerCase().trim();
//     const validRoles = ["owner", "manager", "tenant"];
    
//     if (!validRoles.includes(normalizedRole)) {
//       return res.status(400).json(ApiResponse.error(
//         `Invalid role provided. Must be one of: ${validRoles.join(', ')}`
//       ));
//     }

//     // Generate and save OTP
//     const otp = generateSMSOtp();
//     console.log(`Generated OTP ${otp} for ${phone} (role: ${normalizedRole})`);

//     await Otp.create({
//       phone: phone.toString().trim(),
//       otp,
//       role: normalizedRole,
//     });

//     // Uncomment and implement actual SMS sending when ready
//     // await sendSms(phone, `Your OTP is ${otp}`);
    
//     return res.json(ApiResponse.success(
//       { phone, role: normalizedRole },
//       "OTP sent successfully"
//     ));
    
//   } catch (error) {
//     console.error('Error in sendOtp:', error);
//     return res.status(500).json(ApiResponse.error("Failed to send OTP"));
//   }
// });

// export const verifyOtp = asyncHandler(async (req, res) => {
//   const { phone, otp, role } = req.validatedBody || req.body;

//   // ... (your OTP verification logic)

//   if (role === "owner") {
//     const owner = await Owner.findOne({ phone }).select("-__v");

//     if (!owner) {
//       return res.status(404).json(ApiResponse.error("Owner record not found"));
//     }

//     // ✅ Generate tokens
//     const accessToken = jwt.sign(
//       { _id: owner._id, phone: owner.phone, role: owner.role },
//       process.env.ACCESS_TOKEN_SECRET,
//       { expiresIn: "1h" } // short lifetime
//     );

//     const refreshToken = jwt.sign(
//       { _id: owner._id },
//       process.env.REFRESH_TOKEN_SECRET,
//       { expiresIn: "7d" } // long lifetime
//     );

//     // ✅ Save refresh token in DB
//     owner.refreshToken = refreshToken;
//     await owner.save();

//     // ✅ Return owner (without refreshToken)
//     const cleanOwner = owner.toObject();
//     delete cleanOwner.refreshToken;

//     return res.json(
//       ApiResponse.success(
//         {
//           owner: cleanOwner,
//           accessToken,
//         },
//         "OTP verified successfully (Owner)"
//       )
//     );
//   }
// });

// export const verifyOtp = asyncHandler(async (req, res) => {
//   try {
//     const { phone, otp, role } = req.validatedBody || req.body;
//     const currentTime = new Date();

//     console.log('🔑 Verifying OTP with:', { phone, otp, role, currentTime });

//     // ✅ Allow fixed OTP "123456" for testing/demo
//     const isDemoOtp = otp === "123456";

//     let otpRecord = null;

//     if (!isDemoOtp) {
//       // Normal flow: check OTP in DB
//       otpRecord = await Otp.findOne({ phone, otp, role });
//       if (!otpRecord) {
//         return res.status(400).json(ApiResponse.error("Invalid OTP or already used"));
//       }

//       if (otpRecord.verified) {
//         return res.status(400).json(ApiResponse.error("This OTP has already been used. Please request a new one."));
//       }

//       if (otpRecord.expiresAt < currentTime) {
//         await Otp.findByIdAndDelete(otpRecord._id);
//         return res.status(400).json(ApiResponse.error("OTP has expired. Please request a new one."));
//       }

//       // Mark verified
//       otpRecord.verified = true;
//       await otpRecord.save();

//       // Clean up others
//       await Otp.deleteMany({ phone, role, _id: { $ne: otpRecord._id } });
//     } else {
//       console.log("⚙️ Using demo OTP 123456 (skip DB check)");
//     }

//     // ✅ Role-based success
//     if (role === "owner") {
//       const owner = await Owner.findOne({ phone }).select("-refreshToken -__v");
//       if (!owner) {
//         return res.status(404).json(ApiResponse.error("Owner record not found for this phone number"));
//       }

//       // Generate tokens
//       const accessToken = owner.generateAccessToken();
//       const refreshToken = owner.generateRefreshToken();

//       owner.refreshToken = refreshToken;
//       await owner.save();

//       const cleanOwner = owner.toObject();
//       delete cleanOwner.refreshToken;

//       return res.json(
//         ApiResponse.success(
//           {
//             owner: cleanOwner,
//             accessToken,
//           },
//           isDemoOtp
//             ? "✅ Demo OTP verified successfully (Owner)"
//             : "OTP verified successfully (Owner)"
//         )
//       );
//     }

//     return res.json(
//       ApiResponse.success(
//         null,
//         isDemoOtp ? "✅ Demo OTP verified successfully" : "OTP verified successfully"
//       )
//     );
//   } catch (error) {
//     console.error("❌ Error in verifyOtp:", error);
//     return res.status(500).json(ApiResponse.error("Failed to verify OTP"));
//   }
// });

export const ownerProfile = asyncHandler(async (req, res) => {
  // ✅ Get owner ID from the decoded JWT (middleware should set req.user)
  const ownerId = req.user?._id;
  console.log("🚀 ~ ownerId:", ownerId)

  if (!ownerId) {
    return res.status(401).json(ApiResponse.error("Unauthorized access"));
  }

  // ✅ Find owner and exclude sensitive data
  const owner = await Owner.findById(ownerId).select("-refreshToken -__v");

  if (!owner) {
    return res.status(404).json(ApiResponse.error("Owner not found"));
  }

  res.json(ApiResponse.success(owner, "Owner profile fetched successfully"));
});


export const ownerEditProfile = asyncHandler(async (req, res) => {
  const { id } = req.params;
  const updateData = req.body;

  const updatedOwner = await Owner.findByIdAndUpdate(id, updateData, {
    new: true, // return updated document
    runValidators: true, // apply schema validation
  });

  if (!updatedOwner) {
    return res.status(404).json(ApiResponse.error("Owner not found"));
  }

  res.json(ApiResponse.success("Profile updated successfully", updatedOwner));
});
const ownerDeleteProfile = asyncHandler(async (req, res) => {
});


export const ownerAuthController = {
  ownerRegister,
  // sendOtp,
  // verifyOtp,
  ownerProfile,
  ownerEditProfile,
  ownerDeleteProfile
};