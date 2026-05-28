import mongoose from "mongoose";
const { Schema } = mongoose;

/**
 * 🏗️ Maintenance Payment Model
 * Tracks scheduled maintenance charge installments for a LeaseAgreement.
 * Only generated if terms.maintenanceIncluded === true.
 * Late fees are applied ONLY to these, not to leaseAmount payments.
 */

export const MAINTENANCE_PAYMENT_STATUSES = Object.freeze([
  "Pending",
  "Paid",
  "Partially Paid",
  "Overdue",
  "Late Paid",
]);

const maintenancePaymentSchema = new Schema(
  {
    // 🔗 Core References
    leaseAgreement: {
      type: Schema.Types.ObjectId,
      ref: "LeaseAgreement",
      required: true,
    },
    tenant: { type: Schema.Types.ObjectId, ref: "Tenant", required: true },
    flat: { type: Schema.Types.ObjectId, ref: "Flat", required: true },

    // 📊 Installment Info
    installmentNumber: { type: Number, required: true }, // 1, 2, 3, ...
    dueDate: { type: Date, required: true },

    // 💰 Amount Breakdown
    maintenanceAmount: { type: Number, required: true }, // the maintenance charge for this period
    lateFeeAmount: { type: Number, default: 0 }, // calculated late fee (only for maintenanceAmount)
    expensesTotal: { type: Number, default: 0 }, // sum of all merged LeaseExpenses for this period
    previousBalance: { type: Number, default: 0 }, // unpaid balance carried over from prior month
    discountAmount: { type: Number, default: 0, min: 0 }, // Manual discount applied by Owner/Manager
    totalPayable: { type: Number, required: true }, // maintenanceAmount + lateFeeAmount + expensesTotal + previousBalance - discountAmount
    totalPaid: { type: Number, default: 0 },
    remainingBalance: { type: Number, default: 0 },

    // 🧾 Linked Expenses (only when maintenanceIncluded: true)
    expenses: [{ type: Schema.Types.ObjectId, ref: "LeaseExpense" }],

    // 📊 Status
    status: {
      type: String,
      enum: MAINTENANCE_PAYMENT_STATUSES,
      default: "Pending",
    },

    // 📅 Payment Tracking
    paymentDate: { type: Date, default: null },
    paymentMode: {
      type: String,
      enum: ["Cash", "UPI", "PhonePe", "Google Pay", "Paytm", "Bank Transfer", "Cheque", "Other"],
      default: null,
    },
    transactionId: { type: String, default: null },
    paymentNote: { type: String, default: null },
    receiptNumber: { type: String, unique: true, sparse: true },

    // ⏰ Late Fee Details
    delayDays: { type: Number, default: 0 },
    lateFeeApplied: { type: Boolean, default: false },

    // 📜 Period covered
    periodLabel: { type: String }, // e.g., "Jan 2026", "Q1 2026", "2026"
    month: { type: String },
    year: { type: Number },
    startDate: { type: Date },
    endDate: { type: Date },
  },
  { timestamps: true }
);

// ✅ Indexes
maintenancePaymentSchema.index({ leaseAgreement: 1, installmentNumber: 1 });
maintenancePaymentSchema.index({ tenant: 1, status: 1 });
maintenancePaymentSchema.index({ dueDate: 1, status: 1 });

// 🧠 Pre-save: auto-calculate totalPayable, remainingBalance and status
maintenancePaymentSchema.pre("save", function (next) {
  // totalPayable = maintenanceAmount + lateFeeAmount + expensesTotal + previousBalance - discountAmount
  // previousBalance can be negative (credit from overpayment carry-forward)
  const rawTotal = (this.maintenanceAmount || 0) + (this.lateFeeAmount || 0) + (this.expensesTotal || 0) + (this.previousBalance || 0) - (this.discountAmount || 0);
  this.totalPayable = Math.max(0, rawTotal);
  this.remainingBalance = Math.max(0, this.totalPayable - (this.totalPaid || 0));

  if (this.totalPayable === 0 && rawTotal <= 0) {
    // Fully covered by carry-forward credit — mark as Paid
    this.status = this.delayDays > 0 ? "Late Paid" : "Paid";
  } else if (this.totalPaid >= this.totalPayable && this.totalPayable > 0) {
    this.status = this.delayDays > 0 ? "Late Paid" : "Paid";
  } else if (this.totalPaid > 0 && this.totalPaid < this.totalPayable) {
    this.status = "Partially Paid";
  } else {
    // totalPaid === 0 && totalPayable > 0
    const now = new Date();
    if (this.dueDate && now > this.dueDate) {
      this.status = "Overdue";
    } else {
      this.status = "Pending";
    }
  }

  next();
});

export const MaintenancePayment = mongoose.model("MaintenancePayment", maintenancePaymentSchema);
export default MaintenancePayment;
