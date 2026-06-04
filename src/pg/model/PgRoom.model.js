import mongoose from "mongoose";
const { Schema } = mongoose;

const amenitySchema = new Schema({
  name: { type: String, required: true, trim: true },
  count: { type: Number, default: null }
}, { _id: false });

const pgRoomSchema = new Schema({
  pgBuilding: { type: Schema.Types.ObjectId, ref: "PgBuilding", required: true },
  roomNumber: { type: String, required: true, trim: true },
  floorNo: { type: Number, required: true, min: 0 },
  roomType: { type: String, enum: ["AC", "Non-AC"], required: true },
  bathroomType: { type: String, enum: ["Attached", "Common"], required: true },
  sharingCapacity: { type: Number, required: true, min: 1 },
  baseRentPerBed: { type: Number, required: true },
  securityDepositPerBed: { type: Number, required: true },
  roomAmenities: [amenitySchema],
  roomImages: [{ type: String }],
  isOffline: { type: Boolean, default: false }
}, { timestamps: true });

pgRoomSchema.index({ pgBuilding: 1, roomNumber: 1 }, { unique: true });

export const PgRoom = mongoose.model("PgRoom", pgRoomSchema);
export default PgRoom;
