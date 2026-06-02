import ApiError from "../utils/ApiError.js";
import {
  CLOSED_SETTLEMENT_STATUSES,
} from "../models/Settlement.model.js";
import { settlementRepository } from "../repository/settlment.repository.js";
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
} from "./notification.service.js";

const getRoleKey = (user, userType) => String(userType || user?.role || "").toLowerCase();

const toStrId = (value) => {
  if (!value) return "";
  if (typeof value === "string") return value;
  if (value._id) return String(value._id);
  return String(value);
};

const isSameId = (left, right) => toStrId(left) && toStrId(left) === toStrId(right);

const isClosedStatus = (status) => CLOSED_SETTLEMENT_STATUSES.includes(status);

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
    const manager = await settlementRepository.findManagerById(user._id);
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
    const flat = await settlementRepository.findFlatById(settlement.flatId);
    await ensureOwnerOrManagerAccess({ flat, user, roleKey });
    return;
  }

  throw new ApiError(403, "Access denied.");
};

const getAdminIds = async () => {
  const adminRows = await settlementRepository.findAllAdmins();
  return adminRows.map((row) => row._id).filter(Boolean);
};

// ─── Owner/Manager Initiate Settlement ───────────────────────────────
const initiateSettlement = async ({ assignmentId, deductions = [], user, userType }) => {
  const roleKey = getRoleKey(user, userType);

  if (!["owner", "manager"].includes(roleKey)) {
    throw new ApiError(403, "Only owner or manager can initiate settlement.");
  }

  const assignment = await settlementRepository.findAssignment(assignmentId);
  if (!assignment) {
    throw new ApiError(404, "No valid assignment found to settle.");
  }

  const tenantId = toStrId(assignment.tenant);
  const flatId = toStrId(assignment.flat);

  const tenant = await settlementRepository.findTenantById(tenantId);
  const flat = await settlementRepository.findFlatById(flatId);

  if (!tenant || !flat) {
    throw new ApiError(404, "Tenant or Flat not found.");
  }

  await ensureOwnerOrManagerAccess({ flat, user, roleKey });

  const existingOpen = await settlementRepository.findOpenSettlementByAssignment(assignment._id);
  if (existingOpen) {
    throw new ApiError(400, "An open settlement already exists for this assignment.");
  }

  const advanceAmount =
    assignment.securityDepositAmount ||
    assignment.securityDeposit?.paidDeposit ||
    assignment.conditions?.securityDepositAmount ||
    0;

  const settlement = await settlementRepository.createSettlement({
    tenantId,
    flatId,
    assignmentId: assignment._id,
    advanceAmount,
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
    console.error("⚠️ Settlement initiate notification failed (continuing):", notifyErr.message);
  }

  return settlement;
};

// ─── Owner/Manager Update Deductions ─────────────────────────────────
const updateDeductions = async ({ settlementId, deductions, user, userType }) => {
  const roleKey = getRoleKey(user, userType);
  if (!["owner", "manager"].includes(roleKey)) {
    throw new ApiError(403, "Only owner or manager can update deductions.");
  }

  const settlement = await settlementRepository.findSettlementById(settlementId);
  if (!settlement) {
    throw new ApiError(404, "Settlement not found.");
  }

  if (!["owner_requested", "escalated_to_admin", "tenant_rejected", "pending"].includes(settlement.status)) {
    throw new ApiError(400, "Can only update deductions for open or rejected settlement requests.");
  }

  if (settlement.status === "tenant_rejected" && settlement.resolutionSource === "tenant_after_admin") {
    throw new ApiError(400, "Cannot update deductions. This settlement was rejected by the tenant after admin mediation and is final.");
  }

  const flat = await settlementRepository.findFlatById(settlement.flatId);
  await ensureOwnerOrManagerAccess({ flat, user, roleKey });

  settlement.deductions = deductions;
  const saved = await settlementRepository.saveSettlement(settlement);
  return saved;
};

// ─── Owner/Manager Resend Updated Settlement To Tenant ───────────────
const resendSettlementToTenant = async ({ settlementId, deductions, user, userType }) => {
  const roleKey = getRoleKey(user, userType);
  if (!["owner", "manager"].includes(roleKey)) {
    throw new ApiError(403, "Only owner or manager can resend settlement to tenant.");
  }

  const settlement = await settlementRepository.findSettlementById(settlementId);
  if (!settlement) {
    throw new ApiError(404, "Settlement not found.");
  }

  const flat = await settlementRepository.findFlatById(settlement.flatId);
  await ensureOwnerOrManagerAccess({ flat, user, roleKey });

  if (settlement.status !== "tenant_rejected") {
    throw new ApiError(400, "Only tenant-rejected settlement can be resent.");
  }

  if (settlement.resolutionSource === "tenant_after_admin") {
    throw new ApiError(400, "Cannot resend settlement. This settlement was rejected by the tenant after admin mediation and is final. Please contact support.");
  }

  // If deductions are passed during resend, map reason => remark and recalculate
  if (deductions && Array.isArray(deductions)) {
    settlement.deductions = deductions.map((d) => ({
      remark: d.remark || d.reason || "",
      amount: Number(d.amount || 0),
    }));

    settlement.totalDeductions = settlement.deductions.reduce((sum, d) => sum + d.amount, 0);
    settlement.finalAmount = settlement.advanceAmount - settlement.totalDeductions;
  }

  settlement.status = "owner_requested";
  settlement.tenantRespondedAt = null;
  settlement.tenantResponseAction = undefined;
  settlement.tenantRejectionReason = null;
  settlement.resolutionSource = undefined;
  settlement.resolvedAt = null;

  // Reset admin-cycle metadata for a fresh owner request round
  settlement.escalatedBy = null;
  settlement.escalatedAt = null;
  settlement.reviewedByAdmin = null;
  settlement.adminSentToTenantAt = null;
  settlement.tenantResponseDueAt = null;

  const saved = await settlementRepository.saveSettlement(settlement);

  try {
    await notifySettlementOwnerRequested(saved.tenantId, {
      flatNumber: flat?.flatNumber || "",
      initiatedByName: user.fullName || user.name || "Owner/Manager",
    });
  } catch (notifyErr) {
    console.error("⚠️ Settlement resend notification failed (continuing):", notifyErr.message);
  }

  return saved;
};

// ─── Get Settlement Details ───────────────────────────────────────────
const getSettlementDetails = async ({ settlementId, user, userType }) => {
  const settlement = await settlementRepository.findSettlementByIdPopulated(settlementId);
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

  const settlement = await settlementRepository.findSettlementById(settlementId);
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

    const saved = await settlementRepository.saveSettlement(settlement);

    const flat = await settlementRepository.findFlatById(saved.flatId);
    const adminIds = previousStatus === "admin_sent_to_tenant" ? await getAdminIds() : [];

    try {
      await notifySettlementTenantAccepted(toStrId(flat?.owner), toStrId(flat?.manager), adminIds, {
        tenantName: user.fullName || "Tenant",
        flatNumber: flat?.flatNumber || "",
      });
    } catch (notifyErr) {
      console.error("⚠️ Settlement accepted notification failed (continuing):", notifyErr.message);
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

  const saved = await settlementRepository.saveSettlement(settlement);

  const flat = await settlementRepository.findFlatById(saved.flatId);
  const adminIds = previousStatus === "admin_sent_to_tenant" ? await getAdminIds() : [];
  const supportPhone = getSupportPhone();

  // 1. Always notify Owner/Manager about rejection. Add Admins only if they were involved.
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
    console.error("⚠️ Settlement reject notification failed (continuing):", notifyErr.message);
  }

  // 2. ONLY tell the Tenant to contact support for the FINAL (post-admin) rejection.
  if (previousStatus === "admin_sent_to_tenant") {
    try {
      await notifySettlementSupportContact(saved.tenantId, { supportPhone });
    } catch (notifyErr) {
      console.error("⚠️ Settlement support-contact notification failed (continuing):", notifyErr.message);
    }
  }

  return { settlement: saved, supportPhone };
};

// Legacy compatibility endpoint: confirm => tenant accept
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

// Legacy compatibility endpoint: reject => tenant reject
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

  const settlement = await settlementRepository.findSettlementById(settlementId);
  if (!settlement) {
    throw new ApiError(404, "Settlement not found.");
  }

  const flat = await settlementRepository.findFlatById(settlement.flatId);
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

  const saved = await settlementRepository.saveSettlement(settlement);

  const adminIds = await getAdminIds();
  const tenant = await settlementRepository.findTenantById(saved.tenantId);

  try {
    await notifySettlementEscalatedToAdmin(adminIds, {
      tenantName: tenant?.fullName || "Tenant",
      flatNumber: flat?.flatNumber || "",
      escalatedByName: user.fullName || user.name || "Owner/Manager",
    });
  } catch (notifyErr) {
    console.error("⚠️ Settlement escalated notification failed (continuing):", notifyErr.message);
  }

  return saved;
};

// ─── Admin Send To Tenant With Deadline ───────────────────────────────
const sendSettlementToTenantByAdmin = async ({ settlementId, tenantResponseDueAt, hours, user, userType }) => {
  const roleKey = getRoleKey(user, userType);
  if (roleKey !== "admin") {
    throw new ApiError(403, "Only admin can send settlement to tenant with deadline.");
  }

  const settlement = await settlementRepository.findSettlementById(settlementId);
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

  const saved = await settlementRepository.saveSettlement(settlement);

  const tenant = await settlementRepository.findTenantById(saved.tenantId);
  const flat = await settlementRepository.findFlatById(saved.flatId);
  const dueAtText = formatISTDateTime(dueAt);

  try {
    await notifySettlementSentToTenant(saved.tenantId, {
      flatNumber: flat?.flatNumber || "",
      dueAtText,
    });
  } catch (notifyErr) {
    console.error("⚠️ Notify tenant about admin settlement request failed (continuing):", notifyErr.message);
  }

  try {
    await notifySettlementAdminProceeding(toStrId(flat?.owner), toStrId(flat?.manager), {
      tenantName: tenant?.fullName || "Tenant",
      flatNumber: flat?.flatNumber || "",
      dueAtText,
    });
  } catch (notifyErr) {
    console.error("⚠️ Notify owner/manager about admin processing failed (continuing):", notifyErr.message);
  }

  return saved;
};

// ─── Admin Manually Resolve Settlement (After Offline Negotiation) ──
const resolveSettlementByAdmin = async ({ settlementId, user, userType }) => {
  const roleKey = getRoleKey(user, userType);
  if (roleKey !== "admin") {
    throw new ApiError(403, "Only admin can manually resolve settlements.");
  }

  const settlement = await settlementRepository.findSettlementById(settlementId);
  if (!settlement) {
    throw new ApiError(404, "Settlement not found.");
  }

  // Allow admin to resolve tenant_rejected (after admin), but block truly final statuses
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

  const saved = await settlementRepository.saveSettlement(settlement);

  const flat = await settlementRepository.findFlatById(saved.flatId);
  const tenant = await settlementRepository.findTenantById(saved.tenantId);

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
    console.error("⚠️ Settlement manual admin resolve notification failed (continuing):", notifyErr.message);
  }

  return saved;
};

// ─── Auto-Accept Expired Admin Deadlines ──────────────────────────────
const autoAcceptExpiredSettlements = async () => {
  const now = new Date();
  const expired = await settlementRepository.findSettlementsForAutoAccept(now);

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

      await settlementRepository.saveSettlement(settlement);

      const flat = await settlementRepository.findFlatById(settlement.flatId);
      const tenant = await settlementRepository.findTenantById(settlement.tenantId);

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
        console.error("⚠️ Settlement auto-accept notification failed (continuing):", notifyErr.message);
      }

      acceptedCount += 1;
    } catch (err) {
      failedCount += 1;
      console.error(`❌ Failed to auto-accept settlement ${settlement?._id}:`, err.message);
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
  const flat = await settlementRepository.findFlatById(flatId);

  if (!flat) {
    throw new ApiError(404, "Flat not found.");
  }

  if (!["owner", "manager", "admin"].includes(roleKey)) {
    throw new ApiError(403, "Access denied.");
  }

  if (roleKey !== "admin") {
    await ensureOwnerOrManagerAccess({ flat, user, roleKey });
  }

  return settlementRepository.findActiveSettlementByFlatId(flatId, page, limit);
};

// ─── Get All Settlements by Flat ID (history) ───────────────────────────────────
const getSettlementsByFlat = async ({ flatId, user, userType, page = 1, limit = 10 }) => {
  const roleKey = getRoleKey(user, userType);
  const flat = await settlementRepository.findFlatById(flatId);

  if (!flat) {
    throw new ApiError(404, "Flat not found.");
  }

  if (!["owner", "manager", "admin"].includes(roleKey)) {
    throw new ApiError(403, "Access denied.");
  }

  if (roleKey !== "admin") {
    await ensureOwnerOrManagerAccess({ flat, user, roleKey });
  }

  return settlementRepository.findAllSettlementsByFlatId(flatId, page, limit);
};

// ─── Get All Settlements by Assignment ID (history) ──────────────────────────────
const getSettlementsByAssignment = async ({ assignmentId, filter = "all", user, userType, page = 1, limit = 10 }) => {
  const roleKey = getRoleKey(user, userType);
  const assignment = await settlementRepository.findAssignment(assignmentId);

  if (!assignment) {
    throw new ApiError(404, "Assignment not found.");
  }

  if (!["owner", "manager", "admin", "tenant"].includes(roleKey)) {
    throw new ApiError(403, "Access denied.");
  }

  // Tenant can only see their own assignments
  if (roleKey === "tenant") {
    if (assignment.tenant.toString() !== user._id.toString()) {
      throw new ApiError(403, "Access denied. This assignment is not yours.");
    }
  }

  // Owner/Manager check
  if (roleKey === "owner" || roleKey === "manager") {
    const flat = await settlementRepository.findFlatById(assignment.flat);
    await ensureOwnerOrManagerAccess({ flat, user, roleKey });
  }

  return settlementRepository.findSettlementsByAssignmentId(assignmentId, filter, page, limit);
};

// ─── Tenant My Active Settlements by Flat ─────────────────────────────
const getMyActiveSettlements = async ({ flatId, user, page = 1, limit = 10 }) => {
  return settlementRepository.findActiveSettlementsByTenantAndFlat(user._id, flatId, page, limit);
};

// ─── Tenant My Completed Settlements by Flat ──────────────────────────
const getMyCompletedSettlements = async ({ flatId, user, page = 1, limit = 10 }) => {
  return settlementRepository.findCompletedSettlementsByTenantAndFlat(user._id, flatId, page, limit);
};

// ─── Tenant My All Completed Settlements ──────────────────────────────
const getMyAllCompletedSettlements = async ({ user, page = 1, limit = 10 }) => {
  return settlementRepository.findCompletedSettlementsByTenant(user._id, page, limit);
};

// ─── Admin: Get All Escalated Settlements ─────────────────────────────
const getEscalatedSettlementsForAdmin = async ({ user, userType, filter = "active", page = 1, limit = 10 }) => {
  const roleKey = getRoleKey(user, userType);
  if (roleKey !== "admin") {
    throw new ApiError(403, "Only admin can view escalated settlements.");
  }

  return settlementRepository.findEscalatedSettlementsForAdmin(filter, page, limit);
};

// ─── Owner Request Admin Permission ──────────────────────────────────
const requestAdminPermission = async ({ settlementId, reason, user, userType }) => {
  const roleKey = getRoleKey(user, userType);
  if (!["owner", "manager"].includes(roleKey)) {
    throw new ApiError(403, "Only owner or manager can initiate settlement.");
  }

  const settlement = await settlementRepository.findSettlementById(settlementId);
  if (!settlement) {
    throw new ApiError(404, "Settlement not found.");
  }

  const flat = await settlementRepository.findFlatById(settlement.flatId);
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

  const saved = await settlementRepository.saveSettlement(settlement);

  const adminIds = await getAdminIds();
  const tenant = await settlementRepository.findTenantById(saved.tenantId);
  try {
    await notifySettlementPermissionRequestedToAdmin(adminIds, {
      flatNumber: flat?.flatNumber || "",
      tenantName: tenant?.fullName || "Tenant",
      ownerName: user.fullName || user.name || "Owner/Manager",
      reason: reason || "",
    });
  } catch (notifyErr) {
    console.error("⚠️ Settlement permission requested notification failed (continuing):", notifyErr.message);
  }

  return saved;
};

// ─── Admin Grant Completion Permission ───────────────────────────────
const grantCompletionPermission = async ({ settlementId, user, userType }) => {
  const roleKey = getRoleKey(user, userType);
  if (roleKey !== "admin") {
    throw new ApiError(403, "Only admin can grant settlement completion permission.");
  }

  const settlement = await settlementRepository.findSettlementById(settlementId);
  if (!settlement) {
    throw new ApiError(404, "Settlement not found.");
  }

  if (settlement.status !== "owner_permission_requested" || !settlement.ownerRequestedAdminPermission) {
    throw new ApiError(400, "No active permission request exists for this settlement.");
  }

  settlement.status = "tenant_not_responding_admin_permitted";
  settlement.adminGrantedCompletionPermission = true;

  const saved = await settlementRepository.saveSettlement(settlement);

  const flat = await settlementRepository.findFlatById(saved.flatId);
  try {
    await notifySettlementPermissionGranted(toStrId(flat?.owner), toStrId(flat?.manager), {
      flatNumber: flat?.flatNumber || "",
      tenantName: (await settlementRepository.findTenantById(saved.tenantId))?.fullName || "Tenant",
    });
  } catch (notifyErr) {
    console.error("⚠️ Settlement permission granted notification failed (continuing):", notifyErr.message);
  }

  return saved;
};

// ─── Owner Complete Settlement With Permission ───────────────────────
const ownerCompleteSettlement = async ({ settlementId, user, userType }) => {
  const roleKey = getRoleKey(user, userType);
  if (!["owner", "manager"].includes(roleKey)) {
    throw new ApiError(403, "Only owner or manager can complete the settlement.");
  }

  const settlement = await settlementRepository.findSettlementById(settlementId);
  if (!settlement) {
    throw new ApiError(404, "Settlement not found.");
  }

  const flat = await settlementRepository.findFlatById(settlement.flatId);
  await ensureOwnerOrManagerAccess({ flat, user, roleKey });

  if (settlement.status !== "tenant_not_responding_admin_permitted" || !settlement.adminGrantedCompletionPermission) {
    throw new ApiError(400, "Admin permission has not been granted to complete this settlement.");
  }

  settlement.status = "owner_completed_with_permission";
  settlement.resolvedAt = new Date();
  settlement.resolutionSource = "owner_manual";

  return settlementRepository.saveSettlement(settlement);
};

export const settlementService = {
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
  getSettlementsByAssignment,
  getMyActiveSettlements,
  getMyCompletedSettlements,
  getMyAllCompletedSettlements,
  getEscalatedSettlementsForAdmin,
  requestAdminPermission,
  grantCompletionPermission,
  ownerCompleteSettlement,
};

export default settlementService;
