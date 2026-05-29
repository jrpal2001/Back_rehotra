import mongoose from "mongoose";
const { Schema } = mongoose;

const pgMenuScheduleSchema = new Schema({
  pgBuilding: { type: Schema.Types.ObjectId, ref: "PgBuilding", required: true },
  date: { type: Date, required: true },
  dayOfWeek: { type: String, required: true },
  breakfast: { type: String, default: "" },
  lunch: { type: String, default: "" },
  snacks: { type: String, default: "" },
  dinner: { type: String, default: "" },
  isOverride: { type: Boolean, default: false }
}, { timestamps: true });

pgMenuScheduleSchema.index({ pgBuilding: 1, date: 1 }, { unique: true });

export const PgMenuSchedule = mongoose.model("PgMenuSchedule", pgMenuScheduleSchema);
export default PgMenuSchedule;
