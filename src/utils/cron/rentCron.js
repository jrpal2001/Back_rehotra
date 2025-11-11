import cron from "node-cron";
import { generateRentForTenantsDueToday } from "../../services/rent.service.js";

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
}
