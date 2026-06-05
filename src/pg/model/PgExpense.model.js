import mongoose from "mongoose";
const { Schema } = mongoose;

const pgExpenseSchema = new Schema({
  pgCheckIn: { type: Schema.Types.ObjectId, ref: "PgCheckIn", required: true },
  pgBuilding: { type: Schema.Types.ObjectId, ref: "PgBuilding", default: null },
  pgRoom: { type: Schema.Types.ObjectId, ref: "PgRoom", default: null },
  pgBed: { type: Schema.Types.ObjectId, ref: "PgBed", default: null },
  pgBill: { type: Schema.Types.ObjectId, ref: "PgBill", default: null },
  expenseType: { type: String, required: true },
  amount: { type: Number, required: true },
  description: { type: String },
  status: { type: String, enum: ["Unpaid", "Paid"], default: "Unpaid" },
  isRecurring: { type: Boolean, default: false },
  dateLogged: { type: Date, default: Date.now }
}, { timestamps: true });

export const PgExpense = mongoose.model("PgExpense", pgExpenseSchema);
export default PgExpense;
