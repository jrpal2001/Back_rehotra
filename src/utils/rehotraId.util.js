const PHONE_REGEX = /^[0-9]{10}$/;

export const normalizePhone = (phone) => String(phone ?? "").trim();

export const getPhoneSegment = (phone) =>
  `${phone[2] || "0"}${phone[4] || "0"}${phone[6] || "0"}${phone[8] || "0"}`;

export const isValidPhoneForRehotra = (phone) => PHONE_REGEX.test(normalizePhone(phone));

export const formatRehotraId = ({ roleSuffix, phoneSegment, sequence }) =>
  `${roleSuffix}-${phoneSegment}-${String(sequence).padStart(4, "0")}`;

export const createOrGetRehotraIdByPhone = async ({
  RehotraidModel,
  phone,
  role,
  roleSuffix,
  maxAttempts = 50,
}) => {
  const phoneTrimmed = normalizePhone(phone);
  if (!PHONE_REGEX.test(phoneTrimmed)) {
    throw new Error("Invalid phone number for Rehotra ID generation");
  }

  const existingRehotra = await RehotraidModel.findOne({
    phonenumber: phoneTrimmed,
    role,
  }).lean();

  if (existingRehotra) {
    return existingRehotra.rehotraidId;
  }

  const phoneSegment = getPhoneSegment(phoneTrimmed);
  const totalUsers = await RehotraidModel.countDocuments();
  const safeRoleSuffix = String(roleSuffix || "").trim().toUpperCase();
  if (!safeRoleSuffix) {
    throw new Error("Role suffix is required for Rehotra ID generation");
  }

  for (let attempts = 0; attempts < maxAttempts; attempts++) {
    const candidate = formatRehotraId({
      roleSuffix: safeRoleSuffix,
      phoneSegment,
      sequence: totalUsers + 1 + attempts,
    });
    try {
      await RehotraidModel.create({
        rehotraidId: candidate,
        role,
        phonenumber: phoneTrimmed,
      });
      return candidate;
    } catch (error) {
      if (error?.code !== 11000) {
        throw error;
      }

      const samePhoneRole = await RehotraidModel.findOne({
        phonenumber: phoneTrimmed,
        role,
      }).lean();
      if (samePhoneRole) {
        return samePhoneRole.rehotraidId;
      }
    }
  }

  throw new Error("Unable to generate a unique Rehotra ID. Please try again.");
};
