import mongoose from "mongoose";
const { Schema } = mongoose;

const pgExpenseSchema = new Schema({
  pgBuilding: { type: Schema.Types.ObjectId, ref: "PgBuilding", required: true },
  pgRoom: { type: Schema.Types.ObjectId, ref: "PgRoom", default: null },
  pgBed: { type: Schema.Types.ObjectId, ref: "PgBed", default: null },
  expenseType: { type: String, required: true },
  amount: { type: Number, required: true },
  description: { type: String },
  status: { type: String, enum: ["Unpaid", "Paid"], default: "Unpaid" },
  dateLogged: { type: Date, default: Date.now }
}, { timestamps: true });

export const PgExpense = mongoose.model("PgExpense", pgExpenseSchema);
export default PgExpense;
