
import mongoose from 'mongoose';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load .env from parent directory
dotenv.config({ path: path.join(__dirname, '../.env') });

import Rent from '../src/models/rent.model.js';
import { Tenant } from '../src/models/users/Tenant.model.js';

const connectDB = async () => {
    try {
        await mongoose.connect(process.env.MONGODB_URI, { dbName: process.env.DB_NAME });
        console.log(`MongoDB Connected to ${process.env.DB_NAME}`);
    } catch (error) {
        console.error('MongoDB Connection Error:', error);
        process.exit(1);
    }
};

const debugRent = async () => {
    await connectDB();

    const tenantId = "698981122f8af1fa356d61b6"; // Sipu
    const rentId = "698983fd2f8af1fa356d68e6"; // The February rent showing 900 prev balance

    console.log(`\n🔍 Debugging Rent Calculation for Tenant ID: ${tenantId}`);

    // Check if Tenant exists
    const tenantCheck = await Tenant.findById(tenantId);
    if (!tenantCheck) {
        console.error(`❌ Tenant with ID ${tenantId} NOT FOUND in DB.`);
        // Try to find by name "Sipu" to see if ID changed?
        const sipu = await Tenant.findOne({ fullName: "Sipu" });
        if (sipu) {
            console.log(`💡 Found Tenant 'Sipu' with ID: ${sipu._id}. Please update script.`);
        }
        process.exit(1);
    } else {
        console.log(`✅ Tenant Found: ${tenantCheck.fullName}`);
    }

    // Fetch the target rent
    const currentRent = await Rent.findById(rentId);
    if (!currentRent) {
        console.error(`❌ Target Rent ${rentId} not found!`);
        console.log("Listing ALL rents for this tenant:");
        const allRents = await Rent.find({ tenant: tenantId }).sort({ rentStartDate: 1 });
        if (allRents.length === 0) console.log("   (No rents found for this tenant)");
        allRents.forEach(r => {
            console.log(`   - ID: ${r._id}, Month: ${r.month}, Start: ${r.rentStartDate}, Status: ${r.status}, PrevBal: ${r.previousBalance}, Payable: ${r.totalPayable}`);
        });
        process.exit(1);
    }

    console.log(`\n📄 Current Rent Record (${currentRent._id}):`);
    console.log(`- Month: ${currentRent.month} ${currentRent.year}`);
    console.log(`- Start Date: ${currentRent.rentStartDate}`);
    console.log(`- Prev Balance (DB): ${currentRent.previousBalance}`);
    console.log(`- Total Payable: ${currentRent.totalPayable}`);

    // Fetch Previous Rents
    const previousRents = await Rent.find({
        tenant: tenantId,
        // flat: currentRent.flat, // Let's check without flat constraint first to be sure
        status: "Active",
        rentStartDate: { $lt: currentRent.rentStartDate },
    }).sort({ rentStartDate: 1 });

    console.log(`\n📚 Found ${previousRents.length} Previous Active Rents:`);

    let calculatedArrears = 0;

    previousRents.forEach(r => {
        const remaining = (r.totalPayable || 0) - (r.totalPaid || 0);
        calculatedArrears += remaining;
        console.log(`   - Rent ${r._id} (${r.month}): Payable ${r.totalPayable} - Paid ${r.totalPaid} = Remaining ${remaining}. (Flat: ${r.flat})`);
    });

    console.log(`\n💰 Calculated Arrears (Expected PrevBalance): ${calculatedArrears}`);
    console.log(`❌ DB PrevBalance: ${currentRent.previousBalance}`);

    if (calculatedArrears !== currentRent.previousBalance) {
        console.log(`\n⚠️ MISMATCH DETECTED! Updating...`);
        // Simulate update
        const newTotal = (currentRent.baseRent || 0) + calculatedArrears + (currentRent.maintenanceCharges || 0) + (currentRent.expenses || 0);
        console.log(`   New Total Payable would be: ${newTotal}`);
    } else {
        console.log(`\n✅ Matches! No update needed.`);
    }

    // Check if flat filter was the issue
    const flatSpecificPrevious = await Rent.find({
        tenant: tenantId,
        flat: currentRent.flat,
        status: "Active",
        rentStartDate: { $lt: currentRent.rentStartDate },
    });
    console.log(`\n(Debugging Filter) Previous rents matching specific flat ${currentRent.flat}: ${flatSpecificPrevious.length}`);


    await mongoose.connection.close();
};

debugRent();
