import mongoose from "mongoose";
import dotenv from "dotenv";
import { Tenant } from "../models/users/Tenant.model.js";

dotenv.config();

const run = async () => {
  try {
    const mongoURI = process.env.MONGODB_URI_TEST || "mongodb+srv://jyotiranjanpalsipu_db_user:e6DRD6YCPHbvecNQ@cluster0.yrrwtqv.mongodb.net/?appName=Cluster0";
    const dbName = process.env.DB_NAME || "Rehotra";

    console.log(`📡 Connecting to DB: ${dbName}...`);
    await mongoose.connect(mongoURI, { dbName });
    console.log("✅ Connected to MongoDB");

    // Fetch all tenants
    const tenants = await Tenant.find({});
    console.log(`🔍 Found ${tenants.length} tenants in database.`);

    let fixedCount = 0;
    let matchingCount = 0;

    for (const tenant of tenants) {
      const familyCount = Array.isArray(tenant.familyDetails) ? tenant.familyDetails.length : 0;
      const expectedTotalMembers = 1 + familyCount;

      if (tenant.totalMembers !== expectedTotalMembers) {
        console.log(`⚠️ Mismatch found for Tenant: ${tenant.fullName} (${tenant.phone})`);
        console.log(`   - Marital Status: ${tenant.maritalStatus}`);
        console.log(`   - Family Details Count: ${familyCount}`);
        console.log(`   - Current totalMembers: ${tenant.totalMembers}`);
        console.log(`   - Expected totalMembers: ${expectedTotalMembers}`);

        tenant.totalMembers = expectedTotalMembers;
        await tenant.save();

        console.log(`   ✅ Fixed in DB! New totalMembers: ${tenant.totalMembers}\n`);
        fixedCount++;
      } else {
        matchingCount++;
      }
    }

    console.log("=========================================");
    console.log(`📊 Migration Summary:`);
    console.log(`   - Total checked: ${tenants.length}`);
    console.log(`   - Correct records: ${matchingCount}`);
    console.log(`   - Fixed records: ${fixedCount}`);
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
