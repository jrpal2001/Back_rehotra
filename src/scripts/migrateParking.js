import mongoose from "mongoose";
import dotenv from "dotenv";
import Flat from "../models/Flat.model.js";
import Assignment from "../models/Assignment.model.js";
import { Tenant } from "../models/users/Tenant.model.js";
import Building from "../models/Building.model.js";

dotenv.config();

const migrateParking = async () => {
  try {
    // 1. Connect to Database
    // ⚠️ HARDCODE YOUR MONGODB URI HERE
    const mongoURI = "mongodb+srv://jyotiranjanpalsipu_db_user:R2WzTFEVZU2Jm3WD@phase2rehotra.s6yxy0w.mongodb.net/?appName=Phase2Rehotra";
    const dbName = "Rehotra"; // Hardcoded DB name

    if (!mongoURI || mongoURI === "YOUR_MONGODB_URI_HERE") {
      throw new Error('❌ Please replace "YOUR_MONGODB_URI_HERE" with your actual MongoDB URI');
    }

    console.log(`📡 Connecting to DB...`);
    await mongoose.connect(mongoURI, { dbName });
    console.log("✅ Connected to MongoDB");

    // Helper to fix parking object
    const fixParking = (parking) => {
      if (!parking) return { car: null, bike: null, auto: null };
      
      const updated = { ...parking };
      ['car', 'bike', 'auto'].forEach(key => {
        const val = parking[key];
        if (val === true || val === "true") updated[key] = "1";
        else if (val === false || val === "false") updated[key] = null;
        // else keep as is (could be "Slot 101" etc)
      });
      return updated;
    };

    // Helper to fix electronics & kitchen appliances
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

    // 2. Migrate FLATS
    console.log("🏙️  Migrating Flats...");
    const flats = await Flat.find({});
    let flatCount = 0;
    
    const electronicsKeys = ["router", "computer", "inverterbattery"];
    const kitchenKeys = ["microwave", "blender", "waterFilter", "dishwasher", "gasStove", "inductionCooktop", "chimney", "cylinder", "fridge", "oven"];

    for (const flat of flats) {
      let changed = false;

      // Fix parking
      const originalParking = JSON.stringify(flat.parking);
      flat.parking = fixParking(flat.parking);
      if (originalParking !== JSON.stringify(flat.parking)) changed = true;

      // Fix electronics
      const originalElectronics = JSON.stringify(flat.electronnics);
      flat.electronnics = fixAmenities(flat.electronnics, electronicsKeys);
      if (originalElectronics !== JSON.stringify(flat.electronnics)) changed = true;

      // Fix kitchen appliances
      const originalKitchen = JSON.stringify(flat.kitchenAppliances);
      flat.kitchenAppliances = fixAmenities(flat.kitchenAppliances, kitchenKeys);
      if (originalKitchen !== JSON.stringify(flat.kitchenAppliances)) changed = true;

      if (changed) {
        await flat.save();
        flatCount++;
      }
    }
    console.log(`✅ Fixed parking & amenities for ${flatCount} flats`);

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
