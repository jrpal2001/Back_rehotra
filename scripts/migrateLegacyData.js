/**
 * Unified Legacy Data Migration and Database Repair Script
 * 
 * Run manually: node scripts/migrateLegacyData.js
 * 
 * This script combines:
 * 1. Dropping the unique index `aaddharCard_1_role_1` on rehotraids.
 * 2. Syncing legacy Rehotra ID phone numbers from profiles.
 * 3. Migrating Tenant flat occupancies to active Assignments and linking past documents.
 * 4. Linking missing rent records to assignments.
 * 5. Normalizing parking and amenities structures (converting booleans to `"1"` / `null`).
 * 6. Cascading and recalculating rent carryover balances.
 * 7. Cascading and recalculating lease maintenance installment balances.
 */

import mongoose from "mongoose";
import dotenv from "dotenv";
import moment from "moment-timezone";

// Import Models
import Rent from "../src/models/Rent.model.js";
import Assignment from "../src/models/Assignment.model.js";
import { Tenant } from "../src/models/users/Tenant.model.js";
import Flat from "../src/models/Flat.model.js";
import Building from "../src/models/Building.model.js";
import Payment from "../src/models/payment.model.js";
import Settlement from "../src/models/Settlement.model.js";
import SecurityDepositPayment from "../src/models/securityDepositPayment.model.js";
import FlatExpense from "../src/models/flatExpense.model.js";
import { Owner } from "../src/models/users/Owner.model.js";
import { Manager } from "../src/models/users/Manager.model.js";
import { Rehotraid } from "../src/models/users/Rehotraid.model.js";
import MaintenancePayment from "../src/lease/LeasePayment.model.js";
import LeaseAgreement from "../src/lease/LeaseAgreement.model.js";

dotenv.config();

const MONGO_URI = "mongodb+srv://jyotiranjanpalsipu_db_user:e6DRD6YCPHbvecNQ@cluster0.yrrwtqv.mongodb.net/?appName=Cluster0";
const DB_NAME = "Rehotra";

async function runMigration() {
  try {
    console.log(`📡 Connecting to MongoDB Atlas (${DB_NAME})...`);
    await mongoose.connect(MONGO_URI, { dbName: DB_NAME });
    console.log("✅ Connected to MongoDB");

    // ==========================================
    // STEP 1: Drop Old Unique Index on Rehotraids
    // ==========================================
    console.log("\n🧹 Step 1: Cleaning up old unique Aadhaar index...");
    const rehotraidsCollection = mongoose.connection.db.collection("rehotraids");
    const indexes = await rehotraidsCollection.indexes();
    const oldIndexName = "aaddharCard_1_role_1";
    if (indexes.some(idx => idx.name === oldIndexName)) {
      await rehotraidsCollection.dropIndex(oldIndexName);
      console.log(`   ✅ Dropped index "${oldIndexName}" successfully.`);
    } else {
      console.log(`   ⏭️ Index "${oldIndexName}" not found (already dropped).`);
    }

    // ==========================================
    // STEP 2: Sync Phone Numbers in Rehotraid Collection
    // ==========================================
    console.log("\n📱 Step 2: Syncing phone numbers into Rehotra ID collection...");
    const legacyRehotraidRecords = await Rehotraid.find({
      $or: [{ phonenumber: { $exists: false } }, { phonenumber: "" }, { phonenumber: null }],
    });
    console.log(`   Found ${legacyRehotraidRecords.length} legacy Rehotraid records without phone number.`);
    
    let rehotraidFixed = 0;
    for (const record of legacyRehotraidRecords) {
      let userProfile = null;
      if (record.role === "Owner") {
        userProfile = await Owner.findOne({ rehotraID: record.rehotraidId });
      } else if (record.role === "Manager") {
        userProfile = await Manager.findOne({ rehotraID: record.rehotraidId });
      } else if (record.role === "Tenant") {
        userProfile = await Tenant.findOne({ rehotraID: record.rehotraidId });
      }

      if (userProfile && userProfile.phone) {
        record.phonenumber = userProfile.phone;
        await record.save();
        rehotraidFixed++;
        console.log(`   ✅ Synced phone ${userProfile.phone} to Rehotraid ID ${record.rehotraidId}`);
      }
    }
    console.log(`   📊 Completed phone number sync. Fixed: ${rehotraidFixed}`);

    // ==========================================
    // STEP 3: Migrate Tenants to Assignment Model
    // ==========================================
    console.log("\n📝 Step 3: Migrating Tenant occupancies to Assignments...");
    const assignedTenants = await Tenant.find({ flat: { $ne: null } }).lean();
    console.log(`   Found ${assignedTenants.length} currently assigned tenants.`);
    
    let assignmentsCreated = 0;
    let assignmentsSkipped = 0;
    let rentsLinked = 0;
    let paymentsLinked = 0;
    let settlementsLinked = 0;
    let depositsLinked = 0;
    let expensesLinked = 0;

    for (const tenant of assignedTenants) {
      const existingAssignment = await Assignment.findOne({
        tenant: tenant._id,
        flat: tenant.flat,
        status: "Active",
      });

      if (existingAssignment) {
        assignmentsSkipped++;
        continue;
      }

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

      assignmentsCreated++;
      console.log(`   ✅ Created Assignment ${assignment._id} for tenant ${tenant.fullName || tenant._id}`);

      // Link Rent records
      const rentResult = await Rent.updateMany(
        { tenant: tenant._id, flat: tenant.flat, assignment: null },
        { $set: { assignment: assignment._id } }
      );
      rentsLinked += rentResult.modifiedCount;

      // Link Payment records
      const paymentResult = await Payment.updateMany(
        { tenant: tenant._id, flat: tenant.flat, assignment: null },
        { $set: { assignment: assignment._id } }
      );
      paymentsLinked += paymentResult.modifiedCount;

      // Link Settlement records
      const settlementResult = await Settlement.updateMany(
        { tenantId: tenant._id, flatId: tenant.flat, assignmentId: null },
        { $set: { assignmentId: assignment._id } }
      );
      settlementsLinked += settlementResult.modifiedCount;

      // Link SecurityDepositPayment records
      const depositResult = await SecurityDepositPayment.updateMany(
        { tenant: tenant._id, flat: tenant.flat, assignment: null },
        { $set: { assignment: assignment._id } }
      );
      depositsLinked += depositResult.modifiedCount;

      // Link FlatExpense records
      const expenseResult = await FlatExpense.updateMany(
        { tenant: tenant._id, flat: tenant.flat, assignment: null },
        { $set: { assignment: assignment._id } }
      );
      expensesLinked += expenseResult.modifiedCount;
    }

    console.log(`   📊 Assignment Summary: Created: ${assignmentsCreated}, Skipped: ${assignmentsSkipped}`);
    console.log(`   📊 Documents linked: Rents: ${rentsLinked}, Payments: ${paymentsLinked}, Settlements: ${settlementsLinked}, Deposits: ${depositsLinked}, Expenses: ${expensesLinked}`);

    // ==========================================
    // STEP 4: Repair Missing Rent Assignment Links
    // ==========================================
    console.log("\n🔗 Step 4: Repairing missing assignment links on active rents...");
    const rentsMissingAssignment = await Rent.find({
      status: "Active",
      $or: [{ assignment: null }, { assignment: { $exists: false } }]
    });
    let rentAssignmentsFixed = 0;
    for (const rent of rentsMissingAssignment) {
      const activeAssignment = await Assignment.findOne({
        tenant: rent.tenant,
        flat: rent.flat,
        status: { $in: ["Active", "Pending Acceptance"] }
      });

      if (activeAssignment) {
        rent.assignment = activeAssignment._id;
        await rent.save();
        rentAssignmentsFixed++;
        console.log(`   ✅ Linked Rent ${rent.month} ${rent.year} (ID: ${rent._id}) to Assignment ${activeAssignment._id}`);
      }
    }
    console.log(`   📊 Completed assignment linking. Fixed: ${rentAssignmentsFixed}`);

    // ==========================================
    // STEP 5: Migrate Parking & Amenities Structures
    // ==========================================
    console.log("\n🚘 Step 5: Normalizing parking and amenities formats...");
    const fixParking = (parking) => {
      if (!parking) return { car: null, bike: null, auto: null };
      const updated = { ...parking };
      ['car', 'bike', 'auto'].forEach(key => {
        const val = parking[key];
        if (val === true || val === "true") updated[key] = "1";
        else if (val === false || val === "false") updated[key] = null;
      });
      return updated;
    };

    const fixAmenities = (obj, keys) => {
      if (!obj) {
        const defaultObj = {};
        keys.forEach(k => defaultObj[k] = null);
        return defaultObj;
      }
      const updated = { ...obj };
      keys.forEach(key => {
        const val = obj[key];
        if (val === true || val === "true") updated[key] = "1";
        else if (val === false || val === "false") updated[key] = null;
      });
      return updated;
    };

    let flatParkingFixed = 0;
    const electronicsKeys = ["router", "computer", "inverterbattery"];
    const kitchenKeys = ["microwave", "blender", "waterFilter", "dishwasher", "gasStove", "inductionCooktop", "chimney", "cylinder", "fridge", "oven"];
    
    const flats = await Flat.find({});
    for (const flat of flats) {
      let changed = false;
      const originalParking = JSON.stringify(flat.parking);
      flat.parking = fixParking(flat.parking);
      if (originalParking !== JSON.stringify(flat.parking)) changed = true;

      const originalElectronics = JSON.stringify(flat.electronnics);
      flat.electronnics = fixAmenities(flat.electronnics, electronicsKeys);
      if (originalElectronics !== JSON.stringify(flat.electronnics)) changed = true;

      const originalKitchen = JSON.stringify(flat.kitchenAppliances);
      flat.kitchenAppliances = fixAmenities(flat.kitchenAppliances, kitchenKeys);
      if (originalKitchen !== JSON.stringify(flat.kitchenAppliances)) changed = true;

      if (changed) {
        await flat.save();
        flatParkingFixed++;
      }
    }

    let assignmentParkingFixed = 0;
    const assignments = await Assignment.find({});
    for (const ass of assignments) {
      let changed = false;
      const originalParking = JSON.stringify(ass.parking);
      ass.parking = fixParking(ass.parking);
      if (originalParking !== JSON.stringify(ass.parking)) changed = true;

      if (ass.pendingUpdates?.proposedParking) {
        const originalProposed = JSON.stringify(ass.pendingUpdates.proposedParking);
        ass.pendingUpdates.proposedParking = fixParking(ass.pendingUpdates.proposedParking);
        if (originalProposed !== JSON.stringify(ass.pendingUpdates.proposedParking)) changed = true;
      }

      if (changed) {
        await ass.save();
        assignmentParkingFixed++;
      }
    }

    let tenantParkingFixed = 0;
    const tenants = await Tenant.find({});
    for (const tenant of tenants) {
      const original = JSON.stringify(tenant.parking);
      tenant.parking = fixParking(tenant.parking);
      if (original !== JSON.stringify(tenant.parking)) {
        await tenant.save();
        tenantParkingFixed++;
      }
    }
    console.log(`   📊 Parking Normalization: Flats: ${flatParkingFixed}, Assignments: ${assignmentParkingFixed}, Tenants: ${tenantParkingFixed}`);

    // ==========================================
    // STEP 6: Recalculate & Cascade Rents
    // ==========================================
    console.log("\n🔄 Step 6: Recalculating and cascading active rent balances...");
    const activeRentsAfterLinking = await Rent.find({ status: "Active" }).lean();
    const rentGroups = {};
    for (const rent of activeRentsAfterLinking) {
      if (rent.tenant && rent.flat) {
        const key = rent.assignment 
          ? `assignment_${rent.assignment.toString()}`
          : `flat_${rent.tenant.toString()}_${rent.flat.toString()}`;
        
        rentGroups[key] = {
          tenant: rent.tenant,
          flat: rent.flat,
          assignment: rent.assignment || null
        };
      }
    }

    let rentMismatchesFixed = 0;
    for (const [key, info] of Object.entries(rentGroups)) {
      const query = {
        tenant: info.tenant,
        flat: info.flat,
        status: "Active"
      };
      if (info.assignment) {
        query.assignment = info.assignment;
      } else {
        query.$or = [{ assignment: null }, { assignment: { $exists: false } }];
      }

      const rents = await Rent.find(query).sort({ rentStartDate: 1 });

      let cumulativeBalance = 0;
      for (let i = 0; i < rents.length; i++) {
        const rentDoc = rents[i];
        
        if (i > 0) {
          const oldPreviousBalance = rentDoc.previousBalance || 0;
          if (Math.abs(oldPreviousBalance - cumulativeBalance) > 0.01) {
            console.log(`   ⚠️ Mismatch on Rent ${rentDoc.month} ${rentDoc.year}: DB previousBalance ${oldPreviousBalance} -> expected ${cumulativeBalance}`);
            rentDoc.previousBalance = cumulativeBalance;
            await rentDoc.save();
            rentMismatchesFixed++;
          }
        }

        if (rentDoc.carryForwardBalance > 0) {
          cumulativeBalance = -(rentDoc.carryForwardBalance);
        } else {
          cumulativeBalance = (rentDoc.totalPayable || 0) - (rentDoc.totalPaid || 0);
        }
      }
    }
    console.log(`   📊 Completed rent balance cascading. Mismatches fixed: ${rentMismatchesFixed}`);

    // ==========================================
    // STEP 7: Recalculate Lease Maintenance Payments
    // ==========================================
    console.log("\n🔄 Step 7: Recalculating and cascading lease maintenance payments...");
    const leases = await LeaseAgreement.find({});
    let leaseMismatchesFixed = 0;

    for (const lease of leases) {
      const payments = await MaintenancePayment.find({ leaseAgreement: lease._id }).sort({ installmentNumber: 1 });
      if (payments.length === 0) continue;

      let currentCarryOver = 0;
      for (const payment of payments) {
        const oldPrev = payment.previousBalance || 0;
        if (Math.abs(oldPrev - currentCarryOver) > 0.01) {
          payment.previousBalance = currentCarryOver;
          await payment.save();
          leaseMismatchesFixed++;
          console.log(`   ⚠️ Mismatch on Lease Maintenance ${lease._id} Installment #${payment.installmentNumber}: DB previousBalance ${oldPrev} -> expected ${currentCarryOver}`);
        }

        const grossCharge =
          (payment.maintenanceAmount || 0) +
          (payment.lateFeeAmount || 0) +
          (payment.expensesTotal || 0) -
          (payment.discountAmount || 0);

        currentCarryOver = (payment.previousBalance || 0) + grossCharge - (payment.totalPaid || 0);
      }
    }
    console.log(`   📊 Completed lease maintenance cascading. Mismatches fixed: ${leaseMismatchesFixed}`);

    console.log("\n🎉 Unified Legacy Data Migration Completed Successfully!");
    await mongoose.disconnect();
    process.exit(0);
  } catch (error) {
    console.error("❌ Migration failed with error:", error);
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
    process.exit(1);
  }
}

runMigration();
