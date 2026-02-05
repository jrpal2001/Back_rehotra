/**
 * Script to delete wrong February rent and let the system create fresh one
 * Run: node scripts/fixFebRent.js
 */
import mongoose from "mongoose";
import dotenv from "dotenv";
dotenv.config();

async function fixFebRent() {
    try {
        await mongoose.connect(process.env.MONGODB_URI);
        console.log("✅ Connected to MongoDB\n");

        const TENANT_ID = "6982e3f7eb69cf09f0ae7593";
        const FEB_RENT_ID = "6983b689a627ae686a122091";  // Wrong Feb rent

        // Delete the wrong February rent
        const deleteResult = await mongoose.connection.db.collection("rents").deleteOne({
            _id: new mongoose.Types.ObjectId(FEB_RENT_ID)
        });

        if (deleteResult.deletedCount === 1) {
            console.log(`🗑️  Deleted wrong February rent: ${FEB_RENT_ID}`);
        } else {
            console.log(`⚠️  February rent not found or already deleted`);
        }

        // Verify January rent exists
        const janRent = await mongoose.connection.db.collection("rents").findOne({
            tenant: new mongoose.Types.ObjectId(TENANT_ID),
            month: "January",
            year: 2026,
        });

        if (janRent) {
            console.log(`\n✅ January rent exists:`);
            console.log(`  remainingBalance: ₹${janRent.remainingBalance}`);
        } else {
            console.log(`\n❌ January rent not found!`);
        }

        // Check tenant's rentAmount
        const tenant = await mongoose.connection.db.collection("tenants").findOne({
            _id: new mongoose.Types.ObjectId(TENANT_ID)
        });

        console.log(`\n👤 Tenant: ${tenant.fullName}`);
        console.log(`  Current rentAmount: ₹${tenant.rentAmount}`);
        console.log(`  rentIncreaseAfterMonths: ${tenant.conditions?.rentIncreaseAfterMonths}`);
        console.log(`  rentIncreaseValue: ${tenant.conditions?.rentIncreaseValue}%`);
        console.log(`  rentStartDate: ${tenant.conditions?.rentStartDate}`);
        console.log(`  lastIncreaseDate: ${tenant.conditions?.lastIncreaseDate || 'null'}`);

        await mongoose.disconnect();
        console.log("\n✅ Disconnected from MongoDB");
        console.log("\n🔥 Now call the API: GET /auth/current/6982e3f7eb69cf09f0ae7593");
        process.exit(0);
    } catch (error) {
        console.error("❌ Error:", error.message);
        process.exit(1);
    }
}

fixFebRent();
