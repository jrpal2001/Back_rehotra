import Otp from "../models/users/Otp.model.js";
import { Owner } from "../models/users/Owner.model.js";
import { Manager } from "../models/users/Manager.model.js";
import { Tenant } from "../models/users/Tenant.model.js";

const USER_MODELS_BY_ROLE = {
  Owner,
  Manager,
  Tenant,
};

const getUserModelByRole = (role) => USER_MODELS_BY_ROLE[role] || null;

const findOtpRecord = async ({ phone, otp, role }) => {
  return Otp.findOne({ phone, otp, role });
};

const markOtpVerified = async (otpRecord) => {
  otpRecord.verified = true;
  return otpRecord.save();
};

const deleteOtpById = async (otpId) => {
  return Otp.findByIdAndDelete(otpId);
};

const deleteOtherOtps = async ({ phone, role, excludeOtpId }) => {
  return Otp.deleteMany({
    phone,
    role,
    _id: { $ne: excludeOtpId },
  });
};

const findUserByRoleAndPhone = async ({ role, phone }) => {
  const UserModel = getUserModelByRole(role);
  if (!UserModel) return null;
  return UserModel.findOne({ phone }).select("-__v");
};

const saveUser = async (userDoc) => {
  return userDoc.save();
};

export const authRepository = {
  findOtpRecord,
  markOtpVerified,
  deleteOtpById,
  deleteOtherOtps,
  findUserByRoleAndPhone,
  saveUser,
};

export default authRepository;
