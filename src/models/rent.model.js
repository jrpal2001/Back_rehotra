import mongoose from "mongoose";
import moment from "moment"; // 📦 for date calculations
const { Schema } = mongoose;

const rentSchema = new Schema(
  {
    // 🔗 Linked entities
    tenant: { type: Schema.Types.ObjectId, ref: "Tenant", required: true },
    flat: { type: Schema.Types.ObjectId, ref: "Flat", required: true },
    building: { type: Schema.Types.ObjectId, ref: "Building", required: true },
    owner: { type: Schema.Types.ObjectId, ref: "Owner", required: true },
    manager: { type: Schema.Types.ObjectId, ref: "Manager", default: null },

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
    rentStartDate: { type: Date, required: true },
    rentEndDate: { type: Date, required: true },

    // 💰 Rent details
    baseRent: { type: Number, required: true },
    previousBalance: { type: Number, default: 0 },
    maintenanceCharges: { type: Number, default: 0 }, // From Flat.maintenanceCharges (separate)
    expenses: { type: Number, default: 0 }, // Only from FlatExpense with addEveryMonth: true
    totalPayable: { type: Number, default: 0 }, // baseRent + previousBalance + maintenanceCharges + expenses

    // 📅 Payment tracking
    totalPaid: { type: Number, default: 0 },
    remainingBalance: { type: Number, default: 0 },
    paymentStatus: {
      type: String,
      enum: ["Pending", "Partially Paid", "Paid", "Overdue"],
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

//
// 🧠 Step 1: Core calculations before saving
//
rentSchema.pre("save", function (next) {
  try {
    // Calculate total payable (base + previous + maintenanceCharges + expenses)
    this.totalPayable = this.baseRent + this.previousBalance + (this.maintenanceCharges || 0) + this.expenses;

    // Remaining balance logic
    this.remainingBalance = Math.max(0, this.totalPayable - this.totalPaid);

    // Update payment status
    if (this.totalPaid >= this.totalPayable) {
      this.paymentStatus = "Paid";
    } else if (this.totalPaid > 0) {
      this.paymentStatus = "Partially Paid";
    } else {
      // Check for Overdue (Only if totalPaid is 0)
      const now = new Date();
      if (this.rentDueDate && now > this.rentDueDate) {
        this.paymentStatus = "Overdue";
      } else {
        this.paymentStatus = "Pending";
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
// ⚡ Step 2: Auto Rent Increase Logic (applied when saving a new rent or monthly refresh)
//
rentSchema.pre("save", async function (next) {
  try {
    const Tenant = mongoose.model("Tenant");
    const tenant = await Tenant.findById(this.tenant).populate("flat", "flatNumber");
    if (!tenant || !tenant.conditions) return next();

    const {
      rentIncreaseAfterMonths,
      rentStartDate,
      lastIncreaseDate,
      rentIncreaseType,
      rentIncreaseValue,
    } = tenant.conditions;

    // Calculate months since last increase
    const lastDate = lastIncreaseDate || rentStartDate;
    const monthsPassed = moment().diff(moment(lastDate), "months");

    if (monthsPassed >= rentIncreaseAfterMonths) {
      // Import helper only when needed (avoids circular import)
      const { calculateRentIncrease } = await import("../utils/rentUtils.js");

      const previousRent = tenant.rentAmount;
      const newRent = calculateRentIncrease(tenant);

      // ✅ Apply updated rent to this month's record
      this.baseRent = newRent;

      // ✅ Record rent change history
      const rentIncreaseRecord = {
        previousRent,
        newRent,
        increaseType: rentIncreaseType,
        increaseValue: rentIncreaseValue,
        increasedOn: new Date(),
      };

      // ✅ Update tenant directly (atomic update)
      await Tenant.findByIdAndUpdate(tenant._id, {
        $set: {
          rentAmount: newRent,
          "conditions.lastIncreaseDate": new Date(),
        },
        $push: { rentIncreaseHistory: rentIncreaseRecord },
      });

      // 📱 Send notification about rent increase
      try {
        const { notifyYearlyRentIncrease } = await import("../services/notification.service.js");
        await notifyYearlyRentIncrease(
          tenant.owner,
          tenant.manager,
          tenant._id,
          tenant.flat?.flatNumber || "Unknown",
          newRent
        );
        console.log(`📱 Rent increase notification sent for Flat ${tenant.flat?.flatNumber}: ₹${previousRent} → ₹${newRent}`);
      } catch (notifyErr) {
        console.error("⚠️ Rent increase notification failed:", notifyErr.message);
      }
    }

    next();
  } catch (err) {
    console.error("❌ Rent auto-increase error:", err);
    next(err);
  }
});

export default mongoose.model("Rent", rentSchema);
