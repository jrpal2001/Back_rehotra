import mongoose from "mongoose";
const { Schema } = mongoose;

const rentSchema = new Schema(
  {
    tenant: { type: Schema.Types.ObjectId, ref: "Tenant", required: true },
    flat: { type: Schema.Types.ObjectId, ref: "Flat", required: true },
    building: { type: Schema.Types.ObjectId, ref: "Building", required: true },
    owner: { type: Schema.Types.ObjectId, ref: "Owner", required: true },
    manager: { type: Schema.Types.ObjectId, ref: "Manager" },

    month: {
      type: String,
      enum: [
        "January","February","March","April","May","June",
        "July","August","September","October","November","December",
      ],
      required: true,
    },
    year: { type: Number, required: true },

    rentAmount: Number,
    paidAmount: { type: Number, default: 0 },
    discountAmount: { type: Number, default: 0 },
    dueAmount: { type: Number, default: 0 },

    paymentStatus: {
      type: String,
      enum: ["Pending", "Paid", "Partially Paid", "Overdue"],
      default: "Pending",
    },
    paymentDate: Date,
    paymentMethod: { type: String, enum: ["Cash", "UPI", "Bank Transfer"], default: "Cash" },
    remarks: String,
  },
  { timestamps: true }
);

rentSchema.index({ tenant: 1, month: 1, year: 1 }, { unique: true });

rentSchema.pre("save", function (next) {
  this.dueAmount = Math.max(0, this.rentAmount - this.paidAmount);
  if (this.paidAmount >= this.rentAmount) this.paymentStatus = "Paid";
  else if (this.paidAmount > 0) this.paymentStatus = "Partially Paid";
  else this.paymentStatus = "Pending";
  next();
});

export default mongoose.model("Rent", rentSchema);
