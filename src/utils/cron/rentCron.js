import cron from "node-cron";
import moment from "moment-timezone";
import { getAssignmentsDueForRentToday } from "../../services/rent.service.js";
import { ensureCurrentRent } from "../../controllers/rent.controller.js";
import {
  notifyPendingRentReminder,
  notifyUpcomingMonthRent,
  notifyAgreementRenewal,
} from "../../services/notification.service.js";
import Rent from "../../models/rent.model.js";
import FlatModel from "../../models/Flat.model.js";
import { Tenant } from "../../models/users/Tenant.model.js";

/**
 * 🗓️ Daily Cron Job for Rent Generation
 * Runs every day at 00:15 AM IST
 * Uses ensureCurrentRent so new period is created with full rent-increase logic (same as getCurrentRent).
 * Dashboard (getDashboardAllFlats) then shows the new period without needing a manual getCurrentRent call.
 */
export function startRentCron() {
  // Daily cron at 00:15 AM IST - ensure current rent exists for tenants whose cycle renews today (IST)
  cron.schedule("15 0 * * *", async () => {
    try {
      const nowIST = moment().tz("Asia/Kolkata");
      const today = nowIST.toDate();
      console.log(`⏰ [Cron] Daily rent generation check started at ${nowIST.format("YYYY-MM-DD HH:mm:ss")} IST`);

      const dues = await getAssignmentsDueForRentToday(today);

      if (dues.length === 0) {
        console.log("ℹ️  [Cron] No assignments due for rent generation today");
        return;
      }

      const successful = [];
      const failed = [];

      for (const { tenantId, assignmentId } of dues) {
        try {
          await ensureCurrentRent(tenantId, today, assignmentId);
          successful.push({ tenantId, assignmentId, status: "generated" });
        } catch (e) {
          failed.push({ tenantId, assignmentId, error: e.message, status: "failed" });
          console.error(`❌ [Cron] ensureCurrentRent failed for assignment ${assignmentId}:`, e.message);
        }
      }

      if (successful.length > 0) {
        console.log(`✅ [Cron] Rent ensured for ${successful.length} tenant(s):`, successful);
      }
      if (failed.length > 0) {
        console.error(`❌ [Cron] Failed for ${failed.length} tenant(s):`, failed);
      }
    } catch (err) {
      console.error("❌ [Cron] Daily rent generation failed:", err);
    }
  }, { timezone: "Asia/Kolkata" });

  console.log("🕒 Daily rent cron job scheduled (runs at 00:15 AM IST every day)");

  // ============================================
  // 📱 Pending Rent Reminder - 2 days before due
  // Runs daily at 9:00 AM IST
  // ============================================
  cron.schedule("0 9 * * *", async () => {
    try {
      const now = moment().tz("Asia/Kolkata");
      console.log(`⏰ [Cron] Pending rent reminder check started at ${now.format("YYYY-MM-DD HH:mm:ss")}`);

      // Find rent records due in exactly 2 days
      const twoDaysFromNow = now.clone().add(2, "days").startOf("day");
      const twoDaysFromNowEnd = twoDaysFromNow.clone().endOf("day");

      const rentsDueSoon = await Rent.find({
        rentDueDate: {
          $gte: twoDaysFromNow.toDate(),
          $lte: twoDaysFromNowEnd.toDate(),
        },
        paymentStatus: { $in: ["Pending", "Partially Paid"] },
      })
        .populate("tenant", "fullName")
        .lean();

      if (rentsDueSoon.length === 0) {
        console.log("ℹ️  [Cron] No rents due in 2 days");
        return;
      }

      console.log(`📋 [Cron] Found ${rentsDueSoon.length} rent(s) due in 2 days`);

      let successCount = 0;
      let failCount = 0;

      for (const rent of rentsDueSoon) {
        try {
          // Get flat and building details
          const flat = await FlatModel.findById(rent.flat)
            .populate("building", "buildingName")
            .select("flatNumber floorLabel building")
            .lean();
          const flatNumber = flat?.flatNumber || "Unknown";
          const dueDate = moment(rent.rentDueDate).format("DD MMM YYYY");

          // Send notification to owner, manager, and tenant
          await notifyPendingRentReminder(
            rent.owner,
            rent.manager,
            rent.tenant?._id,
            {
              tenantName: rent.tenant?.fullName || "Tenant",
              buildingName: flat?.building?.buildingName || "",
              floorLabel: flat?.floorLabel || "",
              flatNumber: flatNumber,
              daysUntilDue: 2,
              dueDate: dueDate,
            }
          );

          successCount++;
          console.log(`✅ [Cron] Reminder sent for Flat ${flatNumber}`);
        } catch (notifyErr) {
          failCount++;
          console.error(`❌ [Cron] Failed to send reminder for rent ${rent._id}:`, notifyErr.message);
        }
      }

      console.log(`📊 [Cron] Rent reminder summary: ${successCount} sent, ${failCount} failed`);
    } catch (err) {
      console.error("❌ [Cron] Pending rent reminder cron failed:", err);
    }
  }, { timezone: "Asia/Kolkata" });

  console.log("🕒 Pending rent reminder cron scheduled (runs at 9:00 AM IST every day)");

  // ============================================
  // 📝 Agreement Renewal Reminder - 30 days before leaseEnd
  // Runs daily at 10:00 AM IST
  // ℹ️ Commented out as this is now handled by leaseExpirationReminders in assignmentCron.js
  // ============================================
  /*
  cron.schedule("0 10 * * *", async () => {
    try {
      const now = moment().tz("Asia/Kolkata");
      console.log(`⏰ [Cron] Agreement renewal reminder check started at ${now.format("YYYY-MM-DD HH:mm:ss")}`);

      // Find tenants whose lease ends in exactly 30 days
      const thirtyDaysFromNow = now.clone().add(30, "days").startOf("day");
      const thirtyDaysFromNowEnd = thirtyDaysFromNow.clone().endOf("day");

      const tenantsWithExpiringLease = await Tenant.find({
        isActiveTenant: true,
        leaseEnd: {
          $gte: thirtyDaysFromNow.toDate(),
          $lte: thirtyDaysFromNowEnd.toDate(),
        },
      })
        .populate({
          path: "flat",
          select: "flatNumber floorLabel",
          populate: { path: "building", select: "buildingName" }
        })
        .populate("owner", "_id")
        .populate("manager", "_id")
        .lean();

      if (tenantsWithExpiringLease.length === 0) {
        console.log("ℹ️  [Cron] No lease agreements expiring in 30 days");
        return;
      }

      console.log(`📋 [Cron] Found ${tenantsWithExpiringLease.length} lease(s) expiring in 30 days`);

      let successCount = 0;
      let failCount = 0;

      for (const tenant of tenantsWithExpiringLease) {
        try {
          const flatNumber = tenant.flat?.flatNumber || "Unknown";
          const renewalDate = moment(tenant.leaseEnd).format("DD MMM YYYY");

          await notifyAgreementRenewal(
            tenant.owner?._id,
            tenant.manager?._id,
            tenant._id,
            {
              tenantName: tenant.fullName || "Tenant",
              buildingName: tenant.flat?.building?.buildingName || "",
              floorLabel: tenant.flat?.floorLabel || "",
              flatNumber: flatNumber,
              renewalDate: renewalDate,
            }
          );

          successCount++;
          console.log(`✅ [Cron] Agreement renewal reminder sent for Flat ${flatNumber}`);
        } catch (notifyErr) {
          failCount++;
          console.error(`❌ [Cron] Failed to send renewal reminder for tenant ${tenant._id}:`, notifyErr.message);
        }
      }

      console.log(`📊 [Cron] Agreement renewal summary: ${successCount} sent, ${failCount} failed`);
    } catch (err) {
      console.error("❌ [Cron] Agreement renewal reminder cron failed:", err);
    }
  }, { timezone: "Asia/Kolkata" });

  console.log("🕒 Agreement renewal reminder cron scheduled (runs at 10:00 AM IST every day)");
  */

  // ============================================
  // 📅 Upcoming Rent Reminder - 5 days before rent due
  // Runs daily at 9:30 AM IST
  // Checks Rent records where rentDueDate is 5 days from now
  // ============================================
  cron.schedule("30 9 * * *", async () => {
    try {
      const now = moment().tz("Asia/Kolkata");
      console.log(`⏰ [Cron] Upcoming rent reminder check started at ${now.format("YYYY-MM-DD HH:mm:ss")}`);

      // Find rent records due in exactly 5 days
      const fiveDaysFromNow = now.clone().add(5, "days").startOf("day");
      const fiveDaysFromNowEnd = fiveDaysFromNow.clone().endOf("day");

      const rentsDueSoon = await Rent.find({
        rentDueDate: {
          $gte: fiveDaysFromNow.toDate(),
          $lte: fiveDaysFromNowEnd.toDate(),
        },
        paymentStatus: { $in: ["Pending", "Partially Paid"] },
      })
        .populate("tenant", "fullName _id")
        .populate("flat", "flatNumber")
        .populate("owner", "_id")
        .populate("manager", "_id")
        .lean();

      if (rentsDueSoon.length === 0) {
        console.log("ℹ️  [Cron] No rents due in 5 days");
        return;
      }

      console.log(`📋 [Cron] Found ${rentsDueSoon.length} rent(s) due in 5 days`);

      let successCount = 0;
      let failCount = 0;

      for (const rent of rentsDueSoon) {
        try {
          const flatNumber = rent.flat?.flatNumber || "Unknown";
          const dueMonth = moment(rent.rentDueDate).format("MMMM YYYY");

          await notifyUpcomingMonthRent(
            rent.owner?._id,
            rent.manager?._id,
            rent.tenant?._id,
            {
              tenantName: rent.tenant?.fullName || "Tenant",
              buildingName: rent.flat?.building?.buildingName || "",
              floorLabel: rent.flat?.floorLabel || "",
              flatNumber: flatNumber,
              dueMonth: dueMonth,
              rentAmount: rent.totalPayable || 0,
            }
          );

          successCount++;
          console.log(`✅ [Cron] Upcoming rent reminder sent for Flat ${flatNumber}`);
        } catch (notifyErr) {
          failCount++;
          console.error(`❌ [Cron] Failed to send upcoming rent reminder for rent ${rent._id}:`, notifyErr.message);
        }
      }

      console.log(`📊 [Cron] Upcoming rent reminder summary: ${successCount} sent, ${failCount} failed`);
    } catch (err) {
      console.error("❌ [Cron] Upcoming rent reminder cron failed:", err);
    }
  }, { timezone: "Asia/Kolkata" });

  console.log("🕒 Upcoming rent reminder cron scheduled (runs at 9:30 AM IST daily, 5 days before due)");

  // ============================================
  // ⚠️ Auto-Update Overdue Status
  // Runs daily at midnight IST
  // Updates payment status to "Overdue" for rent records where due date has passed
  // ============================================
  cron.schedule("0 0 * * *", async () => {
    try {
      const now = moment().tz("Asia/Kolkata");
      console.log(`⏰ [Cron] Overdue status update check started at ${now.format("YYYY-MM-DD HH:mm:ss")}`);

      // Find and update all rent records where:
      // - Due date has fully passed (before start of today IST)
      // - Payment status is still Pending or Partially Paid
      // - Status is Active
      // ✅ FIX: Use startOf("day") so rents due TODAY are NOT marked overdue
      const overdueResult = await Rent.updateMany(
        {
          rentDueDate: { $lt: now.clone().startOf("day").toDate() },
          paymentStatus: { $in: ["Pending", "Partially Paid"] },
          status: "Active",
        },
        {
          $set: { paymentStatus: "Overdue" },
        }
      );

      if (overdueResult.modifiedCount > 0) {
        console.log(`⚠️  [Cron] Updated ${overdueResult.modifiedCount} rent record(s) to Overdue status`);
      } else {
        console.log("ℹ️  [Cron] No rent records needed overdue status update");
      }
    } catch (err) {
      console.error("❌ [Cron] Overdue status update cron failed:", err);
    }
  }, { timezone: "Asia/Kolkata" });

  console.log("🕒 Overdue status update cron scheduled (runs at midnight IST daily)");
}

