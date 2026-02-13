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

        /* [PREVIOUS PATTERN START]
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
        const updatedOwnerOld = await Owner.findByIdAndUpdate(
            ownerId,
            {
                $set: { ownerCode: owner.ownerCode }, // Ensure code is saved if we just generated it
                $inc: { currentReceiptSequence: 1 },  // Atomic increment
            },
            { new: true } // Return updated document
        );

        // 4️⃣ Format Components
        const ownerCode = updatedOwnerOld.ownerCode;
        const paymentType = type; // "RNT" or "SDP"

        // Date components (IST)
        const dateISTOld = moment(date).tz("Asia/Kolkata");
        const yyyymmOld = dateISTOld.format("YYYYMM");
        const ddOld = dateISTOld.format("DD");

        // Sequence (Zero-padded to 4 digits: 0001, 0002...)
        // Note: If sequence > 9999, it will just be longer (e.g. 10000), which is fine
        const sequenceOld = String(updatedOwnerOld.currentReceiptSequence).padStart(4, "0");

        // 5️⃣ Construct Final String
        const receiptNumberOld = `REC-${ownerCode}-${paymentType}-${yyyymmOld}-${ddOld}-${sequenceOld}`;
        
        return receiptNumberOld;
        [PREVIOUS PATTERN END] */

        // [NEW PATTERN START]
        // 2️⃣ Atomic Increment of Sequence
        const updatedOwner = await Owner.findByIdAndUpdate(
            ownerId,
            { $inc: { currentReceiptSequence: 1 } },
            { new: true }
        );

        // 3️⃣ Generate 3 Characters from Name
        // Multi-word (e.g. "jyotiranjan pal"): first 2 of first word + first of last = "jyp"
        // Single word (e.g. "jyotiranjan"): first 3 letters = "jyo"
        const fullName = updatedOwner.fullName ? updatedOwner.fullName.trim() : "OWNER";
        const words = fullName.split(/\s+/).filter((w) => w.length > 0);
        let randomChars = "";

        if (words.length >= 2) {
            const firstWord = words[0].replace(/[^a-zA-Z]/g, "");
            const lastWord = words[words.length - 1].replace(/[^a-zA-Z]/g, "");
            randomChars = (firstWord.slice(0, 2) + lastWord.slice(0, 1)).toLowerCase();
        } else if (words.length === 1) {
            const single = words[0].replace(/[^a-zA-Z]/g, "");
            randomChars = single.slice(0, 3).toLowerCase();
        } else {
            randomChars = "own";
        }
        randomChars = randomChars.padEnd(3, "x").slice(0, 3);

        // 4️⃣ Format Components (IST Date)
        const dateIST = moment(date).tz("Asia/Kolkata");
        const yyyymm = dateIST.format("YYYYMM");
        const dd = dateIST.format("DD");
        const sequence = String(updatedOwner.currentReceiptSequence).padStart(4, "0");

        // 5️⃣ Construct Final String
        // const receiptNumber = `REC-${ownerCode}-${paymentType}-${yyyymm}-${dd}-${sequence}`;
        const receiptNumber = `${randomChars}-${yyyymm}${dd}-${sequence}`;

        return receiptNumber;
        // [NEW PATTERN END]
    } catch (error) {
        console.error("❌ Receipt Generation Error:", error);
        throw new Error(`Failed to generate receipt number: ${error.message}`);
    }
};
