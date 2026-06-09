import mongoose from "mongoose";
const { Schema } = mongoose;

const paymentSchema = new Schema(
  {
    // 🔗 Linked entities
    rent: { type: Schema.Types.ObjectId, ref: "Rent", required: true },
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
    receiptNumber: { type: String, unique: true, sparse: true }, // 🧾 REC-OWN001-RNT-202502-13-0001
    remarks: { type: String, trim: true },

    // 🧾 Tracking
    receivedBy: { type: String, enum: ["Owner", "Manager"], default: "Owner" },

    // 💸 Carry-forward (if overpaid)
    carryForwardAmount: { type: Number, default: 0 },
  },
  { timestamps: true }
);

//
// 🧠 Pre-save: Auto-update Rent totals
//
paymentSchema.pre("save", async function (next) {
  try {
    const Rent = mongoose.model("Rent");
    const rent = await Rent.findById(this.rent);
    if (!rent) return next();

    // 1️⃣ Update totals
    rent.totalPaid += this.amount;
    rent.lastPaymentDate = this.paymentDate;

    // 2️⃣ Calculate remaining
    rent.remainingBalance = Math.max(0, rent.totalPayable - rent.totalPaid);

    // 3️⃣ Update payment status
    if (rent.totalPaid >= rent.totalPayable) {
      rent.paymentStatus = "Paid";
    } else if (rent.totalPaid > 0) {
      rent.paymentStatus = "Partially Paid";
    } else {
      rent.paymentStatus = "Pending";
    }

    // 4️⃣ Handle overpayment (advance)
    if (rent.totalPaid > rent.totalPayable) {
      this.carryForwardAmount = rent.totalPaid - rent.totalPayable;
      rent.remainingBalance = 0;
    }

    // 5️⃣ Add payment reference (avoid duplicates)
    if (!rent.payments.some((p) => p.toString() === this._id?.toString())) {
      rent.payments.push(this._id);
    }

    await rent.save();

    // ✅ CASCADE: Recalculate all subsequent rents after this one
    const subsequentRents = await Rent.find({
      status: "Active",
      rentStartDate: { $gt: rent.rentStartDate },
      ...(rent.assignment ? { assignment: rent.assignment } : { flat: rent.flat, tenant: rent.tenant }),
    }).sort({ rentStartDate: 1 });

    let prevBalance;
    if (rent.carryForwardBalance > 0) {
      prevBalance = -(rent.carryForwardBalance); // 💸 Pass credit as negative balance
    } else {
      prevBalance = (rent.totalPayable || 0) - (rent.totalPaid || 0); // 📈 Pass debt as positive balance (handles overpayments too)
    }

    for (const futureRent of subsequentRents) {
      const oldPrev = futureRent.previousBalance || 0;
      if (Math.abs(oldPrev - prevBalance) > 0.01) {
        futureRent.previousBalance = prevBalance;
        // Note: pre('save') on Rent model will handle the totalPayable/carryForwardBalance split
        await futureRent.save();
        console.log(`🔄 [Payment Cascade] ${futureRent.month} ${futureRent.year}: previousBalance ${oldPrev} → ${prevBalance}`);
      }

      // Prepare for next month in the loop
      if (futureRent.carryForwardBalance > 0) {
        prevBalance = -(futureRent.carryForwardBalance);
      } else {
        prevBalance = (futureRent.totalPayable || 0) - (futureRent.totalPaid || 0);
      }
    }

    // 6️⃣ Update Assignment's rentStatus (or Tenant for backward compat)
    if (this.assignment) {
      const Assignment = mongoose.model("Assignment");
      await Assignment.findByIdAndUpdate(this.assignment, {
        rentStatus: rent.paymentStatus,
      });
      console.log(`📝 Updated assignment ${this.assignment} rentStatus to ${rent.paymentStatus}`);
    } else {
      // Backward compat: update Tenant's rentStatus
      const Tenant = mongoose.model("Tenant");
      await Tenant.findByIdAndUpdate(rent.tenant, {
        rentStatus: rent.paymentStatus,
      });
      console.log(`📝 Updated tenant ${rent.tenant} rentStatus to ${rent.paymentStatus}`);
    }

    next();
  } catch (err) {
    console.error("❌ Payment pre-save error:", err);
    next(err);
  }
});

export default mongoose.model("Payment", paymentSchema);
