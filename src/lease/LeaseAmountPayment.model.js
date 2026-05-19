import mongoose from "mongoose";
const { Schema } = mongoose;

/**
 * 💵 Lease Amount Payment Model
 * Tracks flexible payments toward the total lease amount.
 * Pattern: Same as SecurityDepositPayment — any time, any amount within lease period.
 */

const leaseAmountPaymentSchema = new Schema(
  {
    // 🔗 Linked entities
    tenant: { type: Schema.Types.ObjectId, ref: "Tenant", required: true },
    flat: { type: Schema.Types.ObjectId, ref: "Flat", required: true },
    building: { type: Schema.Types.ObjectId, ref: "Building", required: true },
    owner: { type: Schema.Types.ObjectId, ref: "Owner", required: true },
    manager: { type: Schema.Types.ObjectId, ref: "Manager", default: null },

    // 🔗 Lease Agreement (source of truth)
    leaseAgreement: { type: Schema.Types.ObjectId, ref: "LeaseAgreement", required: true },

    // 💵 Payment info
    paymentDate: { type: Date, required: true, default: Date.now },
    amount: { type: Number, required: true, min: 1 },
    paymentMethod: {
      type: String,
      enum: [
        "Cash",
        "UPI",
        "PhonePe",
        "Google Pay",
        "Paytm",
        "Bank Transfer",
        "Cheque",
        "Other",
      ],
      required: true,
    },
    transactionId: { type: String, default: null },
    receiptNumber: { type: String, unique: true, sparse: true },
    remarks: { type: String, trim: true },

    // 🧾 Tracking
    receivedBy: { type: String, enum: ["Owner", "Manager"], default: "Owner" },
  },
  { timestamps: true }
);

// Pre-save hook: Update LeaseAgreement totals (same pattern as SecurityDepositPayment)
leaseAmountPaymentSchema.pre("save", async function (next) {
  try {
    if (this.leaseAgreement) {
      const LeaseAgreement = mongoose.model("LeaseAgreement");
      const lease = await LeaseAgreement.findById(this.leaseAgreement);
      if (!lease) return next();

      const currentPaid = lease.leaseAmountPaid || 0;
      const totalAmount = lease.leaseAmount || 0;
      const newPaid = currentPaid + this.amount;

      lease.leaseAmountPaid = newPaid;
      lease.leaseAmountRemaining = Math.max(0, totalAmount - newPaid);
      lease.leasePaymentStatus =
        newPaid >= totalAmount ? "Paid" : newPaid > 0 ? "Partially Paid" : "Pending";

      if (!lease.leasePayments.some((p) => p.toString() === this._id?.toString())) {
        lease.leasePayments.push(this._id);
      }

      await lease.save();
      console.log(
        `📝 Updated lease ${this.leaseAgreement} amount: paid=${newPaid}, remaining=${totalAmount - newPaid}`
      );
    }

    next();
  } catch (err) {
    console.error("❌ LeaseAmountPayment pre-save error:", err);
    next(err);
  }
});

export const LeaseAmountPayment = mongoose.model("LeaseAmountPayment", leaseAmountPaymentSchema);
export default LeaseAmountPayment;
