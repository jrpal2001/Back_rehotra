import mongoose from "mongoose";
const { Schema } = mongoose;

const pgPaymentSchema = new Schema({
  pgCheckIn: { type: Schema.Types.ObjectId, ref: "PgCheckIn", required: true },
  tenant: { type: Schema.Types.ObjectId, ref: "Tenant", required: true },
  pgBill: { type: Schema.Types.ObjectId, ref: "PgBill", default: null },
  paymentType: { type: String, enum: ["Rent", "Security Deposit", "Expense"], required: true },
  amount: { type: Number, required: true },
  paymentDate: { type: Date, required: true },
  paymentMode: { type: String, required: true },
  transactionId: { type: String, default: null },
  receiptNumber: { type: String, unique: true, sparse: true }
}, { timestamps: true });

export const PgPayment = mongoose.model("PgPayment", pgPaymentSchema);
export default PgPayment;
