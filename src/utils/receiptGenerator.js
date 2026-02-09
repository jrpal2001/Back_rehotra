import { Owner } from "../models/users/Owner.model.js";
import moment from "moment-timezone"; // 📦 for IST date handling

/**
 * 🧾 Generate a unique, owner-specific receipt number
 * Formula: REC-{OWNER_CODE}-{PAYMENT_TYPE}-{YYYYMM}-{DD}-{SEQUENCE}
 *
 * @param {string} ownerId - ID of the owner
 * @param {string} type - "RNT" (Rent) or "SDP" (Security Deposit)
 * @param {Date} date - Payment date
 * @returns {Promise<string>} - The generated receipt number
 */
export const generateReceiptNumber = async (ownerId, type, date = new Date()) => {
    try {
        // 1️⃣ Find Owner
        const owner = await Owner.findById(ownerId);
        if (!owner) throw new Error("Owner not found for receipt generation");

        // 2️⃣ Ensure Owner Code exists (Generate if missing)
        if (!owner.ownerCode) {
            // Generate code: "OWN" + last 6 chars of ID (clean & short)
            const idStr = owner._id.toString();
            const codeSuffix = idStr.substring(idStr.length - 6).toUpperCase();
            owner.ownerCode = `OWN${codeSuffix}`;
            // Note: We don't save yet, we'll save atomically with sequence increment
        }

        // 3️⃣ Atomic Increment of Sequence
        // We use findOneAndUpdate to atomically increment and get the NEW value
        // This prevents race conditions where two payments might get same sequence
        const updatedOwner = await Owner.findByIdAndUpdate(
            ownerId,
            {
                $set: { ownerCode: owner.ownerCode }, // Ensure code is saved if we just generated it
                $inc: { currentReceiptSequence: 1 },  // Atomic increment
            },
            { new: true } // Return updated document
        );

        // 4️⃣ Format Components
        const ownerCode = updatedOwner.ownerCode;
        const paymentType = type; // "RNT" or "SDP"

        // Date components (IST)
        const dateIST = moment(date).tz("Asia/Kolkata");
        const yyyymm = dateIST.format("YYYYMM");
        const dd = dateIST.format("DD");

        // Sequence (Zero-padded to 4 digits: 0001, 0002...)
        // Note: If sequence > 9999, it will just be longer (e.g. 10000), which is fine
        const sequence = String(updatedOwner.currentReceiptSequence).padStart(4, "0");

        // 5️⃣ Construct Final String
        const receiptNumber = `REC-${ownerCode}-${paymentType}-${yyyymm}-${dd}-${sequence}`;

        return receiptNumber;
    } catch (error) {
        console.error("❌ Receipt Generation Error:", error);
        throw new Error(`Failed to generate receipt number: ${error.message}`);
    }
};
