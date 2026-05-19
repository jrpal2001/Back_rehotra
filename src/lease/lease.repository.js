/**
 * 🗄️ Lease Repository
 * Data access layer for LeaseAgreement, LeaseAmountPayment, and MaintenancePayment.
 */

import LeaseAgreement, { ACTIVE_LEASE_STATUSES, CLOSED_LEASE_STATUSES } from "./LeaseAgreement.model.js";
import LeaseAmountPayment from "./LeaseAmountPayment.model.js";
import MaintenancePayment from "./LeasePayment.model.js";
import FlatModel from "../models/Flat.model.js";
import BuildingModel from "../models/Building.model.js";
import { Tenant } from "../models/users/Tenant.model.js";
import { Manager } from "../models/users/Manager.model.js";
import { Owner } from "../models/users/Owner.model.js";

// =============================================
//  LOOKUPS
// =============================================

const findTenantById = async (tenantId) => {
  return Tenant.findById(tenantId);
};

const findFlatById = async (flatId) => {
  return FlatModel.findById(flatId)
    .populate("building", "buildingName")
    .populate("owner", "fullName phone")
    .populate("manager", "fullName phone");
};

const findBuildingById = async (buildingId) => {
  return BuildingModel.findById(buildingId).select("buildingName");
};

const findManagerById = async (managerId) => {
  return Manager.findById(managerId);
};

const findOwnerById = async (ownerId) => {
  return Owner.findById(ownerId);
};

const updateOwnerTenants = async (ownerId, tenantId, action = "add") => {
  if (action === "add") {
    return Owner.findByIdAndUpdate(ownerId, { $addToSet: { tenants: tenantId } });
  } else {
    return Owner.findByIdAndUpdate(ownerId, { $pull: { tenants: tenantId } });
  }
};

const updateTenantProfile = async (tenantId, data) => {
  return Tenant.findByIdAndUpdate(tenantId, data, { new: true });
};

// =============================================
//  LEASE AGREEMENT CRUD
// =============================================

const createLeaseAgreement = async (data) => {
  const lease = new LeaseAgreement(data);
  return lease.save();
};

const findLeaseById = async (id) => {
  return LeaseAgreement.findById(id);
};

const findLeaseByIdPopulated = async (id) => {
  return LeaseAgreement.findById(id)
    .populate("tenant", "_id fullName phone email rehotraID profilePhoto totalMembers maritalStatus")
    .populate({
      path: "flat",
      populate: [
        { path: "building", select: "_id buildingName" },
        { path: "owner", select: "_id fullName phone" },
        { path: "manager", select: "_id fullName phone" },
      ],
    })
    .populate("owner", "_id fullName phone")
    .populate("manager", "_id fullName phone")
    .populate("createdBy", "_id fullName phone role")
    .populate("leasePayments"); // populate flexible payment history
};

const saveLease = async (lease) => {
  return lease.save();
};

const findActiveLeaseByFlat = async (flatId) => {
  return LeaseAgreement.findOne({
    flat: flatId,
    status: { $in: ACTIVE_LEASE_STATUSES },
  }).sort({ createdAt: -1 });
};

const findActiveLeaseByTenantAndFlat = async (tenantId, flatId) => {
  return LeaseAgreement.findOne({
    tenant: tenantId,
    flat: flatId,
    status: { $in: ACTIVE_LEASE_STATUSES },
  }).sort({ createdAt: -1 });
};

const findLeasesByFlat = async (flatId, page = 1, limit = 10) => {
  const skip = (page - 1) * limit;
  const [docs, total] = await Promise.all([
    LeaseAgreement.find({ flat: flatId })
      .populate("tenant", "_id fullName phone rehotraID profilePhoto")
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    LeaseAgreement.countDocuments({ flat: flatId }),
  ]);
  return { docs, total, page, limit, totalPages: Math.ceil(total / limit) };
};

const findLeasesByTenant = async (tenantId, status = null, page = 1, limit = 10) => {
  const skip = (page - 1) * limit;
  const query = { tenant: tenantId };
  if (status) query.status = status;

  const [docs, total] = await Promise.all([
    LeaseAgreement.find(query)
      .populate({
        path: "flat",
        populate: [{ path: "building", select: "_id buildingName" }],
      })
      .populate("owner", "_id fullName phone")
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    LeaseAgreement.countDocuments(query),
  ]);
  return { docs, total, page, limit, totalPages: Math.ceil(total / limit) };
};

const findLeasesByOwner = async (ownerId, status = null, page = 1, limit = 10) => {
  const skip = (page - 1) * limit;
  const query = { owner: ownerId };
  if (status) query.status = status;

  const [docs, total] = await Promise.all([
    LeaseAgreement.find(query)
      .populate("tenant", "_id fullName phone rehotraID profilePhoto")
      .populate({
        path: "flat",
        populate: [{ path: "building", select: "_id buildingName" }],
      })
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    LeaseAgreement.countDocuments(query),
  ]);
  return { docs, total, page, limit, totalPages: Math.ceil(total / limit) };
};

// =============================================
//  LEASE AMOUNT PAYMENT CRUD (Flexible payments)
// =============================================

const createLeaseAmountPayment = async (data) => {
  const payment = new LeaseAmountPayment(data);
  return payment.save(); // pre-save hook auto-updates LeaseAgreement totals
};

const findLeaseAmountPaymentsByLease = async (leaseId, page = 1, limit = 20) => {
  const skip = (page - 1) * limit;
  const [docs, total] = await Promise.all([
    LeaseAmountPayment.find({ leaseAgreement: leaseId })
      .sort({ paymentDate: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    LeaseAmountPayment.countDocuments({ leaseAgreement: leaseId }),
  ]);
  return { docs, total, page, limit, totalPages: Math.ceil(total / limit) };
};

// =============================================
//  MAINTENANCE PAYMENT CRUD (Scheduled installments)
// =============================================

const createMaintenancePayment = async (data) => {
  const payment = new MaintenancePayment(data);
  return payment.save();
};

const createMaintenancePayments = async (dataArray) => {
  return MaintenancePayment.insertMany(dataArray);
};

const findMaintenancePaymentById = async (id) => {
  return MaintenancePayment.findById(id);
};

const findMaintenancePaymentsByLease = async (leaseId, page = 1, limit = 20) => {
  const skip = (page - 1) * limit;
  const [docs, total] = await Promise.all([
    MaintenancePayment.find({ leaseAgreement: leaseId })
      .sort({ installmentNumber: 1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    MaintenancePayment.countDocuments({ leaseAgreement: leaseId }),
  ]);
  return { docs, total, page, limit, totalPages: Math.ceil(total / limit) };
};

const findOverdueMaintenancePayments = async (leaseId) => {
  return MaintenancePayment.find({
    leaseAgreement: leaseId,
    status: { $in: ["Pending", "Overdue"] },
    dueDate: { $lt: new Date() },
  }).sort({ dueDate: 1 }).lean();
};

const findPendingMaintenancePayments = async (leaseId) => {
  return MaintenancePayment.find({
    leaseAgreement: leaseId,
    status: { $in: ["Pending", "Partially Paid"] },
  }).sort({ installmentNumber: 1 }).lean();
};

const saveMaintenancePayment = async (payment) => {
  return payment.save();
};


const findBuildingFullById = async (id) => {
  return BuildingModel.findById(id);
};

const findFlatByUnique = async ({ buildingId, floorNumber, flatNumber }) => {
  return FlatModel.findOne({
    building: buildingId,
    floorNumber,
    flatNumber,
  });
};

const createFlat = async (data) => {
  return FlatModel.create(data);
};

const addFlatToBuilding = async (buildingId, flatId) => {
  return BuildingModel.findByIdAndUpdate(
    buildingId,
    { $push: { flats: flatId } },
    { new: true }
  );
};

export const flatRepository = {
  findBuildingById: findBuildingFullById,
  findFlatByUnique,
  createFlat,
  addFlatToBuilding,
};
// =============================================
//  EXPORT
// =============================================

export const leaseRepository = {
  // Lookups
  findTenantById,
  findFlatById,
  findBuildingById,
  findManagerById,
  // Lease Agreement
  createLeaseAgreement,
  findLeaseById,
  findLeaseByIdPopulated,
  saveLease,
  findActiveLeaseByFlat,
  findActiveLeaseByTenantAndFlat,
  findLeasesByFlat,
  findLeasesByTenant,
  findLeasesByOwner,
  // Lease Amount Payments (flexible)
  createLeaseAmountPayment,
  findLeaseAmountPaymentsByLease,
  // Maintenance Payments (scheduled)
  createMaintenancePayment,
  createMaintenancePayments,
  findMaintenancePaymentById,
  findMaintenancePaymentsByLease,
  findOverdueMaintenancePayments,
  findPendingMaintenancePayments,
  saveMaintenancePayment,
  // Profiles
  findOwnerById,
  updateOwnerTenants,
  updateTenantProfile,
};
