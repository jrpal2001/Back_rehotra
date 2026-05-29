import mongoose from "mongoose";
const { Schema } = mongoose;

const pgCheckOutSchema = new Schema({
  pgCheckIn: { type: Schema.Types.ObjectId, ref: "PgCheckIn", required: true },
  tenant: { type: Schema.Types.ObjectId, ref: "Tenant", required: true },
  checkOutDate: { type: Date, required: true },
  totalDeductions: { type: Number, default: 0 },
  deductionBreakdown: [{
    reason: { type: String, required: true },
    amount: { type: Number, required: true }
  }],
  refundAmount: { type: Number, required: true },
  remarks: { type: String },
  status: { type: String, enum: ["Pending Approval", "Completed"], default: "Pending Approval" }
}, { timestamps: true });

export const PgCheckOut = mongoose.model("PgCheckOut", pgCheckOutSchema);
export default PgCheckOut;
