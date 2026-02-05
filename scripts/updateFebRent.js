/**
 * Script to update February rent with correct values
 * Run: node scripts/updateFebRent.js
 */
import mongoose from "mongoose";
import dotenv from "dotenv";
dotenv.config();

async function updateFebRent() {
    try {
        await mongoose.connect(process.env.MONGODB_URI);
        console.log("✅ Connected to MongoDB\n");

        const TENANT_ID = "6982e3f7eb69cf09f0ae7593";

        // Find February rent
        const febRent = await mongoose.connection.db.collection("rents").findOne({
            tenant: new mongoose.Types.ObjectId(TENANT_ID),
            month: "February",
            year: 2026,
            status: "Active",
        });

        if (!febRent) {
            console.log("⚠️ February 2026 rent not found for this tenant!");
            console.log("🔍 Looking for any rent records...");

            const allRents = await mongoose.connection.db.collection("rents")
                .find({ tenant: new mongoose.Types.ObjectId(TENANT_ID) })
                .toArray();

            console.log(`Found ${allRents.length} rent records:`);
            allRents.forEach(r => {
                console.log(`  - ${r.month} ${r.year}: status=${r.status}, baseRent=${r.baseRent}`);
            });

            await mongoose.disconnect();
            process.exit(0);
        }

        console.log("📋 Found February rent:");
        console.log(`  ID: ${febRent._id}`);
        console.log(`  Current baseRent: ₹${febRent.baseRent}`);
        console.log(`  Current previousBalance: ₹${febRent.previousBalance}`);
        console.log(`  Current totalPayable: ₹${febRent.totalPayable}`);

        // Calculate correct values:
        // previousBalance = January's remainingBalance = 305
        // Rent increase: 5000 * 1.10 = 5500
        const newBaseRent = 5500;  // 10% increase
        const newPreviousBalance = 305;
        const maintenanceCharges = febRent.maintenanceCharges || 0;
        const expenses = febRent.expenses || 0;
        const totalPayable = newBaseRent + newPreviousBalance + maintenanceCharges + expenses;
        const totalPaid = febRent.totalPaid || 0;
        const remainingBalance = totalPayable - totalPaid;

        await mongoose.connection.db.collection("rents").updateOne(
            { _id: febRent._id },
            {
                $set: {
                    baseRent: newBaseRent,
                    previousBalance: newPreviousBalance,
                    totalPayable: totalPayable,
                    remainingBalance: remainingBalance,
                    paymentStatus: remainingBalance <= 0 ? "Paid" : (totalPaid > 0 ? "Partially Paid" : "Pending"),
                }
            }
        );

        console.log("\n✅ February 2026 rent record updated!");
        console.log(`  New baseRent: ₹${newBaseRent} (10% increase from ₹5000)`);
        console.log(`  New previousBalance: ₹${newPreviousBalance}`);
        console.log(`  New totalPayable: ₹${totalPayable}`);
        console.log(`  remainingBalance: ₹${remainingBalance}`);

        // Update tenant's rentAmount and lastIncreaseDate
        await mongoose.connection.db.collection("tenants").updateOne(
            { _id: new mongoose.Types.ObjectId(TENANT_ID) },
            {
                $set: {
                    rentAmount: newBaseRent,
                    "conditions.lastIncreaseDate": new Date(),
                },
                $push: {
                    rentIncreaseHistory: {
                        previousRent: 5000,
                        newRent: 5500,
                        increaseType: "Percent",
                        increaseValue: 10,
                        increasedOn: new Date(),
                    }
                }
            }
        );
        console.log("\n✅ Tenant rentAmount updated to ₹5500");

        await mongoose.disconnect();
        console.log("\n✅ Disconnected from MongoDB");
        process.exit(0);
    } catch (error) {
        console.error("❌ Error:", error.message);
        process.exit(1);
    }
}

updateFebRent();
