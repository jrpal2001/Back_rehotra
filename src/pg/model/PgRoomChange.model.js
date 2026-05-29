import mongoose from "mongoose";
const { Schema } = mongoose;

const pgRoomChangeSchema = new Schema({
  tenant: { type: Schema.Types.ObjectId, ref: "Tenant", required: true },
  pgCheckIn: { type: Schema.Types.ObjectId, ref: "PgCheckIn", required: true },
  
  // Locations
  fromBuilding: { type: Schema.Types.ObjectId, ref: "PgBuilding", required: true },
  toBuilding: { type: Schema.Types.ObjectId, ref: "PgBuilding", required: true },
  fromRoom: { type: Schema.Types.ObjectId, ref: "PgRoom", required: true },
  toRoom: { type: Schema.Types.ObjectId, ref: "PgRoom", required: true },
  fromBed: { type: Schema.Types.ObjectId, ref: "PgBed", required: true },
  toBed: { type: Schema.Types.ObjectId, ref: "PgBed", required: true },

  // Historical configurations for reports
  fromRent: { type: Number, required: true },
  toRent: { type: Number, required: true },
  fromSharingCapacity: { type: Number, required: true },
  toSharingCapacity: { type: Number, required: true },
  fromRoomType: { type: String, enum: ["AC", "Non-AC"], required: true },
  toRoomType: { type: String, enum: ["AC", "Non-AC"], required: true },

  reason: { type: String, trim: true },
  changedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  changeDate: { type: Date, default: Date.now }
}, { timestamps: true });

export const PgRoomChange = mongoose.model("PgRoomChange", pgRoomChangeSchema);
export default PgRoomChange;
