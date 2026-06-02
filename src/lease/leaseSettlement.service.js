import ApiError from "../utils/ApiError.js";
import {
  LEASE_CLOSED_SETTLEMENT_STATUSES,
} from "./LeaseSettlement.model.js";
import { leaseSettlementRepository } from "./leaseSettlement.repository.js";
import {
  notifySettlementAdminProceeding,
  notifySettlementAdminResolved,
  notifySettlementAutoAccepted,
  notifySettlementEscalatedToAdmin,
  notifySettlementOwnerRequested,
  notifySettlementSentToTenant,
  notifySettlementSupportContact,
  notifySettlementTenantAccepted,
  notifySettlementTenantRejected,
  notifySettlementPermissionRequestedToAdmin,
  notifySettlementPermissionGranted,
} from "../services/notification.service.js";

const getRoleKey = (user, userType) => String(userType || user?.role || "").toLowerCase();

const toStrId = (value) => {
  if (!value) return "";
  if (typeof value === "string") return value;
  if (value._id) return String(value._id);
  return String(value);
};

const isSameId = (left, right) => toStrId(left) && toStrId(left) === toStrId(right);

const isClosedStatus = (status) => LEASE_CLOSED_SETTLEMENT_STATUSES.includes(status);

const canTenantRespondStatus = (status) => ["owner_requested", "admin_sent_to_tenant", "pending"].includes(status);

const formatISTDateTime = (value) => {
  if (!value) return "";
  return new Date(value).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });
};

const getSupportPhone = () => {
  return (
    process.env.SETTLEMENT_SUPPORT_PHONE ||
    process.env.SUPPORT_CONTACT_NUMBER ||
    process.env.SUPPORT_PHONE ||
    ""
  );
};

const ensureOwnerOrManagerAccess = async ({ flat, user, roleKey }) => {
  if (!flat) {
    throw new ApiError(404, "Flat not found.");
  }

  if (roleKey === "owner") {
    if (!isSameId(flat.owner, user._id)) {
      throw new ApiError(403, "Access denied. You do not own this flat.");
    }
    return;
  }

  if (roleKey === "manager") {
    const manager = await leaseSettlementRepository.findManagerById(user._id);
    if (!manager) {
      throw new ApiError(403, "Manager profile not found.");
    }

    if (!manager.responsibilities?.removeTenant) {
      throw new ApiError(403, "Access denied. removeTenant permission missing.");
    }

    if (!isSameId(manager.owner, flat.owner)) {
      throw new ApiError(403, "Access denied. You do not manage this flat.");
    }
    return;
  }

  throw new ApiError(403, "Only owner or manager can perform this action.");
};

const ensureSettlementAccess = async ({ settlement, user, roleKey }) => {
  if (roleKey === "admin") {
    return;
  }

  if (roleKey === "tenant") {
    if (!isSameId(settlement.tenantId, user._id)) {
      throw new ApiError(403, "Access denied. This settlement is not yours.");
    }
    return;
  }

  if (roleKey === "owner" || roleKey === "manager") {
    const flat = await leaseSettlementRepository.findFlatById(settlement.flatId);
    await ensureOwnerOrManagerAccess({ flat, user, roleKey });
    return;
  }

  throw new ApiError(403, "Access denied.");
};

const getAdminIds = async () => {
  const adminRows = await leaseSettlementRepository.findAllAdmins();
  return adminRows.map((row) => row._id).filter(Boolean);
};

// ─── Owner/Manager Initiate Lease Settlement ─────────────────────────────
const initiateSettlement = async ({ leaseAgreementId, deductions = [], user, userType }) => {
  const roleKey = getRoleKey(user, userType);

  if (!["owner", "manager"].includes(roleKey)) {
    throw new ApiError(403, "Only owner or manager can initiate settlement.");
  }

  const leaseAgreement = await leaseSettlementRepository.findLeaseAgreement(leaseAgreementId);
  if (!leaseAgreement) {
    throw new ApiError(404, "No valid lease agreement found to settle.");
  }

  const tenantId = toStrId(leaseAgreement.tenant);
  const flatId = toStrId(leaseAgreement.flat);

  const tenant = await leaseSettlementRepository.findTenantById(tenantId);
  const flat = await leaseSettlementRepository.findFlatById(flatId);

  if (!tenant || !flat) {
    throw new ApiError(404, "Tenant or Flat not found.");
  }

  await ensureOwnerOrManagerAccess({ flat, user, roleKey });

  const existingOpen = await leaseSettlementRepository.findOpenSettlementByLeaseAgreement(leaseAgreement._id);
  if (existingOpen) {
    throw new ApiError(400, "An open settlement already exists for this lease agreement.");
  }

  const leaseAmountPaid = leaseAgreement.leaseAmountPaid || 0;

  const settlement = await leaseSettlementRepository.createSettlement({
    tenantId,
    flatId,
    leaseAgreementId: leaseAgreement._id,
    leaseAmountPaid,
    deductions,
    status: "owner_requested",
    createdBy: user._id,
    createdByRole: user.role || undefined,
  });

  try {
    await notifySettlementOwnerRequested(tenantId, {
      flatNumber: flat.flatNumber || "",
      initiatedByName: user.fullName || user.name || "Owner/Manager",
    });
  } catch (notifyErr) {
    console.error("⚠️ Lease settlement initiate notification failed (continuing):", notifyErr.message);
  }

  return settlement;
};

// ─── Owner/Manager Update Deductions ─────────────────────────────────
const updateDeductions = async ({ settlementId, deductions, user, userType }) => {
  const roleKey = getRoleKey(user, userType);
  if (!["owner", "manager"].includes(roleKey)) {
    throw new ApiError(403, "Only owner or manager can update deductions.");
  }

  const settlement = await leaseSettlementRepository.findSettlementById(settlementId);
  if (!settlement) {
    throw new ApiError(404, "Settlement not found.");
  }

  if (!["owner_requested", "escalated_to_admin", "tenant_rejected", "pending"].includes(settlement.status)) {
    throw new ApiError(400, "Can only update deductions for open or rejected settlement requests.");
  }

  if (settlement.status === "tenant_rejected" && settlement.resolutionSource === "tenant_after_admin") {
    throw new ApiError(400, "Cannot update deductions. This settlement was rejected by the tenant after admin mediation and is final.");
  }

  const flat = await leaseSettlementRepository.findFlatById(settlement.flatId);
  await ensureOwnerOrManagerAccess({ flat, user, roleKey });

  settlement.deductions = deductions;
  const saved = await leaseSettlementRepository.saveSettlement(settlement);
  return saved;
};

// ─── Owner/Manager Resend Updated Settlement To Tenant ───────────────
const resendSettlementToTenant = async ({ settlementId, deductions, user, userType }) => {
  const roleKey = getRoleKey(user, userType);
  if (!["owner", "manager"].includes(roleKey)) {
    throw new ApiError(403, "Only owner or manager can resend settlement to tenant.");
  }

  const settlement = await leaseSettlementRepository.findSettlementById(settlementId);
  if (!settlement) {
    throw new ApiError(404, "Settlement not found.");
  }

  const flat = await leaseSettlementRepository.findFlatById(settlement.flatId);
  await ensureOwnerOrManagerAccess({ flat, user, roleKey });

  if (settlement.status !== "tenant_rejected") {
    throw new ApiError(400, "Only tenant-rejected settlement can be resent.");
  }

  if (settlement.resolutionSource === "tenant_after_admin") {
    throw new ApiError(400, "Cannot resend settlement. This settlement was rejected by the tenant after admin mediation and is final. Please contact support.");
  }

  if (deductions && Array.isArray(deductions)) {
    settlement.deductions = deductions.map((d) => ({
      remark: d.remark || d.reason || "",
      amount: Number(d.amount || 0),
    }));

    settlement.totalDeductions = settlement.deductions.reduce((sum, d) => sum + d.amount, 0);
    settlement.finalAmount = settlement.leaseAmountPaid - settlement.totalDeductions;
  }

  settlement.status = "owner_requested";
  settlement.tenantRespondedAt = null;
  settlement.tenantResponseAction = undefined;
  settlement.tenantRejectionReason = null;
  settlement.resolutionSource = undefined;
  settlement.resolvedAt = null;

  // Reset admin-cycle metadata
  settlement.escalatedBy = null;
  settlement.escalatedAt = null;
  settlement.reviewedByAdmin = null;
  settlement.adminSentToTenantAt = null;
  settlement.tenantResponseDueAt = null;

  const saved = await leaseSettlementRepository.saveSettlement(settlement);

  try {
    await notifySettlementOwnerRequested(saved.tenantId, {
      flatNumber: flat?.flatNumber || "",
      initiatedByName: user.fullName || user.name || "Owner/Manager",
    });
  } catch (notifyErr) {
    console.error("⚠️ Lease settlement resend notification failed (continuing):", notifyErr.message);
  }

  return saved;
};

// ─── Get Settlement Details ───────────────────────────────────────────
const getSettlementDetails = async ({ settlementId, user, userType }) => {
  const settlement = await leaseSettlementRepository.findSettlementByIdPopulated(settlementId);
  if (!settlement) {
    throw new ApiError(404, "Settlement not found.");
  }

  const roleKey = getRoleKey(user, userType);
  await ensureSettlementAccess({ settlement, user, roleKey });

  return settlement;
};

// ─── Tenant Respond (accept/reject) ───────────────────────────────────
const respondSettlement = async ({ settlementId, action, reason, user, userType }) => {
  const roleKey = getRoleKey(user, userType);
  if (roleKey !== "tenant") {
    throw new ApiError(403, "Only tenant can respond to settlement.");
  }

  const settlement = await leaseSettlementRepository.findSettlementById(settlementId);
  if (!settlement) {
    throw new ApiError(404, "Settlement not found.");
  }

  if (!isSameId(settlement.tenantId, user._id)) {
    throw new ApiError(403, "Access denied. This settlement is not yours.");
  }

  if (isClosedStatus(settlement.status)) {
    throw new ApiError(400, "Settlement is already closed.");
  }

  if (!canTenantRespondStatus(settlement.status)) {
    throw new ApiError(400, "Tenant cannot respond in current settlement state.");
  }

  const previousStatus = settlement.status;
  const now = new Date();

  if (action === "accept") {
    settlement.status = "tenant_accepted";
    settlement.tenantRespondedAt = now;
    settlement.tenantResponseAction = "accept";
    settlement.tenantRejectionReason = null;
    settlement.resolutionSource = previousStatus === "admin_sent_to_tenant" ? "tenant_after_admin" : "tenant_direct";
    settlement.resolvedAt = now;

    const saved = await leaseSettlementRepository.saveSettlement(settlement);

    const flat = await leaseSettlementRepository.findFlatById(saved.flatId);
    const adminIds = previousStatus === "admin_sent_to_tenant" ? await getAdminIds() : [];

    try {
      await notifySettlementTenantAccepted(toStrId(flat?.owner), toStrId(flat?.manager), adminIds, {
        tenantName: user.fullName || "Tenant",
        flatNumber: flat?.flatNumber || "",
      });
    } catch (notifyErr) {
      console.error("⚠️ Lease settlement accepted notification failed (continuing):", notifyErr.message);
    }

    return { settlement: saved, supportPhone: null };
  }

  settlement.tenantRespondedAt = now;
  settlement.tenantResponseAction = "reject";
  settlement.tenantRejectionReason = reason?.trim() || null;

  settlement.rejectionCount = (settlement.rejectionCount || 0) + 1;

  if (settlement.rejectionCount === 2) {
    settlement.isAutoAccept = true;
  }

  if (settlement.rejectionCount >= 3) {
    settlement.status = "dispute_limit_auto_completed";
    settlement.resolutionSource = "tenant_rejection_limit";
    settlement.resolvedAt = now;
  } else {
    settlement.status = "tenant_rejected";
    settlement.resolutionSource = previousStatus === "admin_sent_to_tenant" ? "tenant_after_admin" : "tenant_direct";
    settlement.resolvedAt = now;
  }

  const saved = await leaseSettlementRepository.saveSettlement(settlement);

  const flat = await leaseSettlementRepository.findFlatById(saved.flatId);
  const adminIds = previousStatus === "admin_sent_to_tenant" ? await getAdminIds() : [];
  const supportPhone = getSupportPhone();

  try {
    await notifySettlementTenantRejected(
      toStrId(flat?.owner),
      toStrId(flat?.manager),
      adminIds,
      {
        tenantName: user.fullName || "Tenant",
        flatNumber: flat?.flatNumber || "",
        reason: settlement.tenantRejectionReason || "",
      }
    );
  } catch (notifyErr) {
    console.error("⚠️ Lease settlement reject notification failed (continuing):", notifyErr.message);
  }

  if (previousStatus === "admin_sent_to_tenant") {
    try {
      await notifySettlementSupportContact(saved.tenantId, { supportPhone });
    } catch (notifyErr) {
      console.error("⚠️ Lease settlement support-contact notification failed (continuing):", notifyErr.message);
    }
  }

  return { settlement: saved, supportPhone };
};

// Legacy compatibility
const confirmSettlement = async ({ settlementId, user, userType }) => {
  const result = await respondSettlement({
    settlementId,
    action: "accept",
    reason: null,
    user,
    userType,
  });

  return result.settlement;
};

// Legacy compatibility
const rejectSettlement = async ({ settlementId, reason, user, userType }) => {
  const result = await respondSettlement({
    settlementId,
    action: "reject",
    reason,
    user,
    userType,
  });

  return result;
};

// ─── Owner/Manager Escalate To Admin ──────────────────────────────────
const sendSettlementToAdmin = async ({ settlementId, user, userType }) => {
  const roleKey = getRoleKey(user, userType);
  if (!["owner", "manager"].includes(roleKey)) {
    throw new ApiError(403, "Only owner or manager can escalate settlement to admin.");
  }

  const settlement = await leaseSettlementRepository.findSettlementById(settlementId);
  if (!settlement) {
    throw new ApiError(404, "Settlement not found.");
  }

  const flat = await leaseSettlementRepository.findFlatById(settlement.flatId);
  await ensureOwnerOrManagerAccess({ flat, user, roleKey });

  if (isClosedStatus(settlement.status)) {
    throw new ApiError(400, "Settlement is already closed.");
  }

  if (["escalated_to_admin", "admin_sent_to_tenant"].includes(settlement.status)) {
    throw new ApiError(400, "Settlement is already escalated to admin.");
  }

  if (!["owner_requested", "pending"].includes(settlement.status)) {
    throw new ApiError(400, "Only owner-requested settlement can be escalated.");
  }

  settlement.status = "escalated_to_admin";
  settlement.escalatedBy = user._id;
  settlement.escalatedAt = new Date();

  const saved = await leaseSettlementRepository.saveSettlement(settlement);

  const adminIds = await getAdminIds();
  const tenant = await leaseSettlementRepository.findTenantById(saved.tenantId);

  try {
    await notifySettlementEscalatedToAdmin(adminIds, {
      tenantName: tenant?.fullName || "Tenant",
      flatNumber: flat?.flatNumber || "",
      escalatedByName: user.fullName || user.name || "Owner/Manager",
    });
  } catch (notifyErr) {
    console.error("⚠️ Lease settlement escalated notification failed (continuing):", notifyErr.message);
  }

  return saved;
};

// ─── Admin Send To Tenant With Deadline ───────────────────────────────
const sendSettlementToTenantByAdmin = async ({ settlementId, tenantResponseDueAt, hours, user, userType }) => {
  const roleKey = getRoleKey(user, userType);
  if (roleKey !== "admin") {
    throw new ApiError(403, "Only admin can send settlement to tenant with deadline.");
  }

  const settlement = await leaseSettlementRepository.findSettlementById(settlementId);
  if (!settlement) {
    throw new ApiError(404, "Settlement not found.");
  }

  if (isClosedStatus(settlement.status)) {
    throw new ApiError(400, "Settlement is already closed.");
  }

  if (!["escalated_to_admin", "pending"].includes(settlement.status)) {
    throw new ApiError(400, "Settlement must be escalated before admin can send it to tenant.");
  }

  const now = new Date();
  let dueAt = null;

  if (tenantResponseDueAt) {
    dueAt = new Date(tenantResponseDueAt);
  } else {
    dueAt = new Date(now.getTime() + Number(hours || 0) * 60 * 60 * 1000);
  }

  if (!(dueAt instanceof Date) || Number.isNaN(dueAt.getTime())) {
    throw new ApiError(400, "Invalid tenantResponseDueAt value.");
  }

  if (dueAt <= now) {
    throw new ApiError(400, "tenantResponseDueAt must be in the future.");
  }

  settlement.status = "admin_sent_to_tenant";
  settlement.reviewedByAdmin = user._id;
  settlement.adminSentToTenantAt = now;
  settlement.tenantResponseDueAt = dueAt;

  const saved = await leaseSettlementRepository.saveSettlement(settlement);

  const tenant = await leaseSettlementRepository.findTenantById(saved.tenantId);
  const flat = await leaseSettlementRepository.findFlatById(saved.flatId);
  const dueAtText = formatISTDateTime(dueAt);

  try {
    await notifySettlementSentToTenant(saved.tenantId, {
      flatNumber: flat?.flatNumber || "",
      dueAtText,
    });
  } catch (notifyErr) {
    console.error("⚠️ Notify tenant about admin lease settlement request failed (continuing):", notifyErr.message);
  }

  try {
    await notifySettlementAdminProceeding(toStrId(flat?.owner), toStrId(flat?.manager), {
      tenantName: tenant?.fullName || "Tenant",
      flatNumber: flat?.flatNumber || "",
      dueAtText,
    });
  } catch (notifyErr) {
    console.error("⚠️ Notify owner/manager about admin lease processing failed (continuing):", notifyErr.message);
  }

  return saved;
};

// ─── Admin Manually Resolve Settlement (After Offline Negotiation) ──
const resolveSettlementByAdmin = async ({ settlementId, user, userType }) => {
  const roleKey = getRoleKey(user, userType);
  if (roleKey !== "admin") {
    throw new ApiError(403, "Only admin can manually resolve settlements.");
  }

  const settlement = await leaseSettlementRepository.findSettlementById(settlementId);
  if (!settlement) {
    throw new ApiError(404, "Settlement not found.");
  }

  const trulyClosedStatuses = ["tenant_accepted", "admin_auto_accepted", "admin_resolved", "completed"];
  if (trulyClosedStatuses.includes(settlement.status)) {
    throw new ApiError(400, "Settlement is already closed.");
  }

  if (settlement.status !== "tenant_rejected" || settlement.resolutionSource !== "tenant_after_admin") {
    throw new ApiError(400, "Admin can only manually resolve a settlement that was rejected by the tenant after escalation.");
  }

  settlement.status = "admin_resolved";
  settlement.resolutionSource = "admin_manual";
  settlement.resolvedAt = new Date();

  const saved = await leaseSettlementRepository.saveSettlement(settlement);

  const flat = await leaseSettlementRepository.findFlatById(saved.flatId);
  const tenant = await leaseSettlementRepository.findTenantById(saved.tenantId);

  try {
    await notifySettlementAdminResolved(
      toStrId(flat?.owner),
      toStrId(flat?.manager),
      settlement.tenantId,
      {
        tenantName: tenant?.fullName || "Tenant",
        flatNumber: flat?.flatNumber || "",
      }
    );
  } catch (notifyErr) {
    console.error("⚠️ Lease settlement manual admin resolve notification failed (continuing):", notifyErr.message);
  }

  return saved;
};

// ─── Auto-Accept Expired Admin Deadlines ──────────────────────────────
const autoAcceptExpiredSettlements = async () => {
  const now = new Date();
  const expired = await leaseSettlementRepository.findSettlementsForAutoAccept(now);

  let acceptedCount = 0;
  let failedCount = 0;

  for (const settlement of expired) {
    try {
      if (settlement.status !== "admin_sent_to_tenant") {
        continue;
      }

      settlement.status = "admin_auto_accepted";
      settlement.resolutionSource = "admin_auto";
      settlement.resolvedAt = new Date();

      await leaseSettlementRepository.saveSettlement(settlement);

      const flat = await leaseSettlementRepository.findFlatById(settlement.flatId);
      const tenant = await leaseSettlementRepository.findTenantById(settlement.tenantId);

      try {
        await notifySettlementAutoAccepted(
          toStrId(flat?.owner),
          toStrId(flat?.manager),
          settlement.tenantId,
          {
            tenantName: tenant?.fullName || "Tenant",
            flatNumber: flat?.flatNumber || "",
          }
        );
      } catch (notifyErr) {
        console.error("⚠️ Lease settlement auto-accept notification failed (continuing):", notifyErr.message);
      }

      acceptedCount += 1;
    } catch (err) {
      failedCount += 1;
      console.error(`❌ Failed to auto-accept lease settlement ${settlement?._id}:`, err.message);
    }
  }

  return {
    total: expired.length,
    acceptedCount,
    failedCount,
  };
};

// ─── Get Active Settlement by Flat ID ─────────────────────────────────
const getActiveSettlementByFlat = async ({ flatId, user, userType, page = 1, limit = 10 }) => {
  const roleKey = getRoleKey(user, userType);
  const flat = await leaseSettlementRepository.findFlatById(flatId);

  if (!flat) {
    throw new ApiError(404, "Flat not found.");
  }

  if (!["owner", "manager", "admin"].includes(roleKey)) {
    throw new ApiError(403, "Access denied.");
  }

  if (roleKey !== "admin") {
    await ensureOwnerOrManagerAccess({ flat, user, roleKey });
  }

  return leaseSettlementRepository.findActiveSettlementByFlatId(flatId, page, limit);
};

// ─── Get All Settlements by Flat ID (history) ───────────────────────────────────
const getSettlementsByFlat = async ({ flatId, user, userType, page = 1, limit = 10 }) => {
  const roleKey = getRoleKey(user, userType);
  const flat = await leaseSettlementRepository.findFlatById(flatId);

  if (!flat) {
    throw new ApiError(404, "Flat not found.");
  }

  if (!["owner", "manager", "admin"].includes(roleKey)) {
    throw new ApiError(403, "Access denied.");
  }

  if (roleKey !== "admin") {
    await ensureOwnerOrManagerAccess({ flat, user, roleKey });
  }

  return leaseSettlementRepository.findAllSettlementsByFlatId(flatId, page, limit);
};

// ─── Get All Settlements by Building ID (history) ────────────────────────────────
const getSettlementsByBuilding = async ({ buildingId, year, month, user, userType, page = 1, limit = 10 }) => {
  const roleKey = getRoleKey(user, userType);
  const building = await leaseSettlementRepository.findBuildingById(buildingId);

  if (!building) {
    throw new ApiError(404, "Building not found.");
  }

  if (!["owner", "manager", "admin"].includes(roleKey)) {
    throw new ApiError(403, "Access denied.");
  }

  if (roleKey === "owner") {
    if (building.owner.toString() !== user._id.toString()) {
      throw new ApiError(403, "Access denied. You do not own this building.");
    }
  }

  if (roleKey === "manager") {
    const isAssigned = building.managers && building.managers.some(mId => mId.toString() === user._id.toString());
    if (!isAssigned) {
      throw new ApiError(403, "Access denied. You do not manage this building.");
    }

    const manager = await leaseSettlementRepository.findManagerById(user._id);
    if (!manager || !manager.responsibilities?.removeTenant) {
      throw new ApiError(403, "Access denied. removeTenant permission missing.");
    }
  }

  return leaseSettlementRepository.findAllSettlementsByBuildingId({ buildingId, year, month, page, limit });
};

// ─── Get All Settlements by Lease Agreement ID (history) ──────────────────────────────
const getSettlementsByLeaseAgreement = async ({ leaseAgreementId, filter = "all", user, userType, page = 1, limit = 10 }) => {
  const roleKey = getRoleKey(user, userType);
  const leaseAgreement = await leaseSettlementRepository.findLeaseAgreement(leaseAgreementId);

  if (!leaseAgreement) {
    throw new ApiError(404, "Lease agreement not found.");
  }

  if (!["owner", "manager", "admin", "tenant"].includes(roleKey)) {
    throw new ApiError(403, "Access denied.");
  }

  if (roleKey === "tenant") {
    if (leaseAgreement.tenant.toString() !== user._id.toString()) {
      throw new ApiError(403, "Access denied. This lease agreement is not yours.");
    }
  }

  if (roleKey === "owner" || roleKey === "manager") {
    const flat = await leaseSettlementRepository.findFlatById(leaseAgreement.flat);
    await ensureOwnerOrManagerAccess({ flat, user, roleKey });
  }

  return leaseSettlementRepository.findSettlementsByLeaseAgreementId(leaseAgreementId, filter, page, limit);
};

// ─── Tenant My Active Settlements by Flat ─────────────────────────────
const getMyActiveSettlements = async ({ flatId, user, page = 1, limit = 10 }) => {
  return leaseSettlementRepository.findActiveSettlementsByTenantAndFlat(user._id, flatId, page, limit);
};

// ─── Tenant My Completed Settlements by Flat ──────────────────────────
const getMyCompletedSettlements = async ({ flatId, user, page = 1, limit = 10 }) => {
  return leaseSettlementRepository.findCompletedSettlementsByTenantAndFlat(user._id, flatId, page, limit);
};

// ─── Tenant My All Completed Lease Settlements ────────────────────────
const getMyAllCompletedSettlements = async ({ user, page = 1, limit = 10 }) => {
  return leaseSettlementRepository.findCompletedSettlementsByTenant(user._id, page, limit);
};

// ─── Admin: Get All Escalated Settlements ─────────────────────────────
const getEscalatedSettlementsForAdmin = async ({ user, userType, filter = "active", page = 1, limit = 10 }) => {
  const roleKey = getRoleKey(user, userType);
  if (roleKey !== "admin") {
    throw new ApiError(403, "Only admin can view escalated settlements.");
  }

  return leaseSettlementRepository.findEscalatedSettlementsForAdmin(filter, page, limit);
};

// ─── Owner Request Admin Permission ──────────────────────────────────
const requestAdminPermission = async ({ settlementId, reason, user, userType }) => {
  const roleKey = getRoleKey(user, userType);
  if (!["owner", "manager"].includes(roleKey)) {
    throw new ApiError(403, "Only owner or manager can request admin permission.");
  }

  const settlement = await leaseSettlementRepository.findSettlementById(settlementId);
  if (!settlement) {
    throw new ApiError(404, "Settlement not found.");
  }

  const flat = await leaseSettlementRepository.findFlatById(settlement.flatId);
  await ensureOwnerOrManagerAccess({ flat, user, roleKey });

  if (isClosedStatus(settlement.status)) {
    throw new ApiError(400, "Settlement is already closed.");
  }

  if (!["owner_requested", "pending"].includes(settlement.status)) {
    throw new ApiError(400, "Permission can only be requested for active settlements awaiting tenant response.");
  }

  settlement.status = "owner_permission_requested";
  settlement.ownerRequestedAdminPermission = true;
  settlement.ownerRequestedAdminPermissionReason = reason || null;

  const saved = await leaseSettlementRepository.saveSettlement(settlement);

  const adminIds = await getAdminIds();
  const tenant = await leaseSettlementRepository.findTenantById(saved.tenantId);
  try {
    await notifySettlementPermissionRequestedToAdmin(adminIds, {
      flatNumber: flat?.flatNumber || "",
      tenantName: tenant?.fullName || "Tenant",
      ownerName: user.fullName || user.name || "Owner/Manager",
      reason: reason || "",
    });
  } catch (notifyErr) {
    console.error("⚠️ Lease settlement permission requested notification failed (continuing):", notifyErr.message);
  }

  return saved;
};

// ─── Admin Grant Completion Permission ───────────────────────────────
const grantCompletionPermission = async ({ settlementId, user, userType }) => {
  const roleKey = getRoleKey(user, userType);
  if (roleKey !== "admin") {
    throw new ApiError(403, "Only admin can grant settlement completion permission.");
  }

  const settlement = await leaseSettlementRepository.findSettlementById(settlementId);
  if (!settlement) {
    throw new ApiError(404, "Settlement not found.");
  }

  if (settlement.status !== "owner_permission_requested") {
    throw new ApiError(400, "No permission request found for this settlement.");
  }

  settlement.status = "tenant_not_responding_admin_permitted";
  settlement.adminGrantedCompletionPermission = true;
  settlement.reviewedByAdmin = user._id;

  const saved = await leaseSettlementRepository.saveSettlement(settlement);

  const flat = await leaseSettlementRepository.findFlatById(saved.flatId);
  const tenant = await leaseSettlementRepository.findTenantById(saved.tenantId);
  try {
    await notifySettlementPermissionGranted(toStrId(flat?.owner), toStrId(flat?.manager), {
      flatNumber: flat?.flatNumber || "",
      tenantName: tenant?.fullName || "Tenant",
    });
  } catch (notifyErr) {
    console.error("⚠️ Lease settlement permission granted notification failed (continuing):", notifyErr.message);
  }

  return saved;
};

// ─── Owner Complete Settlement With Permission ───────────────────────
const ownerCompleteSettlement = async ({ settlementId, user, userType }) => {
  const roleKey = getRoleKey(user, userType);
  if (!["owner", "manager"].includes(roleKey)) {
    throw new ApiError(403, "Only owner or manager can complete the settlement.");
  }

  const settlement = await leaseSettlementRepository.findSettlementById(settlementId);
  if (!settlement) {
    throw new ApiError(404, "Settlement not found.");
  }

  const flat = await leaseSettlementRepository.findFlatById(settlement.flatId);
  await ensureOwnerOrManagerAccess({ flat, user, roleKey });

  if (settlement.status !== "tenant_not_responding_admin_permitted" || !settlement.adminGrantedCompletionPermission) {
    throw new ApiError(400, "Admin permission has not been granted to complete this settlement.");
  }

  settlement.status = "owner_completed_with_permission";
  settlement.resolvedAt = new Date();
  settlement.resolutionSource = "owner_manual";

  return leaseSettlementRepository.saveSettlement(settlement);
};

export const leaseSettlementService = {
  initiateSettlement,
  updateDeductions,
  getSettlementDetails,
  respondSettlement,
  confirmSettlement,
  rejectSettlement,
  resendSettlementToTenant,
  sendSettlementToAdmin,
  sendSettlementToTenantByAdmin,
  resolveSettlementByAdmin,
  autoAcceptExpiredSettlements,
  getActiveSettlementByFlat,
  getSettlementsByFlat,
  getSettlementsByBuilding,
  getSettlementsByLeaseAgreement,
  getMyActiveSettlements,
  getMyCompletedSettlements,
  getMyAllCompletedSettlements,
  getEscalatedSettlementsForAdmin,
  requestAdminPermission,
  grantCompletionPermission,
  ownerCompleteSettlement,
};

export default leaseSettlementService;
