import mongoose from "mongoose";
import dotenv from "dotenv";
import { Rehotraid } from "../models/users/Rehotraid.model.js";
import { Owner } from "../models/users/Owner.model.js";
import { Manager } from "../models/users/Manager.model.js";
import { Tenant } from "../models/users/Tenant.model.js";

dotenv.config();

const migrateRehotraPhone = async () => {
  try {
    console.log("Connecting to MongoDB...");
    const dbUri = "mongodb+srv://jyotiranjanpalsipu_db_user:R2WzTFEVZU2Jm3WD@phase2rehotra.s6yxy0w.mongodb.net/Rehotra?appName=Phase2Rehotra";
    
    await mongoose.connect(dbUri);
    console.log("Connected to database successfully.");

    // Find all records that lack a phonenumber or where it's empty
    const legacyRecords = await Rehotraid.find({
      $or: [{ phonenumber: { $exists: false } }, { phonenumber: "" }, { phonenumber: null }],
    });

    console.log(`Found ${legacyRecords.length} legacy Rehotraid records without a phone number.`);

    let updatedCount = 0;
    let notFoundCount = 0;

    for (const record of legacyRecords) {
      let user = null;
      
      // Look up the user by their rehotraidId
      if (record.role === "Owner") {
        user = await Owner.findOne({ rehotraID: record.rehotraidId });
      } else if (record.role === "Manager") {
        user = await Manager.findOne({ rehotraID: record.rehotraidId });
      } else if (record.role === "Tenant") {
        user = await Tenant.findOne({ rehotraID: record.rehotraidId });
      }

      if (user && user.phone) {
        // Update the Rehotraid record with the user's phone number
        record.phonenumber = user.phone;
        await record.save();
        updatedCount++;
        console.log(`✅ Updated Rehotraid ${record.rehotraidId} with phone number ${user.phone}`);
      } else {
        console.log(`⚠️ User not found for Rehotraid ${record.rehotraidId} or phone number missing. Skipping.`);
        notFoundCount++;
      }
    }

    console.log("-----------------------------------------");
    console.log(`Migration completed.`);
    console.log(`Total Updated: ${updatedCount}`);
    console.log(`Not Found / Skipped: ${notFoundCount}`);
    
    // Disconnect
    await mongoose.disconnect();
    console.log("Disconnected from database.");
    process.exit(0);

  } catch (error) {
    console.error("Migration failed:", error);
    process.exit(1);
  }
};

migrateRehotraPhone();
