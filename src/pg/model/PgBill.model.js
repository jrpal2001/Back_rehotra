import mongoose from "mongoose";
const { Schema } = mongoose;

const pgBillSchema = new Schema({
  pgCheckIn: { type: Schema.Types.ObjectId, ref: "PgCheckIn", required: true },
  tenant: { type: Schema.Types.ObjectId, ref: "Tenant", required: true },
  pgBuilding: { type: Schema.Types.ObjectId, ref: "PgBuilding", required: true },
  pgRoom: { type: Schema.Types.ObjectId, ref: "PgRoom", required: true },
  pgBed: { type: Schema.Types.ObjectId, ref: "PgBed", required: true },
  month: { type: String, required: true },
  year: { type: Number, required: true },
  rentStartDate: { type: Date, required: true },
  rentEndDate: { type: Date, required: true },
  dueDate: { type: Date, required: true },
  baseRent: { type: Number, required: true },
  foodCharges: { type: Number, default: 0 },
  electricityCharges: { type: Number, default: 0 },
  otherCharges: { type: Number, default: 0 },
  expenseCharges: { type: Number, default: 0 }, // For room/bed expenses appended to the bill
  previousBalance: { type: Number, default: 0 }, // (+) for unpaid balance from prev month; (-) for carry-forward overpayment credit
  discountAmount: { type: Number, default: 0 }, // deducted from approved leaves
  discountRemarks: { type: String, default: null },
  totalPayable: { type: Number, required: true }, // baseRent + foodCharges + electricityCharges + otherCharges + expenseCharges + previousBalance - discountAmount
  totalPaid: { type: Number, default: 0 },
  status: { type: String, enum: ["Pending", "Paid", "Partially Paid", "Overdue"], default: "Pending" }
}, { timestamps: true });

export const PgBill = mongoose.model("PgBill", pgBillSchema);
export default PgBill;
