import mongoose from "mongoose";
const { Schema } = mongoose;

const pgLeaveRequestSchema = new Schema({
  tenant: { type: Schema.Types.ObjectId, ref: "Tenant", required: true },
  pgCheckIn: { type: Schema.Types.ObjectId, ref: "PgCheckIn", required: true },
  pgBuilding: { type: Schema.Types.ObjectId, ref: "PgBuilding", required: true },
  pgRoom: { type: Schema.Types.ObjectId, ref: "PgRoom", required: true },
  pgBed: { type: Schema.Types.ObjectId, ref: "PgBed", required: true },
  startDate: { type: Date, required: true },
  endDate: { type: Date, required: true },
  reason: { type: String, trim: true },
  status: { type: String, enum: ["Pending", "Approved", "Rejected"], default: "Pending" },
  approvedBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
  approvedAt: { type: Date, default: null },
  discountAmount: { type: Number, default: 0 },
  discountApplied: { type: Boolean, default: false }
}, { timestamps: true });

export const PgLeaveRequest = mongoose.model("PgLeaveRequest", pgLeaveRequestSchema);
export default PgLeaveRequest;
