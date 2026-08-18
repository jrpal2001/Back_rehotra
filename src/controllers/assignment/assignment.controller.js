import mongoose from "mongoose";
import { asyncHandler } from "../../utils/asyncHandler.js";
import ApiResponse from "../../utils/ApiResponse.js";
import Assignment from "../../models/Assignment.model.js";
import { LeaseAgreement } from "../../lease/LeaseAgreement.model.js";
import { Manager } from "../../models/users/Manager.model.js";
import { Owner } from "../../models/users/Owner.model.js";
import { Tenant } from "../../models/users/Tenant.model.js";
import FlatModel from "../../models/Flat.model.js";
import BuildingModel from "../../models/Building.model.js";
import Rent from "../../models/rent.model.js";
import moment from "moment-timezone";
import { formatDateCorrectlyIST } from "../../utils/dateUtils.js";
import { makePeriod, getReportPeriod } from "../rent.controller.js";
import { deleteObject, deleteObjectByUrl } from "../../utils/Aws/deletObject.js";
import {
  notifyAssignmentAccepted,
  notifyAssignmentRejected,
  notifyNewTenantAdded,
  notifyReassignmentProposed,
  notifyConditionUpdateProposed,
  notifyUpdateResponse,
  notifyUpdatePermissionRequested,
  notifyUpdatePermissionResponse,
} from "../../services/notification.service.js";

// ============================================================
// 🛠️ Helper: Format Assignment for Clean Response
// ============================================================
const formatAssignmentResponse = (assignment) => {
  if (!assignment) return null;

  const data = assignment.toObject ? assignment.toObject() : assignment;

  return {
    assignmentId: data._id,
    status: data.status,
    tenantType: data.tenantType,

    // Core Property Info
    property: {
      buildingId: data.building?._id || data.building,
      buildingName: data.building?.buildingName,
      flatId: data.flat?._id || data.flat,
      flatNumber: data.flat?.flatNumber,
      floorLabel: data.flat?.floorLabel,
      flatType: data.flat?.flatType,
      usageType: data.flat?.usageType, // Rent or Lease
      areaInSqFt: data.flat?.areaInSqFt,
    },

    // Financial Overview
    rent: {
      amount: data.rentAmount,
      status: data.rentStatus || "Pending",
      dueDay: data.rentDueDay,
      maintenanceCharges: data.conditions?.maintenanceCharges ?? data.flat?.maintenanceCharges ?? 0,
    },

    securityDeposit: {
      total: data.securityDeposit?.totalDeposit || 0,
      paid: data.securityDeposit?.paidDeposit || 0,
      remaining: data.securityDeposit?.remainingDeposit || 0,
      status: data.securityDeposit?.paymentStatus || "Pending",
      history: data.securityDeposit?.payments || [],
    },

    // Lease Timeline
    lease: {
      start: data.leaseStart,
      end: data.leaseEnd,
      moveInDate: data.conditions?.moveInDate,
      rentStartDate: data.conditions?.rentStartDate,
      type: data.conditions?.leaseType,
    },

    // Preferences & Rules
    occupancy: {
      totalMembers: data.totalMembers || 1,
      petsAllowed: data.petsAllowed || false,
      foodPreference: data.foodPreference || "No Preference",
    },

    parking: data.parking || { car: null, bike: null, auto: null },

    lateFee: data.conditions?.lateFee || { enabled: false },

    // Dynamic Conditions (For internal logic/Reference)
    conditions: {
      rentIncreaseAfterMonths: data.conditions?.rentIncreaseAfterMonths,
      rentIncreaseType: data.conditions?.rentIncreaseType,
      rentIncreaseValue: data.conditions?.rentIncreaseValue,
      paymentMode: data.conditions?.paymentMode,
      paidDateForEveryMonth: data.conditions?.paidDateForEveryMonth,
      agreement: data.conditions?.agreement,
    },

    // People Involved
    contacts: {
      owner: {
        id: data.owner?._id || data.owner,
        name: data.owner?.fullName,
        phone: data.owner?.phone,
      },
      manager: data.manager ? {
        id: data.manager?._id,
        name: data.manager?.fullName,
        phone: data.manager?.phone,
      } : null,
      tenantId: data.tenant?._id || data.tenant,
    },

    // Metadata
    timestamps: {
      created: data.createdAt,
      updated: data.updatedAt,
    },

    // History (Optional - for detail view)
    rentHistory: data.rentHistory || [],
    rentIncreaseHistory: data.rentIncreaseHistory || [],
    pendingUpdates: data.pendingUpdates || null
  };
};

// ============================================================
// 📋 GET /api/v1/tenant/assignments
// Returns all assignments (current + past) for the logged-in tenant
// ============================================================
const getMyAssignments = asyncHandler(async (req, res) => {
  try {
    const tenantId = req.user._id;
    const filter = req.query.filter || "all"; // "active" | "completed" | "all"

    // Build query based on filter
    const query = { tenant: tenantId };
    if (filter === "active") {
      query.status = "Active";
    } else if (filter === "completed") {
      query.status = "Completed";
    }
    // "all" = no status filter

    const assignments = await Assignment.find(query)
      .populate("flat", "flatNumber floorNumber floorLabel flatType usageType areaInSqFt rent securityDeposit maintenanceCharges")
      .populate("building", "buildingName address city state pinCode")
      .populate("owner", "_id fullName phone")
      .populate("manager", "_id fullName phone")
      .sort({ createdAt: -1 });

    const formattedAssignments = assignments.map(formatAssignmentResponse);

    // 📄 Fetch Lease Flats
    const leaseQuery = { tenant: tenantId };
    if (filter === "active") {
      leaseQuery.status = "Active";
    } else if (filter === "completed") {
      leaseQuery.status = { $in: ["Completed", "Terminated", "Cancelled"] };
    }
    
    const leases = await LeaseAgreement.find(leaseQuery)
      .populate("flat", "flatNumber floorNumber floorLabel flatType usageType areaInSqFt leaseAmount leaseMaintenanceAmount")
      .populate("building", "buildingName address city state pinCode")
      .populate("owner", "_id fullName phone")
      .populate("manager", "_id fullName phone")
      .sort({ createdAt: -1 })
      .lean();

    return res.status(200).json(
      ApiResponse.success(
        { assignments: formattedAssignments, leases },
        "Assignments and leases fetched successfully"
      )
    );
  } catch (error) {
    console.error("❌ Error fetching assignments:", error);
    return res.status(500).json(ApiResponse.error("Failed to fetch assignments", error.message));
  }
});

// ============================================================
// 📋 GET /api/v1/tenant/assignment/:assignmentId
// Returns a single assignment with full details
// ============================================================
const getAssignmentById = asyncHandler(async (req, res) => {
  try {
    const { assignmentId } = req.params;

    const assignment = await Assignment.findById(assignmentId)
      .populate("flat", "flatNumber floorNumber floorLabel flatType areaInSqFt rent securityDeposit maintenanceCharges parking electricity water")
      .populate("building", "buildingName address city state pinCode")
      .populate("owner", "_id fullName phone")
      .populate("manager", "_id fullName phone")
      .populate("rentHistory");

    if (!assignment) {
      return res.status(404).json(ApiResponse.error("Assignment not found"));
    }

    return res.status(200).json(
      ApiResponse.success(formatAssignmentResponse(assignment), "Assignment details fetched successfully")
    );
  } catch (error) {
    console.error("❌ Error fetching assignment:", error);
    return res.status(500).json(ApiResponse.error("Failed to fetch assignment details", error.message));
  }
});

// ============================================================
// ✅ POST /api/v1/tenant/assignment/:assignmentId/accept
// Tenant accepts a "Pending Acceptance" assignment
// ============================================================
const acceptAssignment = asyncHandler(async (req, res) => {
  try {
    const tenantId = req.user._id;
    const { assignmentId } = req.params;

    const assignment = await Assignment.findById(assignmentId);
    if (!assignment) {
      return res.status(404).json(ApiResponse.error("Assignment not found"));
    }

    // Only the assigned tenant can accept
    if (assignment.tenant.toString() !== tenantId.toString()) {
      return res.status(403).json(ApiResponse.error("Access denied. This assignment is not yours."));
    }

    if (assignment.status !== "Pending Acceptance") {
      return res.status(400).json(ApiResponse.error(`Cannot accept an assignment with status: ${assignment.status}`));
    }

    // ==============================
    // ✅ Activate the assignment
    // ==============================
    assignment.status = "Active";
    await assignment.save();

    // ==============================
    // ✅ Activate the tenant
    // ==============================
    const tenant = await Tenant.findById(tenantId);
    if (tenant) {
      tenant.isActiveTenant = true;
      await tenant.save();
    }

    // ==============================
    // ✅ Set flat.tenant (now fully confirmed)
    // ==============================
    const flat = await FlatModel.findById(assignment.flat);
    if (flat) {
      flat.tenant = tenant._id;
      await flat.save();
    }

    // ==============================
    // 📅 Handle Rent Initialization
    // ==============================
    if (assignment.tenantType === "Roommate") {
      // 🤝 Roommates share the same rent record as the primary tenant
      // Link them to the current month's rent record for this flat if it exists
      const moment = (await import("moment-timezone")).default;
      const currentMonth = moment().tz("Asia/Kolkata").month() + 1;
      const currentYear = moment().tz("Asia/Kolkata").year();

      const existingRent = await Rent.findOne({
        flat: assignment.flat,
        month: currentMonth,
        year: currentYear
      }).sort({ createdAt: -1 });

      if (existingRent) {
        assignment.rentHistory.push(existingRent._id);
        await assignment.save();
      }

      // 📱 Notify Owner/Manager
      try {
        await notifyAssignmentAccepted(assignment.owner, assignment.manager, {
          tenantName: tenant?.fullName || "Roommate",
          flatNumber: flat?.flatNumber || "",
        });
      } catch (notifyErr) {
        console.error("⚠️ Notification failed (continuing):", notifyErr.message);
      }

      return res.status(200).json(
        ApiResponse.success(
          {
            assignmentId: assignment._id,
            status: "Active",
            tenantType: "Roommate",
            message: "Roommate invitation accepted. You are now active in this flat."
          },
          "Assignment accepted successfully. Roommate is now active."
        )
      );
    }

    // ==============================
    // 📅 Primary Tenant: Auto-generate first rent record
    // ==============================
    const conditions = assignment.conditions || {};
    const paymentMode = conditions.paymentMode || "Postpaid";
    const paidDateForEveryMonth = conditions.paidDateForEveryMonth || 5;
    const finalMaintenanceCharges = assignment.conditions?.maintenanceCharges ?? flat?.maintenanceCharges ?? 0;

    const tempTenantForPeriod = {
      conditions: {
        rentStartDate: conditions.rentStartDate || assignment.leaseStart || new Date(),
        paymentMode: paymentMode,
        paidDateForEveryMonth: paidDateForEveryMonth,
      },
      leaseStart: assignment.leaseStart || new Date(),
    };

    const rentStartDateForPeriod = conditions.rentStartDate
      ? new Date(conditions.rentStartDate)
      : new Date();
    const firstPeriod = makePeriod(tempTenantForPeriod, rentStartDateForPeriod);

    const { reportMonth, reportYear } = getReportPeriod(paymentMode, firstPeriod.month, firstPeriod.year);

    const firstRent = await Rent.create({
      tenant: tenantId,
      flat: assignment.flat,
      building: assignment.building,
      owner: assignment.owner,
      manager: assignment.manager || null,
      assignment: assignment._id,
      month: firstPeriod.month,
      year: firstPeriod.year,
      reportMonth,
      reportYear,
      rentStartDate: firstPeriod.rentStartDate,
      rentEndDate: firstPeriod.rentEndDate,
      rentDueDate: firstPeriod.rentDueDate,
      baseRent: assignment.rentAmount,
      maintenanceCharges: finalMaintenanceCharges,
      previousBalance: 0,
      expenses: 0,
      totalPaid: 0,
      totalPayable: assignment.rentAmount + finalMaintenanceCharges,
      remainingBalance: assignment.rentAmount + finalMaintenanceCharges,
      paymentStatus: "Pending",
    });

    // Link rent to assignment
    assignment.rentHistory.push(firstRent._id);
    await assignment.save();

    // ==============================
    // 📱 Notify Owner/Manager
    // ==============================
    try {
      await notifyAssignmentAccepted(assignment.owner, assignment.manager, {
        tenantName: tenant?.fullName || "Tenant",
        flatNumber: flat?.flatNumber || "",
      });
      // Also send the legacy notification
      await notifyNewTenantAdded(
        assignment.owner,
        assignment.manager,
        tenant?.fullName || "Tenant",
        flat?.flatNumber || ""
      );
    } catch (notifyErr) {
      console.error("⚠️ Notification failed (continuing):", notifyErr.message);
    }

    return res.status(200).json(
      ApiResponse.success(
        {
          assignmentId: assignment._id,
          status: "Active",
          firstRent: {
            rentId: firstRent._id,
            month: firstRent.month,
            year: firstRent.year,
            dueDate: firstPeriod.rentDueDate,
            paymentMode,
          },
        },
        "Assignment accepted successfully. Tenant is now active."
      )
    );
  } catch (error) {
    console.error("❌ Error accepting assignment:", error);
    return res.status(500).json(ApiResponse.error("Failed to accept assignment", error.message));
  }
});

// ============================================================
// ❌ POST /api/v1/tenant/assignment/:assignmentId/reject
// Tenant rejects a "Pending Acceptance" assignment
// ============================================================
const rejectAssignment = asyncHandler(async (req, res) => {
  try {
    const tenantId = req.user._id;
    const { assignmentId } = req.params;

    const assignment = await Assignment.findById(assignmentId);
    if (!assignment) {
      return res.status(404).json(ApiResponse.error("Assignment not found"));
    }

    if (assignment.tenant.toString() !== tenantId.toString()) {
      return res.status(403).json(ApiResponse.error("Access denied. This assignment is not yours."));
    }

    if (assignment.status !== "Pending Acceptance") {
      return res.status(400).json(ApiResponse.error(`Cannot reject an assignment with status: ${assignment.status}`));
    }

    // ==============================
    // ❌ Cancel the assignment
    // ==============================
    assignment.status = "Cancelled";
    await assignment.save();

    // ==============================
    // 🔓 Release the flat
    // ==============================
    const flat = await FlatModel.findById(assignment.flat);
    if (flat) {
      flat.isAvailable = true;
      flat.hasVacancy = true;
      flat.tenant = null;
      await flat.save();

      const building = await BuildingModel.findById(assignment.building);
      if (building) {
        await building.updateFlatStats();
      }
    }

    // ==============================
    // 🔄 Reset tenant deprecated fields
    // ==============================
    const tenant = await Tenant.findById(tenantId);
    if (tenant) {
      tenant.flat = null;
      tenant.building = null;
      tenant.manager = null;
      tenant.rentAmount = 0;
      tenant.leaseStart = null;
      tenant.leaseEnd = null;
      tenant.rentDueDay = 0;
      tenant.parking = {};
      tenant.conditions = {};
      tenant.totalMembers = 0;
      tenant.securityDeposit = {
        totalDeposit: 0,
        paidDeposit: 0,
        remainingDeposit: 0,
        paymentStatus: "Pending",
        payments: [],
      };
      tenant.isActiveTenant = false;
      tenant.rentStatus = null;
      await tenant.save();
    }

    // 📱 Notify Owner/Manager
    try {
      await notifyAssignmentRejected(assignment.owner, assignment.manager, {
        tenantName: tenant?.fullName || "Tenant",
        flatNumber: flat?.flatNumber || "",
      });
    } catch (notifyErr) {
      console.error("⚠️ Notification failed (continuing):", notifyErr.message);
    }

    return res.status(200).json(
      ApiResponse.success(
        { assignmentId: assignment._id, status: "Cancelled" },
        "Assignment rejected. Flat is now available."
      )
    );
  } catch (error) {
    console.error("❌ Error rejecting assignment:", error);
    return res.status(500).json(ApiResponse.error("Failed to reject assignment", error.message));
  }
});

// ============================================================
// Helper to convert flat bracket-notation form keys into deep nested objects (e.g. terms[parking][car] -> terms: { parking: { car: 1 } })
const parseNestedKeys = (obj) => {
  if (!obj || typeof obj !== "object") return obj;
  const result = {};
  for (const key in obj) {
    if (!Object.prototype.hasOwnProperty.call(obj, key)) continue;
    const val = obj[key];

    let coercedVal = val;
    if (typeof val === "string") {
      const trimmed = val.trim();
      if (trimmed === "true") coercedVal = true;
      else if (trimmed === "false") coercedVal = false;
      else if (trimmed === "null") coercedVal = null;
      else if (trimmed === "undefined") coercedVal = undefined;
      else if (trimmed !== "" && !isNaN(Number(trimmed))) coercedVal = Number(trimmed);
    } else if (val && typeof val === "object") {
      coercedVal = parseNestedKeys(val);
    }

    if (key.includes("[") && key.includes("]")) {
      const normalizedPath = key.replace(/\[([^\]]+)\]/g, ".$1").replace(/\.+/g, ".");
      const parts = normalizedPath.split(".");
      let current = result;
      for (let i = 0; i < parts.length - 1; i++) {
        const part = parts[i];
        if (!current[part] || typeof current[part] !== "object") {
          current[part] = {};
        }
        current = current[part];
      }
      const last = parts[parts.length - 1];
      current[last] = coercedVal;
    } else {
      result[key] = coercedVal;
    }
  }
  return result;
};

// 🔄 POST /api/v1/assignment/:assignmentId/propose-reassignment
// Owner/Manager proposes lease renewal (new leaseEnd + optional conditions)
// Only for "Fixed and Defined" leaseType assignments
// ============================================================
const proposeReassignment = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { assignmentId } = req.params;
    const parsedBody = parseNestedKeys(req.body);
    const { proposedLeaseEnd, proposedRentAmount, proposedConditions } = parsedBody;

    if (!proposedLeaseEnd) {
      return res.status(400).json(ApiResponse.error("proposedLeaseEnd is required for reassignment."));
    }

    const assignment = await Assignment.findById(assignmentId);
    if (!assignment) {
      return res.status(404).json(ApiResponse.error("Assignment not found"));
    }

    if (assignment.status !== "Active") {
      return res.status(400).json(ApiResponse.error("Can only propose reassignment for active assignments."));
    }

    if (assignment.conditions?.leaseType !== "Fixed and Defined") {
      return res.status(400).json(ApiResponse.error("Reassignment proposals are only for 'Fixed and Defined' leases."));
    }

    // Permission check
    const flat = await FlatModel.findById(assignment.flat);
    if (!flat) return res.status(404).json(ApiResponse.error("Flat not found"));

    if (user.role === "Owner") {
      if (flat.owner.toString() !== user._id.toString()) {
        return res.status(403).json(ApiResponse.error("Access denied. You do not own this flat."));
      }
    }

    if (user.role === "Manager") {
      const manager = await Manager.findById(user._id);
      if (!manager.responsibilities?.tenantAssign) {
        return res.status(403).json(ApiResponse.error("Access denied. Tenant assignment permission missing."));
      }
      if (flat.manager?.toString() !== user._id.toString()) {
        return res.status(403).json(ApiResponse.error("Access denied. You are not assigned to this flat."));
      }
    }

    // Check no pending or approved (not yet applied) update already exists
    if (assignment.pendingUpdates?.status === "Pending" || assignment.pendingUpdates?.status === "Approved") {
      return res.status(400).json(ApiResponse.error("There is already a pending/approved update for this assignment."));
    }

    // ==============================
    // 🧹 Sanitize Form-Data Inputs
    // ==============================
    const trimStr = (val) => typeof val === "string" ? val.trim() : val;
    const parseBool = (val) => {
      if (typeof val === "boolean") return val;
      if (typeof val === "string") return val.trim().toLowerCase() === "true";
      return Boolean(val);
    };
    const parseDate = (val) => {
      if (!val || trimStr(val) === "null" || trimStr(val) === "undefined") return null;
      const d = new Date(trimStr(val));
      return isNaN(d.getTime()) ? null : d;
    };

    const maintenanceCharges = parsedBody.maintenanceCharges !== undefined ? parsedBody.maintenanceCharges : (proposedConditions?.maintenanceCharges !== undefined ? proposedConditions.maintenanceCharges : undefined);
    const incomingMaintenance = maintenanceCharges !== undefined ? Number(maintenanceCharges) : undefined;

    const parsedConditions = (proposedConditions || incomingMaintenance !== undefined) ? {
      rentIncreaseAfterMonths: proposedConditions?.rentIncreaseAfterMonths !== undefined ? Number(proposedConditions.rentIncreaseAfterMonths) : undefined,
      rentIncreaseType: proposedConditions?.rentIncreaseType ? trimStr(proposedConditions.rentIncreaseType) : undefined,
      rentIncreaseValue: proposedConditions?.rentIncreaseValue !== undefined ? Number(proposedConditions.rentIncreaseValue) : undefined,
      paymentMode: proposedConditions?.paymentMode ? trimStr(proposedConditions.paymentMode) : undefined,
      paidDateForEveryMonth: proposedConditions?.paidDateForEveryMonth !== undefined ? Number(proposedConditions.paidDateForEveryMonth) : undefined,
      securityDepositAmount: proposedConditions?.securityDepositAmount !== undefined ? Number(proposedConditions.securityDepositAmount) : undefined,
      securityDepositDate: proposedConditions?.securityDepositDate !== undefined ? parseDate(proposedConditions.securityDepositDate) : undefined,
      moveInDate: proposedConditions?.moveInDate !== undefined ? parseDate(proposedConditions.moveInDate) : undefined,
      rentStartDate: proposedConditions?.rentStartDate !== undefined ? parseDate(proposedConditions.rentStartDate) : undefined,
      leaseType: proposedConditions?.leaseType ? trimStr(proposedConditions.leaseType) : undefined,
      lastIncreaseDate: proposedConditions?.lastIncreaseDate !== undefined ? parseDate(proposedConditions.lastIncreaseDate) : undefined,
      maintenanceCharges: incomingMaintenance,
      lateFee: proposedConditions?.lateFee ? {
        enabled: proposedConditions.lateFee.enabled !== undefined ? parseBool(proposedConditions.lateFee.enabled) : undefined,
        frequency: proposedConditions.lateFee.frequency ? trimStr(proposedConditions.lateFee.frequency) : undefined,
        type: proposedConditions.lateFee.type ? trimStr(proposedConditions.lateFee.type) : undefined,
        value: proposedConditions.lateFee.value !== undefined ? Number(proposedConditions.lateFee.value) : undefined,
      } : undefined
    } : {};

    // Get agreement file URL from S3 upload middleware (if uploaded)
    const agreementUrl = req.s3Uploads?.agreement?.url || null;
    const deleteAgreement =
      parsedBody.deleteAgreement === true ||
      parsedBody.proposedConditions?.deleteAgreement === true ||
      req.body.agreement === "delete" ||
      req.body.agreement === "null";

    if (agreementUrl) {
      if (assignment.conditions?.agreement) await deleteObjectByUrl(assignment.conditions.agreement);
      parsedConditions.agreement = agreementUrl;
    } else if (deleteAgreement) {
      if (assignment.conditions?.agreement) await deleteObjectByUrl(assignment.conditions.agreement);
      parsedConditions.agreement = null;
    }

    // Directly approve — no tenant approval needed
    const oldLeaseEnd = assignment.leaseEnd;

    // 1. Extend the leaseEnd instantly so the system knows tenant is staying
    assignment.leaseEnd = new Date(trimStr(proposedLeaseEnd));

    // 2. Store the approved update with effective date = old lease end
    assignment.pendingUpdates = {
      type: "Reassignment",
      status: "Approved",
      proposedLeaseEnd: new Date(trimStr(proposedLeaseEnd)),
      proposedRentAmount: proposedRentAmount !== undefined ? Number(proposedRentAmount) : assignment.rentAmount,
      proposedConditions: parsedConditions,
      proposedBy: user._id,
      proposedByRole: user.role,
      proposedAt: new Date(),
      effectiveDate: oldLeaseEnd || new Date(), // Rent/condition changes apply at old lease end
      respondedAt: new Date(),
    };

    await assignment.save();

    console.log(`✅ Reassignment directly approved for assignment ${assignmentId}. Lease extended to ${assignment.leaseEnd}. Rent/Conditions scheduled for ${assignment.pendingUpdates.effectiveDate}`);

    // Notify tenant about the reassignment
    try {
      const building = await BuildingModel.findById(assignment.building).select("buildingName").lean();
      await notifyReassignmentProposed(assignment.tenant, {
        flatNumber: flat.flatNumber,
        buildingName: building?.buildingName || "",
        newLeaseEnd: moment(proposedLeaseEnd).format("DD MMM YYYY"),
      });
    } catch (notifyErr) {
      console.error("⚠️ Notification failed (continuing):", notifyErr.message);
    }

    return res.status(200).json(
      ApiResponse.success(
        {
          assignmentId: assignment._id,
          leaseEnd: assignment.leaseEnd,
          pendingUpdates: assignment.pendingUpdates,
        },
        "Reassignment approved directly. Lease extended and conditions scheduled."
      )
    );
  } catch (error) {
    console.error("❌ Error proposing reassignment:", error);
    return res.status(500).json(ApiResponse.error("Failed to propose reassignment", error.message));
  }
});

// ============================================================
// 📝 Patch /api/v1/assignment/:assignmentId/conditions
// Owner/Manager proposes a condition update (mid-lease)
// Changes are NOT applied immediately — stored as pendingUpdates
// ============================================================
const proposeConditionUpdate = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { assignmentId } = req.params;
    const parsedBody = parseNestedKeys(req.body);
    const {
      rentAmount,
      rentStartDate,
      leaseEnd,
      rentDueDay,
      conditions: newConditions,
      parking,
      totalMembers,
      petsAllowed,
      foodPreference,
    } = parsedBody;

    const assignment = await Assignment.findById(assignmentId);
    if (!assignment) {
      return res.status(404).json(ApiResponse.error("Assignment not found"));
    }

    // Get agreement file URL from S3 upload middleware (if uploaded)
    const agreementUrl = req.s3Uploads?.agreement?.url || null;
    const deleteAgreement =
      parsedBody.deleteAgreement === true ||
      parsedBody.conditions?.deleteAgreement === true ||
      req.body.agreement === "delete" ||
      req.body.agreement === "null";

    if (agreementUrl || deleteAgreement) {
      if (assignment.conditions?.agreement) await deleteObjectByUrl(assignment.conditions.agreement);
    }

    if (assignment.status !== "Active") {
      return res.status(400).json(ApiResponse.error("Can only update conditions for active assignments."));
    }

    // Permission check
    const flat = await FlatModel.findById(assignment.flat);
    if (!flat) return res.status(404).json(ApiResponse.error("Flat not found"));

    if (user.role === "Owner") {
      if (flat.owner.toString() !== user._id.toString()) {
        return res.status(403).json(ApiResponse.error("Access denied. You do not own this flat."));
      }
    }

    if (user.role === "Manager") {
      const manager = await Manager.findById(user._id);
      if (!manager.responsibilities?.tenantAssign) {
        return res.status(403).json(ApiResponse.error("Access denied. Tenant assignment permission missing."));
      }
      if (flat.manager?.toString() !== user._id.toString()) {
        return res.status(403).json(ApiResponse.error("Access denied. You are not assigned to this flat."));
      }
    }

    // ==============================
    // 🛡️ 2-Step Handshake Check
    // ==============================
    const pending = assignment.pendingUpdates;

    // 1. If no pending request at all
    if (!pending || pending.status === "Rejected") {
      return res.status(400).json(ApiResponse.error("You must first send a 'Permission Request' and get tenant approval before proposing new conditions."));
    }

    // 2. If a request exists but is still 'Pending' (waiting for tenant response)
    if (pending.status === "Pending") {
      return res.status(400).json(ApiResponse.error(`Wait for tenant to ${pending.type === "Permission" ? "grant permission" : "approve current proposal"} before proceeding.`));
    }

    // 3. If permission was granted, we can now propose the actual conditions
    if (pending.type === "Permission" && pending.status !== "Approved") {
      return res.status(400).json(ApiResponse.error("Permission request must be approved by the tenant first."));
    }

    // ==============================
    // 🧹 Sanitize Form-Data Inputs
    // ==============================
    const trimStr = (val) => typeof val === "string" ? val.trim() : val;
    const parseBool = (val) => {
      if (typeof val === "boolean") return val;
      if (typeof val === "string") return val.trim().toLowerCase() === "true";
      return Boolean(val);
    };
    const parseDate = (val) => {
      if (!val || trimStr(val) === "null" || trimStr(val) === "undefined") return null;
      const d = new Date(trimStr(val));
      return isNaN(d.getTime()) ? null : d;
    };

    const maintenanceCharges = parsedBody.maintenanceCharges !== undefined ? parsedBody.maintenanceCharges : newConditions?.maintenanceCharges;
    const incomingMaintenance = maintenanceCharges !== undefined ? Number(maintenanceCharges) : undefined;

    const parsedConditions = (newConditions || incomingMaintenance !== undefined) ? {
      rentIncreaseAfterMonths: newConditions?.rentIncreaseAfterMonths !== undefined ? Number(newConditions.rentIncreaseAfterMonths) : undefined,
      rentIncreaseType: newConditions?.rentIncreaseType ? trimStr(newConditions.rentIncreaseType) : undefined,
      rentIncreaseValue: newConditions?.rentIncreaseValue !== undefined ? Number(newConditions.rentIncreaseValue) : undefined,
      paymentMode: newConditions?.paymentMode ? trimStr(newConditions.paymentMode) : undefined,
      paidDateForEveryMonth: newConditions?.paidDateForEveryMonth !== undefined ? Number(newConditions.paidDateForEveryMonth) : undefined,
      securityDepositAmount: newConditions?.securityDepositAmount !== undefined ? Number(newConditions.securityDepositAmount) : undefined,
      securityDepositDate: newConditions?.securityDepositDate !== undefined ? parseDate(newConditions.securityDepositDate) : undefined,
      moveInDate: newConditions?.moveInDate !== undefined ? parseDate(newConditions.moveInDate) : undefined,
      rentStartDate: newConditions?.rentStartDate !== undefined ? parseDate(newConditions.rentStartDate) : undefined,
      leaseType: newConditions?.leaseType ? trimStr(newConditions.leaseType) : undefined,
      lastIncreaseDate: newConditions?.lastIncreaseDate !== undefined ? parseDate(newConditions.lastIncreaseDate) : undefined,
      maintenanceCharges: incomingMaintenance,
      lateFee: newConditions?.lateFee ? {
        enabled: newConditions.lateFee.enabled !== undefined ? parseBool(newConditions.lateFee.enabled) : undefined,
        frequency: newConditions.lateFee.frequency ? trimStr(newConditions.lateFee.frequency) : undefined,
        type: newConditions.lateFee.type ? trimStr(newConditions.lateFee.type) : undefined,
        value: newConditions.lateFee.value !== undefined ? Number(newConditions.lateFee.value) : undefined,
      } : undefined
    } : undefined;

    const parsedLeaseEnd = leaseEnd !== undefined ? parseDate(leaseEnd) : undefined;

    // Build proposed conditions
    const proposedConditions = {
      rentIncreaseAfterMonths: parsedConditions?.rentIncreaseAfterMonths ?? assignment.conditions?.rentIncreaseAfterMonths,
      rentIncreaseType: parsedConditions?.rentIncreaseType ?? assignment.conditions?.rentIncreaseType,
      rentIncreaseValue: parsedConditions?.rentIncreaseValue ?? assignment.conditions?.rentIncreaseValue,
      paymentMode: parsedConditions?.paymentMode ?? assignment.conditions?.paymentMode,
      paidDateForEveryMonth: parsedConditions?.paidDateForEveryMonth ?? assignment.conditions?.paidDateForEveryMonth,
      securityDepositAmount: parsedConditions?.securityDepositAmount ?? assignment.conditions?.securityDepositAmount,
      securityDepositDate: parsedConditions?.securityDepositDate !== undefined ? parsedConditions.securityDepositDate : assignment.conditions?.securityDepositDate,
      moveInDate: parsedConditions?.moveInDate !== undefined ? parsedConditions.moveInDate : assignment.conditions?.moveInDate,
      rentStartDate: parsedConditions?.rentStartDate !== undefined ? parsedConditions.rentStartDate : assignment.conditions?.rentStartDate,
      leaseType: parsedConditions?.leaseType ?? assignment.conditions?.leaseType,
      lastIncreaseDate: parsedConditions?.lastIncreaseDate !== undefined ? parsedConditions.lastIncreaseDate : assignment.conditions?.lastIncreaseDate,
      agreement: deleteAgreement ? null : (agreementUrl || assignment.conditions?.agreement),
      maintenanceCharges: parsedConditions?.maintenanceCharges ?? assignment.conditions?.maintenanceCharges ?? flat.maintenanceCharges ?? 0,
      lateFee: parsedConditions?.lateFee ? {
        enabled: parsedConditions.lateFee.enabled ?? assignment.conditions?.lateFee?.enabled ?? false,
        frequency: parsedConditions.lateFee.frequency ?? assignment.conditions?.lateFee?.frequency ?? "Weekly",
        type: parsedConditions.lateFee.type ?? assignment.conditions?.lateFee?.type ?? "Flat",
        value: parsedConditions.lateFee.value ?? assignment.conditions?.lateFee?.value ?? 0,
      } : assignment.conditions?.lateFee,
    };

    // Calculate effectiveDate (start of next month)
    const effectiveDate = moment().tz("Asia/Kolkata").add(1, "month").startOf("month").toDate();

    // Build change description for notification
    const changes = [];
    if (rentAmount !== undefined && Number(rentAmount) !== assignment.rentAmount) {
      changes.push(`Rent: ₹${assignment.rentAmount} → ₹${Number(rentAmount)}`);
    }
    const oldMaintenance = assignment.conditions?.maintenanceCharges ?? flat.maintenanceCharges ?? 0;
    if (incomingMaintenance !== undefined && incomingMaintenance !== oldMaintenance) {
      changes.push(`Maintenance: ₹${oldMaintenance} → ₹${incomingMaintenance}`);
    }
    if (parsedConditions?.rentIncreaseType && parsedConditions.rentIncreaseType !== assignment.conditions?.rentIncreaseType) {
      changes.push(`Increase type: ${parsedConditions.rentIncreaseType}`);
    }
    if (parsedConditions?.rentIncreaseValue && parsedConditions.rentIncreaseValue !== assignment.conditions?.rentIncreaseValue) {
      changes.push(`Increase value: ${parsedConditions.rentIncreaseValue}`);
    }
    if (parsedConditions?.lateFee) {
      const oldEnabled = assignment.conditions?.lateFee?.enabled || false;
      const newEnabled = parsedConditions.lateFee.enabled;
      if (newEnabled !== undefined && oldEnabled !== newEnabled) {
        changes.push(`Late fee enabled: ${newEnabled ? "Yes" : "No"}`);
      }
    }

    // Store proposal
    assignment.pendingUpdates = {
      type: "ConditionUpdate",
      status: "Pending",
      effectiveDate,
      proposedLeaseEnd: parsedLeaseEnd !== undefined ? parsedLeaseEnd : assignment.leaseEnd,
      proposedRentAmount: rentAmount !== undefined ? Number(rentAmount) : assignment.rentAmount,
      proposedConditions,
      proposedParking: parking ? {
        car: parking.car !== undefined ? parking.car : assignment.parking?.car || null,
        bike: parking.bike !== undefined ? parking.bike : assignment.parking?.bike || null,
        auto: parking.auto !== undefined ? parking.auto : assignment.parking?.auto || null,
      } : undefined,
      proposedStayInfo: (totalMembers !== undefined || petsAllowed !== undefined || foodPreference !== undefined) ? {
        ...(totalMembers !== undefined && { totalMembers: Number(totalMembers) }),
        ...(petsAllowed !== undefined && { petsAllowed: parseBool(petsAllowed) }),
        ...(foodPreference !== undefined && { foodPreference: trimStr(foodPreference) }),
      } : undefined,
      proposedBy: user._id,
      proposedByRole: user.role,
      proposedAt: new Date(),
      previousSnapshot: {
        conditions: {
          ...assignment.conditions?.toObject?.() || assignment.conditions,
          maintenanceCharges: oldMaintenance
        },
        parking: assignment.parking,
        stayInfo: {
          totalMembers: assignment.totalMembers,
          petsAllowed: assignment.petsAllowed,
          foodPreference: assignment.foodPreference,
        },
        rentAmount: assignment.rentAmount,
        leaseEnd: assignment.leaseEnd,
      },
    };

    await assignment.save();

    // Notify tenant
    try {
      const building = await BuildingModel.findById(assignment.building).select("buildingName").lean();
      await notifyConditionUpdateProposed(assignment.tenant, {
        flatNumber: flat.flatNumber,
        buildingName: building?.buildingName || "",
        changeDescription: changes.length > 0 ? changes.join(", ") : "Conditions updated",
      });
    } catch (notifyErr) {
      console.error("⚠️ Notification failed (continuing):", notifyErr.message);
    }

    return res.status(200).json(
      ApiResponse.success(
        {
          assignmentId: assignment._id,
          pendingUpdates: assignment.pendingUpdates,
          effectiveDate: moment(effectiveDate).format("DD MMM YYYY"),
        },
        "Condition update proposal sent to tenant for approval. Will take effect from next month if approved."
      )
    );
  } catch (error) {
    console.error("❌ Error proposing condition update:", error);
    return res.status(500).json(ApiResponse.error("Failed to propose condition update", error.message));
  }
});

// ============================================================
// 📩 POST /api/v1/tenant/assignment/:assignmentId/respond-update
// Tenant accepts or rejects a pending update (Reassignment or ConditionUpdate)
// Body: { action: "accept" | "reject" }
// ============================================================
const tenantRespondToUpdate = asyncHandler(async (req, res) => {
  try {
    const tenantId = req.user._id;
    const { assignmentId } = req.params;
    const { action } = req.body; // "accept" or "reject"

    if (!["accept", "reject"].includes(action)) {
      return res.status(400).json(ApiResponse.error("action must be 'accept' or 'reject'."));
    }

    const assignment = await Assignment.findById(assignmentId);
    if (!assignment) {
      return res.status(404).json(ApiResponse.error("Assignment not found"));
    }

    if (assignment.tenant.toString() !== tenantId.toString()) {
      return res.status(403).json(ApiResponse.error("Access denied. This assignment is not yours."));
    }

    if (!assignment.pendingUpdates || assignment.pendingUpdates.status !== "Pending") {
      return res.status(400).json(ApiResponse.error("No pending update to respond to."));
    }

    const updateType = assignment.pendingUpdates.type;
    const flat = await FlatModel.findById(assignment.flat).select("flatNumber").lean();
    const tenant = await Tenant.findById(tenantId).select("fullName").lean();

    if (action === "accept") {
      // ==============================
      // ✅ ACCEPT
      // ==============================
      if (updateType === "Reassignment") {
        const oldLeaseEnd = assignment.leaseEnd;

        // 1. Extend the leaseEnd instantly so the system knows they are staying
        assignment.leaseEnd = assignment.pendingUpdates.proposedLeaseEnd;

        // 2. Schedule rent and condition changes to take effect at the end of the old lease
        assignment.pendingUpdates.status = "Approved";
        assignment.pendingUpdates.effectiveDate = oldLeaseEnd || new Date(); // Fallback to now if no old lease end
        assignment.pendingUpdates.respondedAt = new Date();
        await assignment.save();

        console.log(`✅ Reassignment accepted for assignment ${assignmentId}. Lease extended instantly. Rent/Conditions scheduled for ${assignment.pendingUpdates.effectiveDate}`);
      } else if (updateType === "ConditionUpdate") {
        const pending = assignment.pendingUpdates;

        // ✅ SAVE HISTORY
        assignment.conditionHistory.push({
          previousSnapshot: pending.previousSnapshot,
          newSnapshot: {
            conditions: pending.proposedConditions,
            parking: pending.proposedParking,
            stayInfo: pending.proposedStayInfo,
            rentAmount: pending.proposedRentAmount,
            leaseEnd: pending.proposedLeaseEnd,
          },
          changedBy: tenantId,
          changedByRole: "Tenant",
          effectiveDate: pending.effectiveDate,
        });

        // Mark as approved — will be applied by cron at effectiveDate
        assignment.pendingUpdates.status = "Approved";
        assignment.pendingUpdates.respondedAt = new Date();
        await assignment.save();

        console.log(`✅ Condition update approved for assignment ${assignmentId}. Will apply at ${assignment.pendingUpdates.effectiveDate}`);
      }

      // Notify owner/manager
      try {
        await notifyUpdateResponse(assignment.owner, assignment.manager, {
          tenantName: tenant?.fullName || "Tenant",
          flatNumber: flat?.flatNumber || "",
          updateType,
          accepted: true,
        });
      } catch (notifyErr) {
        console.error("⚠️ Notification failed (continuing):", notifyErr.message);
      }

      return res.status(200).json(
        ApiResponse.success(
          {
            assignmentId: assignment._id,
            updateType,
            status: updateType === "Reassignment" ? "Applied" : "Approved (effective next month)",
          },
          updateType === "Reassignment"
            ? "Lease renewal accepted. New lease end date applied."
            : "Condition update accepted. Changes will apply from next month."
        )
      );
    } else {
      // ==============================
      // ❌ REJECT
      // ==============================
      assignment.pendingUpdates = { status: "Rejected", type: updateType, respondedAt: new Date() };
      await assignment.save();

      // Notify owner/manager
      try {
        await notifyUpdateResponse(assignment.owner, assignment.manager, {
          tenantName: tenant?.fullName || "Tenant",
          flatNumber: flat?.flatNumber || "",
          updateType,
          accepted: false,
        });
      } catch (notifyErr) {
        console.error("⚠️ Notification failed (continuing):", notifyErr.message);
      }

      return res.status(200).json(
        ApiResponse.success(
          { assignmentId: assignment._id, updateType, status: "Rejected" },
          updateType === "Reassignment"
            ? "Lease renewal rejected. Tenant will need to vacate at lease end."
            : "Condition update rejected. Existing conditions will continue."
        )
      );
    }
  } catch (error) {
    console.error("❌ Error responding to update:", error);
    return res.status(500).json(ApiResponse.error("Failed to respond to update", error.message));
  }
});

// ============================================================
// 📋 GET /api/v1/tenant/assignment/:assignmentId/pending-update
// Tenant can view the details of a pending update
// ============================================================
const getPendingUpdate = asyncHandler(async (req, res) => {
  try {
    const tenantId = req.user._id;
    const { assignmentId } = req.params;
    const { type } = req.query;

    const assignment = await Assignment.findById(assignmentId)
      .select("pendingUpdates tenant flat building conditions rentAmount leaseEnd parking totalMembers petsAllowed foodPreference")
      .populate("flat", "flatNumber floorLabel")
      .populate("building", "buildingName")
      .lean();

    if (!assignment) {
      return res.status(404).json(ApiResponse.error("Assignment not found"));
    }

    if (assignment.tenant.toString() !== tenantId.toString()) {
      return res.status(403).json(ApiResponse.error("Access denied."));
    }

    if (!assignment.pendingUpdates || !assignment.pendingUpdates.type) {
      return res.status(200).json(ApiResponse.success(null, "No pending updates."));
    }

    if (type && assignment.pendingUpdates.type !== type) {
      return res.status(200).json(ApiResponse.success(null, `No pending ${type} update found.`));
    }

    // Build a comparison object for the frontend
    const comparison = {
      current: assignment.pendingUpdates.previousSnapshot ? {
        rentAmount: assignment.pendingUpdates.previousSnapshot.rentAmount,
        leaseEnd: assignment.pendingUpdates.previousSnapshot.leaseEnd,
        conditions: assignment.pendingUpdates.previousSnapshot.conditions,
        parking: assignment.pendingUpdates.previousSnapshot.parking,
        stayInfo: assignment.pendingUpdates.previousSnapshot.stayInfo,
      } : {
        rentAmount: assignment.rentAmount,
        leaseEnd: assignment.leaseEnd,
        conditions: assignment.conditions,
        parking: assignment.parking,
        stayInfo: {
          totalMembers: assignment.totalMembers,
          petsAllowed: assignment.petsAllowed,
          foodPreference: assignment.foodPreference,
        }
      },
      proposed: {
        rentAmount: assignment.pendingUpdates.proposedRentAmount ?? assignment.rentAmount,
        leaseEnd: assignment.pendingUpdates.proposedLeaseEnd ?? assignment.leaseEnd,
        conditions: { ...assignment.conditions, ...(assignment.pendingUpdates.proposedConditions || {}) },
        parking: { ...assignment.parking, ...(assignment.pendingUpdates.proposedParking || {}) },
        stayInfo: {
          totalMembers: assignment.totalMembers,
          petsAllowed: assignment.petsAllowed,
          foodPreference: assignment.foodPreference,
          ...(assignment.pendingUpdates.proposedStayInfo || {})
        },
      },
      updateType: assignment.pendingUpdates.type,
      status: assignment.pendingUpdates.status,
      effectiveDate: assignment.pendingUpdates.effectiveDate,
      proposedAt: assignment.pendingUpdates.proposedAt,
    };

    return res.status(200).json(
      ApiResponse.success(comparison, "Pending update details fetched.")
    );
  } catch (error) {
    console.error("❌ Error fetching pending update:", error);
    return res.status(500).json(ApiResponse.error("Failed to fetch pending update", error.message));
  }
});

// ============================================================
// 📋 GET /api/v1/owner/assignment/:assignmentId/pending-update
// Owner/Manager can view the details of a pending update
// ============================================================
const getOwnerPendingUpdate = asyncHandler(async (req, res) => {
  try {
    const userId = req.user._id;
    const { assignmentId } = req.params;
    const { type } = req.query;

    const assignment = await Assignment.findById(assignmentId)
      .select("pendingUpdates owner manager flat building conditions rentAmount leaseEnd parking totalMembers petsAllowed foodPreference")
      .populate("flat", "flatNumber floorLabel")
      .populate("building", "buildingName")
      .lean();

    if (!assignment) {
      return res.status(404).json(ApiResponse.error("Assignment not found"));
    }

    if (assignment.owner.toString() !== userId.toString() && assignment.manager?.toString() !== userId.toString()) {
      return res.status(403).json(ApiResponse.error("Access denied."));
    }

    if (!assignment.pendingUpdates || !assignment.pendingUpdates.type) {
      return res.status(200).json(ApiResponse.success(null, "No pending updates."));
    }

    if (type && assignment.pendingUpdates.type !== type) {
      return res.status(200).json(ApiResponse.success(null, `No pending ${type} update found.`));
    }

    // Build a comparison object for the frontend
    const comparison = {
      current: assignment.pendingUpdates.previousSnapshot ? {
        rentAmount: assignment.pendingUpdates.previousSnapshot.rentAmount,
        leaseEnd: assignment.pendingUpdates.previousSnapshot.leaseEnd,
        conditions: assignment.pendingUpdates.previousSnapshot.conditions,
        parking: assignment.pendingUpdates.previousSnapshot.parking,
        stayInfo: assignment.pendingUpdates.previousSnapshot.stayInfo,
      } : {
        rentAmount: assignment.rentAmount,
        leaseEnd: assignment.leaseEnd,
        conditions: assignment.conditions,
        parking: assignment.parking,
        stayInfo: {
          totalMembers: assignment.totalMembers,
          petsAllowed: assignment.petsAllowed,
          foodPreference: assignment.foodPreference,
        }
      },
      proposed: {
        rentAmount: assignment.pendingUpdates.proposedRentAmount ?? assignment.rentAmount,
        leaseEnd: assignment.pendingUpdates.proposedLeaseEnd ?? assignment.leaseEnd,
        conditions: { ...assignment.conditions, ...(assignment.pendingUpdates.proposedConditions || {}) },
        parking: { ...assignment.parking, ...(assignment.pendingUpdates.proposedParking || {}) },
        stayInfo: {
          totalMembers: assignment.totalMembers,
          petsAllowed: assignment.petsAllowed,
          foodPreference: assignment.foodPreference,
          ...(assignment.pendingUpdates.proposedStayInfo || {})
        },
      },
      updateType: assignment.pendingUpdates.type,
      status: assignment.pendingUpdates.status,
      step: assignment.pendingUpdates.step,
      effectiveDate: assignment.pendingUpdates.effectiveDate,
      proposedAt: assignment.pendingUpdates.proposedAt,
    };

    return res.status(200).json(
      ApiResponse.success(comparison, "Pending update details fetched.")
    );
  } catch (error) {
    console.error("❌ Error fetching pending update:", error);
    return res.status(500).json(ApiResponse.error("Failed to fetch pending update", error.message));
  }
});

// ============================================================
// 📋 GET /api/v1/tenant/assignment-requests

// Returns a list of all pending requests for the logged-in tenant
// ============================================================
const getTenantPendingRequests = asyncHandler(async (req, res) => {
  try {
    const tenantId = req.user._id;

    const query = {
      tenant: tenantId,
      $or: [
        { status: "Pending Acceptance" },
        { "pendingUpdates.status": "Pending" }
      ]
    };

    const pendingRequests = await Assignment.find(query)
      .populate("flat", "flatNumber floorLabel")
      .populate("building", "buildingName")
      .populate("owner", "fullName phone")
      .populate("manager", "fullName phone")
      .sort({ updatedAt: -1 })
      .lean();

    const result = {
      initialAssignments: [],
      reassignments: [],
      conditionUpdates: []
    };

    pendingRequests.forEach(req => {
      if (req.status === "Pending Acceptance") {
        result.initialAssignments.push(req);
      } else if (req.pendingUpdates?.type === "Reassignment") {
        result.reassignments.push(req);
      } else if (req.pendingUpdates?.type === "ConditionUpdate") {
        result.conditionUpdates.push(req);
      }
    });

    // 📄 Fetch lease agreement requests pending acceptance by this tenant
    const pendingLeases = await LeaseAgreement.find({
      tenant: tenantId,
      status: "Pending Acceptance"
    })
      .populate("flat", "flatNumber floorLabel")
      .populate("building", "buildingName")
      .populate("owner", "fullName phone")
      .populate("manager", "fullName phone")
      .sort({ updatedAt: -1 })
      .lean();

    return res.status(200).json(
      ApiResponse.success(
        {
          all: pendingRequests,
          grouped: result,
          leaseRequests: pendingLeases
        },
        "Tenant pending assignment requests fetched successfully"
      )
    );
  } catch (error) {
    console.error("❌ Error fetching tenant pending requests:", error);
    return res.status(500).json(ApiResponse.error("Failed to fetch tenant pending requests", error.message));
  }
});

// ============================================================
// 📋 GET /api/v1/owner/assignment-requests & /api/v1/manager/assignment-requests
// Returns a list of all pending requests (Initial Assignments, Reassignments, Condition Updates)
// ============================================================
const getOwnerManagerAssignmentRequests = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const role = req.userType || user.role;

    // Validate role
    if (!["owner", "manager"].includes(role.toLowerCase())) {
      return res.status(403).json(ApiResponse.error("Access denied. Only Owner or Manager can access."));
    }

    let query = {
      $or: [
        { status: "Pending Acceptance" },
        { "pendingUpdates.status": "Pending" }
      ]
    };

    if (role.toLowerCase() === "owner") {
      query.owner = user._id;
    } else {
      // Manager can only see requests for flats they manage
      const managerRecord = await Manager.findById(user._id).select("owner");
      if (!managerRecord) {
        return res.status(403).json(ApiResponse.error("Manager record not found"));
      }
      query.manager = user._id;
    }

    const pendingRequests = await Assignment.find(query)
      .populate("tenant", "fullName profilePhoto phone")
      .populate("flat", "flatNumber floorLabel")
      .populate("building", "buildingName")
      .sort({ updatedAt: -1 })
      .lean();

    // Grouping them for easier frontend consumption
    const result = {
      initialAssignments: [],
      reassignments: [],
      conditionUpdates: []
    };

    pendingRequests.forEach(req => {
      if (req.status === "Pending Acceptance") {
        result.initialAssignments.push(req);
      } else if (req.pendingUpdates?.type === "Reassignment") {
        result.reassignments.push(req);
      } else if (req.pendingUpdates?.type === "ConditionUpdate") {
        result.conditionUpdates.push(req);
      }
    });

    return res.status(200).json(
      ApiResponse.success(
        { all: pendingRequests, grouped: result },
        "Pending assignment requests fetched successfully"
      )
    );
  } catch (error) {
    console.error("❌ Error fetching assignment requests:", error);
    return res.status(500).json(ApiResponse.error("Failed to fetch assignment requests", error.message));
  }
});



// ============================================================
// 📨 POST /api/v1/assignment/:assignmentId/change-request
// Owner/Manager sends a "Permission Request" to update conditions
// ============================================================
const createChangeRequest = asyncHandler(async (req, res) => {
  const { assignmentId } = req.params;
  const user = req.user;

  const assignment = await Assignment.findById(assignmentId);
  if (!assignment || assignment.status !== "Active") {
    return res.status(404).json(ApiResponse.error("Active assignment not found"));
  }

  // Permission check
  const isOwner = assignment.owner.toString() === user._id.toString();
  const isManager = assignment.manager?.toString() === user._id.toString();
  if (!isOwner && !isManager) {
    return res.status(403).json(ApiResponse.error("Access denied. You are not authorized for this flat."));
  }

  if (assignment.pendingUpdates?.status === "Pending") {
    return res.status(400).json(ApiResponse.error(`A ${assignment.pendingUpdates.type} request is already pending.`));
  }

  assignment.pendingUpdates = {
    type: "Permission",
    step: "Permission",
    status: "Pending",
    proposedBy: user._id,
    proposedByRole: user.role,
    proposedAt: new Date(),
  };

  await assignment.save();

  // 📱 Notify tenant about permission request
  try {
    const flatDoc = await FlatModel.findById(assignment.flat).select("flatNumber").lean();
    const buildingDoc = await BuildingModel.findById(assignment.building).select("buildingName").lean();
    const ownerName = user.fullName || "Owner/Manager";

    await notifyUpdatePermissionRequested(assignment.tenant, {
      flatNumber: flatDoc?.flatNumber || "",
      buildingName: buildingDoc?.buildingName || "",
      ownerName: ownerName,
    });
  } catch (notifyErr) {
    console.error("⚠️ Notification failed (continuing):", notifyErr.message);
  }

  return res.status(200).json(
    ApiResponse.success(null, "Permission request sent to tenant successfully")
  );
});

// ============================================================
// 📩 PATCH /api/v1/assignment/:assignmentId/respond-permission
// Tenant accepts or rejects the permission request
// Body: { action: "Approve" | "Reject" }
// ============================================================
const respondToChangeRequest = asyncHandler(async (req, res) => {
  const { assignmentId } = req.params;
  const { action } = req.body; // "Approve" or "Reject"
  const user = req.user;
  const tenantId = user._id;

  if (!["Approve", "Reject"].includes(action)) {
    return res.status(400).json(ApiResponse.error("Action must be 'Approve' or 'Reject'"));
  }

  const assignment = await Assignment.findById(assignmentId);
  if (!assignment) {
    return res.status(404).json(ApiResponse.error("Assignment not found"));
  }

  if (assignment.tenant.toString() !== tenantId.toString()) {
    return res.status(403).json(ApiResponse.error("Access denied. This is not your assignment."));
  }

  const pending = assignment.pendingUpdates;
  if (!pending || pending.type !== "Permission" || pending.status !== "Pending") {
    return res.status(400).json(ApiResponse.error("No pending permission request found"));
  }

  if (action === "Approve") {
    pending.status = "Approved";
    pending.step = "Condition"; // Move to next step
  } else {
    pending.status = "Rejected";
  }

  pending.respondedAt = new Date();
  await assignment.save();

  // 📱 Notify owner/manager about response
  try {
    const flatDoc = await FlatModel.findById(assignment.flat).select("flatNumber").lean();
    await notifyUpdatePermissionResponse(assignment.owner, assignment.manager, {
      tenantName: user.fullName || "Tenant",
      flatNumber: flatDoc?.flatNumber || "",
      accepted: action === "Approve",
    });
  } catch (notifyErr) {
    console.error("⚠️ Notification failed (continuing):", notifyErr.message);
  }

  return res.status(200).json(
    ApiResponse.success(
      { status: pending.status, step: pending.step },
      `Permission request ${action.toLowerCase()}ed successfully`
    )
  );
});

// ============================================================
// 📋 GET /api/v1/owner/assignment/change-requests
// Owner/Manager views their sent permission/condition requests
// ============================================================
const getOwnerRequests = asyncHandler(async (req, res) => {
  const userId = req.user._id;
  const { assignmentId, type } = req.query; // 🆕 Optional query parameters

  const validTypes = ["Permission", "ConditionUpdate", "Reassignment"];
  const filter = {
    $or: [{ owner: userId }, { manager: userId }],
    "pendingUpdates.type": type && validTypes.includes(type)
      ? type
      : { $in: validTypes }
  };

  if (assignmentId) {
    filter._id = assignmentId;
  }

  const requests = await Assignment.find(filter)
  .select("pendingUpdates flat building tenant updatedAt")
  .populate("tenant", "fullName phone profilePhoto")
  .populate("flat", "flatNumber floorLabel")
  .populate("building", "buildingName")
  .sort({ updatedAt: -1 });

  // Group by status
  const grouped = {
    pending: [],
    approved: [],
    rejected: []
  };

  requests.forEach(req => {
    const formatted = {
      assignmentId: req._id,
      request: req.pendingUpdates,
      flat: req.flat,
      building: req.building,
      tenant: req.tenant,
      updatedAt: req.updatedAt
    };

    if (req.pendingUpdates.status === "Pending") grouped.pending.push(formatted);
    else if (req.pendingUpdates.status === "Approved") grouped.approved.push(formatted);
    else if (req.pendingUpdates.status === "Rejected") grouped.rejected.push(formatted);
  });

  return res.status(200).json(
    ApiResponse.success(grouped, "Owner change requests fetched and grouped successfully")
  );
});

// ============================================================
// 📋 GET /api/v1/tenant/assignment/change-requests
// Tenant views received permission/condition requests
// ============================================================
const getTenantRequests = asyncHandler(async (req, res) => {
  const userId = req.user._id;
  const { assignmentId, type } = req.query; // 🆕 Optional query parameters

  const validTypes = ["Permission", "ConditionUpdate", "Reassignment"];
  const filter = {
    tenant: userId,
    "pendingUpdates.type": type && validTypes.includes(type)
      ? type
      : { $in: validTypes }
  };

  if (assignmentId) {
    filter._id = assignmentId;
  }

  const requests = await Assignment.find(filter)
  .select("pendingUpdates flat building owner manager updatedAt")
  .populate("owner", "fullName phone profilePhoto")
  .populate("manager", "fullName phone profilePhoto")
  .populate("flat", "flatNumber floorLabel")
  .populate("building", "buildingName")
  .sort({ updatedAt: -1 });

  // Group by status
  const grouped = {
    pending: [],
    approved: [],
    rejected: []
  };

  requests.forEach(req => {
    const formatted = {
      assignmentId: req._id,
      request: req.pendingUpdates,
      flat: req.flat,
      building: req.building,
      owner: req.owner,
      manager: req.manager,
      updatedAt: req.updatedAt
    };

    if (req.pendingUpdates.status === "Pending") grouped.pending.push(formatted);
    else if (req.pendingUpdates.status === "Approved") grouped.approved.push(formatted);
    else if (req.pendingUpdates.status === "Rejected") grouped.rejected.push(formatted);
  });

  return res.status(200).json(
    ApiResponse.success(grouped, "Tenant change requests fetched and grouped successfully")
  );
});

// ============================================================
// 🔄 PATCH /assignment/:assignmentId/agreement
// Upload or update the agreement document for an assignment
// ============================================================
const uploadAgreement = asyncHandler(async (req, res) => {
  try {
    const { assignmentId } = req.params;
    const { deleteDocument, removeAgreement } = req.body || {};

    const assignment = await Assignment.findById(assignmentId);
    if (!assignment) {
      return res.status(404).json(ApiResponse.error("Assignment not found"));
    }

    // Initialize conditions object if it doesn't exist
    if (!assignment.conditions) {
      assignment.conditions = {};
    }

    const isDelete =
      deleteDocument === "true" ||
      deleteDocument === true ||
      removeAgreement === "true" ||
      removeAgreement === true ||
      req.body?.agreement === "";

    // 🗑️ Handle document deletion if requested
    if (isDelete) {
      if (assignment.conditions.agreement) {
        await deleteObjectByUrl(assignment.conditions.agreement);
        assignment.conditions.agreement = "";
        await assignment.save();
      }
      return res.status(200).json(
        ApiResponse.success(
          { assignmentId: assignment._id, agreement: "" },
          "Agreement document deleted successfully"
        )
      );
    }

    // Get the uploaded file URL from req.s3Uploads
    // By default, the frontend should send the file with field name 'agreement'
    let agreementUrl = "";
    if (req.s3Uploads && req.s3Uploads.agreement) {
      // If it's an array of files, take the first one
      if (Array.isArray(req.s3Uploads.agreement)) {
        agreementUrl = req.s3Uploads.agreement[0].url;
      } else {
        agreementUrl = req.s3Uploads.agreement.url;
      }
    }

    if (!agreementUrl) {
      return res.status(400).json(ApiResponse.error("Agreement file is required"));
    }

    // 🗑️ Delete the old agreement from S3 if it exists
    if (assignment.conditions.agreement) {
      await deleteObjectByUrl(assignment.conditions.agreement);
    }

    // Save the new agreement URL
    assignment.conditions.agreement = agreementUrl;
    await assignment.save();

    return res.status(200).json(
      ApiResponse.success(
        { assignmentId: assignment._id, agreement: assignment.conditions.agreement },
        "Agreement uploaded successfully"
      )
    );
  } catch (error) {
    console.error("❌ Error uploading agreement:", error);
    return res.status(500).json(ApiResponse.error("Failed to upload agreement", error.message));
  }
});

// ============================================================
// 📋 GET /api/v1/owner/assignment/:assignmentId/eligible-tenants
// Owner/Manager views list of tenants eligible to be added as a roommate
// Query filters: ?filter=Bachelor | Family | All
// ============================================================
const getEligibleTenantsForAssignment = asyncHandler(async (req, res) => {
  try {
    const { assignmentId } = req.params;
    const { filter = "All", search = "" } = req.query; // "Bachelor", "Family", or "All"
    const userId = req.user._id;
    const role = req.userType || req.user.role;

    // 1. Get the assignment and flat details
    const assignment = await Assignment.findById(assignmentId).select("flat building owner manager");
    if (!assignment) {
      return res.status(404).json(ApiResponse.error("Assignment not found"));
    }

    // 2. Authorization check
    if (
      (role.toLowerCase() === "owner" && assignment.owner.toString() !== userId.toString()) ||
      (role.toLowerCase() === "manager" && assignment.manager?.toString() !== userId.toString())
    ) {
      return res.status(403).json(ApiResponse.error("Access denied."));
    }

    // 3. Find active/pending tenants currently assigned to this flat (to exclude them)
    const activeAssignmentsInFlat = await Assignment.find({
      flat: assignment.flat,
      status: { $in: ["Active", "Pending Acceptance", "Upcoming"] },
    }).select("tenant");
    const excludedTenantIds = activeAssignmentsInFlat.map((a) => a.tenant.toString());

    // 4. Build query for eligible tenants
    const tenantQuery = {
      _id: { $nin: excludedTenantIds },
    };

    // Filter by maritalStatus if not 'All'
    if (filter === "Bachelor" || filter === "Family") {
      tenantQuery.maritalStatus = filter;
    }

    // Scope tenants to the owner or manager
    if (role.toLowerCase() === "owner") {
      const ownerManagers = await Manager.find({ owner: userId }).select("_id");
      const managerIds = ownerManagers.map(m => m._id);
      tenantQuery.$or = [
        { createdBy: userId },
        { createdBy: { $in: managerIds } },
        { owner: userId }, // Fallback for legacy tenants
      ];
    } else if (role.toLowerCase() === "manager") {
      const managerRecord = await Manager.findById(userId).select("owner");
      const ownerId = managerRecord?.owner;
      tenantQuery.$or = [
        { createdBy: userId },
        ...(ownerId ? [{ createdBy: ownerId }, { owner: ownerId }] : []),
      ];
    }

    // Optional Search
    if (search.trim()) {
      const searchTerm = search.trim();
      tenantQuery.$and = [
        {
          $or: [
            { fullName: { $regex: searchTerm, $options: "i" } },
            { phone: { $regex: searchTerm, $options: "i" } },
            { rehotraID: { $regex: searchTerm, $options: "i" } },
          ],
        },
      ];
    }

    // 📌 Pagination
    let page = parseInt(req.query.page) || 1;
    let limit = parseInt(req.query.limit) || 10;
    let skip = (page - 1) * limit;

    // 5. Get total count
    const totalCount = await Tenant.countDocuments(tenantQuery);

    // 6. Fetch tenants
    const tenants = await Tenant.find(tenantQuery)
      .select("_id fullName phone religion rehotraID profilePhoto isActiveTenant maritalStatus tenantType flat building createdBy createdByRole")
      .populate("flat", "flatNumber")
      .populate("building", "buildingName")
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean();

    return res.status(200).json(
      ApiResponse.success(
        tenants,
        "Eligible tenants fetched successfully.",
        {
          page,
          limit,
          total: totalCount,
          totalPages: Math.ceil(totalCount / limit)
        }
      )
    );
  } catch (error) {
    console.error("❌ Error fetching eligible tenants:", error);
    return res.status(500).json(ApiResponse.error("Failed to fetch eligible tenants", error.message));
  }
});

/**
 * 📜 Get Assignment Conditions History (Current, Upcoming, and All Previous Conditions)
 */
const getAssignmentConditionsHistory = asyncHandler(async (req, res) => {
  try {
    const { assignmentId } = req.params;

    if (!assignmentId || !mongoose.Types.ObjectId.isValid(assignmentId)) {
      return res.status(400).json(ApiResponse.error("Valid Assignment ID is required"));
    }

    const tz = "Asia/Kolkata";
    const toIST = (date) => (date ? moment(date).tz(tz).toISOString(true) : null);

    const assignment = await Assignment.findById(assignmentId)
      .populate("tenant", "fullName phone email rehotraID profilePhoto")
      .populate("flat", "flatNumber floorLabel floorNumber")
      .populate("building", "buildingName buildingAddress buildingCity buildingState")
      .populate("owner", "fullName phone email")
      .populate("manager", "fullName phone email")
      .populate("conditionHistory.changedBy", "fullName role phone email")
      .populate("pendingUpdates.proposedBy", "fullName role phone email")
      .lean();

    if (!assignment) {
      return res.status(404).json(ApiResponse.error("Assignment not found"));
    }

    // 1️⃣ Current Live Conditions
    const fastrentStartDate = formatDateCorrectlyIST(assignment.conditions?.rentStartDate)?.format("YYYY-MM-DD") || (assignment.conditions?.rentStartDate ? moment(assignment.conditions.rentStartDate).tz(tz).format("YYYY-MM-DD") : null);

    const currentConditions = {
      rentAmount: assignment.rentAmount,
      leaseStart: toIST(assignment.leaseStart),
      leaseEnd: toIST(assignment.leaseEnd),
      status: assignment.status,
      tenantType: assignment.tenantType || "Primary",
      conditions: assignment.conditions ? {
        ...assignment.conditions,
        moveInDate: toIST(assignment.conditions.moveInDate),
        moveOutDate: toIST(assignment.conditions.moveOutDate),
        rentStartDate: toIST(assignment.conditions.rentStartDate),
        fastrentStartDate,
        securityDepositDate: toIST(assignment.conditions.securityDepositDate),
        lastIncreaseDate: toIST(assignment.conditions.lastIncreaseDate),
      } : null,
      parking: assignment.parking || null,
      stayInfo: {
        totalMembers: assignment.totalMembers || 1,
        petsAllowed: assignment.petsAllowed || false,
        foodPreference: assignment.foodPreference || "No Preference"
      },
      securityDeposit: assignment.securityDeposit || null
    };

    // 2️⃣ Upcoming / Proposed Conditions (if pending or approved waiting for effective date)
    let upcomingProposedConditions = null;
    if (assignment.pendingUpdates && assignment.pendingUpdates.type) {
      const pending = assignment.pendingUpdates;
      upcomingProposedConditions = {
        type: pending.type,
        status: pending.status,
        step: pending.step,
        effectiveDate: toIST(pending.effectiveDate),
        proposedLeaseEnd: toIST(pending.proposedLeaseEnd),
        proposedRentAmount: pending.proposedRentAmount,
        proposedConditions: pending.proposedConditions ? {
          ...pending.proposedConditions,
          moveInDate: toIST(pending.proposedConditions.moveInDate),
          moveOutDate: toIST(pending.proposedConditions.moveOutDate),
          rentStartDate: toIST(pending.proposedConditions.rentStartDate),
          securityDepositDate: toIST(pending.proposedConditions.securityDepositDate),
        } : null,
        proposedParking: pending.proposedParking || null,
        proposedStayInfo: pending.proposedStayInfo || null,
        proposedBy: pending.proposedBy ? {
          userId: pending.proposedBy._id,
          fullName: pending.proposedBy.fullName,
          role: pending.proposedByRole
        } : null,
        proposedAt: toIST(pending.proposedAt),
        respondedAt: toIST(pending.respondedAt)
      };
    }

    // 3️⃣ All Previous Conditions History (sorted descending by createdAt / effectiveDate)
    const previousConditions = (assignment.conditionHistory || [])
      .map((historyItem) => ({
        historyId: historyItem._id,
        effectiveDate: toIST(historyItem.effectiveDate),
        createdAt: toIST(historyItem.createdAt),
        changedByRole: historyItem.changedByRole || null,
        changedBy: historyItem.changedBy ? {
          userId: historyItem.changedBy._id,
          fullName: historyItem.changedBy.fullName,
          phone: historyItem.changedBy.phone
        } : null,
        previousSnapshot: historyItem.previousSnapshot || null,
        newSnapshot: historyItem.newSnapshot || null
      }))
      .sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));

    return res.status(200).json(
      ApiResponse.success(
        {
          assignmentId: assignment._id,
          tenantInfo: assignment.tenant ? {
            tenantId: assignment.tenant._id,
            fullName: assignment.tenant.fullName,
            phone: assignment.tenant.phone,
            email: assignment.tenant.email,
            rehotraID: assignment.tenant.rehotraID
          } : null,
          flatInfo: assignment.flat ? {
            flatId: assignment.flat._id,
            flatNumber: assignment.flat.flatNumber,
            floorLabel: assignment.flat.floorLabel
          } : null,
          buildingInfo: assignment.building ? {
            buildingId: assignment.building._id,
            buildingName: assignment.building.buildingName
          } : null,
          summary: {
            totalPreviousConditionChanges: previousConditions.length,
            hasPendingProposal: Boolean(upcomingProposedConditions)
          },
          currentConditions,
          upcomingProposedConditions,
          previousConditions
        },
        "Assignment conditions history retrieved successfully"
      )
    );

  } catch (error) {
    console.error("❌ getAssignmentConditionsHistory error:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch assignment conditions history", error.message));
  }
});

export const assignmentController = {
  getMyAssignments,
  getAssignmentById,
  acceptAssignment,
  rejectAssignment,
  proposeReassignment,
  createChangeRequest,
  respondToChangeRequest,
  getOwnerRequests,
  getTenantRequests,
  proposeConditionUpdate,
  tenantRespondToUpdate,
  getPendingUpdate,
  getOwnerPendingUpdate,
  getTenantPendingRequests,
  getOwnerManagerAssignmentRequests,
  uploadAgreement,
  getEligibleTenantsForAssignment,
  getAssignmentConditionsHistory,
};

