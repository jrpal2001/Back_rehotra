import Settlement from "../models/Settlement.model.js";
import { Tenant } from "../models/users/Tenant.model.js";
import FlatModel from "../models/Flat.model.js";
import { Manager } from "../models/users/Manager.model.js";

// Find tenant by ID
const findTenantById = async (tenantId) => {
  return Tenant.findById(tenantId);
};

// Find flat by ID
const findFlatById = async (flatId) => {
  return FlatModel.findById(flatId);
};

// Find manager by ID
const findManagerById = async (managerId) => {
  return Manager.findById(managerId);
};

// Find existing pending settlement for tenant + flat
const findPendingSettlement = async (tenantId, flatId) => {
  return Settlement.findOne({ tenantId, flatId, status: "pending" });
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
    .populate("tenantId")
    .populate("flatId");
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
    options.populate.forEach(pop => mQuery = mQuery.populate(pop));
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
    }
  };
};

// Find active (pending) settlement by flat ID
const findActiveSettlementByFlatId = async (flatId, page = 1, limit = 10) => {
  return paginateQuery(Settlement, { flatId, status: "pending" }, { populate: ["tenantId", "flatId"], sort: { createdAt: -1 } }, page, limit);
};

// Find all settlements by flat ID (history)
const findAllSettlementsByFlatId = async (flatId, page = 1, limit = 10) => {
  return paginateQuery(Settlement, { flatId }, { populate: ["tenantId", "flatId"], sort: { createdAt: -1 } }, page, limit);
};

// Find active (pending) settlements for a tenant by flat ID
const findActiveSettlementsByTenantAndFlat = async (tenantId, flatId, page = 1, limit = 10) => {
  return paginateQuery(Settlement, { tenantId, flatId, status: "pending" }, { populate: ["flatId"], sort: { createdAt: -1 } }, page, limit);
};

// Find completed settlements for a tenant by flat ID
const findCompletedSettlementsByTenantAndFlat = async (tenantId, flatId, page = 1, limit = 10) => {
  return paginateQuery(Settlement, { tenantId, flatId, status: "completed" }, { populate: ["flatId"], sort: { createdAt: -1 } }, page, limit);
};

export const settlementRepository = {
  findTenantById,
  findFlatById,
  findManagerById,
  findPendingSettlement,
  createSettlement,
  findSettlementById,
  findSettlementByIdPopulated,
  saveSettlement,
  findActiveSettlementByFlatId,
  findAllSettlementsByFlatId,
  findActiveSettlementsByTenantAndFlat,
  findCompletedSettlementsByTenantAndFlat,
};

export default settlementRepository;
