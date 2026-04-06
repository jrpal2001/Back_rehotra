import ApiError from "../utils/ApiError.js";
import { authRepository } from "../repository/auth.repository.js";

const VALID_ROLES = ["Owner", "Manager", "Tenant"];

const normalizeRole = (role) => (role || "").toString().trim();
const normalizePhone = (phone) => (phone || "").toString().trim();
const normalizeOtp = (otp) => (otp || "").toString().trim();

const getIncomingFcmToken = ({ FcmTokens, FcmToken }) => {
  return (FcmTokens || FcmToken || "").toString().trim();
};

const verifyOtpRecord = async ({ phone, otp, role }) => {
  const isDemoOtp = otp === "123456";

  if (isDemoOtp) {
    console.log("⚙️ Using demo OTP 123456 (skip DB check)");
    return { isDemoOtp };
  }

  const otpRecord = await authRepository.findOtpRecord({ phone, otp, role });

  if (!otpRecord) {
    throw new ApiError(400, "Invalid OTP or already used");
  }

  if (otpRecord.verified) {
    throw new ApiError(400, "This OTP has already been used. Please request a new one.");
  }

  if (otpRecord.expiresAt < new Date()) {
    await authRepository.deleteOtpById(otpRecord._id);
    throw new ApiError(400, "OTP has expired. Please request a new one.");
  }

  await authRepository.markOtpVerified(otpRecord);
  await authRepository.deleteOtherOtps({
    phone,
    role,
    excludeOtpId: otpRecord._id,
  });

  return { isDemoOtp };
};

const applySingleDeviceFcmToken = ({ user, role, incomingFcmToken }) => {
  if (incomingFcmToken) {
    user.FcmTokens = [incomingFcmToken];

    if (role === "Owner") {
      console.log("✅ FCM Token replaced (single device):", incomingFcmToken);
      return;
    }

    console.log(`✅ FCM Token replaced (single device) for ${role}:`, incomingFcmToken);
    return;
  }

  user.FcmTokens = [];

  if (role === "Owner") {
    console.log("⚠️ No FCM token received. Cleared all existing tokens.");
    return;
  }

  console.log(`⚠️ No FCM token received for ${role}. Cleared all existing tokens.`);
};

const refreshManagerStatsIfNeeded = async ({ role, user }) => {
  if (role !== "Manager" || typeof user.updateManagerStats !== "function") {
    return;
  }

  try {
    await user.updateManagerStats();
  } catch (statsError) {
    console.error("⚠️ Failed to refresh manager stats:", statsError);
  }
};

const applySingleDeviceRefreshToken = ({ user, refreshToken, deviceInfo }) => {
  user.refreshTokens = [
    {
      token: refreshToken,
      deviceInfo,
      createdAt: new Date(),
    },
  ];
};

const buildLoginData = ({ role, user, accessToken, refreshToken }) => {
  const cleanUser =
    role === "Owner" ? user.toObject() : user.toObject({ virtuals: true });

  delete cleanUser.refreshTokens;
  cleanUser.rehotraID = user.rehotraID ?? null;

  return {
    [role.toLowerCase()]: cleanUser,
    accessToken,
    refreshToken,
    rehotraID: cleanUser.rehotraID,
  };
};

const verifyOtp = async ({
  phone,
  otp,
  role,
  FcmTokens,
  FcmToken,
  deviceInfo = "Unknown Device",
}) => {
  const normalizedPhone = normalizePhone(phone);
  const normalizedOtp = normalizeOtp(otp);
  const normalizedRole = normalizeRole(role);

  if (!normalizedPhone || !normalizedOtp || !normalizedRole) {
    throw new ApiError(400, "Phone, OTP and role are required");
  }

  if (!VALID_ROLES.includes(normalizedRole)) {
    throw new ApiError(400, "Invalid role");
  }

  const incomingFcmToken = getIncomingFcmToken({ FcmTokens, FcmToken });
  console.log("🔥 Incoming FCM Token:", incomingFcmToken);

  const { isDemoOtp } = await verifyOtpRecord({
    phone: normalizedPhone,
    otp: normalizedOtp,
    role: normalizedRole,
  });

  const user = await authRepository.findUserByRoleAndPhone({
    role: normalizedRole,
    phone: normalizedPhone,
  });

  if (!user) {
    throw new ApiError(404, `${normalizedRole} record not found`);
  }

  if (user.isBlocked === true) {
    throw new ApiError(403, "Your account is blocked. Please contact the admin.");
  }

  applySingleDeviceFcmToken({
    user,
    role: normalizedRole,
    incomingFcmToken,
  });

  await refreshManagerStatsIfNeeded({
    role: normalizedRole,
    user,
  });

  const accessToken = user.generateAccessToken();
  const refreshToken = user.generateRefreshToken();

  applySingleDeviceRefreshToken({
    user,
    refreshToken,
    deviceInfo: (deviceInfo || "").toString().trim() || "Unknown Device",
  });

  await authRepository.saveUser(user);

  const data = buildLoginData({
    role: normalizedRole,
    user,
    accessToken,
    refreshToken,
  });

  const message = isDemoOtp
    ? `✅ Demo OTP verified successfully (${normalizedRole})`
    : `OTP verified successfully (${normalizedRole})`;

  return { data, message };
};

export const authService = {
  verifyOtp,
};

export default authService;
