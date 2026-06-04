import cron from "node-cron";
import moment from "moment-timezone";
import pgBillingService from "../../pg/services/pgBilling.service.js";

/**
 * 🗓️ Daily Cron Job for PG Billing Generation
 * Runs every day at 00:30 AM IST
 */
export function startPgCron() {
  cron.schedule("30 0 * * *", async () => {
    try {
      const nowIST = moment().tz("Asia/Kolkata");
      console.log(`⏰ [Cron] Daily PG bill generation check started at ${nowIST.format("YYYY-MM-DD HH:mm:ss")} IST`);

      const result = await pgBillingService.generateCycleBills();

      console.log(`✅ [Cron] PG billing run completed. Generated ${result.count} bill(s).`);
    } catch (err) {
      console.error("❌ [Cron] Daily PG bill generation failed:", err);
    }
  }, { timezone: "Asia/Kolkata" });

  console.log("🕒 Daily PG bill cron job scheduled (runs at 00:30 AM IST every day)");
}
