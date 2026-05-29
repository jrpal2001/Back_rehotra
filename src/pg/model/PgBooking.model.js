import mongoose from "mongoose";
const { Schema } = mongoose;

const pgBookingSchema = new Schema({
  tenant: { type: Schema.Types.ObjectId, ref: "Tenant", required: true },
  pgBuilding: { type: Schema.Types.ObjectId, ref: "PgBuilding", required: true },
  pgRoom: { type: Schema.Types.ObjectId, ref: "PgRoom", required: true },
  pgBed: { type: Schema.Types.ObjectId, ref: "PgBed", required: true },
  proposedRent: { type: Number, required: true },
  proposedDeposit: { type: Number, required: true },
  targetCheckInDate: { type: Date, required: true },
  status: { type: String, enum: ["Pending", "Approved", "Rejected", "Cancelled"], default: "Pending" }
}, { timestamps: true });

export const PgBooking = mongoose.model("PgBooking", pgBookingSchema);
export default PgBooking;
