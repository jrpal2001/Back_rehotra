/**
 * Quick script to delete a specific rent record
 * Run: node scripts/deleteRent.js
 */
import mongoose from "mongoose";
import dotenv from "dotenv";
dotenv.config();

const RENT_ID = "698393ad6caac1c297013526";

async function deleteRent() {
    try {
        await mongoose.connect(process.env.DB_URL);
        console.log("✅ Connected to MongoDB");

        const result = await mongoose.connection.db
            .collection("rents")
            .deleteOne({ _id: new mongoose.Types.ObjectId(RENT_ID) });

        if (result.deletedCount === 1) {
            console.log(`🗑️  Deleted rent record: ${RENT_ID}`);
        } else {
            console.log(`⚠️  Rent record not found: ${RENT_ID}`);
        }

        await mongoose.disconnect();
        console.log("✅ Disconnected from MongoDB");
        process.exit(0);
    } catch (error) {
        console.error("❌ Error:", error.message);
        process.exit(1);
    }
}

deleteRent();
