import { asyncHandler } from "../../utils/asyncHandler.js";
import ApiResponse from "../../utils/ApiResponse.js";
import Assignment from "../../models/Assignment.model.js";
import { Manager } from "../../models/users/Manager.model.js";
import { Owner } from "../../models/users/Owner.model.js";
import { Tenant } from "../../models/users/Tenant.model.js";
import FlatModel from "../../models/Flat.model.js";
import BuildingModel from "../../models/Building.model.js";
import Rent from "../../models/rent.model.js";
import moment from "moment-timezone";
import { makePeriod } from "../rent.controller.js";
import {
  notifyAssignmentAccepted,
  notifyAssignmentRejected,
  notifyNewTenantAdded,
  notifyReassignmentProposed,
  notifyConditionUpdateProposed,
  notifyUpdateResponse,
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
      areaInSqFt: data.flat?.areaInSqFt,
    },

    // Financial Overview
    rent: {
      amount: data.rentAmount,
      status: data.rentStatus || "Pending",
      dueDay: data.rentDueDay,
      maintenanceCharges: data.flat?.maintenanceCharges || 0,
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

    parking: data.parking || { car: false, bike: false, auto: false },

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
      query.status = { $in: ["Active", "Pending Acceptance"] };
    } else if (filter === "completed") {
      query.status = "Completed";
    }
    // "all" = no status filter

    const assignments = await Assignment.find(query)
      .populate("flat", "flatNumber floorNumber floorLabel flatType areaInSqFt rent securityDeposit maintenanceCharges")
      .populate("building", "buildingName address city state pinCode")
      .populate("owner", "_id fullName phone")
      .populate("manager", "_id fullName phone")
      .sort({ createdAt: -1 });

    const formattedAssignments = assignments.map(formatAssignmentResponse);

    return res.status(200).json(
      ApiResponse.success(formattedAssignments, "Assignments fetched successfully")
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
    // 📅 Auto-generate first rent record (linked to Assignment)
    // ==============================
    const conditions = assignment.conditions || {};
    const paymentMode = conditions.paymentMode || "Postpaid";
    const paidDateForEveryMonth = conditions.paidDateForEveryMonth || 5;
    const finalMaintenanceCharges = flat?.maintenanceCharges || 0;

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

    const firstRent = await Rent.create({
      tenant: tenantId,
      flat: assignment.flat,
      building: assignment.building,
      owner: assignment.owner,
      manager: assignment.manager || null,
      assignment: assignment._id,
      month: firstPeriod.month,
      year: firstPeriod.year,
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
// 🔄 POST /api/v1/assignment/:assignmentId/propose-reassignment
// Owner/Manager proposes lease renewal (new leaseEnd + optional conditions)
// Only for "Fixed and Defined" leaseType assignments
// ============================================================
const proposeReassignment = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { assignmentId } = req.params;
    const { proposedLeaseEnd, proposedRentAmount, proposedConditions } = req.body;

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

    // Check no pending update already exists
    if (assignment.pendingUpdates?.status === "Pending") {
      return res.status(400).json(ApiResponse.error("There is already a pending update for this assignment. Wait for tenant response."));
    }

    // Store proposal
    assignment.pendingUpdates = {
      type: "Reassignment",
      status: "Pending",
      proposedLeaseEnd: new Date(proposedLeaseEnd),
      proposedRentAmount: proposedRentAmount !== undefined ? Number(proposedRentAmount) : assignment.rentAmount,
      proposedConditions: proposedConditions || {},
      proposedBy: user._id,
      proposedByRole: user.role,
      proposedAt: new Date(),
    };

    await assignment.save();

    // Notify tenant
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
          pendingUpdates: assignment.pendingUpdates,
        },
        "Reassignment proposal sent to tenant for approval."
      )
    );
  } catch (error) {
    console.error("❌ Error proposing reassignment:", error);
    return res.status(500).json(ApiResponse.error("Failed to propose reassignment", error.message));
  }
});

// ============================================================
// 📝 PUT /api/v1/assignment/:assignmentId/conditions
// Owner/Manager proposes a condition update (mid-lease)
// Changes are NOT applied immediately — stored as pendingUpdates
// ============================================================
const proposeConditionUpdate = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { assignmentId } = req.params;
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
    } = req.body;

    // Get agreement file URL from S3 upload middleware (if uploaded)
    const agreementUrl = req.s3Uploads?.agreement?.url || null;
    const deleteAgreement =
      req.body.deleteAgreement === true ||
      req.body.deleteAgreement === "true" ||
      req.body.agreement === "delete" ||
      req.body.agreement === "null";

    const assignment = await Assignment.findById(assignmentId);
    if (!assignment) {
      return res.status(404).json(ApiResponse.error("Assignment not found"));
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

    // Check no pending update already exists
    if (assignment.pendingUpdates?.status === "Pending") {
      return res.status(400).json(ApiResponse.error("There is already a pending update for this assignment. Wait for tenant response."));
    }

    // Build proposed conditions
    const proposedConditions = {
      rentIncreaseAfterMonths: newConditions?.rentIncreaseAfterMonths ?? assignment.conditions?.rentIncreaseAfterMonths,
      rentIncreaseType: newConditions?.rentIncreaseType ?? assignment.conditions?.rentIncreaseType,
      rentIncreaseValue: newConditions?.rentIncreaseValue ?? assignment.conditions?.rentIncreaseValue,
      paymentMode: newConditions?.paymentMode ?? assignment.conditions?.paymentMode,
      paidDateForEveryMonth: newConditions?.paidDateForEveryMonth ?? assignment.conditions?.paidDateForEveryMonth,
      securityDepositAmount: newConditions?.securityDepositAmount ?? assignment.conditions?.securityDepositAmount,
      securityDepositDate: newConditions?.securityDepositDate ?? assignment.conditions?.securityDepositDate,
      moveInDate: newConditions?.moveInDate ?? assignment.conditions?.moveInDate,
      rentStartDate: newConditions?.rentStartDate ?? assignment.conditions?.rentStartDate,
      leaseType: newConditions?.leaseType ?? assignment.conditions?.leaseType,
      lastIncreaseDate: newConditions?.lastIncreaseDate ?? assignment.conditions?.lastIncreaseDate,
      agreement: deleteAgreement ? null : (agreementUrl || assignment.conditions?.agreement),
      lateFee: newConditions?.lateFee ? {
        enabled: newConditions.lateFee.enabled ?? assignment.conditions?.lateFee?.enabled ?? false,
        frequency: newConditions.lateFee.frequency ?? assignment.conditions?.lateFee?.frequency ?? "Weekly",
        type: newConditions.lateFee.type ?? assignment.conditions?.lateFee?.type ?? "Flat",
        value: newConditions.lateFee.value !== undefined ? Number(newConditions.lateFee.value) : (assignment.conditions?.lateFee?.value || 0),
      } : assignment.conditions?.lateFee,
    };

    // Calculate effectiveDate (start of next month)
    const effectiveDate = moment().tz("Asia/Kolkata").add(1, "month").startOf("month").toDate();

    // Build change description for notification
    const changes = [];
    if (rentAmount !== undefined && Number(rentAmount) !== assignment.rentAmount) {
      changes.push(`Rent: ₹${assignment.rentAmount} → ₹${rentAmount}`);
    }
    if (newConditions?.rentIncreaseType && newConditions.rentIncreaseType !== assignment.conditions?.rentIncreaseType) {
      changes.push(`Increase type: ${newConditions.rentIncreaseType}`);
    }
    if (newConditions?.rentIncreaseValue && newConditions.rentIncreaseValue !== assignment.conditions?.rentIncreaseValue) {
      changes.push(`Increase value: ${newConditions.rentIncreaseValue}`);
    }
    if (newConditions?.lateFee) {
      const oldEnabled = assignment.conditions?.lateFee?.enabled || false;
      const newEnabled = newConditions.lateFee.enabled;
      if (newEnabled !== undefined && oldEnabled !== newEnabled) {
        changes.push(`Late fee enabled: ${newEnabled ? "Yes" : "No"}`);
      }
    }

    // Store proposal
    assignment.pendingUpdates = {
      type: "ConditionUpdate",
      status: "Pending",
      effectiveDate,
      proposedLeaseEnd: leaseEnd ? new Date(leaseEnd) : assignment.leaseEnd,
      proposedRentAmount: rentAmount !== undefined ? Number(rentAmount) : assignment.rentAmount,
      proposedConditions,
      proposedBy: user._id,
      proposedByRole: user.role,
      proposedAt: new Date(),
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
        // Apply reassignment immediately
        assignment.leaseEnd = assignment.pendingUpdates.proposedLeaseEnd;
        if (assignment.pendingUpdates.proposedRentAmount) {
          // Log rent change if different
          if (assignment.pendingUpdates.proposedRentAmount !== assignment.rentAmount) {
            assignment.rentIncreaseHistory.push({
              previousRent: assignment.rentAmount,
              newRent: assignment.pendingUpdates.proposedRentAmount,
              increaseType: "Flat",
              increaseValue: assignment.pendingUpdates.proposedRentAmount - assignment.rentAmount,
              increasedOn: new Date(),
            });
            assignment.rentAmount = assignment.pendingUpdates.proposedRentAmount;
          }
        }
        // Apply proposed conditions if any
        const pc = assignment.pendingUpdates.proposedConditions;
        if (pc && Object.keys(pc).length > 0) {
          for (const key of Object.keys(pc)) {
            if (pc[key] !== undefined && pc[key] !== null) {
              assignment.conditions[key] = pc[key];
            }
          }
        }
        assignment.pendingUpdates = { status: "Approved", type: updateType, respondedAt: new Date() };
        await assignment.save();

        console.log(`✅ Reassignment accepted for assignment ${assignmentId}`);
      } else if (updateType === "ConditionUpdate") {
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

    const assignment = await Assignment.findById(assignmentId)
      .select("pendingUpdates tenant flat building conditions rentAmount leaseEnd")
      .populate("flat", "flatNumber floorLabel")
      .populate("building", "buildingName");

    if (!assignment) {
      return res.status(404).json(ApiResponse.error("Assignment not found"));
    }

    if (assignment.tenant.toString() !== tenantId.toString()) {
      return res.status(403).json(ApiResponse.error("Access denied."));
    }

    if (!assignment.pendingUpdates || !assignment.pendingUpdates.type) {
      return res.status(200).json(ApiResponse.success(null, "No pending updates."));
    }

    // Build a comparison object for the frontend
    const comparison = {
      current: {
        rentAmount: assignment.rentAmount,
        leaseEnd: assignment.leaseEnd,
        conditions: assignment.conditions,
      },
      proposed: {
        rentAmount: assignment.pendingUpdates.proposedRentAmount,
        leaseEnd: assignment.pendingUpdates.proposedLeaseEnd,
        conditions: assignment.pendingUpdates.proposedConditions,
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

    return res.status(200).json(
      ApiResponse.success(
        { all: pendingRequests, grouped: result },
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

export const assignmentController = {
  getMyAssignments,
  getAssignmentById,
  acceptAssignment,
  rejectAssignment,
  proposeReassignment,
  proposeConditionUpdate,
  tenantRespondToUpdate,
  getPendingUpdate,
  getTenantPendingRequests,
  getOwnerManagerAssignmentRequests,
};
