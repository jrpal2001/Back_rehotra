import mongoose from "mongoose";
import moment from "moment-timezone";
import { asyncHandler } from "../../utils/asyncHandler.js";
import { ApiResponse } from "../../utils/ApiResponse.js";
import { ApiError } from "../../utils/ApiError.js";
import { Tenant } from "../../models/users/Tenant.model.js";
import { deleteObjectByUrl } from "../../utils/Aws/deletObject.js";
import FlatModel from "../../models/Flat.model.js";
import MessageModel from "../../models/Message.model.js";
import Rent from "../../models/rent.model.js";
import FlatExpense from "../../models/flatExpense.model.js";
import Payment from "../../models/payment.model.js";
import { notifyMaintenanceRequest } from "../../services/notification.service.js";
import { makePeriod } from "../rent.controller.js";
import { formatDateCorrectlyIST } from "../../utils/dateUtils.js";
import { Rehotraid } from "../../models/users/Rehotraid.model.js";
import { User } from "../../models/users/User.model.js";
import { createOrGetRehotraIdByPhone, normalizePhone } from "../../utils/rehotraId.util.js";
import { LeaseAgreement } from "../../lease/LeaseAgreement.model.js";
import { LeaseAmountPayment } from "../../lease/LeaseAmountPayment.model.js";
import { MaintenancePayment } from "../../lease/LeasePayment.model.js";
import { LeaseExpense } from "../../lease/LeaseExpense.model.js";
import { leaseService } from "../../lease/lease.service.js";

const calculateTotalPayable = ({
  baseRent = 0,
  previousBalance = 0,
  maintenanceCharges = 0,
  expenses = 0,
  discountAmount = 0,
}) =>
  Math.max(
    0,
    (baseRent || 0) +
    (previousBalance || 0) +
    (maintenanceCharges || 0) +
    (expenses || 0) -
    (discountAmount || 0)
  );


// export const tenantLogin = asyncHandler(async (req, res) => {
// });

const tenantRegister = asyncHandler(async (req, res) => {
  const { fullName, phone } = req.body;
  const phoneTrimmed = normalizePhone(phone);

  const existingTenant = await Tenant.findOne({ phone: phoneTrimmed });
  if (existingTenant) {
    throw new ApiError(409, "Tenant already registered with this phone number");
  }

  const rehotraID = await createOrGetRehotraIdByPhone({
    RehotraidModel: Rehotraid,
    phone: phoneTrimmed,
    role: "Tenant",
    roleSuffix: "RT",
  });

  const tenantPayload = { fullName, phone: phoneTrimmed, rehotraID };

  const tenant = await Tenant.create(tenantPayload);

  return res
    .status(201)
    .json(ApiResponse.success(tenant, "Tenant registered successfully"));
});

const tenantProfile = asyncHandler(async (req, res) => {
  try {
    const user = req.user; // from verifyJWT

    if (!user || !["Tenant", "Owner", "Manager"].includes(user.role)) {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. Only tenants, owners, or managers can view this profile."));
    }

    const { assignmentId, tenantId } = req.params;
    const { month: queryMonth, year: queryYear, tenantId: queryTenantId } = req.query;

    const targetTenantId = ["Owner", "Manager"].includes(user.role)
      ? (tenantId || queryTenantId)
      : user._id;

    if (!targetTenantId) {
      return res.status(400).json(ApiResponse.error("tenantId is required for owners and managers."));
    }

    const tenant = await Tenant.findById(targetTenantId)
      .populate("owner", "_id fullName phone email role profilePhoto")
      .populate("manager", "_id fullName phone email role profilePhoto")
      .populate("building", "_id buildingName buildingCity buildingAddress buildingState buildingPinCode buildingImage amenities propertyDirection totalFlats occupiedFlats vacantFlats buildingLocation buildingLocationImage phoneNumber buildingOwnerName")
      .populate("flat")
      .populate("securityDeposit.payments") // ✅ Populate security deposit payment transactions
      .select("-refreshToken")
      .lean();

    if (!tenant) {
      return res.status(404).json(ApiResponse.error("Tenant not found."));
    }

    let assignmentDoc = null;
    let leaseDoc = null;
    let isLeaseSystem = false;

    // 🆕 If an assignmentId is provided, overlay the specific flat's details onto the tenant object
    if (assignmentId) {
      const Assignment = mongoose.model("Assignment");
      assignmentDoc = await Assignment.findOne({ _id: assignmentId, tenant: targetTenantId })
        .populate("owner", "_id fullName phone email role profilePhoto")
        .populate("manager", "_id fullName phone email role profilePhoto")
        .populate("building", "_id buildingName buildingCity buildingAddress buildingState buildingPinCode buildingImage amenities propertyDirection totalFlats occupiedFlats vacantFlats buildingLocation buildingLocationImage phoneNumber buildingOwnerName")
        .populate("flat")
        .populate("securityDeposit.payments")
        .lean();

      if (assignmentDoc) {
        tenant.flat = assignmentDoc.flat || tenant.flat;
        tenant.building = assignmentDoc.building || tenant.building;
        tenant.owner = assignmentDoc.owner || tenant.owner;
        tenant.manager = assignmentDoc.manager || tenant.manager;
        tenant.conditions = assignmentDoc.conditions || tenant.conditions;
        tenant.rentAmount = assignmentDoc.rentAmount || tenant.rentAmount;
        tenant.securityDeposit = assignmentDoc.securityDeposit || tenant.securityDeposit;
        tenant.leaseStart = assignmentDoc.leaseStart || tenant.leaseStart;
        tenant.leaseEnd = assignmentDoc.leaseEnd || tenant.leaseEnd;
        tenant.rentStatus = assignmentDoc.rentStatus || tenant.rentStatus;
        tenant.rentDueDay = assignmentDoc.rentDueDay || tenant.rentDueDay;
        tenant.parking = assignmentDoc.parking || tenant.parking;
        tenant.totalMembers = assignmentDoc.totalMembers || tenant.totalMembers;
        tenant.petsAllowed = assignmentDoc.petsAllowed !== undefined ? assignmentDoc.petsAllowed : tenant.petsAllowed;
        tenant.foodPreference = assignmentDoc.foodPreference || tenant.foodPreference;
        tenant.tenantType = assignmentDoc.tenantType || tenant.tenantType;
      } else {
        // Not found in Assignment, maybe it's a LeaseAgreement?
        leaseDoc = await LeaseAgreement.findOne({ _id: assignmentId, tenant: targetTenantId })
          .populate("owner", "_id fullName phone email role profilePhoto")
          .populate("manager", "_id fullName phone email role profilePhoto")
          .populate("building", "_id buildingName buildingCity buildingAddress buildingState buildingPinCode buildingImage amenities propertyDirection totalFlats occupiedFlats vacantFlats buildingLocation buildingLocationImage phoneNumber buildingOwnerName")
          .populate("flat")
          .lean();

        if (leaseDoc) {
          isLeaseSystem = true;
          tenant.flat = leaseDoc.flat || tenant.flat;
          tenant.building = leaseDoc.building || tenant.building;
          tenant.owner = leaseDoc.owner || tenant.owner;
          tenant.manager = leaseDoc.manager || tenant.manager;
          tenant.leaseStart = leaseDoc.leaseStartDate;
          tenant.leaseEnd = leaseDoc.leaseEndDate;

          // Set rent specific fields to 0 or null
          tenant.rentAmount = 0;
          tenant.securityDeposit = { remainingDeposit: 0 };
        }
      }
    }

    // Helper function to calculate total lease months
    const calculateLeaseMonths = (startDate, endDate) => {
      if (!startDate || !endDate) return 0;
      const start = new Date(startDate);
      const end = new Date(endDate);
      const months = (end.getFullYear() - start.getFullYear()) * 12 + (end.getMonth() - start.getMonth());
      return Math.max(0, months);
    };

    const totalLeaseMonths = calculateLeaseMonths(tenant.leaseStart, tenant.leaseEnd);

    // Fetch all rent records for this tenant/assignment
    const rentQuery = {};
    if (assignmentId && assignmentDoc) {
      if (assignmentDoc.tenantType === "Roommate") {
        // 🤝 Roommates don't own the rent records directly, they are linked in rentHistory
        rentQuery._id = { $in: assignmentDoc.rentHistory || [] };
      } else {
        // 🏠 Primary tenant's assignment
        rentQuery.assignment = new mongoose.Types.ObjectId(assignmentId);
      }
    } else {
      // Legacy fallback
      rentQuery.tenant = tenant._id;
    }

    const rentRecords = await Rent.find(rentQuery)
      .populate("flat", "flatNumber floorLabel flatType")
      .populate("building", "buildingName buildingAddress phoneNumber buildingOwnerName")
      .populate("owner", "fullName phone email")
      .populate("manager", "fullName phone email")
      .populate("payments", "paymentDate amount paymentMethod transactionId receivedBy carryForwardAmount remarks createdAt")
      .sort({ year: -1, createdAt: -1 }) // Most recent first
      .lean();

    // ✅ CRITICAL FIX: Filter rents to ONLY include history for the CURRENT FLAT
    // This prevents debts/credits from a previous, unrelated flat assignment from bleeding into this one.
    // If tenant.flat is populated (object), use _id. If it's ID, use it directly.
    const currentFlatId = tenant.flat?._id || tenant.flat;
    const currentFlatRentRecords = rentRecords.filter(r => {
      const rFlatId = r.flat?._id || r.flat;
      return String(rFlatId) === String(currentFlatId);
    });

    // ✅ CRITICAL FIX: To handle re-occupied flats, filter strictly by current tenancy start.
    let currentAssignmentStart = new Date(
      tenant.conditions?.moveInDate ||
      tenant.conditions?.rentStartDate ||
      tenant.leaseStart ||
      tenant.createdAt ||
      0
    );

    // ✅ Filter rent records to include ONLY those within the current tenancy period
    // This handles scenarios where a tenant lived in the flat previously.
    const currentTenancyRentRecordsRaw = currentFlatRentRecords.filter(r => {
      // ✅ STRICT COMPARISON: Convert both to IST YYYY-MM-DD strings
      // This eliminates ALL timezone ambiguity between UTC server and IST dates
      // ✅ UPDATE: Use a 7-day buffer to account for potential "pre-possession" rent start
      // or slight timezone shifts on server which might make rent start appear before move-in.
      const rentDateIST = moment(r.rentStartDate).tz("Asia/Kolkata");
      const assignmentStartIST = moment(currentAssignmentStart).tz("Asia/Kolkata");

      // Allow rent to start up to 7 days BEFORE assignment start
      const bufferDate = assignmentStartIST.clone().subtract(7, 'days');

      return rentDateIST.isSameOrAfter(bufferDate, 'day');
    });

    // ✅ DEDUPLICATION: Handle re-assignment duplicates
    const uniqueRentsMap = new Map();
    currentTenancyRentRecordsRaw.forEach(r => {
      const key = `${r.month}-${r.year}`; // e.g. "January-2026"
      // If duplicate, keep the one created LATER (latest update)
      if (!uniqueRentsMap.has(key) || new Date(r.createdAt) > new Date(uniqueRentsMap.get(key).createdAt)) {
        uniqueRentsMap.set(key, r);
      }
    });

    const currentTenancyRentRecords = Array.from(uniqueRentsMap.values());
    currentTenancyRentRecords.sort((a, b) => new Date(b.rentStartDate) - new Date(a.rentStartDate));


    // ✅ Get current rent status from the appropriate ACTIVE rent record
    // For Postpaid: Use oldest UNPAID rent
    // For Prepaid: Use most recent rent
    const activeRents = rentRecords.filter(rent => rent.status === "Active");
    const paymentMode = tenant.conditions?.paymentMode || "Postpaid";

    let latestActiveRent;
    if (paymentMode === "Postpaid") {
      // ✅ Postpaid: Show LATEST COMPLETED rent (Active & Ended)
      // We want the most recent bill that has fully elapsed
      const now = new Date();

      const completedRents = activeRents.filter(r => new Date(r.rentEndDate) < now);

      if (completedRents.length > 0) {
        // Sort completed rents by date (Newest first) — pick the latest COMPLETED rent
        completedRents.sort((a, b) => new Date(b.rentStartDate) - new Date(a.rentStartDate));
        latestActiveRent = completedRents[0];
      } else {
        // No completed rent (e.g. first month of tenancy), use most recent running rent
        // Use filtered list here too for consistency
        latestActiveRent = currentTenancyRentRecords.length > 0
          ? currentTenancyRentRecords.sort((a, b) => new Date(b.rentStartDate) - new Date(a.rentStartDate))[0]
          : activeRents[0] || rentRecords[0]; // Fallback if no flat records (shouldn't happen for active tenant)
      }
    } else {
      // For Prepaid: Use most recent rent
      latestActiveRent = currentTenancyRentRecords.length > 0
        ? currentTenancyRentRecords.sort((a, b) => new Date(b.rentStartDate) - new Date(a.rentStartDate))[0]
        : activeRents[0] || rentRecords[0];
    }

    // 🛠️ SELF-HEALING: Reconcile rent's previousBalance and remainingBalance if inconsistent
    if (latestActiveRent) {
      const activeAssignmentIdForHealing = assignmentDoc?._id || latestActiveRent.assignment;
      const prevRentsForHealing = await Rent.find({
        tenant: tenant._id,
        flat: latestActiveRent.flat?._id || latestActiveRent.flat,
        ...(activeAssignmentIdForHealing && { assignment: activeAssignmentIdForHealing }),
        status: "Active",
        rentStartDate: { $lt: latestActiveRent.rentStartDate },
      }).sort({ rentStartDate: 1 });

      let expectedPreviousBalance = 0;
      if (prevRentsForHealing.length > 0) {
        const lastPastRentForHealing = prevRentsForHealing[prevRentsForHealing.length - 1];
        if (lastPastRentForHealing.carryForwardBalance > 0) {
          expectedPreviousBalance = -(lastPastRentForHealing.carryForwardBalance);
        } else {
          expectedPreviousBalance = (lastPastRentForHealing.totalPayable || 0) - (lastPastRentForHealing.totalPaid || 0);
        }
      }

      const calcTotalPayable = (opts) =>
        (opts.baseRent || 0) + (opts.previousBalance || 0) + (opts.maintenanceCharges || 0) + (opts.expenses || 0) - (opts.discountAmount || 0);

      const currentTotalPayable = calcTotalPayable({
        baseRent: latestActiveRent.baseRent || 0,
        previousBalance: expectedPreviousBalance,
        maintenanceCharges: latestActiveRent.maintenanceCharges || 0,
        expenses: latestActiveRent.expenses || 0,
        discountAmount: latestActiveRent.discountAmount || 0,
      });

      if (Math.abs((latestActiveRent.previousBalance || 0) - expectedPreviousBalance) > 1 || Math.abs((latestActiveRent.totalPayable || 0) - currentTotalPayable) > 1) {
        const remaining = Math.max(0, currentTotalPayable - (latestActiveRent.totalPaid || 0));

        let healedStatus = latestActiveRent.paymentStatus;
        if (remaining <= 0 && currentTotalPayable > 0) {
          healedStatus = (latestActiveRent.lastPaymentDate && latestActiveRent.rentDueDate &&
            latestActiveRent.lastPaymentDate > moment(latestActiveRent.rentDueDate).tz("Asia/Kolkata").endOf("day").toDate())
            ? "Late Paid" : "Paid";
        } else if (remaining > 0 && remaining < currentTotalPayable) {
          healedStatus = "Partially Paid";
        } else if (remaining === currentTotalPayable) {
          healedStatus = "Pending";
        }

        await Rent.findByIdAndUpdate(latestActiveRent._id, {
          previousBalance: expectedPreviousBalance,
          totalPayable: currentTotalPayable,
          remainingBalance: remaining,
          paymentStatus: healedStatus
        });

        // Update in-memory values for correct response mapping
        latestActiveRent.previousBalance = expectedPreviousBalance;
        latestActiveRent.totalPayable = currentTotalPayable;
        latestActiveRent.remainingBalance = remaining;
        latestActiveRent.paymentStatus = healedStatus;
      }
    }
    // end of SELF-HEALING: Reconcile rent's 

    const currentRentStatus = latestActiveRent?.paymentStatus || tenant.rentStatus || "";

    // CRITICAL: Detect current assignment start based on rent records,
    // so reassigning the same flat on the same day does NOT reuse old expenses.
    const activeRentsForFlat = activeRents.filter((r) => {
      if (!tenant.flat) return false;
      const rentFlatId = r.flat?._id || r.flat; // handle populated or ObjectId
      return String(rentFlatId) === String(tenant.flat._id);
    });

    // Earliest Active rent.createdAt = when THIS assignment started (new rents created on re-assign).
    // ✅ So unassign → re-assign same flat on 14 Dec: only expenses created on/after 14 Dec are shown.
    if (activeRentsForFlat.length > 0) {
      const earliestCreated = activeRentsForFlat
        .map((r) => r.createdAt || new Date(0))
        .reduce((min, cur) => (cur < min ? cur : min), activeRentsForFlat[0].createdAt || new Date(0));
      currentAssignmentStart = new Date(Math.max(+currentAssignmentStart, +earliestCreated));
    }

    // ✅ Fetch flat expenses for this tenant from CURRENT assignment only
    const flatExpenses = await FlatExpense.find({
      tenant: tenant._id,
      flat: tenant.flat?._id,
      // Only expenses created on or after current assignment start
      createdAt: { $gte: currentAssignmentStart }
    })
      .select("serviceType amount includeInRent addEveryMonth remark expenseDate createdBy createdAt")
      .sort({ createdAt: -1 })
      .lean();

    // ✅ Separate recurring (monthly) expenses from one-time expenses
    const recurringExpenses = flatExpenses.filter(exp => exp.addEveryMonth === true);
    const oneTimeExpenses = flatExpenses.filter(exp => exp.addEveryMonth === false);

    // 4️⃣ Generate Rent Promises (Calculate Totals & Format)
    // We process ALL filtered rents to build a complete history
    const seenPeriods = [];
    const formattedRentRecords = [];

    // Sort logic handled above (currentTenancyRentRecords is already sorted DESC)
    const sortedRentRecords = [...currentTenancyRentRecords]; // clone just in case

    const normalizeDate = (date) => {
      if (!date) return null;
      const d = new Date(date);
      return new Date(d.getFullYear(), d.getMonth(), d.getDate());
    };

    for (const rent of sortedRentRecords) {
      if (!rent.rentStartDate || !rent.rentEndDate) continue;

      // Normalize dates for accurate comparison (ignore time components)
      const rentStart = normalizeDate(rent.rentStartDate);
      const rentEnd = normalizeDate(rent.rentEndDate);

      if (!rentStart || !rentEnd) continue;

      // Check if this period overlaps with any already seen period
      // Periods overlap if: (start1 <= end2) AND (start2 <= end1)
      const isOverlapping = seenPeriods.some(seen => {
        const seenStart = normalizeDate(seen.rentStartDate);
        const seenEnd = normalizeDate(seen.rentEndDate);

        if (!seenStart || !seenEnd) return false;

        // Check for overlap: periods overlap if one starts before or on the other's end
        // and one ends after or on the other's start
        return rentStart <= seenEnd && seenStart <= rentEnd;
      });

      if (!isOverlapping) {
        seenPeriods.push({ rentStartDate: rent.rentStartDate, rentEndDate: rent.rentEndDate });
        formattedRentRecords.push(rent);
      }
    }

    // Now format the filtered records
    const finalFormattedRentRecords = formattedRentRecords
      .map((rent) => {
        // ✅ Postpaid Logic: Hide Rent if not due yet
        let baseRentToCheck = rent.baseRent || 0;
        let totalPayableVal = rent.totalPayable || 0;
        let remainingBalanceVal = rent.remainingBalance || 0;
        let isRentHidden = false;
        const paymentMode = tenant.conditions?.paymentMode || "Postpaid";

        // ✅ POSTPAID Logic FIX: Rent is hidden DURING the living period, visible AFTER period ends
        // Use rentEndDate (not dueDate) to determine visibility
        // For period 6 Jan - 5 Feb: Hidden until Feb 5, Visible from Feb 6 onwards
        const nowIST = moment().tz("Asia/Kolkata").startOf('day');
        const rentEndDateStr = moment.utc(rent.rentEndDate).format("YYYY-MM-DD");
        const rentEndISTMoment = moment.tz(rentEndDateStr, "YYYY-MM-DD", "Asia/Kolkata").startOf('day');

        // Hidden if today is ON OR BEFORE the rent end date (Visible AFTER the end date)
        const isStillInPeriod = nowIST.isSameOrBefore(rentEndISTMoment, 'day');

        // If Postpaid AND still in living period -> Hide Rent Component
        if (paymentMode === "Postpaid" && isStillInPeriod) {
          isRentHidden = true;
          // Remove base rent from totals
          totalPayableVal = Math.max(0, totalPayableVal - baseRentToCheck);
          remainingBalanceVal = Math.max(0, remainingBalanceVal - baseRentToCheck);
          // Set displayed baseRent to 0
          baseRentToCheck = 0;
        }

        // ✅ When rent is Paid, zero out current month charges (they are cleared)
        let maintenanceChargesToShow = rent.maintenanceCharges || 0;
        let expensesToShow = rent.expenses || 0;

        // ✅ Also hide maintenance during Postpaid living period
        if (paymentMode === "Postpaid" && isStillInPeriod) {
          totalPayableVal = Math.max(0, totalPayableVal - maintenanceChargesToShow);
          remainingBalanceVal = Math.max(0, remainingBalanceVal - maintenanceChargesToShow);
          maintenanceChargesToShow = 0;
        }

        if (rent.paymentStatus === "Paid") {
          baseRentToCheck = 0;
          maintenanceChargesToShow = 0;
          expensesToShow = 0;
        }

        // ✅ Format dates to IST using shared helper
        const rentStartIST = formatDateCorrectlyIST(rent.rentStartDate);
        const rentEndIST = formatDateCorrectlyIST(rent.rentEndDate);
        const rentDueDateIST = formatDateCorrectlyIST(rent.rentDueDate);

        return {
          rentId: rent._id || "",
          month: rent.month || "",
          year: rent.year || 0,
          rentStartDate: rent.rentStartDate || "",
          rentEndDate: rent.rentEndDate || "",
          rentDueDate: rent.rentDueDate || "",
          // ✅ IST formatted dates
          rentStartDateIST: rentStartIST?.format("YYYY-MM-DD") || null,
          rentEndDateIST: rentEndIST?.format("YYYY-MM-DD") || null,
          rentDueDateIST: rentDueDateIST?.format("YYYY-MM-DD") || null,
          rentStartDateFormatted: rentStartIST?.format("D MMM YYYY") || null,
          rentEndDateFormatted: rentEndIST?.format("D MMM YYYY") || null,
          rentDueDateFormatted: rentDueDateIST?.format("D MMM YYYY") || null,
          baseRent: baseRentToCheck, // ✅ Conditional
          discountAmount: rent.discountAmount || 0,
          lateFeeAmount: rent.lateFeeAmount || 0, // ✅ New: Include late fees
          previousBalance: rent.previousBalance || 0,
          maintenanceCharges: maintenanceChargesToShow, // ✅ Zero if Paid
          expenses: expensesToShow, // ✅ Zero if Paid
          totalPayable: totalPayableVal, // ✅ Conditional
          totalPaid: rent.totalPaid || 0,
          remainingBalance: remainingBalanceVal, // ✅ Conditional
          paymentStatus: rent.paymentStatus || "Pending",
          paidByAdvance: rent.paidByAdvance || false,
          carryForwardBalance: rent.carryForwardBalance || 0,
          status: rent.status || "Active",
          lastPaymentDate: rent.lastPaymentDate || null,
          delayDays: rent.delayDays || 0,
          remarks: rent.remarks || "",
          isRentHidden: isRentHidden, // ✅ Flag
          flatNumber: rent.flatNumber || rent.flat?.flatNumber || "",
          buildingName: rent.buildingName || rent.building?.buildingName || "",
          flat: rent.flat ? {
            flatId: rent.flat._id || "",
            flatNumber: rent.flat.flatNumber || "",
            floorLabel: rent.flat.floorLabel || "",
            flatType: rent.flat.flatType || "",
          } : null,
          building: rent.building ? {
            buildingId: rent.building._id || "",
            buildingName: rent.building.buildingName || "",
            buildingAddress: rent.building.buildingAddress || "",
            buildingOwner: [
              {
                buildingOwnerName: rent.building.buildingOwnerName || "",
                phoneNumber: rent.building.phoneNumber || "",
              }
            ],
          } : null,
          owner: rent.owner ? {
            ownerId: rent.owner._id || "",
            fullName: rent.owner.fullName || "",
            phone: rent.owner.phone || "",
            email: rent.owner.email || "",
          } : null,
          manager: rent.manager ? {
            managerId: rent.manager._id || "",
            fullName: rent.manager.fullName || "",
            phone: rent.manager.phone || "",
            email: rent.manager.email || "",
          } : null,
          payments: rent.payments ? rent.payments.map((payment) => ({
            paymentId: payment._id || "",
            paymentDate: payment.paymentDate || "",
            amount: payment.amount || 0,
            paymentMethod: payment.paymentMethod || "",
            transactionId: payment.transactionId || "",
            receivedBy: payment.receivedBy || "",
            carryForwardAmount: payment.carryForwardAmount || 0,
            remarks: payment.remarks || "",
            createdAt: payment.createdAt || "",
          })) : [],
          createdAt: rent.createdAt || "",
          updatedAt: rent.updatedAt || "",
        };
      });

    let leaseAmountPayments = [];
    let leaseMaintenancePayments = [];
    let leaseExpensesList = [];
    let currentMonthMaintenance = null;

    if (isLeaseSystem && leaseDoc) {
      leaseAmountPayments = await LeaseAmountPayment.find({ leaseAgreement: leaseDoc._id }).lean();
      leaseMaintenancePayments = await MaintenancePayment.find({ leaseAgreement: leaseDoc._id }).lean();
      leaseExpensesList = await LeaseExpense.find({ leaseAgreement: leaseDoc._id }).lean();

      // 🩹 Self-Healing: Run getCurrentMaintenance to trigger all expense merging and balance cascades
      try {
        const currentMaintObj = await leaseService.getCurrentMaintenance({
          leaseId: leaseDoc._id,
          month: queryMonth,
          year: queryYear,
        });

        // Map currentMaintObj to currentMonthMaintenance format
        currentMonthMaintenance = {
          _id: currentMaintObj._id,
          month: currentMaintObj.month,
          year: currentMaintObj.year,
          periodLabel: currentMaintObj.periodLabel,
          installmentNumber: currentMaintObj.installmentNumber,
          maintenanceAmount: currentMaintObj.maintenanceAmount,
          lateFeeAmount: currentMaintObj.lateFeeAmount,
          expensesTotal: currentMaintObj.expensesTotal,
          previousBalance: currentMaintObj.previousBalance,
          discountAmount: currentMaintObj.discountAmount,
          totalPayable: currentMaintObj.totalPayable,
          totalPaid: currentMaintObj.totalPaid,
          remainingBalance: currentMaintObj.remainingBalance,
          status: currentMaintObj.status,
          paymentDate: currentMaintObj.paymentDate,
          paymentMode: currentMaintObj.paymentMode,
          transactionId: currentMaintObj.transactionId,
          delayDays: currentMaintObj.delayDays,
          lateFeeApplied: currentMaintObj.lateFeeApplied,
          dueDate: currentMaintObj.dueDate,
          startDate: currentMaintObj.startDate,
          endDate: currentMaintObj.endDate,
          // IST and Formatted Dates
          dueDateIST: currentMaintObj.dueDateIST || null,
          startDateIST: currentMaintObj.startDateIST || null,
          endDateIST: currentMaintObj.endDateIST || null,
          dueDateFormatted: currentMaintObj.dueDateFormatted || null,
          startDateFormatted: currentMaintObj.startDateFormatted || null,
          endDateFormatted: currentMaintObj.endDateFormatted || null,
          leaseStartDateIST: currentMaintObj.leaseStartDateIST || null,
          leaseEndDateIST: currentMaintObj.leaseEndDateIST || null,
          leaseStartDateFormatted: currentMaintObj.leaseStartDateFormatted || null,
          leaseEndDateFormatted: currentMaintObj.leaseEndDateFormatted || null,
          currentExpenses: (currentMaintObj.currentExpenses || []).map((e) => ({
            expenseId: e._id || e.expenseId,
            serviceType: e.serviceType || "",
            amount: e.amount || 0,
            expenseDate: e.expenseDate || "",
            remark: e.remark || "",
            status: e.status || "Merged",
            amountPaid: e.amountPaid, // Case B compat
            remaining: e.remaining, // Case B compat
            addEveryMonth: e.addEveryMonth || false,
          })),
          maintenanceIncluded: currentMaintObj.maintenanceIncluded,
          isRentHidden: currentMaintObj.isRentHidden || false,
          isLeaseExpired: currentMaintObj.isLeaseExpired || false,
          paymentStatusMessage: currentMaintObj.paymentStatusMessage || "",
        };
      } catch (err) {
        console.error("❌ Error fetching lease current maintenance in profile:", err);
      }
    }

    // Filter leaseExpensesList if maintenance is OFF and calculate totals
    let finalLeaseExpenses = leaseExpensesList;
    let expenseTotals = null;
    if (isLeaseSystem && leaseDoc && !leaseDoc.terms?.maintenanceIncluded) {
      finalLeaseExpenses = leaseExpensesList.filter(e => ["Pending", "Partially Paid"].includes(e.status));
      const totalExpenses = leaseExpensesList.reduce((sum, e) => sum + (e.amount || 0), 0);
      const totalPaid = leaseExpensesList.reduce((sum, e) => sum + (e.amountPaid || 0), 0);
      const totalRemaining = leaseExpensesList.reduce((sum, e) => sum + Math.max(0, (e.amount || 0) - (e.amountPaid || 0)), 0);
      expenseTotals = {
        totalExpenses,
        totalExpensesPaid: totalPaid,
        totalExpensesRemaining: totalRemaining
      };
    }

    // Determine active tenancy status based on assignmentDoc or legacy isActiveTenant
    const isActiveTenancy = assignmentDoc ? (assignmentDoc.status === "Active") : tenant.isActiveTenant;

    // Structure the response
    const profileData = {
      assignmentId: req.params.assignmentId || "",
      _id: tenant._id || "",
      rehotraID: tenant.rehotraID || "",
      fullName: tenant.fullName || "",
      phone: tenant.phone || "",
      email: tenant.email || "",
      education: tenant.education || "",
      occupation: tenant.occupation || "",
      address: tenant.address || "",
      profilePhoto: tenant.profilePhoto || "",
      gender: tenant.gender || "",
      religion: tenant.religion || "",
      dateOfBirth: tenant.dateOfBirth || "",
      maritalStatus: tenant.maritalStatus || "",
      workAddress: tenant.workAddress || "",
      role: tenant.role || "",
      isActive: tenant.isActive || false,
      isBlocked: tenant.isBlocked || false,
      isActiveTenant: isActiveTenancy,
      tenantType: tenant.tenantType || "Primary",  // Primary or Roommate
      isLease: isLeaseSystem || (tenant.flat?.usageType === "Lease"),
      usageType: tenant.flat?.usageType || (isLeaseSystem ? "Lease" : "Rent"),

      // Documents
      documents: {
        idProof: tenant.idProof || "",
        addressProof: tenant.addressProof || "",
        panCard: tenant.panCard || "",
      },

      // Bank Details
      bankDetails: {
        bankName: tenant.bankDetails?.bankName || "",
        accountNumber: tenant.bankDetails?.accountNumber || "",
        ifscCode: tenant.bankDetails?.ifscCode || "",
        accountHolderName: tenant.bankDetails?.accountHolderName || "",
        upiId: tenant.bankDetails?.upiId || "",
        signature: tenant.bankDetails?.signature || "",
      },

      // Owner Info
      owner: tenant.owner ? {
        ownerId: tenant.owner._id || "",
        fullName: tenant.owner.fullName || "",
        phone: tenant.owner.phone || "",
        email: tenant.owner.email || "",
        role: tenant.owner.role || "",
        profilePhoto: tenant.owner.profilePhoto || "",
      } : {},

      // Manager Info
      manager: tenant.manager ? {
        managerId: tenant.manager._id || "",
        fullName: tenant.manager.fullName || "",
        phone: tenant.manager.phone || "",
        email: tenant.manager.email || "",
        role: tenant.manager.role || "",
        profilePhoto: tenant.manager.profilePhoto || "",
      } : {},

      // Building Info - Enhanced
      building: tenant.building ? {
        buildingId: tenant.building._id || "",
        buildingName: tenant.building.buildingName || "",
        buildingAddress: tenant.building.buildingAddress || "",
        buildingCity: tenant.building.buildingCity || "",
        buildingState: tenant.building.buildingState || "",
        buildingPinCode: tenant.building.buildingPinCode || "",
        buildingImage: tenant.building.buildingImage || "",
        buildingLocation: tenant.building.buildingLocation || "",
        buildingLocationImage: tenant.building.buildingLocationImage || "",
        totalFlats: tenant.building.totalFlats || 0,
        occupiedFlats: tenant.building.occupiedFlats || 0,
        vacantFlats: tenant.building.vacantFlats || 0,
        amenities: tenant.building.amenities || {},
        buildingOwner: [
          {
            buildingOwnerName: tenant.building.buildingOwnerName || "",
            phoneNumber: tenant.building.phoneNumber || "",
          }
        ],
      } : {},

      // Flat Info - Complete with all details (using sanitize helper)
      flat: tenant.flat ? (() => {
        // Helper to sanitize object with default values
        const sanitize = (obj, defaults = {}) => {
          if (!obj || typeof obj !== "object") return defaults;

          // If it's a Mongoose document/subdoc, convert to plain object first
          const rawObj = obj.toObject ? obj.toObject() : obj;

          const result = {};
          for (const key of Object.keys(rawObj)) {
            let val = rawObj[key];

            if (val === null || val === undefined) {
              result[key] = typeof defaults[key] !== "undefined" ? defaults[key] : "";
            }
            // ✅ Fix: Convert ObjectId to String
            else if (val && (val._bsontype === 'ObjectID' || key === '_id')) {
              result[key] = val.toString();
            }
            else if (typeof val === "object" && !Array.isArray(val)) {
              result[key] = sanitize(val, {});
            } else {
              result[key] = val;
            }
          }
          return result;
        };

        const f = tenant.flat;
        return {
          flatId: f._id || "",
          flatNumber: f.flatNumber || "",
          floorNumber: f.floorNumber ?? 0,
          floorLabel: f.floorLabel || "",
          flatType: f.flatType || "",
          areaInSqFt: f.areaInSqFt || 0,
          rent: f.rent || 0,
          securityDeposit: f.securityDeposit || 0,
          maintenanceCharges: f.maintenanceCharges || 0,
          membersAllowed: f.membersAllowed || 0,
          rentNegotiable: f.rentNegotiable || false,
          flatImage: f.flatImage || [],
          isAvailable: f.isAvailable ?? true,
          tolet: f.tolet ?? true,
          layoutDetails: sanitize(f.layoutDetails),
          appliances: sanitize(f.appliances),
          electronics: sanitize(f.electronnics), // Note: typo in model
          kitchenAppliances: sanitize(f.kitchenAppliances),
          entertainment: sanitize(f.entertainment),
          furnitureItems: sanitize(f.furnitureItems),
          decorations: sanitize(f.decorations),
          security: sanitize(f.security),
          other: sanitize(f.other),
          fitments: sanitize(f.fitments),
          parking: sanitize(f.parking),
          preferences: sanitize(f.preferences),
          electricity: sanitize(f.electricity),
          water: sanitize(f.water),
        };
      })() : {},

      // Rent Details - Enhanced with totalLeaseMonths and full rent history
      rentDetails: (!isActiveTenancy || isLeaseSystem) ? {
        rentAmount: 0,
        maintenanceCharges: 0,
        totalAmount: 0,
        rentDueDay: 0,
        rentDueDate: "",
        rentStatus: "Inactive",
        leaseStart: "",
        leaseEnd: "",
        totalLeaseMonths: 0,
        currentMonthBreakdown: {
          month: "",
          year: 0,
          baseRent: 0,
          discountAmount: 0,
          maintenanceCharges: 0,
          expenses: 0,
          expensesList: [],
          securityDeposit: 0,
          previousBalance: 0,
          totalPayable: 0,
          totalPaid: 0,
          remainingBalance: 0,
          totalPayableWithSecurityDeposit: 0,
          totalRemainingWithSecurityDeposit: 0,
          totalPaymentStatus: "Inactive",
          carryForwardBalance: 0,
          paymentStatus: "Inactive",
          rentDueDate: null,
          isRentHidden: true,
          lateFeeAmount: 0
        },
        securityDeposit: {
          totalDeposit: 0,
          paidDeposit: 0,
          remainingDeposit: 0,
          paymentStatus: "Inactive",
          payments: [],
        },
        expensesBreakdown: {
          totalMonthlyExpenses: 0,
          totalOneTimeExpenses: 0,
          totalExpensesCount: 0,
          recurringExpenses: [],
          oneTimeExpenses: [],
          allExpenses: []
        },
        rentHistory: finalFormattedRentRecords.filter(r => r.status === "Active"),
        rentSummary: {
          totalRecords: 0,
          totalPaid: 0,
          totalPayable: 0,
          totalRemaining: 0,
          carryForwardBalance: 0,
          totalPayableWithSecurityDeposit: 0,
          totalRemainingWithSecurityDeposit: 0,
          paidRecords: 0,
          pendingRecords: 0,
          partiallyPaidRecords: 0,
          overdueRecords: 0
        }
      } : {
        rentAmount: tenant.rentAmount || 0,
        maintenanceCharges: tenant.flat?.maintenanceCharges || 0, // ✅ Service Charge
        totalAmount: (tenant.rentAmount || 0) + (tenant.flat?.maintenanceCharges || 0), // ✅ Total (Rent + Maintenance)
        rentDueDay: tenant.conditions?.paidDateForEveryMonth || tenant.rentDueDay || 0,
        // ✅ Use actual rent record's rentDueDate (not calculated) to match owner view
        rentDueDate: latestActiveRent?.rentDueDate || "",
        rentStatus: currentRentStatus,  // ✅ Use latest rent record's status (not stale tenant.rentStatus)
        leaseStart: tenant.leaseStart || "",
        leaseEnd: tenant.leaseEnd || "",
        totalLeaseMonths: totalLeaseMonths,
        // ✅ Current Month Rent Breakdown
        currentMonthBreakdown: latestActiveRent ? (() => {
          // ✅ Use dates from the selected rent record directly
          // Do NOT recalculate based on "now" because for Postpaid, "now" might be in the next period
          const currentPeriod = {
            rentStartDate: new Date(latestActiveRent.rentStartDate),
            rentEndDate: new Date(latestActiveRent.rentEndDate),
            rentDueDate: new Date(latestActiveRent.rentDueDate)
          };

          // Use period dates for consistency
          const rentStart = new Date(currentPeriod.rentStartDate);
          const rentEnd = new Date(currentPeriod.rentEndDate);
          rentStart.setHours(0, 0, 0, 0);
          rentEnd.setHours(23, 59, 59, 999);

          // 1️⃣ Filter Expenses: Current Month vs Next Month
          const currentMonthExpenses = flatExpenses.filter(exp => {
            if (!exp.includeInRent) return false;
            if (exp.addEveryMonth) return true; // Recurring always shows in current

            const expenseIST = moment(exp.expenseDate || exp.createdAt).tz("Asia/Kolkata").startOf('day');
            const rentStartIST = moment(latestActiveRent.rentStartDate).tz("Asia/Kolkata").startOf('day');
            const rentEndIST = moment(latestActiveRent.rentEndDate).tz("Asia/Kolkata").endOf('day');

            return expenseIST.isSameOrAfter(rentStartIST) && expenseIST.isSameOrBefore(rentEndIST);
          });

          const nextMonthExpenses = flatExpenses.filter(exp => {
            if (!exp.includeInRent) return false;
            if (exp.addEveryMonth) return true; // Recurring always shows in next too

            const expenseIST = moment(exp.expenseDate || exp.createdAt).tz("Asia/Kolkata").startOf('day');
            const rentEndIST = moment(latestActiveRent.rentEndDate).tz("Asia/Kolkata").endOf('day');

            return expenseIST.isAfter(rentEndIST);
          });

          // 2️⃣ Postpaid Logic: Hide Rent if not due yet
          let baseRentToCheck = latestActiveRent.baseRent || 0;
          let maintenanceToCheck = latestActiveRent.maintenanceCharges || 0;
          const discountAmountToShow = latestActiveRent.discountAmount || 0;

          // 3️⃣ Calculate dynamic expenses vs stored expenses
          const dynamicExpenses = currentMonthExpenses.reduce((sum, exp) => sum + (exp.amount || 0), 0);
          const storedExpenses = latestActiveRent.expenses || 0;
          const expenseDiff = dynamicExpenses - storedExpenses;

          // 4️⃣ Add expense difference to totalPayable and remainingBalance
          // NO - we will recalculate strictly from components to avoid double counting

          const paymentMode = tenant.conditions?.paymentMode || "Postpaid";

          // ✅ POSTPAID Logic: Rent is hidden DURING the period, visible AFTER period ends
          // For period 7 Jan - 6 Feb: Hidden until Feb 6, Visible from Feb 7 onwards
          const nowIST = moment().tz("Asia/Kolkata").startOf('day');
          // Parse the YYYY-MM-DD from the UTC string to strictly get the intended DATE
          // This avoids the 5.5h shift pushing 23:59:59 into the next day
          const rentEndDateUTC = moment.utc(latestActiveRent.rentEndDate).format("YYYY-MM-DD");
          const rentEndISTStrict = moment.tz(rentEndDateUTC, "YYYY-MM-DD", "Asia/Kolkata").startOf('day');

          // 5️⃣ Check if this specific rent should be HIDDEN (Postpaid/Future)
          let isRentHidden = false;

          // Ensure accurate timezone comparison
          const rentEndISTStrictForLog = moment(latestActiveRent.rentEndDate).tz("Asia/Kolkata");
          const nowISTForLog = moment().tz("Asia/Kolkata");

          console.log(`[Format Rent] ID: ${latestActiveRent._id} | PaymentMode: ${paymentMode} | RentEnd: ${rentEndISTStrictForLog.format()} | Now: ${nowISTForLog.format()} | ShouldHide? ${(paymentMode === "Postpaid" && nowISTForLog.isSameOrBefore(rentEndISTStrictForLog, 'day'))}`);

          // Postpaid Hide Logic
          if (paymentMode === "Postpaid" && nowISTForLog.isSameOrBefore(rentEndISTStrictForLog, 'day')) {
            // If today is BEFORE or SAME day as rent end -> Hide it (not yet due)
            // Exception: If current date > rentDueDate, we might show it? (No, standard logic)
            isRentHidden = true;
            // Zero out Base Rent and Maintenance for display
            baseRentToCheck = 0;
            maintenanceToCheck = 0;
          }

          // 5️⃣ Read Previous Balance & Totals directly from Rent DB (Single Source of Truth)
          // The Rent model already has the correct values calculated by generateRentByMonth / generateNextMonthRent.
          // Profile API is ONLY a formatter — NO recalculation needed.

          const finalPreviousBalance = latestActiveRent.previousBalance || 0;
          const finalTotalPayable = latestActiveRent.totalPayable || 0;
          const finalRemainingBalance = latestActiveRent.remainingBalance || 0;
          const currentSurplus = Math.max(0, (latestActiveRent.totalPaid || 0) - finalTotalPayable);

          // ✅ Calculate month/year from recalculated period start for display
          const rentStartMoment = moment(currentPeriod.rentStartDate).tz("Asia/Kolkata");
          const displayMonth = rentStartMoment.format("MMMM");
          const displayYear = rentStartMoment.year();

          // Use recalculated period dates for consistency
          const rentStartIST = formatDateCorrectlyIST(currentPeriod.rentStartDate);
          const rentEndIST = formatDateCorrectlyIST(currentPeriod.rentEndDate);
          const rentDueDateIST = formatDateCorrectlyIST(currentPeriod.rentDueDate);



          return {
            month: latestActiveRent.month,
            year: latestActiveRent.year,
            rentStartDate: latestActiveRent.rentStartDate,
            rentEndDate: latestActiveRent.rentEndDate,
            rentStartDateIST: rentStartIST?.format("YYYY-MM-DD") || null,
            rentEndDateIST: rentEndIST?.format("YYYY-MM-DD") || null,
            rentStartDateFormatted: rentStartIST?.format("D MMM YYYY") || null,
            rentEndDateFormatted: rentEndIST?.format("D MMM YYYY") || null,
            baseRent: baseRentToCheck,
            discountAmount: discountAmountToShow,
            maintenanceCharges: maintenanceToCheck,
            expenses: dynamicExpenses,
            displayExpenses: currentMonthExpenses.map(exp => ({
              expenseId: exp._id,
              serviceType: exp.serviceType,
              amount: exp.amount,
              expenseDate: exp.expenseDate,
              addEveryMonth: exp.addEveryMonth,
              remark: exp.remark
            })),
            nextMonthExpenses: nextMonthExpenses.map(exp => ({
              expenseId: exp._id,
              serviceType: exp.serviceType,
              amount: exp.amount,
              expenseDate: exp.expenseDate,
              addEveryMonth: exp.addEveryMonth,
              remark: exp.remark
            })),
            securityDeposit: tenant.securityDeposit?.remainingDeposit || 0,

            // ✅ UPDATED: Use Net Previous Balance
            previousBalance: finalPreviousBalance,

            totalPayable: finalTotalPayable,
            totalPaid: latestActiveRent.totalPaid,
            remainingBalance: finalRemainingBalance,

            totalPayableWithSecurityDeposit: finalTotalPayable + (tenant.securityDeposit?.remainingDeposit || 0),
            totalRemainingWithSecurityDeposit: finalRemainingBalance + (tenant.securityDeposit?.remainingDeposit || 0),

            // ✅ DYNAMIC STATUS: Paid / Partially Paid / Pending
            totalPaymentStatus: (() => {
              const totalWithDeposit = finalRemainingBalance + (tenant.securityDeposit?.remainingDeposit || 0);
              if (totalWithDeposit <= 0 && (finalTotalPayable + (tenant.securityDeposit?.remainingDeposit || 0)) > 0) return "Paid";
              if (totalWithDeposit <= 0) return "Pending";
              if (latestActiveRent.totalPaid > 0) return "Partially Paid";
              return "Pending";
            })(),

            // ✅ Fix Payment Status based on remaining balance
            paymentStatus: finalRemainingBalance <= 0 && finalTotalPayable > 0 ? "Paid" : (finalRemainingBalance <= 0 && finalTotalPayable <= 0 ? "Pending" : (latestActiveRent.totalPaid > 0 ? "Partially Paid" : latestActiveRent.paymentStatus)),

            // ✅ Show Calculated Carry Forward
            carryForwardBalance: currentSurplus,

            rentDueDate: latestActiveRent.rentDueDate,
            rentDueDateIST: rentDueDateIST?.format("YYYY-MM-DD") || null,
            rentDueDateFormatted: rentDueDateIST?.format("D MMM YYYY") || null,
            isRentHidden: isRentHidden,
            lateFeeAmount: latestActiveRent.lateFeeAmount || 0
          };
        })() : {
          month: "",
          year: 0,
          baseRent: 0,
          discountAmount: 0,
          maintenanceCharges: 0,
          expenses: 0,
          expensesList: [],
          securityDeposit: 0,
          previousBalance: 0,
          totalPayable: 0,
          totalPaid: 0,
          remainingBalance: 0,
          totalPayableWithSecurityDeposit: 0,
          totalRemainingWithSecurityDeposit: 0,
          carryForwardBalance: 0,
          paymentStatus: "No Rent Record",
          rentDueDate: null,
          lateFeeAmount: 0
        },
        securityDeposit: {
          totalDeposit: tenant.securityDeposit?.totalDeposit || 0,
          paidDeposit: tenant.securityDeposit?.paidDeposit || 0,
          remainingDeposit: tenant.securityDeposit?.remainingDeposit || 0,
          paymentStatus: tenant.securityDeposit?.paymentStatus || "Pending",
          // ✅ All security deposit payment transactions
          payments: (tenant.securityDeposit?.payments || []).map(payment => ({
            paymentId: payment._id || "",
            paymentDate: payment.paymentDate || "",
            amount: payment.amount || 0,
            paymentMethod: payment.paymentMethod || "",
            transactionId: payment.transactionId || "",
            receivedBy: payment.receivedBy || "",
            remarks: payment.remarks || "",
            createdAt: payment.createdAt || "",
          })),
        },
        // ✅ Expenses Breakdown - Detailed list from FlatExpense model
        expensesBreakdown: {
          // Total expenses from recurring monthly expenses
          totalMonthlyExpenses: recurringExpenses.reduce((sum, exp) => sum + (exp.amount || 0), 0),
          totalOneTimeExpenses: oneTimeExpenses.reduce((sum, exp) => sum + (exp.amount || 0), 0),
          totalExpensesCount: flatExpenses.length,
          // Recurring monthly expenses (addEveryMonth: true)
          recurringExpenses: recurringExpenses.map(exp => ({
            expenseId: exp._id || "",
            serviceType: exp.serviceType || "",
            amount: exp.amount || 0,
            includeInRent: exp.includeInRent ?? true,
            addEveryMonth: exp.addEveryMonth || false,
            remark: exp.remark || "",
            expenseDate: exp.expenseDate || "",
            createdBy: exp.createdBy || "",
            createdAt: exp.createdAt || "",
          })),
          // One-time expenses (addEveryMonth: false)
          oneTimeExpenses: oneTimeExpenses.map(exp => ({
            expenseId: exp._id || "",
            serviceType: exp.serviceType || "",
            amount: exp.amount || 0,
            includeInRent: exp.includeInRent ?? true,
            addEveryMonth: exp.addEveryMonth || false,
            remark: exp.remark || "",
            expenseDate: exp.expenseDate || "",
            createdBy: exp.createdBy || "",
            createdAt: exp.createdAt || "",
          })),
          // All expenses combined
          allExpenses: flatExpenses.map(exp => ({
            expenseId: exp._id || "",
            serviceType: exp.serviceType || "",
            amount: exp.amount || 0,
            includeInRent: exp.includeInRent ?? true,
            addEveryMonth: exp.addEveryMonth || false,
            remark: exp.remark || "",
            expenseDate: exp.expenseDate || "",
            createdBy: exp.createdBy || "",
            createdAt: exp.createdAt || "",
          })),
        },
        // Full rent history with Active records only (exclude Cancelled)
        rentHistory: finalFormattedRentRecords.filter(r => r.status === "Active"),
        // Summary statistics (only count Active rents, exclude Cancelled)
        rentSummary: (() => {
          const activeRents = finalFormattedRentRecords.filter(r => r.status === "Active");
          const totalPaid = activeRents.reduce((sum, r) => sum + (r.totalPaid || 0), 0);
          // ✅ Calculate Total Advance Available (only from Active records)
          // Cancelled rents from previous assignments shouldn't leak carry forward
          const totalAdvanceAvailable = activeRents.reduce((total, r) => {
            const rPayments = r.payments || [];
            const rAdvance = rPayments.reduce((sum, p) => sum + (p.carryForwardAmount || 0), 0);
            return total + rAdvance;
          }, 0);

          // ✅ FIX: Calculate each rent's OWN charges (exclude previousBalance to avoid double-counting)
          // Each rent's totalPayable includes previousBalance from older rents,
          // so summing totalPayable across all rents counts the same arrears multiple times.
          const totalOwnCharges = activeRents.reduce((sum, r) => {
            const ownCharges = (r.baseRent || 0)
              + (r.maintenanceCharges || 0)
              + (r.expenses || 0)
              - (r.discountAmount || 0)
              + (r.lateFeeAmount || 0);
            return sum + ownCharges;
          }, 0);

          // ✅ Apply Advance Deduction to Summary Totals
          const totalPayable = Math.max(0, totalOwnCharges - totalAdvanceAvailable);
          const totalRemaining = Math.max(0, totalPayable - totalPaid);

          // Calculate carry forward balance (overpayment that carries forward)
          const carryForwardBalance = Math.max(0, totalPaid - totalOwnCharges + totalAdvanceAvailable);
          // Security deposit remaining
          const securityDepositRemaining = tenant.securityDeposit?.remainingDeposit || 0;
          return {
            totalRecords: activeRents.length,
            totalPaid,
            totalPayable,
            totalRemaining,

            carryForwardBalance, // Overpaid amount that carries forward to next month
            // Including security deposit remaining
            totalPayableWithSecurityDeposit: totalPayable + securityDepositRemaining,
            totalRemainingWithSecurityDeposit: totalRemaining + securityDepositRemaining,
            paidRecords: activeRents.filter(r => r.paymentStatus === "Paid").length,
            pendingRecords: activeRents.filter(r => r.paymentStatus === "Pending").length,
            partiallyPaidRecords: activeRents.filter(r => r.paymentStatus === "Partially Paid").length,
            overdueRecords: activeRents.filter(r => r.paymentStatus === "Overdue").length,
          };
        })(),
      },

      // Rent Conditions (agreement is per-tenant only)
      conditions: {
        rentIncreaseAfterMonths: tenant.conditions?.rentIncreaseAfterMonths || 0,
        rentIncreaseType: tenant.conditions?.rentIncreaseType || "",
        rentIncreaseValue: tenant.conditions?.rentIncreaseValue || 0,
        paymentMode: tenant.conditions?.paymentMode || "",
        paidDateForEveryMonth: tenant.conditions?.paidDateForEveryMonth || 0,
        securityDepositAmount: tenant.conditions?.securityDepositAmount || 0,
        securityDepositDate: tenant.conditions?.securityDepositDate || "",
        moveInDate: tenant.conditions?.moveInDate || "",
        rentStartDate: tenant.conditions?.rentStartDate || "",
        leaseType: tenant.conditions?.leaseType || "",
        lastIncreaseDate: tenant.conditions?.lastIncreaseDate || "",
        agreement: tenant.conditions?.agreement || null,
        lateFee: {
          enabled: tenant.conditions?.lateFee?.enabled || false,
          frequency: tenant.conditions?.lateFee?.frequency || "Weekly",
          type: tenant.conditions?.lateFee?.type || "Flat",
          value: tenant.conditions?.lateFee?.value || 0,
        },
      },

      // Rent Increase History
      rentIncreaseHistory: tenant.rentIncreaseHistory || [],

      // Family Details
      familyDetails: (tenant.familyDetails || []).map(member => ({
        name: member.name || "",
        relation: member.relation || "",
        phone: member.phone || "",
        familyPhoto: member.familyPhoto || "",
      })),

      // Emergency Contact
      emergencyContact: {
        name: tenant.emergencyContact?.name || "",
        relation: tenant.emergencyContact?.relation || "",
        phone: tenant.emergencyContact?.phone || "",
      },

      // Stay Info
      stayInfo: {
        // ✅ Calculate totalMembers dynamically: 1 (tenant) + family members
        totalMembers: 1 + (tenant.familyDetails?.length || 0),
        petsAllowed: tenant.petsAllowed || false,
        foodPreference: tenant.foodPreference || "",
        parking: {
          car: tenant.parking?.car || null,
          bike: tenant.parking?.bike || null,
          auto: tenant.parking?.auto || null,
        },
      },

      // Lease Details - ONLY populated if isLeaseSystem is true
      leaseDetails: isLeaseSystem && leaseDoc ? {
        leaseAmount: leaseDoc.leaseAmount || 0,
        leaseMaintenanceAmount: leaseDoc.terms?.maintenanceCharges || 0,
        leaseStart: formatDateCorrectlyIST(leaseDoc.leaseStartDate)?.format("YYYY-MM-DD") || "",
        leaseEnd: formatDateCorrectlyIST(leaseDoc.leaseEndDate)?.format("YYYY-MM-DD") || "",
        leaseStartDate: formatDateCorrectlyIST(leaseDoc.leaseStartDate)?.format("YYYY-MM-DD") || "",
        leaseEndDate: formatDateCorrectlyIST(leaseDoc.leaseEndDate)?.format("YYYY-MM-DD") || "",
        status: leaseDoc.status || "Inactive",
        terms: leaseDoc.terms || {},
        agreementDocument: leaseDoc.agreementDocument || "",

        leaseAmountPayments: leaseAmountPayments.map(p => ({
          paymentId: p._id || "",
          amount: p.amount || 0,
          paymentDate: p.paymentDate || "",
          paymentMethod: p.paymentMethod || "",
          transactionId: p.transactionId || "",
          remarks: p.remarks || ""
        })),

        leaseExpenses: finalLeaseExpenses.map(e => ({
          expenseId: e._id || "",
          serviceType: e.serviceType || "",
          amount: e.amount || 0,
          amountPaid: e.amountPaid || 0,
          remaining: Math.max(0, (e.amount || 0) - (e.amountPaid || 0)),
          expenseDate: e.expenseDate || "",
          remark: e.remark || "",
          status: e.status || ""
        })),

        ...(expenseTotals ? {
          totalExpenses: expenseTotals.totalExpenses,
          totalExpensesPaid: expenseTotals.totalExpensesPaid,
          totalExpensesRemaining: expenseTotals.totalExpensesRemaining
        } : {}),

        // 📊 Current month maintenance / expenses (based on month/year query)
        currentMonthMaintenance: currentMonthMaintenance,

        summary: (() => {
          const totalLeaseAmount = leaseDoc.leaseAmount || 0;
          const totalLeaseAmountPaid = leaseAmountPayments.reduce((sum, p) => sum + (p.amount || 0), 0);
          const remainingLeaseAmount = Math.max(0, totalLeaseAmount - totalLeaseAmountPaid);
          const maintenanceIncluded = leaseDoc.terms?.maintenanceIncluded === true;

          // For display summary
          const currentMaintPayable = currentMonthMaintenance ? (currentMonthMaintenance.totalPayable || 0) : 0;
          const currentMaintRemaining = currentMonthMaintenance ? (currentMonthMaintenance.remainingBalance || 0) : 0;

          const totalPayableWithlease = maintenanceIncluded ? (totalLeaseAmount + currentMaintPayable) : 0;
          const totalRemainingWithlease = maintenanceIncluded ? (remainingLeaseAmount + currentMaintRemaining) : 0;

          const totalExpensesCharged = leaseExpensesList.reduce((sum, e) => sum + (e.amount || 0), 0);
          const remainingExpensesAmount = leaseExpensesList.reduce((sum, e) => sum + Math.max(0, (e.amount || 0) - (e.amountPaid || 0)), 0);

          const totalPayableWithleaseandexpcences = !maintenanceIncluded ? (totalLeaseAmount + totalExpensesCharged) : 0;
          const totalRemainingWithleaseandexpcences = !maintenanceIncluded ? (remainingLeaseAmount + remainingExpensesAmount) : 0;

          const totalMaintenancePaid = leaseMaintenancePayments.reduce((sum, p) => sum + (p.totalPaid || 0), 0);

          return {
            totalLeaseAmountPaid,
            remainingLeaseAmount,
            totalMaintenancePaid,
            totalExpensesCharged,
            totalPayableWithlease,
            totalRemainingWithlease,
            totalPayableWithleaseandexpcences,
            totalRemainingWithleaseandexpcences
          };
        })()
      } : null,

      createdAt: tenant.createdAt || "",
      updatedAt: tenant.updatedAt || "",
    };

    return res
      .status(200)
      .json(ApiResponse.success(profileData, "Tenant profile fetched successfully"));
  } catch (error) {
    console.error("❌ Error fetching tenant profile:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch tenant profile", error.message));
  }
});

const tenantEditProfile = asyncHandler(async (req, res) => {
  try {
    const { id } = req.params;
    const user = req.user; // Logged-in user

    // Fetch tenant to check ownership/manager link
    const tenant = await Tenant.findById(id);
    if (!tenant) {
      return res.status(404).json(ApiResponse.error("Tenant not found."));
    }

    // 🧩 ACCESS CONTROL LOGIC
    const isTenant = user.role === "Tenant" && user._id.toString() === id;
    const isOwner = user.role === "Owner" && tenant.owner?.toString() === user._id.toString();
    const isManager = user.role === "Manager" && tenant.manager?.toString() === user._id.toString();

    if (!isTenant && !isOwner && !isManager) {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. You are not allowed to edit this tenant."));
    }

    // ✅ Phone Number Update Logic
    if (req.body.phone && req.body.phone.trim() !== tenant.phone) {
      const newPhone = req.body.phone.trim();

      // Fast check if any tenant already exists with this phone number
      const existingRehotra = await Rehotraid.findOne({ phonenumber: newPhone, role: "Tenant" });
      if (existingRehotra) {
        return res.status(400).json(ApiResponse.error("Phone number is already registered with another tenant."));
      }

      // Update the Rehotraid model for the current tenant's ID
      if (tenant.rehotraID) {
        await Rehotraid.findOneAndUpdate(
          { rehotraidId: tenant.rehotraID, role: "Tenant" },
          { $set: { phonenumber: newPhone } }
        );
      }
    }

    // ✅ Parse bankDetails from form-data (handles bracket notation like bankDetails[bankName])
    // This is crucial for multipart/form-data requests
    let parsedBankDetails = {};

    // Check for bracket notation
    const bankDetailKeys = ["bankName", "accountNumber", "ifscCode", "accountHolderName", "upiId"];
    for (const key of bankDetailKeys) {
      const bracketKey = `bankDetails[${key}]`;
      if (req.body[bracketKey]) {
        parsedBankDetails[key] = req.body[bracketKey];
      }
    }

    // Check for JSON string or object
    if (req.body.bankDetails) {
      if (typeof req.body.bankDetails === "string") {
        try {
          const parsed = JSON.parse(req.body.bankDetails);
          parsedBankDetails = { ...parsedBankDetails, ...parsed };
        } catch (e) {
          return res.status(400).json(ApiResponse.error("Invalid bankDetails format. It must be valid JSON."));
        }
      } else if (typeof req.body.bankDetails === "object") {
        parsedBankDetails = { ...parsedBankDetails, ...req.body.bankDetails };
      }
    }

    // ✅ MERGE with existing tenant bankDetails to prevent overwriting with partial data
    if (Object.keys(parsedBankDetails).length > 0) {
      // Mongoose document toObject() might be needed if tenant is a mongoose doc
      const existingBankDetails = tenant.bankDetails ? (tenant.bankDetails.toObject ? tenant.bankDetails.toObject() : tenant.bankDetails) : {};

      req.body.bankDetails = {
        ...existingBankDetails,
        ...parsedBankDetails
      };
    }

    // ✅ Handle file uploads (profilePhoto, idProof, etc.)
    if (req.s3Uploads) {
      if (req.s3Uploads.profilePhoto) {
        req.body.profilePhoto = Array.isArray(req.s3Uploads.profilePhoto)
          ? req.s3Uploads.profilePhoto[0].url
          : req.s3Uploads.profilePhoto.url;
        if (tenant.profilePhoto) await deleteObjectByUrl(tenant.profilePhoto);
      }

      if (req.s3Uploads.panCard) {
        req.body.panCard = Array.isArray(req.s3Uploads.panCard)
          ? req.s3Uploads.panCard[0].url
          : req.s3Uploads.panCard.url;
        if (tenant.panCard) await deleteObjectByUrl(tenant.panCard);
      }

      if (req.s3Uploads.idProof) {
        req.body.idProof = Array.isArray(req.s3Uploads.idProof)
          ? req.s3Uploads.idProof[0].url
          : req.s3Uploads.idProof.url;
        if (tenant.idProof) await deleteObjectByUrl(tenant.idProof);
      }

      if (req.s3Uploads.addressProof) {
        req.body.addressProof = Array.isArray(req.s3Uploads.addressProof)
          ? req.s3Uploads.addressProof[0].url
          : req.s3Uploads.addressProof.url;
        if (tenant.addressProof) await deleteObjectByUrl(tenant.addressProof);
      }

      if (req.s3Uploads.bankDetails?.signature) {
        if (!req.body.bankDetails) req.body.bankDetails = {};
        req.body.bankDetails.signature = Array.isArray(req.s3Uploads.bankDetails.signature)
          ? req.s3Uploads.bankDetails.signature[0].url
          : req.s3Uploads.bankDetails.signature.url;
        if (tenant.bankDetails?.signature) await deleteObjectByUrl(tenant.bankDetails.signature);
      }
    }

    // ✅ Parse familyDetails if it comes as JSON string
    let familyDetails = req.body.familyDetails;
    if (typeof familyDetails === "string") {
      try {
        familyDetails = JSON.parse(familyDetails);
        req.body.familyDetails = familyDetails;
      } catch (e) {
        return res.status(400).json(ApiResponse.error("Invalid familyDetails format. It must be valid JSON."));
      }
    }

    // ✅ Parse totalMembers if it comes as string
    if (typeof req.body.totalMembers === "string") {
      const parsedTotal = Number(req.body.totalMembers);
      req.body.totalMembers = Number.isNaN(parsedTotal) ? undefined : parsedTotal;
    }

    // ✅ Handle family photo uploads
    const uploads = req.s3Uploads || {};

    // Get existing family details from tenant (to merge with updates)
    let existingFamilyDetails = tenant.familyDetails ? [...tenant.familyDetails] : [];

    // Case 1: Update existing family member photos by _id
    // Field name format: familyPhoto_<memberId>
    for (const fieldName of Object.keys(uploads)) {
      if (fieldName.startsWith("familyPhoto_")) {
        const memberId = fieldName.replace("familyPhoto_", "");
        const photoUpload = uploads[fieldName];
        const photoUrl = Array.isArray(photoUpload) ? photoUpload[0]?.url : photoUpload?.url;

        if (photoUrl && memberId) {
          // Find and update the existing member in existingFamilyDetails
          const memberIndex = existingFamilyDetails.findIndex(
            (m) => m._id && m._id.toString() === memberId
          );
          if (memberIndex !== -1) {
            if (existingFamilyDetails[memberIndex].familyPhoto) {
              await deleteObjectByUrl(existingFamilyDetails[memberIndex].familyPhoto);
            }
            existingFamilyDetails[memberIndex].familyPhoto = photoUrl;
          }
        }
      }
    }

    // Case 2: Handle new family members from familyDetails array with indexed uploads
    // Field name format: familyDetails[0][familyPhoto], familyDetails[1][familyPhoto]
    if (familyDetails && Array.isArray(familyDetails)) {
      const newMembers = [];
      const memberIdsInRequest = new Set(); // ✅ Track which members are in the request

      for (let i = 0; i < familyDetails.length; i++) {
        const member = familyDetails[i];

        if (member._id) {
          // This is an update to existing member
          memberIdsInRequest.add(member._id.toString()); // ✅ Track this ID

          const existingIndex = existingFamilyDetails.findIndex(
            (m) => m._id && m._id.toString() === member._id.toString()
          );
          if (existingIndex !== -1) {
            // Merge text updates with existing data (preserve familyPhoto if not in update)
            existingFamilyDetails[existingIndex] = {
              ...existingFamilyDetails[existingIndex].toObject ? existingFamilyDetails[existingIndex].toObject() : existingFamilyDetails[existingIndex],
              ...member,
              familyPhoto: existingFamilyDetails[existingIndex].familyPhoto, // Preserve existing photo
            };
          }
        } else {
          // This is a new member
          const newMember = { ...member };

          // Check for indexed photo upload
          if (uploads.familyDetails && uploads.familyDetails[i]?.familyPhoto) {
            const familyPhotoUpload = uploads.familyDetails[i].familyPhoto;
            const photoUrl = Array.isArray(familyPhotoUpload)
              ? familyPhotoUpload[0]?.url
              : familyPhotoUpload?.url;
            if (photoUrl) {
              newMember.familyPhoto = photoUrl;
            }
          }

          newMembers.push(newMember);
        }
      }

      // ✅ FIX: Only keep existing members that are still in the request (deletion support)
      const keptExistingMembers = [];
      for (const existing of existingFamilyDetails) {
        if (existing._id && memberIdsInRequest.has(existing._id.toString())) {
          keptExistingMembers.push(existing);
        } else {
          // Member deleted, delete their photo from S3
          if (existing.familyPhoto) await deleteObjectByUrl(existing.familyPhoto);
        }
      }

      // Combine kept existing members with new members
      req.body.familyDetails = [...keptExistingMembers, ...newMembers];
    } else if (Object.keys(uploads).some((k) => k.startsWith("familyPhoto_"))) {
      // Only photo updates, no familyDetails in body - use the updated existing array
      req.body.familyDetails = existingFamilyDetails;
    }

    // ✅ Family validation (if maritalStatus = Family)
    if (req.body.maritalStatus === "Family") {
      const familyDetailsForValidation = req.body.familyDetails;

      if (!familyDetailsForValidation || !Array.isArray(familyDetailsForValidation) || familyDetailsForValidation.length === 0) {
        return res
          .status(400)
          .json(ApiResponse.error("Family details are required when marital status is Family"));
      }
    }

    // ✅ Auto-calculate totalMembers based on familyDetails (Now for both Bachelor & Family)
    const finalFamilyDetails = req.body.familyDetails;
    let newTotalMembers = tenant.totalMembers || 1;

    if (finalFamilyDetails && Array.isArray(finalFamilyDetails)) {
      newTotalMembers = 1 + finalFamilyDetails.length; // 1 (tenant) + family members
      req.body.totalMembers = newTotalMembers;
    } else if (typeof req.body.totalMembers === "number") {
      newTotalMembers = req.body.totalMembers;
    }

    // 🧩 CAPACITY CHECK: If tenant is assigned to a flat, check capacity
    const AssignmentModel = mongoose.model("Assignment");
    const activeAssignment = await AssignmentModel.findOne({
      tenant: id,
      status: { $in: ["Active", "Pending Acceptance"] }
    }).populate("flat");

    if (activeAssignment && activeAssignment.flat) {
      if (newTotalMembers > activeAssignment.flat.membersAllowed) {
        return res.status(400).json(ApiResponse.error(`Flat capacity exceeded. This flat allows max ${activeAssignment.flat.membersAllowed} members, but you now have ${newTotalMembers}.`));
      }

      // Sync totalMembers to the active assignment as well
      activeAssignment.totalMembers = newTotalMembers;
      await activeAssignment.save();
    }

    // ✅ Update profile
    const updatedTenant = await Tenant.findByIdAndUpdate(id, req.body, {
      new: true,
      runValidators: true,
    })
      .select("-refreshToken")
      .lean();

    return res.status(200).json(
      ApiResponse.success(
        updatedTenant,
        "Tenant profile updated successfully"
      )
    );
  } catch (error) {
    console.error("❌ Error updating tenant profile:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to update tenant profile", error.message));
  }
});


export const tenantDeleteProfile = asyncHandler(async (req, res) => {
  try {
    const { id } = req.params;
    const user = req.user;

    if (!user || user.role !== "Tenant" || user._id.toString() !== id.toString()) {
      return res
        .status(403)
        .json(ApiResponse.error("Access denied. You can delete only your profile."));
    }

    const deletedTenant = await Tenant.findByIdAndDelete(id);

    if (!deletedTenant) {
      return res.status(404).json(ApiResponse.error("Tenant not found."));
    }

    // Delete S3 files
    if (deletedTenant.profilePhoto) await deleteObjectByUrl(deletedTenant.profilePhoto);
    if (deletedTenant.idProof) await deleteObjectByUrl(deletedTenant.idProof);
    if (deletedTenant.addressProof) await deleteObjectByUrl(deletedTenant.addressProof);
    if (deletedTenant.panCard) await deleteObjectByUrl(deletedTenant.panCard);
    if (deletedTenant.bankDetails?.signature) await deleteObjectByUrl(deletedTenant.bankDetails.signature);
    if (deletedTenant.familyDetails && Array.isArray(deletedTenant.familyDetails)) {
      for (const member of deletedTenant.familyDetails) {
        if (member.familyPhoto) await deleteObjectByUrl(member.familyPhoto);
      }
    }

    return res
      .status(200)
      .json(ApiResponse.success("Tenant profile deleted successfully"));
  } catch (error) {
    console.error("❌ Error deleting tenant profile:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to delete tenant profile", error.message));
  }
});

const sendMessageToOwnerAndManager = asyncHandler(async (req, res) => {
  try {
    const tenant = req.user; // logged-in tenant
    const { flatId, subject, message, sendTo } = req.body;

    if (!flatId || !subject || !message || !sendTo) {
      return res.status(400).json(
        ApiResponse.error(
          "flatId, subject, message and sendTo fields are required."
        )
      );
    }

    // Validate sendTo value
    if (!["Owner", "Manager", "Both"].includes(sendTo)) {
      return res
        .status(400)
        .json(ApiResponse.error("sendTo must be Owner, Manager, or Both."));
    }

    // Fetch flat + populate
    const flat = await FlatModel.findById(flatId)
      .populate("owner manager building")
      .exec();

    if (!flat)
      return res.status(404).json(ApiResponse.error("Flat not found."));

    const sentMessages = [];

    /* ============================================
       📌 SEND TO OWNER
    ============================================ */
    if (sendTo === "Owner" || sendTo === "Both") {
      const ownerMsg = await MessageModel.create({
        tenant: tenant._id,
        owner: flat.owner._id,
        manager: flat.manager || null,
        building: flat.building._id,
        flat: flat._id,

        subject,
        message,

        senderRole: "Tenant",
        senderId: tenant._id,
        receiverRole: "Owner",
        receiverId: flat.owner._id,

        status: "Sent",
        requestStatus: "Pending",
      });

      sentMessages.push(ownerMsg);
    }

    /* ============================================
       📌 SEND TO MANAGER (only if exists)
    ============================================ */
    if ((sendTo === "Manager" || sendTo === "Both") && flat.manager) {
      const managerMsg = await MessageModel.create({
        tenant: tenant._id,
        owner: flat.owner._id,
        manager: flat.manager._id,
        building: flat.building._id,
        flat: flat._id,

        subject,
        message,

        senderRole: "Tenant",
        senderId: tenant._id,
        receiverRole: "Manager",
        receiverId: flat.manager._id,

        status: "Sent",
        requestStatus: "Pending",
      });

      sentMessages.push(managerMsg);
    }

    // 📱 Send push notification for maintenance request
    try {
      await notifyMaintenanceRequest(
        flat.owner._id,
        flat.manager?._id,
        {
          tenantName: tenant.fullName,
          buildingName: flat.building?.buildingName || "",
          floorLabel: flat.floorLabel || "",
          flatNumber: flat.flatNumber,
          subject,
          message,
        }
      );
    } catch (notifyErr) {
      console.error("⚠️ Push notification failed (continuing):", notifyErr.message);
    }

    return res.status(201).json(
      ApiResponse.success(
        { messages: sentMessages },
        "Message sent successfully"
      )
    );
  } catch (err) {
    console.error("❌ sendMessageToUsers error:", err);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to send message", err.message));
  }
});

const getTenantCurrentFlat = asyncHandler(async (req, res) => {
  try {
    const tenantId = req.user._id;

    if (!mongoose.Types.ObjectId.isValid(tenantId)) {
      return res.status(400).json(ApiResponse.error("Invalid tenant ID"));
    }

    const tenant = await Tenant.findById(tenantId)
      .populate("flat")
      .populate("building")
      .populate("owner", "_id fullName phone")
      .populate("manager", "_id fullName phone");

    if (!tenant) {
      return res.status(404).json(ApiResponse.error("Tenant not found", {}));
    }

    if (!tenant.flat || !tenant.building) {
      return res
        .status(404)
        .json(ApiResponse.error("Tenant is not assigned to any flat", {}));
    }

    const flatData =
      (await FlatModel.findById(tenant.flat._id).select(
        "_id flatNumber floorNumber floorLabel flatType areaInSqFt rent securityDeposit isAvailable"
      )) || {};

    const buildingData =
      (await BuildingModel.findById(tenant.building._id).select(
        "_id buildingName address city state pinCode"
      )) || {};

    const ownerData = tenant.owner || {};
    const managerData = tenant.manager || {};

    const responseData = {
      building: buildingData,
      flat: flatData,
      owner: ownerData,
      manager: managerData,
    };

    return res.status(200).json(
      ApiResponse.success(
        responseData,
        "Current flat details fetched successfully"
      )
    );

  } catch (error) {
    console.error("❌ getTenantCurrentFlat error:", error);
    return res
      .status(404)
      .json(ApiResponse.error("Tenant is not assigned to any flat", {}));
  }
});

/**
 * 🏠 Fetch all current and previous assigned flats (Rent, Lease) and PG beds list for a tenant
 */
const getTenantAssignedProperties = asyncHandler(async (req, res) => {
  try {
    const targetTenantId = req.params.tenantId || req.user?._id;

    if (!targetTenantId || !mongoose.Types.ObjectId.isValid(targetTenantId)) {
      return res.status(400).json(ApiResponse.error("Valid Tenant ID is required"));
    }

    const tz = "Asia/Kolkata";
    const toIST = (date) => (date ? moment(date).tz(tz).toISOString(true) : null);

    const Assignment = mongoose.model("Assignment");
    const LeaseAgreement = mongoose.model("LeaseAgreement");
    const PgCheckIn = mongoose.model("PgCheckIn");

    // Fetch Rent assignments
    const rentAssignments = await Assignment.find({ tenant: targetTenantId })
      .populate("flat", "flatNumber floorLabel floorNumber flatType areaInSqFt rent securityDeposit")
      .populate("building", "buildingName buildingAddress buildingCity buildingState buildingPinCode")
      .populate("owner", "_id fullName phone email")
      .populate("manager", "_id fullName phone email")
      .sort({ createdAt: -1 })
      .lean();

    // Fetch Lease agreements
    const leaseAgreements = await LeaseAgreement.find({ tenant: targetTenantId })
      .populate("flat", "flatNumber floorLabel floorNumber flatType areaInSqFt rent securityDeposit")
      .populate("building", "buildingName buildingAddress buildingCity buildingState buildingPinCode")
      .populate("owner", "_id fullName phone email")
      .populate("manager", "_id fullName phone email")
      .sort({ createdAt: -1 })
      .lean();

    // Fetch PG Check-Ins
    const pgCheckIns = await PgCheckIn.find({ tenant: targetTenantId })
      .populate("pgRoom", "roomNumber floorNo roomType bathroomType sharingCapacity baseRentPerBed")
      .populate("pgBed", "bedCode status")
      .populate("pgBuilding", "name description buildingAddress buildingCity buildingState buildingPinCode caretaker")
      .sort({ createdAt: -1 })
      .lean();

    const formattedRent = rentAssignments.map(a => {
      const isCurrent = ["Active", "Upcoming", "Pending Acceptance"].includes(a.status);
      const rawStart = a.conditions?.moveInDate || a.leaseStart || a.createdAt;
      const rawEnd = a.conditions?.moveOutDate || a.leaseEnd || a.updatedAt;

      return {
        id: a._id,
        systemType: "Rent",
        status: a.status,
        isCurrent,
        startDate: toIST(rawStart),
        endDate: isCurrent ? "Present" : toIST(rawEnd),
        flat: a.flat ? {
          flatId: a.flat._id,
          flatNumber: a.flat.flatNumber
        } : null,
        building: a.building ? {
          buildingId: a.building._id,
          buildingName: a.building.buildingName
        } : null,
        owner: a.owner ? {
          ownerId: a.owner._id,
          fullName: a.owner.fullName
        } : null,
        manager: a.manager ? {
          managerId: a.manager._id,
          fullName: a.manager.fullName
        } : null
      };
    });

    const formattedLease = leaseAgreements.map(l => {
      const isCurrent = ["Active", "Pending Acceptance"].includes(l.status);
      const rawStart = l.leaseStartDate || l.createdAt;
      const rawEnd = l.leaseEndDate || l.updatedAt;

      return {
        id: l._id,
        systemType: "Lease",
        status: l.status,
        isCurrent,
        startDate: toIST(rawStart),
        endDate: isCurrent ? "Present" : toIST(rawEnd),
        flat: l.flat ? {
          flatId: l.flat._id,
          flatNumber: l.flat.flatNumber
        } : null,
        building: l.building ? {
          buildingId: l.building._id,
          buildingName: l.building.buildingName
        } : null,
        owner: l.owner ? {
          ownerId: l.owner._id,
          fullName: l.owner.fullName
        } : null,
        manager: l.manager ? {
          managerId: l.manager._id,
          fullName: l.manager.fullName
        } : null
      };
    });

    const formattedPg = pgCheckIns.map(p => {
      const isCurrent = p.status === "Active";
      const rawStart = p.checkInDate || p.createdAt;
      const rawEnd = p.expectedCheckOutDate || p.updatedAt;

      return {
        id: p._id,
        systemType: "PG",
        status: p.status,
        isCurrent,
        startDate: toIST(rawStart),
        endDate: isCurrent ? "Present" : toIST(rawEnd),
        building: p.pgBuilding ? {
          buildingId: p.pgBuilding._id,
          buildingName: p.pgBuilding.name
        } : null,
        room: p.pgRoom ? {
          roomId: p.pgRoom._id,
          roomNumber: p.pgRoom.roomNumber
        } : null,
        bed: p.pgBed ? {
          bedId: p.pgBed._id,
          bedCode: p.pgBed.bedCode
        } : null
      };
    });

    const allAssigned = [...formattedRent, ...formattedLease, ...formattedPg];
    const currentAssigned = allAssigned.filter(item => item.isCurrent);
    const previousAssigned = allAssigned.filter(item => !item.isCurrent);

    return res.status(200).json(
      ApiResponse.success(
        {
          tenantId: targetTenantId,
          summary: {
            totalCount: allAssigned.length,
            currentCount: currentAssigned.length,
            previousCount: previousAssigned.length
          },
          currentAssigned,
          previousAssigned
        },
        "Assigned properties (Rent, Lease, PG) fetched successfully"
      )
    );
  } catch (error) {
    console.error("❌ getTenantAssignedProperties error:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch assigned properties", error.message));
  }
});

/**
 * 💰 Fetch Payment History for a Specific Assigned Flat / Bed / Lease by targetId
 */
const getTenantPaymentHistoryByTargetId = asyncHandler(async (req, res) => {
  try {
    const { id } = req.params;
    const { year: yearQuery, month: monthQuery } = req.query;

    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      return res
        .status(400)
        .json(ApiResponse.error("Valid target ID (Assignment ID, PG Check-In ID, or Lease Agreement ID) is required"));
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

      return processAndSendTenantPaymentHistory(res, {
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

      return processAndSendTenantPaymentHistory(res, {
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

      return processAndSendTenantPaymentHistory(res, {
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
    console.error("❌ getTenantPaymentHistoryByTargetId error:", error);
    return res
      .status(500)
      .json(ApiResponse.error("Failed to fetch payment history", error.message));
  }
});

const processAndSendTenantPaymentHistory = (res, { systemType, targetId, tenant, flat, building, allPayments, yearQuery, monthQuery, toIST }) => {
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
      // 1. Check numeric match (e.g. 8 or "08")
      if (!isNaN(queryNum) && queryNum >= 1 && queryNum <= 12) {
        if (p.monthNumber === queryNum) return true;
      }

      // 2. Check full name match ("august")
      if (p.month.toLowerCase() === queryStr) return true;

      // 3. Check short name match ("aug")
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



export const tenantAuthController = {
  // tenantLogin,
  tenantRegister,
  tenantProfile,
  tenantEditProfile,
  tenantDeleteProfile,
  sendMessageToOwnerAndManager,
  getTenantCurrentFlat,
  getTenantAssignedProperties,
  getTenantPaymentHistoryByTargetId,
};
