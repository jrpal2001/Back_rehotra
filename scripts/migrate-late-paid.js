/**
 * Migration Script: Update existing "Paid" rent records to "Late Paid"
 * 
 * Run manually: node scripts/migrate-late-paid.js
 * 
 * What it does:
 * 1. Finds all Rent records with paymentStatus = "Paid"
 * 2. Checks if lastPaymentDate > rentDueDate (end of day IST)
 * 3. If yes → updates paymentStatus to "Late Paid"
 * 4. Also sets paidByAdvance = true for records with no payments and negative previousBalance
 * 
 * This is a safe, idempotent script. Running it multiple times will not cause issues.
 */

import mongoose from "mongoose";
import dotenv from "dotenv";
import moment from "moment-timezone";

dotenv.config();

const MONGO_URI = process.env.MONGODB_URI || process.env.MONGO_URI;

if (!MONGO_URI) {
  console.error("❌ No MONGODB_URI or MONGO_URI found in .env");
  process.exit(1);
}

async function migrate() {
  try {
    console.log("🔄 Connecting to MongoDB...");
    await mongoose.connect(MONGO_URI);
    console.log("✅ Connected to MongoDB");

    const Rent = mongoose.connection.collection("rents");

    // ================================================
    // STEP 1: Update "Paid" → "Late Paid" where applicable
    // ================================================
    console.log("\n📋 Step 1: Finding 'Paid' rents where payment was made after due date...");

    const paidRents = await Rent.find({
      paymentStatus: "Paid",
      lastPaymentDate: { $ne: null },
      rentDueDate: { $ne: null },
    }).toArray();

    console.log(`   Found ${paidRents.length} "Paid" rents with lastPaymentDate and rentDueDate`);

    let latePaidCount = 0;
    for (const rent of paidRents) {
      const dueDateEndOfDay = moment(rent.rentDueDate)
        .tz("Asia/Kolkata")
        .endOf("day")
        .toDate();

      if (new Date(rent.lastPaymentDate) > dueDateEndOfDay) {
        await Rent.updateOne(
          { _id: rent._id },
          { $set: { paymentStatus: "Late Paid" } }
        );
        latePaidCount++;
        console.log(
          `   ✅ ${rent.month} ${rent.year} (Flat: ${rent.flatNumber || "?"}) → Late Paid (paid ${moment(rent.lastPaymentDate).format("YYYY-MM-DD")}, due ${moment(rent.rentDueDate).format("YYYY-MM-DD")})`
        );
      }
    }
    console.log(`   📊 Updated ${latePaidCount} records to "Late Paid"`);

    // ================================================
    // STEP 2: Set paidByAdvance = true where applicable
    // ================================================
    console.log("\n📋 Step 2: Finding rents covered by advance credit...");

    const advancePaidRents = await Rent.find({
      paymentStatus: { $in: ["Paid", "Late Paid"] },
      previousBalance: { $lt: 0 },
      totalPaid: 0,
      lastPaymentDate: null,
    }).toArray();

    console.log(`   Found ${advancePaidRents.length} rents covered by advance credit`);

    let advanceCount = 0;
    for (const rent of advancePaidRents) {
      await Rent.updateOne(
        { _id: rent._id },
        { $set: { paidByAdvance: true } }
      );
      advanceCount++;
      console.log(
        `   ✅ ${rent.month} ${rent.year} (Flat: ${rent.flatNumber || "?"}) → paidByAdvance = true`
      );
    }
    console.log(`   📊 Updated ${advanceCount} records with paidByAdvance = true`);

    // ================================================
    // SUMMARY
    // ================================================
    console.log("\n🎉 Migration complete!");
    console.log(`   Late Paid: ${latePaidCount}`);
    console.log(`   Paid by Advance: ${advanceCount}`);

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
