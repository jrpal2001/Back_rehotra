import mongoose from "mongoose";
import dotenv from "dotenv";
import PgBed from "../pg/model/PgBed.model.js";
import PgCheckIn from "../pg/model/PgCheckIn.model.js";

dotenv.config();

// 💡 PRODUCTION HARDCODED MONGO URI
const HARDCODED_MONGO_URI = "mongodb+srv://rehotraa_db_user:Bj2vB9KWxjklEhW0@rehotracluster1.5gbho05.mongodb.net/"; 

const runMigration = async () => {
  try {
    const mongoURI = HARDCODED_MONGO_URI || process.env.MONGODB_URI || process.env.MONGODB_URI_TEST;
    const dbName = process.env.DB_NAME || "Rehotra";

    console.log(`📡 Connecting to MongoDB URI: ${mongoURI}`);
    console.log(`📡 Database Name: ${dbName}`);
    await mongoose.connect(mongoURI, { dbName });
    console.log("✅ Successfully connected to MongoDB");

    // 1️⃣ Update PgBed bedAmenities missing 'type' directly in collection BSON
    console.log("\n🔄 Step 1: Updating PgBed bedAmenities in MongoDB...");
    const bedResult = await PgBed.collection.updateMany(
      { "bedAmenities.0": { $exists: true } },
      { $set: { "bedAmenities.$[].type": "single" } }
    );
    console.log(`✅ PgBed migration complete: ${bedResult.modifiedCount} beds updated.`);

    // 2️⃣ Update PgCheckIn pendingUpdates.bedAmenities missing 'type'
    console.log("\n🔄 Step 2: Updating PgCheckIn pendingUpdates.bedAmenities in MongoDB...");
    const checkInResult = await PgCheckIn.collection.updateMany(
      { "pendingUpdates.bedAmenities.0": { $exists: true } },
      { $set: { "pendingUpdates.bedAmenities.$[].type": "single" } }
    );
    console.log(`✅ PgCheckIn pending updates complete: ${checkInResult.modifiedCount} check-ins updated.`);

    console.log("\n=========================================");
    console.log("📊 Final Migration Summary:");
    console.log(`   - Total PgBed documents updated: ${bedResult.modifiedCount}`);
    console.log(`   - Total PgCheckIn documents updated: ${checkInResult.modifiedCount}`);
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
