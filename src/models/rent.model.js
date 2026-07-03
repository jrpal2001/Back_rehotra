import mongoose from "mongoose";
import moment from "moment-timezone"; // 📦 for IST date calculations
const { Schema } = mongoose;

const rentSchema = new Schema(
  {
    // 🔗 Linked entities
    tenant: { type: Schema.Types.ObjectId, ref: "Tenant", required: true },
    flat: { type: Schema.Types.ObjectId, ref: "Flat", required: true },
    building: { type: Schema.Types.ObjectId, ref: "Building", required: true },
    owner: { type: Schema.Types.ObjectId, ref: "Owner", required: true },
    manager: { type: Schema.Types.ObjectId, ref: "Manager", default: null },

    // 🔗 Assignment (source of truth for tenant-flat relationship)
    assignment: { type: Schema.Types.ObjectId, ref: "Assignment", default: null },

    // 📋 Denormalized fields (snapshot at creation time for historical accuracy)
    flatNumber: { type: String, default: null },
    buildingName: { type: String, default: null },

    // 🗓️ Rent period
    month: {
      type: String,
      enum: [
        "January", "February", "March", "April", "May", "June",
        "July", "August", "September", "October", "November", "December",
      ],
      required: true,
    },
    year: { type: Number, required: true },
    
    // 📊 Report Period (Adjusted for Prepaid vs Postpaid)
    reportMonth: {
      type: String,
      enum: [
        "January", "February", "March", "April", "May", "June",
        "July", "August", "September", "October", "November", "December",
      ],
      required: false, // Make it optional temporarily for backward compatibility until migration runs
    },
    reportYear: { type: Number, required: false },
    rentStartDate: { type: Date, required: true },
    rentEndDate: { type: Date, required: true },

    // 💰 Rent details
    baseRent: { type: Number, required: true },
    previousBalance: { type: Number, default: 0 },
    maintenanceCharges: { type: Number, default: 0 }, // From Flat.maintenanceCharges (separate)
    expenses: { type: Number, default: 0 }, // Only from FlatExpense with addEveryMonth: true
    discountAmount: { type: Number, default: 0, min: 0 }, // Manual monthly discount
    lateFeeAmount: { type: Number, default: 0 }, // Total late fees accumulated THIS month
    totalPayable: { type: Number, default: 0 }, // baseRent + previousBalance + maintenanceCharges + expenses + lateFeeAmount - discount
    carryForwardBalance: { type: Number, default: 0 }, // 💸 NEW: Credit balance to be applied to the next month if totalPayable < 0

    // 📅 Payment tracking
    totalPaid: { type: Number, default: 0 },
    remainingBalance: { type: Number, default: 0 },
    paidByAdvance: { type: Boolean, default: false }, // ✅ True when rent is covered by previous overpayment credit
    paymentStatus: {
      type: String,
      enum: ["Pending", "Partially Paid", "Paid", "Late Paid", "Overdue"],
      default: "Pending",
    },

    // 📊 Rent record status (Active, Cancelled when tenant unassigned, Archived for historical)
    status: {
      type: String,
      enum: ["Active", "Cancelled", "Archived"],
      default: "Active",
    },

    // 📆 Due & delay info
    rentDueDate: { type: Date, required: true },
    lastPaymentDate: { type: Date, default: null },
    delayDays: { type: Number, default: 0 },
    nextLateFeeDate: { type: Date, default: null }, // When the cron should apply the next fee

    // 🧾 Notes
    remarks: { type: String, trim: true },

    // 💳 Linked payments
    payments: [{ type: Schema.Types.ObjectId, ref: "Payment" }],
  },
  { timestamps: true }
);

//
// ✅ Index (includes flat to support unique rent per tenant+flat+month+year)
//
rentSchema.index({ tenant: 1, flat: 1, month: 1, year: 1 });
rentSchema.index({ status: 1 }); // For filtering active rents

// 📊 Reporting Indexes
rentSchema.index({ building: 1, reportMonth: 1, reportYear: 1 });
rentSchema.index({ owner: 1, reportMonth: 1, reportYear: 1 });
rentSchema.index({ manager: 1, reportMonth: 1, reportYear: 1 });

//
// 🧠 Step 1: Core calculations before saving
//
rentSchema.pre("save", function (next) {
  try {
    // 💰 NEW LOGIC: Support credits (negative raw totals)
    const rawTotal = 
      Number(this.baseRent || 0) +
      Number(this.previousBalance || 0) +
      Number(this.maintenanceCharges || 0) +
      Number(this.expenses || 0) +
      Number(this.lateFeeAmount || 0) -
      Number(this.discountAmount || 0);

    if (rawTotal <= 0) {
      // 💸 Credit situation: overpayment from previous months covers all current charges
      this.carryForwardBalance = Math.abs(rawTotal);
      this.totalPayable = 0;
      this.remainingBalance = 0;
      this.paymentStatus = "Paid";

      // ✅ If no actual payment was made and previous credit covers it → paidByAdvance
      if (!this.lastPaymentDate && this.previousBalance < 0) {
        this.paidByAdvance = true;
      }
    } else {
      // 📈 Normal situation: charges exceed or match credits
      this.carryForwardBalance = 0;
      this.totalPayable = rawTotal;
      this.remainingBalance = Math.max(0, this.totalPayable - Number(this.totalPaid || 0));
      this.paidByAdvance = false; // Not covered by advance

      // Update payment status
      if (this.totalPaid >= this.totalPayable) {
        // ✅ Check if paid AFTER the due date → "Late Paid"
        if (this.lastPaymentDate && this.rentDueDate) {
          const dueDateEndOfDay = moment(this.rentDueDate).tz("Asia/Kolkata").endOf("day").toDate();
          if (this.lastPaymentDate > dueDateEndOfDay) {
            this.paymentStatus = "Late Paid";
          } else {
            this.paymentStatus = "Paid";
          }
        } else {
          this.paymentStatus = "Paid";
        }
      } else if (this.totalPaid > 0) {
        this.paymentStatus = "Partially Paid";
      } else {
        // Check for Overdue (Only if totalPaid is 0)
        const now = new Date();
        const dueDateEndOfDay = moment(this.rentDueDate).tz("Asia/Kolkata").endOf("day").toDate();
        if (this.rentDueDate && now > dueDateEndOfDay) {
          this.paymentStatus = "Overdue";
        } else {
          this.paymentStatus = "Pending";
        }
      }
    }

    // Delay days (if rent was paid after due date)
    if (this.lastPaymentDate && this.rentDueDate) {
      const diff = this.lastPaymentDate - this.rentDueDate;
      this.delayDays = diff > 0 ? Math.ceil(diff / (1000 * 60 * 60 * 24)) : 0;
    }

    next();
  } catch (err) {
    console.error("❌ Rent pre-save calc error:", err);
    next(err);
  }
});

// 
// ⚡ Step 2: Auto Rent Increase Logic REMOVED
// Logic is now centralized in rent.controller.js to handle Postpaid delays correctly
//

export default mongoose.model("Rent", rentSchema);
