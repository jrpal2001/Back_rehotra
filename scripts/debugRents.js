/**
 * Debug script to check rent records for a tenant
 */
import mongoose from "mongoose";
import dotenv from "dotenv";
dotenv.config();

const TENANT_ID = "6982e3f7eb69cf09f0ae7593";

async function debugRents() {
    try {
        await mongoose.connect(process.env.MONGODB_URI);
        console.log("✅ Connected to MongoDB\n");

        // Find all rent records for this tenant
        const rents = await mongoose.connection.db
            .collection("rents")
            .find({ tenant: new mongoose.Types.ObjectId(TENANT_ID) })
            .sort({ rentStartDate: -1 })
            .toArray();

        console.log(`📋 Found ${rents.length} rent records:\n`);

        for (const rent of rents) {
            console.log(`ID: ${rent._id}`);
            console.log(`  Month/Year: ${rent.month} ${rent.year}`);
            console.log(`  Status: ${rent.status}`);
            console.log(`  rentStartDate: ${rent.rentStartDate}`);
            console.log(`  baseRent: ${rent.baseRent}`);
            console.log(`  previousBalance: ${rent.previousBalance}`);
            console.log(`  totalPayable: ${rent.totalPayable}`);
            console.log(`  totalPaid: ${rent.totalPaid}`);
            console.log(`  remainingBalance: ${rent.remainingBalance}`);
            console.log(`  paymentStatus: ${rent.paymentStatus}`);
            console.log(`---`);
        }

        // Also check the tenant's conditions
        const tenant = await mongoose.connection.db
            .collection("tenants")
            .findOne({ _id: new mongoose.Types.ObjectId(TENANT_ID) });

        console.log(`\n👤 Tenant: ${tenant.fullName}`);
        console.log(`rentAmount: ${tenant.rentAmount}`);
        console.log(`conditions.rentStartDate: ${tenant.conditions?.rentStartDate}`);
        console.log(`conditions.lastIncreaseDate: ${tenant.conditions?.lastIncreaseDate}`);
        console.log(`rentIncreaseHistory: ${JSON.stringify(tenant.rentIncreaseHistory || [])}`);

        await mongoose.disconnect();
        process.exit(0);
    } catch (error) {
        console.error("❌ Error:", error.message);
        process.exit(1);
    }
}

debugRents();
