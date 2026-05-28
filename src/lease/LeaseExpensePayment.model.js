import mongoose from "mongoose";
const { Schema } = mongoose;

/**
 * 💳 Lease Expense Payment Model
 * Tracks every bulk payment transaction against standalone lease expenses
 * (when maintenanceIncluded === false).
 *
 * Each record logs:
 * - The total amount paid in one transaction
 * - A distributions array showing exactly which expenses were touched,
 *   how much was applied to each, and whether each expense was fully paid
 * - Summary totals for reporting
 */

const leaseExpensePaymentSchema = new Schema(
  {
    // 🔗 Core References
    leaseAgreement: { type: Schema.Types.ObjectId, ref: "LeaseAgreement", required: true },
    tenant: { type: Schema.Types.ObjectId, ref: "Tenant", required: true },
    flat: { type: Schema.Types.ObjectId, ref: "Flat", required: true },
    owner: { type: Schema.Types.ObjectId, ref: "Owner", required: true },
    manager: { type: Schema.Types.ObjectId, ref: "Manager", default: null },

    // 💰 Payment Details
    amount: { type: Number, required: true, min: 1 }, // total amount paid in this transaction
    paymentDate: { type: Date, required: true, default: Date.now },
    paymentMode: {
      type: String,
      enum: ["Cash", "UPI", "PhonePe", "Google Pay", "Paytm", "Bank Transfer", "Cheque", "Other"],
      required: true,
    },
    transactionId: { type: String, default: null },
    paymentNote: { type: String, trim: true, default: null },
    receiptNumber: { type: String, unique: true, sparse: true },
    receivedBy: { type: String, enum: ["Owner", "Manager"], default: "Owner" },

    // 📊 Distribution Breakdown — which expenses this payment touched
    distributions: [
      {
        expense: { type: Schema.Types.ObjectId, ref: "LeaseExpense", required: true },
        serviceType: { type: String },       // snapshot for reports
        expenseAmount: { type: Number },      // original expense amount
        amountApplied: { type: Number },      // how much of this payment went to this expense
        expenseFullyPaid: { type: Boolean },  // did this distribution fully pay off the expense?
      },
    ],

    // 📈 Summary at time of payment (for reports)
    totalExpensesBefore: { type: Number, default: 0 }, // total pending before payment
    totalExpensesAfter: { type: Number, default: 0 },  // total pending after payment
  },
  { timestamps: true }
);

// ✅ Indexes
leaseExpensePaymentSchema.index({ leaseAgreement: 1, paymentDate: -1 });
leaseExpensePaymentSchema.index({ tenant: 1, paymentDate: -1 });

export const LeaseExpensePayment = mongoose.model("LeaseExpensePayment", leaseExpensePaymentSchema);
export default LeaseExpensePayment;
