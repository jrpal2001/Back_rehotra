/**
 * Migration Script: Create Assignment records from existing Tenant data
 * 
 * This script:
 * 1. Finds all Tenants that have a `flat` field set (i.e., are currently assigned)
 * 2. Creates an Assignment record for each tenant-flat relationship
 * 3. Links all existing Rent, Payment, Settlement, SecurityDepositPayment, and FlatExpense
 *    records to the new Assignment
 * 4. Reports the total count of created assignments and linked records
 * 
 * USAGE:
 *   node src/scripts/migrateAssignments.js
 * 
 * IMPORTANT:
 *   - Run this ONCE after deploying the Assignment model
 *   - Test in staging/development first
 *   - This is safe to re-run (it skips tenants that already have an Active assignment)
 */

import mongoose from "mongoose";
import dotenv from "dotenv";
dotenv.config();

// Import models
import "../models/Assignment.model.js";
import "../models/users/Tenant.model.js";
import "../models/Flat.model.js";
import "../models/Building.model.js";
import "../models/rent.model.js";
import "../models/payment.model.js";
import "../models/Settlement.model.js";
import "../models/securityDepositPayment.model.js";
import "../models/flatExpense.model.js";
import "../models/users/Owner.model.js";
import "../models/users/Manager.model.js";
import "../models/users/User.model.js";

const Assignment = mongoose.model("Assignment");
const Tenant = mongoose.model("Tenant");
const Rent = mongoose.model("Rent");
const Payment = mongoose.model("Payment");
const Settlement = mongoose.model("Settlement");
const SecurityDepositPayment = mongoose.model("SecurityDepositPayment");
const FlatExpense = mongoose.model("FlatExpense");

async function migrate() {
  try {
    const mongoUri = process.env.MONGODB_URI || process.env.MONGO_URI;
    if (!mongoUri) {
      console.error("❌ MONGODB_URI not set in .env");
      process.exit(1);
    }

    console.log("🔗 Connecting to MongoDB...");
    await mongoose.connect(mongoUri);
    console.log("✅ Connected to MongoDB");

    // Find all tenants who have a flat assigned
    const assignedTenants = await Tenant.find({
      flat: { $ne: null },
    }).lean();

    console.log(`📋 Found ${assignedTenants.length} currently assigned tenants`);

    let created = 0;
    let skipped = 0;
    let rentLinked = 0;
    let paymentLinked = 0;
    let settlementLinked = 0;
    let depositLinked = 0;
    let expenseLinked = 0;

    for (const tenant of assignedTenants) {
      // Check if an active assignment already exists to prevent duplicates
      const existingAssignment = await Assignment.findOne({
        tenant: tenant._id,
        flat: tenant.flat,
        status: "Active",
      });

      if (existingAssignment) {
        console.log(`  ⏭️  Skipping tenant ${tenant.fullName || tenant._id} — Assignment already exists`);
        skipped++;
        continue;
      }

      // Create Assignment from tenant's current data
      const assignment = await Assignment.create({
        tenant: tenant._id,
        flat: tenant.flat,
        building: tenant.building,
        owner: tenant.owner,
        manager: tenant.manager || null,
        createdBy: tenant.createdBy || tenant.owner,
        createdByRole: tenant.createdByRole || "Owner",
        tenantType: tenant.tenantType || "Primary",
        status: tenant.isActiveTenant ? "Active" : "Completed",
        rentAmount: tenant.rentAmount || 0,
        leaseStart: tenant.leaseStart || tenant.conditions?.rentStartDate || tenant.createdAt,
        leaseEnd: tenant.leaseEnd || null,
        rentDueDay: tenant.rentDueDay || 5,
        securityDeposit: {
          totalDeposit: tenant.securityDeposit?.totalDeposit || 0,
          paidDeposit: tenant.securityDeposit?.paidDeposit || 0,
          remainingDeposit: tenant.securityDeposit?.remainingDeposit || 0,
          paymentStatus: tenant.securityDeposit?.paymentStatus || "Pending",
          payments: tenant.securityDeposit?.payments || [],
        },
        parking: tenant.parking || {},
        totalMembers: tenant.totalMembers || 1,
        petsAllowed: tenant.petsAllowed || false,
        foodPreference: tenant.foodPreference || "No Preference",
        rentStatus: tenant.rentStatus || null,
        conditions: {
          rentIncreaseAfterMonths: tenant.conditions?.rentIncreaseAfterMonths,
          rentIncreaseType: tenant.conditions?.rentIncreaseType,
          rentIncreaseValue: tenant.conditions?.rentIncreaseValue,
          paymentMode: tenant.conditions?.paymentMode || "Postpaid",
          paidDateForEveryMonth: tenant.conditions?.paidDateForEveryMonth || 5,
          securityDepositAmount: tenant.conditions?.securityDepositAmount,
          securityDepositDate: tenant.conditions?.securityDepositDate,
          moveInDate: tenant.conditions?.moveInDate,
          rentStartDate: tenant.conditions?.rentStartDate,
          leaseType: tenant.conditions?.leaseType || "Until Tenant Leaves",
          lastIncreaseDate: tenant.conditions?.lastIncreaseDate,
          agreement: tenant.conditions?.agreement,
        },
        rentIncreaseHistory: tenant.rentIncreaseHistory || [],
        rentHistory: tenant.rentHistory || [],
      });

      created++;
      console.log(`  ✅ Created Assignment ${assignment._id} for tenant ${tenant.fullName || tenant._id} → flat ${tenant.flat}`);

      // Link existing Rent records
      const rentResult = await Rent.updateMany(
        { tenant: tenant._id, flat: tenant.flat, assignment: null },
        { $set: { assignment: assignment._id } }
      );
      rentLinked += rentResult.modifiedCount;

      // Link existing Payment records
      const paymentResult = await Payment.updateMany(
        { tenant: tenant._id, flat: tenant.flat, assignment: null },
        { $set: { assignment: assignment._id } }
      );
      paymentLinked += paymentResult.modifiedCount;

      // Link existing Settlement records
      const settlementResult = await Settlement.updateMany(
        { tenantId: tenant._id, flatId: tenant.flat, assignmentId: null },
        { $set: { assignmentId: assignment._id } }
      );
      settlementLinked += settlementResult.modifiedCount;

      // Link existing SecurityDepositPayment records
      const depositResult = await SecurityDepositPayment.updateMany(
        { tenant: tenant._id, flat: tenant.flat, assignment: null },
        { $set: { assignment: assignment._id } }
      );
      depositLinked += depositResult.modifiedCount;

      // Link existing FlatExpense records
      const expenseResult = await FlatExpense.updateMany(
        { tenant: tenant._id, flat: tenant.flat, assignment: null },
        { $set: { assignment: assignment._id } }
      );
      expenseLinked += expenseResult.modifiedCount;
    }

    console.log("\n========================================");
    console.log("📊 Migration Summary");
    console.log("========================================");
    console.log(`  Assignments created: ${created}`);
    console.log(`  Assignments skipped: ${skipped}`);
    console.log(`  Rent records linked: ${rentLinked}`);
    console.log(`  Payment records linked: ${paymentLinked}`);
    console.log(`  Settlement records linked: ${settlementLinked}`);
    console.log(`  SecurityDeposit records linked: ${depositLinked}`);
    console.log(`  FlatExpense records linked: ${expenseLinked}`);
    console.log("========================================\n");

    console.log("✅ Migration complete!");
    process.exit(0);
  } catch (error) {
    console.error("❌ Migration failed:", error);
    process.exit(1);
  }
}

migrate();
