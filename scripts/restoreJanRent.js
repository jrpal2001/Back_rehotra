/**
 * Script to restore January rent record for Nagaraj (Tenant ID: 6982e3f7eb69cf09f0ae7593)
 * Run: node scripts/restoreJanRent.js
 */
import mongoose from "mongoose";
import dotenv from "dotenv";
dotenv.config();

async function restoreJanRent() {
    try {
        await mongoose.connect(process.env.MONGODB_URI);
        console.log("✅ Connected to MongoDB\n");

        const TENANT_ID = "6982e3f7eb69cf09f0ae7593";
        const FLAT_ID = "6982e487eb69cf09f0ae7682";
        const BUILDING_ID = "698224c7f88cbbc990ec460a";
        const OWNER_ID = "698194561c16fc1939252850";

        // Check if January rent already exists
        const existingRent = await mongoose.connection.db
            .collection("rents")
            .findOne({
                tenant: new mongoose.Types.ObjectId(TENANT_ID),
                month: "January",
                year: 2026,
            });

        if (existingRent) {
            console.log("⚠️ January 2026 rent already exists for this tenant!");
            console.log(`  ID: ${existingRent._id}`);
            console.log(`  Status: ${existingRent.status}`);
            await mongoose.disconnect();
            process.exit(0);
        }

        // Create January rent record with correct data
        // Based on earlier report: totalAmount=5600, totalPaid=5295, remaining=305
        const januaryRent = {
            tenant: new mongoose.Types.ObjectId(TENANT_ID),
            flat: new mongoose.Types.ObjectId(FLAT_ID),
            building: new mongoose.Types.ObjectId(BUILDING_ID),
            owner: new mongoose.Types.ObjectId(OWNER_ID),
            manager: null,
            flatNumber: "001",
            buildingName: "Building C",
            month: "January",
            year: 2026,
            rentStartDate: new Date("2026-01-04T18:30:00.000Z"), // Jan 5 IST
            rentEndDate: new Date("2026-02-04T18:29:59.999Z"),   // Feb 4 IST end of day
            rentDueDate: new Date("2026-02-04T18:29:59.999Z"),   // Postpaid: due at end
            baseRent: 5000,
            previousBalance: 0,
            maintenanceCharges: 300,
            expenses: 300,  // Expenses from January
            totalPayable: 5600,  // 5000 + 300 + 300
            totalPaid: 5295,
            remainingBalance: 305,  // 5600 - 5295
            paymentStatus: "Partially Paid",
            status: "Active",
            lastPaymentDate: new Date("2026-02-04T00:00:00.000Z"),
            delayDays: 0,
            payments: [],
            createdAt: new Date("2026-01-05T00:00:00.000Z"),
            updatedAt: new Date(),
        };

        const result = await mongoose.connection.db
            .collection("rents")
            .insertOne(januaryRent);

        console.log("✅ January 2026 rent record created successfully!");
        console.log(`  ID: ${result.insertedId}`);
        console.log(`  baseRent: ₹${januaryRent.baseRent}`);
        console.log(`  totalPayable: ₹${januaryRent.totalPayable}`);
        console.log(`  totalPaid: ₹${januaryRent.totalPaid}`);
        console.log(`  remainingBalance: ₹${januaryRent.remainingBalance}`);

        // Now update the February rent to use correct previousBalance
        const febRent = await mongoose.connection.db.collection("rents").findOne({
            tenant: new mongoose.Types.ObjectId(TENANT_ID),
            month: "February",
            year: 2026,
        });

        if (febRent) {
            // Calculate correct values:
            // previousBalance = January's remainingBalance = 305
            // Rent increase: 5000 * 1.10 = 5500
            const newBaseRent = 5500;  // 10% increase
            const newPreviousBalance = 305;
            const totalPayable = newBaseRent + newPreviousBalance + (febRent.maintenanceCharges || 0) + (febRent.expenses || 0);
            const remainingBalance = totalPayable - (febRent.totalPaid || 0);

            await mongoose.connection.db.collection("rents").updateOne(
                { _id: febRent._id },
                {
                    $set: {
                        baseRent: newBaseRent,
                        previousBalance: newPreviousBalance,
                        totalPayable: totalPayable,
                        remainingBalance: remainingBalance,
                        paymentStatus: remainingBalance <= 0 ? "Paid" : (febRent.totalPaid > 0 ? "Partially Paid" : "Pending"),
                    }
                }
            );

            console.log("\n✅ February 2026 rent record updated!");
            console.log(`  ID: ${febRent._id}`);
            console.log(`  baseRent: ₹${newBaseRent} (10% increase from ₹5000)`);
            console.log(`  previousBalance: ₹${newPreviousBalance}`);
            console.log(`  totalPayable: ₹${totalPayable}`);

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
        }

        await mongoose.disconnect();
        console.log("\n✅ Disconnected from MongoDB");
        process.exit(0);
    } catch (error) {
        console.error("❌ Error:", error.message);
        process.exit(1);
    }
}

restoreJanRent();
