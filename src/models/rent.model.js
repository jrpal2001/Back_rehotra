import mongoose from "mongoose";
const { Schema } = mongoose;

const rentSchema = new Schema(
  {
    // 🔗 Linked entities
    tenant: { type: Schema.Types.ObjectId, ref: "Tenant", required: true },
    flat: { type: Schema.Types.ObjectId, ref: "Flat", required: true },
    building: { type: Schema.Types.ObjectId, ref: "Building", required: true },
    owner: { type: Schema.Types.ObjectId, ref: "Owner", required: true },
    manager: { type: Schema.Types.ObjectId, ref: "Manager", default: null },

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
    baseRent: { type: Number, required: true }, // e.g. ₹19,900
    previousBalance: { type: Number, default: 0 }, // unpaid from last month
    expenses: { type: Number, default: 0 }, // maintenance, services, etc.
    totalPayable: { type: Number, default: 0 }, // auto-calculated

    // 📅 Payment tracking
    totalPaid: { type: Number, default: 0 },
    remainingBalance: { type: Number, default: 0 },
    paymentStatus: {
      type: String,
      enum: ["Pending", "Partially Paid", "Paid", "Overdue"],
      default: "Pending",
    },

    // 📆 Due and delay info
    rentDueDate: { type: Date, required: true },
    lastPaymentDate: { type: Date, default: null },
    delayDays: { type: Number, default: 0 },

    // 📜 Notes
    remarks: { type: String, trim: true },

    // 💳 Linked payments
    payments: [{ type: Schema.Types.ObjectId, ref: "Payment" }],
  },
  { timestamps: true }
);

// ✅ Index to ensure unique record per tenant per month
rentSchema.index({ tenant: 1, month: 1, year: 1 }, { unique: true });

// 🧠 Auto calculations before saving
rentSchema.pre("save", function (next) {
  // calculate total payable
  this.totalPayable = this.baseRent + this.previousBalance + this.expenses;
  // calculate remaining
  this.remainingBalance = Math.max(0, this.totalPayable - this.totalPaid);

  // update payment status
  if (this.totalPaid >= this.totalPayable) this.paymentStatus = "Paid";
  else if (this.totalPaid > 0) this.paymentStatus = "Partially Paid";
  else this.paymentStatus = "Pending";

  // delay calculation
  if (this.lastPaymentDate && this.rentDueDate) {
    const diff = this.lastPaymentDate - this.rentDueDate;
    this.delayDays = diff > 0 ? Math.ceil(diff / (1000 * 60 * 60 * 24)) : 0;
  }

  next();
});

export default mongoose.model("Rent", rentSchema);
