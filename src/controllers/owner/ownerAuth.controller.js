import { asyncHandler } from "../../utils/asyncHandler.js";
import{ApiResponse}from"../../utils/ApiResponse.js";
import {ApiError} from"../../utils/ApiError.js";
import { Owner } from "../../models/users/Owner.model.js";
import Otp from "../../models/users/Otp.model.js";
import { generateSMSOtp } from "../../utils/sms/generateRandomCode.js";

 const ownerRegister = asyncHandler(async (req, res) => {
  const { fullName, phoneNumber } = req.body;

  // ✅ Check if owner already exists
  const existingOwner = await Owner.findOne({ phone: phoneNumber });
  if (existingOwner) {
    throw new ApiError(409, "Owner already registered with this phone number");
  }

  // ✅ Create new owner
  const owner = await Owner.create({
    fullName,
    phone: phoneNumber,
  });

  return res
    .status(201)
    .json(ApiResponse.success(owner, "Owner registered successfully"));
});
const sendOtp = asyncHandler(async (req, res) => {
  const { phone, types } = req.body;
  console.log("🚀 ~ req.body:", req.body)

  // ✅ Generate OTP
  const otp = generateSMSOtp();

  // ✅ Save OTP to database
  await Otp.create({
    phone,
    otp,
    purpose: types,
  });

  // ✅ Send OTP via SMS
  // await sendSms(phone, `Your OTP is ${otp}`);

  return res.json(ApiResponse.success(null, "OTP sent successfully"));
});
const verifyOtp = asyncHandler(async (req, res) => {
  const { phone, otp } = req.body;

  const { error } = validateVerifyOtp(req.body);
  if (error) throw new ApiError(400, error.details[0].message);

  const otpRecord = await Otp.findOne({
    phoneNumber: phone.toString(),
    otp: otp.toString(),
    verified: false,
  });

  if (!otpRecord) throw new ApiError(400, "Invalid OTP");

  if (otpRecord.expiresAt < Date.now()) throw new ApiError(400, "OTP expired");

  otpRecord.verified = true;
  await otpRecord.save();

  await Otp.deleteMany({ phoneNumber: phone, _id: { $ne: otpRecord._id } });

  return res.json(ApiResponse.success(null, "OTP verified successfully"));
});


const ownerProfile = asyncHandler(async (req, res) => {
});
const ownerEditProfile = asyncHandler(async (req, res) => {
});
const ownerDeleteProfile = asyncHandler(async (req, res) => {
});


export const ownerAuthController = {
  ownerRegister,
  sendOtp,
  verifyOtp,
  ownerProfile,
  ownerEditProfile,
  ownerDeleteProfile
};