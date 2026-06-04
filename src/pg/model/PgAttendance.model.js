import mongoose from "mongoose";
const { Schema } = mongoose;

const pgAttendanceSchema = new Schema({
  tenant: { type: Schema.Types.ObjectId, ref: "Tenant", required: true },
  pgBuilding: { type: Schema.Types.ObjectId, ref: "PgBuilding", required: true },
  date: { type: Date, required: true },
  status: { type: String, enum: ["Present", "Absent"], default: "Present" },
  meals: {
    breakfast: { type: Schema.Types.Mixed, default: true },
    lunch: { type: Schema.Types.Mixed, default: true },
    snacks: { type: Schema.Types.Mixed, default: true },
    dinner: { type: Schema.Types.Mixed, default: true }
  },
  optOutSubmitted: { type: Boolean, default: false }
}, { timestamps: true });

pgAttendanceSchema.index({ tenant: 1, date: 1 }, { unique: true });

export const PgAttendance = mongoose.model("PgAttendance", pgAttendanceSchema);
export default PgAttendance;
