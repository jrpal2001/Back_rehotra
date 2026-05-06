import mongoose from "mongoose";
import dotenv from "dotenv";
import Flat from "../models/Flat.model.js";
import Assignment from "../models/Assignment.model.js";
import { Tenant } from "../models/users/Tenant.model.js";

dotenv.config();

const migrateParking = async () => {
  try {
    // 1. Connect to Database
    const mongoURI = process.env.production === 'prod' ? process.env.MONGODB_URI : process.env.MONGODB_URI_TEST;
    const dbName = process.env.DB_NAME || 'Rehotra';

    if (!mongoURI) {
      throw new Error('❌ MONGODB_URI is missing in .env file');
    }

    console.log(`📡 Connecting to ${process.env.production === 'prod' ? 'Production' : 'Test'} DB...`);
    await mongoose.connect(mongoURI, { dbName });
    console.log("✅ Connected to MongoDB");

    // Helper to fix parking object
    const fixParking = (parking) => {
      if (!parking) return { car: null, bike: null, auto: null };
      
      const updated = { ...parking };
      ['car', 'bike', 'auto'].forEach(key => {
        const val = parking[key];
        if (val === true || val === "true") updated[key] = "Yes";
        else if (val === false || val === "false") updated[key] = null;
        // else keep as is (could be "Slot 101" etc)
      });
      return updated;
    };

    // 2. Migrate FLATS
    console.log("🏙️  Migrating Flats...");
    const flats = await Flat.find({});
    let flatCount = 0;
    for (const flat of flats) {
      const original = JSON.stringify(flat.parking);
      flat.parking = fixParking(flat.parking);
      if (original !== JSON.stringify(flat.parking)) {
        await flat.save();
        flatCount++;
      }
    }
    console.log(`✅ Fixed parking for ${flatCount} flats`);

    // 3. Migrate ASSIGNMENTS
    console.log("📝 Migrating Assignments...");
    const assignments = await Assignment.find({});
    let assignCount = 0;
    for (const ass of assignments) {
      let changed = false;
      
      // Fix current parking
      const originalParking = JSON.stringify(ass.parking);
      ass.parking = fixParking(ass.parking);
      if (originalParking !== JSON.stringify(ass.parking)) changed = true;

      // Fix proposed parking if exists
      if (ass.pendingUpdates?.proposedParking) {
        const originalProposed = JSON.stringify(ass.pendingUpdates.proposedParking);
        ass.pendingUpdates.proposedParking = fixParking(ass.pendingUpdates.proposedParking);
        if (originalProposed !== JSON.stringify(ass.pendingUpdates.proposedParking)) changed = true;
      }

      if (changed) {
        await ass.save();
        assignCount++;
      }
    }
    console.log(`✅ Fixed parking for ${assignCount} assignments`);

    // 4. Migrate TENANTS
    console.log("👤 Migrating Tenants...");
    const tenants = await Tenant.find({});
    let tenantCount = 0;
    for (const tenant of tenants) {
      const original = JSON.stringify(tenant.parking);
      tenant.parking = fixParking(tenant.parking);
      if (original !== JSON.stringify(tenant.parking)) {
        await tenant.save();
        tenantCount++;
      }
    }
    console.log(`✅ Fixed parking for ${tenantCount} tenants`);

    console.log("\n🚀 Migration Complete!");
    process.exit(0);
  } catch (error) {
    console.error("❌ Migration Failed:", error);
    process.exit(1);
  }
};

migrateParking();
