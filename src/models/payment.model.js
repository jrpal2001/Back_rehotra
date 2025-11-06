import mongoose from "mongoose";
const { Schema } = mongoose;

const paymentSchema = new Schema(
  {
    // 🔗 Linked to rent & people
    rent: { type: Schema.Types.ObjectId, ref: "Rent", required: true },
    tenant: { type: Schema.Types.ObjectId, ref: "Tenant", required: true },
    flat: { type: Schema.Types.ObjectId, ref: "Flat", required: true },
    building: { type: Schema.Types.ObjectId, ref: "Building", required: true },
    owner: { type: Schema.Types.ObjectId, ref: "Owner", required: true },
    manager: { type: Schema.Types.ObjectId, ref: "Manager", default: null },

    // 💰 Payment details
    paymentDate: { type: Date, required: true },
    amountPaid: { type: Number, required: true },
    paymentMethod: {
      type: String,
      enum: ["Cash", "UPI", "PhonePe", "Google Pay", "Paytm", "Bank Transfer", "Other"],
      required: true,
    },
    transactionId: { type: String, default: null },
    remarks: { type: String, trim: true },

    // 🧾 Tracking
    receivedBy: { type: String, default: "Owner" }, // who collected (Owner/Manager)
  },
  { timestamps: true }
);

// 🔁 After saving payment, auto-update rent record
paymentSchema.post("save", async function (doc, next) {
  const Rent = mongoose.model("Rent");
  const rent = await Rent.findById(doc.rent);
  if (rent) {
    rent.totalPaid += doc.amountPaid;
    rent.lastPaymentDate = doc.paymentDate;
    rent.payments.push(doc._id);
    await rent.save();
  }
  next();
});

export default mongoose.model("Payment", paymentSchema);
