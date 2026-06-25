import mongoose from "mongoose";
import { asyncHandler } from "../utils/asyncHandler.js";
import moment from "moment";
import ApiResponse from "../utils/ApiResponse.js";
import { Tenant } from "../models/users/Tenant.model.js";
import { Owner } from "../models/users/Owner.model.js";
import { Manager } from "../models/users/Manager.model.js";
import Flat from "../models/Flat.model.js";
import Building from "../models/Building.model.js";
import { LeaseAgreement } from "./LeaseAgreement.model.js";
import { MaintenancePayment } from "./LeasePayment.model.js";
import { LeaseAmountPayment } from "./LeaseAmountPayment.model.js";
import { LeaseExpense } from "./LeaseExpense.model.js";
import LeaseMaintenancePaymentRecord from "./LeaseMaintenancePaymentRecord.model.js";
import Rent from "../models/rent.model.js";


// 📊 GET LEASE BUILDINGS (Owner)
const getLeaseBuildings = asyncHandler(async (req, res) => {
  try {
    const user = req.user;

    if (!user || user.role !== "Owner") {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. Only owners can view lease buildings"));
    }

    const buildings = await Building.find({ owner: user._id })
      .select("_id buildingName buildingCity buildingAddress propertyDirection")
      .lean();

    if (!buildings.length) {
      return res
        .status(200)
        .json(ApiResponse.success([], "No buildings found for this owner"));
    }

    const results = await Promise.all(
      buildings.map(async (b) => {
        const leaseFlatIds = await Flat.find({ building: b._id, usageType: "Lease" }).select("_id").lean();
        const leaseFlatIdList = leaseFlatIds.map(f => f._id);

        const activeLeaseTenants = await Tenant.countDocuments({
          building: b._id,
          flat: { $in: leaseFlatIdList },
          isActiveTenant: true,
        });

        const flatsWithHistory = await Flat.find({ building: b._id, usageType: "Lease" })
          .select("previousTenants")
          .lean();

        const movedOutTenants = flatsWithHistory.reduce((count, flat) => {
          return count + (flat.previousTenants?.length || 0);
        }, 0);

        const totalLeaseFlats = await Flat.countDocuments({ building: b._id, usageType: "Lease" });
        const occupiedLeaseFlats = await Flat.countDocuments({ building: b._id, usageType: "Lease", tenant: { $ne: null } });
        const emptyLeaseFlats = await Flat.countDocuments({ building: b._id, usageType: "Lease", tenant: null });

        // Sum lease amount for active leases
        const activeLeases = await LeaseAgreement.find({
          building: b._id,
          status: "Active"
        }).lean();

        const totalLeaseAmount = activeLeases.reduce((sum, l) => sum + (l.leaseAmount || 0), 0);
        const totalLeaseAmountPaid = activeLeases.reduce((sum, l) => sum + (l.paidLeaseAmount || l.leaseAmountPaid || 0), 0);

        return {
          _id: b._id,
          buildingName: b.buildingName,
          buildingCity: b.buildingCity,
          buildingAddress: b.buildingAddress,

          totalLeaseFlats,
          occupiedLeaseFlats,
          emptyLeaseFlats,

          activeLeaseTenants,
          movedOutTenants,
          totalLeaseTenants: activeLeaseTenants + movedOutTenants,
          activeLeasesCount: activeLeases.length,
          totalLeaseAmount,
          totalLeaseAmountPaid
        };
      })
    );

    return res
      .status(200)
      .json(ApiResponse.success(results, "Lease buildings fetched successfully"));

  } catch (error) {
    console.error("❌ Error fetching lease buildings:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch lease buildings", error.message));
  }
});

// 📊 GET ALL LEASE TENANTS (Owner/Manager)
const getAllLeaseTenants = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { buildingId } = req.params;

    if (!buildingId || !mongoose.Types.ObjectId.isValid(buildingId)) {
      return res.status(400).json(ApiResponse.error("Valid buildingId is required"));
    }

    const building = await Building.findById(buildingId).lean();
    if (!building) {
      return res.status(404).json(ApiResponse.error("Building not found"));
    }

    // Role access
    if (user.role === "Owner" && building.owner.toString() !== user._id.toString()) {
      return res.status(403).json(ApiResponse.error("Access denied."));
    }
    if (user.role === "Manager" && !building.managers?.some(m => m.toString() === user._id.toString())) {
      return res.status(403).json(ApiResponse.error("Access denied."));
    }
    if (!["Owner", "Manager", "Admin"].includes(user.role)) {
      return res.status(403).json(ApiResponse.error("Access denied."));
    }

    const leaseFlatIds = await Flat.find({ building: buildingId, usageType: "Lease" }).select("_id").lean();
    const leaseFlatIdList = leaseFlatIds.map(f => f._id);

    const activeTenantsRaw = await Tenant.find({
      building: buildingId,
      flat: { $in: leaseFlatIdList },
      isActiveTenant: true,
    })
      .populate("owner", "fullName phone email")
      .populate("manager", "fullName phone email")
      .populate("building", "buildingName buildingCity buildingAddress propertyDirection")
      .populate("flat", "flatNumber floorLabel flatType leaseAmount leaseMaintenanceAmount")
      .lean();

    const activeTenants = await Promise.all(
      activeTenantsRaw.map(async (tenant) => {
        const latestLease = await LeaseAgreement.findOne({ tenant: tenant._id, status: "Active" })
          .select("leaseStartDate leaseEndDate status leaseAmount paidLeaseAmount remainingLeaseAmount")
          .lean();

        const latestMaintenance = await MaintenancePayment.findOne({ tenant: tenant._id })
          .sort({ dueDate: -1 })
          .select("dueDate status remainingBalance")
          .lean();

        return {
          ...tenant,
          flatType: tenant.flat?.flatType || null,
          usageType: "Lease",
          totalMembers: 1 + (tenant.familyDetails?.length || 0),
          leaseStartDate: latestLease?.leaseStartDate || null,
          leaseEndDate: latestLease?.leaseEndDate || null,
          leaseStatus: latestLease?.status || "N/A",
          leaseAmount: latestLease?.leaseAmount || 0,
          leaseAmountPaid: latestLease?.paidLeaseAmount || 0,
          leaseAmountRemaining: latestLease?.remainingLeaseAmount || 0,
          maintenanceDueDate: latestMaintenance?.dueDate || null,
          maintenancePaymentStatus: latestMaintenance?.status || "N/A",
          maintenanceRemainingBalance: latestMaintenance?.remainingBalance || 0
        };
      })
    );

    // Moved out lease tenants (history from Flats)
    const flats = await Flat.find({ building: buildingId, usageType: "Lease" })
      .select("flatNumber floorLabel flatType previousTenants")
      .populate({
        path: "previousTenants.tenant",
        select: "fullName phone email profilePhoto rehotraID familyDetails",
      })
      .lean();

    const movedOutTenants = [];
    flats.forEach((flat) => {
      if (flat.previousTenants && flat.previousTenants.length > 0) {
        flat.previousTenants.forEach((pt) => {
          if (pt.tenant) {
            movedOutTenants.push({
              _id: pt.tenant._id,
              fullName: pt.tenant.fullName,
              phone: pt.tenant.phone,
              email: pt.tenant.email,
              profilePhoto: pt.tenant.profilePhoto,
              rehotraID: pt.tenant.rehotraID,
              flat: {
                flatNumber: flat.flatNumber,
                floorLabel: flat.floorLabel,
              },
              flatType: flat.flatType || null,
              usageType: "Lease",
              leaseAmount: pt.leaseAmount || pt.rentAmount,
              moveInDate: pt.moveInDate || pt.leaseStartDate,
              moveOutDate: pt.moveOutDate || pt.leaseEndDate,
              totalMembers: 1 + (pt.tenant.familyDetails?.length || 0),
              status: "Moved Out",
            });
          }
        });
      }
    });

    movedOutTenants.sort((a, b) => new Date(b.moveOutDate) - new Date(a.moveOutDate));

    return res.status(200).json(
      ApiResponse.success(
        {
          activeTenants,
          movedOutTenants,
        },
        "Lease tenants fetched successfully"
      )
    );

  } catch (error) {
    console.error("❌ Error fetching lease tenants:", error);
    return res.status(500).json(ApiResponse.error("Failed to fetch lease tenants", error.message));
  }
});

// 📊 GET ALL BUILDINGS LEASE TENANTS (Owner)
const getAllBuildingsLeaseTenants = asyncHandler(async (req, res) => {
  try {
    const user = req.user;

    if (!user || user.role !== "Owner") {
      return res.status(403).json(ApiResponse.error("Access denied. Only owners can view this report"));
    }

    const buildings = await Building.find({ owner: user._id })
      .select("_id buildingName buildingCity buildingAddress propertyDirection")
      .sort({ buildingName: 1 })
      .lean();

    if (!buildings.length) {
      return res.status(200).json(
        ApiResponse.success({
          summary: { totalBuildings: 0, totalTenants: 0 },
          buildings: []
        }, "No buildings found")
      );
    }

    const buildingReports = await Promise.all(
      buildings.map(async (building) => {
        const leaseFlatIds = await Flat.find({ building: building._id, usageType: "Lease" }).select("_id").lean();
        const leaseFlatIdList = leaseFlatIds.map(f => f._id);

        const tenants = await Tenant.find({
          building: building._id,
          flat: { $in: leaseFlatIdList },
          isActiveTenant: true,
        })
          .populate("owner", "fullName phone email")
          .populate("manager", "fullName phone email")
          .populate("building", "buildingName buildingCity buildingAddress propertyDirection")
          .populate("flat", "flatNumber floorLabel flatType leaseAmount leaseMaintenanceAmount")
          .lean();

        if (!tenants.length) {
          return {
            buildingId: building._id,
            buildingName: building.buildingName,
            buildingCity: building.buildingCity,
            buildingAddress: building.buildingAddress,
            propertyDirection: building.propertyDirection,
            totalTenants: 0,
            tenants: [],
          };
        }

        const tenantsWithLeaseData = await Promise.all(
          tenants.map(async (tenant) => {
            const latestLease = await LeaseAgreement.findOne({ tenant: tenant._id, status: "Active" })
              .select("leaseStartDate leaseEndDate status leaseAmount paidLeaseAmount remainingLeaseAmount")
              .lean();

            const latestMaintenance = await MaintenancePayment.findOne({ tenant: tenant._id })
              .sort({ dueDate: -1 })
              .select("dueDate status remainingBalance")
              .lean();

            return {
              ...tenant,
              flatType: tenant.flat?.flatType || null,
              usageType: "Lease",
              totalMembers: 1 + (tenant.familyDetails?.length || 0),
              leaseStartDate: latestLease?.leaseStartDate || null,
              leaseEndDate: latestLease?.leaseEndDate || null,
              leaseStatus: latestLease?.status || "N/A",
              leaseAmount: latestLease?.leaseAmount || 0,
              leaseAmountPaid: latestLease?.paidLeaseAmount || 0,
              leaseAmountRemaining: latestLease?.remainingLeaseAmount || 0,
              maintenanceDueDate: latestMaintenance?.dueDate || null,
              maintenancePaymentStatus: latestMaintenance?.status || "N/A",
              maintenanceRemainingBalance: latestMaintenance?.remainingBalance || 0
            };
          })
        );

        return {
          buildingId: building._id,
          buildingName: building.buildingName,
          buildingCity: building.buildingCity,
          buildingAddress: building.buildingAddress,
          propertyDirection: building.propertyDirection,
          totalTenants: tenantsWithLeaseData.length,
          tenants: tenantsWithLeaseData,
        };
      })
    );

    const summary = {
      totalBuildings: buildingReports.length,
      totalTenants: buildingReports.reduce((sum, b) => sum + b.totalTenants, 0),
    };

    return res.status(200).json(
      ApiResponse.success({ summary, buildings: buildingReports }, "All buildings lease tenants fetched successfully")
    );

  } catch (error) {
    console.error("❌ Error fetching all buildings lease tenants:", error);
    return res.status(500).json(ApiResponse.error("Failed to fetch lease tenants", error.message));
  }
});

// 📊 GET MANAGER ALL BUILDINGS LEASE TENANTS (Manager)
const getManagerAllBuildingsLeaseTenants = asyncHandler(async (req, res) => {
  try {
    const user = req.user;

    if (!user || user.role !== "Manager") {
      return res.status(403).json(ApiResponse.error("Access denied. Only managers can view this report"));
    }

    const manager = await Manager.findById(user._id).select("assignedProperties managedBuildings").lean();
    if (!manager) {
      return res.status(404).json(ApiResponse.error("Manager not found"));
    }

    const assignedBuildingIds = manager.assignedProperties?.map(p => p.building).filter(Boolean) || [];
    const mergedBuildingIds = [
      ...new Set([
        ...assignedBuildingIds.map(id => id.toString()),
        ...(manager.managedBuildings || []).map(id => id.toString()),
      ])
    ];

    if (!mergedBuildingIds.length) {
      return res.status(200).json(
        ApiResponse.success({
          summary: { totalBuildings: 0, totalTenants: 0 },
          buildings: [],
        }, "No buildings assigned")
      );
    }

    const assignedFlatsByBuilding = {};
    manager.assignedProperties?.forEach(prop => {
      if (prop.building) {
        assignedFlatsByBuilding[prop.building.toString()] = prop.flats?.map(f => f.toString()) || [];
      }
    });

    const buildings = await Building.find({ _id: { $in: mergedBuildingIds } })
      .select("_id buildingName buildingCity buildingAddress propertyDirection")
      .sort({ buildingName: 1 })
      .lean();

    const buildingReports = await Promise.all(
      buildings.map(async (building) => {
        const assignedFlatIds = assignedFlatsByBuilding[building._id.toString()] || [];
        const leaseFlatIds = await Flat.find({ building: building._id, usageType: "Lease" }).select("_id").lean();
        const leaseFlatIdList = leaseFlatIds.map(f => f._id.toString());
        const filteredFlatIds = assignedFlatIds.filter(id => leaseFlatIdList.includes(id.toString()));

        const tenantQuery = {
          building: building._id,
          isActiveTenant: true,
        };

        if (assignedFlatIds.length > 0) {
          tenantQuery.flat = { $in: filteredFlatIds };
        } else {
          tenantQuery.flat = { $in: leaseFlatIdList };
        }

        const tenants = await Tenant.find(tenantQuery)
          .populate("owner", "fullName phone email")
          .populate("manager", "fullName phone email")
          .populate("building", "buildingName buildingCity buildingAddress propertyDirection")
          .populate("flat", "flatNumber floorLabel flatType leaseAmount leaseMaintenanceAmount")
          .lean();

        if (!tenants.length) {
          return {
            buildingId: building._id,
            buildingName: building.buildingName,
            buildingCity: building.buildingCity,
            buildingAddress: building.buildingAddress,
            propertyDirection: building.propertyDirection,
            assignedFlatsCount: assignedFlatIds.length,
            totalTenants: 0,
            tenants: [],
          };
        }

        const tenantsWithLeaseData = await Promise.all(
          tenants.map(async (tenant) => {
            const latestLease = await LeaseAgreement.findOne({ tenant: tenant._id, status: "Active" })
              .select("leaseStartDate leaseEndDate status leaseAmount paidLeaseAmount remainingLeaseAmount")
              .lean();

            const latestMaintenance = await MaintenancePayment.findOne({ tenant: tenant._id })
              .sort({ dueDate: -1 })
              .select("dueDate status remainingBalance")
              .lean();

            return {
              ...tenant,
              flatType: tenant.flat?.flatType || null,
              usageType: "Lease",
              totalMembers: 1 + (tenant.familyDetails?.length || 0),
              leaseStartDate: latestLease?.leaseStartDate || null,
              leaseEndDate: latestLease?.leaseEndDate || null,
              leaseStatus: latestLease?.status || "N/A",
              leaseAmount: latestLease?.leaseAmount || 0,
              leaseAmountPaid: latestLease?.paidLeaseAmount || 0,
              leaseAmountRemaining: latestLease?.remainingLeaseAmount || 0,
              maintenanceDueDate: latestMaintenance?.dueDate || null,
              maintenancePaymentStatus: latestMaintenance?.status || "N/A",
              maintenanceRemainingBalance: latestMaintenance?.remainingBalance || 0
            };
          })
        );

        return {
          buildingId: building._id,
          buildingName: building.buildingName,
          buildingCity: building.buildingCity,
          buildingAddress: building.buildingAddress,
          propertyDirection: building.propertyDirection,
          assignedFlatsCount: assignedFlatIds.length,
          totalTenants: tenantsWithLeaseData.length,
          tenants: tenantsWithLeaseData,
        };
      })
    );

    const summary = {
      totalBuildings: buildingReports.length,
      totalAssignedFlats: buildingReports.reduce((sum, b) => sum + b.assignedFlatsCount, 0),
      totalTenants: buildingReports.reduce((sum, b) => sum + b.totalTenants, 0),
    };

    return res.status(200).json(
      ApiResponse.success({ summary, buildings: buildingReports }, "Manager lease tenants fetched successfully")
    );

  } catch (error) {
    console.error("❌ Error fetching manager lease tenants:", error);
    return res.status(500).json(ApiResponse.error("Failed to fetch lease tenants", error.message));
  }
});

// 📊 GET LEASE AMOUNT DETAILS (Owner/Manager)
const getLeaseAmountDetails = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { buildingId } = req.params;

    if (!buildingId || !mongoose.Types.ObjectId.isValid(buildingId)) {
      return res.status(400).json(ApiResponse.error("Valid buildingId is required"));
    }

    const building = await Building.findById(buildingId);
    if (!building) {
      return res.status(404).json(ApiResponse.error("Building not found"));
    }

    if (user.role === "Owner" && building.owner.toString() !== user._id.toString()) {
      return res.status(403).json(ApiResponse.error("Access denied."));
    }
    if (user.role === "Manager" && !building.managers?.some(m => m.toString() === user._id.toString())) {
      return res.status(403).json(ApiResponse.error("Access denied."));
    }
    if (!["Owner", "Manager", "Admin"].includes(user.role)) {
      return res.status(403).json(ApiResponse.error("Access denied."));
    }

    const leaseFlatIds = await Flat.find({ building: buildingId, usageType: "Lease" }).select("_id").lean();
    const leaseFlatIdList = leaseFlatIds.map(f => f._id);

    const tenants = await Tenant.find({
      building: buildingId,
      flat: { $in: leaseFlatIdList },
      isActiveTenant: true,
    })
      .populate("flat", "flatNumber floorLabel flatType leaseAmount leaseMaintenanceAmount")
      .populate("owner", "fullName phone")
      .populate("manager", "fullName phone")
      .lean();

    if (!tenants.length) {
      return res.status(200).json(ApiResponse.success([], "No tenants found in this building"));
    }

    const tenantIds = tenants.map((t) => t._id);

    // Fetch lease amount payments
    const leasePayments = await LeaseAmountPayment.find({
      tenant: { $in: tenantIds },
      building: buildingId,
    })
      .select("tenant amount paymentDate paymentMode transactionId remarks receivedBy createdAt receiptNumber")
      .sort({ paymentDate: -1 })
      .lean();

    const paymentsByTenant = {};
    leasePayments.forEach((payment) => {
      const tenantId = payment.tenant.toString();
      if (!paymentsByTenant[tenantId]) {
        paymentsByTenant[tenantId] = [];
      }
      paymentsByTenant[tenantId].push({
        paymentId: payment._id,
        amount: payment.amount,
        paymentDate: payment.paymentDate,
        paymentMode: payment.paymentMode,
        transactionId: payment.transactionId || null,
        remarks: payment.remarks || null,
        receivedBy: payment.receivedBy,
        createdAt: payment.createdAt,
        receiptNumber: payment.receiptNumber || null,
      });
    });

    const leaseDetailsData = await Promise.all(
      tenants.map(async (t) => {
        const latestLease = await LeaseAgreement.findOne({ tenant: t._id, status: "Active" })
          .select("leaseAmount paidLeaseAmount remainingLeaseAmount status")
          .lean();

        return {
          tenantId: t._id,
          name: t.fullName,
          phone: t.phone,
          flatNumber: t.flat?.flatNumber || null,
          floor: t.flat?.floorLabel || null,
          flatType: t.flat?.flatType || null,
          usageType: "Lease",
          totalLeaseAmount: latestLease?.leaseAmount || 0,
          paidLeaseAmount: latestLease?.paidLeaseAmount || 0,
          remainingLeaseAmount: latestLease?.remainingLeaseAmount || 0,
          leasePaymentStatus: latestLease?.status || "Pending",
          paymentHistory: paymentsByTenant[t._id.toString()] || [],
          owner: t.owner,
          manager: t.manager,
        };
      })
    );

    return res.status(200).json(ApiResponse.success(leaseDetailsData, "Lease amount details fetched successfully"));

  } catch (error) {
    console.error("❌ Error fetching lease amount details:", error);
    return res.status(500).json(ApiResponse.error("Failed to fetch lease amount details", error.message));
  }
});

// 📊 GET ALL BUILDINGS LEASE AMOUNT DETAILS (Owner)
const getAllBuildingsLeaseAmountDetails = asyncHandler(async (req, res) => {
  try {
    const user = req.user;

    if (!user || user.role !== "Owner") {
      return res.status(403).json(ApiResponse.error("Access denied. Only owners can view this report"));
    }

    const buildings = await Building.find({ owner: user._id })
      .select("_id buildingName buildingCity buildingAddress")
      .sort({ buildingName: 1 })
      .lean();

    if (!buildings.length) {
      return res.status(200).json(
        ApiResponse.success({
          summary: { totalBuildings: 0, totalTenants: 0, totalLeaseAmount: 0, totalPaid: 0, totalRemaining: 0 },
          buildings: []
        }, "No buildings found")
      );
    }

    const buildingReports = await Promise.all(
      buildings.map(async (building) => {
        const leaseFlatIds = await Flat.find({ building: building._id, usageType: "Lease" }).select("_id").lean();
        const leaseFlatIdList = leaseFlatIds.map(f => f._id);

        const tenants = await Tenant.find({
          building: building._id,
          flat: { $in: leaseFlatIdList },
          isActiveTenant: true,
        })
          .populate("flat", "flatNumber floorLabel flatType leaseAmount leaseMaintenanceAmount")
          .populate("owner", "fullName phone")
          .populate("manager", "fullName phone")
          .lean();

        if (!tenants.length) {
          return {
            buildingId: building._id,
            buildingName: building.buildingName,
            buildingCity: building.buildingCity,
            buildingAddress: building.buildingAddress,
            totalTenants: 0,
            totalLeaseAmount: 0,
            totalPaid: 0,
            totalRemaining: 0,
            tenants: [],
          };
        }

        const tenantIds = tenants.map((t) => t._id);
        const leasePayments = await LeaseAmountPayment.find({
          tenant: { $in: tenantIds },
          building: building._id,
        })
          .select("tenant amount paymentDate paymentMode transactionId remarks receivedBy createdAt receiptNumber")
          .sort({ paymentDate: -1 })
          .lean();

        const paymentsByTenant = {};
        leasePayments.forEach((payment) => {
          const tenantId = payment.tenant.toString();
          if (!paymentsByTenant[tenantId]) {
            paymentsByTenant[tenantId] = [];
          }
          paymentsByTenant[tenantId].push({
            paymentId: payment._id,
            amount: payment.amount,
            paymentDate: payment.paymentDate,
            paymentMode: payment.paymentMode,
            transactionId: payment.transactionId || null,
            remarks: payment.remarks || null,
            receivedBy: payment.receivedBy,
            createdAt: payment.createdAt,
            receiptNumber: payment.receiptNumber || null,
          });
        });

        const tenantsData = await Promise.all(
          tenants.map(async (t) => {
            const latestLease = await LeaseAgreement.findOne({ tenant: t._id, status: "Active" })
              .select("leaseAmount paidLeaseAmount remainingLeaseAmount status")
              .lean();

            return {
              tenantId: t._id,
              name: t.fullName,
              phone: t.phone,
              profilePhoto: t.profilePhoto || null,
              flatNumber: t.flat?.flatNumber || null,
              floor: t.flat?.floorLabel || null,
              flatType: t.flat?.flatType || null,
              usageType: "Lease",
              totalLeaseAmount: latestLease?.leaseAmount || 0,
              paidLeaseAmount: latestLease?.paidLeaseAmount || 0,
              remainingLeaseAmount: latestLease?.remainingLeaseAmount || 0,
              leasePaymentStatus: latestLease?.status || "Pending",
              paymentHistory: paymentsByTenant[t._id.toString()] || [],
              owner: t.owner,
              manager: t.manager,
            };
          })
        );

        const buildingTotalLeaseAmount = tenantsData.reduce((sum, t) => sum + t.totalLeaseAmount, 0);
        const buildingTotalPaid = tenantsData.reduce((sum, t) => sum + t.paidLeaseAmount, 0);
        const buildingTotalRemaining = tenantsData.reduce((sum, t) => sum + t.remainingLeaseAmount, 0);

        return {
          buildingId: building._id,
          buildingName: building.buildingName,
          buildingCity: building.buildingCity,
          buildingAddress: building.buildingAddress,
          totalTenants: tenantsData.length,
          totalLeaseAmount: buildingTotalLeaseAmount,
          totalPaid: buildingTotalPaid,
          totalRemaining: buildingTotalRemaining,
          tenants: tenantsData,
        };
      })
    );

    const summary = {
      totalBuildings: buildingReports.length,
      totalTenants: buildingReports.reduce((sum, b) => sum + b.totalTenants, 0),
      totalLeaseAmount: buildingReports.reduce((sum, b) => sum + b.totalLeaseAmount, 0),
      totalPaid: buildingReports.reduce((sum, b) => sum + b.totalPaid, 0),
      totalRemaining: buildingReports.reduce((sum, b) => sum + b.totalRemaining, 0),
    };

    return res.status(200).json(
      ApiResponse.success({ summary, buildings: buildingReports }, "All buildings lease amount details fetched successfully")
    );

  } catch (error) {
    console.error("❌ Error fetching all buildings lease amount details:", error);
    return res.status(500).json(ApiResponse.error("Failed to fetch lease amount details", error.message));
  }
});

// 📊 BUILDING LEASE DASHBOARD (Owner)
const buildingLeaseDashboard = asyncHandler(async (req, res) => {
  try {
    const user = req.user;

    if (!user || user.role !== "Owner") {
      return res.status(403).json(ApiResponse.error("Access denied. Only owners can view this dashboard"));
    }

    const { buildingId } = req.query;
    const currentDate = new Date();
    const requestedMonth = req.query.month || currentDate.toLocaleString('en-US', { month: 'long' });
    const requestedYear = req.query.year ? parseInt(req.query.year) : currentDate.getFullYear();

    if (buildingId && !mongoose.Types.ObjectId.isValid(buildingId)) {
      return res.status(400).json(ApiResponse.error("Invalid buildingId. Please provide a valid ID"));
    }

    const validMonths = [
      "January", "February", "March", "April", "May", "June",
      "July", "August", "September", "October", "November", "December"
    ];

    const isAllMonths = requestedMonth.toLowerCase() === "all";
    if (!isAllMonths && !validMonths.includes(requestedMonth)) {
      return res.status(400).json(ApiResponse.error("Invalid month. Please provide a valid month name or 'All'"));
    }

    const page = req.query.page ? Math.max(1, parseInt(req.query.page, 10)) : 1;
    const limit = req.query.limit ? Math.max(1, parseInt(req.query.limit, 10)) : 10;
    const skip = (page - 1) * limit;
    const search = req.query.search ? req.query.search.trim() : "";

    const buildingFilter = { owner: user._id };
    if (buildingId) {
      buildingFilter._id = buildingId;
    }
    if (search) {
      buildingFilter.buildingName = { $regex: search, $options: "i" };
    }

    const totalBuildingsCount = await Building.countDocuments(buildingFilter);
    const buildings = await Building.find(buildingFilter)
      .select("_id buildingName")
      .sort({ buildingName: 1 })
      .skip(skip)
      .limit(limit)
      .lean();

    if (!buildings.length) {
      return res.status(200).json(ApiResponse.success({
        month: requestedMonth,
        year: requestedYear,
        summary: {
          totalBuildings: 0,
          totalFlats: 0,
          totalOccupiedFlats: 0,
          totalEmptyFlats: 0,
          totalMaintenanceThisMonth: 0,
          totalPaid: 0,
          totalTenants: 0,
          totalPaidTenants: 0,
          totalNotPaidTenants: 0,
          overallCollectionPercentage: "0%",
        },
        buildings: [],
      }, "No buildings found", {
        pagination: { page, limit, totalPages: 0, totalItems: totalBuildingsCount }
      }));
    }

    const buildingReports = await Promise.all(
      buildings.map(async (building) => {
        const flats = await Flat.find({ building: building._id, usageType: "Lease" }).lean();
        const totalFlats = flats.length;
        const occupiedFlats = flats.filter(f => !f.isAvailable).length;
        const emptyFlats = totalFlats - occupiedFlats;

        const maintenanceQuery = {
          flat: { $in: flats.map(f => f._id) },
          year: requestedYear
        };
        if (!isAllMonths) maintenanceQuery.month = requestedMonth;

        const maintenanceRecords = await MaintenancePayment.find(maintenanceQuery).lean();
        const uniqueTenantIds = [...new Set(maintenanceRecords.map(r => r.tenant?.toString()).filter(Boolean))];

        const totalMaintenanceThisMonth = maintenanceRecords.reduce((sum, r) => sum + (r.totalPayable || 0), 0);
        const totalPaid = maintenanceRecords.reduce((sum, r) => sum + (r.totalPaid || 0), 0);

        const paidTenantIds = new Set(
          maintenanceRecords.filter(r => ["Paid", "Late Paid", "Partially Paid"].includes(r.status))
            .map(r => r.tenant?.toString()).filter(Boolean)
        );
        const paidTenantsCount = paidTenantIds.size;

        const notPaidTenantIds = new Set(
          maintenanceRecords.filter(r => ["Pending", "Overdue"].includes(r.status))
            .map(r => r.tenant?.toString()).filter(Boolean)
        );
        const notPaidTenantsCount = notPaidTenantIds.size;

        const collectionPercentage = totalMaintenanceThisMonth > 0
          ? Math.min(100, Math.round((totalPaid / totalMaintenanceThisMonth) * 100))
          : 0;

        // Lease agreements query for leaseAmount summary
        const activeLeases = await LeaseAgreement.find({
          flat: { $in: flats.map(f => f._id) },
          status: "Active"
        }).lean();

        const totalLeaseAmount = activeLeases.reduce((sum, l) => sum + (l.leaseAmount || 0), 0);
        const totalLeaseAmountPaid = activeLeases.reduce((sum, l) => sum + (l.paidLeaseAmount || l.leaseAmountPaid || 0), 0);
        const totalLeaseAmountRemaining = activeLeases.reduce((sum, l) => sum + (l.remainingLeaseAmount || 0), 0);

        return {
          buildingId: building._id,
          buildingName: building.buildingName,
          totalFlats,
          occupiedFlats,
          emptyFlats,
          totalMaintenanceThisMonth,
          totalPaid,
          collectionPercentage: `${collectionPercentage}%`,
          paidTenantsCount,
          notPaidTenantsCount,
          totalTenants: uniqueTenantIds.length,
          totalLeaseAmount,
          totalLeaseAmountPaid,
          totalLeaseAmountRemaining
        };
      })
    );

    const filteredBuildingReports = buildingReports.filter(b => b.totalFlats > 0);

    const overallSummary = {
      totalBuildings: filteredBuildingReports.length,
      totalFlats: filteredBuildingReports.reduce((sum, b) => sum + b.totalFlats, 0),
      totalOccupiedFlats: filteredBuildingReports.reduce((sum, b) => sum + b.occupiedFlats, 0),
      totalEmptyFlats: filteredBuildingReports.reduce((sum, b) => sum + b.emptyFlats, 0),
      totalMaintenanceThisMonth: filteredBuildingReports.reduce((sum, b) => sum + b.totalMaintenanceThisMonth, 0),
      totalPaid: filteredBuildingReports.reduce((sum, b) => sum + b.totalPaid, 0),
      totalTenants: filteredBuildingReports.reduce((sum, b) => sum + b.totalTenants, 0),
      totalPaidTenants: filteredBuildingReports.reduce((sum, b) => sum + b.paidTenantsCount, 0),
      totalNotPaidTenants: filteredBuildingReports.reduce((sum, b) => sum + b.notPaidTenantsCount, 0),
      totalLeaseAmount: filteredBuildingReports.reduce((sum, b) => sum + b.totalLeaseAmount, 0),
      totalLeaseAmountPaid: filteredBuildingReports.reduce((sum, b) => sum + b.totalLeaseAmountPaid, 0),
      totalLeaseAmountRemaining: filteredBuildingReports.reduce((sum, b) => sum + b.totalLeaseAmountRemaining, 0)
    };

    overallSummary.overallCollectionPercentage = overallSummary.totalMaintenanceThisMonth > 0
      ? `${Math.min(100, Math.round((overallSummary.totalPaid / overallSummary.totalMaintenanceThisMonth) * 100))}%`
      : "0%";

    return res.status(200).json(ApiResponse.success({
      month: requestedMonth,
      year: requestedYear,
      summary: overallSummary,
      buildings: filteredBuildingReports
    }, filteredBuildingReports.length > 0 ? "Lease dashboard fetched successfully" : "No lease data found for the period", {
      pagination: { page, limit, totalPages: Math.ceil(totalBuildingsCount / limit), totalItems: filteredBuildingReports.length }
    }));

  } catch (error) {
    console.error("❌ Error fetching lease dashboard:", error);
    return res.status(500).json(ApiResponse.error("Failed to fetch lease dashboard", error.message));
  }
});

// 📊 LEASE DETAILS (Owner)
const leaseDetails = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { buildingId } = req.params;
    const { month: monthQuery, year: yearQuery, paymentStatus } = req.query;

    if (!buildingId || !mongoose.Types.ObjectId.isValid(buildingId)) {
      return res.status(400).json(ApiResponse.error("Valid buildingId is required"));
    }

    const building = await Building.findById(buildingId)
      .select("_id buildingName owner managers")
      .lean();

    if (!building) {
      return res.status(404).json(ApiResponse.error("Building not found"));
    }

    if (user.role === "Owner" && building.owner?.toString() !== user._id.toString()) {
      return res.status(403).json(ApiResponse.error("Access denied"));
    }
    if (user.role === "Manager" && !building.managers?.some(m => m.toString() === user._id.toString())) {
      return res.status(403).json(ApiResponse.error("Access denied"));
    }
    if (!["Owner", "Manager", "Admin"].includes(user.role)) {
      return res.status(403).json(ApiResponse.error("Access denied"));
    }

    const currentDate = new Date();
    const requestedMonth = monthQuery || currentDate.toLocaleString("en-US", { month: "long" });
    const requestedYear = yearQuery ? parseInt(yearQuery, 10) : currentDate.getFullYear();

    const validMonths = [
      "January", "February", "March", "April", "May", "June",
      "July", "August", "September", "October", "November", "December",
    ];

    if (!validMonths.includes(requestedMonth)) {
      return res.status(400).json(ApiResponse.error("Invalid month. Please provide a valid month name"));
    }

    const page = req.query.page ? Math.max(1, parseInt(req.query.page, 10)) : 1;
    const limit = req.query.limit ? Math.max(1, parseInt(req.query.limit, 10)) : 10;
    const skip = (page - 1) * limit;

    const leaseFlatIds = await Flat.find({ building: building._id, usageType: "Lease" }).select("_id").lean();
    const leaseFlatIdList = leaseFlatIds.map(f => f._id);

    const maintenanceQuery = {
      flat: { $in: leaseFlatIdList },
      year: requestedYear
    };
    if (requestedMonth !== "All") maintenanceQuery.month = requestedMonth;
    if (paymentStatus) maintenanceQuery.status = paymentStatus;

    const totalRecords = await MaintenancePayment.countDocuments(maintenanceQuery);
    const maintenanceRecords = await MaintenancePayment.find(maintenanceQuery)
      .populate("tenant", "fullName profilePhoto rehotraID phone securityDeposit")
      .populate("flat", "flatNumber floorLabel flatType leaseAmount leaseMaintenanceAmount")
      .populate("leaseAgreement")
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean();

    const ownerInfo = await Owner.findById(building.owner).select("fullName rehotraID").lean();
    const managerInfo = building.managers?.length > 0
      ? await Manager.findOne({ _id: { $in: building.managers } }).select("fullName rehotraID").lean()
      : null;

    const buildingInfo = {
      id: building._id,
      name: building.buildingName,
      ownerName: ownerInfo?.fullName || null,
      ownerRehotraId: ownerInfo?.rehotraID || null,
      managerName: managerInfo?.fullName || null,
      managerRehotraId: managerInfo?.rehotraID || null,
    };

    const tenantIds = maintenanceRecords.map(r => r.tenant?._id).filter(Boolean);

    // Fetch lease amount payments
    const leasePayments = await LeaseAmountPayment.find({
      tenant: { $in: tenantIds },
      building: building._id,
    })
      .select("tenant amount paymentDate paymentMode transactionId remarks receivedBy createdAt receiptNumber")
      .sort({ paymentDate: -1 })
      .lean();

    const leasePaymentsByTenant = {};
    leasePayments.forEach(p => {
      const tenantId = p.tenant.toString();
      if (!leasePaymentsByTenant[tenantId]) leasePaymentsByTenant[tenantId] = [];
      leasePaymentsByTenant[tenantId].push(p);
    });

    const maintenancePaymentIds = maintenanceRecords.map(r => r._id);
    const maintenancePaymentRecords = await LeaseMaintenancePaymentRecord.find({
      maintenancePayment: { $in: maintenancePaymentIds }
    }).lean();

    const maintenancePaymentsByMaint = {};
    maintenancePaymentRecords.forEach(rec => {
      const maintId = rec.maintenancePayment.toString();
      if (!maintenancePaymentsByMaint[maintId]) {
        maintenancePaymentsByMaint[maintId] = [];
      }
      maintenancePaymentsByMaint[maintId].push({
        paymentId: rec._id,
        amount: rec.amount,
        paymentDate: rec.paymentDate,
        paymentMethod: rec.paymentMethod,
        transactionId: rec.transactionId,
        remarks: rec.remarks,
        receiptNumber: rec.receiptNumber || null
      });
    });

    const leaseDetailsList = await Promise.all(
      maintenanceRecords.map(async (maint) => {
        const tenantId = maint.tenant?._id?.toString();
        const agreement = maint.leaseAgreement || {};
        const tenantLeasePayments = leasePaymentsByTenant[tenantId] || [];

        let maintHistory = maintenancePaymentsByMaint[maint._id.toString()] || [];
        if (maintHistory.length === 0 && maint.totalPaid > 0) {
          maintHistory = [{
            paymentId: maint._id,
            amount: maint.totalPaid,
            paymentDate: maint.paymentDate,
            paymentMethod: maint.paymentMode,
            transactionId: maint.transactionId,
            remarks: maint.paymentNote,
            receiptNumber: maint.receiptNumber || null
          }];
        }

        return {
          maintenancePaymentId: maint._id,
          leaseAgreementId: agreement._id,
          tenantId: maint.tenant?._id,
          tenantName: maint.tenant?.fullName || "Unknown Tenant",
          tenantRehotraId: maint.tenant?.rehotraID || null,
          tenantProfilePhoto: maint.tenant?.profilePhoto || null,
          ownerName: ownerInfo?.fullName || null,
          ownerRehotraId: ownerInfo?.rehotraID || null,
          managerName: managerInfo?.fullName || null,
          managerRehotraId: managerInfo?.rehotraID || null,
          flatNumber: maint.flat?.flatNumber || null,
          floorLabel: maint.flat?.floorLabel || null,
          flatType: maint.flat?.flatType || null,
          usageType: "Lease",
          leaseAmount: agreement.leaseAmount || maint.flat?.leaseAmount || 0,
          leaseAmountPaid: agreement.paidLeaseAmount || 0,
          leaseAmountRemaining: agreement.remainingLeaseAmount || 0,
          leasePaymentStatus: agreement.status || "Pending",
          leaseStartDate: agreement.leaseStartDate || null,
          leaseEndDate: agreement.leaseEndDate || null,
          leaseDurationMonths: agreement.leaseDurationMonths || 0,
          maintenanceAmount: maint.maintenanceAmount || 0,
          lateFeeAmount: maint.lateFeeAmount || 0,
          expensesTotal: maint.expensesTotal || 0,
          previousBalance: maint.previousBalance || 0,
          discountAmount: maint.discountAmount || 0,
          totalPayable: maint.totalPayable || 0,
          totalPaid: maint.totalPaid || 0,
          remainingBalance: maint.remainingBalance || 0,
          paymentStatus: maint.status,
          dueDate: maint.dueDate || null,
          maintenancePaymentHistory: maintHistory,
          leaseAmountPaymentHistory: tenantLeasePayments.map(p => ({
            paymentId: p._id,
            amount: p.amount,
            paymentDate: p.paymentDate,
            paymentMethod: p.paymentMode,
            transactionId: p.transactionId,
            remarks: p.remarks,
            receiptNumber: p.receiptNumber || null
          }))
        };
      })
    );

    const allTenants = await Tenant.find({
      building: building._id,
      flat: { $in: leaseFlatIdList },
      isActiveTenant: true,
    })
      .populate("flat", "flatNumber floorLabel flatType leaseAmount leaseMaintenanceAmount")
      .lean();

    const allTenantIds = allTenants.map(t => t._id);
    const allLeasePayments = await LeaseAmountPayment.find({
      tenant: { $in: allTenantIds },
      building: building._id,
    }).lean();

    const allPaymentsByTenant = {};
    allLeasePayments.forEach(p => {
      const tid = p.tenant.toString();
      if (!allPaymentsByTenant[tid]) allPaymentsByTenant[tid] = [];
      allPaymentsByTenant[tid].push(p);
    });

    const leaseAmountDetails = await Promise.all(
      allTenants.map(async (t) => {
        const latestLease = await LeaseAgreement.findOne({ tenant: t._id, status: "Active" }).lean();
        const payments = allPaymentsByTenant[t._id.toString()] || [];

        return {
          tenantId: t._id,
          name: t.fullName,
          phone: t.phone,
          flatNumber: t.flat?.flatNumber || null,
          floor: t.flat?.floorLabel || null,
          flatType: t.flat?.flatType || null,
          totalLeaseAmount: latestLease?.leaseAmount || 0,
          paidLeaseAmount: latestLease?.paidLeaseAmount || 0,
          remainingLeaseAmount: latestLease?.remainingLeaseAmount || 0,
          leasePaymentStatus: latestLease?.status || "Pending",
          paymentHistory: payments
        };
      })
    );

    const leaseAmountSummary = {
      totalTenants: leaseAmountDetails.length,
      totalLeaseAmount: leaseAmountDetails.reduce((sum, t) => sum + t.totalLeaseAmount, 0),
      totalPaid: leaseAmountDetails.reduce((sum, t) => sum + t.paidLeaseAmount, 0),
      totalRemaining: leaseAmountDetails.reduce((sum, t) => sum + t.remainingLeaseAmount, 0),
      details: leaseAmountDetails
    };

    return res.status(200).json(ApiResponse.success({
      building: buildingInfo,
      month: requestedMonth,
      year: requestedYear,
      leaseDetails: leaseDetailsList,
      leaseAmountSummary
    }, "Lease details fetched successfully", {
      pagination: { page, limit, totalPages: Math.ceil(totalRecords / limit), totalItems: totalRecords }
    }));

  } catch (error) {
    console.error("❌ Error fetching lease details:", error);
    return res.status(500).json(ApiResponse.error("Failed to fetch lease details", error.message));
  }
});

// 📊 ALL BUILDINGS LEASE DETAILS (Owner)
const allBuildingsLeaseDetails = asyncHandler(async (req, res) => {
  try {
    const user = req.user;

    if (!user || user.role !== "Owner") {
      return res.status(403).json(ApiResponse.error("Access denied. Only owners can view this report"));
    }

    const { month: monthQuery, year: yearQuery, paymentStatus } = req.query;
    const currentDate = new Date();
    const requestedMonth = monthQuery || currentDate.toLocaleString("en-US", { month: "long" });
    const requestedYear = yearQuery ? parseInt(yearQuery, 10) : currentDate.getFullYear();

    const validMonths = [
      "January", "February", "March", "April", "May", "June",
      "July", "August", "September", "October", "November", "December", "All"
    ];

    if (!validMonths.includes(requestedMonth)) {
      return res.status(400).json(ApiResponse.error("Invalid month. Please provide a valid month name or 'All'"));
    }
    const isAllMonths = requestedMonth === "All";

    const buildings = await Building.find({ owner: user._id })
      .select("_id buildingName buildingCity buildingAddress propertyDirection")
      .sort({ buildingName: 1 })
      .lean();

    if (!buildings.length) {
      return res.status(200).json(ApiResponse.success({
        month: requestedMonth,
        year: requestedYear,
        summary: { totalBuildings: 0, totalMaintenanceThisMonth: 0, totalPaid: 0, totalPending: 0, collectionPercentage: "0%", totalTenants: 0 },
        buildings: []
      }, "No buildings found"));
    }

    const buildingReports = await Promise.all(
      buildings.map(async (building) => {
        const leaseFlatIds = await Flat.find({ building: building._id, usageType: "Lease" }).select("_id").lean();
        const leaseFlatIdList = leaseFlatIds.map(f => f._id);

        const maintenanceQuery = {
          flat: { $in: leaseFlatIdList },
          year: requestedYear
        };
        if (!isAllMonths) maintenanceQuery.month = requestedMonth;
        if (paymentStatus) maintenanceQuery.status = paymentStatus;

        const maintenanceRecords = await MaintenancePayment.find(maintenanceQuery)
          .populate("tenant", "fullName profilePhoto rehotraID phone securityDeposit")
          .populate("flat", "flatNumber floorLabel flatType leaseAmount leaseMaintenanceAmount")
          .populate("leaseAgreement")
          .sort({ createdAt: -1 })
          .lean();

        const buildingOwner = await Owner.findById(building.owner).select("fullName rehotraID").lean();
        const buildingManager = building.managers?.length > 0
          ? await Manager.findOne({ _id: { $in: building.managers } }).select("fullName rehotraID").lean()
          : null;

        const tenantIds = maintenanceRecords.map(r => r.tenant?._id).filter(Boolean);
        const leasePayments = await LeaseAmountPayment.find({
          tenant: { $in: tenantIds },
          building: building._id,
        }).lean();

        const leasePaymentsByTenant = {};
        leasePayments.forEach(p => {
          const tenantId = p.tenant.toString();
          if (!leasePaymentsByTenant[tenantId]) leasePaymentsByTenant[tenantId] = [];
          leasePaymentsByTenant[tenantId].push(p);
        });

        const maintenancePaymentIds = maintenanceRecords.map(r => r._id);
        const maintenancePaymentRecords = await LeaseMaintenancePaymentRecord.find({
          maintenancePayment: { $in: maintenancePaymentIds }
        }).lean();

        const maintenancePaymentsByMaint = {};
        maintenancePaymentRecords.forEach(rec => {
          const maintId = rec.maintenancePayment.toString();
          if (!maintenancePaymentsByMaint[maintId]) {
            maintenancePaymentsByMaint[maintId] = [];
          }
          maintenancePaymentsByMaint[maintId].push({
            paymentId: rec._id,
            amount: rec.amount,
            paymentDate: rec.paymentDate,
            paymentMethod: rec.paymentMethod,
            transactionId: rec.transactionId,
            remarks: rec.remarks,
            receiptNumber: rec.receiptNumber || null
          });
        });

        const leaseDetails = maintenanceRecords.map((maint) => {
          const tenantId = maint.tenant?._id?.toString();
          const agreement = maint.leaseAgreement || {};
          const tenantLeasePayments = leasePaymentsByTenant[tenantId] || [];

          let maintHistory = maintenancePaymentsByMaint[maint._id.toString()] || [];
          if (maintHistory.length === 0 && maint.totalPaid > 0) {
            maintHistory = [{
              paymentId: maint._id,
              amount: maint.totalPaid,
              paymentDate: maint.paymentDate,
              paymentMethod: maint.paymentMode,
              transactionId: maint.transactionId,
              remarks: maint.paymentNote,
              receiptNumber: maint.receiptNumber || null
            }];
          }

          return {
            maintenancePaymentId: maint._id,
            leaseAgreementId: agreement._id,
            tenantId: maint.tenant?._id,
            tenantName: maint.tenant?.fullName || "Unknown Tenant",
            tenantRehotraId: maint.tenant?.rehotraID || null,
            tenantProfilePhoto: maint.tenant?.profilePhoto || null,
            ownerName: buildingOwner?.fullName || null,
            ownerRehotraId: buildingOwner?.rehotraID || null,
            managerName: buildingManager?.fullName || null,
            managerRehotraId: buildingManager?.rehotraID || null,
            flatNumber: maint.flat?.flatNumber || null,
            floorLabel: maint.flat?.floorLabel || null,
            flatType: maint.flat?.flatType || null,
            usageType: "Lease",
            leaseAmount: agreement.leaseAmount || maint.flat?.leaseAmount || 0,
            leaseAmountPaid: agreement.paidLeaseAmount || 0,
            leaseAmountRemaining: agreement.remainingLeaseAmount || 0,
            leasePaymentStatus: agreement.status || "Pending",
            leaseStartDate: agreement.leaseStartDate || null,
            leaseEndDate: agreement.leaseEndDate || null,
            leaseDurationMonths: agreement.leaseDurationMonths || 0,
            maintenanceAmount: maint.maintenanceAmount || 0,
            lateFeeAmount: maint.lateFeeAmount || 0,
            expensesTotal: maint.expensesTotal || 0,
            previousBalance: maint.previousBalance || 0,
            discountAmount: maint.discountAmount || 0,
            totalPayable: maint.totalPayable || 0,
            totalPaid: maint.totalPaid || 0,
            remainingBalance: maint.remainingBalance || 0,
            paymentStatus: maint.status,
            dueDate: maint.dueDate || null,
            maintenancePaymentHistory: maintHistory,
            leaseAmountPaymentHistory: tenantLeasePayments.map(p => ({
              paymentId: p._id,
              amount: p.amount,
              paymentDate: p.paymentDate,
              paymentMethod: p.paymentMode,
              transactionId: p.transactionId,
              remarks: p.remarks,
              receiptNumber: p.receiptNumber || null
            }))
          };
        });

        const uniqueTenantIds = [...new Set(maintenanceRecords.map(r => r.tenant?._id?.toString()).filter(Boolean))];
        const totalMaintenanceThisMonth = maintenanceRecords.reduce((sum, r) => sum + (r.totalPayable || 0), 0);
        const totalPaid = maintenanceRecords.reduce((sum, r) => sum + (r.totalPaid || 0), 0);
        const totalPending = totalMaintenanceThisMonth - totalPaid;

        const paidCount = new Set(maintenanceRecords.filter(r => ["Paid", "Late Paid"].includes(r.status)).map(r => r.tenant?._id?.toString()).filter(Boolean)).size;
        const partialCount = new Set(maintenanceRecords.filter(r => r.status === "Partially Paid").map(r => r.tenant?._id?.toString()).filter(Boolean)).size;
        const pendingCount = new Set(maintenanceRecords.filter(r => ["Pending", "Overdue"].includes(r.status)).map(r => r.tenant?._id?.toString()).filter(Boolean)).size;

        const collectionPercentage = totalMaintenanceThisMonth > 0
          ? Math.min(100, Math.round((totalPaid / totalMaintenanceThisMonth) * 100))
          : 0;

        return {
          buildingId: building._id,
          buildingName: building.buildingName,
          buildingCity: building.buildingCity || null,
          buildingAddress: building.buildingAddress || null,
          summary: {
            totalTenants: uniqueTenantIds.length,
            paidCount,
            partialCount,
            pendingCount,
            totalRentThisMonth: totalMaintenanceThisMonth,
            totalPaid,
            totalPending,
            collectionPercentage: `${collectionPercentage}%`,
          },
          leaseDetails
        };
      })
    );

    const filteredReports = buildingReports.filter(b => b.summary.totalTenants > 0);

    const summary = {
      totalBuildings: filteredReports.length,
      totalMaintenanceThisMonth: filteredReports.reduce((sum, b) => sum + b.summary.totalRentThisMonth, 0),
      totalPaid: filteredReports.reduce((sum, b) => sum + b.summary.totalPaid, 0),
      totalPending: filteredReports.reduce((sum, b) => sum + b.summary.totalPending, 0),
      totalTenants: filteredReports.reduce((sum, b) => sum + b.summary.totalTenants, 0)
    };

    summary.collectionPercentage = summary.totalMaintenanceThisMonth > 0
      ? `${Math.min(100, Math.round((summary.totalPaid / summary.totalMaintenanceThisMonth) * 100))}%`
      : "0%";

    return res.status(200).json(ApiResponse.success({
      month: requestedMonth,
      year: requestedYear,
      summary,
      buildings: filteredReports
    }, "All buildings lease details fetched successfully"));

  } catch (error) {
    console.error("❌ Error fetching all buildings lease details:", error);
    return res.status(500).json(ApiResponse.error("Failed to fetch lease details", error.message));
  }
});

// 📊 MANAGER LEASE BUILDINGS (Manager)
const managerLeaseBuildings = asyncHandler(async (req, res) => {
  try {
    const user = req.user;

    if (!user || user.role !== "Manager") {
      return res.status(403).json(ApiResponse.error("Access denied. Only managers can view lease buildings"));
    }

    const managerDoc = await Manager.findById(user._id).select("assignedProperties").lean();
    const assignedFlatMap = new Map();
    (managerDoc?.assignedProperties || []).forEach((prop) => {
      if (!prop.building) return;
      const buildingKey = prop.building.toString();
      const existing = assignedFlatMap.get(buildingKey) || new Set();
      (prop.flats || []).forEach((flatId) => {
        if (flatId) existing.add(flatId.toString());
      });
      assignedFlatMap.set(buildingKey, existing);
    });

    const buildings = await Building.find({ managers: user._id })
      .select("_id buildingName buildingCity buildingAddress propertyDirection owner")
      .lean();

    if (!buildings.length) {
      return res.status(200).json(ApiResponse.success([], "No buildings assigned to this manager"));
    }

    const ownerIds = [...new Set(buildings.map(b => b.owner?.toString()).filter(Boolean))];
    const owners = await Owner.find({ _id: { $in: ownerIds } }).select("_id fullName phone email rehotraID").lean();
    const ownerMap = owners.reduce((acc, owner) => {
      acc[owner._id.toString()] = owner;
      return acc;
    }, {});

    const results = await Promise.all(
      buildings.map(async (b) => {
        const buildingKey = b._id.toString();
        const assignedFlatIds = Array.from(assignedFlatMap.get(buildingKey) || []);
        const assignedFlatObjectIds = assignedFlatIds.map((id) => new mongoose.Types.ObjectId(id));

        const leaseFlatIds = await Flat.find({ building: b._id, usageType: "Lease" }).select("_id").lean();
        const leaseFlatIdList = leaseFlatIds.map(f => f._id.toString());
        const filteredFlatIds = assignedFlatObjectIds.filter(id => leaseFlatIdList.includes(id.toString()));
        const filteredFlatObjectIds = filteredFlatIds.map(id => new mongoose.Types.ObjectId(id));

        const flatFilter = {
          building: b._id,
          manager: user._id,
          usageType: "Lease"
        };

        if (filteredFlatObjectIds.length > 0) {
          flatFilter._id = { $in: filteredFlatObjectIds };
        } else {
          flatFilter._id = { $in: leaseFlatIds.map(f => f._id) };
        }

        const flats = await Flat.find(flatFilter).select("isAvailable").lean();
        const totalFlats = flats.length;
        const occupiedFlats = flats.filter(f => f.isAvailable === false).length;
        const emptyFlats = totalFlats - occupiedFlats;

        const totalTenants = await Tenant.countDocuments({
          building: b._id,
          isActiveTenant: true,
          manager: user._id,
          flat: { $in: flats.map(f => f._id) }
        });

        return {
          _id: b._id,
          buildingName: b.buildingName,
          buildingCity: b.buildingCity,
          buildingAddress: b.buildingAddress,
          totalLeaseFlats: totalFlats,
          occupiedLeaseFlats: occupiedFlats,
          emptyLeaseFlats: Math.max(emptyFlats, 0),
          totalLeaseTenants: totalTenants,
          owner: ownerMap[b.owner?.toString()] || null,
        };
      })
    );

    return res.status(200).json(ApiResponse.success(results, "Manager lease buildings fetched successfully"));

  } catch (error) {
    console.error("❌ Error fetching manager lease buildings:", error);
    return res.status(500).json(ApiResponse.error("Failed to fetch manager lease buildings", error.message));
  }
});

// 📊 MANAGER LEASE TENANTS (Manager)
const managerLeaseTenants = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { buildingId } = req.params;

    if (!user || user.role !== "Manager") {
      return res.status(403).json(ApiResponse.error("Access denied. Only managers can view their tenants"));
    }
    if (!buildingId || !mongoose.Types.ObjectId.isValid(buildingId)) {
      return res.status(400).json(ApiResponse.error("Valid buildingId is required"));
    }

    const building = await Building.findOne({ _id: buildingId, managers: user._id })
      .select("_id buildingName buildingCity buildingAddress propertyDirection")
      .lean();

    if (!building) {
      return res.status(404).json(ApiResponse.error("Building not found or not managed by you"));
    }

    const managerDoc = await Manager.findById(user._id).select("assignedProperties managedFlats").lean();
    let assignedFlatIds = [];

    if (managerDoc?.assignedProperties && managerDoc.assignedProperties.length > 0) {
      const buildingProperty = managerDoc.assignedProperties.find(prop => prop.building?.toString() === buildingId);
      if (buildingProperty && buildingProperty.flats) {
        assignedFlatIds = buildingProperty.flats.map(id => id.toString());
      }
    }

    if (managerDoc?.managedFlats && managerDoc.managedFlats.length > 0) {
      const flatsInBuilding = await Flat.find({
        _id: { $in: managerDoc.managedFlats },
        building: buildingId,
        usageType: "Lease"
      }).select("_id").lean();

      flatsInBuilding.forEach(f => {
        if (!assignedFlatIds.includes(f._id.toString())) {
          assignedFlatIds.push(f._id.toString());
        }
      });
    }

    const leaseFlatsInBuilding = await Flat.find({
      building: buildingId,
      usageType: "Lease"
    }).select("_id").lean();
    const leaseFlatIdList = leaseFlatsInBuilding.map(f => f._id.toString());
    const filteredFlatIds = assignedFlatIds.filter(id => leaseFlatIdList.includes(id));

    if (filteredFlatIds.length === 0 && assignedFlatIds.length > 0) {
      return res.status(200).json(ApiResponse.success({
        building: { ...building, totalLeaseFlats: 0, occupiedLeaseFlats: 0, vacantLeaseFlats: 0 },
        tenants: []
      }, "No lease flats assigned to this manager in this building"));
    }

    const queryFlatIds = filteredFlatIds.length > 0 ? filteredFlatIds : leaseFlatIdList;

    const assignedFlats = await Flat.find({
      _id: { $in: queryFlatIds },
      building: buildingId,
      usageType: "Lease"
    }).select("_id isAvailable tenant").lean();

    const totalFlats = assignedFlats.length;
    const occupiedFlats = assignedFlats.filter(f => !f.isAvailable).length;
    const vacantFlats = totalFlats - occupiedFlats;

    const tenants = await Tenant.find({
      flat: { $in: queryFlatIds },
      building: buildingId,
      isActiveTenant: true,
    })
      .select("-refreshTokens -FcmTokens -password -__v")
      .populate("owner", "fullName phone email rehotraID profilePhoto")
      .populate("manager", "fullName phone email rehotraID profilePhoto")
      .populate("building", "buildingName buildingCity buildingAddress propertyDirection")
      .populate("flat", "flatNumber floorLabel flatType floorNumber leaseAmount leaseMaintenanceAmount areaInSqFt membersAllowed flatImage isAvailable layoutDetails")
      .lean();

    const tenantsWithLeaseData = await Promise.all(
      tenants.map(async (tenant) => {
        const latestLease = await LeaseAgreement.findOne({ tenant: tenant._id, status: "Active" }).lean();
        const latestMaintenance = await MaintenancePayment.findOne({ tenant: tenant._id }).sort({ dueDate: -1 }).lean();

        return {
          ...tenant,
          usageType: "Lease",
          leaseStartDate: latestLease?.leaseStartDate || null,
          leaseEndDate: latestLease?.leaseEndDate || null,
          leaseAmountPaid: latestLease?.paidLeaseAmount || 0,
          leaseAmountRemaining: latestLease?.remainingLeaseAmount || 0,
          maintenanceDueDate: latestMaintenance?.dueDate || null,
          maintenancePaymentStatus: latestMaintenance?.status || "N/A"
        };
      })
    );

    const buildingWithStats = {
      ...building,
      totalLeaseFlats: totalFlats,
      occupiedLeaseFlats: occupiedFlats,
      vacantLeaseFlats: vacantFlats,
    };

    return res.status(200).json(ApiResponse.success({
      building: buildingWithStats,
      tenants: tenantsWithLeaseData
    }, "Manager lease tenants fetched successfully"));

  } catch (error) {
    console.error("❌ Error fetching manager lease tenants:", error);
    return res.status(500).json(ApiResponse.error("Failed to fetch manager lease tenants", error.message));
  }
});

// 📊 MANAGER LEASE DASHBOARD (Manager)
const managerLeaseDashboard = asyncHandler(async (req, res) => {
  try {
    const user = req.user;

    if (!user || user.role !== "Manager") {
      return res.status(403).json(ApiResponse.error("Access denied. Only managers can view this dashboard"));
    }

    const currentDate = new Date();
    const requestedMonth = req.query.month || currentDate.toLocaleString('en-US', { month: 'long' });
    const requestedYear = req.query.year ? parseInt(req.query.year) : currentDate.getFullYear();

    const validMonths = [
      "January", "February", "March", "April", "May", "June",
      "July", "August", "September", "October", "November", "December"
    ];
    const isAllMonths = requestedMonth.toLowerCase() === "all";

    if (!isAllMonths && !validMonths.includes(requestedMonth)) {
      return res.status(400).json(ApiResponse.error("Invalid month. Please provide a valid month name or 'All'"));
    }

    const page = req.query.page ? Math.max(1, parseInt(req.query.page, 10)) : 1;
    const limit = req.query.limit ? Math.max(1, parseInt(req.query.limit, 10)) : 10;
    const skip = (page - 1) * limit;

    const managerDoc = await Manager.findById(user._id).select("assignedProperties managedBuildings").lean();
    if (!managerDoc) {
      return res.status(404).json(ApiResponse.error("Manager not found"));
    }

    const assignedBuildingIds = managerDoc.assignedProperties?.map(p => p.building).filter(Boolean) || [];
    const mergedBuildingIds = [
      ...new Set([
        ...assignedBuildingIds.map(id => id.toString()),
        ...(managerDoc.managedBuildings || []).map(id => id.toString()),
      ])
    ];

    const assignedFlatMap = new Map();
    (managerDoc?.assignedProperties || []).forEach((prop) => {
      if (!prop.building) return;
      const buildingKey = prop.building.toString();
      const existing = assignedFlatMap.get(buildingKey) || new Set();
      (prop.flats || []).forEach((flatId) => {
        if (flatId) existing.add(flatId.toString());
      });
      assignedFlatMap.set(buildingKey, existing);
    });

    const buildingFilter = {
      $or: [
        { _id: { $in: mergedBuildingIds } },
        { managers: user._id }
      ]
    };
    const totalBuildingsCount = await Building.countDocuments(buildingFilter);
    const buildings = await Building.find(buildingFilter)
      .select("_id buildingName")
      .sort({ buildingName: 1 })
      .skip(skip)
      .limit(limit)
      .lean();

    if (!buildings.length) {
      return res.status(200).json(ApiResponse.success({
        month: requestedMonth,
        year: requestedYear,
        summary: {
          totalBuildings: 0,
          totalFlats: 0,
          totalOccupiedFlats: 0,
          totalEmptyFlats: 0,
          totalMaintenanceThisMonth: 0,
          totalPaid: 0,
          totalTenants: 0,
          totalPaidTenants: 0,
          totalNotPaidTenants: 0,
          overallCollectionPercentage: "0%",
        },
        buildings: [],
      }, "No buildings assigned to this manager", {
        pagination: { page, limit, totalPages: 0, totalItems: totalBuildingsCount }
      }));
    }

    const buildingReports = await Promise.all(
      buildings.map(async (building) => {
        const buildingKey = building._id.toString();
        const assignedFlatIds = Array.from(assignedFlatMap.get(buildingKey) || []);
        const assignedFlatObjectIds = assignedFlatIds.map((id) => new mongoose.Types.ObjectId(id));

        const leaseFlatIds = await Flat.find({ building: building._id, usageType: "Lease" }).select("_id").lean();
        const leaseFlatIdList = leaseFlatIds.map(f => f._id.toString());
        const filteredFlatIds = assignedFlatObjectIds.filter(id => leaseFlatIdList.includes(id.toString()));
        const filteredFlatObjectIds = filteredFlatIds.map(id => new mongoose.Types.ObjectId(id));

        const flatFilter = {
          building: building._id,
          usageType: "Lease",
        };

        if (filteredFlatObjectIds.length > 0) {
          flatFilter._id = { $in: filteredFlatObjectIds };
        } else {
          flatFilter._id = { $in: leaseFlatIds.map(f => f._id) };
        }

        const flats = await Flat.find(flatFilter).lean();
        const totalFlats = flats.length;
        const occupiedFlats = flats.filter(f => !f.isAvailable).length;
        const emptyFlats = totalFlats - occupiedFlats;

        const maintenanceQuery = {
          flat: flatFilter._id,
          year: requestedYear
        };
        if (!isAllMonths) maintenanceQuery.month = requestedMonth;

        const maintenanceRecords = await MaintenancePayment.find(maintenanceQuery).lean();
        const uniqueTenantIds = [...new Set(maintenanceRecords.map(r => r.tenant?.toString()).filter(Boolean))];

        const totalMaintenanceThisMonth = maintenanceRecords.reduce((sum, r) => sum + (r.totalPayable || 0), 0);
        const totalPaid = maintenanceRecords.reduce((sum, r) => sum + (r.totalPaid || 0), 0);

        const paidTenantIds = new Set(
          maintenanceRecords.filter(r => ["Paid", "Late Paid", "Partially Paid"].includes(r.status))
            .map(r => r.tenant?.toString()).filter(Boolean)
        );
        const paidTenantsCount = paidTenantIds.size;

        const notPaidTenantIds = new Set(
          maintenanceRecords.filter(r => ["Pending", "Overdue"].includes(r.status))
            .map(r => r.tenant?.toString()).filter(Boolean)
        );
        const notPaidTenantsCount = notPaidTenantIds.size;

        const collectionPercentage = totalMaintenanceThisMonth > 0
          ? Math.min(100, Math.round((totalPaid / totalMaintenanceThisMonth) * 100))
          : 0;

        return {
          buildingId: building._id,
          buildingName: building.buildingName,
          totalFlats,
          occupiedFlats,
          emptyFlats,
          totalMaintenanceThisMonth,
          totalPaid,
          collectionPercentage: `${collectionPercentage}%`,
          paidTenantsCount,
          notPaidTenantsCount,
          totalTenants: uniqueTenantIds.length
        };
      })
    );

    const filteredBuildingReports = buildingReports.filter(b => b.totalFlats > 0);

    const overallSummary = {
      totalBuildings: filteredBuildingReports.length,
      totalFlats: filteredBuildingReports.reduce((sum, b) => sum + b.totalFlats, 0),
      totalOccupiedFlats: filteredBuildingReports.reduce((sum, b) => sum + b.occupiedFlats, 0),
      totalEmptyFlats: filteredBuildingReports.reduce((sum, b) => sum + b.emptyFlats, 0),
      totalMaintenanceThisMonth: filteredBuildingReports.reduce((sum, b) => sum + b.totalMaintenanceThisMonth, 0),
      totalPaid: filteredBuildingReports.reduce((sum, b) => sum + b.totalPaid, 0),
      totalTenants: filteredBuildingReports.reduce((sum, b) => sum + b.totalTenants, 0),
      totalPaidTenants: filteredBuildingReports.reduce((sum, b) => sum + b.paidTenantsCount, 0),
      totalNotPaidTenants: filteredBuildingReports.reduce((sum, b) => sum + b.notPaidTenantsCount, 0),
    };

    overallSummary.overallCollectionPercentage = overallSummary.totalMaintenanceThisMonth > 0
      ? `${Math.min(100, Math.round((overallSummary.totalPaid / overallSummary.totalMaintenanceThisMonth) * 100))}%`
      : "0%";

    return res.status(200).json(ApiResponse.success({
      month: requestedMonth,
      year: requestedYear,
      summary: overallSummary,
      buildings: filteredBuildingReports
    }, filteredBuildingReports.length > 0 ? "Manager lease dashboard fetched successfully" : "No lease data found for the specified period", {
      pagination: { page, limit, totalPages: Math.ceil(totalBuildingsCount / limit), totalItems: filteredBuildingReports.length }
    }));

  } catch (error) {
    console.error("❌ Error fetching manager lease dashboard:", error);
    return res.status(500).json(ApiResponse.error("Failed to fetch manager lease dashboard", error.message));
  }
});

// 📊 MANAGER LEASE DETAILS (Manager)
const managerLeaseDetails = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { buildingId } = req.params;
    const { month: monthQuery, year: yearQuery, paymentStatus } = req.query;

    if (!user || user.role !== "Manager") {
      return res.status(403).json(ApiResponse.error("Access denied. Only managers can view lease details"));
    }
    if (!buildingId || !mongoose.Types.ObjectId.isValid(buildingId)) {
      return res.status(400).json(ApiResponse.error("Valid buildingId is required"));
    }

    const building = await Building.findOne({ _id: buildingId, managers: user._id })
      .select("_id buildingName owner managers")
      .lean();

    if (!building) {
      return res.status(404).json(ApiResponse.error("Building not found or not managed by you"));
    }

    const currentDate = new Date();
    const requestedMonth = monthQuery || currentDate.toLocaleString("en-US", { month: "long" });
    const requestedYear = yearQuery ? parseInt(yearQuery, 10) : currentDate.getFullYear();

    const validMonths = [
      "January", "February", "March", "April", "May", "June",
      "July", "August", "September", "October", "November", "December",
    ];

    if (!validMonths.includes(requestedMonth)) {
      return res.status(400).json(ApiResponse.error("Invalid month. Please provide a valid month name"));
    }

    const page = req.query.page ? Math.max(1, parseInt(req.query.page, 10)) : 1;
    const limit = req.query.limit ? Math.max(1, parseInt(req.query.limit, 10)) : 10;
    const skip = (page - 1) * limit;

    const managerDoc = await Manager.findById(user._id).select("assignedProperties").lean();
    const assignedFlatMap = new Map();
    (managerDoc?.assignedProperties || []).forEach((prop) => {
      if (!prop.building) return;
      const buildingKey = prop.building.toString();
      const existing = assignedFlatMap.get(buildingKey) || new Set();
      (prop.flats || []).forEach((flatId) => {
        if (flatId) existing.add(flatId.toString());
      });
      assignedFlatMap.set(buildingKey, existing);
    });

    const buildingKey = buildingId.toString();
    const assignedFlatIds = Array.from(assignedFlatMap.get(buildingKey) || []);
    const assignedFlatObjectIds = assignedFlatIds.map(id => new mongoose.Types.ObjectId(id));

    const leaseFlatIds = await Flat.find({ building: buildingId, usageType: "Lease" }).select("_id").lean();
    const leaseFlatIdList = leaseFlatIds.map(f => f._id.toString());
    const filteredFlatObjectIds = assignedFlatObjectIds.filter(id => leaseFlatIdList.includes(id.toString())).map(id => new mongoose.Types.ObjectId(id));

    const maintenanceQuery = {
      building: building._id,
      year: requestedYear,
    };
    if (requestedMonth !== "All") maintenanceQuery.month = requestedMonth;

    if (assignedFlatObjectIds.length > 0) {
      maintenanceQuery.flat = { $in: filteredFlatObjectIds };
    } else {
      maintenanceQuery.flat = { $in: leaseFlatIds.map(f => f._id) };
    }

    if (paymentStatus) maintenanceQuery.status = paymentStatus;

    const totalRecords = await MaintenancePayment.countDocuments(maintenanceQuery);
    const maintenanceRecords = await MaintenancePayment.find(maintenanceQuery)
      .populate("tenant", "fullName profilePhoto rehotraID phone securityDeposit")
      .populate("flat", "flatNumber floorLabel securityDeposit")
      .populate("leaseAgreement")
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean();

    const ownerInfo = await Owner.findById(building.owner).select("fullName rehotraID").lean();
    const managerInfo = await Manager.findById(user._id).select("fullName rehotraID").lean();

    const buildingInfo = {
      id: building._id,
      name: building.buildingName,
      ownerName: ownerInfo?.fullName || null,
      ownerRehotraId: ownerInfo?.rehotraID || null,
      managerName: managerInfo?.fullName || null,
      managerRehotraId: managerInfo?.rehotraID || null,
    };

    const tenantIds = maintenanceRecords.map(r => r.tenant?._id).filter(Boolean);
    const leasePayments = await LeaseAmountPayment.find({
      tenant: { $in: tenantIds },
      building: building._id,
    })
      .select("tenant amount paymentDate paymentMode transactionId remarks receivedBy createdAt receiptNumber")
      .sort({ paymentDate: -1 })
      .lean();

    const leasePaymentsByTenant = {};
    leasePayments.forEach(p => {
      const tenantId = p.tenant.toString();
      if (!leasePaymentsByTenant[tenantId]) leasePaymentsByTenant[tenantId] = [];
      leasePaymentsByTenant[tenantId].push(p);
    });

    const maintenancePaymentIds = maintenanceRecords.map(r => r._id);
    const maintenancePaymentRecords = await LeaseMaintenancePaymentRecord.find({
      maintenancePayment: { $in: maintenancePaymentIds }
    }).lean();

    const maintenancePaymentsByMaint = {};
    maintenancePaymentRecords.forEach(rec => {
      const maintId = rec.maintenancePayment.toString();
      if (!maintenancePaymentsByMaint[maintId]) {
        maintenancePaymentsByMaint[maintId] = [];
      }
      maintenancePaymentsByMaint[maintId].push({
        paymentId: rec._id,
        amount: rec.amount,
        paymentDate: rec.paymentDate,
        paymentMethod: rec.paymentMethod,
        transactionId: rec.transactionId,
        remarks: rec.remarks,
        receiptNumber: rec.receiptNumber || null
      });
    });

    const leaseDetailsList = maintenanceRecords.map((maint) => {
      const tenantId = maint.tenant?._id?.toString();
      const agreement = maint.leaseAgreement || {};
      const tenantLeasePayments = leasePaymentsByTenant[tenantId] || [];

      let maintHistory = maintenancePaymentsByMaint[maint._id.toString()] || [];
      if (maintHistory.length === 0 && maint.totalPaid > 0) {
        maintHistory = [{
          paymentId: maint._id,
          amount: maint.totalPaid,
          paymentDate: maint.paymentDate,
          paymentMethod: maint.paymentMode,
          transactionId: maint.transactionId,
          remarks: maint.paymentNote,
          receiptNumber: maint.receiptNumber || null
        }];
      }

      return {
        maintenancePaymentId: maint._id,
        leaseAgreementId: agreement._id,
        tenantId: maint.tenant?._id,
        tenantName: maint.tenant?.fullName || "Unknown Tenant",
        tenantRehotraId: maint.tenant?.rehotraID || null,
        tenantProfilePhoto: maint.tenant?.profilePhoto || null,
        ownerName: ownerInfo?.fullName || null,
        ownerRehotraId: ownerInfo?.rehotraID || null,
        managerName: managerInfo?.fullName || null,
        managerRehotraId: managerInfo?.rehotraID || null,
        flatNumber: maint.flat?.flatNumber || null,
        floorLabel: maint.flat?.floorLabel || null,
        flatType: maint.flat?.flatType || null,
        usageType: "Lease",
        leaseAmount: agreement.leaseAmount || maint.flat?.leaseAmount || 0,
        leaseAmountPaid: agreement.paidLeaseAmount || 0,
        leaseAmountRemaining: agreement.remainingLeaseAmount || 0,
        leasePaymentStatus: agreement.status || "Pending",
        leaseStartDate: agreement.leaseStartDate || null,
        leaseEndDate: agreement.leaseEndDate || null,
        leaseDurationMonths: agreement.leaseDurationMonths || 0,
        maintenanceAmount: maint.maintenanceAmount || 0,
        lateFeeAmount: maint.lateFeeAmount || 0,
        expensesTotal: maint.expensesTotal || 0,
        previousBalance: maint.previousBalance || 0,
        discountAmount: maint.discountAmount || 0,
        totalPayable: maint.totalPayable || 0,
        totalPaid: maint.totalPaid || 0,
        remainingBalance: maint.remainingBalance || 0,
        paymentStatus: maint.status,
        dueDate: maint.dueDate || null,
        maintenancePaymentHistory: maintHistory,
        leaseAmountPaymentHistory: tenantLeasePayments.map(p => ({
          paymentId: p._id,
          amount: p.amount,
          paymentDate: p.paymentDate,
          paymentMethod: p.paymentMode,
          transactionId: p.transactionId,
          remarks: p.remarks,
          receiptNumber: p.receiptNumber || null
        }))
      };
    });

    return res.status(200).json(ApiResponse.success({
      building: buildingInfo,
      month: requestedMonth,
      year: requestedYear,
      leaseDetails: leaseDetailsList,
    }, "Manager lease details fetched successfully", {
      pagination: { page, limit, totalPages: Math.ceil(totalRecords / limit), totalItems: totalRecords }
    }));

  } catch (error) {
    console.error("❌ Error fetching manager lease details:", error);
    return res.status(500).json(ApiResponse.error("Failed to fetch manager lease details", error.message));
  }
});

// 📊 MANAGER ALL BUILDINGS LEASE DETAILS (Manager)
const managerAllBuildingsLeaseDetails = asyncHandler(async (req, res) => {
  try {
    const user = req.user;

    if (!user || user.role !== "Manager") {
      return res.status(403).json(ApiResponse.error("Access denied. Only managers can view this report"));
    }

    const { month: monthQuery, year: yearQuery, paymentStatus } = req.query;
    const currentDate = new Date();
    const requestedMonth = monthQuery || currentDate.toLocaleString("en-US", { month: "long" });
    const requestedYear = yearQuery ? parseInt(yearQuery, 10) : currentDate.getFullYear();

    const validMonths = [
      "January", "February", "March", "April", "May", "June",
      "July", "August", "September", "October", "November", "December", "All"
    ];

    if (!validMonths.includes(requestedMonth)) {
      return res.status(400).json(ApiResponse.error("Invalid month. Please provide a valid month name or 'All'"));
    }
    const isAllMonths = requestedMonth === "All";

    const managerDoc = await Manager.findById(user._id).select("assignedProperties").lean();
    const assignedFlatMap = new Map();
    (managerDoc?.assignedProperties || []).forEach((prop) => {
      if (!prop.building) return;
      const buildingKey = prop.building.toString();
      const existing = assignedFlatMap.get(buildingKey) || new Set();
      (prop.flats || []).forEach((flatId) => {
        if (flatId) existing.add(flatId.toString());
      });
      assignedFlatMap.set(buildingKey, existing);
    });

    if (assignedFlatMap.size === 0) {
      return res.status(200).json(ApiResponse.success({
        month: requestedMonth,
        year: requestedYear,
        summary: { totalBuildings: 0, totalMaintenanceThisMonth: 0, totalPaid: 0, totalPending: 0, collectionPercentage: "0%", totalTenants: 0 },
        buildings: []
      }, "No buildings assigned to this manager"));
    }

    const assignedBuildingIds = Array.from(assignedFlatMap.keys()).map(id => new mongoose.Types.ObjectId(id));
    const buildings = await Building.find({
      _id: { $in: assignedBuildingIds },
      managers: user._id
    })
      .select("_id buildingName buildingCity buildingAddress propertyDirection owner")
      .sort({ buildingName: 1 })
      .lean();

    if (!buildings.length) {
      return res.status(200).json(ApiResponse.success({
        month: requestedMonth,
        year: requestedYear,
        summary: { totalBuildings: 0, totalMaintenanceThisMonth: 0, totalPaid: 0, totalPending: 0, collectionPercentage: "0%", totalTenants: 0 },
        buildings: []
      }, "No buildings found"));
    }

    const buildingReports = await Promise.all(
      buildings.map(async (building) => {
        const buildingKey = building._id.toString();
        const assignedFlatIds = Array.from(assignedFlatMap.get(buildingKey) || []);
        const assignedFlatObjectIds = assignedFlatIds.map(id => new mongoose.Types.ObjectId(id));

        const leaseFlatIds = await Flat.find({ building: building._id, usageType: "Lease" }).select("_id").lean();
        const leaseFlatIdList = leaseFlatIds.map(f => f._id.toString());
        const filteredFlatObjectIds = assignedFlatObjectIds.filter(id => leaseFlatIdList.includes(id.toString())).map(id => new mongoose.Types.ObjectId(id));

        const maintenanceQuery = {
          building: building._id,
          year: requestedYear
        };
        if (!isAllMonths) maintenanceQuery.month = requestedMonth;
        if (paymentStatus) maintenanceQuery.status = paymentStatus;

        if (assignedFlatObjectIds.length > 0) {
          maintenanceQuery.flat = { $in: filteredFlatObjectIds };
        } else {
          maintenanceQuery.flat = { $in: leaseFlatIds.map(f => f._id) };
        }

        const maintenanceRecords = await MaintenancePayment.find(maintenanceQuery)
          .populate("tenant", "fullName profilePhoto rehotraID phone securityDeposit")
          .populate("flat", "flatNumber floorLabel flatType leaseAmount leaseMaintenanceAmount")
          .populate("leaseAgreement")
          .sort({ createdAt: -1 })
          .lean();

        const buildingOwner = await Owner.findById(building.owner).select("fullName rehotraID").lean();
        const buildingManager = await Manager.findById(user._id).select("fullName rehotraID").lean();

        const tenantIds = maintenanceRecords.map(r => r.tenant?._id).filter(Boolean);
        const leasePayments = await LeaseAmountPayment.find({
          tenant: { $in: tenantIds },
          building: building._id,
        }).lean();

        const leasePaymentsByTenant = {};
        leasePayments.forEach(p => {
          const tenantId = p.tenant.toString();
          if (!leasePaymentsByTenant[tenantId]) leasePaymentsByTenant[tenantId] = [];
          leasePaymentsByTenant[tenantId].push(p);
        });

        const maintenancePaymentIds = maintenanceRecords.map(r => r._id);
        const maintenancePaymentRecords = await LeaseMaintenancePaymentRecord.find({
          maintenancePayment: { $in: maintenancePaymentIds }
        }).lean();

        const maintenancePaymentsByMaint = {};
        maintenancePaymentRecords.forEach(rec => {
          const maintId = rec.maintenancePayment.toString();
          if (!maintenancePaymentsByMaint[maintId]) {
            maintenancePaymentsByMaint[maintId] = [];
          }
          maintenancePaymentsByMaint[maintId].push({
            paymentId: rec._id,
            amount: rec.amount,
            paymentDate: rec.paymentDate,
            paymentMethod: rec.paymentMethod,
            transactionId: rec.transactionId,
            remarks: rec.remarks,
            receiptNumber: rec.receiptNumber || null
          });
        });

        const leaseDetails = maintenanceRecords.map((maint) => {
          const tenantId = maint.tenant?._id?.toString();
          const agreement = maint.leaseAgreement || {};
          const tenantLeasePayments = leasePaymentsByTenant[tenantId] || [];

          let maintHistory = maintenancePaymentsByMaint[maint._id.toString()] || [];
          if (maintHistory.length === 0 && maint.totalPaid > 0) {
            maintHistory = [{
              paymentId: maint._id,
              amount: maint.totalPaid,
              paymentDate: maint.paymentDate,
              paymentMethod: maint.paymentMode,
              transactionId: maint.transactionId,
              remarks: maint.paymentNote,
              receiptNumber: maint.receiptNumber || null
            }];
          }

          return {
            maintenancePaymentId: maint._id,
            leaseAgreementId: agreement._id,
            tenantId: maint.tenant?._id,
            tenantName: maint.tenant?.fullName || "Unknown Tenant",
            tenantRehotraId: maint.tenant?.rehotraID || null,
            tenantProfilePhoto: maint.tenant?.profilePhoto || null,
            ownerName: buildingOwner?.fullName || null,
            ownerRehotraId: buildingOwner?.rehotraID || null,
            managerName: buildingManager?.fullName || null,
            managerRehotraId: buildingManager?.rehotraID || null,
            flatNumber: maint.flat?.flatNumber || null,
            floorLabel: maint.flat?.floorLabel || null,
            flatType: maint.flat?.flatType || null,
            usageType: "Lease",
            leaseAmount: agreement.leaseAmount || maint.flat?.leaseAmount || 0,
            leaseAmountPaid: agreement.paidLeaseAmount || 0,
            leaseAmountRemaining: agreement.remainingLeaseAmount || 0,
            leasePaymentStatus: agreement.status || "Pending",
            leaseStartDate: agreement.leaseStartDate || null,
            leaseEndDate: agreement.leaseEndDate || null,
            leaseDurationMonths: agreement.leaseDurationMonths || 0,
            maintenanceAmount: maint.maintenanceAmount || 0,
            lateFeeAmount: maint.lateFeeAmount || 0,
            expensesTotal: maint.expensesTotal || 0,
            previousBalance: maint.previousBalance || 0,
            discountAmount: maint.discountAmount || 0,
            totalPayable: maint.totalPayable || 0,
            totalPaid: maint.totalPaid || 0,
            remainingBalance: maint.remainingBalance || 0,
            paymentStatus: maint.status,
            dueDate: maint.dueDate || null,
            maintenancePaymentHistory: maintHistory,
            leaseAmountPaymentHistory: tenantLeasePayments.map(p => ({
              paymentId: p._id,
              amount: p.amount,
              paymentDate: p.paymentDate,
              paymentMethod: p.paymentMode,
              transactionId: p.transactionId,
              remarks: p.remarks,
              receiptNumber: p.receiptNumber || null
            }))
          };
        });

        const uniqueTenantIds = [...new Set(maintenanceRecords.map(r => r.tenant?._id?.toString()).filter(Boolean))];
        const totalMaintenanceThisMonth = maintenanceRecords.reduce((sum, r) => sum + (r.totalPayable || 0), 0);
        const totalPaid = maintenanceRecords.reduce((sum, r) => sum + (r.totalPaid || 0), 0);
        const totalPending = totalMaintenanceThisMonth - totalPaid;

        const paidCount = new Set(maintenanceRecords.filter(r => ["Paid", "Late Paid"].includes(r.status)).map(r => r.tenant?._id?.toString()).filter(Boolean)).size;
        const partialCount = new Set(maintenanceRecords.filter(r => r.status === "Partially Paid").map(r => r.tenant?._id?.toString()).filter(Boolean)).size;
        const pendingCount = new Set(maintenanceRecords.filter(r => ["Pending", "Overdue"].includes(r.status)).map(r => r.tenant?._id?.toString()).filter(Boolean)).size;

        const collectionPercentage = totalMaintenanceThisMonth > 0
          ? Math.min(100, Math.round((totalPaid / totalMaintenanceThisMonth) * 100))
          : 0;

        return {
          buildingId: building._id,
          buildingName: building.buildingName,
          buildingCity: building.buildingCity || null,
          buildingAddress: building.buildingAddress || null,
          summary: {
            totalTenants: uniqueTenantIds.length,
            paidCount,
            partialCount,
            pendingCount,
            totalRentThisMonth: totalMaintenanceThisMonth,
            totalPaid,
            totalPending,
            collectionPercentage: `${collectionPercentage}%`,
          },
          leaseDetails
        };
      })
    );

    const filteredReports = buildingReports.filter(b => b.summary.totalTenants > 0);

    const summary = {
      totalBuildings: filteredReports.length,
      totalMaintenanceThisMonth: filteredReports.reduce((sum, b) => sum + b.summary.totalRentThisMonth, 0),
      totalPaid: filteredReports.reduce((sum, b) => sum + b.summary.totalPaid, 0),
      totalPending: filteredReports.reduce((sum, b) => sum + b.summary.totalPending, 0),
      totalTenants: filteredReports.reduce((sum, b) => sum + b.summary.totalTenants, 0)
    };

    summary.collectionPercentage = summary.totalMaintenanceThisMonth > 0
      ? `${Math.min(100, Math.round((summary.totalPaid / summary.totalMaintenanceThisMonth) * 100))}%`
      : "0%";

    return res.status(200).json(ApiResponse.success({
      month: requestedMonth,
      year: requestedYear,
      summary,
      buildings: filteredReports
    }, "Manager all buildings lease details fetched successfully"));

  } catch (error) {
    console.error("❌ Error fetching manager all buildings lease details:", error);
    return res.status(500).json(ApiResponse.error("Failed to fetch lease details", error.message));
  }
});

// 📊 TENANT LEASE DETAILS (Tenant)
const tenantLeaseDetails = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const userType = req.userType;

    if (!user || (userType !== "tenant" && user.role !== "Tenant")) {
      return res.status(403).json(ApiResponse.error("Access denied. Only tenants can view this report"));
    }

    const tenant = await Tenant.findById(user._id)
      .populate("flat", "flatNumber floorLabel flatType leaseAmount leaseMaintenanceAmount usageType")
      .populate("building", "buildingName buildingCity buildingAddress propertyDirection")
      .populate("owner", "fullName phone rehotraID bankDetails.signature")
      .populate("manager", "fullName phone rehotraID")
      .lean();

    if (!tenant) {
      return res.status(404).json(ApiResponse.error("Tenant not found"));
    }

    if (tenant.flat && tenant.flat.usageType !== "Lease") {
      return res.status(400).json(ApiResponse.error("Access denied. This report is for Lease flats only."));
    }

    const leaseAgreementId = req.query.leaseAgreementId;

    let leaseAgreementQuery = { tenant: user._id };
    if (leaseAgreementId) {
      leaseAgreementQuery._id = leaseAgreementId;
    } else {
      leaseAgreementQuery.status = "Active";
    }

    const leaseAgreement = await LeaseAgreement.findOne(leaseAgreementQuery).lean();

    // Fetch lease amount payments
    const leasePaymentsQuery = { tenant: user._id };
    if (leaseAgreementId) {
      leasePaymentsQuery.leaseAgreement = leaseAgreementId;
    } else if (leaseAgreement) {
      leasePaymentsQuery.leaseAgreement = leaseAgreement._id;
    }

    const leaseAmountPayments = await LeaseAmountPayment.find(leasePaymentsQuery)
      .populate("owner", "fullName rehotraID bankDetails.signature")
      .populate("manager", "fullName rehotraID")
      .populate("flat", "flatNumber floorLabel")
      .populate("building", "buildingName")
      .sort({ paymentDate: -1 })
      .lean();

    return res.status(200).json(ApiResponse.success({
      tenant: {
        name: tenant.fullName,
        phone: tenant.phone,
        flat: tenant.flat,
        building: tenant.building
      },
      leaseAgreement,
      // maintenanceHistory,
      leaseAmountPayments
    }, "Tenant lease details fetched successfully"));

  } catch (error) {
    console.error("❌ Error fetching tenant lease details:", error);
    return res.status(500).json(ApiResponse.error("Failed to fetch tenant lease details", error.message));
  }
});

// 📊 TENANT MAINTENANCE DETAILS (Tenant) - Fetch only maintenance history with month & leaseAgreementId filtering
const tenantMaintenanceDetails = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const userType = req.userType;

    if (!user || (userType !== "tenant" && user.role !== "Tenant")) {
      return res.status(403).json(ApiResponse.error("Access denied. Only tenants can view this report"));
    }

    // Fetch the tenant with flat populated to check the usageType (Rent vs Lease)
    const tenant = await Tenant.findById(user._id)
      .populate("flat", "flatNumber floorLabel flatType usageType")
      .populate("building", "buildingName buildingCity buildingAddress propertyDirection")
      .lean();

    if (!tenant) {
      return res.status(404).json(ApiResponse.error("Tenant not found"));
    }

    const monthFilter = req.query.month; // e.g. "January" or "1"
    const yearFilter = req.query.year; // e.g. "2026"
    const leaseAgreementId = req.query.leaseAgreementId; // or assignmentId for Rent

    let flatUsageType = tenant.flat?.usageType || "Rent"; // Default to Rent if flat info is missing

    // If tenant.flat is null/missing, check if there is an active Lease/Assignment to determine flat usageType
    if (!tenant.flat) {
      const activeLease = await LeaseAgreement.findOne({ tenant: user._id, status: "Active" }).select("flat").populate("flat", "usageType").lean();
      if (activeLease && activeLease.flat) {
        flatUsageType = activeLease.flat.usageType;
      } else {
        const Assignment = mongoose.model("Assignment");
        const activeAssignment = await Assignment.findOne({ tenant: user._id, status: "Active" }).select("flat").populate("flat", "usageType").lean();
        if (activeAssignment && activeAssignment.flat) {
          flatUsageType = activeAssignment.flat.usageType;
        }
      }
    }

    let maintenanceHistory = [];

    if (flatUsageType === "Lease") {
      // --- LEASE flat: Query MaintenancePayment model ---
      const maintenanceQuery = { tenant: user._id };

      if (leaseAgreementId) {
        maintenanceQuery.leaseAgreement = leaseAgreementId;
      }

      if (monthFilter) {
        if (!isNaN(monthFilter)) {
          const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
          maintenanceQuery.month = months[parseInt(monthFilter) - 1];
        } else {
          // Normalize capitalization (e.g. "january" -> "January")
          const normalizedMonth = monthFilter.charAt(0).toUpperCase() + monthFilter.slice(1).toLowerCase();
          maintenanceQuery.month = normalizedMonth;
        }
      }

      if (yearFilter) {
        maintenanceQuery.year = parseInt(yearFilter, 10);
      }

      const rawHistory = await MaintenancePayment.find(maintenanceQuery)
        .populate("flat", "flatNumber floorLabel")
        .populate({ path: "leaseAgreement", select: "-leasePayments -agreementDocument" })
        .sort({ dueDate: -1 })
        .lean();

      // Query actual transaction records for these installments
      const installmentIds = rawHistory.map(h => h._id);
      const paymentRecords = await LeaseMaintenancePaymentRecord.find({
        maintenancePayment: { $in: installmentIds }
      }).lean();

      // Group records by maintenancePayment ID
      const recordsByInstallment = {};
      paymentRecords.forEach(rec => {
        const instId = rec.maintenancePayment.toString();
        if (!recordsByInstallment[instId]) {
          recordsByInstallment[instId] = [];
        }
        recordsByInstallment[instId].push({
          paymentId: rec._id,
          paymentDate: rec.paymentDate,
          amount: rec.amount,
          paymentMethod: rec.paymentMethod,
          transactionId: rec.transactionId || "",
          remarks: rec.remarks || "",
          receiptNumber: rec.receiptNumber || "",
          createdAt: rec.createdAt || rec.paymentDate,
        });
      });

      maintenanceHistory = rawHistory.map(payment => {
        const instId = payment._id.toString();
        let paymentList = recordsByInstallment[instId] || [];

        // Fallback for backward compatibility (if no individual record found but payment was made)
        if (paymentList.length === 0 && payment.paymentDate) {
          paymentList = [
            {
              paymentId: payment._id,
              paymentDate: payment.paymentDate,
              amount: payment.totalPaid || 0,
              paymentMethod: payment.paymentMode || "",
              transactionId: payment.transactionId || "",
              remarks: payment.paymentNote || "",
              receiptNumber: payment.receiptNumber || "",
              createdAt: payment.updatedAt || payment.paymentDate,
            }
          ];
        }

        return {
          ...payment,
          leaseMaintenancePayments: paymentList
        };
      });

    } else {
      // --- RENT flat: Query Rent model ---
      const rentQuery = { tenant: user._id };

      // For Rent, leaseAgreementId is treated as assignmentId filter
      if (leaseAgreementId) {
        rentQuery.assignment = leaseAgreementId;
      }

      if (monthFilter) {
        if (!isNaN(monthFilter)) {
          const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
          rentQuery.month = months[parseInt(monthFilter) - 1];
        } else {
          const normalizedMonth = monthFilter.charAt(0).toUpperCase() + monthFilter.slice(1).toLowerCase();
          rentQuery.month = normalizedMonth;
        }
      }

      if (yearFilter) {
        rentQuery.year = parseInt(yearFilter, 10);
      }

      const rentRecords = await Rent.find(rentQuery)
        .populate("flat", "flatNumber floorLabel")
        .populate("building", "buildingName")
        .populate("assignment")
        .populate("payments") // Populate payments!
        .sort({ rentDueDate: -1 })
        .lean();

      // Map Rent records to a maintenance payments format
      maintenanceHistory = rentRecords.map(rent => {
        const paymentList = rent.payments ? rent.payments.map(p => ({
          paymentId: p._id,
          paymentDate: p.paymentDate,
          amount: p.amount,
          paymentMethod: p.paymentMethod || p.paymentMode || "",
          transactionId: p.transactionId || "",
          remarks: p.remarks || p.paymentNote || "",
          receiptNumber: p.receiptNumber || "",
          createdAt: p.createdAt || p.paymentDate,
        })) : [];
        return {
          _id: rent._id,
          tenant: rent.tenant,
          flat: rent.flat,
          building: rent.building,
          assignment: rent.assignment,
          dueDate: rent.rentDueDate,
          maintenanceAmount: rent.maintenanceCharges || 0,
          lateFeeAmount: rent.lateFeeAmount || 0,
          expensesTotal: rent.expenses || 0,
          previousBalance: rent.previousBalance || 0,
          discountAmount: rent.discountAmount || 0,
          status: rent.paymentStatus,
          month: rent.month,
          year: rent.year,
          periodLabel: `${rent.month} ${rent.year}`,
          startDate: rent.rentStartDate,
          endDate: rent.rentEndDate,
          paymentDate: rent.lastPaymentDate,
          createdAt: rent.createdAt,
          updatedAt: rent.updatedAt,
          leaseMaintenancePayments: paymentList
        };
      });
    }

    return res.status(200).json(ApiResponse.success({
      tenant: {
        name: tenant.fullName,
        phone: tenant.phone,
        flat: tenant.flat,
        building: tenant.building
      },
      flatUsageType,
      maintenanceHistory
    }, "Tenant maintenance details fetched successfully"));

  } catch (error) {
    console.error("❌ Error fetching tenant maintenance details:", error);
    return res.status(500).json(ApiResponse.error("Failed to fetch tenant maintenance details", error.message));
  }
});

// 📊 GET TENANT LEASE AGREEMENT BY LEASE AGREEMENT ID
const tenantLeaseAgreement = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const userType = req.userType;
    const { leaseAgreementId } = req.params;

    // Only tenants can access their own agreement
    if (!user || (userType !== "tenant" && user.role !== "Tenant")) {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. Only tenants can view their agreement"));
    }

    if (!leaseAgreementId) {
      return res.status(400).json(ApiResponse.error("Lease Agreement ID is required"));
    }

    const leaseAgreement = await LeaseAgreement.findById(leaseAgreementId)
      .populate("tenant", "fullName phone rehotraID")
      .populate("flat", "flatNumber floorLabel")
      .populate("building", "buildingName")
      .lean();

    if (!leaseAgreement) {
      return res.status(404).json(ApiResponse.error("Lease Agreement not found"));
    }

    if (leaseAgreement.tenant?._id?.toString() !== user._id.toString()) {
      return res.status(403).json(ApiResponse.error("Access denied. You do not own this lease agreement."));
    }

    const agreementUrl = leaseAgreement.agreementDocument || null;

    if (!agreementUrl) {
      return res.status(404).json(ApiResponse.error("No agreement file found for this lease agreement"));
    }

    const response = {
      tenant: {
        id: leaseAgreement.tenant._id,
        name: leaseAgreement.tenant.fullName,
        phone: leaseAgreement.tenant.phone,
        rehotraID: leaseAgreement.tenant.rehotraID,
      },
      flat: leaseAgreement.flat,
      building: leaseAgreement.building,
      agreement: agreementUrl,
      conditions: {
        leaseStartDate: leaseAgreement.leaseStartDate,
        leaseEndDate: leaseAgreement.leaseEndDate,
        leaseAmount: leaseAgreement.leaseAmount,
        status: leaseAgreement.status,
      },
    };

    return res
      .status(200)
      .json(ApiResponse.success(response, "Lease Agreement fetched successfully"));

  } catch (error) {
    console.error("❌ Error fetching tenant lease agreement:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch lease agreement", error.message));
  }
});

export const leaseReportController = {
  getLeaseBuildings,
  getAllLeaseTenants,
  getAllBuildingsLeaseTenants,
  getManagerAllBuildingsLeaseTenants,
  getLeaseAmountDetails,
  getAllBuildingsLeaseAmountDetails,
  buildingLeaseDashboard,
  leaseDetails,
  allBuildingsLeaseDetails,
  managerLeaseBuildings,
  managerLeaseTenants,
  managerLeaseDashboard,
  managerLeaseDetails,
  managerAllBuildingsLeaseDetails,
  tenantLeaseDetails,
  tenantMaintenanceDetails,
  tenantLeaseAgreement
};
