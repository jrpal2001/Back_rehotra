import Settlement, {
  CLOSED_SETTLEMENT_STATUSES,
  OPEN_SETTLEMENT_STATUSES,
} from "../models/Settlement.model.js";
import { Tenant } from "../models/users/Tenant.model.js";
import FlatModel from "../models/Flat.model.js";
import { Manager } from "../models/users/Manager.model.js";
import Assignment from "../models/Assignment.model.js";
import BuildingModel from "../models/Building.model.js";
import Admin from "../models/admin/Admin.js";

// Find tenant by ID
const findTenantById = async (tenantId) => {
  return Tenant.findById(tenantId);
};

// Find flat by ID
const findFlatById = async (flatId) => {
  return FlatModel.findById(flatId)
    .populate("building", "buildingName")
    .populate("owner", "fullName phone")
    .populate("manager", "fullName phone");
};

// Find building by ID
const findBuildingById = async (buildingId) => {
  return BuildingModel.findById(buildingId).select("buildingName");
};

// Find manager by ID
const findManagerById = async (managerId) => {
  return Manager.findById(managerId);
};

// Find all admin IDs
const findAllAdmins = async () => {
  return Admin.find().select("_id").lean();
};

// Find assignment by ID or by tenant + flat fallback
const findAssignment = async (assignmentId, tenantId, flatId) => {
  if (assignmentId) {
    return Assignment.findById(assignmentId);
  }

  // Legacy fallback: latest assignment for this tenant + flat
  return Assignment.findOne({ tenant: tenantId, flat: flatId }).sort({ createdAt: -1 });
};

// Find existing open settlement for assignment
const findOpenSettlementByAssignment = async (assignmentId) => {
  return Settlement.findOne({
    assignmentId,
    status: { $in: OPEN_SETTLEMENT_STATUSES },
  }).sort({ createdAt: -1 });
};

// Create a new settlement document
const createSettlement = async (data) => {
  const settlement = new Settlement(data);
  return settlement.save();
};

// Find settlement by ID
const findSettlementById = async (id) => {
  return Settlement.findById(id);
};

// Find settlement by ID with populated refs
const findSettlementByIdPopulated = async (id) => {
  return Settlement.findById(id)
    .populate("tenantId", "_id fullName phone")
    .populate({
      path: "flatId",
      populate: [
        { path: "building", select: "_id buildingName" },
        { path: "owner", select: "_id fullName phone" },
        { path: "manager", select: "_id fullName phone" },
      ],
    })
    .populate({
      path: "assignmentId",
      populate: [
        { path: "owner", select: "_id fullName phone" },
        { path: "manager", select: "_id fullName phone" },
      ],
    })
    .populate("createdBy", "_id fullName phone role")
    .populate("escalatedBy", "_id fullName phone role")
    .populate("reviewedByAdmin", "_id name email phone");
};

// Save an existing settlement document
const saveSettlement = async (settlement) => {
  return settlement.save();
};

// Pagination helper
const paginateQuery = async (model, query, options, page = 1, limit = 10) => {
  const skip = (page - 1) * limit;
  const totalDocs = await model.countDocuments(query);
  const totalPages = Math.ceil(totalDocs / limit);

  let mQuery = model.find(query);

  if (options.populate) {
    options.populate.forEach((pop) => {
      mQuery = mQuery.populate(pop);
    });
  }

  if (options.sort) {
    mQuery = mQuery.sort(options.sort);
  }

  const data = await mQuery.skip(skip).limit(limit).exec();

  return {
    data,
    meta: {
      totalDocs,
      totalPages,
      currentPage: page,
      pageSize: limit,
    },
  };
};

// Shared populate config for settlement list APIs (lean flat + tenant)
const SETTLEMENT_LIST_POPULATE = [
  { path: "tenantId", select: "fullName phone" },
  {
    path: "flatId",
    select: "flatNumber floorLabel building owner manager",
    populate: [
      { path: "building", select: "buildingName" },
      { path: "owner", select: "fullName phone" },
      { path: "manager", select: "fullName phone" },
    ],
  },
  {
    path: "assignmentId",
    select: "rentAmount leaseStart leaseEnd owner manager",
    populate: [
      { path: "owner", select: "fullName phone" },
      { path: "manager", select: "fullName phone" },
    ],
  },
];

// Find active settlement by flat ID
const findActiveSettlementByFlatId = async (flatId, page = 1, limit = 10) => {
  return paginateQuery(
    Settlement,
    { flatId, status: { $in: OPEN_SETTLEMENT_STATUSES } },
    {
      populate: SETTLEMENT_LIST_POPULATE,
      sort: { createdAt: -1 },
    },
    page,
    limit
  );
};

// Find all settlements by flat ID (history)
const findAllSettlementsByFlatId = async (flatId, page = 1, limit = 10) => {
  return paginateQuery(
    Settlement,
    { flatId },
    {
      populate: SETTLEMENT_LIST_POPULATE,
      sort: { createdAt: -1 },
    },
    page,
    limit
  );
};

// Find all settlements by assignment ID (history)
const findSettlementsByAssignmentId = async (assignmentId, filter = "all", page = 1, limit = 10) => {
  let query = { assignmentId };
  if (filter === "complete" || filter === "completed" || filter === "closed") {
    query.status = { $in: CLOSED_SETTLEMENT_STATUSES };
  } else if (filter === "active" || filter === "open" || filter === "pending") {
    query.status = { $in: OPEN_SETTLEMENT_STATUSES };
  } else if (filter === "reject" || filter === "rejected") {
    query.status = "tenant_rejected";
  } else if (filter === "escalated") {
    query.status = { $in: ["escalated_to_admin", "admin_sent_to_tenant"] };
  } else if (filter === "permission_requested" || filter === "owner_permission_requested") {
    query.status = "owner_permission_requested";
  }

  return paginateQuery(
    Settlement,
    query,
    {
      populate: SETTLEMENT_LIST_POPULATE,
      sort: { createdAt: -1 },
    },
    page,
    limit
  );
};

// Find active settlements for a tenant by flat ID
const findActiveSettlementsByTenantAndFlat = async (tenantId, flatId, page = 1, limit = 10) => {
  return paginateQuery(
    Settlement,
    { tenantId, flatId, status: { $in: OPEN_SETTLEMENT_STATUSES } },
    { populate: SETTLEMENT_LIST_POPULATE, sort: { createdAt: -1 } },
    page,
    limit
  );
};

// Find completed settlements for a tenant by flat ID
const findCompletedSettlementsByTenantAndFlat = async (tenantId, flatId, page = 1, limit = 10) => {
  return paginateQuery(
    Settlement,
    { tenantId, flatId, status: { $in: CLOSED_SETTLEMENT_STATUSES } },
    { populate: SETTLEMENT_LIST_POPULATE, sort: { createdAt: -1 } },
    page,
    limit
  );
};

// Find all completed settlements for a tenant
const findCompletedSettlementsByTenant = async (tenantId, page = 1, limit = 10) => {
  return paginateQuery(
    Settlement,
    { tenantId, status: { $in: CLOSED_SETTLEMENT_STATUSES } },
    { populate: SETTLEMENT_LIST_POPULATE, sort: { createdAt: -1 } },
    page,
    limit
  );
};

// Find escalated settlements for admin dashboard
// filter: "new" | "active" | "completed" | "all" (default: "active")
//  - new: escalated_to_admin
//  - active: escalated_to_admin, admin_sent_to_tenant, tenant_rejected after admin
//  - completed: admin_auto_accepted (both auto and manual resolve end up here)
//  - all: every settlement the admin was ever involved in
const findEscalatedSettlementsForAdmin = async (filter = "active", page = 1, limit = 10) => {
  let query = {};

  if (filter === "new") {
    query = { status: "escalated_to_admin" };
  } else if (filter === "permission_requested") {
    query = { status: "owner_permission_requested" };
  } else if (filter === "active") {
    query = {
      $or: [
        { status: { $in: ["escalated_to_admin", "admin_sent_to_tenant", "owner_permission_requested", "tenant_not_responding_admin_permitted"] } },
        { status: "tenant_rejected", resolutionSource: "tenant_after_admin" },
      ],
    };
  } else if (filter === "completed") {
    query = {
      $or: [
        { status: "admin_auto_accepted" },
        { status: "admin_resolved" },
        { status: "tenant_accepted", resolutionSource: "tenant_after_admin" },
      ],
    };
  } else {
    // "all" — everything admin was involved in
    query = {
      $or: [
        { status: { $in: ["escalated_to_admin", "admin_sent_to_tenant", "admin_auto_accepted", "admin_resolved", "tenant_accepted"] }, resolutionSource: { $exists: true } },
        { escalatedAt: { $ne: null } },
      ],
    };
  }

  return paginateQuery(
    Settlement,
    query,
    {
      populate: [
        { path: "tenantId", select: "fullName phone" },
        {
          path: "flatId",
          select: "flatNumber floorLabel building owner manager",
          populate: [
            { path: "building", select: "buildingName" },
            { path: "owner", select: "fullName phone" },
            { path: "manager", select: "fullName phone" },
          ],
        },
        {
          path: "assignmentId",
          select: "rentAmount leaseStart leaseEnd owner manager",
          populate: [
            { path: "owner", select: "fullName phone" },
            { path: "manager", select: "fullName phone" },
          ],
        },
        { path: "escalatedBy", select: "fullName phone role" },
        { path: "createdBy", select: "fullName phone role" },
      ],
      sort: { escalatedAt: -1, createdAt: -1 },
    },
    page,
    limit
  );
};

// Auto-accept candidates: admin sent to tenant but deadline has passed
const findSettlementsForAutoAccept = async (now) => {
  return Settlement.find({
    status: "admin_sent_to_tenant",
    tenantResponseDueAt: { $lte: now },
  });
};

export const settlementRepository = {
  findTenantById,
  findFlatById,
  findBuildingById,
  findManagerById,
  findAllAdmins,
  findAssignment,
  findOpenSettlementByAssignment,
  createSettlement,
  findSettlementById,
  findSettlementByIdPopulated,
  saveSettlement,
  findActiveSettlementByFlatId,
  findAllSettlementsByFlatId,
  findSettlementsByAssignmentId,
  findActiveSettlementsByTenantAndFlat,
  findCompletedSettlementsByTenantAndFlat,
  findCompletedSettlementsByTenant,
  findEscalatedSettlementsForAdmin,
  findSettlementsForAutoAccept,
};

export default settlementRepository;
