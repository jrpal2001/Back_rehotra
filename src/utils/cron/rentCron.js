import cron from "node-cron";
import moment from "moment-timezone";
import { generateRentForTenantsDueToday } from "../../services/rent.service.js";
import { notifyPendingRentReminder } from "../../services/notification.service.js";
import Rent from "../../models/rent.model.js";
import FlatModel from "../../models/Flat.model.js";

/**
 * 🗓️ Daily Cron Job for Rent Generation
 * Runs every day at 00:15 AM IST
 * Checks which tenants have their rentStartDate day matching today
 * Generates rent only for those tenants whose cycle renews today
 */
export function startRentCron() {
  // Daily cron at 00:15 AM IST - checks tenants whose rent cycle renews today
  cron.schedule("15 0 * * *", async () => {
    try {
      const today = new Date();
      console.log(`⏰ [Cron] Daily rent generation check started at ${today.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })}`);

      const results = await generateRentForTenantsDueToday(today);

      const successful = results.filter(r => r.status === "generated");
      const failed = results.filter(r => r.status === "failed");

      if (successful.length > 0) {
        console.log(`✅ [Cron] Rent generated for ${successful.length} tenant(s):`, successful);
      }

      if (failed.length > 0) {
        console.error(`❌ [Cron] Failed to generate rent for ${failed.length} tenant(s):`, failed);
      }

      if (successful.length === 0 && failed.length === 0) {
        console.log("ℹ️  [Cron] No tenants due for rent generation today");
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
          // Get flat details for flat number
          const flat = await FlatModel.findById(rent.flat).select("flatNumber").lean();
          const flatNumber = flat?.flatNumber || "Unknown";

          // Send notification to owner, manager, and tenant
          await notifyPendingRentReminder(
            rent.owner,
            rent.manager,
            rent.tenant?._id,
            flatNumber,
            2 // days until due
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
  // 📢 Scheduled Admin Messages - Every 5 minutes
  // Checks for messages scheduled to be sent now
  // ============================================
  cron.schedule("*/5 * * * *", async () => {
    try {
      const { processScheduledMessages } = await import("../../services/adminMessage.service.js");
      await processScheduledMessages();
    } catch (err) {
      console.error("❌ [Cron] Scheduled messages cron failed:", err);
    }
  }, { timezone: "Asia/Kolkata" });

  console.log("🕒 Scheduled messages cron scheduled (runs every 5 minutes)");
}
