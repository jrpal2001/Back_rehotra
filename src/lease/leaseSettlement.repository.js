import LeaseSettlement, {
  LEASE_CLOSED_SETTLEMENT_STATUSES,
  LEASE_OPEN_SETTLEMENT_STATUSES,
} from "./LeaseSettlement.model.js";
import moment from "moment-timezone";
import { Tenant } from "../models/users/Tenant.model.js";
import FlatModel from "../models/Flat.model.js";
import { Manager } from "../models/users/Manager.model.js";
import { LeaseAgreement } from "./LeaseAgreement.model.js";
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
  return BuildingModel.findById(buildingId).select("buildingName owner managers");
};

// Find manager by ID
const findManagerById = async (managerId) => {
  return Manager.findById(managerId);
};

// Find all admin IDs
const findAllAdmins = async () => {
  return Admin.find().select("_id").lean();
};

// Find lease agreement by ID
const findLeaseAgreement = async (leaseAgreementId) => {
  return LeaseAgreement.findById(leaseAgreementId);
};

// Find existing open settlement for lease agreement
const findOpenSettlementByLeaseAgreement = async (leaseAgreementId) => {
  return LeaseSettlement.findOne({
    leaseAgreementId,
    status: { $in: LEASE_OPEN_SETTLEMENT_STATUSES },
  }).sort({ createdAt: -1 });
};

// Create a new settlement document
const createSettlement = async (data) => {
  const settlement = new LeaseSettlement(data);
  return settlement.save();
};

// Find settlement by ID
const findSettlementById = async (id) => {
  return LeaseSettlement.findById(id);
};

// Find settlement by ID with populated refs
const findSettlementByIdPopulated = async (id) => {
  return LeaseSettlement.findById(id)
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
      path: "leaseAgreementId",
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
    path: "leaseAgreementId",
    select: "leaseAmount leaseStartDate leaseEndDate owner manager",
    populate: [
      { path: "owner", select: "fullName phone" },
      { path: "manager", select: "fullName phone" },
    ],
  },
];

// Find active settlement by flat ID
const findActiveSettlementByFlatId = async (flatId, page = 1, limit = 10) => {
  return paginateQuery(
    LeaseSettlement,
    { flatId, status: { $in: LEASE_OPEN_SETTLEMENT_STATUSES } },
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
    LeaseSettlement,
    { flatId },
    {
      populate: SETTLEMENT_LIST_POPULATE,
      sort: { createdAt: -1 },
    },
    page,
    limit
  );
};

// Find completed settlements by building ID (history)
const findAllSettlementsByBuildingId = async ({ buildingId, year, month, page = 1, limit = 10 }) => {
  // Find all flats in the building
  const flats = await FlatModel.find({ building: buildingId }).select("_id").lean();
  const flatIds = flats.map(f => f._id);

  const query = { 
    flatId: { $in: flatIds },
    status: { $in: LEASE_CLOSED_SETTLEMENT_STATUSES }
  };

  if (year) {
    const y = parseInt(year, 10);
    if (!isNaN(y)) {
      let start, end;
      if (month) {
        let m = parseInt(month, 10);
        if (isNaN(m)) {
          const monthsShort = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
          const monthsFull = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
          const mLower = month.toLowerCase();
          const idx = monthsShort.indexOf(mLower);
          if (idx !== -1) {
            m = idx + 1;
          } else {
            const idx2 = monthsFull.indexOf(mLower);
            if (idx2 !== -1) {
              m = idx2 + 1;
            }
          }
        }
        if (!isNaN(m) && m >= 1 && m <= 12) {
          start = moment.tz(`${y}-${String(m).padStart(2, '0')}-01`, "YYYY-MM-DD", "Asia/Kolkata").startOf('month').toDate();
          end = moment.tz(`${y}-${String(m).padStart(2, '0')}-01`, "YYYY-MM-DD", "Asia/Kolkata").endOf('month').toDate();
        }
      }
      if (!start || !end) {
        start = moment.tz(`${y}-01-01`, "YYYY-MM-DD", "Asia/Kolkata").startOf('year').toDate();
        end = moment.tz(`${y}-12-31`, "YYYY-MM-DD", "Asia/Kolkata").endOf('year').toDate();
      }
      query.createdAt = { $gte: start, $lte: end };
    }
  }

  return paginateQuery(
    LeaseSettlement,
    query,
    {
      populate: SETTLEMENT_LIST_POPULATE,
      sort: { createdAt: -1 },
    },
    page,
    limit
  );
};

// Find all settlements by lease agreement ID (history)
const findSettlementsByLeaseAgreementId = async (leaseAgreementId, filter = "all", page = 1, limit = 10) => {
  let query = { leaseAgreementId };
  if (filter === "complete" || filter === "completed" || filter === "closed") {
    query.status = { $in: LEASE_CLOSED_SETTLEMENT_STATUSES };
  } else if (filter === "active" || filter === "open" || filter === "pending") {
    query.status = { $in: LEASE_OPEN_SETTLEMENT_STATUSES };
  } else if (filter === "reject" || filter === "rejected") {
    query.status = "tenant_rejected";
  } else if (filter === "escalated") {
    query.status = { $in: ["escalated_to_admin", "admin_sent_to_tenant"] };
  } else if (filter === "permission_requested" || filter === "owner_permission_requested") {
    query.status = "owner_permission_requested";
  }

  return paginateQuery(
    LeaseSettlement,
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
    LeaseSettlement,
    { tenantId, flatId, status: { $in: LEASE_OPEN_SETTLEMENT_STATUSES } },
    { populate: SETTLEMENT_LIST_POPULATE, sort: { createdAt: -1 } },
    page,
    limit
  );
};

// Find completed settlements for a tenant by flat ID
const findCompletedSettlementsByTenantAndFlat = async (tenantId, flatId, page = 1, limit = 10) => {
  return paginateQuery(
    LeaseSettlement,
    { tenantId, flatId, status: { $in: LEASE_CLOSED_SETTLEMENT_STATUSES } },
    { populate: SETTLEMENT_LIST_POPULATE, sort: { createdAt: -1 } },
    page,
    limit
  );
};

// Find all completed lease settlements for a tenant
const findCompletedSettlementsByTenant = async (tenantId, page = 1, limit = 10) => {
  return paginateQuery(
    LeaseSettlement,
    { tenantId, status: { $in: LEASE_CLOSED_SETTLEMENT_STATUSES } },
    { populate: SETTLEMENT_LIST_POPULATE, sort: { createdAt: -1 } },
    page,
    limit
  );
};

// Find escalated settlements for admin dashboard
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
    // "all"
    query = {
      $or: [
        { status: { $in: ["escalated_to_admin", "admin_sent_to_tenant", "admin_auto_accepted", "admin_resolved", "tenant_accepted"] }, resolutionSource: { $exists: true } },
        { escalatedAt: { $ne: null } },
      ],
    };
  }

  return paginateQuery(
    LeaseSettlement,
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
          path: "leaseAgreementId",
          select: "leaseAmount leaseStartDate leaseEndDate owner manager",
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

// Auto-accept candidates
const findSettlementsForAutoAccept = async (now) => {
  return LeaseSettlement.find({
    status: "admin_sent_to_tenant",
    tenantResponseDueAt: { $lte: now },
  });
};

export const leaseSettlementRepository = {
  findTenantById,
  findFlatById,
  findBuildingById,
  findManagerById,
  findAllAdmins,
  findLeaseAgreement,
  findOpenSettlementByLeaseAgreement,
  createSettlement,
  findSettlementById,
  findSettlementByIdPopulated,
  saveSettlement,
  findActiveSettlementByFlatId,
  findAllSettlementsByFlatId,
  findAllSettlementsByBuildingId,
  findSettlementsByLeaseAgreementId,
  findActiveSettlementsByTenantAndFlat,
  findCompletedSettlementsByTenantAndFlat,
  findCompletedSettlementsByTenant,
  findEscalatedSettlementsForAdmin,
  findSettlementsForAutoAccept,
};

export default leaseSettlementRepository;
