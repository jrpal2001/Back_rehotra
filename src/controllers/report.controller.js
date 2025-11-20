import mongoose from "mongoose";
import { asyncHandler } from "../utils/asyncHandler.js";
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
import Rent from "../models/rent.model.js";
import FlatExpense from "../models/flatExpense.model.js";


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
      .select("_id buildingName buildingCity buildingAddress totalFlats occupiedFlats vacantFlats")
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
        // Get tenant count for this building
        const totalTenants = await Tenant.countDocuments({
          building: b._id,
          isActiveTenant: true,
        });

        return {
          _id: b._id,
          buildingName: b.buildingName,
          buildingCity: b.buildingCity,
          buildingAddress: b.buildingAddress,

          totalFlats: b.totalFlats,
          occupiedFlats: b.occupiedFlats,
          emptyFlats: b.vacantFlats,

          totalTenants,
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

    if (user.role === "Manager" && building.manager?.toString() !== user._id.toString()) {
      return res.status(403).json(ApiResponse.error("Access denied."));
    }

    if (!["Owner", "Manager", "Admin"].includes(user.role)) {
      return res.status(403).json(ApiResponse.error("Access denied."));
    }

    // 4️⃣ Fetch all tenants (no .select())
    const tenants = await Tenant.find({
      building: buildingId,
      isActiveTenant: true,
    })
      .populate("owner", "fullName phone email")
      .populate("manager", "fullName phone email")
      .populate("building", "buildingName buildingCity buildingAddress")
      .populate("flat", "flatNumber floorLabel rent securityDeposit")
      .populate("rentHistory") // full history
      .lean();

    if (!tenants.length) {
      return res
        .status(200)
        .json(ApiResponse.success([], "No tenants found in this building"));
    }

    return res
      .status(200)
      .json(ApiResponse.success(tenants, "Tenants fetched successfully"));

  } catch (error) {
    console.error("❌ Error fetching tenants:", error);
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

    if (user.role === "Manager" && building.manager?.toString() !== user._id.toString()) {
      return res.status(403).json(ApiResponse.error("Access denied."));
    }

    if (!["Owner", "Manager", "Admin"].includes(user.role)) {
      return res.status(403).json(ApiResponse.error("Access denied."));
    }

    // 4️⃣ Fetch tenants with active status in this building
    const tenants = await Tenant.find({
      building: buildingId,
      isActiveTenant: true,
    })
      .populate("flat", "flatNumber floorLabel securityDeposit rent")
      .populate("owner", "fullName phone")
      .populate("manager", "fullName phone")
      .lean();

    if (!tenants.length) {
      return res
        .status(200)
        .json(ApiResponse.success([], "No tenants found in this building"));
    }

    // 5️⃣ Prepare Security Deposit Data
    const depositData = tenants.map((t) => ({
      tenantId: t._id,
      name: t.fullName,
      phone: t.phone,
      flatNumber: t.flat?.flatNumber || null,
      floor: t.flat?.floorLabel || null,

      totalDeposit: t.securityDeposit?.totalDeposit || 0,
      paidDeposit: t.securityDeposit?.paidDeposit || 0,
      remainingDeposit: t.securityDeposit?.remainingDeposit || 0,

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

const buildingrentdashboard = asyncHandler(async (req, res) => {
  try {
    const user = req.user;

    // 1️⃣ Only owners can access this dashboard
    if (!user || user.role !== "Owner") {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. Only owners can view this dashboard"));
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
    
    if (!validMonths.includes(requestedMonth)) {
      return res
        .status(400)
        .json(ApiResponse.error("Invalid month. Please provide a valid month name"));
    }

    // 3️⃣ Pagination setup
    const page = req.query.page ? Math.max(1, parseInt(req.query.page, 10)) : 1;
    const limit = req.query.limit ? Math.max(1, parseInt(req.query.limit, 10)) : 10;
    const skip = (page - 1) * limit;

    const buildingFilter = { owner: user._id };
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
        const flats = await Flat.find({ building: building._id }).lean();
        const totalFlats = flats.length;
        const occupiedFlats = flats.filter(f => !f.isAvailable).length;
        const emptyFlats = totalFlats - occupiedFlats;

        // Get rent records for this building for the specified month/year
        const rentRecords = await Rent.find({
          building: building._id,
          owner: user._id,
          month: requestedMonth,
          year: requestedYear
        }).lean();

        // Calculate total rent for this month
        const totalRentThisMonth = rentRecords.reduce((sum, rent) => sum + rent.totalPayable, 0);

        // Calculate total paid
        const totalPaid = rentRecords.reduce((sum, rent) => sum + rent.totalPaid, 0);

        // Count tenants who have paid (fully or partially)
        const paidTenantsCount = rentRecords.filter(rent => 
          rent.paymentStatus === "Paid" || rent.paymentStatus === "Partially Paid"
        ).length;

        // Count tenants who haven't paid
        const notPaidTenantsCount = rentRecords.filter(rent => 
          rent.paymentStatus === "Pending" || rent.paymentStatus === "Overdue"
        ).length;

        // Calculate collection percentage
        const collectionPercentage = totalRentThisMonth > 0 
          ? Math.round((totalPaid / totalRentThisMonth) * 100) 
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
          totalTenants: rentRecords.length
        };
      })
    );

    // 5️⃣ Calculate overall summary
    const overallSummary = {
      totalBuildings: buildings.length,
      totalFlats: buildingReports.reduce((sum, b) => sum + b.totalFlats, 0),
      totalOccupiedFlats: buildingReports.reduce((sum, b) => sum + b.occupiedFlats, 0),
      totalEmptyFlats: buildingReports.reduce((sum, b) => sum + b.emptyFlats, 0),
      totalRentThisMonth: buildingReports.reduce((sum, b) => sum + b.totalRentThisMonth, 0),
      totalPaid: buildingReports.reduce((sum, b) => sum + b.totalPaid, 0),
      totalTenants: buildingReports.reduce((sum, b) => sum + b.totalTenants, 0),
      totalPaidTenants: buildingReports.reduce((sum, b) => sum + b.paidTenantsCount, 0),
      totalNotPaidTenants: buildingReports.reduce((sum, b) => sum + b.notPaidTenantsCount, 0),
    };

    // Calculate overall collection percentage
    overallSummary.overallCollectionPercentage = overallSummary.totalRentThisMonth > 0
      ? `${Math.round((overallSummary.totalPaid / overallSummary.totalRentThisMonth) * 100)}%`
      : "0%";

    return res
      .status(200)
      .json(ApiResponse.success(
        {
          month: requestedMonth,
          year: requestedYear,
          summary: overallSummary,
          buildings: buildingReports
        },
        "Building rent dashboard fetched successfully",
        {
          pagination: {
            page,
            limit,
            totalPages: Math.ceil(totalBuildingsCount / limit),
            totalItems: totalBuildingsCount,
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
      building.manager?.toString() !== user._id.toString()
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

    const allowedStatuses = ["Pending", "Partially Paid", "Paid", "Overdue"];
    if (paymentStatus && !allowedStatuses.includes(paymentStatus)) {
      return res
        .status(400)
        .json(ApiResponse.error("Invalid paymentStatus value"));
    }

    const page = req.query.page ? Math.max(1, parseInt(req.query.page, 10)) : 1;
    const limit = req.query.limit ? Math.max(1, parseInt(req.query.limit, 10)) : 10;
    const skip = (page - 1) * limit;

    const rentFilter = {
      building: building._id,
      month: requestedMonth,
      year: requestedYear,
    };

    if (paymentStatus) rentFilter.paymentStatus = paymentStatus;
    if (user.role === "Owner") rentFilter.owner = user._id;
    if (user.role === "Manager") rentFilter.manager = user._id;

    const totalRentRecords = await Rent.countDocuments(rentFilter);

    const ownerPromise = Owner.findById(building.owner)
      .select("fullName rehotraID")
      .lean();
    const managerPromise = building.manager
      ? Manager.findById(building.manager).select("fullName rehotraID").lean()
      : null;

    const [ownerInfo, managerInfo, rentRecords] = await Promise.all([
      ownerPromise,
      managerPromise,
      Rent.find(rentFilter)
        .populate("tenant", "fullName profilePhoto rehotraID phone")
        .populate("flat", "flatNumber floorLabel")
        .populate("owner", "fullName rehotraID")
        .populate("manager", "fullName rehotraID")
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
    ]);

    const buildingInfo = {
      id: building._id,
      name: building.buildingName,
      ownerName: ownerInfo?.fullName || null,
      ownerRehotraId: ownerInfo?.rehotraID || null,
      managerName: managerInfo?.fullName || null,
      managerRehotraId: managerInfo?.rehotraID || null,
    };

    const rentDetails = rentRecords.map((rent) => ({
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
      expenses: rent.expenses || 0,
      totalAmount: rent.totalPayable,
      totalPaid: rent.totalPaid,
      remainingAmount: rent.remainingBalance,
      paymentStatus: rent.paymentStatus,
      paidDate: rent.lastPaymentDate,
      finalDate: rent.rentDueDate || rent.rentEndDate || null,
    }));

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

const managerbuildings = asyncHandler(async (req, res) => {
  try {
    const user = req.user;

    if (!user || user.role !== "Manager") {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. Only managers can view assigned buildings"));
    }

    console.log(`🔍 Fetching buildings for manager: ${user._id}`);
    
    const buildings = await Building.find({ manager: user._id })
      .select("_id buildingName buildingCity buildingAddress totalFlats occupiedFlats vacantFlats owner manager")
      .lean();

    console.log(`📊 Found ${buildings.length} building(s) for manager ${user._id}`);
    
    if (buildings.length > 0) {
      console.log(`Buildings:`, buildings.map(b => ({ id: b._id, name: b.buildingName, manager: b.manager })));
    }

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
        const totalTenants = await Tenant.countDocuments({
          building: b._id,
          isActiveTenant: true,
        });

        return {
          _id: b._id,
          buildingName: b.buildingName,
          buildingCity: b.buildingCity,
          buildingAddress: b.buildingAddress,
          totalFlats: b.totalFlats,
          occupiedFlats: b.occupiedFlats,
          emptyFlats: b.vacantFlats,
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

export const reportController = {
getbuildings,
getalltenants,
getsecurityDeposit,
buildingrentdashboard,
rentdetails,
managerbuildings
};