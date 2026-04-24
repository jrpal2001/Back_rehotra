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

        // 🔗 Assignment (source of truth for tenant-flat relationship)
        assignment: { type: Schema.Types.ObjectId, ref: "Assignment", default: null },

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

// Pre-save hook: Update Assignment (or Tenant fallback) security deposit totals
securityDepositPaymentSchema.pre("save", async function (next) {
    try {
        // Prefer Assignment if linked
        if (this.assignment) {
            const Assignment = mongoose.model("Assignment");
            const assignment = await Assignment.findById(this.assignment);
            if (!assignment) return next();

            const currentPaid = assignment.securityDeposit?.paidDeposit || 0;
            const totalDeposit = assignment.securityDeposit?.totalDeposit || 0;
            const newPaid = currentPaid + this.amount;

            assignment.securityDeposit = {
                totalDeposit,
                paidDeposit: newPaid,
                remainingDeposit: Math.max(0, totalDeposit - newPaid),
                paymentStatus: newPaid >= totalDeposit ? "Paid" : newPaid > 0 ? "Partially Paid" : "Pending",
                payments: assignment.securityDeposit?.payments || [],
            };

            if (!assignment.securityDeposit.payments.some((p) => p.toString() === this._id?.toString())) {
                assignment.securityDeposit.payments.push(this._id);
            }

            await assignment.save();
            console.log(`📝 Updated assignment ${this.assignment} security deposit: paid=${newPaid}, remaining=${totalDeposit - newPaid}`);
        } else {
            // Backward compat: update Tenant
            const Tenant = mongoose.model("Tenant");
            const tenant = await Tenant.findById(this.tenant);
            if (!tenant) return next();

            const currentPaid = tenant.securityDeposit?.paidDeposit || 0;
            const totalDeposit = tenant.securityDeposit?.totalDeposit || 0;
            const newPaid = currentPaid + this.amount;

            tenant.securityDeposit = {
                ...tenant.securityDeposit,
                paidDeposit: newPaid,
                remainingDeposit: Math.max(0, totalDeposit - newPaid),
                paymentStatus: newPaid >= totalDeposit ? "Paid" : newPaid > 0 ? "Partially Paid" : "Pending",
            };

            if (!tenant.securityDeposit.payments) {
                tenant.securityDeposit.payments = [];
            }
            if (!tenant.securityDeposit.payments.some((p) => p.toString() === this._id?.toString())) {
                tenant.securityDeposit.payments.push(this._id);
            }

            await tenant.save();
            console.log(`📝 Updated tenant ${this.tenant} security deposit: paid=${newPaid}, remaining=${totalDeposit - newPaid}`);
        }

        next();
    } catch (err) {
        console.error("❌ SecurityDepositPayment pre-save error:", err);
        next(err);
    }
});

export default mongoose.model("SecurityDepositPayment", securityDepositPaymentSchema);
