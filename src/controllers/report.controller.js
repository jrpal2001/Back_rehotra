import mongoose from "mongoose";
import { asyncHandler } from "../utils/asyncHandler.js";
import moment from "moment-timezone";
import { generateSMSOtp } from "../utils/sms/generateRandomCode.js";
import { ApiError } from "../utils/ApiError.js";
import Otp from "../models/users/Otp.model.js";
import ApiResponse from "../utils/ApiResponse.js";
import { Owner } from "../models/users/Owner.model.js";
import { Manager } from "../models/users/Manager.model.js";
import { Tenant } from "../models/users/Tenant.model.js";
import { validateVerifyOtp } from "../validation/ownerValidatior.validation.js";
import { Rehotraid } from "../models/users/Rehotraid.model.js";
import { User } from "../models/users/User.model.js";
import Service from "../models/Services.js";
import Flat from "../models/Flat.model.js";
import Building from "../models/Building.model.js";
import Assignment from "../models/Assignment.model.js";
import Rent from "../models/rent.model.js";
import FlatExpense from "../models/flatExpense.model.js";
import Payment from "../models/payment.model.js";
import SecurityDepositPayment from "../models/securityDepositPayment.model.js";
import { BuildingSale } from "../models/PropertySale.model.js";
import { LandSell } from "../models/landsell.model.js";
import Settlement from "../models/Settlement.model.js";
import LeaseSettlement from "../lease/LeaseSettlement.model.js";


const calculateTotalPayable = ({
  baseRent = 0,
  previousBalance = 0,
  maintenanceCharges = 0,
  expenses = 0,
  discountAmount = 0,
  lateFeeAmount = 0,
}) =>
  (baseRent || 0) +
  (previousBalance || 0) +
  (maintenanceCharges || 0) +
  (expenses || 0) +
  (lateFeeAmount || 0) -
  (discountAmount || 0);


// owner's buildings report
const getbuildings = asyncHandler(async (req, res) => {
  try {
    const user = req.user; // from verifyJWT

    // Owner only
    if (!user || user.role !== "Owner") {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. Only owners can view buildings"));
    }

    // Fetch all buildings of this owner
    const buildings = await Building.find({ owner: user._id })
      .select("_id buildingName buildingCity buildingAddress propertyDirection totalFlats occupiedFlats vacantFlats")
      .lean();

    // If no buildings
    if (!buildings.length) {
      return res
        .status(200)
        .json(ApiResponse.success(
          [],
          "No buildings found for this owner"
        ));
    }

    // Fetch stats for each building
    const results = await Promise.all(
      buildings.map(async (b) => {
        // Get rent-only flat IDs for this building
        const rentFlatIds = await Flat.find({ building: b._id, usageType: "Rent" }).select("_id").lean();
        const rentFlatIdList = rentFlatIds.map(f => f._id);

        // Get active tenant count for this building
        const activeTenants = await Assignment.countDocuments({
          building: b._id,
          flat: { $in: rentFlatIdList },
          status: "Active",
        });

        // Get moved out tenant count from Flat.previousTenants
        const flatsWithHistory = await Flat.find({ building: b._id, usageType: "Rent" })
          .select("previousTenants")
          .lean();

        const movedOutTenants = flatsWithHistory.reduce((count, flat) => {
          return count + (flat.previousTenants?.length || 0);
        }, 0);

        const totalFlats = await Flat.countDocuments({ building: b._id, usageType: "Rent" });
        const occupiedFlats = await Flat.countDocuments({ building: b._id, usageType: "Rent", tenant: { $ne: null } });
        const emptyFlats = await Flat.countDocuments({ building: b._id, usageType: "Rent", tenant: null });

        return {
          _id: b._id,
          buildingName: b.buildingName,
          buildingCity: b.buildingCity,
          buildingAddress: b.buildingAddress,

          totalFlats,
          occupiedFlats,
          emptyFlats,

          activeTenants,
          movedOutTenants,
          totalTenants: activeTenants + movedOutTenants, // ✅ Combined count
        };
      })
    );

    return res
      .status(200)
      .json(ApiResponse.success(
        results,
        "Buildings fetched successfully"
      ));

  } catch (error) {
    console.error("❌ Error fetching buildings:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch buildings", error.message));
  }
});

const getalltenants = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { buildingId } = req.params;

    // 1️⃣ Validate buildingId
    if (!buildingId || !mongoose.Types.ObjectId.isValid(buildingId)) {
      return res
        .status(400)
        .json(ApiResponse.error("Valid buildingId is required"));
    }

    // 2️⃣ Check building existence
    const building = await Building.findById(buildingId).lean();
    if (!building) {
      return res.status(404).json(ApiResponse.error("Building not found"));
    }

    // 3️⃣ Role-based Access:
    if (user.role === "Owner" && building.owner.toString() !== user._id.toString()) {
      return res.status(403).json(ApiResponse.error("Access denied."));
    }

    if (user.role === "Manager" && !building.managers?.some(m => m.toString() === user._id.toString())) {
      return res.status(403).json(ApiResponse.error("Access denied."));
    }

    if (!["Owner", "Manager", "Admin"].includes(user.role)) {
      return res.status(403).json(ApiResponse.error("Access denied."));
    }

    // Get rent-only flat IDs for this building
    const rentFlatIds = await Flat.find({ building: buildingId, usageType: "Rent" }).select("_id").lean();
    const rentFlatIdList = rentFlatIds.map(f => f._id);

    // 4️⃣ Fetch Active Tenants via Assignments
    const activeAssignments = await Assignment.find({
      building: buildingId,
      flat: { $in: rentFlatIdList },
      status: "Active",
    })
      .populate({
        path: "tenant",
        select: "-refreshTokens -FcmTokens -password -__v"
      })
      .populate("owner", "fullName phone email")
      .populate("manager", "fullName phone email")
      .populate("building", "buildingName buildingCity buildingAddress propertyDirection")
      .populate("flat", "flatNumber floorLabel rent securityDeposit")
      .populate("rentHistory")
      .lean();

    const activeTenantsRaw = activeAssignments.map(assignment => {
      if (!assignment.tenant) return null;
      return {
        ...assignment.tenant,
        _id: assignment.tenant._id,
        owner: assignment.owner,
        manager: assignment.manager,
        building: assignment.building,
        flat: assignment.flat,
        rentHistory: assignment.rentHistory || [],
        isActiveTenant: true,
        rentAmount: assignment.rentAmount,
        leaseStart: assignment.leaseStart,
        leaseEnd: assignment.leaseEnd,
        rentDueDay: assignment.rentDueDay,
        securityDeposit: assignment.securityDeposit,
        parking: assignment.parking,
        totalMembers: assignment.totalMembers,
        petsAllowed: assignment.petsAllowed,
        foodPreference: assignment.foodPreference,
        rentStatus: assignment.rentStatus,
        conditions: assignment.conditions,
        rentIncreaseHistory: assignment.rentIncreaseHistory,
      };
    }).filter(Boolean);

    // 5️⃣ Process Active Tenants (Add Due Date & Total Members)
    const Rent = mongoose.model("Rent");
    const activeTenants = await Promise.all(
      activeTenantsRaw.map(async (tenant) => {
        const latestRent = await Rent.findOne({ tenant: tenant._id })
          .sort({ createdAt: -1 })
          .select("rentDueDate paymentStatus remainingBalance")
          .lean();

        return {
          ...tenant,
          totalMembers: 1 + (tenant.familyDetails?.length || 0), // ✅ Dynamically calculate total members
          rentDueDate: latestRent?.rentDueDate || null,
          paymentStatus: latestRent?.paymentStatus || "N/A",
          remainingBalance: latestRent?.remainingBalance || 0,
        };
      })
    );

    // 6️⃣ Fetch Moved Out Tenants (History from Flats)
    const flats = await Flat.find({ building: buildingId, usageType: "Rent" })
      .select("flatNumber floorLabel previousTenants")
      .populate({
        path: "previousTenants.tenant",
        select: "fullName phone email profilePhoto rehotraID familyDetails idProof addressProof panCard",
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
              idProof: pt.tenant.idProof || null,
              addressProof: pt.tenant.addressProof || null,
              panCard: pt.tenant.panCard || null,
              flat: {
                flatNumber: flat.flatNumber,
                floorLabel: flat.floorLabel,
              },
              // Use stored rentAmount in history or fallback
              rentAmount: pt.rentAmount || pt.leaseAmount,
              moveInDate: pt.moveInDate || pt.leaseStartDate,
              moveOutDate: pt.moveOutDate || pt.leaseEndDate,
              totalMembers: 1 + (pt.tenant.familyDetails?.length || 0),
              status: "Moved Out",
            });
          }
        });
      }
    });

    // Sort moved out by moveOutDate desc
    movedOutTenants.sort((a, b) => new Date(b.moveOutDate) - new Date(a.moveOutDate));

    return res.status(200).json(
      ApiResponse.success(
        {
          activeTenants,
          movedOutTenants,
        },
        "Tenants fetched successfully"
      )
    );

  } catch (error) {
    console.error("❌ Error fetching tenants:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch tenants", error.message));
  }
});

/**
 * 📊 GET ALL BUILDINGS TENANTS
 * Shows tenant details for ALL buildings of an owner
 * Same as getalltenants but for all buildings
 */
const getAllBuildingsTenants = asyncHandler(async (req, res) => {
  try {
    const user = req.user;

    // 1️⃣ Only owners can access
    if (!user || user.role !== "Owner") {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. Only owners can view this report"));
    }

    // 2️⃣ Get all buildings of this owner
    const buildings = await Building.find({ owner: user._id })
      .select("_id buildingName buildingCity buildingAddress propertyDirection")
      .sort({ buildingName: 1 })
      .lean();

    if (!buildings.length) {
      return res.status(200).json(
        ApiResponse.success(
          {
            summary: {
              totalBuildings: 0,
              totalTenants: 0,
            },
            buildings: [],
          },
          "No buildings found"
        )
      );
    }

    // 3️⃣ Process each building
    const RentModel = mongoose.model("Rent");
    const buildingReports = await Promise.all(
      buildings.map(async (building) => {
        // Fetch rent-only flats
        const rentFlatIds = await Flat.find({ building: building._id, usageType: "Rent" }).select("_id").lean();
        const rentFlatIdList = rentFlatIds.map(f => f._id);

        // Fetch all active tenants in this building via Assignments
        const activeAssignments = await Assignment.find({
          building: building._id,
          flat: { $in: rentFlatIdList },
          status: "Active",
        })
          .populate({
            path: "tenant",
            select: "-refreshTokens -FcmTokens -password -__v"
          })
          .populate("owner", "fullName phone email")
          .populate("manager", "fullName phone email")
          .populate("building", "buildingName buildingCity buildingAddress propertyDirection")
          .populate("flat", "flatNumber floorLabel rent securityDeposit")
          .populate("rentHistory")
          .lean();

        const tenants = activeAssignments.map(assignment => {
          if (!assignment.tenant) return null;
          return {
            ...assignment.tenant,
            _id: assignment.tenant._id,
            owner: assignment.owner,
            manager: assignment.manager,
            building: assignment.building,
            flat: assignment.flat,
            rentHistory: assignment.rentHistory || [],
            isActiveTenant: true,
            rentAmount: assignment.rentAmount,
            leaseStart: assignment.leaseStart,
            leaseEnd: assignment.leaseEnd,
            rentDueDay: assignment.rentDueDay,
            securityDeposit: assignment.securityDeposit,
            parking: assignment.parking,
            totalMembers: assignment.totalMembers,
            petsAllowed: assignment.petsAllowed,
            foodPreference: assignment.foodPreference,
            rentStatus: assignment.rentStatus,
            conditions: assignment.conditions,
            rentIncreaseHistory: assignment.rentIncreaseHistory,
          };
        }).filter(Boolean);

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

        // Fetch latest rent for each tenant to get dueDate
        const tenantsWithDueDate = await Promise.all(
          tenants.map(async (tenant) => {
            const latestRent = await RentModel.findOne({ tenant: tenant._id })
              .sort({ createdAt: -1 })
              .select("rentDueDate paymentStatus remainingBalance")
              .lean();

            return {
              ...tenant,
              totalMembers: 1 + (tenant.familyDetails?.length || 0), // ✅ Dynamically calculate total members
              rentDueDate: latestRent?.rentDueDate || null,
              paymentStatus: latestRent?.paymentStatus || "N/A",
              remainingBalance: latestRent?.remainingBalance || 0,
            };
          })
        );

        return {
          buildingId: building._id,
          buildingName: building.buildingName,
          buildingCity: building.buildingCity,
          buildingAddress: building.buildingAddress,
          propertyDirection: building.propertyDirection,
          totalTenants: tenantsWithDueDate.length,
          tenants: tenantsWithDueDate,
        };
      })
    );

    // 4️⃣ Fetch Unassigned Tenants (Not assigned to any building)
    const activeTenantIds = await Assignment.find({
      owner: user._id,
      status: "Active",
    }).distinct("tenant");

    const unassignedTenants = await Tenant.find({
      owner: user._id,
      _id: { $nin: activeTenantIds },
    })
      .populate("owner", "fullName phone email")
      .populate("manager", "fullName phone email")
      .select("-__v")
      .lean();

    const unassignedTenantsWithData = await Promise.all(
      unassignedTenants.map(async (tenant) => {
        // Fetch latest rent (might be null or archival)
        const latestRent = await RentModel.findOne({ tenant: tenant._id })
          .sort({ createdAt: -1 })
          .select("rentDueDate paymentStatus remainingBalance")
          .lean();

        return {
          ...tenant,
          totalMembers: 1 + (tenant.familyDetails?.length || 0), // ✅ Dynamically calculate total members
          rentDueDate: latestRent?.rentDueDate || null,
          paymentStatus: latestRent?.paymentStatus || "N/A",
          remainingBalance: latestRent?.remainingBalance || 0,
        };
      })
    );

    // 5️⃣ Calculate overall summary
    const summary = {
      totalBuildings: buildingReports.length,
      totalTenants: buildingReports.reduce((sum, b) => sum + b.totalTenants, 0),
      totalUnassignedTenants: unassignedTenantsWithData.length,
    };

    return res.status(200).json(
      ApiResponse.success(
        {
          summary,
          buildings: buildingReports,
          unassignedTenants: unassignedTenantsWithData, // ✅ Include unassigned tenants list
        },
        "All buildings tenants fetched successfully"
      )
    );

  } catch (error) {
    console.error("❌ Error fetching all buildings tenants:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch tenants", error.message));
  }
});

/**
 * 📊 GET MANAGER ALL BUILDINGS TENANTS
 * Shows tenant details for manager's assigned buildings and flats
 * Same as getAllBuildingsTenants but filtered by manager's assignments
 */
const getManagerAllBuildingsTenants = asyncHandler(async (req, res) => {
  try {
    const user = req.user;

    // 1️⃣ Only managers can access
    if (!user || user.role !== "Manager") {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. Only managers can view this report"));
    }

    // 2️⃣ Get manager's assigned properties
    const manager = await Manager.findById(user._id)
      .select("assignedProperties managedBuildings")
      .lean();

    if (!manager) {
      return res.status(404).json(ApiResponse.error("Manager not found"));
    }

    // Get unique building IDs from assignedProperties and managedBuildings
    const assignedBuildingIds = manager.assignedProperties?.map(p => p.building).filter(Boolean) || [];
    const mergedBuildingIds = [
      ...new Set([
        ...assignedBuildingIds.map(id => id.toString()),
        ...(manager.managedBuildings || []).map(id => id.toString()),
      ])
    ];

    if (!mergedBuildingIds.length) {
      return res.status(200).json(
        ApiResponse.success(
          {
            summary: {
              totalBuildings: 0,
              totalTenants: 0,
            },
            buildings: [],
          },
          "No buildings assigned"
        )
      );
    }

    // Get assigned flat IDs for each building (for filtering tenants)
    const assignedFlatsByBuilding = {};
    manager.assignedProperties?.forEach(prop => {
      if (prop.building) {
        assignedFlatsByBuilding[prop.building.toString()] = prop.flats?.map(f => f.toString()) || [];
      }
    });

    // 3️⃣ Fetch assigned buildings
    const buildings = await Building.find({ _id: { $in: mergedBuildingIds } })
      .select("_id buildingName buildingCity buildingAddress propertyDirection")
      .sort({ buildingName: 1 })
      .lean();

    if (!buildings.length) {
      return res.status(200).json(
        ApiResponse.success(
          {
            summary: {
              totalBuildings: 0,
              totalTenants: 0,
            },
            buildings: [],
          },
          "No buildings found"
        )
      );
    }

    // 4️⃣ Process each building
    const RentModel = mongoose.model("Rent");
    const buildingReports = await Promise.all(
      buildings.map(async (building) => {
        const assignedFlatIds = assignedFlatsByBuilding[building._id.toString()] || [];
        // Fetch rent-only flats
        const rentFlatIds = await Flat.find({ building: building._id, usageType: "Rent" }).select("_id").lean();
        const rentFlatIdList = rentFlatIds.map(f => f._id.toString());
        const filteredFlatIds = assignedFlatIds.filter(id => rentFlatIdList.includes(id.toString()));

        // Build assignment query - filter by assigned flats if specified
        const assignmentQuery = {
          building: building._id,
          status: "Active",
        };

        if (assignedFlatIds.length > 0) {
          assignmentQuery.flat = { $in: filteredFlatIds };
        } else {
          assignmentQuery.flat = { $in: rentFlatIdList };
        }

        // Fetch active assignments
        const activeAssignments = await Assignment.find(assignmentQuery)
          .populate({
            path: "tenant",
            select: "-refreshTokens -FcmTokens -password -__v"
          })
          .populate("owner", "fullName phone email")
          .populate("manager", "fullName phone email")
          .populate("building", "buildingName buildingCity buildingAddress propertyDirection")
          .populate("flat", "flatNumber floorLabel rent securityDeposit")
          .populate("rentHistory")
          .lean();

        const tenants = activeAssignments.map(assignment => {
          if (!assignment.tenant) return null;
          return {
            ...assignment.tenant,
            _id: assignment.tenant._id,
            owner: assignment.owner,
            manager: assignment.manager,
            building: assignment.building,
            flat: assignment.flat,
            rentHistory: assignment.rentHistory || [],
            isActiveTenant: true,
            rentAmount: assignment.rentAmount,
            leaseStart: assignment.leaseStart,
            leaseEnd: assignment.leaseEnd,
            rentDueDay: assignment.rentDueDay,
            securityDeposit: assignment.securityDeposit,
            parking: assignment.parking,
            totalMembers: assignment.totalMembers,
            petsAllowed: assignment.petsAllowed,
            foodPreference: assignment.foodPreference,
            rentStatus: assignment.rentStatus,
            conditions: assignment.conditions,
            rentIncreaseHistory: assignment.rentIncreaseHistory,
          };
        }).filter(Boolean);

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

        // Fetch latest rent for each tenant to get dueDate
        const tenantsWithDueDate = await Promise.all(
          tenants.map(async (tenant) => {
            const latestRent = await RentModel.findOne({ tenant: tenant._id })
              .sort({ createdAt: -1 })
              .select("rentDueDate paymentStatus remainingBalance")
              .lean();

            return {
              ...tenant,
              totalMembers: 1 + (tenant.familyDetails?.length || 0), // ✅ Dynamically calculate total members
              rentDueDate: latestRent?.rentDueDate || null,
              paymentStatus: latestRent?.paymentStatus || "N/A",
              remainingBalance: latestRent?.remainingBalance || 0,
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
          totalTenants: tenantsWithDueDate.length,
          tenants: tenantsWithDueDate,
        };
      })
    );

    // 5️⃣ Calculate overall summary
    const summary = {
      totalBuildings: buildingReports.length,
      totalAssignedFlats: buildingReports.reduce((sum, b) => sum + b.assignedFlatsCount, 0),
      totalTenants: buildingReports.reduce((sum, b) => sum + b.totalTenants, 0),
    };

    return res.status(200).json(
      ApiResponse.success(
        {
          summary,
          buildings: buildingReports,
        },
        "Manager buildings tenants fetched successfully"
      )
    );

  } catch (error) {
    console.error("❌ Error fetching manager buildings tenants:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch tenants", error.message));
  }
});

const getsecurityDeposit = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { buildingId } = req.params;

    // 1️⃣ Validate input
    if (!buildingId || !mongoose.Types.ObjectId.isValid(buildingId)) {
      return res
        .status(400)
        .json(ApiResponse.error("Valid buildingId is required"));
    }

    // 2️⃣ Check if building exists
    const building = await Building.findById(buildingId);
    if (!building) {
      return res.status(404).json(ApiResponse.error("Building not found"));
    }

    // 3️⃣ Role Based Access
    if (user.role === "Owner" && building.owner.toString() !== user._id.toString()) {
      return res.status(403).json(ApiResponse.error("Access denied."));
    }

    if (user.role === "Manager" && !building.managers?.some(m => m.toString() === user._id.toString())) {
      return res.status(403).json(ApiResponse.error("Access denied."));
    }

    if (!["Owner", "Manager", "Admin"].includes(user.role)) {
      return res.status(403).json(ApiResponse.error("Access denied."));
    }

    const rentFlatIds = await Flat.find({ building: buildingId, usageType: "Rent" }).select("_id").lean();
    const rentFlatIdList = rentFlatIds.map(f => f._id);

    // 4️⃣ Fetch tenants with active status in this building via Assignments
    const activeAssignments = await Assignment.find({
      building: buildingId,
      flat: { $in: rentFlatIdList },
      status: "Active",
    })
      .populate({
        path: "tenant",
        select: "-refreshTokens -FcmTokens -password -__v"
      })
      .populate("flat", "flatNumber floorLabel securityDeposit rent")
      .populate("owner", "fullName phone")
      .populate("manager", "fullName phone")
      .lean();

    const tenants = activeAssignments.map(assignment => {
      if (!assignment.tenant) return null;
      return {
        ...assignment.tenant,
        _id: assignment.tenant._id,
        owner: assignment.owner,
        manager: assignment.manager,
        building: assignment.building,
        flat: assignment.flat,
        rentHistory: assignment.rentHistory || [],
        isActiveTenant: true,
        rentAmount: assignment.rentAmount,
        leaseStart: assignment.leaseStart,
        leaseEnd: assignment.leaseEnd,
        rentDueDay: assignment.rentDueDay,
        securityDeposit: assignment.securityDeposit,
        parking: assignment.parking,
        totalMembers: assignment.totalMembers,
        petsAllowed: assignment.petsAllowed,
        foodPreference: assignment.foodPreference,
        rentStatus: assignment.rentStatus,
        conditions: assignment.conditions,
        rentIncreaseHistory: assignment.rentIncreaseHistory,
      };
    }).filter(Boolean);

    if (!tenants.length) {
      return res
        .status(200)
        .json(ApiResponse.success([], "No tenants found in this building"));
    }

    // 5️⃣ Fetch security deposit payment history for all tenants
    const tenantIds = tenants.map((t) => t._id);
    const depositPayments = await SecurityDepositPayment.find({
      tenant: { $in: tenantIds },
      building: buildingId,
    })
      .select("tenant amount paymentDate paymentMethod transactionId remarks receivedBy createdAt")
      .sort({ paymentDate: -1 })
      .lean();

    // Group payments by tenant
    const paymentsByTenant = {};
    depositPayments.forEach((payment) => {
      const tenantId = payment.tenant.toString();
      if (!paymentsByTenant[tenantId]) {
        paymentsByTenant[tenantId] = [];
      }
      paymentsByTenant[tenantId].push({
        paymentId: payment._id,
        amount: payment.amount,
        paymentDate: payment.paymentDate,
        paymentMethod: payment.paymentMethod,
        transactionId: payment.transactionId || null,
        remarks: payment.remarks || null,
        receivedBy: payment.receivedBy,
        createdAt: payment.createdAt,
      });
    });

    // 6️⃣ Prepare Security Deposit Data with Payment History
    const depositData = tenants.map((t) => ({
      tenantId: t._id,
      name: t.fullName,
      phone: t.phone,
      flatNumber: t.flat?.flatNumber || null,
      floor: t.flat?.floorLabel || null,

      totalDeposit: t.securityDeposit?.totalDeposit || 0,
      paidDeposit: t.securityDeposit?.paidDeposit || 0,
      remainingDeposit: t.securityDeposit?.remainingDeposit || 0,
      paymentStatus: t.securityDeposit?.paymentStatus || "Pending",
      paymentHistory: paymentsByTenant[t._id.toString()] || [],

      rent: t.rentAmount,
      owner: t.owner,
      manager: t.manager,
    }));

    return res
      .status(200)
      .json(
        ApiResponse.success(
          depositData,
          "Security deposit details fetched successfully"
        )
      );

  } catch (error) {
    console.error("❌ Error fetching security deposit:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch security deposit", error.message));
  }
});

/**
 * 📊 GET ALL BUILDINGS SECURITY DEPOSIT
 * Shows security deposit details for ALL buildings of an owner
 * Similar to getsecurityDeposit but for all buildings
 */
const getAllBuildingsSecurityDeposit = asyncHandler(async (req, res) => {
  try {
    const user = req.user;

    // 1️⃣ Only owners can access
    if (!user || user.role !== "Owner") {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. Only owners can view this report"));
    }

    // 2️⃣ Get all buildings of this owner
    const buildings = await Building.find({ owner: user._id })
      .select("_id buildingName buildingCity buildingAddress")
      .sort({ buildingName: 1 })
      .lean();

    if (!buildings.length) {
      return res.status(200).json(
        ApiResponse.success(
          {
            summary: {
              totalBuildings: 0,
              totalTenants: 0,
              totalDeposit: 0,
              totalPaid: 0,
              totalRemaining: 0,
            },
            buildings: [],
          },
          "No buildings found"
        )
      );
    }

    // 3️⃣ Process each building
    const buildingReports = await Promise.all(
      buildings.map(async (building) => {
        const rentFlatIds = await Flat.find({ building: building._id, usageType: "Rent" }).select("_id").lean();
        const rentFlatIdList = rentFlatIds.map(f => f._id);

        // Fetch tenants with active status in this building via Assignments
        const activeAssignments = await Assignment.find({
          building: building._id,
          flat: { $in: rentFlatIdList },
          status: "Active",
        })
          .populate({
            path: "tenant",
            select: "-refreshTokens -FcmTokens -password -__v"
          })
          .populate("flat", "flatNumber floorLabel securityDeposit rent")
          .populate("owner", "fullName phone")
          .populate("manager", "fullName phone")
          .lean();

        const tenants = activeAssignments.map(assignment => {
          if (!assignment.tenant) return null;
          return {
            ...assignment.tenant,
            _id: assignment.tenant._id,
            owner: assignment.owner,
            manager: assignment.manager,
            building: assignment.building,
            flat: assignment.flat,
            rentHistory: assignment.rentHistory || [],
            isActiveTenant: true,
            rentAmount: assignment.rentAmount,
            leaseStart: assignment.leaseStart,
            leaseEnd: assignment.leaseEnd,
            rentDueDay: assignment.rentDueDay,
            securityDeposit: assignment.securityDeposit,
            parking: assignment.parking,
            totalMembers: assignment.totalMembers,
            petsAllowed: assignment.petsAllowed,
            foodPreference: assignment.foodPreference,
            rentStatus: assignment.rentStatus,
            conditions: assignment.conditions,
            rentIncreaseHistory: assignment.rentIncreaseHistory,
          };
        }).filter(Boolean);

        if (!tenants.length) {
          return {
            buildingId: building._id,
            buildingName: building.buildingName,
            buildingCity: building.buildingCity,
            buildingAddress: building.buildingAddress,
            totalTenants: 0,
            totalDeposit: 0,
            totalPaid: 0,
            totalRemaining: 0,
            tenants: [],
          };
        }

        // Fetch security deposit payment history for all tenants in this building
        const tenantIds = tenants.map((t) => t._id);
        const depositPayments = await SecurityDepositPayment.find({
          tenant: { $in: tenantIds },
          building: building._id,
        })
          .select("tenant amount paymentDate paymentMethod transactionId remarks receivedBy createdAt")
          .sort({ paymentDate: -1 })
          .lean();

        // Group payments by tenant
        const paymentsByTenant = {};
        depositPayments.forEach((payment) => {
          const tenantId = payment.tenant.toString();
          if (!paymentsByTenant[tenantId]) {
            paymentsByTenant[tenantId] = [];
          }
          paymentsByTenant[tenantId].push({
            paymentId: payment._id,
            amount: payment.amount,
            paymentDate: payment.paymentDate,
            paymentMethod: payment.paymentMethod,
            transactionId: payment.transactionId || null,
            remarks: payment.remarks || null,
            receivedBy: payment.receivedBy,
            createdAt: payment.createdAt,
          });
        });

        // Prepare tenant deposit data
        const tenantsData = tenants.map((t) => ({
          tenantId: t._id,
          name: t.fullName,
          phone: t.phone,
          profilePhoto: t.profilePhoto || null,
          flatNumber: t.flat?.flatNumber || null,
          floor: t.flat?.floorLabel || null,
          totalDeposit: t.securityDeposit?.totalDeposit || 0,
          paidDeposit: t.securityDeposit?.paidDeposit || 0,
          remainingDeposit: t.securityDeposit?.remainingDeposit || 0,
          paymentStatus: t.securityDeposit?.paymentStatus || "Pending",
          paymentHistory: paymentsByTenant[t._id.toString()] || [],
          rent: t.rentAmount,
          owner: t.owner,
          manager: t.manager,
        }));

        // Calculate building totals
        const buildingTotalDeposit = tenantsData.reduce((sum, t) => sum + t.totalDeposit, 0);
        const buildingTotalPaid = tenantsData.reduce((sum, t) => sum + t.paidDeposit, 0);
        const buildingTotalRemaining = tenantsData.reduce((sum, t) => sum + t.remainingDeposit, 0);

        return {
          buildingId: building._id,
          buildingName: building.buildingName,
          buildingCity: building.buildingCity,
          buildingAddress: building.buildingAddress,
          totalTenants: tenantsData.length,
          totalDeposit: buildingTotalDeposit,
          totalPaid: buildingTotalPaid,
          totalRemaining: buildingTotalRemaining,
          tenants: tenantsData,
        };
      })
    );

    // 4️⃣ Calculate overall summary
    const summary = {
      totalBuildings: buildingReports.length,
      totalTenants: buildingReports.reduce((sum, b) => sum + b.totalTenants, 0),
      totalDeposit: buildingReports.reduce((sum, b) => sum + b.totalDeposit, 0),
      totalPaid: buildingReports.reduce((sum, b) => sum + b.totalPaid, 0),
      totalRemaining: buildingReports.reduce((sum, b) => sum + b.totalRemaining, 0),
    };

    return res.status(200).json(
      ApiResponse.success(
        {
          summary,
          buildings: buildingReports,
        },
        "All buildings security deposit details fetched successfully"
      )
    );

  } catch (error) {
    console.error("❌ Error fetching all buildings security deposit:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch security deposit details", error.message));
  }
});

const buildingrentdashboard = asyncHandler(async (req, res) => {
  try {
    const user = req.user;

    // 1️⃣ Only owners can access this dashboard
    if (!user || user.role !== "Owner") {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. Only owners can view this dashboard"));
    }

    // 2️⃣ Get filters from query params (default to current month/year)
    const { buildingId } = req.query;
    const currentDate = new Date();
    const requestedMonth = req.query.month || currentDate.toLocaleString('en-US', { month: 'long' });
    const requestedYear = req.query.year ? parseInt(req.query.year) : currentDate.getFullYear();

    if (buildingId && !mongoose.Types.ObjectId.isValid(buildingId)) {
      return res
        .status(400)
        .json(ApiResponse.error("Invalid buildingId. Please provide a valid ID"));
    }

    // Validate month
    const validMonths = [
      "January", "February", "March", "April", "May", "June",
      "July", "August", "September", "October", "November", "December"
    ];

    const isAllMonths = requestedMonth.toLowerCase() === "all";

    if (!isAllMonths && !validMonths.includes(requestedMonth)) {
      return res
        .status(400)
        .json(ApiResponse.error("Invalid month. Please provide a valid month name or 'All'"));
    }

    // 3️⃣ Pagination setup
    const page = req.query.page ? Math.max(1, parseInt(req.query.page, 10)) : 1;
    const limit = req.query.limit ? Math.max(1, parseInt(req.query.limit, 10)) : 10;
    const skip = (page - 1) * limit;
    const search = req.query.search ? req.query.search.trim() : "";

    const buildingFilter = { owner: user._id };
    if (buildingId) {
      buildingFilter._id = buildingId;
    }

    // Add search by building name
    if (search) {
      buildingFilter.buildingName = { $regex: search, $options: "i" };
    }

    const totalBuildingsCount = await Building.countDocuments(buildingFilter);

    const buildings = await Building.find(buildingFilter)
      .select("_id buildingName totalFlats occupiedFlats vacantFlats")
      .sort({ buildingName: 1 })
      .skip(skip)
      .limit(limit)
      .lean();

    if (!buildings.length) {
      return res
        .status(200)
        .json(ApiResponse.success(
          {
            month: requestedMonth,
            year: requestedYear,
            summary: {
              totalBuildings: 0,
              totalFlats: 0,
              totalOccupiedFlats: 0,
              totalEmptyFlats: 0,
              totalRentThisMonth: 0,
              totalPaid: 0,
              totalTenants: 0,
              totalPaidTenants: 0,
              totalNotPaidTenants: 0,
              overallCollectionPercentage: "0%",
            },
            buildings: [],
          },
          "No buildings found for this owner or page",
          {
            pagination: {
              page,
              limit,
              totalPages: 0,
              totalItems: totalBuildingsCount,
            },
          }
        ));
    }

    // 4️⃣ Process each building to get rent data
    const buildingReports = await Promise.all(
      buildings.map(async (building) => {
        // Get all flats in this building
        const flats = await Flat.find({ building: building._id, usageType: "Rent" }).lean();
        const totalFlats = flats.length;
        const occupiedFlats = flats.filter(f => !f.isAvailable).length;
        const emptyFlats = totalFlats - occupiedFlats;

        // Get rent records for this building for the specified month/year
        // Get rent records for this building for the specified month/year
        // ✅ Logic:
        // - Prepaid: Rent Month = M, Report Month = M
        // - Postpaid: Rent Month = M, Report Month = M+1

        const rentQuery = {
          building: building._id,
          owner: user._id,
          $or: [
            {
              reportYear: requestedYear,
              ...(!isAllMonths ? { reportMonth: requestedMonth } : {})
            },
            {
              reportMonth: null,
              year: requestedYear,
              ...(!isAllMonths ? { month: requestedMonth } : {})
            }
          ]
        };

        const rentRecords = await Rent.find(rentQuery)
          .populate("tenant", "conditions.paymentMode")
          .lean();

        // ✅ Only consider Active rents for financial calculations
        const activeRents = rentRecords.filter(r => r.status === "Active");

        // ✅ Get unique tenant IDs from Active rents
        // Note: rent.tenant is populated with an object, so we need to access ._id
        const uniqueTenantIds = [...new Set(activeRents.map(r => r.tenant?._id?.toString() || r.tenant?.toString()).filter(Boolean))];

        // ✅ Fetch expenses for dynamic calculation
        const FlatExpense = mongoose.model("FlatExpense");
        const buildingExpenses = await FlatExpense.find({
          building: building._id,
          tenant: { $in: uniqueTenantIds },
        }).lean();

        // ✅ Calculate dynamic expenses per rent (same logic as rent-details)
        const sortedActiveRents = [...activeRents].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));

        // Group rents by tenant
        const rentsByTenant = {};
        sortedActiveRents.forEach(rent => {
          const tid = rent.tenant?._id?.toString() || rent.tenant?.toString();
          if (tid) {
            if (!rentsByTenant[tid]) rentsByTenant[tid] = [];
            rentsByTenant[tid].push(rent);
          }
        });

        // Calculate dynamic expenses per rent
        Object.keys(rentsByTenant).forEach(tid => {
          const tenantRents = rentsByTenant[tid];
          const tenantExpenses = buildingExpenses.filter(e => e.tenant?.toString() === tid);

          tenantRents.forEach((rent, index) => {
            const rentCreatedAt = new Date(rent.createdAt);
            const nextRent = tenantRents[index + 1];
            const rentPeriodEnd = nextRent ? new Date(nextRent.createdAt) : new Date();

            const rentExpenses = tenantExpenses.filter(exp => {
              const expDate = new Date(exp.expenseDate || exp.createdAt);
              if (exp.addEveryMonth) {
                return new Date(rent.rentEndDate) >= expDate;
              }
              return expDate >= new Date(rent.rentStartDate) && expDate <= new Date(rent.rentEndDate);
            });

            const dynamicExpenses = rentExpenses.reduce((sum, exp) => sum + (exp.amount || 0), 0);
            rent.dynamicTotalPayable = (rent.baseRent || 0) + (rent.maintenanceCharges || 0) + dynamicExpenses + (rent.previousBalance || 0) - (rent.discountAmount || 0);
          });
        });

        // Calculate total rent for this month (only Active rents with dynamic expenses)
        const totalRentThisMonth = activeRents.reduce((sum, rent) => sum + (rent.dynamicTotalPayable ?? rent.totalPayable), 0);

        // Calculate total paid (only Active rents)
        const totalPaid = activeRents.reduce((sum, rent) => sum + rent.totalPaid, 0);

        // ✅ Count unique tenants who have paid (fully or partially)
        const paidTenantIds = new Set(
          activeRents
            .filter(rent => rent.paymentStatus === "Paid" || rent.paymentStatus === "Late Paid" || rent.paymentStatus === "Partially Paid")
            .map(r => r.tenant?._id?.toString() || r.tenant?.toString())
            .filter(Boolean)
        );
        const paidTenantsCount = paidTenantIds.size;

        // ✅ Count unique tenants who haven't paid
        const notPaidTenantIds = new Set(
          activeRents
            .filter(rent => rent.paymentStatus === "Pending" || rent.paymentStatus === "Overdue")
            .map(r => r.tenant?._id?.toString() || r.tenant?.toString())
            .filter(Boolean)
        );
        const notPaidTenantsCount = notPaidTenantIds.size;

        // Calculate collection percentage (capped at 100%)
        const collectionPercentage = totalRentThisMonth > 0
          ? Math.min(100, Math.round((totalPaid / totalRentThisMonth) * 100))
          : 0;

        return {
          buildingId: building._id,
          buildingName: building.buildingName,
          totalFlats,
          occupiedFlats,
          emptyFlats,
          totalRentThisMonth,
          totalPaid,
          collectionPercentage: `${collectionPercentage}%`,
          paidTenantsCount,
          notPaidTenantsCount,
          totalTenants: uniqueTenantIds.length  // ✅ Unique tenants, not rent record count
        };
      })
    );

    // 5️⃣ Filter out buildings with no rent records for the period
    const filteredBuildingReports = buildingReports.filter(b => b.totalTenants > 0);

    // 6️⃣ Calculate overall summary based on filtered buildings
    const overallSummary = {
      totalBuildings: filteredBuildingReports.length,
      totalFlats: filteredBuildingReports.reduce((sum, b) => sum + b.totalFlats, 0),
      totalOccupiedFlats: filteredBuildingReports.reduce((sum, b) => sum + b.occupiedFlats, 0),
      totalEmptyFlats: filteredBuildingReports.reduce((sum, b) => sum + b.emptyFlats, 0),
      totalRentThisMonth: filteredBuildingReports.reduce((sum, b) => sum + b.totalRentThisMonth, 0),
      totalPaid: filteredBuildingReports.reduce((sum, b) => sum + b.totalPaid, 0),
      totalTenants: filteredBuildingReports.reduce((sum, b) => sum + b.totalTenants, 0),
      totalPaidTenants: filteredBuildingReports.reduce((sum, b) => sum + b.paidTenantsCount, 0),
      totalNotPaidTenants: filteredBuildingReports.reduce((sum, b) => sum + b.notPaidTenantsCount, 0),
    };

    // Calculate overall collection percentage (capped at 100%)
    overallSummary.overallCollectionPercentage = overallSummary.totalRentThisMonth > 0
      ? `${Math.min(100, Math.round((overallSummary.totalPaid / overallSummary.totalRentThisMonth) * 100))}%`
      : "0%";

    return res
      .status(200)
      .json(ApiResponse.success(
        {
          month: requestedMonth,
          year: requestedYear,
          summary: overallSummary,
          buildings: filteredBuildingReports
        },
        filteredBuildingReports.length > 0
          ? "Building rent dashboard fetched successfully"
          : "No rent data found for the specified period",
        {
          pagination: {
            page,
            limit,
            totalPages: Math.ceil(totalBuildingsCount / limit),
            totalItems: filteredBuildingReports.length,
          },
        }
      ));

  } catch (error) {
    console.error("❌ Error fetching building rent dashboard:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch building rent dashboard", error.message));
  }
});

const rentdetails = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { buildingId } = req.params;
    const {
      month: monthQuery,
      year: yearQuery,
      paymentStatus,
    } = req.query;

    if (!buildingId || !mongoose.Types.ObjectId.isValid(buildingId)) {
      return res
        .status(400)
        .json(ApiResponse.error("Valid buildingId is required"));
    }

    const building = await Building.findById(buildingId)
      .select("_id buildingName owner manager")
      .lean();

    if (!building) {
      return res.status(404).json(ApiResponse.error("Building not found"));
    }

    const allowedRoles = ["Owner", "Manager", "Admin"];
    if (!user || !allowedRoles.includes(user.role)) {
      return res.status(403).json(ApiResponse.error("Access denied"));
    }

    if (
      user.role === "Owner" &&
      building.owner?.toString() !== user._id.toString()
    ) {
      return res.status(403).json(ApiResponse.error("Access denied"));
    }

    if (
      user.role === "Manager" &&
      !building.managers?.some(m => m.toString() === user._id.toString())
    ) {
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
      return res
        .status(400)
        .json(ApiResponse.error("Invalid month. Please provide a valid month name"));
    }

    if (Number.isNaN(requestedYear)) {
      return res.status(400).json(ApiResponse.error("Invalid year value"));
    }

    const allowedStatuses = ["Pending", "Partially Paid", "Paid", "Late Paid", "Overdue"];
    if (paymentStatus && !allowedStatuses.includes(paymentStatus)) {
      return res
        .status(400)
        .json(ApiResponse.error("Invalid paymentStatus value"));
    }

    const page = req.query.page ? Math.max(1, parseInt(req.query.page, 10)) : 1;
    const limit = req.query.limit ? Math.max(1, parseInt(req.query.limit, 10)) : 10;
    const skip = (page - 1) * limit;

    // ✅ Logic:
    // - Prepaid: Rent Month = M, Report Month = M
    // - Postpaid: Rent Month = M, Report Month = M+1

    const rentFlatIds = await Flat.find({ building: building._id, usageType: "Rent" }).select("_id").lean();
    const rentFlatIdList = rentFlatIds.map(f => f._id);

    const rentQuery = {
      building: building._id,
      flat: { $in: rentFlatIdList },
      $or: [
        {
          reportYear: requestedYear,
          ...(requestedMonth !== "All" ? { reportMonth: requestedMonth } : {})
        },
        {
          reportMonth: null,
          year: requestedYear,
          ...(requestedMonth !== "All" ? { month: requestedMonth } : {})
        }
      ]
    };
    if (paymentStatus) rentQuery.paymentStatus = paymentStatus;
    if (user.role === "Owner") rentQuery.owner = user._id;
    // if (user.role === "Manager") rentQuery.manager = user._id; // logic handled in separate API usually, but if reused:

    // 1️⃣ Get Total Count (for pagination info)
    const totalRentRecords = await Rent.countDocuments(rentQuery);

    // 2️⃣ Fetch ONLY the requested page, properly populated
    const rentRecords = await Rent.find(rentQuery)
      .populate("tenant", "fullName profilePhoto rehotraID phone securityDeposit conditions.paymentMode")
      .populate("flat", "flatNumber floorLabel securityDeposit")
      .populate("owner", "fullName rehotraID")
      .populate("manager", "fullName rehotraID")
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean();

    const ownerPromise = Owner.findById(building.owner)
      .select("fullName rehotraID")
      .lean();
    // Fetch first manager for backward compatibility (API response unchanged)
    const managerPromise = building.managers?.length > 0
      ? Manager.findOne({ _id: { $in: building.managers } }).select("fullName rehotraID").lean()
      : null;

    const [ownerInfo, managerInfo] = await Promise.all([
      ownerPromise,
      managerPromise,
    ]);

    const buildingInfo = {
      id: building._id,
      name: building.buildingName,
      ownerName: ownerInfo?.fullName || null,
      ownerRehotraId: ownerInfo?.rehotraID || null,
      managerName: managerInfo?.fullName || null,
      managerRehotraId: managerInfo?.rehotraID || null,
    };

    // Get all tenant IDs to fetch their security deposit payment history
    const tenantIds = rentRecords.map(r => r.tenant?._id).filter(Boolean);

    // Fetch security deposit payment history for all tenants (include createdAt for filtering)
    const depositPayments = await SecurityDepositPayment.find({
      tenant: { $in: tenantIds },
      building: building._id,
    })
      .select("tenant amount paymentDate paymentMethod transactionId remarks receivedBy createdAt")
      .sort({ paymentDate: -1 })
      .lean();

    // ✅ Fetch rent payments for adding paymentDetails to each rent
    const Payment = mongoose.model("Payment");
    const rentPayments = await Payment.find({
      building: building._id,
      rent: { $in: rentRecords.map(r => r._id) },
    })
      .select("rent amount paymentDate paymentMethod transactionId remarks receivedBy createdAt")
      .sort({ paymentDate: -1 })
      .lean();

    // Group rent payments by rent ID
    const paymentsByRentId = {};
    rentPayments.forEach(payment => {
      const rentId = payment.rent?.toString();
      if (rentId) {
        if (!paymentsByRentId[rentId]) paymentsByRentId[rentId] = [];
        paymentsByRentId[rentId].push({
          paymentId: payment._id,
          amount: payment.amount,
          paymentDate: payment.paymentDate,
          paymentMethod: payment.paymentMethod,
          transactionId: payment.transactionId || null,
          remarks: payment.remarks || null,
          receivedBy: payment.receivedBy,
          createdAt: payment.createdAt,
        });
      }
    });

    // Group payments by tenant
    // Group deposit payments by tenant (include createdAt for filtering by rent period)
    const paymentsByTenant = {};
    depositPayments.forEach(payment => {
      const tenantId = payment.tenant.toString();
      if (!paymentsByTenant[tenantId]) {
        paymentsByTenant[tenantId] = [];
      }
      paymentsByTenant[tenantId].push({
        paymentId: payment._id,
        amount: payment.amount,
        paymentDate: payment.paymentDate,
        paymentMethod: payment.paymentMethod,
        transactionId: payment.transactionId || null,
        remarks: payment.remarks || null,
        receivedBy: payment.receivedBy,
        createdAt: payment.createdAt,  // ✅ Include for filtering
      });
    });

    // ✅ Fetch expenses for dynamic calculation (similar to tenant report)
    const FlatExpense = mongoose.model("FlatExpense");
    const allExpenses = await FlatExpense.find({
      building: building._id,
      tenant: { $in: tenantIds },
    }).lean();

    // ✅ Sort rent records by createdAt to calculate dynamic expenses per rent period
    const sortedRents = [...rentRecords].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));

    // Group rents by tenant for expense period calculation
    const rentsByTenant = {};
    sortedRents.forEach(rent => {
      const tid = rent.tenant?._id?.toString();
      if (tid) {
        if (!rentsByTenant[tid]) rentsByTenant[tid] = [];
        rentsByTenant[tid].push(rent);
      }
    });

    // Calculate dynamic expenses per rent
    Object.keys(rentsByTenant).forEach(tid => {
      const tenantRents = rentsByTenant[tid];
      const tenantExpenses = allExpenses.filter(e => e.tenant?.toString() === tid);

      tenantRents.forEach((rent, index) => {
        const rentCreatedAt = new Date(rent.createdAt);
        const nextRent = tenantRents[index + 1];
        const rentPeriodEnd = nextRent ? new Date(nextRent.createdAt) : new Date();

        // Filter expenses created during this rent's period
        const rentExpenses = tenantExpenses.filter(exp => {
          const expDate = new Date(exp.expenseDate || exp.createdAt);
          if (exp.addEveryMonth) {
            return new Date(rent.rentEndDate) >= expDate;
          }
          return expDate >= new Date(rent.rentStartDate) && expDate <= new Date(rent.rentEndDate);
        });

        // Calculate dynamic expense total
        const dynamicExpenses = rentExpenses.reduce((sum, exp) => sum + (exp.amount || 0), 0);

        // Update rent with dynamic values
        rent.dynamicExpenses = dynamicExpenses;
        rent.dynamicTotalPayable = (rent.baseRent || 0) + (rent.maintenanceCharges || 0) + dynamicExpenses + (rent.previousBalance || 0) - (rent.discountAmount || 0);
        rent.dynamicRemainingBalance = rent.dynamicTotalPayable - (rent.totalPaid || 0);
        rent.hasPayments = Array.isArray(rent.payments) && rent.payments.length > 0;
        rent.hasExpenses = rentExpenses.length > 0;
        rent.expenseDetails = rentExpenses.map(exp => ({
          expenseId: exp._id,
          serviceType: exp.serviceType,
          amount: exp.amount,
          expenseDate: exp.expenseDate,
          createdAt: exp.createdAt,
          remark: exp.remark || ""
        }));
      });
    });

    const rentDetails = rentRecords.map((rent) => {
      const tenantId = rent.tenant?._id?.toString();
      const rentCreatedAt = new Date(rent.createdAt);

      // ✅ Get rent payments for this specific rent
      const rentId = rent._id?.toString();
      const rentPaymentHistory = paymentsByRentId[rentId] || [];

      // ✅ Find the next rent for this tenant (if any) to determine upper bound
      const tenantRents = rentsByTenant[tenantId] || [];
      const currentRentIndex = tenantRents.findIndex(r => r._id?.toString() === rentId);
      const nextRent = currentRentIndex >= 0 ? tenantRents[currentRentIndex + 1] : null;
      const rentPeriodEnd = nextRent ? new Date(nextRent.createdAt) : null;

      // ✅ Filter security deposit history to show payments made during THIS rent's period
      // For Active rent (no nextRent): show payments >= rentCreatedAt
      // For Cancelled rent (has nextRent): show payments >= rentCreatedAt AND < nextRentCreatedAt
      const allDepositHistory = paymentsByTenant[tenantId] || [];
      const history = allDepositHistory.filter(payment => {
        const paymentCreatedAt = new Date(payment.createdAt);
        if (rentPeriodEnd) {
          // Cancelled rent - filter to payments made DURING this rent's period only
          return paymentCreatedAt >= rentCreatedAt && paymentCreatedAt < rentPeriodEnd;
        }
        // Active rent - show all payments made after this rent was created
        return paymentCreatedAt >= rentCreatedAt;
      });

      const depositStatus = rent.tenant?.securityDeposit?.paymentStatus || "Pending";

      // Latest payment date (most recent payment for THIS assignment)
      const latestPaymentDate = history.length > 0 ? history[0].paymentDate : null;

      // Final paid date (when deposit status is "Paid")
      let finalPaidDate = null;
      if (depositStatus === "Paid" && history.length > 0) {
        finalPaidDate = history[0].paymentDate;
      }

      // ✅ Calculate deposit paid for THIS assignment only
      const depositPaidThisAssignment = history.reduce((sum, p) => sum + (p.amount || 0), 0);

      return {
        rentId: rent._id,
        tenantId: rent.tenant?._id,
        tenantName: rent.tenant?.fullName || "Unknown Tenant",
        tenantRehotraId: rent.tenant?.rehotraID || null,
        tenantProfilePhoto: rent.tenant?.profilePhoto || null,
        ownerName: rent.owner?.fullName || ownerInfo?.fullName || null,
        ownerRehotraId: rent.owner?.rehotraID || ownerInfo?.rehotraID || null,
        managerName: rent.manager?.fullName || managerInfo?.fullName || null,
        managerRehotraId: rent.manager?.rehotraID || managerInfo?.rehotraID || null,
        flatNumber: rent.flat?.flatNumber || null,
        baseRent: rent.baseRent,
        maintenanceCharges: rent.maintenanceCharges || 0,
        // ✅ Use dynamic expense calculation
        expenses: rent.dynamicExpenses ?? rent.expenses ?? 0,
        discountAmount: rent.discountAmount || 0,
        previousBalance: rent.previousBalance || 0, // ✅ Expose previous balance
        totalAmount: rent.dynamicTotalPayable ?? rent.totalPayable,
        totalPaid: rent.totalPaid,
        remainingAmount: rent.dynamicRemainingBalance ?? rent.remainingBalance,
        paymentStatus: rent.paymentStatus,
        status: rent.status,  // ✅ Active or Cancelled
        paidDate: rent.lastPaymentDate,
        finalDate: rent.rentDueDate || rent.rentEndDate || null,
        // ✅ New fields for consistency with tenant report
        hasPayments: rent.hasPayments ?? false,
        hasExpenses: rent.hasExpenses ?? false,
        expenseDetails: rent.expenseDetails ?? [],
        // ✅ Add rent payment details
        paymentDetails: rentPaymentHistory,
        // Security Deposit (Advance) Details with History (filtered by assignment period)
        securityDeposit: {
          totalDeposit: rent.tenant?.securityDeposit?.totalDeposit || rent.flat?.securityDeposit || 0,
          paidDeposit: depositPaidThisAssignment,  // ✅ Only count deposits for this assignment
          remainingDeposit: (rent.tenant?.securityDeposit?.totalDeposit || rent.flat?.securityDeposit || 0) - depositPaidThisAssignment,
          depositStatus: depositStatus,
          latestSecurityDepositPaymentDate: latestPaymentDate,
          finalSecurityDepositPaidDate: finalPaidDate,
          // Payment History (filtered to this assignment only)
          paymentHistory: history,
        },
      };
    });

    // ✅ Fetch all active tenants in this building via Assignments (independent of rent records)
    const activeAssignmentsForDeposit = await Assignment.find({
      building: building._id,
      flat: { $in: rentFlatIdList },
      status: "Active",
    })
      .populate({
        path: "tenant",
        select: "-refreshTokens -FcmTokens -password -__v"
      })
      .populate("flat", "flatNumber floorLabel securityDeposit rent")
      .populate("owner", "fullName phone")
      .populate("manager", "fullName phone")
      .lean();

    const allTenants = activeAssignmentsForDeposit.map(assignment => {
      if (!assignment.tenant) return null;
      return {
        ...assignment.tenant,
        _id: assignment.tenant._id,
        owner: assignment.owner,
        manager: assignment.manager,
        building: assignment.building || building._id,
        flat: assignment.flat,
        isActiveTenant: true,
        rentAmount: assignment.rentAmount,
        leaseStart: assignment.leaseStart,
        leaseEnd: assignment.leaseEnd,
        rentDueDay: assignment.rentDueDay,
        securityDeposit: assignment.securityDeposit,
        parking: assignment.parking,
        totalMembers: assignment.totalMembers,
        petsAllowed: assignment.petsAllowed,
        foodPreference: assignment.foodPreference,
        rentStatus: assignment.rentStatus,
        conditions: assignment.conditions,
        rentIncreaseHistory: assignment.rentIncreaseHistory,
      };
    }).filter(Boolean);

    // Fetch all security deposit payments for all tenants in this building
    const allTenantIds = allTenants.map((t) => t._id);
    const allDepositPayments = await SecurityDepositPayment.find({
      tenant: { $in: allTenantIds },
      building: building._id,
    })
      .select("tenant amount paymentDate paymentMethod transactionId remarks receivedBy createdAt")
      .sort({ paymentDate: -1 })
      .lean();

    // Group all payments by tenant
    const allPaymentsByTenant = {};
    allDepositPayments.forEach((payment) => {
      const tid = payment.tenant.toString();
      if (!allPaymentsByTenant[tid]) {
        allPaymentsByTenant[tid] = [];
      }
      allPaymentsByTenant[tid].push({
        paymentId: payment._id,
        amount: payment.amount,
        paymentDate: payment.paymentDate,
        paymentMethod: payment.paymentMethod,
        transactionId: payment.transactionId || null,
        remarks: payment.remarks || null,
        receivedBy: payment.receivedBy,
        createdAt: payment.createdAt,
      });
    });

    // Prepare security deposit details for all tenants
    // ✅ For each tenant, show ONLY CURRENT assignment payments (previous shown in previousAssignments)
    const securityDepositDetails = allTenants.map((t) => {
      const tenantId = t._id.toString();
      const payments = allPaymentsByTenant[tenantId] || [];

      // Get rent records for this tenant to determine which assignment each payment belongs to
      const tenantRents = rentsByTenant[tenantId] || [];

      // Find the current (Active) rent for this tenant
      const currentRent = tenantRents.find(r => r.status === "Active");
      const currentRentCreatedAt = currentRent ? new Date(currentRent.createdAt) : null;

      // ✅ Filter to only CURRENT assignment payments
      const currentPayments = payments.filter(payment => {
        if (!currentRentCreatedAt) return true; // If no current rent, show all
        const paymentCreatedAt = new Date(payment.createdAt);
        return paymentCreatedAt >= currentRentCreatedAt;
      });

      return {
        tenantId: t._id,
        name: t.fullName,
        phone: t.phone,
        profilePhoto: t.profilePhoto || null,
        flatNumber: t.flat?.flatNumber || null,
        floor: t.flat?.floorLabel || null,
        totalDeposit: t.securityDeposit?.totalDeposit || 0,
        paidDeposit: t.securityDeposit?.paidDeposit || 0,
        remainingDeposit: t.securityDeposit?.remainingDeposit || 0,
        paymentStatus: t.securityDeposit?.paymentStatus || "Pending",
        paymentHistory: currentPayments,  // ✅ Only current assignment payments
        rent: t.rentAmount,
        owner: t.owner,
        manager: t.manager,
      };
    });

    // Calculate security deposit summary
    const depositSummary = {
      totalTenants: securityDepositDetails.length,
      totalDeposit: securityDepositDetails.reduce((sum, t) => sum + t.totalDeposit, 0),
      totalPaid: securityDepositDetails.reduce((sum, t) => sum + t.paidDeposit, 0),
      totalRemaining: securityDepositDetails.reduce((sum, t) => sum + t.remainingDeposit, 0),
    };

    // ✅ Create previousAssignments from Cancelled rent records
    // This shows historical tenant assignments for the building
    const cancelledRents = rentRecords.filter(r => r.status === "Cancelled");
    const previousAssignments = cancelledRents.map(rent => {
      const tenantId = rent.tenant?._id?.toString();
      const rentId = rent._id?.toString();

      // Get deposit payments for this assignment period
      const allTenantDeposits = paymentsByTenant[tenantId] || [];
      const rentCreatedAt = new Date(rent.createdAt);
      const nextRent = rentsByTenant[tenantId]?.find(r =>
        new Date(r.createdAt) > rentCreatedAt && r._id?.toString() !== rentId
      );
      const rentPeriodEnd = nextRent ? new Date(nextRent.createdAt) : null;

      const assignmentDeposits = allTenantDeposits.filter(p => {
        const pCreatedAt = new Date(p.createdAt);
        if (rentPeriodEnd) {
          return pCreatedAt >= rentCreatedAt && pCreatedAt < rentPeriodEnd;
        }
        return pCreatedAt >= rentCreatedAt;
      });

      const depositPaid = assignmentDeposits.reduce((sum, p) => sum + (p.amount || 0), 0);

      return {
        assignmentId: rent._id,
        tenantId: rent.tenant?._id,
        tenantName: rent.tenant?.fullName || "Unknown",
        tenantRehotraId: rent.tenant?.rehotraID || null,
        tenantProfilePhoto: rent.tenant?.profilePhoto || null,
        flatNumber: rent.flat?.flatNumber || null,
        month: rent.month,
        year: rent.year,
        status: rent.status,
        assignedDate: rent.createdAt,
        cancelledDate: nextRent?.createdAt || null,
        securityDeposit: {
          totalDeposit: rent.tenant?.securityDeposit?.totalDeposit || rent.flat?.securityDeposit || 0,
          paidDuringAssignment: depositPaid,
          paymentHistory: assignmentDeposits,
        },
      };
    });

    return res
      .status(200)
      .json(
        ApiResponse.success(
          {
            building: buildingInfo,
            month: requestedMonth,
            year: requestedYear,
            rentDetails,
            // ✅ Security Deposit Details (independent of rent records)
            securityDeposit: {
              summary: depositSummary,
              details: securityDepositDetails,
              // ✅ NEW: Previous/Cancelled assignments for this building
              previousAssignments: previousAssignments.length > 0 ? previousAssignments : null,
            },
          },
          "Rent details fetched successfully",
          {
            pagination: {
              page,
              limit,
              totalPages: Math.ceil(totalRentRecords / limit),
              totalItems: totalRentRecords,
            },
          }
        )
      );
  } catch (error) {
    console.error("❌ Error fetching rent details:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch rent details", error.message));
  }
});

/**
 * 📊 ALL BUILDINGS RENT DETAILS
 * Shows rent details for ALL buildings of an owner (not just one particular building)
 * Combines buildingrentdashboard summary with individual building rent details
 */
const allBuildingsRentDetails = asyncHandler(async (req, res) => {
  try {
    const user = req.user;

    // 1️⃣ Only owners can access
    if (!user || user.role !== "Owner") {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. Only owners can view this report"));
    }

    const {
      month: monthQuery,
      year: yearQuery,
      paymentStatus,
    } = req.query;

    const currentDate = new Date();
    const requestedMonth = monthQuery || currentDate.toLocaleString("en-US", { month: "long" });
    const requestedYear = yearQuery ? parseInt(yearQuery, 10) : currentDate.getFullYear();

    // Validate month
    const validMonths = [
      "January", "February", "March", "April", "May", "June",
      "July", "August", "September", "October", "November", "December", "All"
    ];

    if (!validMonths.includes(requestedMonth)) {
      return res
        .status(400)
        .json(ApiResponse.error("Invalid month. Please provide a valid month name or 'All'"));
    }

    const isAllMonths = requestedMonth === "All";

    // Validate payment status
    const allowedStatuses = ["Pending", "Partially Paid", "Paid", "Late Paid", "Overdue"];
    if (paymentStatus && !allowedStatuses.includes(paymentStatus)) {
      return res
        .status(400)
        .json(ApiResponse.error("Invalid paymentStatus value"));
    }

    // 2️⃣ Get all buildings of this owner
    const buildings = await Building.find({ owner: user._id })
      .select("_id buildingName buildingCity buildingAddress propertyDirection")
      .sort({ buildingName: 1 })
      .lean();

    if (!buildings.length) {
      return res.status(200).json(
        ApiResponse.success(
          {
            month: requestedMonth,
            year: requestedYear,
            summary: {
              totalBuildings: 0,
              totalRentThisMonth: 0,
              totalPaid: 0,
              totalPending: 0,
              collectionPercentage: "0%",
              totalTenants: 0,
            },
            buildings: []
          },
          "No buildings found"
        )
      );
    }

    // 3️⃣ Process each building with rent details
    const buildingReports = await Promise.all(
      buildings.map(async (building) => {
        // Build rent query
        // ✅ Logic:
        // - Prepaid: Rent Month = M, Report Month = M
        // - Postpaid: Rent Month = M, Report Month = M+1

        const rentFlatIds = await Flat.find({ building: building._id, usageType: "Rent" }).select("_id").lean();
        const rentFlatIdList = rentFlatIds.map(f => f._id);

        const rentQuery = {
          building: building._id,
          flat: { $in: rentFlatIdList },
          owner: user._id,
          $or: [
            {
              reportYear: requestedYear,
              ...(!isAllMonths ? { reportMonth: requestedMonth } : {})
            },
            {
              reportMonth: null,
              year: requestedYear,
              ...(!isAllMonths ? { month: requestedMonth } : {})
            }
          ]
        };
        if (paymentStatus) rentQuery.paymentStatus = paymentStatus;

        const rentRecords = await Rent.find(rentQuery)
          .populate("tenant", "fullName profilePhoto rehotraID phone securityDeposit conditions.paymentMode")
          .populate("flat", "flatNumber floorLabel flatType rent securityDeposit")
          .populate("owner", "fullName rehotraID")
          .populate("manager", "fullName rehotraID")
          .sort({ createdAt: -1 })
          .lean();

        // Get owner info for this building
        const buildingOwner = await Owner.findById(building.owner || user._id)
          .select("fullName rehotraID")
          .lean();

        // Get manager info for this building (first manager if multiple)
        let buildingManager = null;
        if (building.managers?.length > 0) {
          buildingManager = await Manager.findOne({ _id: { $in: building.managers } })
            .select("fullName rehotraID")
            .lean();
        }

        // Get tenant IDs for security deposit payment history
        const tenantIds = rentRecords.map(r => r.tenant?._id).filter(Boolean);

        // Fetch security deposit payment history for all tenants (include createdAt for filtering)
        const depositPayments = await SecurityDepositPayment.find({
          tenant: { $in: tenantIds },
          building: building._id,
        })
          .select("tenant amount paymentDate paymentMethod transactionId remarks receivedBy createdAt")
          .sort({ paymentDate: -1 })
          .lean();

        // ✅ Fetch rent payments for adding paymentDetails to each rent
        const Payment = mongoose.model("Payment");
        const rentPayments = await Payment.find({
          building: building._id,
          rent: { $in: rentRecords.map(r => r._id) },
        })
          .select("rent amount paymentDate paymentMethod transactionId remarks receivedBy createdAt")
          .sort({ paymentDate: -1 })
          .lean();

        // Group rent payments by rent ID
        const paymentsByRentId = {};
        rentPayments.forEach(payment => {
          const rentId = payment.rent?.toString();
          if (rentId) {
            if (!paymentsByRentId[rentId]) paymentsByRentId[rentId] = [];
            paymentsByRentId[rentId].push({
              paymentId: payment._id,
              amount: payment.amount,
              paymentDate: payment.paymentDate,
              paymentMethod: payment.paymentMethod,
              transactionId: payment.transactionId || null,
              remarks: payment.remarks || null,
              receivedBy: payment.receivedBy,
              createdAt: payment.createdAt,
            });
          }
        });

        // Group deposit payments by tenant (include createdAt for filtering)
        const paymentsByTenant = {};
        depositPayments.forEach(payment => {
          const tenantId = payment.tenant.toString();
          if (!paymentsByTenant[tenantId]) {
            paymentsByTenant[tenantId] = [];
          }
          paymentsByTenant[tenantId].push({
            paymentId: payment._id,
            amount: payment.amount,
            paymentDate: payment.paymentDate,
            paymentMethod: payment.paymentMethod,
            transactionId: payment.transactionId || null,
            remarks: payment.remarks || null,
            receivedBy: payment.receivedBy,
            createdAt: payment.createdAt,
          });
        });

        // ✅ Fetch expenses for dynamic calculation
        const FlatExpense = mongoose.model("FlatExpense");
        const allExpenses = await FlatExpense.find({
          building: building._id,
          tenant: { $in: tenantIds },
        }).lean();

        // ✅ Sort rent records by createdAt for dynamic expense calculation
        const sortedRents = [...rentRecords].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));

        // Group rents by tenant for expense period calculation
        const rentsByTenant = {};
        sortedRents.forEach(rent => {
          const tid = rent.tenant?._id?.toString();
          if (tid) {
            if (!rentsByTenant[tid]) rentsByTenant[tid] = [];
            rentsByTenant[tid].push(rent);
          }
        });

        // Calculate dynamic expenses per rent
        Object.keys(rentsByTenant).forEach(tid => {
          const tenantRents = rentsByTenant[tid];
          const tenantExpenses = allExpenses.filter(e => e.tenant?.toString() === tid);

          tenantRents.forEach((rent, index) => {
            const rentCreatedAt = new Date(rent.createdAt);
            const nextRent = tenantRents[index + 1];
            const rentPeriodEnd = nextRent ? new Date(nextRent.createdAt) : new Date();

            // Filter expenses created during this rent's period
            const rentExpenses = tenantExpenses.filter(exp => {
              const expDate = new Date(exp.expenseDate || exp.createdAt);
              if (exp.addEveryMonth) {
                return new Date(rent.rentEndDate) >= expDate;
              }
              return expDate >= new Date(rent.rentStartDate) && expDate <= new Date(rent.rentEndDate);
            });

            // Calculate dynamic expense total
            const dynamicExpenses = rentExpenses.reduce((sum, exp) => sum + (exp.amount || 0), 0);

            // Update rent with dynamic values
            rent.dynamicExpenses = dynamicExpenses;
            rent.dynamicTotalPayable = (rent.baseRent || 0) + (rent.maintenanceCharges || 0) + dynamicExpenses + (rent.previousBalance || 0) - (rent.discountAmount || 0);
            rent.dynamicRemainingBalance = rent.dynamicTotalPayable - (rent.totalPaid || 0);
            rent.hasPayments = Array.isArray(rent.payments) && rent.payments.length > 0;
            rent.hasExpenses = rentExpenses.length > 0;
            rent.expenseDetails = rentExpenses.map(exp => ({
              expenseId: exp._id,
              serviceType: exp.serviceType,
              amount: exp.amount,
              expenseDate: exp.expenseDate,
              createdAt: exp.createdAt,
              remark: exp.remark || ""
            }));
          });
        });

        // ✅ Only consider Active rents for financial calculations
        const activeRents = rentRecords.filter(r => r.status === "Active");

        // ✅ Get unique tenant IDs from Active rents
        const uniqueTenantIds = [...new Set(activeRents.map(r => r.tenant?._id?.toString()).filter(Boolean))];

        // Calculate building totals using dynamic values (only Active rents)
        const totalRentThisMonth = activeRents.reduce((sum, rent) => sum + (rent.dynamicTotalPayable ?? rent.totalPayable ?? 0), 0);
        const totalPaid = activeRents.reduce((sum, rent) => sum + (rent.totalPaid || 0), 0);
        const totalPending = totalRentThisMonth - totalPaid;

        // ✅ Count unique tenants by payment status
        const paidTenantIds = new Set(
          activeRents.filter(r => r.paymentStatus === "Paid" || r.paymentStatus === "Late Paid").map(r => r.tenant?._id?.toString()).filter(Boolean)
        );
        const partialTenantIds = new Set(
          activeRents.filter(r => r.paymentStatus === "Partially Paid").map(r => r.tenant?._id?.toString()).filter(Boolean)
        );
        const pendingTenantIds = new Set(
          activeRents.filter(r => r.paymentStatus === "Pending" || r.paymentStatus === "Overdue").map(r => r.tenant?._id?.toString()).filter(Boolean)
        );

        const paidCount = paidTenantIds.size;
        const partialCount = partialTenantIds.size;
        const pendingCount = pendingTenantIds.size;

        const collectionPercentage = totalRentThisMonth > 0
          ? Math.min(100, Math.round((totalPaid / totalRentThisMonth) * 100))
          : 0;

        // Format rent details for each tenant (matching rentdetails API format with dynamic values)
        const rentDetails = rentRecords.map((rent) => {
          const tenantId = rent.tenant?._id?.toString();
          const rentId = rent._id?.toString();
          const rentCreatedAt = new Date(rent.createdAt);

          // Get rent payments for this specific rent
          const rentPaymentHistory = paymentsByRentId[rentId] || [];

          // Filter security deposit by assignment period
          const tenantRents = rentsByTenant[tenantId] || [];
          const currentRentIndex = tenantRents.findIndex(r => r._id?.toString() === rentId);
          const nextRent = currentRentIndex >= 0 ? tenantRents[currentRentIndex + 1] : null;
          const rentPeriodEnd = nextRent ? new Date(nextRent.createdAt) : null;

          const allDepositHistory = paymentsByTenant[tenantId] || [];
          const history = allDepositHistory.filter(payment => {
            const paymentCreatedAt = new Date(payment.createdAt);
            if (rentPeriodEnd) {
              return paymentCreatedAt >= rentCreatedAt && paymentCreatedAt < rentPeriodEnd;
            }
            return paymentCreatedAt >= rentCreatedAt;
          });

          const depositStatus = rent.tenant?.securityDeposit?.paymentStatus || "Pending";
          const latestPaymentDate = history.length > 0 ? history[0].paymentDate : null;
          let finalPaidDate = null;
          if (depositStatus === "Paid" && history.length > 0) {
            finalPaidDate = history[0].paymentDate;
          }
          const depositPaidThisAssignment = history.reduce((sum, p) => sum + (p.amount || 0), 0);

          return {
            rentId: rent._id,
            tenantId: rent.tenant?._id,
            tenantName: rent.tenant?.fullName || "Unknown Tenant",
            tenantRehotraId: rent.tenant?.rehotraID || null,
            tenantProfilePhoto: rent.tenant?.profilePhoto || null,
            ownerName: rent.owner?.fullName || buildingOwner?.fullName || null,
            ownerRehotraId: rent.owner?.rehotraID || buildingOwner?.rehotraID || null,
            managerName: rent.manager?.fullName || buildingManager?.fullName || null,
            managerRehotraId: rent.manager?.rehotraID || buildingManager?.rehotraID || null,
            flatNumber: rent.flat?.flatNumber || null,
            floorLabel: rent.flat?.floorLabel || null,
            flatType: rent.flat?.flatType || null,
            baseRent: rent.baseRent || rent.rentAmount || 0,
            maintenanceCharges: rent.maintenanceCharges || 0,
            expenses: rent.dynamicExpenses ?? rent.expenses ?? 0,
            discountAmount: rent.discountAmount || 0,
            previousBalance: rent.previousBalance || 0,
            totalAmount: rent.dynamicTotalPayable ?? rent.totalPayable ?? 0,
            totalPaid: rent.totalPaid || 0,
            remainingAmount: rent.dynamicRemainingBalance ?? rent.remainingBalance ?? 0,
            carryForwardBalance: Math.max(0, (rent.totalPaid || 0) - (rent.dynamicTotalPayable ?? rent.totalPayable ?? 0)),
            paymentStatus: rent.paymentStatus,
            status: rent.status,  // ✅ Active or Cancelled
            paidDate: rent.lastPaymentDate || null,
            finalDate: rent.rentDueDate || rent.rentEndDate || null,
            hasPayments: rent.hasPayments ?? false,
            hasExpenses: rent.hasExpenses ?? false,
            expenseDetails: rent.expenseDetails ?? [],
            paymentDetails: rentPaymentHistory,
            // Security Deposit with Payment History (filtered by assignment)
            securityDeposit: {
              totalDeposit: rent.tenant?.securityDeposit?.totalDeposit || rent.flat?.securityDeposit || 0,
              paidDeposit: depositPaidThisAssignment,
              remainingDeposit: (rent.tenant?.securityDeposit?.totalDeposit || rent.flat?.securityDeposit || 0) - depositPaidThisAssignment,
              depositStatus: depositStatus,
              latestSecurityDepositPaymentDate: latestPaymentDate,
              finalSecurityDepositPaidDate: finalPaidDate,
              paymentHistory: history,
            },
          };
        });

        return {
          buildingId: building._id,
          buildingName: building.buildingName,
          buildingCity: building.buildingCity || null,
          buildingAddress: building.buildingAddress || null,
          summary: {
            totalTenants: uniqueTenantIds.length,  // ✅ Unique tenants from Active rents
            paidCount,
            partialCount,
            pendingCount,
            totalRentThisMonth,
            totalPaid,
            totalPending,
            collectionPercentage: `${collectionPercentage}%`,
          },
          rentDetails,
        };
      })
    );

    // 4️⃣ Fetch security deposit details for each building (independent of rent records)
    const buildingReportsWithDeposit = await Promise.all(
      buildingReports.map(async (buildingReport) => {
        const rentFlatIds = await Flat.find({ building: buildingReport.buildingId, usageType: "Rent" }).select("_id").lean();
        const rentFlatIdList = rentFlatIds.map(f => f._id);

        // Fetch all active tenants in this building via Assignments
        const activeAssignmentsForDeposit = await Assignment.find({
          building: buildingReport.buildingId,
          flat: { $in: rentFlatIdList },
          status: "Active",
        })
          .populate({
            path: "tenant",
            select: "-refreshTokens -FcmTokens -password -__v"
          })
          .populate("flat", "flatNumber floorLabel securityDeposit rent")
          .populate("owner", "fullName phone")
          .populate("manager", "fullName phone")
          .lean();

        const allTenants = activeAssignmentsForDeposit.map(assignment => {
          if (!assignment.tenant) return null;
          return {
            ...assignment.tenant,
            _id: assignment.tenant._id,
            owner: assignment.owner,
            manager: assignment.manager,
            building: assignment.building || buildingReport.buildingId,
            flat: assignment.flat,
            isActiveTenant: true,
            rentAmount: assignment.rentAmount,
            leaseStart: assignment.leaseStart,
            leaseEnd: assignment.leaseEnd,
            rentDueDay: assignment.rentDueDay,
            securityDeposit: assignment.securityDeposit,
            parking: assignment.parking,
            totalMembers: assignment.totalMembers,
            petsAllowed: assignment.petsAllowed,
            foodPreference: assignment.foodPreference,
            rentStatus: assignment.rentStatus,
            conditions: assignment.conditions,
            rentIncreaseHistory: assignment.rentIncreaseHistory,
          };
        }).filter(Boolean);

        if (!allTenants.length) {
          return {
            ...buildingReport,
            securityDeposit: {
              summary: {
                totalTenants: 0,
                totalDeposit: 0,
                totalPaid: 0,
                totalRemaining: 0,
              },
              details: [],
            },
          };
        }

        // Fetch all security deposit payments for all tenants in this building
        const allTenantIds = allTenants.map((t) => t._id);
        const allDepositPayments = await SecurityDepositPayment.find({
          tenant: { $in: allTenantIds },
          building: buildingReport.buildingId,
        })
          .select("tenant amount paymentDate paymentMethod transactionId remarks receivedBy createdAt")
          .sort({ paymentDate: -1 })
          .lean();

        // Group all payments by tenant
        const allPaymentsByTenant = {};
        allDepositPayments.forEach((payment) => {
          const tid = payment.tenant.toString();
          if (!allPaymentsByTenant[tid]) {
            allPaymentsByTenant[tid] = [];
          }
          allPaymentsByTenant[tid].push({
            paymentId: payment._id,
            amount: payment.amount,
            paymentDate: payment.paymentDate,
            paymentMethod: payment.paymentMethod,
            transactionId: payment.transactionId || null,
            remarks: payment.remarks || null,
            receivedBy: payment.receivedBy,
            createdAt: payment.createdAt,
          });
        });

        // ✅ Fetch rent records for current assignment filtering
        const tenantRents = await Rent.find({
          building: buildingReport.buildingId,
          tenant: { $in: allTenantIds },
        })
          .sort({ createdAt: 1 })
          .lean();

        // Group rents by tenant (ensure proper string conversion)
        const rentsByTenant = {};
        tenantRents.forEach(rent => {
          const tid = rent.tenant?.toString ? rent.tenant.toString() : String(rent.tenant);
          if (tid) {
            if (!rentsByTenant[tid]) rentsByTenant[tid] = [];
            rentsByTenant[tid].push(rent);
          }
        });

        // Prepare security deposit details for all tenants
        // ✅ Filter paymentHistory to only current assignment
        const securityDepositDetails = allTenants.map((t) => {
          const tenantId = t._id.toString();
          const payments = allPaymentsByTenant[tenantId] || [];
          const tRents = rentsByTenant[tenantId] || [];

          // Find current (Active) rent
          const currentRent = tRents.find(r => r.status === "Active");
          const currentRentCreatedAt = currentRent ? new Date(currentRent.createdAt) : null;

          // ✅ Filter to only current assignment payments
          const currentPayments = payments.filter(payment => {
            if (!currentRentCreatedAt) return true;
            const paymentCreatedAt = new Date(payment.createdAt);
            return paymentCreatedAt >= currentRentCreatedAt;
          });

          const depositStatus = t.securityDeposit?.paymentStatus || "Pending";
          const latestPaymentDate = currentPayments.length > 0 ? currentPayments[0].paymentDate : null;
          let finalPaidDate = null;
          if (depositStatus === "Paid" && currentPayments.length > 0) {
            finalPaidDate = currentPayments[0].paymentDate;
          }

          return {
            tenantId: t._id,
            name: t.fullName,
            phone: t.phone,
            profilePhoto: t.profilePhoto || null,
            flatNumber: t.flat?.flatNumber || null,
            floor: t.flat?.floorLabel || null,
            totalDeposit: t.securityDeposit?.totalDeposit || 0,
            paidDeposit: t.securityDeposit?.paidDeposit || 0,
            remainingDeposit: t.securityDeposit?.remainingDeposit || 0,
            paymentStatus: depositStatus,
            latestSecurityDepositPaymentDate: latestPaymentDate,
            finalSecurityDepositPaidDate: finalPaidDate,
            paymentHistory: currentPayments,  // ✅ Only current assignment payments
            rent: t.rentAmount,
            owner: t.owner,
            manager: t.manager,
          };
        });

        // Calculate security deposit summary
        const depositSummary = {
          totalTenants: securityDepositDetails.length,
          totalDeposit: securityDepositDetails.reduce((sum, t) => sum + t.totalDeposit, 0),
          totalPaid: securityDepositDetails.reduce((sum, t) => sum + t.paidDeposit, 0),
          totalRemaining: securityDepositDetails.reduce((sum, t) => sum + t.remainingDeposit, 0),
        };

        // ✅ Add previousAssignments section for historical deposit payments
        const cancelledRents = tenantRents.filter(r => r.status === "Cancelled");
        const previousAssignments = [];

        for (const rent of cancelledRents) {
          const tenantId = rent.tenant?.toString ? rent.tenant.toString() : String(rent.tenant);
          const payments = allPaymentsByTenant[tenantId] || [];
          const tRents = rentsByTenant[tenantId] || [];

          // Get this specific rent's position in the sorted list
          const sortedTenantRents = [...tRents].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
          const rentIndex = sortedTenantRents.findIndex(r => r._id?.toString() === rent._id?.toString());
          const nextRent = rentIndex >= 0 ? sortedTenantRents[rentIndex + 1] : null;

          const rentCreatedAt = new Date(rent.createdAt);
          const rentPeriodEnd = nextRent ? new Date(nextRent.createdAt) : null;

          // Filter payments for this assignment period
          const assignmentPayments = payments.filter(payment => {
            const paymentCreatedAt = new Date(payment.createdAt);
            if (rentPeriodEnd) {
              return paymentCreatedAt >= rentCreatedAt && paymentCreatedAt < rentPeriodEnd;
            }
            return paymentCreatedAt >= rentCreatedAt;
          });

          if (assignmentPayments.length > 0) {
            // Get tenant details from rent or find tenant document
            const tenantDoc = allTenants.find(t => t._id?.toString() === tenantId);

            previousAssignments.push({
              rentId: rent._id,
              tenantId: tenantId,
              tenantName: tenantDoc?.fullName || "Unknown Tenant",
              flatNumber: rent.flat?.flatNumber || null,
              status: rent.status,
              assignmentPeriod: {
                startDate: rent.createdAt,
                endDate: nextRent?.createdAt || null,
              },
              securityDeposit: {
                paidDuringAssignment: assignmentPayments.reduce((sum, p) => sum + (p.amount || 0), 0),
                paymentHistory: assignmentPayments,
              },
            });
          }
        }

        return {
          ...buildingReport,
          securityDeposit: {
            summary: depositSummary,
            details: securityDepositDetails,
            previousAssignments: previousAssignments,  // ✅ Historical deposit data
          },
        };
      })
    );

    // 5️⃣ Calculate overall summary
    const overallSummary = {
      totalBuildings: buildingReportsWithDeposit.length,
      totalTenants: buildingReportsWithDeposit.reduce((sum, b) => sum + b.summary.totalTenants, 0),
      totalRentThisMonth: buildingReportsWithDeposit.reduce((sum, b) => sum + b.summary.totalRentThisMonth, 0),
      totalPaid: buildingReportsWithDeposit.reduce((sum, b) => sum + b.summary.totalPaid, 0),
      totalPending: buildingReportsWithDeposit.reduce((sum, b) => sum + b.summary.totalPending, 0),
      totalPaidTenants: buildingReportsWithDeposit.reduce((sum, b) => sum + b.summary.paidCount, 0),
      totalPartialTenants: buildingReportsWithDeposit.reduce((sum, b) => sum + b.summary.partialCount, 0),
      totalPendingTenants: buildingReportsWithDeposit.reduce((sum, b) => sum + b.summary.pendingCount, 0),
    };

    overallSummary.collectionPercentage = overallSummary.totalRentThisMonth > 0
      ? `${Math.min(100, Math.round((overallSummary.totalPaid / overallSummary.totalRentThisMonth) * 100))}%`
      : "0%";

    return res.status(200).json(
      ApiResponse.success(
        {
          month: requestedMonth,
          year: requestedYear,
          summary: overallSummary,
          buildings: buildingReportsWithDeposit,
        },
        "All buildings rent details fetched successfully"
      )
    );

  } catch (error) {
    console.error("❌ Error fetching all buildings rent details:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch rent details", error.message));
  }
});
// manager's buildings report
const managerbuildings = asyncHandler(async (req, res) => {
  try {
    const user = req.user;

    if (!user || user.role !== "Manager") {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. Only managers can view assigned buildings"));
    }

    const managerDoc = await Manager.findById(user._id)
      .select("assignedProperties")
      .lean();

    const assignedFlatMap = new Map(); // buildingId -> Set(flatIds)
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
      .select("_id buildingName buildingCity buildingAddress propertyDirection owner manager")
      .lean();

    if (!buildings.length) {
      return res
        .status(200)
        .json(
          ApiResponse.success(
            [],
            "No buildings assigned to this manager"
          )
        );
    }

    const ownerIds = [...new Set(buildings.map((b) => b.owner?.toString()).filter(Boolean))];
    const owners = await Owner.find({ _id: { $in: ownerIds } })
      .select("_id fullName phone email rehotraID")
      .lean();
    const ownerMap = owners.reduce((acc, owner) => {
      acc[owner._id.toString()] = owner;
      return acc;
    }, {});

    const results = await Promise.all(
      buildings.map(async (b) => {
        const buildingKey = b._id.toString();
        const assignedFlatIds = Array.from(assignedFlatMap.get(buildingKey) || []);
        const assignedFlatObjectIds = assignedFlatIds.map((id) => new mongoose.Types.ObjectId(id));

        const rentFlatIds = await Flat.find({ building: b._id, usageType: "Rent" }).select("_id").lean();
        const rentFlatIdList = rentFlatIds.map(f => f._id.toString());
        const filteredFlatIds = assignedFlatObjectIds.filter(id => rentFlatIdList.includes(id.toString()));
        const filteredFlatObjectIds = filteredFlatIds.map(id => new mongoose.Types.ObjectId(id));

        const flatFilter = {
          building: b._id,
          manager: user._id,
          usageType: "Rent",
        };

        if (filteredFlatObjectIds.length > 0) {
          flatFilter._id = { $in: filteredFlatObjectIds };
        } else {
          flatFilter._id = { $in: rentFlatIds.map(f => f._id) };
        }

        const flats = await Flat.find(flatFilter)
          .select("isAvailable")
          .lean();

        const totalFlats = flats.length;
        const occupiedFlats = flats.filter((flat) => flat.isAvailable === false).length;
        const emptyFlats = totalFlats - occupiedFlats;

        const totalTenants = await Assignment.countDocuments({
          building: b._id,
          status: "Active",
          manager: user._id,
          flat: { $in: flats.map((f) => f._id) },
        });

        return {
          _id: b._id,
          buildingName: b.buildingName,
          buildingCity: b.buildingCity,
          buildingAddress: b.buildingAddress,
          totalFlats,
          occupiedFlats,
          emptyFlats: Math.max(emptyFlats, 0),
          totalTenants,
          owner: ownerMap[b.owner?.toString()] || null,
        };
      })
    );

    return res
      .status(200)
      .json(ApiResponse.success(results, "Manager buildings fetched successfully"));
  } catch (error) {
    console.error("❌ Error fetching manager buildings:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch manager buildings", error.message));
  }
});
// manager's buildings list (name and id only)
const managerbuildingslist = asyncHandler(async (req, res) => {
  try {
    const user = req.user;

    if (!user || user.role !== "Manager") {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. Only managers can view assigned buildings"));
    }

    const buildings = await Building.find({ managers: user._id })
      .select("_id buildingName")
      .lean();

    if (!buildings.length) {
      return res
        .status(200)
        .json(
          ApiResponse.success(
            [],
            "No buildings assigned to this manager"
          )
        );
    }

    const results = buildings.map((b) => ({
      _id: b._id,
      buildingName: b.buildingName,
    }));

    return res
      .status(200)
      .json(ApiResponse.success(results, "Manager buildings list fetched successfully"));
  } catch (error) {
    console.error("❌ Error fetching manager buildings list:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch manager buildings list", error.message));
  }
});
const managertenants = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { buildingId } = req.params;

    if (!user || user.role !== "Manager") {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. Only managers can view their tenants"));
    }

    if (!buildingId || !mongoose.Types.ObjectId.isValid(buildingId)) {
      return res
        .status(400)
        .json(ApiResponse.error("Valid buildingId is required"));
    }

    // Get building info
    const building = await Building.findOne({
      _id: buildingId,
      managers: user._id,
    })
      .select("_id buildingName buildingCity buildingAddress propertyDirection")
      .lean();

    if (!building) {
      return res
        .status(404)
        .json(ApiResponse.error("Building not found or not managed by you"));
    }

    // Get manager's assigned flats for this building from assignedProperties
    const managerDoc = await Manager.findById(user._id)
      .select("assignedProperties managedFlats")
      .lean();

    let assignedFlatIds = [];

    // Check assignedProperties array for this building
    if (managerDoc?.assignedProperties && managerDoc.assignedProperties.length > 0) {
      const buildingProperty = managerDoc.assignedProperties.find(
        (prop) => prop.building?.toString() === buildingId
      );
      if (buildingProperty && buildingProperty.flats) {
        assignedFlatIds = buildingProperty.flats.map(id => id.toString());
      }
    }

    // Also check managedFlats for backward compatibility
    if (managerDoc?.managedFlats && managerDoc.managedFlats.length > 0) {
      // Need to filter managedFlats that belong to this building
      const flatsInBuilding = await Flat.find({
        _id: { $in: managerDoc.managedFlats },
        building: buildingId,
        usageType: "Rent",
      }).select("_id").lean();

      flatsInBuilding.forEach(f => {
        if (!assignedFlatIds.includes(f._id.toString())) {
          assignedFlatIds.push(f._id.toString());
        }
      });
    }

    // Filter assignedFlatIds to Rent flats only
    const rentFlatsInBuilding = await Flat.find({
      building: buildingId,
      usageType: "Rent",
    }).select("_id").lean();
    const rentFlatIdList = rentFlatsInBuilding.map(f => f._id.toString());
    const filteredFlatIds = assignedFlatIds.filter(id => rentFlatIdList.includes(id));

    if (filteredFlatIds.length === 0) {
      return res
        .status(200)
        .json(
          ApiResponse.success(
            {
              building: {
                ...building,
                totalFlats: 0,
                occupiedFlats: 0,
                vacantFlats: 0,
              },
              tenants: []
            },
            "No flats assigned to this manager in this building"
          )
        );
    }

    // Get flats stats for assigned flats only
    const assignedFlats = await Flat.find({
      _id: { $in: filteredFlatIds },
      building: buildingId,
      usageType: "Rent",
    }).select("_id isAvailable tenant").lean();

    const totalFlats = assignedFlats.length;
    const occupiedFlats = assignedFlats.filter(f => !f.isAvailable).length;
    const vacantFlats = totalFlats - occupiedFlats;

    // 🛡️ DETECT CURRENT OCCUPANTS (Assignment-First approach)
    const Assignment = mongoose.model("Assignment");
    const activeAssignments = await Assignment.find({
      flat: { $in: filteredFlatIds },
      building: buildingId,
      status: { $in: ["Active", "Pending Acceptance"] },
    })
      .populate({
        path: "tenant",
        select: "-refreshTokens -FcmTokens -password -__v"
      })
      .populate("owner", "fullName phone email rehotraID profilePhoto")
      .populate("manager", "fullName phone email rehotraID profilePhoto")
      .populate("building", "buildingName buildingCity buildingAddress propertyDirection")
      .populate("flat", "flatNumber floorLabel flatType floorNumber rent securityDeposit maintenanceCharges areaInSqFt membersAllowed flatImage isAvailable layoutDetails")
      .populate("rentHistory")
      .lean();

    let tenants = [];
    if (activeAssignments.length > 0) {
      tenants = activeAssignments.map(assignment => {
        if (!assignment.tenant) return null;
        return {
          ...assignment.tenant,
          owner: assignment.owner,
          manager: assignment.manager,
          building: assignment.building,
          flat: assignment.flat,
          rentHistory: assignment.rentHistory || [],
          isActiveTenant: assignment.status === "Active",
          
          // Populate assignment-specific details to mimic old tenant fields
          rentAmount: assignment.rentAmount,
          leaseStart: assignment.leaseStart,
          leaseEnd: assignment.leaseEnd,
          rentDueDay: assignment.rentDueDay,
          securityDeposit: assignment.securityDeposit,
          parking: assignment.parking,
          totalMembers: assignment.totalMembers,
          petsAllowed: assignment.petsAllowed,
          foodPreference: assignment.foodPreference,
          rentStatus: assignment.rentStatus,
          conditions: assignment.conditions,
          rentIncreaseHistory: assignment.rentIncreaseHistory,
        };
      }).filter(Boolean);
    }

    // Fallback to legacy "isActiveTenant" if no assignments found
    if (tenants.length === 0) {
      tenants = await Tenant.find({
        flat: { $in: filteredFlatIds },
        building: buildingId,
        isActiveTenant: true,
      })
        .select("-refreshTokens -FcmTokens -password -__v")
        .populate("owner", "fullName phone email rehotraID profilePhoto")
        .populate("manager", "fullName phone email rehotraID profilePhoto")
        .populate("building", "buildingName buildingCity buildingAddress propertyDirection")
        .populate("flat", "flatNumber floorLabel flatType floorNumber rent securityDeposit maintenanceCharges areaInSqFt membersAllowed flatImage isAvailable layoutDetails")
        .populate("rentHistory")
        .lean();
    }

    const buildingWithStats = {
      ...building,
      totalFlats,
      occupiedFlats,
      vacantFlats,
    };

    if (!tenants.length) {
      return res
        .status(200)
        .json(
          ApiResponse.success(
            { building: buildingWithStats, tenants: [] },
            "No tenants found for assigned flats in this building"
          )
        );
    }

    return res
      .status(200)
      .json(
        ApiResponse.success(
          { building: buildingWithStats, tenants },
          "Manager tenants fetched successfully"
        )
      );
  } catch (error) {
    console.error("❌ Error fetching manager tenants:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch manager tenants", error.message));
  }
});

const managerrentdashboard = asyncHandler(async (req, res) => {
  try {
    const user = req.user;

    // 1️⃣ Only managers can access this dashboard
    if (!user || user.role !== "Manager") {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. Only managers can view this dashboard"));
    }

    // 2️⃣ Get month and year from query params (default to current month/year)
    const currentDate = new Date();
    const requestedMonth = req.query.month || currentDate.toLocaleString('en-US', { month: 'long' });
    const requestedYear = req.query.year ? parseInt(req.query.year) : currentDate.getFullYear();

    // Validate month
    const validMonths = [
      "January", "February", "March", "April", "May", "June",
      "July", "August", "September", "October", "November", "December"
    ];

    const isAllMonths = requestedMonth.toLowerCase() === "all";

    if (!isAllMonths && !validMonths.includes(requestedMonth)) {
      return res
        .status(400)
        .json(ApiResponse.error("Invalid month. Please provide a valid month name or 'All'"));
    }

    // 3️⃣ Pagination setup
    const page = req.query.page ? Math.max(1, parseInt(req.query.page, 10)) : 1;
    const limit = req.query.limit ? Math.max(1, parseInt(req.query.limit, 10)) : 10;
    const skip = (page - 1) * limit;

    // 4️⃣ Fetch Manager Details & Assignments
    const managerDoc = await Manager.findById(user._id)
      .select("assignedProperties managedBuildings")
      .lean();

    if (!managerDoc) {
      return res.status(404).json(ApiResponse.error("Manager not found"));
    }

    // Get unique building IDs from assignedProperties and managedBuildings
    const assignedBuildingIds = managerDoc.assignedProperties?.map(p => p.building).filter(Boolean) || [];
    const mergedBuildingIds = [
      ...new Set([
        ...assignedBuildingIds.map(id => id.toString()),
        ...(managerDoc.managedBuildings || []).map(id => id.toString()),
      ])
    ];

    const assignedFlatMap = new Map(); // buildingId -> Set(flatIds)
    (managerDoc?.assignedProperties || []).forEach((prop) => {
      if (!prop.building) return;
      const buildingKey = prop.building.toString();
      const existing = assignedFlatMap.get(buildingKey) || new Set();
      (prop.flats || []).forEach((flatId) => {
        if (flatId) existing.add(flatId.toString());
      });
      assignedFlatMap.set(buildingKey, existing);
    });

    // Find buildings where manager is in 'managers' list OR is in assignedProperties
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
      return res
        .status(200)
        .json(ApiResponse.success(
          {
            month: requestedMonth,
            year: requestedYear,
            summary: {
              totalBuildings: 0,
              totalFlats: 0,
              totalOccupiedFlats: 0,
              totalEmptyFlats: 0,
              totalRentThisMonth: 0,
              totalPaid: 0,
              totalTenants: 0,
              totalPaidTenants: 0,
              totalNotPaidTenants: 0,
              overallCollectionPercentage: "0%",
            },
            buildings: [],
          },
          "No buildings assigned to this manager",
          {
            pagination: {
              page,
              limit,
              totalPages: 0,
              totalItems: totalBuildingsCount,
            },
          }
        ));
    }

    // 4️⃣ Process each building to get rent data (only for manager's assigned flats)
    const buildingReports = await Promise.all(
      buildings.map(async (building) => {
        const buildingKey = building._id.toString();
        const assignedFlatIds = Array.from(assignedFlatMap.get(buildingKey) || []);
        const assignedFlatObjectIds = assignedFlatIds.map((id) => new mongoose.Types.ObjectId(id));

        const rentFlatIds = await Flat.find({ building: building._id, usageType: "Rent" }).select("_id").lean();
        const rentFlatIdList = rentFlatIds.map(f => f._id.toString());
        const filteredFlatIds = assignedFlatObjectIds.filter(id => rentFlatIdList.includes(id.toString()));
        const filteredFlatObjectIds = filteredFlatIds.map(id => new mongoose.Types.ObjectId(id));

        const flatFilter = {
          building: building._id,
          usageType: "Rent",
        };

        if (filteredFlatObjectIds.length > 0) {
          flatFilter._id = { $in: filteredFlatObjectIds };
        } else {
          flatFilter._id = { $in: rentFlatIds.map(f => f._id) };
        }

        // Get only flats assigned to this manager in this building
        const flats = await Flat.find(flatFilter).lean();

        const totalFlats = flats.length;
        const occupiedFlats = flats.filter(f => !f.isAvailable).length;
        const emptyFlats = totalFlats - occupiedFlats;

        // Get rent records only for flats assigned to this manager
        // ✅ Logic:
        // - Prepaid: Rent Month = M, Report Month = M
        // - Postpaid: Rent Month = M, Report Month = M+1

        const rentQuery = {
          building: building._id,
          flat: flatFilter._id,
          $or: [
            {
              reportYear: requestedYear,
              ...(!isAllMonths ? { reportMonth: requestedMonth } : {})
            },
            {
              reportMonth: null,
              year: requestedYear,
              ...(!isAllMonths ? { month: requestedMonth } : {})
            }
          ]
        };

        const rentRecords = await Rent.find(rentQuery)
          .populate({ path: "tenant", select: "conditions.paymentMode" })
          .lean();

        // ✅ Fetch expenses for dynamic calculation
        const FlatExpense = mongoose.model("FlatExpense");
        const tenantIds = rentRecords.map(r => r.tenant?._id?.toString() || r.tenant?.toString()).filter(Boolean);
        const allExpenses = await FlatExpense.find({
          building: building._id,
          tenant: { $in: tenantIds },
        }).lean();

        // ✅ Sort rent records by createdAt for dynamic expense calculation
        const sortedRents = [...rentRecords].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));

        // Group rents by tenant for expense period calculation
        const rentsByTenant = {};
        sortedRents.forEach(rent => {
          const tid = rent.tenant?._id?.toString() || rent.tenant?.toString();
          if (tid) {
            if (!rentsByTenant[tid]) rentsByTenant[tid] = [];
            rentsByTenant[tid].push(rent);
          }
        });

        // Calculate dynamic expenses per rent
        Object.keys(rentsByTenant).forEach(tid => {
          const tenantRents = rentsByTenant[tid];
          const tenantExpenses = allExpenses.filter(e => e.tenant?.toString() === tid);

          tenantRents.forEach((rent, index) => {
            const rentCreatedAt = new Date(rent.createdAt);
            const nextRent = tenantRents[index + 1];
            const rentPeriodEnd = nextRent ? new Date(nextRent.createdAt) : new Date();

            // Filter expenses created during this rent's period
            const rentExpenses = tenantExpenses.filter(exp => {
              const expDate = new Date(exp.expenseDate || exp.createdAt);
              if (exp.addEveryMonth) {
                return new Date(rent.rentEndDate) >= expDate;
              }
              return expDate >= new Date(rent.rentStartDate) && expDate <= new Date(rent.rentEndDate);
            });

            // Calculate dynamic expense total
            const dynamicExpenses = rentExpenses.reduce((sum, exp) => sum + (exp.amount || 0), 0);

            // Update rent with dynamic values
            rent.dynamicExpenses = dynamicExpenses;
            rent.dynamicTotalPayable = (rent.baseRent || 0) + (rent.maintenanceCharges || 0) + dynamicExpenses + (rent.previousBalance || 0) - (rent.discountAmount || 0);
          });
        });

        // ✅ Only consider Active rents for financial calculations
        const activeRents = rentRecords.filter(r => r.status === "Active");

        // ✅ Get unique tenant IDs from Active rents
        const uniqueTenantIds = [...new Set(activeRents.map(r => r.tenant?._id?.toString() || r.tenant?.toString()).filter(Boolean))];

        // Calculate total rent for this month using dynamic values (Active rents only)
        const totalRentThisMonth = activeRents.reduce((sum, rent) => sum + (rent.dynamicTotalPayable ?? rent.totalPayable ?? 0), 0);

        // Calculate total paid (Active rents only)
        const totalPaid = activeRents.reduce((sum, rent) => sum + (rent.totalPaid || 0), 0);

        // ✅ Count unique tenants who have paid (fully or partially)
        const paidTenantIds = new Set(
          activeRents.filter(rent => rent.paymentStatus === "Paid" || rent.paymentStatus === "Late Paid" || rent.paymentStatus === "Partially Paid")
            .map(r => r.tenant?._id?.toString() || r.tenant?.toString()).filter(Boolean)
        );
        const paidTenantsCount = paidTenantIds.size;

        // ✅ Count unique tenants who haven't paid
        const notPaidTenantIds = new Set(
          activeRents.filter(rent => rent.paymentStatus === "Pending" || rent.paymentStatus === "Overdue")
            .map(r => r.tenant?._id?.toString() || r.tenant?.toString()).filter(Boolean)
        );
        const notPaidTenantsCount = notPaidTenantIds.size;

        // Calculate collection percentage (capped at 100%)
        const collectionPercentage = totalRentThisMonth > 0
          ? Math.min(100, Math.round((totalPaid / totalRentThisMonth) * 100))
          : 0;

        return {
          buildingId: building._id,
          buildingName: building.buildingName,
          totalFlats,
          occupiedFlats,
          emptyFlats,
          totalRentThisMonth,
          totalPaid,
          collectionPercentage: `${collectionPercentage}%`,
          paidTenantsCount,
          notPaidTenantsCount,
          totalTenants: uniqueTenantIds.length  // ✅ Unique tenants from Active rents
        };
      })
    );

    // 5️⃣ Filter out buildings with no rent records for the period
    const filteredBuildingReports = buildingReports.filter(b => b.totalTenants > 0);

    // 6️⃣ Calculate overall summary based on filtered buildings
    const overallSummary = {
      totalBuildings: filteredBuildingReports.length,
      totalFlats: filteredBuildingReports.reduce((sum, b) => sum + b.totalFlats, 0),
      totalOccupiedFlats: filteredBuildingReports.reduce((sum, b) => sum + b.occupiedFlats, 0),
      totalEmptyFlats: filteredBuildingReports.reduce((sum, b) => sum + b.emptyFlats, 0),
      totalRentThisMonth: filteredBuildingReports.reduce((sum, b) => sum + b.totalRentThisMonth, 0),
      totalPaid: filteredBuildingReports.reduce((sum, b) => sum + b.totalPaid, 0),
      totalTenants: filteredBuildingReports.reduce((sum, b) => sum + b.totalTenants, 0),
      totalPaidTenants: filteredBuildingReports.reduce((sum, b) => sum + b.paidTenantsCount, 0),
      totalNotPaidTenants: filteredBuildingReports.reduce((sum, b) => sum + b.notPaidTenantsCount, 0),
    };

    // Calculate overall collection percentage (capped at 100%)
    overallSummary.overallCollectionPercentage = overallSummary.totalRentThisMonth > 0
      ? `${Math.min(100, Math.round((overallSummary.totalPaid / overallSummary.totalRentThisMonth) * 100))}%`
      : "0%";

    return res
      .status(200)
      .json(ApiResponse.success(
        {
          month: requestedMonth,
          year: requestedYear,
          summary: overallSummary,
          buildings: filteredBuildingReports
        },
        filteredBuildingReports.length > 0
          ? "Manager rent dashboard fetched successfully"
          : "No rent data found for the specified period",
        {
          pagination: {
            page,
            limit,
            totalPages: Math.ceil(totalBuildingsCount / limit),
            totalItems: filteredBuildingReports.length,
          },
        }
      ));

  } catch (error) {
    console.error("❌ Error fetching manager rent dashboard:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch manager rent dashboard", error.message));
  }
});

const managertenantsrentdetails = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { buildingId } = req.params;
    const {
      month: monthQuery,
      year: yearQuery,
      paymentStatus,
    } = req.query;

    // 1️⃣ Only managers can access
    if (!user || user.role !== "Manager") {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. Only managers can view rent details"));
    }

    if (!buildingId || !mongoose.Types.ObjectId.isValid(buildingId)) {
      return res
        .status(400)
        .json(ApiResponse.error("Valid buildingId is required"));
    }

    // 2️⃣ Verify building is assigned to this manager
    const building = await Building.findOne({
      _id: buildingId,
      managers: user._id,  // Changed from 'manager' to 'managers' (array)
    })
      .select("_id buildingName owner managers")
      .lean();

    if (!building) {
      return res
        .status(404)
        .json(ApiResponse.error("Building not found or not managed by you"));
    }

    // 3️⃣ Get month/year filters
    const currentDate = new Date();
    const requestedMonth = monthQuery || currentDate.toLocaleString("en-US", { month: "long" });
    const requestedYear = yearQuery ? parseInt(yearQuery, 10) : currentDate.getFullYear();

    const validMonths = [
      "January", "February", "March", "April", "May", "June",
      "July", "August", "September", "October", "November", "December",
    ];

    if (!validMonths.includes(requestedMonth)) {
      return res
        .status(400)
        .json(ApiResponse.error("Invalid month. Please provide a valid month name"));
    }

    if (Number.isNaN(requestedYear)) {
      return res.status(400).json(ApiResponse.error("Invalid year value"));
    }

    const allowedStatuses = ["Pending", "Partially Paid", "Paid", "Late Paid", "Overdue"];
    if (paymentStatus && !allowedStatuses.includes(paymentStatus)) {
      return res
        .status(400)
        .json(ApiResponse.error("Invalid paymentStatus value"));
    }

    // 4️⃣ Pagination
    const page = req.query.page ? Math.max(1, parseInt(req.query.page, 10)) : 1;
    const limit = req.query.limit ? Math.max(1, parseInt(req.query.limit, 10)) : 10;
    const skip = (page - 1) * limit;

    // 5️⃣ Get assigned flats for this manager in this building
    const managerDoc = await Manager.findById(user._id)
      .select("assignedProperties")
      .lean();

    const assignedFlatMap = new Map(); // buildingId -> Set(flatIds)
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
    const assignedFlatObjectIds = assignedFlatIds.map(
      (id) => new mongoose.Types.ObjectId(id)
    );

    const rentFlatIds = await Flat.find({ building: buildingId, usageType: "Rent" }).select("_id").lean();
    const rentFlatIdList = rentFlatIds.map(f => f._id.toString());
    const filteredFlatObjectIds = assignedFlatObjectIds.filter(id => rentFlatIdList.includes(id.toString())).map(id => new mongoose.Types.ObjectId(id));

    // 6️⃣ Build rent filter - only for manager's assigned flats
    // ✅ Logic:
    // - Prepaid: Rent Month = M, Report Month = M
    // - Postpaid: Rent Month = M, Report Month = M+1

    const rentQuery = {
      building: building._id,
      $or: [
        {
          reportYear: requestedYear,
          ...(requestedMonth !== "All" ? { reportMonth: requestedMonth } : {})
        },
        {
          reportMonth: null,
          year: requestedYear,
          ...(requestedMonth !== "All" ? { month: requestedMonth } : {})
        }
      ]
    };

    if (assignedFlatObjectIds.length > 0) {
      rentQuery.flat = { $in: filteredFlatObjectIds };
    } else {
      rentQuery.flat = { $in: rentFlatIds.map(f => f._id) };
    }

    if (paymentStatus) rentQuery.paymentStatus = paymentStatus;

    // 1️⃣ Get Total Count
    const totalRentRecords = await Rent.countDocuments(rentQuery);

    // 2️⃣ Fetch paginated records
    const rentRecords = await Rent.find(rentQuery)
      .populate("tenant", "fullName profilePhoto rehotraID phone securityDeposit conditions.paymentMode")
      .populate("flat", "flatNumber floorLabel securityDeposit")
      .populate("owner", "fullName rehotraID")
      .populate("manager", "fullName rehotraID")
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean();

    // 7️⃣ Fetch owner and manager info
    const ownerPromise = Owner.findById(building.owner)
      .select("fullName rehotraID")
      .lean();
    const managerPromise = building.managers?.length > 0
      ? Manager.findOne({ _id: { $in: building.managers } }).select("fullName rehotraID").lean()
      : null;

    const [ownerInfo, managerInfo] = await Promise.all([
      ownerPromise,
      managerPromise,
    ]);

    const buildingInfo = {
      id: building._id,
      name: building.buildingName,
      ownerName: ownerInfo?.fullName || null,
      ownerRehotraId: ownerInfo?.rehotraID || null,
      managerName: managerInfo?.fullName || null,
      managerRehotraId: managerInfo?.rehotraID || null,
    };

    // ✅ Fetch expenses for dynamic calculation
    const FlatExpense = mongoose.model("FlatExpense");
    const tenantIds = rentRecords.map(r => r.tenant?._id).filter(Boolean);
    const allExpenses = await FlatExpense.find({
      building: building._id,
      tenant: { $in: tenantIds },
    }).lean();

    // ✅ Fetch security deposit payments for all tenants
    const depositPayments = await SecurityDepositPayment.find({
      tenant: { $in: tenantIds },
      building: building._id,
    })
      .select("tenant amount paymentDate paymentMethod transactionId remarks receivedBy createdAt")
      .sort({ paymentDate: -1 })
      .lean();

    // ✅ Fetch rent payments
    const Payment = mongoose.model("Payment");
    const rentPayments = await Payment.find({
      building: building._id,
      rent: { $in: rentRecords.map(r => r._id) },
    })
      .select("rent amount paymentDate paymentMethod transactionId remarks receivedBy createdAt")
      .sort({ paymentDate: -1 })
      .lean();

    // Group rent payments by rent ID
    const paymentsByRentId = {};
    rentPayments.forEach(payment => {
      const rentId = payment.rent?.toString();
      if (rentId) {
        if (!paymentsByRentId[rentId]) paymentsByRentId[rentId] = [];
        paymentsByRentId[rentId].push({
          paymentId: payment._id,
          amount: payment.amount,
          paymentDate: payment.paymentDate,
          paymentMethod: payment.paymentMethod,
          transactionId: payment.transactionId || null,
          remarks: payment.remarks || null,
          receivedBy: payment.receivedBy,
          createdAt: payment.createdAt,
        });
      }
    });

    // Group deposit payments by tenant
    const paymentsByTenant = {};
    depositPayments.forEach(payment => {
      const tenantId = payment.tenant.toString();
      if (!paymentsByTenant[tenantId]) paymentsByTenant[tenantId] = [];
      paymentsByTenant[tenantId].push({
        paymentId: payment._id,
        amount: payment.amount,
        paymentDate: payment.paymentDate,
        paymentMethod: payment.paymentMethod,
        transactionId: payment.transactionId || null,
        remarks: payment.remarks || null,
        receivedBy: payment.receivedBy,
        createdAt: payment.createdAt,
      });
    });

    // ✅ Sort rent records for dynamic expense calculation
    const sortedRents = [...rentRecords].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));

    // Group rents by tenant
    const rentsByTenant = {};
    sortedRents.forEach(rent => {
      const tid = rent.tenant?._id?.toString();
      if (tid) {
        if (!rentsByTenant[tid]) rentsByTenant[tid] = [];
        rentsByTenant[tid].push(rent);
      }
    });

    // Calculate dynamic expenses per rent
    Object.keys(rentsByTenant).forEach(tid => {
      const tenantRents = rentsByTenant[tid];
      const tenantExpenses = allExpenses.filter(e => e.tenant?.toString() === tid);

      tenantRents.forEach((rent, index) => {
        const rentCreatedAt = new Date(rent.createdAt);
        const nextRent = tenantRents[index + 1];
        const rentPeriodEnd = nextRent ? new Date(nextRent.createdAt) : new Date();

        // Filter expenses created during this rent's period
        const rentExpenses = tenantExpenses.filter(exp => {
          const expDate = new Date(exp.expenseDate || exp.createdAt);
          if (exp.addEveryMonth) {
            return new Date(rent.rentEndDate) >= expDate;
          }
          return expDate >= new Date(rent.rentStartDate) && expDate <= new Date(rent.rentEndDate);
        });

        // Calculate dynamic expense total
        const dynamicExpenses = rentExpenses.reduce((sum, exp) => sum + (exp.amount || 0), 0);

        // Update rent with dynamic values
        rent.dynamicExpenses = dynamicExpenses;
        rent.dynamicTotalPayable = (rent.baseRent || 0) + (rent.maintenanceCharges || 0) + dynamicExpenses + (rent.previousBalance || 0) - (rent.discountAmount || 0);
        rent.dynamicRemainingBalance = rent.dynamicTotalPayable - (rent.totalPaid || 0);
        rent.hasPayments = Array.isArray(rent.payments) && rent.payments.length > 0;
        rent.hasExpenses = rentExpenses.length > 0;
        rent.expenseDetails = rentExpenses.map(exp => ({
          expenseId: exp._id,
          serviceType: exp.serviceType,
          amount: exp.amount,
          expenseDate: exp.expenseDate,
          createdAt: exp.createdAt,
          remark: exp.remark || ""
        }));
      });
    });

    const rentDetails = rentRecords.map((rent) => {
      const tenantId = rent.tenant?._id?.toString();
      const rentId = rent._id?.toString();
      const rentCreatedAt = new Date(rent.createdAt);

      // Get rent payments for this specific rent
      const rentPaymentHistory = paymentsByRentId[rentId] || [];

      // Filter security deposit by assignment period
      const tenantRents = rentsByTenant[tenantId] || [];
      const currentRentIndex = tenantRents.findIndex(r => r._id?.toString() === rentId);
      const nextRent = currentRentIndex >= 0 ? tenantRents[currentRentIndex + 1] : null;
      const rentPeriodEnd = nextRent ? new Date(nextRent.createdAt) : null;

      const allDepositHistory = paymentsByTenant[tenantId] || [];
      const history = allDepositHistory.filter(payment => {
        const paymentCreatedAt = new Date(payment.createdAt);
        if (rentPeriodEnd) {
          return paymentCreatedAt >= rentCreatedAt && paymentCreatedAt < rentPeriodEnd;
        }
        return paymentCreatedAt >= rentCreatedAt;
      });

      const depositStatus = rent.tenant?.securityDeposit?.paymentStatus || "Pending";
      const latestPaymentDate = history.length > 0 ? history[0].paymentDate : null;
      let finalPaidDate = null;
      if (depositStatus === "Paid" && history.length > 0) {
        finalPaidDate = history[0].paymentDate;
      }
      const depositPaidThisAssignment = history.reduce((sum, p) => sum + (p.amount || 0), 0);

      return {
        rentId: rent._id,
        tenantId: rent.tenant?._id,
        tenantName: rent.tenant?.fullName || "Unknown Tenant",
        tenantRehotraId: rent.tenant?.rehotraID || null,
        tenantProfilePhoto: rent.tenant?.profilePhoto || null,
        ownerName: rent.owner?.fullName || ownerInfo?.fullName || null,
        ownerRehotraId: rent.owner?.rehotraID || ownerInfo?.rehotraID || null,
        managerName: rent.manager?.fullName || managerInfo?.fullName || null,
        managerRehotraId: rent.manager?.rehotraID || managerInfo?.rehotraID || null,
        flatNumber: rent.flat?.flatNumber || null,
        floorLabel: rent.flat?.floorLabel || null,
        baseRent: rent.baseRent,
        maintenanceCharges: rent.maintenanceCharges || 0,
        expenses: rent.dynamicExpenses ?? rent.expenses ?? 0,  // ✅ Dynamic expenses
        discountAmount: rent.discountAmount || 0,
        totalAmount: rent.dynamicTotalPayable ?? rent.totalPayable ?? 0,  // ✅ Dynamic total
        totalPaid: rent.totalPaid || 0,
        remainingAmount: rent.dynamicRemainingBalance ?? rent.remainingBalance ?? 0,  // ✅ Dynamic remaining
        paymentStatus: rent.paymentStatus,
        status: rent.status,  // ✅ Added status (Active/Cancelled)
        paidDate: rent.lastPaymentDate,
        finalDate: rent.rentDueDate || rent.rentEndDate || null,
        hasPayments: rent.hasPayments ?? false,  // ✅ Added
        hasExpenses: rent.hasExpenses ?? false,  // ✅ Added
        expenseDetails: rent.expenseDetails ?? [],  // ✅ Added
        paymentDetails: rentPaymentHistory,  // ✅ Added
        // ✅ Security Deposit with Payment History (filtered by assignment)
        securityDeposit: {
          totalDeposit: rent.tenant?.securityDeposit?.totalDeposit || rent.flat?.securityDeposit || 0,
          paidDeposit: depositPaidThisAssignment,
          remainingDeposit: (rent.tenant?.securityDeposit?.totalDeposit || rent.flat?.securityDeposit || 0) - depositPaidThisAssignment,
          depositStatus: depositStatus,
          latestSecurityDepositPaymentDate: latestPaymentDate,
          finalSecurityDepositPaidDate: finalPaidDate,
          paymentHistory: history,
        },
      };
    });

    return res
      .status(200)
      .json(
        ApiResponse.success(
          {
            building: buildingInfo,
            month: requestedMonth,
            year: requestedYear,
            rentDetails,
          },
          "Manager rent details fetched successfully",
          {
            pagination: {
              page,
              limit,
              totalPages: Math.ceil(totalRentRecords / limit),
              totalItems: totalRentRecords,
            },
          }
        )
      );
  } catch (error) {
    console.error("❌ Error fetching manager rent details:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch manager rent details", error.message));
  }
});
//tenent rent details
const tenantsrentdetails = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const userType = req.userType;

    // 1️⃣ Only tenants can access this report
    if (!user || (userType !== "tenant" && user.role !== "Tenant")) {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. Only tenants can view this report"));
    }

    // 2️⃣ Get month and year from query params
    const currentDate = new Date();
    const requestedMonth = req.query.month || null; // null means show all months
    const requestedYear = req.query.year ? parseInt(req.query.year) : currentDate.getFullYear();

    const validMonths = [
      "January", "February", "March", "April", "May", "June",
      "July", "August", "September", "October", "November", "December"
    ];

    // Validate month if provided
    if (requestedMonth && !validMonths.includes(requestedMonth)) {
      return res
        .status(400)
        .json(ApiResponse.error("Invalid month. Please provide a valid month name (e.g., January, February)"));
    }

    if (Number.isNaN(requestedYear)) {
      return res.status(400).json(ApiResponse.error("Invalid year value"));
    }

    // 3️⃣ Get tenant details with populated references
    const tenant = await Tenant.findById(user._id)
      .populate("flat", "flatNumber floorLabel rent securityDeposit maintenanceCharges")
      .populate("building", "buildingName buildingCity buildingAddress propertyDirection")
      .populate("owner", "fullName phone rehotraID bankDetails.signature")
      .populate("manager", "fullName phone rehotraID")
      .populate({
        path: "securityDeposit.payments",
        populate: [
          { path: "owner", select: "bankDetails.signature" },
          { path: "manager", select: "bankDetails.signature" }
        ]
      })
      .lean();

    if (!tenant) {
      return res.status(404).json(ApiResponse.error("Tenant not found"));
    }

    if (tenant.flat && tenant.flat.usageType === "Lease") {
      return res.status(400).json(ApiResponse.error("Access denied. This report is for Rent flats only."));
    }

    // ✅ Fetch all security deposit payments for this tenant (even from past flats)
    const allDepositPayments = await SecurityDepositPayment.find({
      tenant: user._id
    })
      .populate("owner", "fullName role bankDetails")
      .populate("manager", "fullName role bankDetails")
      .populate("flat", "flatNumber floorLabel securityDeposit") // ✅ Added securityDeposit for historical calculation
      .populate("building", "buildingName")
      .lean();

    // 4️⃣ Build rent filter - if month provided filter by month, else get all months of year
    // ✅ Logic:
    // - Prepaid: Rent Month = M, Report Month = M
    // - Postpaid: Rent Month = M, Report Month = M+1

    // Fetch rents for requested year
    const rentQuery = {
      tenant: user._id,
      $or: [
        {
          reportYear: requestedYear,
          ...(requestedMonth ? { reportMonth: requestedMonth } : {})
        },
        {
          reportMonth: null,
          year: requestedYear,
          ...(requestedMonth ? { month: requestedMonth } : {})
        }
      ]
    };

    // 5️⃣ Fetch rent records
    const rentRecords = await Rent.find(rentQuery)
      .populate("flat", "flatNumber floorLabel")
      .populate("building", "buildingName")
      .populate("owner", "fullName rehotraID bankDetails.signature")
      .populate("manager", "fullName rehotraID")
      .sort({ year: 1, createdAt: 1 })
      .lean();

    // 6️⃣ Build date range for payments and expenses
    let startDate, endDate;
    if (requestedMonth) {
      const monthIndex = validMonths.indexOf(requestedMonth);
      startDate = new Date(requestedYear, monthIndex, 1);
      endDate = new Date(requestedYear, monthIndex + 1, 0, 23, 59, 59, 999);
    } else {
      // Full year
      startDate = new Date(requestedYear, 0, 1);
      endDate = new Date(requestedYear, 11, 31, 23, 59, 59, 999);
    }

    // 7️⃣ Fetch payment records - Only payments linked to Active rents
    // ✅ Get IDs of Active rents to filter payments
    const activeRentIds = rentRecords.map(r => r._id);

    const payments = await Payment.find({
      tenant: user._id,
      rent: { $in: activeRentIds }  // ✅ Only payments for Active rents
    })
      .populate("rent", "month year baseRent maintenanceCharges expenses discountAmount totalPayable totalPaid remainingBalance paymentStatus status")
      .populate("flat", "flatNumber floorLabel")
      .populate("owner", "bankDetails.signature") // ✅ Populate Owner Signature
      .populate("manager", "bankDetails.signature") // ✅ Populate Manager Signature
      .sort({ paymentDate: -1 })
      .lean();

    // Format payments with progressive totalPaid and totalRemaining
    // ✅ Group payments by rent ID and calculate cumulative values
    const paymentsByRent = {};

    // Sort payments by createdAt ascending to calculate cumulative values correctly
    const sortedPayments = [...payments].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));

    // Calculate cumulative paid for each payment within its rent record
    sortedPayments.forEach((payment) => {
      const rentId = payment.rent?._id?.toString() || "no-rent";
      if (!paymentsByRent[rentId]) {
        paymentsByRent[rentId] = {
          cumulativePaid: 0,
          payments: [],
        };
      }

      // Add this payment to cumulative
      paymentsByRent[rentId].cumulativePaid += payment.amount || 0;

      // Store payment with its cumulative values at this point in time
      paymentsByRent[rentId].payments.push({
        paymentId: payment._id,
        cumulativePaidAtThisPoint: paymentsByRent[rentId].cumulativePaid,
      });
    });

    // Now format payments (keeping original sort order: newest first)
    const formattedPayments = payments.map((payment) => {
      const rent = payment.rent || {};
      const purePayable = calculateTotalPayable({
        baseRent: rent.baseRent || 0,
        previousBalance: 0,
        maintenanceCharges: rent.maintenanceCharges || 0,
        expenses: rent.expenses || 0,
        discountAmount: rent.discountAmount || 0,
        lateFeeAmount: rent.lateFeeAmount || 0,
      });
      const rentId = rent._id?.toString() || "no-rent";

      // Find this payment's cumulative value
      const rentPayments = paymentsByRent[rentId]?.payments || [];
      const paymentInfo = rentPayments.find(p => p.paymentId.toString() === payment._id.toString());
      const cumulativePaidAtThisPoint = paymentInfo?.cumulativePaidAtThisPoint || payment.amount || 0;

      // ✅ Resolve Signature based on who received payment
      let receivedBySignature = null;
      if (payment.receivedBy === "Owner" && payment.owner?.bankDetails?.signature) {
        receivedBySignature = payment.owner.bankDetails.signature;
      } else if (payment.receivedBy === "Manager" && payment.manager?.bankDetails?.signature) {
        receivedBySignature = payment.manager.bankDetails.signature;
      }

      return {
        ...payment,
        receivedBySignature, // ✅ Add signature to response
        // ✅ Show progressive values at the time of THIS payment
        rentPayableBreakdown: {
          baseRent: rent.baseRent || 0,
          discountAmount: rent.discountAmount || 0,
          maintenanceCharges: rent.maintenanceCharges || 0,
          expenses: rent.expenses || 0,
          lateFeeAmount: rent.lateFeeAmount || 0,
          totalPayable: purePayable,
          totalPaidBeforeThis: Math.max(0, cumulativePaidAtThisPoint - (payment.amount || 0)),
          thisPaymentAmount: payment.amount || 0,
          totalPaidAfterThis: cumulativePaidAtThisPoint,
          totalRemaining: Math.max(0, purePayable - cumulativePaidAtThisPoint),
        },
      };
    });

    // 8️⃣ Fetch expenses with serviceType
    // ✅ Show ALL expenses across all assignments (for complete history)
    const earliestRent = rentRecords.length > 0
      ? rentRecords.reduce((earliest, r) => new Date(r.createdAt) < new Date(earliest.createdAt) ? r : earliest, rentRecords[0])
      : null;
    // ✅ Use the latest rent's rentEndDate as the expense end date
    const latestRent = rentRecords.length > 0
      ? rentRecords.reduce((latest, r) => new Date(r.rentEndDate) > new Date(latest.rentEndDate) ? r : latest, rentRecords[0])
      : null;

    const expenseStartDate = earliestRent ? new Date(earliestRent.createdAt) : startDate;
    const expenseEndDate = latestRent ? new Date(latestRent.rentEndDate) : endDate;

    const expenses = await FlatExpense.find({
      tenant: user._id,
      createdAt: { $gte: expenseStartDate, $lte: expenseEndDate },
    })
      .populate("flat", "flatNumber floorLabel")
      .populate("building", "buildingName")
      .sort({ createdAt: -1 })
      .lean();

    // Format expenses with serviceType and other details
    const formattedExpenses = expenses.map((expense) => ({
      _id: expense._id,
      serviceType: expense.serviceType,
      amount: expense.amount,
      date: expense.createdAt,
      includeInRent: expense.includeInRent,
      remark: expense.remark || "",
      flat: expense.flat,
      building: expense.building,
      status: expense.includeInRent ? "Included in Rent" : "Paid",
    }));

    // ✅ Calculate dynamic expenses for each rent record
    // Sort rent records by createdAt to determine expense periods
    const sortedRents = [...rentRecords].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));

    // For each rent, calculate expenses that belong to its period
    // ✅ FIX: Use expenseDate + rent period (rentStartDate → rentEndDate) instead of createdAt
    // Using createdAt caused double-counting when an expense dated in a previous month
    // was created after the current rent, attributing it to the wrong period
    sortedRents.forEach((rent, index) => {
      const rentStart = new Date(rent.rentStartDate);
      const rentEnd = new Date(rent.rentEndDate);

      // Filter expenses whose expenseDate falls within THIS rent's period
      const rentExpenses = expenses.filter(exp => {
        const expDate = new Date(exp.expenseDate || exp.createdAt);
        if (exp.addEveryMonth) {
          return new Date(rent.rentEndDate) >= expDate;
        }
        return expDate >= rentStart && expDate <= rentEnd;
      });

      // Calculate dynamic expense total for this rent
      const dynamicExpenses = rentExpenses.reduce((sum, exp) => sum + (exp.amount || 0), 0);

      // Update rent record with dynamic values
      rent.expenses = dynamicExpenses;
      rent.totalPayable = calculateTotalPayable({
        baseRent: rent.baseRent || 0,
        previousBalance: rent.previousBalance || 0,
        maintenanceCharges: rent.maintenanceCharges || 0,
        expenses: dynamicExpenses,
        discountAmount: rent.discountAmount || 0,
        lateFeeAmount: rent.lateFeeAmount || 0,
      });
      rent.remainingBalance = Math.max(0, rent.totalPayable - (rent.totalPaid || 0));

      // ✅ Add boolean indicators for easy UI checks
      rent.hasPayments = Array.isArray(rent.payments) && rent.payments.length > 0;
      rent.hasExpenses = rentExpenses.length > 0;

      // Add expense details for this rent
      rent.expenseDetails = rentExpenses.map(exp => ({
        expenseId: exp._id,
        serviceType: exp.serviceType,
        amount: exp.amount,
        expenseDate: exp.expenseDate,
        createdAt: exp.createdAt,
        remark: exp.remark || ""
      }));
    });

    // ✅ Update formattedPayments with dynamic expense values from sortedRents
    // Create a map of rentId -> dynamic values for quick lookup
    const rentDynamicValues = {};
    sortedRents.forEach(rent => {
      rentDynamicValues[rent._id.toString()] = {
        expenses: rent.expenses,
        totalPayable: rent.totalPayable,
        remainingBalance: rent.remainingBalance
      };
    });

    // Update each payment's rent and rentPayableBreakdown with dynamic values
    formattedPayments.forEach(payment => {
      const rentId = payment.rent?._id?.toString();
      if (rentId && rentDynamicValues[rentId]) {
        const dynamicVals = rentDynamicValues[rentId];

        // Update rent object inside payment
        if (payment.rent) {
          payment.rent.expenses = dynamicVals.expenses;
          payment.rent.totalPayable = dynamicVals.totalPayable;
          payment.rent.remainingBalance = dynamicVals.remainingBalance;
        }

        // Update rentPayableBreakdown
        if (payment.rentPayableBreakdown) {
          payment.rentPayableBreakdown.expenses = dynamicVals.expenses;
          payment.rentPayableBreakdown.totalPayable = dynamicVals.totalPayable;
          // ✅ Recalculate remaining balance based on dynamic total payable and cumulative paid
          payment.rentPayableBreakdown.totalRemaining = Math.max(0, dynamicVals.totalPayable - payment.rentPayableBreakdown.totalPaidAfterThis);
          payment.rentPayableBreakdown.paidDateIST = payment.createdAt ? moment(payment.createdAt).utcOffset("+05:30").format() : null; // ✅ Format createdAt to IST
        }
      }
    });

    // 8️⃣.1️⃣ Populate payments inside rent records (NEW)
    // Group formatted payments by rentId for quick lookup
    const paymentsByRentId = {};
    formattedPayments.forEach(payment => {
      // Ensure we get the string ID regardless of whether rent is populated or not
      const rentId = payment.rent?._id?.toString() || payment.rent?.toString();
      if (rentId) {
        if (!paymentsByRentId[rentId]) {
          paymentsByRentId[rentId] = [];
        }
        paymentsByRentId[rentId].push(payment);
      }
    });

    // Assign the full payment objects to each rent
    sortedRents.forEach(rent => {
      // This overwrites the existing array of IDs (if present) with the array of full payment objects
      rent.payments = paymentsByRentId[rent._id.toString()] || [];
    });

    // 9️⃣ Calculate yearly payment statistics (on-time vs late)
    let onTimePayments = 0;
    let latePayments = 0;

    rentRecords.forEach((rent) => {
      if (rent.paymentStatus === "Paid" || rent.paymentStatus === "Late Paid" || rent.paymentStatus === "Partially Paid") {
        // Check if payment was made after due date
        if (rent.lastPaymentDate && rent.rentDueDate) {
          const paymentDate = new Date(rent.lastPaymentDate);
          const dueDate = new Date(rent.rentDueDate);
          if (paymentDate <= dueDate) {
            onTimePayments++;
          } else {
            latePayments++;
          }
        } else if (rent.delayDays && rent.delayDays > 0) {
          latePayments++;
        } else {
          onTimePayments++;
        }
      }
    });

    // 🔟 Calculate overall summary
    const totalBaseRent = rentRecords.reduce((sum, rent) => sum + (rent.baseRent || 0), 0);
    const totalDiscount = rentRecords.reduce((sum, rent) => sum + (rent.discountAmount || 0), 0);
    // ✅ Calculate expenses from fetched FlatExpense records (not stored rent.expenses which may be 0)
    const totalExpensesAmount = formattedExpenses.reduce((sum, exp) => sum + (exp.amount || 0), 0);
    // ✅ Calculate totalPayable dynamically: baseRent + maintenance + expenses
    const totalMaintenance = rentRecords.reduce((sum, rent) => sum + (rent.maintenanceCharges || 0), 0);
    const storedTotalPayable = rentRecords.reduce((sum, rent) => sum + (rent.totalPayable || 0), 0);
    const storedExpenses = rentRecords.reduce((sum, rent) => sum + (rent.expenses || 0), 0);
    const expenseDiff = totalExpensesAmount - storedExpenses;
    const totalPayable = storedTotalPayable + Math.max(0, expenseDiff);
    const totalPaid = rentRecords.reduce((sum, rent) => sum + (rent.totalPaid || 0), 0);
    const remainingBalance = totalPayable - totalPaid;
    const totalPaymentsAmount = payments.reduce((sum, payment) => sum + (payment.amount || 0), 0);
    const totalServiceCharges = formattedExpenses.reduce((sum, exp) => sum + (exp.amount || 0), 0);

    // 1️⃣1️⃣ If only year selected, group rent by month
    let monthlyBreakdown = null;
    if (!requestedMonth) {
      monthlyBreakdown = validMonths.map((month) => {
        // ✅ Use sortedRents which has dynamic expenses calculated
        // ✅ FILTER BY REPORT MONTH (Calculated earlier)
        const monthRents = sortedRents.filter((r) => (r.reportMonth ? r.reportMonth === month : r.month === month));

        // For payments, we still check rent.reportMonth if available, or just fallback
        const monthPayments = formattedPayments.filter((p) => {
          // We need to check the REPORT MONTH of the rent associated with this payment
          const rentForPayment = rentRecords.find(r => r._id.toString() === p.rent?._id?.toString());
          return (rentForPayment?.reportMonth ? rentForPayment.reportMonth === month : rentForPayment?.month === month);
        });

        const monthExpenses = formattedExpenses.filter((e) => {
          const expMonth = new Date(e.date).toLocaleString('en-US', { month: 'long' });
          return expMonth === month;
        });

        // Calculate payment status for the month
        let monthPaymentStatus = "No Records";
        let isLatePayment = false;

        if (monthRents.length > 0) {
          const paidRents = monthRents.filter(r => r.paymentStatus === "Paid" || r.paymentStatus === "Late Paid" || r.paymentStatus === "Partially Paid");
          if (paidRents.length > 0) {
            // Check if any payment was late
            isLatePayment = paidRents.some(r => {
              if (r.lastPaymentDate && r.rentDueDate) {
                return new Date(r.lastPaymentDate) > new Date(r.rentDueDate);
              }
              return r.delayDays && r.delayDays > 0;
            });
            monthPaymentStatus = isLatePayment ? "Late Payment" : "On Time";
          } else {
            monthPaymentStatus = monthRents[0].paymentStatus;
          }
        }

        return {
          month,
          year: requestedYear,
          rentPayment: monthRents.length > 0 ? {
            rentAmount: monthRents.reduce((sum, r) => sum + (r.baseRent || 0), 0),
            dueDate: monthRents[0]?.rentDueDate || null,
            paidDate: monthRents[0]?.lastPaymentDate || null,
            paymentMode: monthPayments.length > 0 ? monthPayments[0].paymentMethod : null,
            paymentStatus: monthPaymentStatus,
            isLatePayment,
          } : null,
          services: monthExpenses.map((e) => ({
            serviceType: e.serviceType,
            amount: e.amount,
            date: e.date,
            status: e.status,
            remark: e.remark,
          })),
          rentRecords: monthRents,  // ✅ Already has dynamic expenses, hasPayments, hasExpenses, expenseDetails
          payments: monthPayments,
          expenses: monthExpenses,
          summary: {
            baseRent: monthRents.reduce((sum, r) => sum + (r.baseRent || 0), 0),
            totalDiscount: monthRents.reduce((sum, r) => sum + (r.discountAmount || 0), 0),
            expenses: monthRents.reduce((sum, r) => sum + (r.expenses || 0), 0),  // ✅ Uses dynamic expenses
            serviceCharges: monthExpenses.reduce((sum, e) => sum + (e.amount || 0), 0),
            totalPayable: monthRents.reduce((sum, r) => sum + (r.totalPayable || 0), 0),  // ✅ Uses dynamic totalPayable
            totalPaid: monthRents.reduce((sum, r) => sum + (r.totalPaid || 0), 0),
            remainingBalance: monthRents.reduce((sum, r) => sum + (r.remainingBalance || 0), 0),  // ✅ Uses dynamic remainingBalance
            paymentStatus: monthPaymentStatus,
          },
        };
      }).filter((m) => m.rentRecords.length > 0 || m.payments.length > 0 || m.expenses.length > 0);
    }

    // 1️⃣2️⃣ Prepare response
    const response = {
      tenant,
      filter: {
        month: requestedMonth || "All Months",
        year: requestedYear,
      },
      // ✅ Security Deposit (Current Flat) - Active Assignment
      securityDeposit: (() => {
        const totalDeposit = tenant.securityDeposit?.totalDeposit || 0;

        // Get IDs of payments officially linked to current tenant status (populated objects or IDs)
        const currentPaymentIds = (tenant.securityDeposit?.payments || []).map(p => p._id ? p._id.toString() : p.toString());

        // Filter payments that are LINKED to the current active deposit
        const currentFlatPayments = allDepositPayments.filter(p =>
          currentPaymentIds.includes(p._id.toString())
        ) || [];

        // Sort payments by createdAt to calculate cumulative values
        const sortedDepositPayments = [...currentFlatPayments].sort(
          (a, b) => new Date(a.createdAt) - new Date(b.createdAt)
        );

        // Calculate cumulative paid for each payment
        let cumulativePaid = 0;
        const formattedDepositPayments = sortedDepositPayments.map(payment => {
          const paidBeforeThis = cumulativePaid;
          cumulativePaid += payment.amount || 0;

          // ✅ Resolve Signature for Security Deposit
          let receivedBySignature = null;
          if (payment.receivedBy === "Owner" && payment.owner?.bankDetails?.signature) {
            receivedBySignature = payment.owner.bankDetails.signature;
          } else if (payment.receivedBy === "Manager" && payment.manager?.bankDetails?.signature) {
            receivedBySignature = payment.manager.bankDetails.signature;
          }

          return {
            paymentId: payment._id || "",
            paymentDate: payment.paymentDate || "",
            amount: payment.amount || 0,
            flat: payment.flat, // ✅ Include populated flat details
            building: payment.building, // ✅ Include populated building details
            paymentMethod: payment.paymentMethod || "",
            transactionId: payment.transactionId || "",
            receivedBy: payment.receivedBy || "",
            receivedBySignature, // ✅ Add signature
            remarks: payment.remarks || "",
            createdAt: payment.createdAt || "",
            // ✅ Progressive tracking
            depositBreakdown: {
              totalDeposit: totalDeposit,
              totalPaidBeforeThis: paidBeforeThis,
              thisPaymentAmount: payment.amount || 0,
              totalPaidAfterThis: cumulativePaid,
              totalRemaining: Math.max(0, totalDeposit - cumulativePaid),
            },
          };
        });

        // Sort back to newest first for display
        formattedDepositPayments.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

        return {
          totalDeposit: totalDeposit,
          paidDeposit: tenant.securityDeposit?.paidDeposit || 0,
          remainingDeposit: tenant.securityDeposit?.remainingDeposit || 0,
          paymentStatus: tenant.securityDeposit?.paymentStatus || "Pending",
          payments: formattedDepositPayments,
        };
      })(),

      // ✅ Unassigned Security Deposits (Past/Other Flats)
      unassignedSecurityDeposit: (() => {
        // Get IDs of payments officially linked to current tenant status
        const currentPaymentIds = (tenant.securityDeposit?.payments || []).map(p => p._id ? p._id.toString() : p.toString());

        // Filter for payments NOT linked to the current active deposit
        const unassignedPayments = allDepositPayments.filter(p =>
          !currentPaymentIds.includes(p._id.toString())
        ) || [];

        // Group by Flat ID to calculate cumulative totals correctly per flat history
        const paymentsByFlat = {};
        unassignedPayments.forEach(p => {
          const flatId = p.flat?._id?.toString() || "unknown";
          if (!paymentsByFlat[flatId]) paymentsByFlat[flatId] = [];
          paymentsByFlat[flatId].push(p);
        });

        const formattedUnassigned = [];

        // Process each flat's history separately
        Object.keys(paymentsByFlat).forEach(flatId => {
          const flatPayments = paymentsByFlat[flatId];

          // Sort oldest first for calculation
          flatPayments.sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));

          // Use the flat's current security deposit requirement as the baseline total
          // (Note: Might be different from when tenant was there, but best available proxy)
          const totalDeposit = flatPayments[0]?.flat?.securityDeposit || 0;

          let cumulativePaid = 0;

          const processed = flatPayments.map(payment => {
            const paidBeforeThis = cumulativePaid;
            cumulativePaid += payment.amount || 0;

            // ✅ Resolve Signature
            let receivedBySignature = null;
            if (payment.receivedBy === "Owner" && payment.owner?.bankDetails?.signature) {
              receivedBySignature = payment.owner.bankDetails.signature;
            } else if (payment.receivedBy === "Manager" && payment.manager?.bankDetails?.signature) {
              receivedBySignature = payment.manager.bankDetails.signature;
            }

            return {
              paymentId: payment._id || "",
              paymentDate: payment.paymentDate || "",
              amount: payment.amount || 0,
              flat: payment.flat,
              building: payment.building,
              paymentMethod: payment.paymentMethod || "",
              transactionId: payment.transactionId || "",
              receivedBy: payment.receivedBy || "",
              receivedBySignature,
              remarks: payment.remarks || "",
              createdAt: payment.createdAt || "",
              // ✅ Progressive tracking for this past flat's history
              depositBreakdown: {
                totalDeposit: totalDeposit,
                totalPaidBeforeThis: paidBeforeThis,
                thisPaymentAmount: payment.amount || 0,
                totalPaidAfterThis: cumulativePaid,
                totalRemaining: Math.max(0, totalDeposit - cumulativePaid),
              }
            };
          });
          formattedUnassigned.push(...processed);
        });

        // Finally sort all unassigned payments by date (newest first) for display
        return formattedUnassigned.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
      })(),
      // Yearly payment statistics (shows when viewing all months)
      yearlyStats: !requestedMonth ? {
        year: requestedYear,
        onTimePayments,
        latePayments,
        totalPaymentsCount: onTimePayments + latePayments,
      } : undefined,
      summary: {
        totalBaseRent,
        totalDiscount,
        maintenanceCharges: tenant.conditions?.maintenanceCharges ?? tenant.flat?.maintenanceCharges ?? 0, // ✅ Service charge
        totalAmount: totalBaseRent + (tenant.conditions?.maintenanceCharges ?? tenant.flat?.maintenanceCharges ?? 0), // ✅ Total (Rent + Maintenance)
        totalExpenses: totalExpensesAmount,
        totalServiceCharges,
        previousBalance: rentRecords.reduce((sum, rent) => sum + (rent.previousBalance || 0), 0),
        totalPayable,
        totalPaid,
        remainingBalance,
        carryForwardBalance: Math.max(0, totalPaid - totalPayable),
        totalPayments: totalPaymentsAmount,
        totalRentRecords: rentRecords.length,
        totalPaymentRecords: payments.length,
        totalExpenseRecords: expenses.length,
        onTimePayments: !requestedMonth ? onTimePayments : undefined,
        latePayments: !requestedMonth ? latePayments : undefined,
      },
      // If month selected, show flat list; if only year, show monthly breakdown
      ...(requestedMonth
        ? {
          rentDetails: sortedRents,  // ✅ Use sortedRents with dynamic expenses
          expenseDetails: formattedExpenses,
        }
        : {
          monthlyBreakdown,
        }),
    };

    return res
      .status(200)
      .json(ApiResponse.success(response, "Tenant rent details fetched successfully"));

  } catch (error) {
    console.error("❌ Error fetching tenant rent details:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch tenant rent details", error.message));
  }
});

// Get tenant agreement file
const tenantagreement = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const userType = req.userType;

    // Only tenants can access their own agreement
    if (!user || (userType !== "tenant" && user.role !== "Tenant")) {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. Only tenants can view their agreement"));
    }

    // Fetch tenant with conditions
    const tenant = await Tenant.findById(user._id)
      .select("fullName phone rehotraID flat building conditions")
      .populate("flat", "flatNumber floorLabel")
      .populate("building", "buildingName")
      .lean();

    if (!tenant) {
      return res.status(404).json(ApiResponse.error("Tenant not found"));
    }

    // Check if tenant is assigned to a flat
    if (!tenant.flat) {
      return res.status(400).json(ApiResponse.error("Tenant is not assigned to any flat"));
    }

    // 🆕 Try to get agreement from Active Assignment first
    const Assignment = mongoose.model("Assignment");
    const activeAssignment = await Assignment.findOne({
      tenant: user._id,
      flat: tenant.flat._id || tenant.flat,
      status: "Active",
    }).select("conditions").lean();

    // Check if agreement exists
    // Priority: Assignment.conditions.agreement > Tenant.conditions.agreement
    const agreementUrl = activeAssignment?.conditions?.agreement || tenant.conditions?.agreement || null;

    if (!agreementUrl) {
      return res.status(404).json(ApiResponse.error("No agreement file found for this assignment/tenant"));
    }

    const response = {
      tenant: {
        id: tenant._id,
        name: tenant.fullName,
        phone: tenant.phone,
        rehotraID: tenant.rehotraID,
      },
      flat: tenant.flat,
      building: tenant.building,
      agreement: agreementUrl,
      conditions: {
        moveInDate: tenant.conditions?.moveInDate,
        rentStartDate: tenant.conditions?.rentStartDate,
        leaseType: tenant.conditions?.leaseType,
        paymentMode: tenant.conditions?.paymentMode,
      },
    };

    return res
      .status(200)
      .json(ApiResponse.success(response, "Agreement fetched successfully"));

  } catch (error) {
    console.error("❌ Error fetching tenant agreement:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch agreement", error.message));
  }
});

/**
 * 📊 MANAGER ALL BUILDINGS RENT DETAILS
 * Shows rent details for ALL assigned buildings of a manager
 * Same structure as allBuildingsRentDetails but filtered by manager's assigned properties
 */
const managerAllBuildingsRentDetails = asyncHandler(async (req, res) => {
  try {
    const user = req.user;

    // 1️⃣ Only managers can access
    if (!user || user.role !== "Manager") {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. Only managers can view this report"));
    }

    const {
      month: monthQuery,
      year: yearQuery,
      paymentStatus,
    } = req.query;

    const currentDate = new Date();
    const requestedMonth = monthQuery || currentDate.toLocaleString("en-US", { month: "long" });
    const requestedYear = yearQuery ? parseInt(yearQuery, 10) : currentDate.getFullYear();

    // Validate month
    const validMonths = [
      "January", "February", "March", "April", "May", "June",
      "July", "August", "September", "October", "November", "December", "All"
    ];

    if (!validMonths.includes(requestedMonth)) {
      return res
        .status(400)
        .json(ApiResponse.error("Invalid month. Please provide a valid month name or 'All'"));
    }

    const isAllMonths = requestedMonth === "All";

    // Validate payment status
    const allowedStatuses = ["Pending", "Partially Paid", "Paid", "Late Paid", "Overdue"];
    if (paymentStatus && !allowedStatuses.includes(paymentStatus)) {
      return res
        .status(400)
        .json(ApiResponse.error("Invalid paymentStatus value"));
    }

    // 2️⃣ Get manager's assigned properties
    const managerDoc = await Manager.findById(user._id)
      .select("assignedProperties")
      .lean();

    // Build a map of buildingId -> assigned flat IDs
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
      return res.status(200).json(
        ApiResponse.success(
          {
            month: requestedMonth,
            year: requestedYear,
            summary: {
              totalBuildings: 0,
              totalRentThisMonth: 0,
              totalPaid: 0,
              totalPending: 0,
              collectionPercentage: "0%",
              totalTenants: 0,
            },
            buildings: []
          },
          "No buildings assigned to this manager"
        )
      );
    }

    // Get the building IDs from assigned properties
    const assignedBuildingIds = Array.from(assignedFlatMap.keys()).map(
      (id) => new mongoose.Types.ObjectId(id)
    );

    // 3️⃣ Get all assigned buildings
    const buildings = await Building.find({
      _id: { $in: assignedBuildingIds },
      managers: user._id
    })
      .select("_id buildingName buildingCity buildingAddress propertyDirection owner")
      .sort({ buildingName: 1 })
      .lean();

    if (!buildings.length) {
      return res.status(200).json(
        ApiResponse.success(
          {
            month: requestedMonth,
            year: requestedYear,
            summary: {
              totalBuildings: 0,
              totalRentThisMonth: 0,
              totalPaid: 0,
              totalPending: 0,
              collectionPercentage: "0%",
              totalTenants: 0,
            },
            buildings: []
          },
          "No buildings found"
        )
      );
    }

    // 4️⃣ Process each building with rent details (filtered by assigned flats)
    const buildingReports = await Promise.all(
      buildings.map(async (building) => {
        const buildingKey = building._id.toString();
        const assignedFlatIds = Array.from(assignedFlatMap.get(buildingKey) || []);
        const assignedFlatObjectIds = assignedFlatIds.map((id) => new mongoose.Types.ObjectId(id));

        const rentFlatIds = await Flat.find({ building: building._id, usageType: "Rent" }).select("_id").lean();
        const rentFlatIdList = rentFlatIds.map(f => f._id.toString());
        const filteredFlatObjectIds = assignedFlatObjectIds.filter(id => rentFlatIdList.includes(id.toString())).map(id => new mongoose.Types.ObjectId(id));

        // Build rent query - only for assigned flats
        // ✅ Logic:
        // - Prepaid: Rent Month = M, Report Month = M
        // - Postpaid: Rent Month = M, Report Month = M+1

        const rentQuery = {
          building: building._id,
          manager: user._id,
          $or: [
            {
              reportYear: requestedYear,
              ...(!isAllMonths ? { reportMonth: requestedMonth } : {})
            },
            {
              reportMonth: null,
              year: requestedYear,
              ...(!isAllMonths ? { month: requestedMonth } : {})
            }
          ]
        };

        if (assignedFlatObjectIds.length > 0) {
          rentQuery.flat = { $in: filteredFlatObjectIds };
        } else {
          rentQuery.flat = { $in: rentFlatIds.map(f => f._id) };
        }
        if (paymentStatus) rentQuery.paymentStatus = paymentStatus;

        const rentRecords = await Rent.find(rentQuery)
          .populate("tenant", "fullName profilePhoto rehotraID phone securityDeposit conditions.paymentMode")
          .populate("flat", "flatNumber floorLabel flatType rent securityDeposit")
          .populate("owner", "fullName rehotraID")
          .populate("manager", "fullName rehotraID")
          .sort({ createdAt: -1 })
          .lean();

        // Get owner info for this building
        const buildingOwner = await Owner.findById(building.owner)
          .select("fullName rehotraID")
          .lean();

        // Get manager info (current user)
        const buildingManager = await Manager.findById(user._id)
          .select("fullName rehotraID")
          .lean();

        // Get tenant IDs for security deposit payment history
        const tenantIds = rentRecords.map(r => r.tenant?._id).filter(Boolean);

        // Fetch security deposit payment history for all tenants
        const depositPayments = await SecurityDepositPayment.find({
          tenant: { $in: tenantIds },
          building: building._id,
        })
          .select("tenant amount paymentDate paymentMethod transactionId remarks receivedBy")
          .sort({ paymentDate: -1 })
          .lean();

        // Group payments by tenant
        const paymentsByTenant = {};
        depositPayments.forEach(payment => {
          const tenantId = payment.tenant.toString();
          if (!paymentsByTenant[tenantId]) {
            paymentsByTenant[tenantId] = [];
          }
          paymentsByTenant[tenantId].push({
            paymentId: payment._id,
            amount: payment.amount,
            paymentDate: payment.paymentDate,
            paymentMethod: payment.paymentMethod,
            transactionId: payment.transactionId || null,
            remarks: payment.remarks || null,
            receivedBy: payment.receivedBy,
          });
        });

        // Calculate building totals
        const totalRentThisMonth = rentRecords.reduce((sum, rent) => sum + (rent.totalPayable || 0), 0);
        const totalPaid = rentRecords.reduce((sum, rent) => sum + (rent.totalPaid || 0), 0);
        const totalPending = totalRentThisMonth - totalPaid;

        const paidCount = rentRecords.filter(r => r.paymentStatus === "Paid" || r.paymentStatus === "Late Paid").length;
        const partialCount = rentRecords.filter(r => r.paymentStatus === "Partially Paid").length;
        const pendingCount = rentRecords.filter(r => r.paymentStatus === "Pending" || r.paymentStatus === "Overdue").length;

        const collectionPercentage = totalRentThisMonth > 0
          ? Math.min(100, Math.round((totalPaid / totalRentThisMonth) * 100))
          : 0;

        // Format rent details for each tenant (matching rentdetails API format)
        const rentDetails = rentRecords.map((rent) => ({
          rentId: rent._id,
          tenantId: rent.tenant?._id,
          tenantName: rent.tenant?.fullName || "Unknown Tenant",
          tenantRehotraId: rent.tenant?.rehotraID || null,
          tenantProfilePhoto: rent.tenant?.profilePhoto || null,
          ownerName: rent.owner?.fullName || buildingOwner?.fullName || null,
          ownerRehotraId: rent.owner?.rehotraID || buildingOwner?.rehotraID || null,
          managerName: rent.manager?.fullName || buildingManager?.fullName || null,
          managerRehotraId: rent.manager?.rehotraID || buildingManager?.rehotraID || null,
          flatNumber: rent.flat?.flatNumber || null,
          floorLabel: rent.flat?.floorLabel || null,
          flatType: rent.flat?.flatType || null,
          baseRent: rent.baseRent || rent.rentAmount || 0,
          maintenanceCharges: rent.maintenanceCharges || 0,
          expenses: rent.expenses || 0,
          discountAmount: rent.discountAmount || 0,
          totalAmount: rent.totalPayable || 0,
          totalPaid: rent.totalPaid || 0,
          remainingAmount: rent.remainingBalance || 0,
          paymentStatus: rent.paymentStatus,
          paidDate: rent.lastPaymentDate || null,
          finalDate: rent.rentDueDate || rent.rentEndDate || null,
          // Security Deposit with Payment History
          securityDeposit: (() => {
            const tenantId = rent.tenant?._id?.toString();
            const history = paymentsByTenant[tenantId] || [];
            const depositStatus = rent.tenant?.securityDeposit?.paymentStatus || "Pending";

            // Latest payment date (most recent payment)
            const latestPaymentDate = history.length > 0 ? history[0].paymentDate : null;

            // Final paid date (when deposit status is "Paid")
            let finalPaidDate = null;
            if (depositStatus === "Paid" && history.length > 0) {
              finalPaidDate = history[0].paymentDate;
            }

            return {
              totalDeposit: rent.tenant?.securityDeposit?.totalDeposit || rent.flat?.securityDeposit || 0,
              paidDeposit: rent.tenant?.securityDeposit?.paidDeposit || 0,
              remainingDeposit: rent.tenant?.securityDeposit?.remainingDeposit || 0,
              depositStatus: depositStatus,
              latestSecurityDepositPaymentDate: latestPaymentDate,
              finalSecurityDepositPaidDate: finalPaidDate,
              paymentHistory: history,
            };
          })(),
        }));

        return {
          buildingId: building._id,
          buildingName: building.buildingName,
          buildingCity: building.buildingCity || null,
          buildingAddress: building.buildingAddress || null,
          summary: {
            totalTenants: rentRecords.length,
            paidCount,
            partialCount,
            pendingCount,
            totalRentThisMonth,
            totalPaid,
            totalPending,
            collectionPercentage: `${collectionPercentage}%`,
          },
          rentDetails,
        };
      })
    );

    // 5️⃣ Calculate overall summary
    const overallSummary = {
      totalBuildings: buildingReports.length,
      totalTenants: buildingReports.reduce((sum, b) => sum + b.summary.totalTenants, 0),
      totalRentThisMonth: buildingReports.reduce((sum, b) => sum + b.summary.totalRentThisMonth, 0),
      totalPaid: buildingReports.reduce((sum, b) => sum + b.summary.totalPaid, 0),
      totalPending: buildingReports.reduce((sum, b) => sum + b.summary.totalPending, 0),
      totalPaidTenants: buildingReports.reduce((sum, b) => sum + b.summary.paidCount, 0),
      totalPartialTenants: buildingReports.reduce((sum, b) => sum + b.summary.partialCount, 0),
      totalPendingTenants: buildingReports.reduce((sum, b) => sum + b.summary.pendingCount, 0),
    };

    overallSummary.collectionPercentage = overallSummary.totalRentThisMonth > 0
      ? `${Math.min(100, Math.round((overallSummary.totalPaid / overallSummary.totalRentThisMonth) * 100))}%`
      : "0%";

    return res.status(200).json(
      ApiResponse.success(
        {
          month: requestedMonth,
          year: requestedYear,
          summary: overallSummary,
          buildings: buildingReports,
        },
        "Manager all buildings rent details fetched successfully"
      )
    );

  } catch (error) {
    console.error("❌ Error fetching manager all buildings rent details:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch rent details", error.message));
  }
});

const tenantReportByAssignment = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const userType = req.userType;
    const { assignmentId } = req.params;

    // 1️⃣ Only tenants can access this report
    if (!user || (userType !== "tenant" && user.role !== "Tenant")) {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. Only tenants can view this report"));
    }

    if (!assignmentId) {
      return res.status(400).json(ApiResponse.error("Assignment ID is required"));
    }

    // 2️⃣ Get month and year from query params
    const currentDate = new Date();
    const requestedMonth = req.query.month || null; // null means show all months
    const requestedYear = req.query.year ? parseInt(req.query.year) : currentDate.getFullYear();

    const validMonths = [
      "January", "February", "March", "April", "May", "June",
      "July", "August", "September", "October", "November", "December"
    ];

    // Validate month if provided
    if (requestedMonth && !validMonths.includes(requestedMonth)) {
      return res
        .status(400)
        .json(ApiResponse.error("Invalid month. Please provide a valid month name"));
    }

    if (Number.isNaN(requestedYear)) {
      return res.status(400).json(ApiResponse.error("Invalid year value"));
    }

    // 3️⃣ Get Assignment with detailed population
    const Assignment = mongoose.model("Assignment");
    const assignment = await Assignment.findById(assignmentId)
      .populate("tenant", "fullName phone rehotraID profilePhoto")
      .populate("flat", "flatNumber floorLabel rent securityDeposit maintenanceCharges flatType")
      .populate("building", "buildingName buildingCity buildingAddress propertyDirection")
      .populate("owner", "fullName phone rehotraID bankDetails.signature")
      .populate("manager", "fullName phone rehotraID bankDetails.signature")
      .populate({
        path: "securityDeposit.payments",
        populate: [
          { path: "owner", select: "fullName role bankDetails.signature" },
          { path: "manager", select: "fullName role bankDetails.signature" },
          { path: "flat", select: "flatNumber floorLabel securityDeposit" },
          { path: "building", select: "buildingName" }
        ]
      })
      .lean();

    if (!assignment) {
      return res.status(404).json(ApiResponse.error("Assignment not found"));
    }

    if (assignment.tenant?._id?.toString() !== user._id.toString()) {
      return res.status(403).json(ApiResponse.error("Access denied. You do not own this assignment."));
    }

    // 4️⃣ Fetch Rent for this assignment
    const rentQuery = {
      $or: [
        {
          reportYear: requestedYear,
          ...(requestedMonth ? { reportMonth: requestedMonth } : {})
        },
        {
          reportMonth: null,
          year: requestedYear,
          ...(requestedMonth ? { month: requestedMonth } : {})
        }
      ]
    };

    if (assignment.tenantType === "Roommate") {
      rentQuery._id = { $in: assignment.rentHistory || [] };
    } else {
      rentQuery.assignment = assignmentId;
    }

    const rentRecords = await Rent.find(rentQuery)
      .populate("flat", "flatNumber floorLabel")
      .populate("building", "buildingName")
      .populate("owner", "fullName rehotraID bankDetails.signature")
      .populate("manager", "fullName rehotraID bankDetails.signature")
      .sort({ year: 1, createdAt: 1 })
      .lean();

    // 6️⃣ Build date range for expenses
    let startDate, endDate;
    if (requestedMonth) {
      const monthIndex = validMonths.indexOf(requestedMonth);
      startDate = new Date(requestedYear, monthIndex, 1);
      endDate = new Date(requestedYear, monthIndex + 1, 0, 23, 59, 59, 999);
    } else {
      startDate = new Date(requestedYear, 0, 1);
      endDate = new Date(requestedYear, 11, 31, 23, 59, 59, 999);
    }

    // 7️⃣ Fetch payment records for Active rents of this assignment
    const activeRentIds = rentRecords.map(r => r._id);

    const payments = await Payment.find({
      rent: { $in: activeRentIds } // Shared payments for both Primary and Roommates
    })
      .populate("rent", "month year baseRent maintenanceCharges expenses discountAmount totalPayable totalPaid remainingBalance paymentStatus status")
      .populate("flat", "flatNumber floorLabel")
      .populate("owner", "bankDetails.signature")
      .populate("manager", "bankDetails.signature")
      .sort({ paymentDate: -1 })
      .lean();

    // Format payments with progressive totals
    const paymentsByRent = {};
    const sortedPayments = [...payments].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));

    sortedPayments.forEach((payment) => {
      const rentId = payment.rent?._id?.toString() || "no-rent";
      if (!paymentsByRent[rentId]) {
        paymentsByRent[rentId] = { cumulativePaid: 0, payments: [] };
      }
      paymentsByRent[rentId].cumulativePaid += payment.amount || 0;
      paymentsByRent[rentId].payments.push({
        paymentId: payment._id,
        cumulativePaidAtThisPoint: paymentsByRent[rentId].cumulativePaid,
      });
    });

    const formattedPayments = payments.map((payment) => {
      const rent = payment.rent || {};
      const purePayable = calculateTotalPayable({
        baseRent: rent.baseRent || 0,
        previousBalance: 0,
        maintenanceCharges: rent.maintenanceCharges || 0,
        expenses: rent.expenses || 0,
        discountAmount: rent.discountAmount || 0,
        lateFeeAmount: rent.lateFeeAmount || 0,
      });
      const rentId = rent._id?.toString() || "no-rent";

      const rentPayments = paymentsByRent[rentId]?.payments || [];
      const paymentInfo = rentPayments.find(p => p.paymentId.toString() === payment._id.toString());
      const cumulativePaidAtThisPoint = paymentInfo?.cumulativePaidAtThisPoint || payment.amount || 0;

      let receivedBySignature = null;
      if (payment.receivedBy === "Owner" && payment.owner?.bankDetails?.signature) {
        receivedBySignature = payment.owner.bankDetails.signature;
      } else if (payment.receivedBy === "Manager" && payment.manager?.bankDetails?.signature) {
        receivedBySignature = payment.manager.bankDetails.signature;
      }

      return {
        ...payment,
        receivedBySignature,
        rentPayableBreakdown: {
          baseRent: rent.baseRent || 0,
          discountAmount: rent.discountAmount || 0,
          maintenanceCharges: rent.maintenanceCharges || 0,
          expenses: rent.expenses || 0,
          lateFeeAmount: rent.lateFeeAmount || 0,
          totalPayable: purePayable,
          totalPaidBeforeThis: Math.max(0, cumulativePaidAtThisPoint - (payment.amount || 0)),
          thisPaymentAmount: payment.amount || 0,
          totalPaidAfterThis: cumulativePaidAtThisPoint,
          totalRemaining: Math.max(0, purePayable - cumulativePaidAtThisPoint),
        },
      };
    });

    // 8️⃣ Fetch expenses
    const earliestRent = rentRecords.length > 0
      ? rentRecords.reduce((earliest, r) => new Date(r.createdAt) < new Date(earliest.createdAt) ? r : earliest, rentRecords[0])
      : null;
    const latestRent = rentRecords.length > 0
      ? rentRecords.reduce((latest, r) => new Date(r.rentEndDate) > new Date(latest.rentEndDate) ? r : latest, rentRecords[0])
      : null;

    const expenseStartDate = earliestRent ? new Date(earliestRent.createdAt) : startDate;
    const expenseEndDate = latestRent ? new Date(latestRent.rentEndDate) : endDate;

    const expenses = await mongoose.model("FlatExpense").find({
      assignment: assignmentId,
      createdAt: { $gte: expenseStartDate, $lte: expenseEndDate },
    })
      .populate("flat", "flatNumber floorLabel")
      .populate("building", "buildingName")
      .sort({ createdAt: -1 })
      .lean();

    const formattedExpenses = expenses.map((expense) => ({
      _id: expense._id,
      serviceType: expense.serviceType,
      amount: expense.amount,
      date: expense.createdAt,
      includeInRent: expense.includeInRent,
      remark: expense.remark || "",
      flat: expense.flat,
      building: expense.building,
      status: expense.includeInRent ? "Included in Rent" : "Paid",
    }));

    // Calculate dynamic expenses for each rent
    const sortedRents = [...rentRecords].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));

    sortedRents.forEach((rent) => {
      const rentStart = new Date(rent.rentStartDate);
      const rentEnd = new Date(rent.rentEndDate);

      const rentExpenses = expenses.filter(exp => {
        const expDate = new Date(exp.expenseDate || exp.createdAt);
        if (exp.addEveryMonth) {
          return new Date(rent.rentEndDate) >= expDate;
        }
        return expDate >= rentStart && expDate <= rentEnd;
      });

      const dynamicExpenses = rentExpenses.reduce((sum, exp) => sum + (exp.amount || 0), 0);

      rent.expenses = dynamicExpenses;
      rent.totalPayable = calculateTotalPayable({
        baseRent: rent.baseRent || 0,
        previousBalance: rent.previousBalance || 0,
        maintenanceCharges: rent.maintenanceCharges || 0,
        expenses: dynamicExpenses,
        discountAmount: rent.discountAmount || 0,
        lateFeeAmount: rent.lateFeeAmount || 0,
      });
      rent.remainingBalance = Math.max(0, rent.totalPayable - (rent.totalPaid || 0));
      rent.hasPayments = Array.isArray(rent.payments) && rent.payments.length > 0;
      rent.hasExpenses = rentExpenses.length > 0;
      rent.expenseDetails = rentExpenses.map(exp => ({
        expenseId: exp._id,
        serviceType: exp.serviceType,
        amount: exp.amount,
        expenseDate: exp.expenseDate,
        createdAt: exp.createdAt,
        remark: exp.remark || ""
      }));
    });

    const rentDynamicValues = {};
    sortedRents.forEach(rent => {
      rentDynamicValues[rent._id.toString()] = {
        expenses: rent.expenses,
        totalPayable: rent.totalPayable,
        remainingBalance: rent.remainingBalance
      };
    });

    formattedPayments.forEach(payment => {
      const rentId = payment.rent?._id?.toString();
      if (rentId && rentDynamicValues[rentId]) {
        const dynamicVals = rentDynamicValues[rentId];
        if (payment.rent) {
          payment.rent.expenses = dynamicVals.expenses;
          payment.rent.totalPayable = dynamicVals.totalPayable;
          payment.rent.remainingBalance = dynamicVals.remainingBalance;
        }
        if (payment.rentPayableBreakdown) {
          payment.rentPayableBreakdown.expenses = dynamicVals.expenses;
          payment.rentPayableBreakdown.totalPayable = dynamicVals.totalPayable;
          payment.rentPayableBreakdown.totalRemaining = Math.max(0, dynamicVals.totalPayable - payment.rentPayableBreakdown.totalPaidAfterThis);
          payment.rentPayableBreakdown.paidDateIST = payment.createdAt ? moment(payment.createdAt).utcOffset("+05:30").format() : null;
        }
      }
    });

    const paymentsByRentId = {};
    formattedPayments.forEach(payment => {
      const rentId = payment.rent?._id?.toString();
      if (rentId) {
        if (!paymentsByRentId[rentId]) paymentsByRentId[rentId] = [];
        paymentsByRentId[rentId].push(payment);
      }
    });

    sortedRents.forEach(rent => {
      rent.payments = paymentsByRentId[rent._id.toString()] || [];
    });

    let onTimePayments = 0;
    let latePayments = 0;

    rentRecords.forEach((rent) => {
      if (rent.paymentStatus === "Paid" || rent.paymentStatus === "Late Paid" || rent.paymentStatus === "Partially Paid") {
        if (rent.lastPaymentDate && rent.rentDueDate) {
          if (new Date(rent.lastPaymentDate) <= new Date(rent.rentDueDate)) {
            onTimePayments++;
          } else {
            latePayments++;
          }
        } else if (rent.delayDays && rent.delayDays > 0) {
          latePayments++;
        } else {
          onTimePayments++;
        }
      }
    });

    const totalBaseRent = rentRecords.reduce((sum, rent) => sum + (rent.baseRent || 0), 0);
    const totalDiscount = rentRecords.reduce((sum, rent) => sum + (rent.discountAmount || 0), 0);
    const totalExpensesAmount = formattedExpenses.reduce((sum, exp) => sum + (exp.amount || 0), 0);
    const storedTotalPayable = rentRecords.reduce((sum, rent) => sum + (rent.totalPayable || 0), 0);
    const storedExpenses = rentRecords.reduce((sum, rent) => sum + (rent.expenses || 0), 0);
    const expenseDiff = totalExpensesAmount - storedExpenses;
    const totalPayable = storedTotalPayable + Math.max(0, expenseDiff);
    const totalPaid = rentRecords.reduce((sum, rent) => sum + (rent.totalPaid || 0), 0);
    const remainingBalance = totalPayable - totalPaid;
    const totalPaymentsAmount = payments.reduce((sum, payment) => sum + (payment.amount || 0), 0);
    const totalServiceCharges = formattedExpenses.reduce((sum, exp) => sum + (exp.amount || 0), 0);

    let monthlyBreakdown = null;
    if (!requestedMonth) {
      monthlyBreakdown = validMonths.map((month) => {
        const monthRents = sortedRents.filter((r) => (r.reportMonth ? r.reportMonth === month : r.month === month));
        const monthPayments = formattedPayments.filter((p) => {
          const rentForPayment = rentRecords.find(r => r._id.toString() === p.rent?._id?.toString());
          return (rentForPayment?.reportMonth ? rentForPayment.reportMonth === month : rentForPayment?.month === month);
        });
        const monthExpenses = formattedExpenses.filter((e) => {
          const expMonth = new Date(e.date).toLocaleString('en-US', { month: 'long' });
          return expMonth === month;
        });

        let monthPaymentStatus = "No Records";
        let isLatePayment = false;

        if (monthRents.length > 0) {
          const paidRents = monthRents.filter(r => r.paymentStatus === "Paid" || r.paymentStatus === "Late Paid" || r.paymentStatus === "Partially Paid");
          if (paidRents.length > 0) {
            isLatePayment = paidRents.some(r => {
              if (r.lastPaymentDate && r.rentDueDate) {
                return new Date(r.lastPaymentDate) > new Date(r.rentDueDate);
              }
              return r.delayDays && r.delayDays > 0;
            });
            monthPaymentStatus = isLatePayment ? "Late Payment" : "On Time";
          } else {
            monthPaymentStatus = monthRents[0].paymentStatus;
          }
        }

        return {
          month,
          year: requestedYear,
          rentPayment: monthRents.length > 0 ? {
            rentAmount: monthRents.reduce((sum, r) => sum + (r.baseRent || 0), 0),
            dueDate: monthRents[0]?.rentDueDate || null,
            paidDate: monthRents[0]?.lastPaymentDate || null,
            paymentMode: monthPayments.length > 0 ? monthPayments[0].paymentMethod : null,
            paymentStatus: monthPaymentStatus,
            isLatePayment,
          } : null,
          services: monthExpenses.map((e) => ({
            serviceType: e.serviceType,
            amount: e.amount,
            date: e.date,
            status: e.status,
            remark: e.remark,
          })),
          rentRecords: monthRents,
          payments: monthPayments,
          expenses: monthExpenses,
          summary: {
            baseRent: monthRents.reduce((sum, r) => sum + (r.baseRent || 0), 0),
            totalDiscount: monthRents.reduce((sum, r) => sum + (r.discountAmount || 0), 0),
            expenses: monthRents.reduce((sum, r) => sum + (r.expenses || 0), 0),
            serviceCharges: monthExpenses.reduce((sum, e) => sum + (e.amount || 0), 0),
            totalPayable: monthRents.reduce((sum, r) => sum + (r.totalPayable || 0), 0),
            totalPaid: monthRents.reduce((sum, r) => sum + (r.totalPaid || 0), 0),
            remainingBalance: monthRents.reduce((sum, r) => sum + (r.remainingBalance || 0), 0),
            paymentStatus: monthPaymentStatus,
          },
        };
      }).filter((m) => m.rentRecords.length > 0 || m.payments.length > 0 || m.expenses.length > 0);
    }

    const response = {
      assignment: {
        id: assignment._id,
        tenant: assignment.tenant,
        flat: assignment.flat,
        building: assignment.building,
        status: assignment.status,
        conditions: assignment.conditions,
        owner: assignment.owner,
        manager: assignment.manager,
      },
      filter: {
        month: requestedMonth || "All Months",
        year: requestedYear,
      },
      securityDeposit: (() => {
        const totalDeposit = assignment.securityDeposit?.totalDeposit || 0;
        const depositPaymentsList = assignment.securityDeposit?.payments || [];
        
        const sortedDepositPayments = [...depositPaymentsList].sort(
          (a, b) => new Date(a.createdAt) - new Date(b.createdAt)
        );

        let cumulativePaid = 0;
        const formattedDepositPayments = sortedDepositPayments.map(payment => {
          const paidBeforeThis = cumulativePaid;
          cumulativePaid += payment.amount || 0;

          let receivedBySignature = null;
          if (payment.receivedBy === "Owner" && payment.owner?.bankDetails?.signature) {
            receivedBySignature = payment.owner.bankDetails.signature;
          } else if (payment.receivedBy === "Manager" && payment.manager?.bankDetails?.signature) {
            receivedBySignature = payment.manager.bankDetails.signature;
          }

          return {
            paymentId: payment._id || "",
            paymentDate: payment.paymentDate || "",
            amount: payment.amount || 0,
            flat: payment.flat,
            building: payment.building,
            paymentMethod: payment.paymentMethod || "",
            transactionId: payment.transactionId || "",
            receivedBy: payment.receivedBy || "",
            receivedBySignature,
            remarks: payment.remarks || "",
            createdAt: payment.createdAt || "",
            depositBreakdown: {
              totalDeposit: totalDeposit,
              totalPaidBeforeThis: paidBeforeThis,
              thisPaymentAmount: payment.amount || 0,
              totalPaidAfterThis: cumulativePaid,
              totalRemaining: Math.max(0, totalDeposit - cumulativePaid),
            },
          };
        });

        formattedDepositPayments.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

        return {
          totalDeposit: totalDeposit,
          paidDeposit: assignment.securityDeposit?.paidDeposit || 0,
          remainingDeposit: assignment.securityDeposit?.remainingDeposit || 0,
          paymentStatus: assignment.securityDeposit?.paymentStatus || "Pending",
          payments: formattedDepositPayments,
        };
      })(),
      yearlyStats: !requestedMonth ? {
        year: requestedYear,
        onTimePayments,
        latePayments,
        totalPaymentsCount: onTimePayments + latePayments,
      } : undefined,
      summary: {
        totalBaseRent,
        totalDiscount,
        maintenanceCharges: assignment.conditions?.maintenanceCharges ?? assignment.flat?.maintenanceCharges ?? 0,
        totalAmount: totalBaseRent + (assignment.conditions?.maintenanceCharges ?? assignment.flat?.maintenanceCharges ?? 0),
        totalExpenses: totalExpensesAmount,
        totalServiceCharges,
        previousBalance: rentRecords.reduce((sum, rent) => sum + (rent.previousBalance || 0), 0),
        totalPayable,
        totalPaid,
        remainingBalance,
        carryForwardBalance: Math.max(0, totalPaid - totalPayable),
        totalPayments: totalPaymentsAmount,
        totalRentRecords: rentRecords.length,
        totalPaymentRecords: payments.length,
        totalExpenseRecords: expenses.length,
        onTimePayments: !requestedMonth ? onTimePayments : undefined,
        latePayments: !requestedMonth ? latePayments : undefined,
      },
      ...(requestedMonth
        ? {
          rentDetails: sortedRents,
          expenseDetails: formattedExpenses,
        }
        : {
          monthlyBreakdown,
        }),
    };

    return res
      .status(200)
      .json(ApiResponse.success(response, "Tenant report by assignment fetched successfully"));

  } catch (error) {
    console.error("❌ Error fetching tenant report by assignment:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch tenant report by assignment", error.message));
  }
});

// Get tenant agreement file by specific assignment
const tenantAgreementByAssignment = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const userType = req.userType;
    const { assignmentId } = req.params;

    // Only tenants can access their own agreement
    if (!user || (userType !== "tenant" && user.role !== "Tenant")) {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. Only tenants can view their agreement"));
    }

    if (!assignmentId) {
      return res.status(400).json(ApiResponse.error("Assignment ID is required"));
    }

    // 🆕 Get Assignment based on assignmentId
    const Assignment = mongoose.model("Assignment");
    const activeAssignment = await Assignment.findById(assignmentId)
      .populate("tenant", "fullName phone rehotraID")
      .populate("flat", "flatNumber floorLabel")
      .populate("building", "buildingName")
      .lean();

    if (!activeAssignment) {
      return res.status(404).json(ApiResponse.error("Assignment not found"));
    }

    if (activeAssignment.tenant?._id?.toString() !== user._id.toString()) {
      return res.status(403).json(ApiResponse.error("Access denied. You do not own this assignment."));
    }

    // Get agreement from Assignment.conditions
    const agreementUrl = activeAssignment.conditions?.agreement || null;

    if (!agreementUrl) {
      return res.status(404).json(ApiResponse.error("No agreement file found for this assignment"));
    }

    const response = {
      tenant: {
        id: activeAssignment.tenant._id,
        name: activeAssignment.tenant.fullName,
        phone: activeAssignment.tenant.phone,
        rehotraID: activeAssignment.tenant.rehotraID,
      },
      flat: activeAssignment.flat,
      building: activeAssignment.building,
      agreement: agreementUrl,
      conditions: {
        moveInDate: activeAssignment.conditions?.moveInDate,
        rentStartDate: activeAssignment.conditions?.rentStartDate,
        leaseType: activeAssignment.conditions?.leaseType,
        paymentMode: activeAssignment.conditions?.paymentMode,
      },
    };

    return res
      .status(200)
      .json(ApiResponse.success(response, "Agreement fetched successfully by assignment"));

  } catch (error) {
    console.error("❌ Error fetching tenant agreement by assignment:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch agreement by assignment", error.message));
  }
});

// Get settlement report by assignment id
const getSettlementReportByAssignment = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { assignmentId } = req.params;

    if (!user) {
      return res.status(401).json(ApiResponse.error("Unauthorized"));
    }

    if (!assignmentId) {
      return res.status(400).json(ApiResponse.error("Assignment ID is required"));
    }

    // Get the assignment
    const Assignment = mongoose.model("Assignment");
    const activeAssignment = await Assignment.findById(assignmentId)
      .populate("tenant", "fullName phone rehotraID profilePhoto")
      .populate("owner", "fullName phone rehotraID")
      .populate("manager", "fullName phone rehotraID")
      .populate("flat", "flatNumber floorLabel rent securityDeposit")
      .populate("building", "buildingName buildingCity buildingAddress propertyDirection")
      .lean();

    if (!activeAssignment) {
      return res.status(404).json(ApiResponse.error("Assignment not found"));
    }

    // Verify access
    const isOwner = activeAssignment.owner?._id?.toString() === user._id.toString();
    const isManager = activeAssignment.manager?._id?.toString() === user._id.toString();
    const isTenant = activeAssignment.tenant?._id?.toString() === user._id.toString();
    
    // Allow admin bypass if role exists
    const isAdmin = user.role === "Admin" || req.userType === "admin";

    if (!isOwner && !isManager && !isTenant && !isAdmin) {
      return res.status(403).json(ApiResponse.error("Access denied. You do not have permission to view this report."));
    }

    // Fetch the specific settlement
    const Settlement = mongoose.model("Settlement");
    const settlement = await Settlement.findOne({ assignmentId })
      .populate("createdBy", "fullName phone rehotraID role")
      .populate("escalatedBy", "fullName phone rehotraID role")
      .populate("reviewedByAdmin", "fullName phone role")
      .lean();

    if (!settlement) {
      return res.status(404).json(ApiResponse.error("Settlement report not found for this assignment"));
    }

    // Response formatting
    const response = {
      assignment: {
        id: activeAssignment._id,
        status: activeAssignment.status,
        conditions: activeAssignment.conditions,
        tenant: activeAssignment.tenant,
        flat: activeAssignment.flat,
        building: activeAssignment.building,
        owner: activeAssignment.owner,
        manager: activeAssignment.manager,
      },
      settlement: {
         id: settlement._id,
         status: settlement.status,
         paidAdvanceAmount: settlement.advanceAmount,
         totalDeductions: settlement.totalDeductions,
         finalAmount: settlement.finalAmount,
         deductions: settlement.deductions,
         timeline: {
             createdAt: settlement.createdAt,
             escalatedAt: settlement.escalatedAt,
             adminSentToTenantAt: settlement.adminSentToTenantAt,
             tenantResponseDueAt: settlement.tenantResponseDueAt,
             tenantRespondedAt: settlement.tenantRespondedAt,
             resolvedAt: settlement.resolvedAt
         },
         settlementContext: {
             createdByRole: settlement.createdByRole,
             tenantResponseAction: settlement.tenantResponseAction,
             tenantRejectionReason: settlement.tenantRejectionReason,
             resolutionSource: settlement.resolutionSource
         },
         users: {
             createdBy: settlement.createdBy,
             escalatedBy: settlement.escalatedBy,
             reviewedByAdmin: settlement.reviewedByAdmin,
         }
      }
    };

    return res
      .status(200)
      .json(ApiResponse.success(response, "Settlement report fetched successfully"));

  } catch (error) {
    console.error("❌ Error fetching settlement report by assignment:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch settlement report", error.message));
  }
});

// Get all settlements for a specific flat (past and present) with pagination
const getFlatSettlementHistory = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { flatId } = req.params;
    
    // Pagination parameters
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 10;
    const skip = (page - 1) * limit;

    if (!user) {
      return res.status(401).json(ApiResponse.error("Unauthorized"));
    }

    if (!flatId) {
      return res.status(400).json(ApiResponse.error("Flat ID is required"));
    }

    // Fetch the flat to verify access
    const flat = await mongoose.model("Flat").findById(flatId).populate("building").lean();

    if (!flat) {
      return res.status(404).json(ApiResponse.error("Flat not found"));
    }

    // Verify access
    const isAdmin = user.role === "Admin" || req.userType === "admin";
    const isOwner = flat.owner?.toString() === user._id.toString();
    const isManager = flat.manager?.toString() === user._id.toString();
    
    // Also check building manager access
    const isBuildingManager = flat.building?.manager?.toString() === user._id.toString();

    // Determine query based on role
    let query = { flatId };

    // If tenant, they can only see their own settlements
    if (user.role === "Tenant") {
      query.tenantId = user._id;
    } else if (!isOwner && !isManager && !isBuildingManager && !isAdmin) {
       // If not a privileged user, check if they were a past tenant of this flat
       query.tenantId = user._id;
    }

    // Fetch settlements from both models
    const SettlementModel = mongoose.model("Settlement");
    const LeaseSettlementModel = mongoose.model("LeaseSettlement");
    
    const [rentSettlements, leaseSettlements] = await Promise.all([
      SettlementModel.find(query)
        .populate("tenantId", "fullName phone rehotraID profilePhoto")
        .populate("assignmentId", "status conditions")
        .populate("createdBy", "fullName phone role")
        .populate("reviewedByAdmin", "fullName role")
        .lean(),
      LeaseSettlementModel.find(query)
        .populate("tenantId", "fullName phone rehotraID profilePhoto")
        .populate("leaseAgreementId", "leaseAmount leaseStartDate leaseEndDate")
        .populate("createdBy", "fullName phone role")
        .populate("reviewedByAdmin", "fullName role")
        .lean()
    ]);

    const rentSettlementsWithType = rentSettlements.map(s => ({
      ...s,
      type: "rent"
    }));

    const leaseSettlementsWithType = leaseSettlements.map(s => ({
      ...s,
      type: "lease"
    }));

    const allSettlements = [...rentSettlementsWithType, ...leaseSettlementsWithType];

    // Sort by createdAt desc
    allSettlements.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

    const totalCount = allSettlements.length;
    const paginatedSettlements = allSettlements.slice(skip, skip + limit);

    if (!paginatedSettlements || paginatedSettlements.length === 0) {
      return res.status(404).json(ApiResponse.error("No settlements found for this flat"));
    }

    // Response formatting
    const response = {
      flat: {
        id: flat._id,
        flatNumber: flat.flatNumber,
        floorLabel: flat.floorLabel,
        building: flat.building?.buildingName,
      },
      settlements: paginatedSettlements.map(s => {
        const isLease = s.type === "lease";
        return {
          id: s._id,
          type: s.type, // "lease" or "rent"
          assignmentId: isLease ? null : s.assignmentId?._id,
          leaseAgreementId: isLease ? s.leaseAgreementId?._id : null,
          tenant: s.tenantId,
          status: s.status,
          securityDepositAmount: isLease 
            ? s.leaseAgreementId?.leaseAmount || 0 
            : s.assignmentId?.conditions?.securityDepositAmount || 0,
          paidSecurityDepositAmount: isLease ? s.leaseAmountPaid : s.advanceAmount,
          totalDeductions: s.totalDeductions,
          finalAmount: s.finalAmount,
          deductions: s.deductions,
          timeline: {
            createdAt: s.createdAt,
            resolvedAt: s.resolvedAt
          },
          settlementContext: {
            createdByRole: s.createdByRole,
            resolutionSource: s.resolutionSource,
            tenantResponseAction: s.tenantResponseAction
          }
        };
      })
    };

    const pagination = {
      totalRecords: totalCount,
      currentPage: page,
      totalPages: Math.ceil(totalCount / limit),
      limit: limit
    };

    return res
      .status(200)
      .json(ApiResponse.success(response, "Flat settlement history fetched successfully", pagination));

  } catch (error) {
    console.error("❌ Error fetching flat settlement history:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch flat settlement history", error.message));
  }
});

// Get all settlements for all flats in a building with nested pagination
const getBuildingSettlementHistory = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { buildingId } = req.params;
    
    // Pagination parameters
    const flatPage = parseInt(req.query.flatPage) || 1;
    const flatLimit = parseInt(req.query.flatLimit) || 10;
    const flatSkip = (flatPage - 1) * flatLimit;
    
    const settlementPage = parseInt(req.query.settlementPage) || 1;
    const settlementLimit = parseInt(req.query.settlementLimit) || 10;
    const settlementSkip = (settlementPage - 1) * settlementLimit;

    if (!user) {
      return res.status(401).json(ApiResponse.error("Unauthorized"));
    }

    if (!buildingId) {
      return res.status(400).json(ApiResponse.error("Building ID is required"));
    }

    // Fetch the building to verify access
    const building = await mongoose.model("Building").findById(buildingId).lean();

    if (!building) {
      return res.status(404).json(ApiResponse.error("Building not found"));
    }

    // Verify access
    const isAdmin = user.role === "Admin" || req.userType === "admin";
    const isOwner = building.owner?.toString() === user._id.toString();
    const isManager = building.managers?.some(m => m.toString() === user._id.toString());

    if (!isOwner && !isManager && !isAdmin) {
      return res.status(403).json(ApiResponse.error("Access denied. Only owners or managers can view this building's settlements."));
    }

    const Flat = mongoose.model("Flat");
    const Settlement = mongoose.model("Settlement");

    // Count total flats
    const totalFlats = await Flat.countDocuments({ building: buildingId });

    // Fetch paginated flats
    const flats = await Flat.find({ building: buildingId })
      .select("flatNumber floorLabel")
      .skip(flatSkip)
      .limit(flatLimit)
      .lean();

    // Fetch settlements for each flat
    const flatsData = await Promise.all(flats.map(async (f) => {
      // Count total settlements for this flat
      const totalSettlements = await Settlement.countDocuments({ flatId: f._id });

      // Fetch paginated settlements for this flat
      const settlements = await Settlement.find({ flatId: f._id })
        .populate("tenantId", "fullName phone rehotraID profilePhoto")
        .populate("assignmentId", "status conditions")
        .populate("createdBy", "fullName phone role")
        .sort({ createdAt: -1 })
        .skip(settlementSkip)
        .limit(settlementLimit)
        .lean();

      return {
        ...f,
        // settlementsMeta: {
        //   totalRecords: totalSettlements,
        //   currentPage: settlementPage,
        //   totalPages: Math.ceil(totalSettlements / settlementLimit),
        //   limit: settlementLimit
        // },
        settlements: settlements.map(s => ({
          id: s._id,
          assignmentId: s.assignmentId?._id,
          tenant: s.tenantId,
          status: s.status,
          securityDepositAmount: s.assignmentId?.conditions?.securityDepositAmount || 0,
          paidSecurityDepositAmount: s.advanceAmount,
          totalDeductions: s.totalDeductions,
          finalAmount: s.finalAmount,
          deductions: s.deductions,
          timeline: {
            createdAt: s.createdAt,
            resolvedAt: s.resolvedAt
          },
          settlementContext: {
            createdByRole: s.createdByRole,
            resolutionSource: s.resolutionSource,
            tenantResponseAction: s.tenantResponseAction
          }
        })),
        settlementsMeta: {
          totalRecords: totalSettlements,
          currentPage: settlementPage,
          totalPages: Math.ceil(totalSettlements / settlementLimit),
          limit: settlementLimit
        },
      };
    }));

    const response = {
      building: {
        id: building._id,
        buildingName: building.buildingName,
        buildingCity: building.buildingCity
      },
      flats: flatsData
    };

    const meta = {
      flatsPagination: {
        totalRecords: totalFlats,
        currentPage: flatPage,
        totalPages: Math.ceil(totalFlats / flatLimit),
        limit: flatLimit
      }
    };

    return res
      .status(200)
      .json(ApiResponse.success(response, "Building settlement history fetched successfully", meta));

  } catch (error) {
    console.error("❌ Error fetching building settlement history:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch building settlement history", error.message));
  }
});

const processAndSendPaymentHistory = (res, { systemType, targetId, tenant, flat, building, allPayments, yearQuery, monthQuery, toIST }) => {
  const tz = "Asia/Kolkata";

  // Sort payments descending by payment date
  allPayments.sort((a, b) => new Date(b.paymentDate) - new Date(a.paymentDate));

  // Map each payment with year, month and formatted IST date
  const processedPayments = allPayments.map(p => {
    const m = moment(p.paymentDate).tz(tz);
    return {
      ...p,
      year: m.year(),
      month: m.format("MMMM"),
      monthNumber: m.month() + 1,
      paymentDate: toIST(p.paymentDate)
    };
  });

  // Apply optional filtering if query params provided
  let filteredPayments = processedPayments;

  if (yearQuery && yearQuery !== "All") {
    const numericYear = parseInt(yearQuery, 10);
    if (!isNaN(numericYear)) {
      filteredPayments = filteredPayments.filter(p => p.year === numericYear);
    }
  }

  if (monthQuery && monthQuery !== "All") {
    const queryStr = String(monthQuery).trim().toLowerCase();
    const queryNum = parseInt(queryStr, 10);

    const monthShorts = [
      "jan", "feb", "mar", "apr", "may", "jun",
      "jul", "aug", "sep", "oct", "nov", "dec"
    ];

    filteredPayments = filteredPayments.filter(p => {
      // 1. Check numeric match (e.g. 6 or "06" -> 6)
      if (!isNaN(queryNum) && queryNum >= 1 && queryNum <= 12) {
        if (p.monthNumber === queryNum) return true;
      }

      // 2. Check full name match ("june")
      if (p.month.toLowerCase() === queryStr) return true;

      // 3. Check short name match ("jun")
      const pShort = monthShorts[p.monthNumber - 1];
      if (pShort === queryStr) return true;

      return false;
    });
  }

  // Group filtered payments by Year and Month
  const groupedMap = {};
  filteredPayments.forEach(p => {
    const key = `${p.year}_${p.month}`;
    if (!groupedMap[key]) {
      groupedMap[key] = {
        year: p.year,
        month: p.month,
        monthNumber: p.monthNumber,
        totalPaidInMonth: 0,
        payments: []
      };
    }
    groupedMap[key].totalPaidInMonth += p.amount;
    groupedMap[key].payments.push({
      paymentId: p.paymentId,
      paymentType: p.paymentType,
      amount: p.amount,
      paymentDate: p.paymentDate,
      paymentMethod: p.paymentMethod,
      transactionId: p.transactionId,
      receiptNumber: p.receiptNumber,
      remarks: p.remarks,
      receivedBy: p.receivedBy
    });
  });

  const groupedPayments = Object.values(groupedMap).sort((a, b) => {
    if (b.year !== a.year) return b.year - a.year;
    return b.monthNumber - a.monthNumber;
  });

  const totalAmountPaid = filteredPayments.reduce((sum, p) => sum + p.amount, 0);

  return res.status(200).json(
    ApiResponse.success(
      {
        systemType,
        targetId,
        tenantInfo: tenant ? {
          tenantId: tenant._id,
          fullName: tenant.fullName,
          rehotraID: tenant.rehotraID || null,
          phone: tenant.phone || null,
          email: tenant.email || null,
          profilePhoto: tenant.profilePhoto || null
        } : null,
        flatInfo: flat ? {
          flatId: flat._id || null,
          flatNumber: flat.flatNumber || null,
          floorLabel: flat.floorLabel || null
        } : null,
        buildingInfo: building ? {
          buildingId: building._id || null,
          buildingName: building.buildingName || building.name || null
        } : null,
        summary: {
          totalPaymentsCount: filteredPayments.length,
          totalAmountPaid
        },
        groupedPayments
      },
      "Payment history retrieved successfully."
    )
  );
};

const getPaymentHistoryById = asyncHandler(async (req, res) => {
  try {
    const { id } = req.params;
    const { year: yearQuery, month: monthQuery } = req.query;

    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      return res
        .status(400)
        .json(ApiResponse.error("Valid ID (Assignment ID, PG Check-In ID, or Lease Agreement ID) is required"));
    }

    const tz = "Asia/Kolkata";
    const toIST = (date) => (date ? moment(date).tz(tz).toISOString(true) : null);

    // 1️⃣ Check Assignment (Rent System)
    const Assignment = mongoose.model("Assignment");
    const assignment = await Assignment.findById(id)
      .populate("tenant", "fullName profilePhoto rehotraID phone email")
      .populate("flat", "flatNumber floorLabel")
      .populate("building", "buildingName")
      .lean();

    if (assignment) {
      const Rent = mongoose.model("Rent");
      const Payment = mongoose.model("Payment");
      const SecurityDepositPayment = mongoose.model("SecurityDepositPayment");

      const rentRecords = await Rent.find({ assignment: id }).select("_id").lean();
      const rentIds = rentRecords.map(r => r._id);

      const [rentPayments, depositPayments] = await Promise.all([
        Payment.find({
          $or: [{ assignment: id }, { rent: { $in: rentIds } }]
        }).lean(),
        SecurityDepositPayment.find({ assignment: id }).lean()
      ]);

      const allPayments = [
        ...rentPayments.map(p => ({
          paymentId: p._id,
          paymentType: "Rent Payment",
          amount: p.amount || 0,
          paymentDate: p.paymentDate || p.createdAt,
          paymentMethod: p.paymentMethod || null,
          transactionId: p.transactionId || null,
          receiptNumber: p.receiptNumber || null,
          remarks: p.remarks || null,
          receivedBy: p.receivedBy || "Owner"
        })),
        ...depositPayments.map(p => ({
          paymentId: p._id,
          paymentType: "Security Deposit",
          amount: p.amount || 0,
          paymentDate: p.paymentDate || p.createdAt,
          paymentMethod: p.paymentMethod || null,
          transactionId: p.transactionId || null,
          receiptNumber: p.receiptNumber || null,
          remarks: p.remarks || null,
          receivedBy: p.receivedBy || "Owner"
        }))
      ];

      return processAndSendPaymentHistory(res, {
        systemType: "Rent",
        targetId: id,
        tenant: assignment.tenant,
        flat: assignment.flat,
        building: assignment.building,
        allPayments,
        yearQuery,
        monthQuery,
        toIST
      });
    }

    // 2️⃣ Check LeaseAgreement (Lease System)
    const LeaseAgreement = mongoose.model("LeaseAgreement");
    const lease = await LeaseAgreement.findById(id)
      .populate("tenant", "fullName profilePhoto rehotraID phone email")
      .populate("flat", "flatNumber floorLabel")
      .populate("building", "buildingName")
      .lean();

    if (lease) {
      const LeaseAmountPayment = mongoose.model("LeaseAmountPayment");
      const LeaseExpensePayment = mongoose.model("LeaseExpensePayment");
      const LeaseMaintenancePaymentRecord = mongoose.model("LeaseMaintenancePaymentRecord");

      const [leaseAmountPayments, leaseExpensePayments, leaseMaintPayments] = await Promise.all([
        LeaseAmountPayment.find({ leaseAgreement: id }).lean(),
        LeaseExpensePayment.find({ leaseAgreement: id }).lean(),
        LeaseMaintenancePaymentRecord.find({ leaseAgreement: id }).lean()
      ]);

      const allPayments = [
        ...leaseAmountPayments.map(p => ({
          paymentId: p._id,
          paymentType: "Lease Amount",
          amount: p.amount || 0,
          paymentDate: p.paymentDate || p.createdAt,
          paymentMethod: p.paymentMethod || null,
          transactionId: p.transactionId || null,
          receiptNumber: p.receiptNumber || null,
          remarks: p.remarks || null,
          receivedBy: p.receivedBy || "Owner"
        })),
        ...leaseExpensePayments.map(p => ({
          paymentId: p._id,
          paymentType: "Lease Expense",
          amount: p.amount || 0,
          paymentDate: p.paymentDate || p.createdAt,
          paymentMethod: p.paymentMode || p.paymentMethod || null,
          transactionId: p.transactionId || null,
          receiptNumber: p.receiptNumber || null,
          remarks: p.paymentNote || p.remarks || null,
          receivedBy: p.receivedBy || "Owner"
        })),
        ...leaseMaintPayments.map(p => ({
          paymentId: p._id,
          paymentType: "Lease Maintenance",
          amount: p.amount || 0,
          paymentDate: p.paymentDate || p.createdAt,
          paymentMethod: p.paymentMethod || null,
          transactionId: p.transactionId || null,
          receiptNumber: p.receiptNumber || null,
          remarks: p.remarks || null,
          receivedBy: p.receivedBy || "Owner"
        }))
      ];

      return processAndSendPaymentHistory(res, {
        systemType: "Lease",
        targetId: id,
        tenant: lease.tenant,
        flat: lease.flat,
        building: lease.building,
        allPayments,
        yearQuery,
        monthQuery,
        toIST
      });
    }

    // 3️⃣ Check PgCheckIn (PG System)
    const PgCheckIn = mongoose.model("PgCheckIn");
    const checkIn = await PgCheckIn.findById(id)
      .populate("tenant", "fullName profilePhoto rehotraID phone email")
      .populate("pgRoom", "roomNumber")
      .populate("pgBuilding", "name")
      .lean();

    if (checkIn) {
      const PgPayment = mongoose.model("PgPayment");
      const pgPayments = await PgPayment.find({ pgCheckIn: id }).lean();

      const allPayments = pgPayments.map(p => ({
        paymentId: p._id,
        paymentType: p.paymentType || "PG Payment",
        amount: p.amount || 0,
        paymentDate: p.paymentDate || p.createdAt,
        paymentMethod: p.paymentMode || p.paymentMethod || null,
        transactionId: p.transactionId || null,
        receiptNumber: p.receiptNumber || null,
        remarks: p.remarks || null,
        receivedBy: p.receivedBy || "Owner"
      }));

      return processAndSendPaymentHistory(res, {
        systemType: "PG",
        targetId: id,
        tenant: checkIn.tenant,
        flat: checkIn.pgRoom ? { _id: checkIn.pgRoom._id, flatNumber: checkIn.pgRoom.roomNumber } : null,
        building: checkIn.pgBuilding ? { _id: checkIn.pgBuilding._id, buildingName: checkIn.pgBuilding.name } : null,
        allPayments,
        yearQuery,
        monthQuery,
        toIST
      });
    }

    return res.status(404).json(ApiResponse.error("Record not found for given ID"));

  } catch (error) {
    console.error("❌ Error fetching payment history by ID:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch payment history", error.message));
  }
});

export const reportController = {
  getbuildings,
  getalltenants,
  getAllBuildingsTenants,
  getManagerAllBuildingsTenants,
  getsecurityDeposit,
  getAllBuildingsSecurityDeposit,
  buildingrentdashboard,
  rentdetails,
  allBuildingsRentDetails,
  managerbuildings,
  managerbuildingslist,
  managertenants,
  managerrentdashboard,
  managertenantsrentdetails,
  tenantsrentdetails,
  tenantagreement,
  managerAllBuildingsRentDetails,
  tenantReportByAssignment,
  tenantAgreementByAssignment,
  getSettlementReportByAssignment,
  getFlatSettlementHistory,
  getBuildingSettlementHistory,
  getPaymentHistoryById
};
