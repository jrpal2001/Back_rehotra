import mongoose from "mongoose";
const { Schema } = mongoose;

const pgRoomSchema = new Schema({
  pgBuilding: { type: Schema.Types.ObjectId, ref: "PgBuilding", required: true },
  roomNumber: { type: String, required: true, trim: true },
  roomType: { type: String, enum: ["AC", "Non-AC"], required: true },
  bathroomType: { type: String, enum: ["Attached", "Common"], required: true },
  sharingCapacity: { type: Number, required: true, min: 1 },
  baseRentPerBed: { type: Number, required: true },
  securityDepositPerBed: { type: Number, required: true },
  roomAmenities: [{ type: String }]
}, { timestamps: true });

pgRoomSchema.index({ pgBuilding: 1, roomNumber: 1 }, { unique: true });

export const PgRoom = mongoose.model("PgRoom", pgRoomSchema);
export default PgRoom;
