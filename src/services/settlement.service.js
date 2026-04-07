import ApiError from "../utils/ApiError.js";
import { settlementRepository } from "../repository/settlment.repository.js";

// ─── Initiate Settlement ────────────────────────────────────────────
const initiateSettlement = async ({ tenantId, flatId, deductions = [], user }) => {
  const tenant = await settlementRepository.findTenantById(tenantId);
  const flat = await settlementRepository.findFlatById(flatId);

  if (!tenant || !flat) {
    throw new ApiError(404, "Tenant or Flat not found.");
  }

  if (tenant.flat?.toString() !== flatId) {
    throw new ApiError(400, "Tenant is not assigned to this flat.");
  }

  // Permission check
  if (user.role === "Owner") {
    if (flat.owner.toString() !== user._id.toString()) {
      throw new ApiError(403, "Access denied. You do not own this flat.");
    }
  }

  if (user.role === "Manager") {
    const manager = await settlementRepository.findManagerById(user._id);
    if (!manager.responsibilities?.removeTenant) {
      throw new ApiError(403, "Access denied. removeTenant permission missing.");
    }
    if (manager.owner.toString() !== flat.owner.toString()) {
      throw new ApiError(403, "Access denied. You do not manage this flat.");
    }
  }

  // Prevent duplicate pending settlement
  const existingPending = await settlementRepository.findPendingSettlement(tenantId, flatId);
  if (existingPending) {
    throw new ApiError(400, "A pending settlement already exists for this tenant and flat.");
  }

  // advanceAmount = security deposit already paid by tenant
  const advanceAmount = tenant.securityDeposit?.paidDeposit || 0;

  const settlement = await settlementRepository.createSettlement({
    tenantId,
    flatId,
    advanceAmount,
    deductions,
    createdBy: user._id,
  });

  return settlement;
};

// ─── Update Deductions ──────────────────────────────────────────────
const updateDeductions = async ({ settlementId, deductions, user }) => {
  const settlement = await settlementRepository.findSettlementById(settlementId);

  if (!settlement) {
    throw new ApiError(404, "Settlement not found.");
  }

  if (settlement.status !== "pending") {
    throw new ApiError(400, "Can only update deductions for pending settlements.");
  }

  // Permission check via flat
  const flat = await settlementRepository.findFlatById(settlement.flatId);

  if (user.role === "Owner" && flat.owner.toString() !== user._id.toString()) {
    throw new ApiError(403, "Access denied. You do not own this flat.");
  }

  if (user.role === "Manager") {
    const manager = await settlementRepository.findManagerById(user._id);
    if (manager.owner.toString() !== flat.owner.toString()) {
      throw new ApiError(403, "Access denied. You do not manage this flat.");
    }
  }

  // Replace deductions — pre-validate hook recalculates totals
  settlement.deductions = deductions;

  const saved = await settlementRepository.saveSettlement(settlement);
  return saved;
};

// ─── Get Settlement Details ─────────────────────────────────────────
const getSettlementDetails = async (settlementId) => {
  const settlement = await settlementRepository.findSettlementByIdPopulated(settlementId);

  if (!settlement) {
    throw new ApiError(404, "Settlement not found.");
  }

  return settlement;
};

// ─── Confirm Settlement (Tenant confirms) ───────────────────────────
const confirmSettlement = async ({ settlementId, user }) => {
  const settlement = await settlementRepository.findSettlementById(settlementId);

  if (!settlement) {
    throw new ApiError(404, "Settlement not found.");
  }

  if (settlement.status === "completed") {
    throw new ApiError(400, "Settlement is already confirmed.");
  }

  // Only the tenant themselves can confirm
  if (settlement.tenantId.toString() !== user._id.toString()) {
    throw new ApiError(403, "Access denied. Only the tenant can confirm the settlement.");
  }

  settlement.status = "completed";
  const saved = await settlementRepository.saveSettlement(settlement);

  return saved;
};
// ─── Get Active (Pending) Settlement by Flat ID ─────────────────────
const getActiveSettlementByFlat = async ({ flatId, user, page = 1, limit = 10 }) => {
  const flat = await settlementRepository.findFlatById(flatId);
  if (!flat) {
    throw new ApiError(404, "Flat not found.");
  }

  // Permission check — only owner or manager
  if (user.role === "Owner" && flat.owner.toString() !== user._id.toString()) {
    throw new ApiError(403, "Access denied. You do not own this flat.");
  }
  if (user.role === "Manager") {
    const manager = await settlementRepository.findManagerById(user._id);
    if (manager.owner.toString() !== flat.owner.toString()) {
      throw new ApiError(403, "Access denied. You do not manage this flat.");
    }
  }

  const result = await settlementRepository.findActiveSettlementByFlatId(flatId, page, limit);
  return result;
};

// ─── Get All Settlements by Flat ID (History) ───────────────────────
const getSettlementsByFlat = async ({ flatId, user, page = 1, limit = 10 }) => {
  const flat = await settlementRepository.findFlatById(flatId);
  if (!flat) {
    throw new ApiError(404, "Flat not found.");
  }

  // Permission check — only owner or manager
  if (user.role === "Owner" && flat.owner.toString() !== user._id.toString()) {
    throw new ApiError(403, "Access denied. You do not own this flat.");
  }
  if (user.role === "Manager") {
    const manager = await settlementRepository.findManagerById(user._id);
    if (manager.owner.toString() !== flat.owner.toString()) {
      throw new ApiError(403, "Access denied. You do not manage this flat.");
    }
  }

  const result = await settlementRepository.findAllSettlementsByFlatId(flatId, page, limit);
  return result;
};

// ─── Get My Active Settlements by Flat (Tenant view) ────────────────
const getMyActiveSettlements = async ({ flatId, user, page = 1, limit = 10 }) => {
  const result = await settlementRepository.findActiveSettlementsByTenantAndFlat(user._id, flatId, page, limit);
  return result;
};

// ─── Get My Completed Settlements by Flat (Tenant view) ─────────────
const getMyCompletedSettlements = async ({ flatId, user, page = 1, limit = 10 }) => {
  const result = await settlementRepository.findCompletedSettlementsByTenantAndFlat(user._id, flatId, page, limit);
  return result;
};

export const settlementService = {
  initiateSettlement,
  updateDeductions,
  getSettlementDetails,
  confirmSettlement,
  getActiveSettlementByFlat,
  getSettlementsByFlat,
  getMyActiveSettlements,
  getMyCompletedSettlements,
};

export default settlementService;
