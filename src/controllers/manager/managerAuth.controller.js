import mongoose from "mongoose";
import moment from "moment";
import { asyncHandler } from "../../utils/asyncHandler.js";
import { ApiResponse } from "../../utils/ApiResponse.js";
import { ApiError } from "../../utils/ApiError.js";
import { Manager } from "../../models/users/Manager.model.js";
import { deleteObjectByUrl } from "../../utils/Aws/deletObject.js";
import BuildingModel from "../../models/Building.model.js";
import FlatModel from "../../models/Flat.model.js";
import { User } from "../../models/users/User.model.js";
import { Tenant } from "../../models/users/Tenant.model.js";
import Rent from "../../models/rent.model.js";
import Payment from "../../models/payment.model.js";
import Assignment from "../../models/Assignment.model.js";
import { LeaseAgreement } from "../../lease/LeaseAgreement.model.js";
import { MaintenancePayment } from "../../lease/LeasePayment.model.js";
import { leaseService } from "../../lease/lease.service.js";
import {
  calculatePaymentDeadline,
  isPaymentLate,
  isPaymentOnTime,
  calculateDaysLate,
  isDeadlinePassed
} from "../../utils/rentUtils.js";

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

// ==========================================
// 🛠️ Shared Helper: Fetch Manager Rents with Dashboard Logic
// ==========================================
const fetchManagerDashboardRents = async (req, res, type) => {
  const user = req.user;
  const { search = "", page = 1, limit = 10, month, year } = req.query;

  if (!user || user.role !== "Manager") {
    throw new ApiError(403, "Only managers can access this data");
  }

  const managerRecord = await Manager.findById(user._id)
    .select("owner managedFlats assignedProperties")
    .lean();
  if (!managerRecord) {
    throw new ApiError(404, "Manager record not found");
  }

  // Get Assigned Flats
  const assignedFlatIds = new Set();
  if (managerRecord.managedFlats?.length) {
    managerRecord.managedFlats.forEach((id) => assignedFlatIds.add(id.toString()));
  }
  if (managerRecord.assignedProperties?.length) {
    managerRecord.assignedProperties.forEach((prop) => {
      if (prop.flats?.length) {
        prop.flats.forEach((id) => assignedFlatIds.add(id.toString()));
      }
    });
  }
  const assignedFlatObjectIds = Array.from(assignedFlatIds).map(id => new mongoose.Types.ObjectId(id));

  // Parse Month/Year
  const now = new Date();
  const yearInt = year ? parseInt(year, 10) : now.getFullYear();
  let monthName;

  if (!month) {
    monthName = MONTH_NAMES[now.getMonth()];
  } else {
    const monthNum = parseInt(month, 10);
    if (!isNaN(monthNum) && monthNum >= 1 && monthNum <= 12) {
      monthName = MONTH_NAMES[monthNum - 1];
    } else {
      monthName = MONTH_NAMES.find((n) => n.toLowerCase() === month.toLowerCase()) || MONTH_NAMES[now.getMonth()];
    }
  }

  // Logic: Prepaid=Current, Postpaid=Next
  const monthIndex = MONTH_NAMES.indexOf(monthName);
  const currentMoment = moment({ year: yearInt, month: monthIndex });
  const prevMoment = currentMoment.clone().subtract(1, "month");

  const monthsToFetch = [
    { month: currentMoment.format("MMMM"), year: currentMoment.year() },
    { month: prevMoment.format("MMMM"), year: prevMoment.year() }
  ];

  // Base Query
  let query = {
    flat: { $in: assignedFlatObjectIds },
    $and: [
      { $or: monthsToFetch.map(m => ({ month: m.month, year: m.year })) },
      { $or: [
        { status: "Active" },
        { status: { $exists: false } },
      ]}
    ]
  };

  // Search Logic
  const searchTrimmed = search.trim();
  if (searchTrimmed) {
    const buildingMatches = await BuildingModel.find({
      owner: managerRecord.owner,
      buildingName: { $regex: searchTrimmed, $options: "i" },
    }).select("_id").lean();

    const tenantMatches = await Tenant.find({
      owner: managerRecord.owner,
      fullName: { $regex: searchTrimmed, $options: "i" },
    }).select("_id").lean();

    const flatMatches = await FlatModel.find({
      _id: { $in: assignedFlatObjectIds },
      $or: [
        { building: { $in: buildingMatches.map((b) => b._id) } },
        { tenant: { $in: tenantMatches.map((t) => t._id) } },
        { flatNumber: { $regex: searchTrimmed, $options: "i" } },
        { flatType: { $regex: searchTrimmed, $options: "i" } },
      ],
    }).select("_id").lean();

    query.flat = { $in: flatMatches.map(f => f._id) };
  }

  // Fetch Candidates
  const allRents = await Rent.find(query)
    .populate({
      path: "flat",
      select: "_id flatNumber flatType floorNumber floorLabel layoutDetails leaseAmount leaseMaintenanceAmount usageType",
      populate: {
        path: "building",
        select: "_id buildingName floors owner",
        populate: { path: "owner", select: "_id fullName" },
      },
    })
    .populate("tenant", "fullName phone conditions leaseStart refreshTokens")
    .populate("assignment", "conditions status")
    .lean();

  // Filter Logic Helper (Same as Owner)
  // Filter Logic Helper
  const isForTargetMonth = (rent, dashMonth, dashYear) => {
    // ✅ Logic Update: Always match Rent's stored Month/Year
    const rentMonth = rent.month;
    const rentYear = rent.year;
    return rentMonth === dashMonth && rentYear === dashYear;
  };

  let filteredRents = allRents.filter(r => isForTargetMonth(r, monthName, yearInt));

  // Type Filter
  switch (type) {
    case "received":
      filteredRents = filteredRents.filter(r => (r.totalPaid || 0) > 0 && r.flat?.usageType !== "Lease");
      break;
    case "pending":
      filteredRents = filteredRents.filter(r => (r.remainingBalance || 0) > 0 && r.flat?.usageType !== "Lease");
      break;
  }

  // Pagination & Sorting (Sort by lastPaymentDate descending for received, dueDate ascending for pending)
  const total = filteredRents.length;
  // Calculate total amount sum based on type
  let specificTotalAmount = 0;
  if (type === 'received') {
    specificTotalAmount = filteredRents.reduce((sum, r) => sum + (r.totalPaid || 0), 0);
    filteredRents.sort((a, b) => new Date(b.lastPaymentDate || 0) - new Date(a.lastPaymentDate || 0));
  } else if (type === 'pending') {
    specificTotalAmount = filteredRents.reduce((sum, r) => sum + (r.remainingBalance || 0), 0);
    filteredRents.sort((a, b) => new Date(a.rentDueDate || 0) - new Date(b.rentDueDate || 0));
  } else {
    // Total
    filteredRents.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
  }

  const currentPage = Math.max(parseInt(page, 10) || 1, 1);
  const perPage = Math.max(parseInt(limit, 10) || 10, 1);
  const skip = (currentPage - 1) * perPage;
  const paginatedRents = filteredRents.slice(skip, skip + perPage);

  const leaseFlats = paginatedRents.filter(r => r.flat?.usageType === "Lease");
  const activeLeases = leaseFlats.length
    ? await LeaseAgreement.find({ flat: { $in: leaseFlats.map(r => r.flat._id) }, status: "Active" }).lean()
    : [];
  const leaseMap = new Map();
  activeLeases.forEach(l => leaseMap.set(l.flat.toString(), l));

  const safe = (val, fallback = "") => (val === null || val === undefined ? fallback : val);
  const getBhkLabel = (flat) => {
    if (!flat) return "";
    if (flat.flatType === "1RK") return "1 RK";
    if (flat.flatType === "BHK") {
      const count = flat?.layoutDetails?.bedroomCount || 1;
      return `${count} BHK`;
    }
    return flat.flatType || "";
  };

  const list = paginatedRents.map((rent) => {
    const flat = rent.flat;
    const floorMeta = flat?.building?.floors?.find(
      (floor) => floor.floorNumber === flat?.floorNumber
    );

    const rentStatus = rent.status === "Cancelled" ? "Closed" : rent.status || "Active";
    const assignedDate = rent.tenant?.conditions?.moveInDate || rent.tenant?.leaseStart || rent.rentStartDate || null;
    const unassignedDate = rent.status === "Cancelled" ? rent.updatedAt : null;
    const lease = flat ? leaseMap.get(flat._id.toString()) : null;

    const paymentMode =
  rent.assignment?.conditions?.paymentMode ||
  rent.tenant?.conditions?.paymentMode;
    return {
      flatId: flat?._id || "",
      flatNumber: safe(flat?.flatNumber),
      flatType: safe(flat?.flatType), // ✅ Added flatType
      leaseAmount: flat?.leaseAmount || 0,
      leaseMaintenanceAmount: flat?.leaseMaintenanceAmount || 0,
      usageType: flat?.usageType || "Rent",
      isLease: flat?.usageType === "Lease",
      roomType: getBhkLabel(flat),
      ...(flat?.flatType === "BHK" && { layoutDetails: flat?.layoutDetails || null }),
      floorNumber: safe(flat?.floorNumber, 0),
      floorLabel: safe(floorMeta?.floorLabel || flat?.floorLabel),
      building: {
        buildingId: flat?.building?._id || "",
        buildingName: safe(flat?.building?.buildingName),
      },
      manager: { managerId: user._id, managerName: safe(user.fullName) },
      owner: {
        ownerId: flat?.building?.owner?._id || "",
        ownerName: safe(flat?.building?.owner?.fullName),
      },
      tenant: {
        tenantId: rent.tenant?._id || "",
        tenantName: safe(rent.tenant?.fullName),
        // paymentMode
      },
      rent: {
        totalPayable: rent.totalPayable || 0,
        totalPaid: rent.totalPaid || 0,
        remainingBalance: rent.remainingBalance || 0,
        paymentStatus: rent.paymentStatus || "Pending",
        paidByAdvance: rent.paidByAdvance || false,
        carryForwardBalance: rent.carryForwardBalance || 0,
        lastPaymentDate: rent.lastPaymentDate || null,
        dueDate: rent.rentDueDate || null,
        // paymentMode
      },
      assignedDate: assignedDate,
      unassignedDate: unassignedDate,
      assignmentId: rent.assignment?._id || rent.assignment || "",
      status: rentStatus,
      receivedAmount: rent.totalPaid || 0,
      pendingAmount: rent.remainingBalance || 0,
      isPaid: rent.paymentStatus === "Paid" || rent.paymentStatus === "Late Paid",
      paymentMode,
      assignmentStatus: lease ? lease.status : (rent.assignment?.status || "Active"),
      isLoggedIn: Boolean(rent.tenant?.refreshTokens && rent.tenant.refreshTokens.length > 0)
    };
  });

  const responseMeta = {
    page: currentPage,
    limit: perPage,
    total,
    totalPages: Math.ceil(total / perPage),
    selectedMonth: monthName,
    selectedYear: yearInt,
  };

  if (type === 'received') responseMeta.totalReceivedAmount = specificTotalAmount;
  if (type === 'pending') responseMeta.totalPendingAmount = specificTotalAmount;

  return res.status(200).json(ApiResponse.success(list, `${type} rents fetched successfully`, responseMeta));
};

// const managerLogin = asyncHandler(async (req, res) => {
// });
const managerProfile = asyncHandler(async (req, res) => {
  try {
    const user = req.user;

    if (!user || user.role !== "Manager") {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. Only managers can view this profile."));
    }

    const manager = await Manager.findById(user._id)
      .populate("owner", "fullName phone email")
      .populate("managedBuildings", "buildingName buildingCity totalFlats propertyDirection")
      .populate("managedFlats", "flatNumber floorLabel isAvailable")
      .populate({
        path: "assignedProperties.building",
        select: "buildingName buildingCity buildingAddress totalFlats propertyDirection"
      })
      .populate({
        path: "assignedProperties.flats",
        select: "flatNumber floorLabel isAvailable"
      })
      .lean();

    if (!manager) {
      return res.status(404).json(ApiResponse.error("Manager not found."));
    }

    // ⭐ Convert all nullable fields → ""
    manager.profilePhoto = manager.profilePhoto || "";
    manager.idProof = manager.idProof || "";
    manager.addressProof = manager.addressProof || "";
    manager.panCard = manager.panCard || "";
    manager.dateOfBirth = manager.dateOfBirth ? manager.dateOfBirth : "";
    manager.religion = manager.religion || "";

    // ⭐ NEW → Add education & occupation
    manager.education = manager.education || "";
    manager.occupation = manager.occupation || "";

    // ⭐ FIX: BANK DETAILS EMPTY VALUES
    manager.bankDetails = {
      bankName: manager.bankDetails?.bankName || "",
      accountNumber: manager.bankDetails?.accountNumber || "",
      ifscCode: manager.bankDetails?.ifscCode || "",
      accountHolderName: manager.bankDetails?.accountHolderName || "",
      upiId: manager.bankDetails?.upiId || "",
      signature: manager.bankDetails?.signature || "",
    };

    return res.status(200).json(
      ApiResponse.success(manager, "Manager profile fetched successfully")
    );

  } catch (error) {
    console.error("❌ Error fetching manager profile:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch manager profile", error.message));
  }
});


//Edit Manager Profile (by ID)

const managerEditProfile = asyncHandler(async (req, res) => {
  try {
    const { id } = req.params;
    const user = req.user;

    if (!user || user.role !== "Manager" || user._id.toString() !== id.toString()) {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. You can edit only your profile."));
    }

    const currentManager = await Manager.findById(id);
    if (!currentManager) {
      return res.status(404).json(ApiResponse.error("Manager not found."));
    }

    // ✅ Handle file uploads (all document types)
    if (req.s3Uploads) {
      // Handle direct file fields
      if (req.s3Uploads.profilePhoto) {
        req.body.profilePhoto = Array.isArray(req.s3Uploads.profilePhoto)
          ? req.s3Uploads.profilePhoto[0].url
          : req.s3Uploads.profilePhoto.url;
        if (currentManager.profilePhoto) await deleteObjectByUrl(currentManager.profilePhoto);
      }

      if (req.s3Uploads.panCard) {
        req.body.panCard = Array.isArray(req.s3Uploads.panCard)
          ? req.s3Uploads.panCard[0].url
          : req.s3Uploads.panCard.url;
        if (currentManager.panCard) await deleteObjectByUrl(currentManager.panCard);
      }

      if (req.s3Uploads.idProof) {
        req.body.idProof = Array.isArray(req.s3Uploads.idProof)
          ? req.s3Uploads.idProof[0].url
          : req.s3Uploads.idProof.url;
        if (currentManager.idProof) await deleteObjectByUrl(currentManager.idProof);
      }

      if (req.s3Uploads.addressProof) {
        req.body.addressProof = Array.isArray(req.s3Uploads.addressProof)
          ? req.s3Uploads.addressProof[0].url
          : req.s3Uploads.addressProof.url;
        if (currentManager.addressProof) await deleteObjectByUrl(currentManager.addressProof);
      }

      // Handle nested bankDetails.signature file upload
      if (req.s3Uploads.bankDetails?.signature) {
        if (!req.body.bankDetails) req.body.bankDetails = {};
        req.body.bankDetails.signature = Array.isArray(req.s3Uploads.bankDetails.signature)
          ? req.s3Uploads.bankDetails.signature[0].url
          : req.s3Uploads.bankDetails.signature.url;
        if (currentManager.bankDetails?.signature) await deleteObjectByUrl(currentManager.bankDetails.signature);
      }
    }

    // ✅ Parse bankDetails from form-data (handles bracket notation like bankDetails[bankName])
    const bankDetailKeys = ["bankName", "accountNumber", "ifscCode", "accountHolderName", "upiId"];
    const bankDetailsFromBrackets = {};

    for (const key of bankDetailKeys) {
      const bracketKey = `bankDetails[${key}]`;
      if (req.body[bracketKey]) {
        bankDetailsFromBrackets[key] = req.body[bracketKey];
        delete req.body[bracketKey]; // Clean up flat keys
      }
    }

    if (Object.keys(bankDetailsFromBrackets).length > 0) {
      req.body.bankDetails = {
        ...(req.body.bankDetails || {}),
        ...bankDetailsFromBrackets,
      };
    }

    // ✅ Update manager data
    const updatedManager = await Manager.findByIdAndUpdate(id, req.body, {
      new: true,
      runValidators: true,
    })
      .select("-refreshToken")
      .lean();

    if (!updatedManager) {
      return res.status(404).json(ApiResponse.error("Manager not found."));
    }

    return res
      .status(200)
      .json(ApiResponse.success(updatedManager, "Manager profile updated successfully"));

  } catch (error) {
    console.error("❌ Error updating manager profile:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to update manager profile", error.message));
  }
});

//
// 🗑️ 3️⃣ Delete Manager Profile (by ID)
//
const managerDeleteProfile = asyncHandler(async (req, res) => {
  try {
    const { id } = req.params;
    const user = req.user;

    if (!user || user.role !== "Manager" || user._id.toString() !== id.toString()) {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. You can delete only your profile."));
    }

    const deletedManager = await Manager.findByIdAndDelete(id);

    if (!deletedManager) {
      return res.status(404).json(ApiResponse.error("Manager not found."));
    }

    // Delete S3 files
    if (deletedManager.profilePhoto) await deleteObjectByUrl(deletedManager.profilePhoto);
    if (deletedManager.idProof) await deleteObjectByUrl(deletedManager.idProof);
    if (deletedManager.addressProof) await deleteObjectByUrl(deletedManager.addressProof);
    if (deletedManager.panCard) await deleteObjectByUrl(deletedManager.panCard);
    if (deletedManager.bankDetails?.signature) await deleteObjectByUrl(deletedManager.bankDetails.signature);

    return res
      .status(200)
      .json(ApiResponse.success("Manager profile deleted successfully"));
  } catch (error) {
    console.error("❌ Error deleting manager profile:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to delete manager profile", error.message));
  }
});

const getManagerResponsibilities = asyncHandler(async (req, res) => {
  const responsibilities =
    Object.keys(Manager.schema.obj.responsibilities);

  return res.status(200).json(
    ApiResponse.success(
      { responsibilities },
      "Responsibilities fetched successfully"
    )
  );
});

const getManagerDashboard = asyncHandler(async (req, res) => {
  const user = req.user;
  const userType = req.userType?.toLowerCase();

  // ================================
  // 1️⃣ Access Validation
  // ================================
  if (!user || userType !== "manager") {
    throw new ApiError(403, "Only managers can access this dashboard");
  }

  const manager = await Manager.findById(user._id).lean();

  if (!manager) {
    throw new ApiError(404, "Manager not found");
  }

  const ownerId = manager.owner;
  const managedBuildingIds = manager.managedBuildings || [];
  const managedFlatIds = manager.managedFlats || [];

  // ================================
  // 2️⃣ Handle Month & Year
  // ================================
  let { month, year } = req.query;
  const now = new Date();

  const yearInt = year ? parseInt(year, 10) : now.getFullYear();
  let monthName;

  if (!month) {
    monthName = MONTH_NAMES[now.getMonth()];
  } else {
    const monthNum = parseInt(month, 10);
    if (!isNaN(monthNum) && monthNum >= 1 && monthNum <= 12) {
      monthName = MONTH_NAMES[monthNum - 1];
    } else {
      const lower = month.toLowerCase();
      monthName =
        MONTH_NAMES.find((m) => m.toLowerCase() === lower) ||
        MONTH_NAMES[now.getMonth()];
    }
  }

  // ================================
  // 3️⃣ Flat Statistics (Manager Only - filtered by period)
  // ================================
  // Calculate the end of the requested month to filter flats that existed by that time
  const monthIndex = MONTH_NAMES.indexOf(monthName);
  const periodEndDate = new Date(yearInt, monthIndex + 1, 0, 23, 59, 59, 999); // Last day of requested month

  const flats = await FlatModel.find({
    owner: ownerId,
    _id: { $in: managedFlatIds },
  }).select("_id isAvailable createdAt");

  const totalFlats = flats.length;
  const occupiedFlats = flats.filter((f) => !f.isAvailable).length;
  const emptyFlats = totalFlats - occupiedFlats;

  const occupancyPercent =
    totalFlats > 0 ? Math.round((occupiedFlats / totalFlats) * 100) : 0;

  // Get IDs of currently occupied managed flats
  const occupiedManagedFlatIds = flats.filter((f) => !f.isAvailable).map((f) => f._id);
  const allManagedFlatIds = flats.map((f) => f._id);

  // ================================
  // 4️⃣ Rent Stats (Logic: Prepaid=Current, Postpaid=Previous)
  // ================================

  // Calculate Target Months for Fetching
  const currentMoment = moment({ year: yearInt, month: monthIndex });
  const prevMoment = currentMoment.clone().subtract(1, "month");
  const prevPrevMoment = currentMoment.clone().subtract(2, "month");

  // We need data for 3 months: M, M-1, M-2
  const monthsToFetch = [
    { month: currentMoment.format("MMMM"), year: currentMoment.year() },
    { month: prevMoment.format("MMMM"), year: prevMoment.year() },
    { month: prevPrevMoment.format("MMMM"), year: prevPrevMoment.year() },
  ];

  // Fetch ALL rents for these 3 months
  let allRents = await Rent.find({
    owner: ownerId,
    flat: { $in: allManagedFlatIds },
    $and: [
      { $or: monthsToFetch.map(m => ({ month: m.month, year: m.year })) },
      { $or: [
        { status: "Active" },
        { status: { $exists: false } },
      ]}
    ]
  }).select(
    "flat totalPayable totalPaid remainingBalance rentDueDate lastPaymentDate status expenses discountAmount tenant month year baseRent maintenanceCharges"
  ).populate("tenant", "conditions")
   .populate("assignment", "conditions")
   .populate("flat", "usageType")
   .lean();

  // Filter out Lease flats for Rent/Payments/Discount metrics
  allRents = allRents.filter(r => r.flat?.usageType !== "Lease");


  // --- Helper to check if rent belongs to the Dashboard Month ---
  const isForDashboardMonth = (rent, dashMonth, dashYear) => {
    // ✅ Logic Update: Always match Rent's stored `month` and `year`
    const rentMonth = rent.month;
    const rentYear = rent.year;
    return rentMonth === dashMonth && rentYear === dashYear;
  };

  // 1. Current Month Rents (Prepaid M + Postpaid M-1)
  const currentMonthRents = allRents.filter(r => isForDashboardMonth(r, monthName, yearInt));

  // 2. Last Month Rents (Prepaid M-1 + Postpaid M-2)
  const lastMonthNameComputed = prevMoment.format("MMMM");
  const lastMonthYearComputed = prevMoment.year();
  const lastMonthRents = allRents.filter(r => isForDashboardMonth(r, lastMonthNameComputed, lastMonthYearComputed));


  // --- Calculate Metrics ---

  // Current Month Total Rent (Generated Amount - excluding arrears)
  const currentMonthTotalRent = currentMonthRents.reduce((s, r) => {
    const amount =
      (r.baseRent || 0) +
      (r.maintenanceCharges || 0) +
      (r.expenses || 0) -
      (r.discountAmount || 0);
    return s + amount;
  }, 0);

  // Received
  const currentMonthReceivedRent = currentMonthRents.reduce(
    (s, r) => s + (r.totalPaid || 0),
    0
  );

  // Remaining
  const currentMonthRemainingRent = currentMonthRents.reduce((s, r) => {
    return s + (r.remainingBalance || 0);
  }, 0);


  // Last Month Remaining
  const lastMonthRemainingRent = lastMonthRents.reduce(
    (s, r) => s + (r.remainingBalance || 0),
    0
  );

  const totalDiscountGivenMonthly = currentMonthRents.reduce(
    (s, r) => s + (r.discountAmount || 0),
    0
  );
  const discountFlatIds = [...new Set(
    currentMonthRents.filter(r => (r.discountAmount || 0) > 0).map(r => r.flat?._id?.toString() || r.flat?.toString())
  )];
  const discountFlats = discountFlatIds.length;

  // Last Month Total (for percentage)
  const lastMonthTotalRent = lastMonthRents.reduce((s, r) => {
    const amount =
      (r.baseRent || 0) +
      (r.maintenanceCharges || 0) +
      (r.expenses || 0) -
      (r.discountAmount || 0);
    return s + amount;
  }, 0);


  // Counts
  const uniqueFlatIds = [...new Set(currentMonthRents.map(r => r.flat?._id?.toString() || r.flat?.toString()))];
  const totalRentFlats = uniqueFlatIds.length;

  const receivedFlatIds = [...new Set(
    currentMonthRents.filter(r => r.totalPaid > 0).map(r => r.flat?._id?.toString() || r.flat?.toString())
  )];
  const receivedRentFlats = receivedFlatIds.length;

  const remainingFlatIds = [...new Set(
    currentMonthRents.filter(r => (r.remainingBalance || 0) > 0).map(r => r.flat?._id?.toString() || r.flat?.toString())
  )];
  const remainingRentFlats = remainingFlatIds.length;

  const lastMonthRemainingFlatIds = [...new Set(
    lastMonthRents.filter(r => (r.remainingBalance || 0) > 0).map(r => r.flat?._id?.toString() || r.flat?.toString())
  )];
  const lastMonthRemainingFlats = lastMonthRemainingFlatIds.length;


  // Percentages
  const receivedPercent =
    currentMonthTotalRent > 0
      ? Math.min(100, Math.round(
        (currentMonthReceivedRent / currentMonthTotalRent) * 100
      ))
      : 0;

  const remainingPercent =
    currentMonthTotalRent > 0
      ? Math.round(
        (currentMonthRemainingRent / currentMonthTotalRent) * 100
      )
      : 0;

  const lastMonthPercent =
    lastMonthTotalRent > 0
      ? Math.round(
        (lastMonthRemainingRent / lastMonthTotalRent) * 100
      )
      : 0;


  // On-Time vs Late (Current Month Rents)
  const onTimeFlatIds = new Set();
  const lateFlatIds = new Set();
  let onTimeAmount = 0;
  let lateAmount = 0;

  // Iterate currentMonthRents
  currentMonthRents.forEach((r) => {
    const flatIdStr = r.flat?._id?.toString() || r.flat?.toString();
    const paymentMode = r.assignment?.conditions?.paymentMode || r.tenant?.conditions?.paymentMode || "Postpaid";

    if (r.totalPaid > 0) {
      if (isPaymentOnTime(r, paymentMode)) {
        onTimeFlatIds.add(flatIdStr);
        onTimeAmount += r.totalPaid || 0;
      } else {
        lateFlatIds.add(flatIdStr);
        lateAmount += r.totalPaid || 0;
      }
    }
  });

  const onTimeCount = onTimeFlatIds.size;
  const lateCount = lateFlatIds.size;
  const totalPaidRentsCount = onTimeCount + lateCount;

  const onTimePercent =
    totalPaidRentsCount > 0
      ? Math.round((onTimeCount / totalPaidRentsCount) * 100)
      : 0;

  const latePercent =
    totalPaidRentsCount > 0
      ? Math.round((lateCount / totalPaidRentsCount) * 100)
      : 0;

  // ================================
  // 5️⃣ Lease Maintenance Stats (Manager)
  // ================================
  const maintenanceMonthsToFetch = [
    { month: currentMoment.format("MMM"), year: currentMoment.year() },
    { month: prevMoment.format("MMM"), year: prevMoment.year() },
    { month: prevPrevMoment.format("MMM"), year: prevPrevMoment.year() }
  ];

  const allLeaseMaintenance = await MaintenancePayment.find({
    $or: maintenanceMonthsToFetch.map(m => ({ month: m.month, year: m.year })),
  }).populate({
    path: "flat",
    select: "usageType building",
    populate: { path: "building", select: "owner" }
  }).populate({
    path: "leaseAgreement",
    select: "manager terms"
  }).lean();

  // 🔄 Bulk resolve and correct previousBalance, totalPayable, remainingBalance, and status in-memory
  const previousInstallmentQueries = allLeaseMaintenance
    .filter(m => m.installmentNumber > 1)
    .map(m => ({
      leaseAgreement: m.leaseAgreement?._id || m.leaseAgreement,
      installmentNumber: m.installmentNumber - 1
    }));

  const prevPaymentsMap = new Map();
  if (previousInstallmentQueries.length > 0) {
    const prevPayments = await MaintenancePayment.find({
      $or: previousInstallmentQueries
    }).select("leaseAgreement installmentNumber remainingBalance").lean();

    prevPayments.forEach(p => {
      const leaseIdStr = (p.leaseAgreement?._id || p.leaseAgreement).toString();
      const key = `${leaseIdStr}-${p.installmentNumber}`;
      prevPaymentsMap.set(key, p.remainingBalance || 0);
    });
  }

  allLeaseMaintenance.forEach(m => {
    if (m.installmentNumber > 1) {
      const leaseIdStr = (m.leaseAgreement?._id || m.leaseAgreement).toString();
      const key = `${leaseIdStr}-${m.installmentNumber - 1}`;
      const dynamicPreviousBalance = prevPaymentsMap.get(key) || 0;

      m.previousBalance = dynamicPreviousBalance;
      const rawTotal = (m.maintenanceAmount || 0) + (m.lateFeeAmount || 0) + (m.expensesTotal || 0) + dynamicPreviousBalance - (m.discountAmount || 0);
      m.totalPayable = Math.max(0, rawTotal);
      m.remainingBalance = Math.max(0, m.totalPayable - (m.totalPaid || 0));

      if (m.totalPayable === 0 && rawTotal <= 0) {
        m.status = m.delayDays > 0 ? "Late Paid" : "Paid";
      } else if (m.totalPaid >= m.totalPayable && m.totalPayable > 0) {
        m.status = m.delayDays > 0 ? "Late Paid" : "Paid";
      } else if (m.totalPaid > 0 && m.totalPaid < m.totalPayable) {
        m.status = "Partially Paid";
      } else {
        const now = new Date();
        if (m.dueDate && now > m.dueDate) {
          m.status = "Overdue";
        } else {
          m.status = "Pending";
        }
      }
    }
  });

  // Filter for this manager
  const managerLeaseMaintenance = allLeaseMaintenance.filter(m => m.leaseAgreement?.manager?.toString() === user._id.toString());

  const targetMonthShortFormat = currentMoment.format("MMM");
  const lastMonthShortFormat = prevMoment.format("MMM");

  // Filter Logic Helper
  const isForTargetMonth = (payment, dashMonth, dashYear) => {
    const isPostpaid = payment.leaseAgreement?.terms?.maintenancePaymentMode === "Postpaid";

    if (isPostpaid) {
      // In postpaid, the installment due/collected in dashMonth is for dashMonth - 1
      const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
      const dashMonthIndex = SHORT_MONTHS.indexOf(dashMonth);
      let expectedMonthNum = dashMonthIndex + 1 - 1; // shift back by 1 month
      let expectedYear = dashYear;
      if (expectedMonthNum === 0) {
        expectedMonthNum = 12;
        expectedYear -= 1;
      }
      const expectedMonthShort = SHORT_MONTHS[expectedMonthNum - 1];
      return payment.month === expectedMonthShort && payment.year === expectedYear;
    } else {
      // Prepaid: due/collected in target month is target month itself
      return payment.month === dashMonth && payment.year === dashYear;
    }
  };

  const currentMonthLeases = managerLeaseMaintenance.filter(m => isForTargetMonth(m, targetMonthShortFormat, yearInt));
  const lastMonthLeases = managerLeaseMaintenance.filter(m => isForTargetMonth(m, lastMonthShortFormat, prevMoment.year()));

  const currentMonthTotalLeaseMaintenance = currentMonthLeases.reduce((sum, m) => sum + (m.totalPayable || 0), 0);
  const currentMonthReceivedLeaseMaintenance = currentMonthLeases.reduce((sum, m) => sum + (m.totalPaid || 0), 0);
  const currentMonthRemainingLeaseMaintenance = currentMonthLeases.reduce((sum, m) => sum + (m.remainingBalance || 0), 0);
  const lastMonthRemainingLeaseMaintenance = lastMonthLeases.reduce((sum, m) => sum + (m.remainingBalance || 0), 0);
  const lastMonthTotalLeaseMaintenance = lastMonthLeases.reduce((sum, m) => sum + (m.totalPayable || 0), 0);

  const totalLeaseFlats = new Set(currentMonthLeases.map(m => m.flat?._id?.toString())).size;
  const receivedLeaseFlats = new Set(currentMonthLeases.filter(m => (m.totalPaid || 0) > 0).map(m => m.flat?._id?.toString())).size;
  const remainingLeaseFlats = new Set(currentMonthLeases.filter(m => (m.remainingBalance || 0) > 0).map(m => m.flat?._id?.toString())).size;
  const lastMonthRemainingLeaseFlats = new Set(lastMonthLeases.filter(m => (m.remainingBalance || 0) > 0).map(m => m.flat?._id?.toString())).size;

  const receivedLeasePercent = currentMonthTotalLeaseMaintenance > 0 ? Math.min(100, Math.round((currentMonthReceivedLeaseMaintenance / currentMonthTotalLeaseMaintenance) * 100)) : 0;
  const remainingLeasePercent = currentMonthTotalLeaseMaintenance > 0 ? Math.round((currentMonthRemainingLeaseMaintenance / currentMonthTotalLeaseMaintenance) * 100) : 0;
  const lastMonthLeasePercent = lastMonthTotalLeaseMaintenance > 0 ? Math.round((lastMonthRemainingLeaseMaintenance / lastMonthTotalLeaseMaintenance) * 100) : 0;

  const isLeasePaymentOnTime = (m) => {
    if (!m.paymentDate || !m.dueDate) return false;
    const payDateIST = moment(m.paymentDate).tz("Asia/Kolkata").startOf("day");
    const dueDateIST = moment(m.dueDate).tz("Asia/Kolkata").startOf("day");
    return payDateIST.isSameOrBefore(dueDateIST);
  };

  const onTimeLeaseFlats = new Set();
  const lateLeaseFlats = new Set();
  let onTimeLeaseAmount = 0;
  let lateLeaseAmount = 0;

  currentMonthLeases.forEach((m) => {
    const flatIdStr = m.flat?._id?.toString();
    if ((m.totalPaid || 0) > 0) {
      if (isLeasePaymentOnTime(m)) {
        onTimeLeaseFlats.add(flatIdStr);
        onTimeLeaseAmount += m.totalPaid;
      } else {
        lateLeaseFlats.add(flatIdStr);
        lateLeaseAmount += m.totalPaid;
      }
    }
  });

  const onTimeLeaseCount = onTimeLeaseFlats.size;
  const lateLeaseCount = lateLeaseFlats.size;
  const totalPaidLeasesCount = onTimeLeaseCount + lateLeaseCount;

  const onTimeLeasePercent = totalPaidLeasesCount > 0 ? Math.round((onTimeLeaseCount / totalPaidLeasesCount) * 100) : 0;
  const lateLeasePercent = totalPaidLeasesCount > 0 ? Math.round((lateLeaseCount / totalPaidLeasesCount) * 100) : 0;

  const totalLeaseDiscountGivenMonthly = currentMonthLeases.reduce((sum, m) => sum + (m.discountAmount || 0), 0);
  const leaseDiscountFlats = new Set(currentMonthLeases.filter(m => (m.discountAmount || 0) > 0).map(m => m.flat?._id?.toString())).size;

  // ================================
  // 6️⃣ Prepare Dashboard Response
  // ================================
  const dashboard = {
    period: {
      month: monthName,
      year: yearInt,
    },

    flats: {
      totalFlats,
      occupiedFlats,
      emptyFlats,
      occupancyPercent,
    },

    rent: {
      currentMonthTotalRent: {
        amount: currentMonthTotalRent,
        percent: currentMonthTotalRent > 0 ? 100 : 0,
        flats: totalRentFlats,
      },
      currentMonthReceivedRent: {
        amount: currentMonthReceivedRent,
        percent: receivedPercent,
        flats: receivedRentFlats,
      },
      currentMonthRemainingRent: {
        amount: currentMonthRemainingRent,
        percent:
          currentMonthTotalRent > 0
            ? Math.round(
              (currentMonthRemainingRent / currentMonthTotalRent) * 100
            )
            : 0,
        flats: remainingRentFlats,
      },
      lastMonthRemainingRent: {
        amount: lastMonthRemainingRent,
        percent: lastMonthPercent,
        flats: lastMonthRemainingFlats,
      },
    },

    payments: {
      onTime: {
        count: onTimeCount,
        amount: onTimeAmount,
        percent: onTimePercent,
        flats: onTimeCount,
      },
      late: {
        count: lateCount,
        amount: lateAmount,
        percent: latePercent,
        flats: lateCount,
      },
    },

    discount: {
      amount: totalDiscountGivenMonthly,
      count: discountFlats,
      percent: currentMonthTotalRent > 0
        ? Math.round(((totalDiscountGivenMonthly / currentMonthTotalRent) * 100) * 1000) / 1000
        : 0,
      flats: discountFlats,
    },

    lease: {
      currentMonthTotalLeaseMaintenance: {
        amount: currentMonthTotalLeaseMaintenance,
        percent: currentMonthTotalLeaseMaintenance > 0 ? 100 : 0,
        flats: totalLeaseFlats,
      },
      currentMonthReceivedLeaseMaintenance: {
        amount: currentMonthReceivedLeaseMaintenance,
        percent: receivedLeasePercent,
        flats: receivedLeaseFlats,
      },
      currentMonthRemainingLeaseMaintenance: {
        amount: currentMonthRemainingLeaseMaintenance,
        percent: remainingLeasePercent,
        flats: remainingLeaseFlats,
      },
      lastMonthRemainingLeaseMaintenance: {
        amount: lastMonthRemainingLeaseMaintenance,
        percent: lastMonthLeasePercent,
        flats: lastMonthRemainingLeaseFlats,
      },
      leaseOnTime: {
        count: onTimeLeaseCount,
        amount: onTimeLeaseAmount,
        percent: onTimeLeasePercent,
        flats: onTimeLeaseCount,
      },
      leaseLate: {
        count: lateLeaseCount,
        amount: lateLeaseAmount,
        percent: lateLeasePercent,
        flats: lateLeaseCount,
      },
      leaseDiscount: {
        amount: totalLeaseDiscountGivenMonthly,
        count: leaseDiscountFlats,
        percent: currentMonthTotalLeaseMaintenance > 0
          ? Math.round(((totalLeaseDiscountGivenMonthly / currentMonthTotalLeaseMaintenance) * 100) * 1000) / 1000
          : 0,
        flats: leaseDiscountFlats,
      },
    },
  };

  return res.json(
    ApiResponse.success(
      dashboard,
      "Manager dashboard fetched successfully"
    )
  );
});

const getManagerTotalFlats = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { search = "", page = 1, limit = 10, month, year } = req.query;

    if (!user || user.role !== "Manager") {
      return res.status(403).json(ApiResponse.error("Only managers can view their flats"));
    }

    const managerRecord = await Manager.findById(user._id).select("owner").lean();
    if (!managerRecord) {
      return res.status(404).json(ApiResponse.error("Manager record not found"));
    }

    const currentPage = Math.max(parseInt(page, 10) || 1, 1);
    const perPage = Math.max(parseInt(limit, 10) || 10, 1);
    const skip = (currentPage - 1) * perPage;
    const searchTrimmed = search.trim();

    const filter = { manager: user._id };

    // Note: month/year params are for meta info only (selectedMonth, selectedYear in response)
    // Flats should NOT be filtered by date - we always show current assigned flats
    const selectedMonth = month ? parseInt(month, 10) : null;
    const selectedYear = year ? parseInt(year, 10) : null;

    const orConditions = [];

    if (searchTrimmed) {
      const buildingMatches = await BuildingModel.find({
        owner: managerRecord.owner,
        buildingName: { $regex: searchTrimmed, $options: "i" },
      })
        .select("_id")
        .lean();

      const buildingIds = buildingMatches.map((b) => b._id);
      if (buildingIds.length) {
        orConditions.push({ building: { $in: buildingIds } });
      }

      orConditions.push({ flatNumber: { $regex: searchTrimmed, $options: "i" } });
      orConditions.push({ flatType: { $regex: searchTrimmed, $options: "i" } });
    }

    if (orConditions.length) {
      filter.$or = orConditions;
    }

    const total = await FlatModel.countDocuments(filter);

    const flats = await FlatModel.find(filter)
      .populate({
        path: "building",
        select: "_id buildingName",
      })
      .populate({
        path: "tenant",
        select: "_id fullName conditions leaseStart refreshTokens",
      })
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(perPage)
      .lean();

    // 🆕 Fetch Active/Pending Assignments for these flats to get accurate assignmentId and conditions
    const flatIds = flats.map((flat) => flat._id);
    const activeAssignments = await Assignment.find({
      flat: { $in: flatIds },
      status: { $in: ["Active", "Pending Acceptance"] }
    }).populate({
      path: "tenant",
      select: "_id fullName phone conditions leaseStart refreshTokens",
    }).lean();

    const assignmentMap = new Map();
    activeAssignments.forEach((a) => {
      assignmentMap.set(a.flat.toString(), a);
    });

    // 🆕 Fetch active/pending LeaseAgreements for these flats
    const leaseFlats = flats.filter(f => f.usageType === "Lease");
    const activeLeases = leaseFlats.length
      ? await LeaseAgreement.find({
          flat: { $in: leaseFlats.map(f => f._id) },
          status: { $in: ["Active", "Pending Acceptance"] }
        }).populate({
          path: "tenant",
          select: "_id fullName phone conditions leaseStart refreshTokens",
        }).lean()
      : [];
    const leaseMap = new Map();
    activeLeases.forEach(l => leaseMap.set(l.flat.toString(), l));

    const tenantIdSet = new Set();
    flats.forEach(f => {
      if (f.tenant) tenantIdSet.add(f.tenant._id.toString());
    });
    activeAssignments.forEach(a => {
      if (a.tenant?._id) tenantIdSet.add(a.tenant._id.toString());
    });
    activeLeases.forEach(l => {
      if (l.tenant?._id) tenantIdSet.add(l.tenant._id.toString());
    });
    const tenantIds = Array.from(tenantIdSet).map(id => new mongoose.Types.ObjectId(id));

    // ✅ Parse Month/Year properly for filtering
    let filterMonthName = null;
    let filterYear = null;

    if (month) {
      const monthNum = parseInt(month, 10);
      if (!isNaN(monthNum) && monthNum >= 1 && monthNum <= 12) {
        filterMonthName = MONTH_NAMES[monthNum - 1];
      } else {
        filterMonthName = MONTH_NAMES.find(m => m.toLowerCase() === month.toLowerCase());
      }
    }
    if (year) {
      filterYear = parseInt(year, 10);
    }

    const rentMap = new Map();
    if (tenantIds.length) {
      const rentQuery = { tenant: { $in: tenantIds } };

      // ✅ Apply Date Filter if provided
      if (filterMonthName) rentQuery.month = filterMonthName;
      if (filterYear) rentQuery.year = filterYear;

      const rentRecords = await Rent.find(rentQuery)
        .sort({ createdAt: -1 })
        .select("tenant flat rentDueDate totalPayable totalPaid remainingBalance paymentStatus paidByAdvance carryForwardBalance month year rentStartDate")
        .lean();

      rentRecords.forEach((record) => {
        if (!rentMap.has(record.tenant.toString())) {
          rentMap.set(record.tenant.toString(), record);
        }
      });
    }

    const safe = (val, fallback = "") => (val === null || val === undefined ? fallback : val);

    const list = await Promise.all(flats.map(async (flat) => {
      const assignment = assignmentMap.get(flat._id.toString());
      const lease = leaseMap.get(flat._id.toString());
      const activeTenant = assignment?.tenant || lease?.tenant || flat.tenant;
      const isOccupied = Boolean(activeTenant);
      const rentInfo = activeTenant ? rentMap.get(activeTenant._id.toString()) : null;

      const paymentMode = isOccupied
        ? (flat.usageType === "Lease"
            ? (lease?.terms?.maintenancePaymentMode || "Postpaid")
            : (assignment?.conditions?.paymentMode ?? activeTenant?.conditions?.paymentMode))
        : undefined;

      const tenantInfo = isOccupied
        ? {
          tenantId: activeTenant?._id || "",
          tenantName: safe(activeTenant?.fullName),
          assignmentId: flat.usageType === "Lease" && lease ? lease._id.toString() : (assignment ? assignment._id.toString() : ""),
          agreement: flat.usageType === "Lease" && lease ? (lease.agreementDocument || null) : (assignment?.conditions?.agreement || activeTenant?.conditions?.agreement || null),
          rentDueDate: safe(rentInfo?.rentDueDate, ""),
          assignedDate: assignment?.conditions?.rentStartDate || activeTenant?.conditions?.moveInDate || activeTenant?.leaseStart || rentInfo?.rentStartDate || null,
          unassignedDate: null,
          status: lease ? lease.status : (assignment?.status || "Active"),
          isLoggedIn: Boolean(activeTenant?.refreshTokens && activeTenant.refreshTokens.length > 0),
          paymentMode
        }
        : {
          tenantId: "",
          tenantName: "",
          assignmentId: "",
          agreement: null,
          rentDueDate: "",
          assignedDate: null,
          unassignedDate: null,
          status: "Inactive",
          isLoggedIn: false,
          paymentMode
        };

      // ✅ Added rent details object
      const rentDetails = isOccupied && rentInfo
        ? {
          totalPayable: safe(rentInfo.totalPayable, 0),
          totalPaid: safe(rentInfo.totalPaid, 0),
          remainingBalance: safe(rentInfo.remainingBalance, 0),
          paymentStatus: safe(rentInfo.paymentStatus, "Pending"),
          paidByAdvance: rentInfo.paidByAdvance || false,
          carryForwardBalance: rentInfo.carryForwardBalance || 0,
          month: safe(rentInfo.month, ""),
          year: safe(rentInfo.year, ""),
          rentDueDate: safe(rentInfo.rentDueDate, ""),
          paymentMode
        }
        : {
          totalPayable: 0,
          totalPaid: 0,
          remainingBalance: 0,
          paymentStatus: "",
          paidByAdvance: false,
          carryForwardBalance: 0,
          month: "",
          year: "",
          rentDueDate: "",
          paymentMode
        };

      const buildingInfo = flat.building
        ? {
          buildingId: flat.building._id,
          buildingName: safe(flat.building.buildingName),
        }
        : {
          buildingId: "",
          buildingName: "",
        };

      let leaseAmountPaymentStatus = null;
      let maintenancePaymentStatus = null;
      let maintenanceIncluded = false;

      if (flat.usageType === "Lease") {
        if (lease) {
          maintenanceIncluded = lease.terms?.maintenanceIncluded || false;
          leaseAmountPaymentStatus = lease.leasePaymentStatus || "Pending";
          try {
            const maintObj = await leaseService.getCurrentMaintenance({
              leaseId: lease._id,
              month,
              year
            });
            maintenancePaymentStatus = maintObj?.status || "Pending";
          } catch (error) {
            maintenancePaymentStatus = "Error";
          }
        }
      }

      return {
        flatId: flat._id,
        flatNumber: safe(flat.flatNumber),
        roomType: safe(flat.flatType),
        leaseAmount: flat.leaseAmount || 0,
        leaseMaintenanceAmount: flat.leaseMaintenanceAmount || 0,
        usageType: flat.usageType || "Rent",
        isLease: flat.usageType === "Lease",
        maintenanceIncluded,
        leaseAmountPaymentStatus,
        maintenancePaymentStatus,
        ...(flat.flatType?.includes("BHK") && { layoutDetails: flat.layoutDetails || null }),
        status: isOccupied ? "Occupied" : "Vacant",
        floorNumber: safe(flat.floorNumber, 0),
        floorLabel: safe(flat.floorLabel),
        building: buildingInfo,
        tenant: tenantInfo,
        rent: rentDetails,  // ✅ Added rent details
        paymentMode,
        assignmentStatus: lease ? lease.status : (assignment?.status || (isOccupied ? "Active" : "Inactive")),
      };
    }));

    return res.status(200).json(
      ApiResponse.success(list, "Assigned flats fetched successfully", {
        page: currentPage,
        limit: perPage,
        total,
        totalPages: Math.ceil(total / perPage),
        ...(month && { selectedMonth: parseInt(month, 10) }),
        ...(year && { selectedYear: parseInt(year, 10) }),
      })
    );
  } catch (error) {
    console.error("❌ Error fetching manager flats:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch flats", error.message));
  }
});

const getOccupiedmanagerflats = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { search = "", page = 1, limit = 10, month, year } = req.query;

    if (!user || user.role !== "Manager") {
      return res.status(403).json(ApiResponse.error("Only managers can view occupied flats"));
    }

    const managerRecord = await Manager.findById(user._id).select("owner").lean();
    if (!managerRecord) {
      return res.status(404).json(ApiResponse.error("Manager record not found"));
    }

    const currentPage = Math.max(parseInt(page, 10) || 1, 1);
    const perPage = Math.max(parseInt(limit, 10) || 10, 1);
    const skip = (currentPage - 1) * perPage;
    const searchTrimmed = search.trim();

    const filter = { manager: user._id, isAvailable: false };

    // Note: month/year params are for meta info only (selectedMonth, selectedYear in response)
    // Occupied flats should NOT be filtered by date - we always show current occupied flats
    const selectedMonth = month ? parseInt(month, 10) : null;
    const selectedYear = year ? parseInt(year, 10) : null;

    const orConditions = [];

    if (searchTrimmed) {
      const buildingMatches = await BuildingModel.find({
        owner: managerRecord.owner,
        buildingName: { $regex: searchTrimmed, $options: "i" },
      })
        .select("_id")
        .lean();

      const buildingIds = buildingMatches.map((b) => b._id);
      if (buildingIds.length) {
        orConditions.push({ building: { $in: buildingIds } });
      }

      const tenantMatches = await Tenant.find({
        owner: managerRecord.owner,
        fullName: { $regex: searchTrimmed, $options: "i" },
      })
        .select("_id")
        .lean();

      const tenantIds = tenantMatches.map((t) => t._id);
      if (tenantIds.length) {
        orConditions.push({ tenant: { $in: tenantIds } });
      }

      orConditions.push({ flatNumber: { $regex: searchTrimmed, $options: "i" } });
      orConditions.push({ flatType: { $regex: searchTrimmed, $options: "i" } });
    }

    if (orConditions.length) {
      filter.$or = orConditions;
    }

    const total = await FlatModel.countDocuments(filter);

    const flats = await FlatModel.find(filter)
      .populate({
        path: "building",
        select: "_id buildingName floors owner",
        populate: {
          path: "owner",
          select: "_id fullName",
        },
      })
      .populate({
        path: "tenant",
        select: "_id fullName phone conditions leaseStart leaseEnd rentAmount totalMembers refreshTokens",
      })
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(perPage)
      .lean();

    // ✅ Parse Month/Year properly for filtering
    let filterMonthName = null;
    let filterYear = null;

    if (month) {
      const monthNum = parseInt(month, 10);
      if (!isNaN(monthNum) && monthNum >= 1 && monthNum <= 12) {
        filterMonthName = MONTH_NAMES[monthNum - 1];
      } else {
        filterMonthName = MONTH_NAMES.find(m => m.toLowerCase() === month.toLowerCase());
      }
    }
    if (year) {
      filterYear = parseInt(year, 10);
    }

    const flatIds = flats.map((flat) => flat._id);

    // 🆕 Fetch Active/Pending Assignments for accurate assignmentId and conditions
    const activeAssignments = await Assignment.find({
      flat: { $in: flatIds },
      status: { $in: ["Active", "Pending Acceptance"] }
    }).populate({
      path: "tenant",
      select: "_id fullName phone conditions leaseStart leaseEnd rentAmount totalMembers refreshTokens",
    }).lean();

    const assignmentMap = new Map();
    activeAssignments.forEach((a) => assignmentMap.set(a.flat.toString(), a));

    const rentQuery = { flat: { $in: flatIds } };

    // ✅ Apply Date Filter if provided
    if (filterMonthName) rentQuery.month = filterMonthName;
    if (filterYear) rentQuery.year = filterYear;

    const rentRecords = await Rent.find(rentQuery)
      .sort({ createdAt: -1 })
      .select("flat rentDueDate totalPayable totalPaid remainingBalance paymentStatus paidByAdvance carryForwardBalance month year rentStartDate")
      .lean();

    const rentMap = new Map();
    rentRecords.forEach((record) => {
      const flatId = record.flat?.toString();
      if (flatId && !rentMap.has(flatId)) {
        rentMap.set(flatId, record);
      }
    });

    // 🆕 Fetch active/pending LeaseAgreements for these flats
    const leaseFlats = flats.filter(f => f.usageType === "Lease");
    const activeLeases = leaseFlats.length
      ? await LeaseAgreement.find({
          flat: { $in: leaseFlats.map(f => f._id) },
          status: { $in: ["Active", "Pending Acceptance"] }
        }).populate({
          path: "tenant",
          select: "_id fullName phone conditions leaseStart leaseEnd rentAmount totalMembers refreshTokens",
        }).lean()
      : [];
    const leaseMap = new Map();
    activeLeases.forEach(l => leaseMap.set(l.flat.toString(), l));

    const safe = (val, fallback = "") => (val === null || val === undefined ? fallback : val);

    const list = await Promise.all(flats.map(async (flat) => {
      const assignment = assignmentMap.get(flat._id.toString());
      const lease = leaseMap.get(flat._id.toString());
      const rentInfo = rentMap.get(flat._id.toString());
      const activeTenant = assignment?.tenant || lease?.tenant || flat.tenant;
      const floorMeta = flat.building?.floors?.find(
        (floor) => floor.floorNumber === flat.floorNumber
      );

      let leaseAmountPaymentStatus = null;
      let maintenancePaymentStatus = null;
      let maintenanceIncluded = false;

      if (flat.usageType === "Lease") {
        if (lease) {
          maintenanceIncluded = lease.terms?.maintenanceIncluded || false;
          leaseAmountPaymentStatus = lease.leasePaymentStatus || "Pending";
          try {
            const maintObj = await leaseService.getCurrentMaintenance({
              leaseId: lease._id,
              month,
              year
            });
            maintenancePaymentStatus = maintObj?.status || "Pending";
          } catch (error) {
            maintenancePaymentStatus = "Error";
          }
        }
      }

      const paymentMode = flat.usageType === "Lease"
        ? (lease?.terms?.maintenancePaymentMode || "Postpaid")
        : (assignment?.conditions?.paymentMode ?? activeTenant?.conditions?.paymentMode);
      return {
        flatId: flat._id,
        flatNumber: safe(flat.flatNumber),
        roomType: safe(flat.flatType),
        leaseAmount: flat.leaseAmount || 0,
        leaseMaintenanceAmount: flat.leaseMaintenanceAmount || 0,
        usageType: flat.usageType || "Rent",
        isLease: flat.usageType === "Lease",
        maintenanceIncluded,
        leaseAmountPaymentStatus,
        maintenancePaymentStatus,
        flatStatus: "Occupied",
        paymentMode,
        ...(flat.flatType?.includes("BHK") && { layoutDetails: flat.layoutDetails || null }),
        floorNumber: safe(flat.floorNumber, 0),
        floorLabel: safe(floorMeta?.floorLabel || flat.floorLabel),
        floorId: floorMeta?._id || "",
        // ✅ Additional flat details
        flatDetails: {
          areaInSqFt: safe(flat.areaInSqFt, 0),
          rentAmount: safe(flat.rent, 0),
          securityDeposit: safe(flat.securityDeposit, 0),
          maintenanceCharges: safe(flat.maintenanceCharges, 0),
          membersAllowed: safe(flat.membersAllowed, 1),
          flatImages: flat.flatImage || [],
        },
        building: {
          buildingId: flat.building?._id || "",
          buildingName: safe(flat.building?.buildingName),
        },
        owner: {
          ownerId: flat.building?.owner?._id || "",
          ownerName: safe(flat.building?.owner?.fullName),
        },
        tenant: {
          tenantId: activeTenant?._id || "",
          tenantName: safe(activeTenant?.fullName),
          tenantPhone: safe(activeTenant?.phone),
          leaseStart: safe(activeTenant?.leaseStart),
          leaseEnd: safe(activeTenant?.leaseEnd),
          rentAmount: safe(activeTenant?.rentAmount, 0),
          totalMembers: safe(activeTenant?.totalMembers, 1),
          assignmentId: flat.usageType === "Lease" && lease ? lease._id.toString() : (assignment ? assignment._id.toString() : ""),
          agreement: flat.usageType === "Lease" && lease ? (lease.agreementDocument || null) : (assignment?.conditions?.agreement || activeTenant?.conditions?.agreement || null),
          isLoggedIn: Boolean(activeTenant?.refreshTokens && activeTenant.refreshTokens.length > 0),
          // paymentMode
        },
        rent: {
          dueDate: safe(rentInfo?.rentDueDate),
          amount: safe(rentInfo?.totalPayable, 0),
          totalPaid: safe(rentInfo?.totalPaid, 0),
          remainingBalance: safe(rentInfo?.remainingBalance, 0),
          paymentStatus: safe(rentInfo?.paymentStatus),
          paidByAdvance: rentInfo?.paidByAdvance || false,
          carryForwardBalance: rentInfo?.carryForwardBalance || 0,
          month: safe(rentInfo?.month),
          year: safe(rentInfo?.year, 0),
          lastPaymentDate: safe(rentInfo?.lastPaymentDate),
          // paymentMode
        },
        assignedDate: assignment?.conditions?.rentStartDate || activeTenant?.conditions?.moveInDate || activeTenant?.leaseStart || rentInfo?.rentStartDate || null,
        unassignedDate: null, // Occupied flats don't have unassigned date
        status: "Active",
        paymentMode,
        assignmentStatus: lease ? lease.status : (assignment?.status || "Active"),
      };
    }));

    return res.status(200).json(
      ApiResponse.success(list, "Manager occupied flats fetched successfully", {
        page: currentPage,
        limit: perPage,
        total,
        totalPages: Math.ceil(total / perPage),
        ...(month && { selectedMonth: parseInt(month, 10) }),
        ...(year && { selectedYear: parseInt(year, 10) }),
      })
    );
  } catch (error) {
    console.error("❌ Error fetching manager occupied flats:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch occupied flats", error.message));
  }
});

const getManagerEmptyflats = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { search = "", page = 1, limit = 10, month, year } = req.query;

    if (!user || user.role !== "Manager") {
      return res.status(403).json(ApiResponse.error("Only managers can view empty flats"));
    }

    const managerRecord = await Manager.findById(user._id)
      .select("owner managedFlats assignedProperties")
      .lean();
    if (!managerRecord) {
      return res.status(404).json(ApiResponse.error("Manager record not found"));
    }

    // Get all assigned flat IDs from both managedFlats and assignedProperties
    const assignedFlatIds = new Set();

    // From managedFlats array
    if (managerRecord.managedFlats?.length) {
      managerRecord.managedFlats.forEach((id) => assignedFlatIds.add(id.toString()));
    }

    // From assignedProperties array
    if (managerRecord.assignedProperties?.length) {
      managerRecord.assignedProperties.forEach((prop) => {
        if (prop.flats?.length) {
          prop.flats.forEach((id) => assignedFlatIds.add(id.toString()));
        }
      });
    }

    const assignedFlatObjectIds = Array.from(assignedFlatIds).map(
      (id) => new mongoose.Types.ObjectId(id)
    );

    if (assignedFlatObjectIds.length === 0) {
      return res.status(200).json(
        ApiResponse.success([], "No assigned flats found", {
          page: 1,
          limit: parseInt(limit, 10) || 10,
          total: 0,
          totalPages: 0,
        })
      );
    }

    const currentPage = Math.max(parseInt(page, 10) || 1, 1);
    const perPage = Math.max(parseInt(limit, 10) || 10, 1);
    const skip = (currentPage - 1) * perPage;
    const searchTrimmed = search.trim();

    // Filter: only assigned flats that are available (empty)
    const filter = { _id: { $in: assignedFlatObjectIds }, isAvailable: true };

    // Note: month/year params are for meta info only (selectedMonth, selectedYear in response)
    // Empty flats should NOT be filtered by date - we always show current empty flats
    const selectedMonth = month ? parseInt(month, 10) : null;
    const selectedYear = year ? parseInt(year, 10) : null;

    const orConditions = [];

    if (searchTrimmed) {
      const buildingMatches = await BuildingModel.find({
        owner: managerRecord.owner,
        buildingName: { $regex: searchTrimmed, $options: "i" },
      })
        .select("_id")
        .lean();

      const buildingIds = buildingMatches.map((b) => b._id);
      if (buildingIds.length) {
        orConditions.push({ building: { $in: buildingIds } });
      }

      orConditions.push({ flatNumber: { $regex: searchTrimmed, $options: "i" } });
      orConditions.push({ flatType: { $regex: searchTrimmed, $options: "i" } });
    }

    if (orConditions.length) {
      filter.$or = orConditions;
    }

    const total = await FlatModel.countDocuments(filter);

    const flats = await FlatModel.find(filter)
      .populate({
        path: "building",
        select: "_id buildingName floors owner",
        populate: {
          path: "owner",
          select: "_id fullName",
        },
      })
      .sort({ updatedAt: -1 })
      .skip(skip)
      .limit(perPage)
      .lean();

    const safe = (val, fallback = "") => (val === null || val === undefined ? fallback : val);

    // Helper to get BHK label
    const getBhkLabel = (flat) => {
      if (flat.flatType === "1RK") return "1 RK";
      if (flat.flatType === "BHK") {
        const count = flat?.layoutDetails?.bedroomCount || 1;
        return `${count} BHK`;
      }
      return flat.flatType || "";
    };

    const list = flats.map((flat) => {
      const floorMeta = flat.building?.floors?.find(
        (floor) => floor.floorNumber === flat.floorNumber
      );

      return {
        flatId: flat._id,
        flatNumber: safe(flat.flatNumber),
        roomType: getBhkLabel(flat),
        leaseAmount: flat.leaseAmount || 0,
        leaseMaintenanceAmount: flat.leaseMaintenanceAmount || 0,
        usageType: flat.usageType || "Rent",
        isLease: flat.usageType === "Lease",
        ...(flat.flatType === "BHK" && { layoutDetails: flat.layoutDetails || null }),
        floorNumber: safe(flat.floorNumber, 0),
        floorLabel: safe(floorMeta?.floorLabel || flat.floorLabel),
        floorId: floorMeta?._id || "",
        building: {
          buildingId: flat.building?._id || "",
          buildingName: safe(flat.building?.buildingName),
        },
        owner: {
          ownerId: flat.building?.owner?._id || "",
          ownerName: safe(flat.building?.owner?.fullName),
        },
        status: "Vacant",
        tolet: Boolean(flat.tolet),
        rent: safe(flat.rent, 0),
        leaseAmount: flat.leaseAmount || 0,
        leaseMaintenanceAmount: flat.leaseMaintenanceAmount || 0,
        usageType: flat.usageType || "Rent",
        isLease: flat.usageType === "Lease",
        createdAt: flat.createdAt,
        updatedAt: flat.updatedAt,
      };
    });

    return res.status(200).json(
      ApiResponse.success(list, "Manager empty flats fetched successfully", {
        page: currentPage,
        limit: perPage,
        total,
        totalPages: Math.ceil(total / perPage),
        ...(month && { selectedMonth: parseInt(month, 10) }),
        ...(year && { selectedYear: parseInt(year, 10) }),
      })
    );
  } catch (error) {
    console.error("❌ Error fetching manager empty flats:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch empty flats", error.message));
  }
});

const getManagerTotalflatrents = asyncHandler(async (req, res) => {
  return fetchManagerDashboardRents(req, res, 'total');
});

const getManagerReceivedflatrents = asyncHandler(async (req, res) => {
  return fetchManagerDashboardRents(req, res, 'received');
});

const getManagernotpaidflatrents = asyncHandler(async (req, res) => {
  return fetchManagerDashboardRents(req, res, 'pending');
});

export const managerAuthController = {
  // managerLogin,
  managerProfile,
  managerEditProfile,
  managerDeleteProfile,
  getManagerResponsibilities,
  getManagerDashboard,
  getManagerTotalFlats,
  getOccupiedmanagerflats,
  getManagerEmptyflats,
  getManagerTotalflatrents,
  getManagerReceivedflatrents,
  getManagernotpaidflatrents
};
