import mongoose from "mongoose";
const { Schema } = mongoose;

const securityDepositPaymentSchema = new Schema(
    {
        // 🔗 Linked entities
        tenant: { type: Schema.Types.ObjectId, ref: "Tenant", required: true },
        flat: { type: Schema.Types.ObjectId, ref: "Flat", required: true },
        building: { type: Schema.Types.ObjectId, ref: "Building", required: true },
        owner: { type: Schema.Types.ObjectId, ref: "Owner", required: true },
        manager: { type: Schema.Types.ObjectId, ref: "Manager", default: null },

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
                "Other",
            ],
            required: true,
        },
        transactionId: { type: String, default: null },
        receiptNumber: { type: String, unique: true, sparse: true }, // 🧾 REC-OWN001-SDP-202502-14-0003
        remarks: { type: String, trim: true },

        // 🧾 Tracking
        receivedBy: { type: String, enum: ["Owner", "Manager"], default: "Owner" },
    },
    { timestamps: true }
);

// Pre-save hook: Update Tenant's security deposit totals
securityDepositPaymentSchema.pre("save", async function (next) {
    try {
        const Tenant = mongoose.model("Tenant");
        const tenant = await Tenant.findById(this.tenant);
        if (!tenant) return next();

        // Update deposit totals
        const currentPaid = tenant.securityDeposit?.paidDeposit || 0;
        const totalDeposit = tenant.securityDeposit?.totalDeposit || 0;
        const newPaid = currentPaid + this.amount;

        tenant.securityDeposit = {
            ...tenant.securityDeposit,
            paidDeposit: newPaid,
            remainingDeposit: Math.max(0, totalDeposit - newPaid),
            paymentStatus: newPaid >= totalDeposit ? "Paid" : newPaid > 0 ? "Partially Paid" : "Pending",
        };

        // Add payment reference
        if (!tenant.securityDeposit.payments) {
            tenant.securityDeposit.payments = [];
        }
        if (!tenant.securityDeposit.payments.some((p) => p.toString() === this._id?.toString())) {
            tenant.securityDeposit.payments.push(this._id);
        }

        await tenant.save();
        console.log(`📝 Updated tenant ${this.tenant} security deposit: paid=${newPaid}, remaining=${totalDeposit - newPaid}`);

        next();
    } catch (err) {
        console.error("❌ SecurityDepositPayment pre-save error:", err);
        next(err);
    }
});

export default mongoose.model("SecurityDepositPayment", securityDepositPaymentSchema);
