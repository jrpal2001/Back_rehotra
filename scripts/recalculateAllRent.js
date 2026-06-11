/**
 * Recalculate & Cascade Rent Balances Script
 * 
 * Run manually: node scripts/recalculateAllRent.js
 * 
 * What it does:
 * 1. Connects to MongoDB (using MONGODB_URI_TEST or fallback URIs)
 * 2. Migrates missing assignment links: finds active rents with missing assignment field
 *    and links them to their active flat/tenant Assignment document.
 * 3. Groups active rents and sorts each group chronologically.
 * 4. Cascades previous balances forward using the assignment-based lookup to maintain database integrity.
 */

// import mongoose from "mongoose";
// import dotenv from "dotenv";
// import Rent from "../src/models/Rent.model.js";
// import Assignment from "../src/models/Assignment.model.js";

// dotenv.config();

// const MONGO_URI = "mongodb+srv://jyotiranjanpalsipu_db_user:e6DRD6YCPHbvecNQ@cluster0.yrrwtqv.mongodb.net/?appName=Cluster0";
// const DB_NAME = "Rehotra";

// async function run() {
//   try {
//     console.log(`📡 Connecting to MongoDB Atlas (${DB_NAME})...`);
//     await mongoose.connect(MONGO_URI, { dbName: DB_NAME });
//     console.log("✅ Connected to MongoDB");

//     // ==========================================
//     // STEP 1: Link missing assignments on active rents
//     // ==========================================
//     console.log("\n🔗 Step 1: Repairing missing assignment links on active rents...");
//     const rentsMissingAssignment = await Rent.find({
//       status: "Active",
//       $or: [
//         { assignment: null },
//         { assignment: { $exists: false } }
//       ]
//     });

//     console.log(`   Found ${rentsMissingAssignment.length} rents with missing/null assignment.`);

//     let linksFixed = 0;
//     for (const rent of rentsMissingAssignment) {
//       const activeAssignment = await Assignment.findOne({
//         tenant: rent.tenant,
//         flat: rent.flat,
//         status: { $in: ["Active", "Pending Acceptance"] }
//       });

//       if (activeAssignment) {
//         rent.assignment = activeAssignment._id;
//         await rent.save();
//         linksFixed++;
//         console.log(`   ✅ Linked Rent ${rent.month} ${rent.year} (ID: ${rent._id}) to Assignment ${activeAssignment._id}`);
//       } else {
//         console.log(`   ⚠️ No active assignment found for Tenant: ${rent.tenant} Flat: ${rent.flat}`);
//       }
//     }
//     console.log(`   📊 Completed assignment linking. Fixed: ${linksFixed}`);

//     // ==========================================
//     // STEP 2: Group and cascade rents forward
//     // ==========================================
//     console.log("\n🔄 Step 2: Running cascade recalculations...");
//     const activeRents = await Rent.find({ status: "Active" }).lean();
    
//     // Group by assignment if present, fallback to tenant_flat
//     const groups = {};
//     for (const rent of activeRents) {
//       if (rent.tenant && rent.flat) {
//         const key = rent.assignment 
//           ? `assignment_${rent.assignment.toString()}`
//           : `flat_${rent.tenant.toString()}_${rent.flat.toString()}`;
        
//         groups[key] = {
//           tenant: rent.tenant,
//           flat: rent.flat,
//           assignment: rent.assignment || null
//         };
//       }
//     }

//     console.log(`   Found ${Object.keys(groups).length} unique active groups.`);

//     let totalMismatchesFixed = 0;

//     for (const [key, info] of Object.entries(groups)) {
//       console.log(`\n⏳ Cascading rents for Group: ${key}`);
      
//       const query = {
//         tenant: info.tenant,
//         flat: info.flat,
//         status: "Active"
//       };
//       if (info.assignment) {
//         query.assignment = info.assignment;
//       } else {
//         query.$or = [
//           { assignment: null },
//           { assignment: { $exists: false } }
//         ];
//       }

//       const rents = await Rent.find(query).sort({ rentStartDate: 1 });

//       let cumulativeBalance = 0;
//       for (let i = 0; i < rents.length; i++) {
//         const rentDoc = rents[i];
        
//         if (i > 0) {
//           const oldPreviousBalance = rentDoc.previousBalance || 0;
//           if (Math.abs(oldPreviousBalance - cumulativeBalance) > 0.01) {
//             console.log(`   ⚠️ Mismatch on ${rentDoc.month} ${rentDoc.year}: DB previousBalance ${oldPreviousBalance} -> expected ${cumulativeBalance}`);
//             rentDoc.previousBalance = cumulativeBalance;
//             await rentDoc.save(); // pre('save') hook calculates totalPayable/remainingBalance
//             totalMismatchesFixed++;
//           }
//         }

//         // Prepare carry-forward balance for the next iteration using standard ternary logic
//         const subsequentQuery = {
//           status: "Active",
//           rentStartDate: { $gt: rentDoc.rentStartDate },
//           ...(rentDoc.assignment ? { assignment: rentDoc.assignment } : { flat: rentDoc.flat, tenant: rentDoc.tenant })
//         };

//         // Fetch subsequent rents using the exact ternary query structure
//         const subsequentRents = await Rent.find(subsequentQuery).sort({ rentStartDate: 1 });
        
//         if (rentDoc.carryForwardBalance > 0) {
//           cumulativeBalance = -(rentDoc.carryForwardBalance);
//         } else {
//           cumulativeBalance = (rentDoc.totalPayable || 0) - (rentDoc.totalPaid || 0);
//         }
//       }
//     }

//     console.log(`\n🎉 Recalculation complete! Fixed ${totalMismatchesFixed} mismatches.`);
//     await mongoose.disconnect();
//     process.exit(0);
//   } catch (error) {
//     console.error("❌ Recalculation failed:", error);
//     if (mongoose.connection.readyState !== 0) {
//       await mongoose.disconnect();
//     }
//     process.exit(1);
//   }
// }

// run();
