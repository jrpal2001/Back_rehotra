import mongoose from "mongoose";
import dotenv from "dotenv";
import MaintenancePayment from "../lease/LeasePayment.model.js";
import LeaseAgreement from "../lease/LeaseAgreement.model.js";

dotenv.config();

const recalculateAllLeaseMaintenance = async () => {
  try {
    const mongoURI = "mongodb+srv://jyotiranjanpalsipu_db_user:R2WzTFEVZU2Jm3WD@phase2rehotra.s6yxy0w.mongodb.net/?appName=Phase2Rehotra";
    const dbName = process.env.DB_NAME || "Rehotra";

    console.log(`📡 Connecting to DB: ${dbName}...`);
    await mongoose.connect(mongoURI, { dbName });
    console.log("✅ Connected to MongoDB");

    // Recalculate cascade function
    const cascadeMaintenancePayments = async (leaseAgreementId) => {
      const payments = await MaintenancePayment.find({
        leaseAgreement: leaseAgreementId
      }).sort({ installmentNumber: 1 });

      if (payments.length === 0) return;

      let currentCarryOver = 0;

      for (const payment of payments) {
        const oldPrev = payment.previousBalance || 0;
        payment.previousBalance = currentCarryOver;

        // Save will run the pre-save hook to recalculate totalPayable, remainingBalance, status
        await payment.save();

        const grossCharge =
          (payment.maintenanceAmount || 0) +
          (payment.lateFeeAmount || 0) +
          (payment.expensesTotal || 0) -
          (payment.discountAmount || 0);

        currentCarryOver = (payment.previousBalance || 0) + grossCharge - (payment.totalPaid || 0);
        console.log(`   [Lease ${leaseAgreementId}] Installment #${payment.installmentNumber}: previousBalance ${oldPrev} → ${payment.previousBalance}, next carryOver → ${currentCarryOver}`);
      }
    };

    // Find all leases
    const leases = await LeaseAgreement.find({});
    console.log(`🔍 Found ${leases.length} lease(s) to process.`);

    for (const lease of leases) {
      console.log(`\n⏳ Recalculating maintenance payments for lease: ${lease._id} (${lease.status})`);
      await cascadeMaintenancePayments(lease._id);
    }

    console.log("\n🚀 Recalculation Complete!");
    process.exit(0);
  } catch (error) {
    console.error("❌ Recalculation Failed:", error);
    process.exit(1);
  }
};

recalculateAllLeaseMaintenance();
