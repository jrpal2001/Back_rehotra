import mongoose from "mongoose";
import dotenv from "dotenv";
import PgBed from "../pg/model/PgBed.model.js";
import PgCheckIn from "../pg/model/PgCheckIn.model.js";

dotenv.config();

// 💡 HARDCODED MONGO URI OPTION (Optional override if process.env is not used)
// Replace HARDCODED_MONGO_URI with your connection string if you want to hardcode it directly.
const HARDCODED_MONGO_URI = ""; 

const runMigration = async () => {
  try {
    const mongoURI =
      HARDCODED_MONGO_URI ||
      process.env.MONGODB_URI_TEST ||
      process.env.MONGODB_URI ||
      "mongodb+srv://jyotiranjanpalsipu_db_user:R2WzTFEVZU2Jm3WD@phase2rehotra.s6yxy0w.mongodb.net/?appName=Phase2Rehotra";

    const dbName = process.env.DB_NAME || "Rehotra";

    console.log(`📡 Connecting to MongoDB database: ${dbName}...`);
    await mongoose.connect(mongoURI, { dbName });
    console.log("✅ Successfully connected to MongoDB");

    // 1️⃣ Update PgBed bedAmenities missing 'type'
    console.log("\n🔄 Step 1: Migrating PgBed bedAmenities...");
    const bedResult = await PgBed.updateMany(
      { bedAmenities: { $elemMatch: { type: { $exists: false } } } },
      { $set: { "bedAmenities.$[].type": "single" } }
    );
    console.log(`✅ PgBed update complete: ${bedResult.modifiedCount} beds updated.`);

    // 2️⃣ Update PgCheckIn pendingUpdates.bedAmenities missing 'type'
    console.log("\n🔄 Step 2: Migrating PgCheckIn pendingUpdates.bedAmenities...");
    const checkInResult = await PgCheckIn.updateMany(
      { "pendingUpdates.bedAmenities": { $elemMatch: { type: { $exists: false } } } },
      { $set: { "pendingUpdates.bedAmenities.$[].type": "single" } }
    );
    console.log(`✅ PgCheckIn pending updates complete: ${checkInResult.modifiedCount} check-ins updated.`);

    console.log("\n=========================================");
    console.log("📊 Migration Summary:");
    console.log(`   - PgBed modified: ${bedResult.modifiedCount}`);
    console.log(`   - PgCheckIn pending updates modified: ${checkInResult.modifiedCount}`);
    console.log("=========================================");

    await mongoose.disconnect();
    console.log("🔌 Disconnected from MongoDB. Migration completed successfully.");
    process.exit(0);
  } catch (error) {
    console.error("❌ Migration failed:", error);
    process.exit(1);
  }
};

runMigration();
