import mongoose from "mongoose";

const deductionSchema = new mongoose.Schema(
  {
    remark: {
      type: String,
      required: true,
      trim: true,
    },
    amount: {
      type: Number,
      required: true,
      min: 0,
    },
  },
  { _id: false } // No need for separate ObjectIds for deductions
);

const settlementSchema = new mongoose.Schema(
  {
    tenantId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Tenant",
      required: true,
    },
    flatId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Flat",
      required: true,
    },
    advanceAmount: {
      type: Number,
      required: true,
      min: 0,
    },
    deductions: {
      type: [deductionSchema],
      default: [],
    },
    totalDeductions: {
      type: Number,
      default: 0,
    },
    finalAmount: {
      type: Number,
      required: true,
    },
    status: {
      type: String,
      enum: ["pending", "completed"],
      default: "pending",
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
  },
  { timestamps: true }
);

// Pre-save hook to automatically calculate totalDeductions and finalAmount
settlementSchema.pre("validate", function (next) {
  if (this.deductions && this.deductions.length > 0) {
    this.totalDeductions = this.deductions.reduce(
      (sum, deduction) => sum + (deduction.amount || 0),
      0
    );
  } else {
    this.totalDeductions = 0;
  }

  this.finalAmount = (this.advanceAmount || 0) - this.totalDeductions;

  if (this.finalAmount < 0) {
    return next(new Error("Total deductions cannot exceed the advance amount."));
  }

  next();
});

export const Settlement = mongoose.model("Settlement", settlementSchema);
export default Settlement;
