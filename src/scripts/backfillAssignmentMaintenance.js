import mongoose from "mongoose";
import dotenv from "dotenv";
import Assignment from "../models/Assignment.model.js";
import FlatModel from "../models/Flat.model.js";

dotenv.config();

const run = async () => {
  try {
    const mongoURI = process.env.MONGODB_URI_TEST || "mongodb+srv://jyotiranjanpalsipu_db_user:e6DRD6YCPHbvecNQ@cluster0.yrrwtqv.mongodb.net/?appName=Cluster0";
    const dbName = process.env.DB_NAME || "Rehotra";

    console.log(`📡 Connecting to DB: ${dbName}...`);
    await mongoose.connect(mongoURI, { dbName });
    console.log("✅ Connected to MongoDB");

    // Fetch all active assignments
    const assignments = await Assignment.find({ status: "Active" });
    console.log(`🔍 Found ${assignments.length} active assignments in database.`);

    let fixedCount = 0;
    let skippedCount = 0;

    for (const assignment of assignments) {
      const flat = await FlatModel.findById(assignment.flat).lean();
      if (!flat) {
        console.log(`⚠️ Flat not found for assignment ${assignment._id}, skipping.`);
        skippedCount++;
        continue;
      }

      const flatMaintenance = flat.maintenanceCharges || 0;

      if (!assignment.conditions) {
        assignment.conditions = {};
      }

      const currentMaintenance = assignment.conditions.maintenanceCharges || 0;

      if (currentMaintenance !== flatMaintenance) {
        console.log(`⚠️ Mismatch/Missing found for Assignment: ${assignment._id}`);
        console.log(`   - Flat Number: ${flat.flatNumber}`);
        console.log(`   - Current Assignment maintenance: ₹${currentMaintenance}`);
        console.log(`   - Flat master maintenance: ₹${flatMaintenance}`);

        assignment.conditions.maintenanceCharges = flatMaintenance;
        assignment.markModified("conditions");
        await assignment.save();

        console.log(`   ✅ Backfilled in DB!\n`);
        fixedCount++;
      } else {
        skippedCount++;
      }
    }

    console.log("=========================================");
    console.log(`📊 Migration Summary:`);
    console.log(`   - Total checked: ${assignments.length}`);
    console.log(`   - Skipped/Already Matching: ${skippedCount}`);
    console.log(`   - Backfilled/Fixed: ${fixedCount}`);
    console.log("=========================================");

    await mongoose.disconnect();
    console.log("🔌 Disconnected from MongoDB. Exiting.");
    process.exit(0);
  } catch (error) {
    console.error("❌ Migration failed:", error);
    process.exit(1);
  }
};

run();
