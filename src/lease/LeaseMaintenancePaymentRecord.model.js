import mongoose from "mongoose";
const { Schema } = mongoose;

const leaseMaintenancePaymentRecordSchema = new Schema(
  {
    tenant: { type: Schema.Types.ObjectId, ref: "Tenant", required: true },
    flat: { type: Schema.Types.ObjectId, ref: "Flat", required: true },
    building: { type: Schema.Types.ObjectId, ref: "Building", required: true },
    owner: { type: Schema.Types.ObjectId, ref: "Owner", required: true },
    manager: { type: Schema.Types.ObjectId, ref: "Manager", default: null },
    leaseAgreement: { type: Schema.Types.ObjectId, ref: "LeaseAgreement", required: true },
    maintenancePayment: { type: Schema.Types.ObjectId, ref: "MaintenancePayment", required: true },

    paymentDate: { type: Date, required: true, default: Date.now },
    amount: { type: Number, required: true, min: 1 },
    paymentMethod: {
      type: String,
      enum: [
        "Cash",
        "UPI",
        "PhonePe",
        "Google Pay",
        "Paytm",
        "Bank Transfer",
        "Cheque",
        "Other",
      ],
      required: true,
    },
    transactionId: { type: String, default: null },
    receiptNumber: { type: String, unique: true, sparse: true },
    remarks: { type: String, trim: true },
    receivedBy: { type: String, enum: ["Owner", "Manager"], default: "Owner" },
  },
  { timestamps: true }
);

export const LeaseMaintenancePaymentRecord = mongoose.model(
  "LeaseMaintenancePaymentRecord",
  leaseMaintenancePaymentRecordSchema
);
export default LeaseMaintenancePaymentRecord;
