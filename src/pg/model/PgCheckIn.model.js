import mongoose from "mongoose";
const { Schema } = mongoose;

const pgCheckInSchema = new Schema({
  tenant: { type: Schema.Types.ObjectId, ref: "Tenant", required: true },
  pgBuilding: { type: Schema.Types.ObjectId, ref: "PgBuilding", required: true },
  pgRoom: { type: Schema.Types.ObjectId, ref: "PgRoom", required: true },
  pgBed: { type: Schema.Types.ObjectId, ref: "PgBed", required: true },
  checkInDate: { type: Date, required: true },
  expectedCheckOutDate: { type: Date, default: null },
  rentAmount: { type: Number, required: true },
  securityDepositPaid: { type: Number, required: true },
  rentDueDay: { type: Number, default: 1 },
  status: { type: String, enum: ["Active", "Completed"], default: "Active" },
  addOns: {
    food: {
      enabled: { type: Boolean, default: false },
      plan: { type: String, enum: ["2-Meals", "3-Meals", "None"], default: "None" },
      monthlyCharges: { type: Number, default: 0 }
    },
    laundry: {
      enabled: { type: Boolean, default: false },
      monthlyCharges: { type: Number, default: 0 }
    }
  },
  pendingUpdates: {
    pgRoom: { type: Schema.Types.ObjectId, ref: "PgRoom", default: null },
    pgBed: { type: Schema.Types.ObjectId, ref: "PgBed", default: null },
    rentAmount: { type: Number, default: null },
    securityDepositPaid: { type: Number, default: null },
    bedAmenities: [{
      name: { type: String, required: true },
      count: { type: Number, default: null },
      type: { type: String, enum: ["single", "common"], default: "single" }
    }],
    effectiveDate: { type: Date, default: null }
  }
}, { timestamps: true });

export const PgCheckIn = mongoose.model("PgCheckIn", pgCheckInSchema);
export default PgCheckIn;
