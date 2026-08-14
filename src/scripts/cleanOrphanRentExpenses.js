import mongoose from "mongoose";
import dotenv from "dotenv";
import Rent from "../models/rent.model.js";
import FlatExpense from "../models/flatExpense.model.js";
import Assignment from "../models/Assignment.model.js";

dotenv.config();

const MONGO_URI = process.env.MONGODB_URI;
const DB_NAME = process.env.DB_NAME || "Rehotra";

async function run() {
  try {
    console.log(`📡 Connecting to MongoDB Atlas (${DB_NAME})...`);
    await mongoose.connect(MONGO_URI, { dbName: DB_NAME });
    console.log("✅ Connected to MongoDB");

    // ==========================================
    // STEP 1: Reconcile Expenses per Rent Period
    // ==========================================
    console.log("\n🔍 Step 1: Reconciling expenses per rent period...");
    const activeRents = await Rent.find({ status: "Active" }).sort({ rentStartDate: 1 });
    console.log(`   Found ${activeRents.length} active rents to inspect.`);

    let cleanedRents = 0;
    for (const rent of activeRents) {
      let assignmentExpenseTotal = 0;
      if (rent.assignment) {
        const rentStart = new Date(rent.rentStartDate);
        const rentEnd = new Date(rent.rentEndDate);

        const matchingExpenses = await FlatExpense.find({
          assignment: rent.assignment,
          includeInRent: true,
          $or: [
            { addEveryMonth: true, expenseDate: { $lte: rentEnd } },
            { addEveryMonth: false, expenseDate: { $gte: rentStart, $lte: rentEnd } }
          ]
        }).lean();

        assignmentExpenseTotal = matchingExpenses.reduce((sum, item) => sum + (item.amount || 0), 0);
      }

      if (rent.expenses !== assignmentExpenseTotal) {
        console.log(`\n   ⚠️ Misaligned expenses on Rent ID ${rent._id} (${rent.month} ${rent.year}):`);
        console.log(`      Stored Expenses: ₹${rent.expenses} -> Expected Period Expenses: ₹${assignmentExpenseTotal}`);

        const newPayable = (rent.baseRent || 0) + (rent.previousBalance || 0) + (rent.maintenanceCharges || 0) + assignmentExpenseTotal - (rent.discountAmount || 0) + (rent.lateFeeAmount || 0);
        const newRemaining = Math.max(0, newPayable - (rent.totalPaid || 0));

        let newStatus = rent.paymentStatus;
        if (newRemaining <= 0 && newPayable > 0) {
          newStatus = "Paid";
        } else if (newRemaining > 0 && newRemaining < newPayable) {
          newStatus = rent.totalPaid > 0 ? "Partially Paid" : "Pending";
        } else if (newRemaining === newPayable) {
          newStatus = "Pending";
        }

        rent.expenses = assignmentExpenseTotal;
        rent.totalPayable = newPayable;
        rent.remainingBalance = newRemaining;
        rent.paymentStatus = newStatus;

        await rent.save();
        cleanedRents++;
        console.log(`      ✅ Updated Rent ${rent._id}: expenses=${rent.expenses}, totalPayable=${rent.totalPayable}, remainingBalance=${rent.remainingBalance}`);
      }
    }

    console.log(`\n📊 Step 1 complete. Reconciled ${cleanedRents} rent records.`);

    // ==========================================
    // STEP 2: Cascade previous balances for all assignments
    // ==========================================
    console.log("\n🔄 Step 2: Cascading previous balance forward for all active assignments...");
    const activeAssignments = await Assignment.find({ status: "Active" }).select("_id tenant flat").lean();

    let cascadedRents = 0;
    for (const assignment of activeAssignments) {
      const rents = await Rent.find({
        assignment: assignment._id,
        status: "Active"
      }).sort({ rentStartDate: 1 });

      let cumulativeBalance = 0;
      for (let i = 0; i < rents.length; i++) {
        const rentDoc = rents[i];

        if (i > 0) {
          const expectedPrev = cumulativeBalance;
          if (Math.abs((rentDoc.previousBalance || 0) - expectedPrev) > 0.1) {
            console.log(`   ⚠️ Mismatch on Rent ${rentDoc.month} ${rentDoc.year} (ID: ${rentDoc._id}): DB previousBalance ${rentDoc.previousBalance} -> expected ${expectedPrev}`);

            const newTotalPayable = (rentDoc.baseRent || 0) + expectedPrev + (rentDoc.maintenanceCharges || 0) + (rentDoc.expenses || 0) - (rentDoc.discountAmount || 0) + (rentDoc.lateFeeAmount || 0);
            const newRemaining = Math.max(0, newTotalPayable - (rentDoc.totalPaid || 0));

            rentDoc.previousBalance = expectedPrev;
            rentDoc.totalPayable = newTotalPayable;
            rentDoc.remainingBalance = newRemaining;

            await rentDoc.save();
            cascadedRents++;
            console.log(`   ✅ Corrected Rent ${rentDoc._id}: previousBalance=${expectedPrev}, totalPayable=${newTotalPayable}, remainingBalance=${newRemaining}`);
          }
        }

        cumulativeBalance = Math.max(0, (rentDoc.totalPayable || 0) - (rentDoc.totalPaid || 0));
      }
    }

    console.log(`\n🎉 Step 2 complete. Cascaded and updated ${cascadedRents} subsequent rent records.`);

    await mongoose.disconnect();
    console.log("👋 Disconnected from MongoDB.");
    process.exit(0);
  } catch (error) {
    console.error("❌ Cleanup failed:", error);
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
    process.exit(1);
  }
}

run();
