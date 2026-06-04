import mongoose from "mongoose";
const { Schema } = mongoose;

const pgComplaintSchema = new Schema({
  tenant: { type: Schema.Types.ObjectId, ref: "Tenant", required: true },
  pgBuilding: { type: Schema.Types.ObjectId, ref: "PgBuilding", required: true },
  pgRoom: { type: Schema.Types.ObjectId, ref: "PgRoom", default: null },
  pgCheckIn: { type: Schema.Types.ObjectId, ref: "PgCheckIn", default: null },
  title: { type: String, required: true, trim: true },
  description: { type: String, required: true },
  status: { type: String, enum: ["Open", "In Progress", "Resolved"], default: "Open" },
  priority: { type: String, enum: ["Low", "Medium", "High"], default: "Low" }
}, { timestamps: true });

export const PgComplaint = mongoose.model("PgComplaint", pgComplaintSchema);
export default PgComplaint;
