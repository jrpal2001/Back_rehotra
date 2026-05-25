import cron from "node-cron";
import moment from "moment-timezone";
import Assignment from "../../models/Assignment.model.js";
import { Tenant } from "../../models/users/Tenant.model.js";
import FlatModel from "../../models/Flat.model.js";
import BuildingModel from "../../models/Building.model.js";
import Rent from "../../models/rent.model.js";
import Settlement from "../../models/Settlement.model.js";
import {
  notifyAutoUnassign,
  notifyAgreementRenewal,
  notifySettlementUnassignReminder,
} from "../../services/notification.service.js";
import { settlementService } from "../../services/settlement.service.js";

/**
 * 🗓️ Assignment Cron Jobs
 * 1. Auto-Unassign at Lease End (for rejected/no reassignment)
 * 2. Apply Approved Condition Updates at effectiveDate
 */
export function startAssignmentCrons() {

  // ============================================
  // ⏰ Auto-Unassign at Lease End
  // Runs daily at 00:30 AM IST
  // Finds active "Fixed and Defined" assignments where leaseEnd has passed
  // AND there is no approved reassignment
  // ======================================  // cron.schedule("30 0 * * *", async () => {
  //   try {
  //     const now = moment().tz("Asia/Kolkata");
  //     console.log(`⏰ [Cron] Auto-unassign check started at ${now.format("YYYY-MM-DD HH:mm:ss")} IST`);
  //
  //     // Find active assignments where leaseEnd < today AND leaseType is "Fixed and Defined"
  //     // AND there is NO approved reassignment pending
  //     const expiredAssignments = await Assignment.find({
  //       status: "Active",
  //       "conditions.leaseType": "Fixed and Defined",
  //       leaseEnd: { $lt: now.clone().startOf("day").toDate() },
  //       $or: [
  //         { "pendingUpdates.type": { $ne: "Reassignment" } },
  //         { "pendingUpdates.status": { $ne: "Approved" } },
  //         { pendingUpdates: { $exists: false } },
  //         { "pendingUpdates.type": { $exists: false } },
  //       ],
  //     }).populate("tenant", "fullName").lean();
  //
  //     if (expiredAssignments.length === 0) {
  //       console.log("ℹ️  [Cron] No expired lease assignments to auto-unassign");
  //       return;
  //     }
  //
  //     console.log(`📋 [Cron] Found ${expiredAssignments.length} expired assignment(s) for auto-unassign`);
  //
  //     let successCount = 0;
  //     let failCount = 0;
  //
  //     for (const assignmentData of expiredAssignments) {
  //       try {
  //         const assignment = await Assignment.findById(assignmentData._id);
  //         if (!assignment || assignment.status !== "Active") continue;
  //
  //         const tenant = await Tenant.findById(assignment.tenant);
  //         const flat = await FlatModel.findById(assignment.flat);
  //         const building = flat ? await BuildingModel.findById(flat.building || assignment.building) : null;
  //
  //         // ==============================
  //         // 🧾 Auto-create Settlement
  //         // ==============================
  //         const securityDepositPaid = assignment.securityDeposit?.paidDeposit || 0;
  //
  //         let settlement = null;
  //         try {
  //           settlement = await Settlement.create({
  //             tenantId: assignment.tenant,
  //             flatId: assignment.flat,
  //             assignmentId: assignment._id,
  //             advanceAmount: securityDepositPaid,
  //             deductions: [],
  //             totalDeductions: 0,
  //             finalAmount: securityDepositPaid,
  //             status: "pending",
  //             createdBy: assignment.owner,  // system-created on behalf of owner
  //           });
  //           console.log(`🧾 [Cron] Auto-settlement created: ${settlement._id}`);
  //         } catch (settlementErr) {
  //           console.error(`⚠️ [Cron] Failed to create settlement for assignment ${assignment._id}:`, settlementErr.message);
  //         }
  //
  //         // ==============================
  //         // 🔄 Mark assignment as Completed
  //         // ==============================
  //         assignment.status = "Completed";
  //         assignment.conditions.moveOutDate = new Date();
  //         assignment.leaseEnd = new Date();
  //         await assignment.save();
  //
  //         // ==============================
  //         // 🔓 Release the flat
  //         // ==============================
  //         if (flat) {
  //           // Check if there are other active tenants in this flat
  //           const otherActiveAssignments = await Assignment.countDocuments({
  //             flat: flat._id,
  //             _id: { $ne: assignment._id },
  //             status: "Active",
  //           });
  //
  //           if (otherActiveAssignments === 0) {
  //             flat.isAvailable = true;
  //             flat.hasVacancy = true;
  //             flat.tenant = null;
  //           }
  //
  //           // Add to previousTenants
  //           flat.previousTenants.push({
  //             tenant: assignment.tenant,
  //             moveInDate: assignment.conditions?.moveInDate || assignment.leaseStart,
  //             moveOutDate: new Date(),
  //             rentAmount: assignment.rentAmount,
  //             addedAt: new Date(),
  //           });
  //           await flat.save();
  //         }
  //
  //         // ==============================
  //         // 🔄 Reset tenant deprecated fields
  //         // ==============================
  //         if (tenant) {
  //           tenant.isActiveTenant = false;
  //           tenant.rentStatus = null;
  //           tenant.flat = null;
  //           tenant.building = null;
  //           tenant.manager = null;
  //           tenant.totalMembers = 0;
  //           tenant.parking = {};
  //           tenant.conditions = {};
  //           tenant.rentAmount = 0;
  //           tenant.leaseStart = null;
  //           tenant.leaseEnd = null;
  //           tenant.tenantType = null;
  //           await tenant.save();
  //         }
  //
  //         // Cancel active rent records
  //         await Rent.updateMany(
  //           { assignment: assignment._id, paymentStatus: { $in: ["Pending", "Partially Paid"] } },
  //           { $set: { paymentStatus: "Cancelled", status: "Cancelled" } }
  //         );
  //
  //         // Update building stats
  //         if (building && typeof building.updateFlatStats === "function") {
  //           await building.updateFlatStats();
  //         }
  //
  //         // ==============================
  //         // 📱 Notify both parties
  //         // ==============================
  //         try {
  //           await notifyAutoUnassign(
  //             assignment.owner,
  //             assignment.manager,
  //             assignment.tenant,
  //             {
  //               tenantName: assignmentData.tenant?.fullName || "Tenant",
  //               flatNumber: flat?.flatNumber || "",
  //               buildingName: building?.buildingName || "",
  //             }
  //           );
  //         } catch (notifyErr) {
  //           console.error(`⚠️ [Cron] Notification failed for assignment ${assignment._id}:`, notifyErr.message);
  //         }
  //
  //         successCount++;
  //         console.log(`✅ [Cron] Auto-unassigned tenant from assignment ${assignment._id}`);
  //       } catch (itemErr) {
  //         failCount++;
  //         console.error(`❌ [Cron] Failed to auto-unassign assignment ${assignmentData._id}:`, itemErr.message);
  //       }
  //     }
  //
  //     console.log(`📊 [Cron] Auto-unassign summary: ${successCount} completed, ${failCount} failed`);
  //   } catch (err) {
  //     console.error("❌ [Cron] Auto-unassign cron failed:", err);
  //   }
  // }, { timezone: "Asia/Kolkata" });
  //
  // console.log("🕒 Auto-unassign cron scheduled (runs at 00:30 AM IST daily)");

  // ============================================
  // ⏰ Lease Expiration Reminders
  // Runs daily at 06:00 AM IST
  // 1. Renewal Reminders: 60, 30, 15 days (to All)
  // 2. Settlement & Unassign Reminders: 7, 3, 1 days (to Owner/Manager)
  // ============================================
  cron.schedule("0 6 * * *", async () => {
    try {
      const now = moment().tz("Asia/Kolkata").startOf("day");
      console.log(`⏰ [Cron] Lease expiration reminders check started at ${now.format("YYYY-MM-DD HH:mm:ss")} IST`);

      // Find active assignments with fixed lease and leaseEnd coming up
      const expiringAssignments = await Assignment.find({
        status: "Active",
        "conditions.leaseType": "Fixed and Defined",
        leaseEnd: { $exists: true, $ne: null }
      }).populate("tenant", "fullName").lean();

      if (expiringAssignments.length === 0) {
        console.log("ℹ️  [Cron] No active assignments for lease expiry checks");
        return;
      }

      for (const assignmentData of expiringAssignments) {
        try {
          const leaseEnd = moment(assignmentData.leaseEnd).tz("Asia/Kolkata").startOf("day");
          const daysRemaining = leaseEnd.diff(now, "days");

          // Only process future expiries (or today)
          if (daysRemaining < 0) continue;

          // Common details for notifications
          const flat = await FlatModel.findById(assignmentData.flat).populate("building", "buildingName").lean();
          const details = {
            tenantName: assignmentData.tenant?.fullName || "Tenant",
            buildingName: flat?.building?.buildingName || "",
            flatNumber: flat?.flatNumber || "",
            renewalDate: leaseEnd.format("DD MMM YYYY"),
            daysRemaining: daysRemaining
          };

          // --- 🗓️ TYPE 1: Renewal Reminders (60, 30, 15 days) ---
          if ([60, 30, 15].includes(daysRemaining)) {
            await notifyAgreementRenewal(
              assignmentData.owner,
              assignmentData.manager,
              assignmentData.tenant?._id,
              details
            );
            console.log(`✅ [Cron] Sent ${daysRemaining}-day renewal reminder for Flat ${details.flatNumber}`);
          }

          // --- 🧾 TYPE 2: Settlement/Unassign Reminders (7, 3, 1 days) ---
          if ([7, 3, 1].includes(daysRemaining)) {
            // A. Check if there's an approved renewal (skip reminder if yes)
            const hasApprovedRenewal =
              assignmentData.pendingUpdates?.type === "Reassignment" &&
              assignmentData.pendingUpdates?.status === "Approved";

            if (hasApprovedRenewal) {
              console.log(`ℹ️  [Cron] Skipping settlement reminder for Flat ${details.flatNumber} (Renewal approved)`);
              continue;
            }

            // B. Check if a settlement is already created (skip if yes)
            const existingSettlement = await Settlement.findOne({
              assignmentId: assignmentData._id
            }).lean();

            if (existingSettlement) {
              console.log(`ℹ️  [Cron] Skipping settlement reminder for Flat ${details.flatNumber} (Settlement already exists)`);
              continue;
            }

            // C. Send reminder to Owner/Manager
            await notifySettlementUnassignReminder(
              assignmentData.owner,
              assignmentData.manager,
              details
            );
            console.log(`✅ [Cron] Sent ${daysRemaining}-day settlement reminder for Flat ${details.flatNumber}`);
          }

        } catch (itemErr) {
          console.error(`❌ [Cron] Failed to process lease reminders for assignment ${assignmentData._id}:`, itemErr.message);
        }
      }
    } catch (err) {
      console.error("❌ [Cron] Lease expiration reminders cron failed:", err);
    }
  }, { timezone: "Asia/Kolkata" });

  console.log("🕒 Lease expiration reminders cron scheduled (runs at 06:00 AM IST daily)");

  // ============================================
  // 📝 Apply Approved Condition Updates at effectiveDate
  // Runs daily at 00:45 AM IST
  // Scans for assignments with pendingUpdates.status === "Approved"
  // where effectiveDate <= today
  // ============================================
  cron.schedule("45 0 * * *", async () => {
    try {
      const now = moment().tz("Asia/Kolkata");
      console.log(`⏰ [Cron] Condition effective date check started at ${now.format("YYYY-MM-DD HH:mm:ss")} IST`);

      const assignmentsToApply = await Assignment.find({
        status: "Active",
        "pendingUpdates.type": { $in: ["ConditionUpdate", "Reassignment"] },
        "pendingUpdates.status": "Approved",
        "pendingUpdates.effectiveDate": { $lte: now.clone().endOf("day").toDate() },
      });

      if (assignmentsToApply.length === 0) {
        console.log("ℹ️  [Cron] No approved condition updates to apply today");
        return;
      }

      console.log(`📋 [Cron] Found ${assignmentsToApply.length} approved condition update(s) to apply`);

      let successCount = 0;
      let failCount = 0;

      for (const assignment of assignmentsToApply) {
        try {
          const pu = assignment.pendingUpdates;

          // Apply proposed rent amount
          if (pu.proposedRentAmount !== undefined && pu.proposedRentAmount !== assignment.rentAmount) {
            // Log rent change
            assignment.rentIncreaseHistory.push({
              previousRent: assignment.rentAmount,
              newRent: pu.proposedRentAmount,
              increaseType: "Flat",
              increaseValue: pu.proposedRentAmount - assignment.rentAmount,
              increasedOn: new Date(),
            });
            assignment.rentAmount = pu.proposedRentAmount;

            // Also update flat's master rent
            const flat = await FlatModel.findById(assignment.flat);
            if (flat) {
              flat.rent = pu.proposedRentAmount;
              await flat.save();
            }

            console.log(`📈 [Cron] Rent updated: ₹${assignment.rentIncreaseHistory[assignment.rentIncreaseHistory.length - 1].previousRent} → ₹${pu.proposedRentAmount}`);
          }

          // Apply proposed lease end (if different)
          if (pu.proposedLeaseEnd) {
            assignment.leaseEnd = pu.proposedLeaseEnd;
          }

          // Apply proposed conditions
          const pc = pu.proposedConditions;
          if (pc && Object.keys(pc).length > 0) {
            for (const key of Object.keys(pc)) {
              if (pc[key] !== undefined && pc[key] !== null) {
                assignment.conditions[key] = pc[key];
              }
            }
            assignment.conditions.lastIncreaseDate = new Date();
          }

          // Apply proposed parking
          if (pu.proposedParking) {
            assignment.parking = {
              car: pu.proposedParking.car !== undefined ? pu.proposedParking.car : assignment.parking?.car || null,
              bike: pu.proposedParking.bike !== undefined ? pu.proposedParking.bike : assignment.parking?.bike || null,
              auto: pu.proposedParking.auto !== undefined ? pu.proposedParking.auto : assignment.parking?.auto || null,
            };
          }

          // Apply proposed stay info (totalMembers, petsAllowed, foodPreference)
          if (pu.proposedStayInfo) {
            if (pu.proposedStayInfo.totalMembers !== undefined) assignment.totalMembers = pu.proposedStayInfo.totalMembers;
            if (pu.proposedStayInfo.petsAllowed !== undefined) assignment.petsAllowed = pu.proposedStayInfo.petsAllowed;
            if (pu.proposedStayInfo.foodPreference !== undefined) assignment.foodPreference = pu.proposedStayInfo.foodPreference;
          }

          // Clear pending updates
          assignment.pendingUpdates = undefined;
          assignment.markModified("pendingUpdates");
          await assignment.save();

          // Also update tenant deprecated fields for backward compat
          const tenant = await Tenant.findById(assignment.tenant);
          if (tenant && tenant.isActiveTenant) {
            tenant.rentAmount = assignment.rentAmount;
            tenant.leaseEnd = assignment.leaseEnd;
            tenant.parking = assignment.parking;
            tenant.totalMembers = assignment.totalMembers;
            tenant.petsAllowed = assignment.petsAllowed;
            tenant.foodPreference = assignment.foodPreference;
            if (assignment.conditions) {
              tenant.conditions = { ...assignment.conditions };
            }
            await tenant.save();
          }

          successCount++;
          console.log(`✅ [Cron] Condition update applied for assignment ${assignment._id}`);
        } catch (itemErr) {
          failCount++;
          console.error(`❌ [Cron] Failed to apply condition update for assignment ${assignment._id}:`, itemErr.message);
        }
      }

      console.log(`📊 [Cron] Condition update summary: ${successCount} applied, ${failCount} failed`);
    } catch (err) {
      console.error("❌ [Cron] Condition effective date cron failed:", err);
    }
  }, { timezone: "Asia/Kolkata" });

  console.log("🕒 Condition effective date cron scheduled (runs at 00:45 AM IST daily)");

  // ============================================
  // 🧾 Settlement admin-deadline auto-accept
  // Runs every 3 hour (IST)
  // Auto-accepts admin_sent_to_tenant settlements after deadline.   "*/3 * * * *".   "0 */3 * * *"
  // ============================================
  cron.schedule("0 */3 * * *", async () => {
    try {
      const summary = await settlementService.autoAcceptExpiredSettlements();
      if (summary.total > 0) {
        console.log(
          `🧾 [Cron] Settlement auto-accept summary: ${summary.acceptedCount} accepted, ${summary.failedCount} failed (from ${summary.total})`
        );
      }
    } catch (err) {
      console.error("❌ [Cron] Settlement auto-accept cron failed:", err);
    }
  }, { timezone: "Asia/Kolkata" });

  console.log("🕒 Settlement auto-accept cron scheduled (runs every 3 hour IST)");

  // ============================================
  // 💸 Late Fee Accumulation Job
  // Runs daily at 03:30 AM IST
  // Scans for Active, Overdue rent records and applies late fees based on Assignment conditions
  // ============================================
  // cron.schedule("30 3 * * *", async () => {
    cron.schedule("*/2 * * * *", async () => {
    try {
      const now = moment().tz("Asia/Kolkata");
      const endOfDay = now.clone().endOf("day").toDate();
      console.log(`⏰ [Cron] Late fee accumulation check started at ${now.format("YYYY-MM-DD HH:mm:ss")} IST`);

      // 🚀 OPTIMIZATION 1: Filter ONLY the overdue rents where nextLateFeeDate is either null or <= today
      const overdueRents = await Rent.find({
        status: "Active",
        paymentStatus: "Overdue",
        $or: [
          { nextLateFeeDate: { $lte: endOfDay } },
          { nextLateFeeDate: null }
        ]
      })
      .select("rentDueDate baseRent previousBalance maintenanceCharges expenses discountAmount lateFeeAmount totalPayable totalPaid nextLateFeeDate assignment")
      .populate({
        path: "assignment",
        select: "conditions",
      })
      .lean(); // 🚀 OPTIMIZATION 2: Lean query drops Mongoose overhead to avoid blocking event loop

      if (overdueRents.length === 0) {
        console.log("ℹ️  [Cron] No overdue rents to process for late fees");
        return;
      }

      console.log(`📋 [Cron] Evaluating ${overdueRents.length} overdue rent(s) for late fees`);

      const bulkOps = [];
      let successCount = 0;
      let initCount = 0;

      for (const rent of overdueRents) {
        // If no assignment or late fee isn't enabled, skip
        const lateFeeSettings = rent.assignment?.conditions?.lateFee;
        if (!lateFeeSettings || !lateFeeSettings.enabled) {
          continue;
        }

        const { frequency, type, value } = lateFeeSettings;
        if (!value || value <= 0) continue; // no fee to apply

        // Calculate the target interval date
        let targetDate = rent.nextLateFeeDate;

        // If nextLateFeeDate is null, evaluate its first scheduling interval
        if (!targetDate) {
          const baseDate = moment(rent.rentDueDate).tz("Asia/Kolkata");
          if (frequency === "Daily") baseDate.add(1, "days");
          else if (frequency === "Weekly") baseDate.add(7, "days");
          else if (frequency === "Monthly") baseDate.add(1, "days"); // Hit exactly 1 day after due date for Monthly
          else baseDate.add(7, "days"); // safety fallback

          targetDate = baseDate.toDate();
        }

        // Check if it's time to apply the fee
        const targetMoment = moment(targetDate).tz("Asia/Kolkata").endOf("day");
        
        if (now.isSameOrAfter(targetMoment, "day")) {
          // 💰 Calculate the fee
          let feeAmount = 0;
          if (type === "Flat") {
            feeAmount = value;
          } else if (type === "Percent") {
            // As confirmed by user: % applies to fixed baseRent only
            feeAmount = (rent.baseRent * value) / 100;
          }

          if (feeAmount <= 0) continue;

          const newLateFeeAmount = (rent.lateFeeAmount || 0) + feeAmount;

          // 🧠 PRE-SAVE EQUIVALENT CALCULATION
          // Since we are using bulkWrite (which skips Mongoose hooks), we must manually mimic the pre('save') calc
          const totalPayable = Math.max(
            0,
            (rent.baseRent || 0) +
            (rent.previousBalance || 0) +
            (rent.maintenanceCharges || 0) +
            (rent.expenses || 0) +
            newLateFeeAmount -
            (rent.discountAmount || 0)
          );
          const remainingBalance = Math.max(0, totalPayable - (rent.totalPaid || 0));

          // Advance the next target date
          const newTarget = moment(targetDate).tz("Asia/Kolkata");
          if (frequency === "Daily") newTarget.add(1, "days");
          else if (frequency === "Weekly") newTarget.add(7, "days");
          else if (frequency === "Monthly") newTarget.add(1, "months");

          // Add to Bulk Operations array
          bulkOps.push({
            updateOne: {
               filter: { _id: rent._id },
               update: {
                 $set: {
                   lateFeeAmount: newLateFeeAmount,
                   nextLateFeeDate: newTarget.toDate(),
                   totalPayable: totalPayable,
                   remainingBalance: remainingBalance
                 }
               }
            }
          });
          successCount++;
        } else if (!rent.nextLateFeeDate) {
          // It's the first time processing, but the targetDate is in the future.
          // Save the targetDate so the query doesn't continually fetch this rent as 'null'
          bulkOps.push({
             updateOne: {
               filter: { _id: rent._id },
               update: {
                 $set: { nextLateFeeDate: targetDate }
               }
             }
          });
          initCount++;
        }
      }

      // 🚀 OPTIMIZATION 3: Perform 1 single network request per batch via BulkWrite
      if (bulkOps.length > 0) {
        const BATCH_SIZE = 500;
        for (let i = 0; i < bulkOps.length; i += BATCH_SIZE) {
           const batch = bulkOps.slice(i, i + BATCH_SIZE);
           await Rent.bulkWrite(batch);
        }
      }

      console.log(`📊 [Cron] Late fee accumulation summary: ${successCount} late fees applied, ${initCount} schedules initialized`);
    } catch (err) {
      console.error("❌ [Cron] Late fee accumulation cron failed:", err);
    }
  }, { timezone: "Asia/Kolkata" });

  console.log("🕒 Late fee accumulation cron scheduled (runs at 03:30 AM IST daily)");
}
