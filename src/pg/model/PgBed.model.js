import mongoose from "mongoose";
const { Schema } = mongoose;

const pgBedSchema = new Schema({
  pgBuilding: { type: Schema.Types.ObjectId, ref: "PgBuilding", required: true },
  pgRoom: { type: Schema.Types.ObjectId, ref: "PgRoom", required: true },
  bedCode: { type: String, required: true, trim: true }, // e.g. "A", "B", "C"
  status: { type: String, enum: ["Available", "Occupied", "Maintenance"], default: "Available" },
  currentTenant: { type: Schema.Types.ObjectId, ref: "Tenant", default: null },
  currentCheckIn: { type: Schema.Types.ObjectId, ref: "PgCheckIn", default: null }
}, { timestamps: true });

pgBedSchema.index({ pgRoom: 1, bedCode: 1 }, { unique: true });

export const PgBed = mongoose.model("PgBed", pgBedSchema);
export default PgBed;
