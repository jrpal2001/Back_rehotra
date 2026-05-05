/**
 * Migration Script: Populate reportMonth and reportYear on existing Rent records.
 * 
 * Run manually: node scripts/migrate-report-date.js
 */

import mongoose from "mongoose";
import dotenv from "dotenv";
import moment from "moment-timezone";

dotenv.config();

const MONGO_URI = process.env.MONGODB_URI_TEST || process.env.MONGODB_URI || process.env.MONGO_URI;

if (!MONGO_URI) {
  console.error("❌ No MONGODB_URI_TEST found in .env");
  process.exit(1);
}

function getReportPeriod(paymentMode, rentMonth, rentYear) {
  const validMonths = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
  ];
  let reportMonth = rentMonth;
  let reportYear = rentYear;

  if (paymentMode === "Postpaid") {
    const nextDate = moment()
      .month(validMonths.indexOf(rentMonth))
      .year(rentYear)
      .add(1, "months");
    reportMonth = nextDate.format("MMMM");
    reportYear = nextDate.year();
  }

  return { reportMonth, reportYear };
}

async function migrate() {
  try {
    console.log("🔄 Connecting to MongoDB...");
    await mongoose.connect(MONGO_URI);
    console.log("✅ Connected to MongoDB");

    // We use mongoose models to easily populate Tenant/Assignment
    const Rent = mongoose.model("Rent", new mongoose.Schema({}, { strict: false }), "rents");
    const Tenant = mongoose.model("Tenant", new mongoose.Schema({}, { strict: false }), "tenants");
    const Assignment = mongoose.model("Assignment", new mongoose.Schema({}, { strict: false }), "assignments");

    console.log("\n📋 Step 1: Finding rents without reportMonth...");

    const rents = await Rent.find({
      reportMonth: { $exists: false },
    });

    console.log(`   Found ${rents.length} rents to update.`);

    let updatedCount = 0;
    for (const rent of rents) {
      let paymentMode = "Prepaid";

      // Try to get paymentMode from assignment first, then tenant
      if (rent.assignment) {
        const assignment = await Assignment.findById(rent.assignment).lean();
        if (assignment?.conditions?.paymentMode) {
          paymentMode = assignment.conditions.paymentMode;
        } else if (rent.tenant) {
          const tenant = await Tenant.findById(rent.tenant).lean();
          if (tenant?.conditions?.paymentMode) {
            paymentMode = tenant.conditions.paymentMode;
          }
        }
      } else if (rent.tenant) {
        const tenant = await Tenant.findById(rent.tenant).lean();
        if (tenant?.conditions?.paymentMode) {
          paymentMode = tenant.conditions.paymentMode;
        }
      }

      const { reportMonth, reportYear } = getReportPeriod(paymentMode, rent.month, rent.year);

      await Rent.updateOne(
        { _id: rent._id },
        { $set: { reportMonth, reportYear } }
      );
      updatedCount++;
      if (updatedCount % 100 === 0) {
        console.log(`   ...Updated ${updatedCount} records`);
      }
    }

    console.log(`\n🎉 Migration complete! Updated ${updatedCount} records.`);

    await mongoose.disconnect();
    console.log("🔌 Disconnected from MongoDB");
    process.exit(0);
  } catch (error) {
    console.error("❌ Migration failed:", error);
    await mongoose.disconnect();
    process.exit(1);
  }
}

migrate();
