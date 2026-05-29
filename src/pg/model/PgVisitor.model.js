import mongoose from "mongoose";
const { Schema } = mongoose;

const pgVisitorSchema = new Schema({
  tenant: { type: Schema.Types.ObjectId, ref: "Tenant", required: true },
  visitorName: { type: String, required: true, trim: true },
  relation: { type: String, required: true },
  checkInTime: { type: Date, required: true },
  checkOutTime: { type: Date, default: null },
  purpose: { type: String }
}, { timestamps: true });

export const PgVisitor = mongoose.model("PgVisitor", pgVisitorSchema);
export default PgVisitor;
