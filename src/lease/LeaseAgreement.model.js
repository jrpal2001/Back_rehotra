import mongoose from "mongoose";
const { Schema } = mongoose;

/**
 * 📄 Lease Agreement Statuses
 */
export const LEASE_STATUSES = Object.freeze([
  "Pending Acceptance",
  "Active",
  "Completed",
  "Terminated",
  "Cancelled",
]);

export const ACTIVE_LEASE_STATUSES = Object.freeze(["Active", "Pending Acceptance"]);
export const CLOSED_LEASE_STATUSES = Object.freeze(["Completed", "Terminated", "Cancelled"]);

const leaseAgreementSchema = new Schema(
  {
    // 🔗 Core Relationships (shared entities)
    tenant: { type: Schema.Types.ObjectId, ref: "Tenant", required: true },
    flat: { type: Schema.Types.ObjectId, ref: "Flat", required: true },
    building: { type: Schema.Types.ObjectId, ref: "Building", required: true },
    owner: { type: Schema.Types.ObjectId, ref: "Owner", required: true },
    manager: { type: Schema.Types.ObjectId, ref: "Manager", default: null },

    // 📝 Creator tracking
    createdBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    createdByRole: { type: String, enum: ["Owner", "Manager"], default: null },

    // 📅 Lease Duration
    leaseStartDate: { type: Date, required: true },
    leaseEndDate: { type: Date, required: true },
    leaseDurationMonths: { type: Number }, // auto-calculated

    // 💰 Lease Amount (total contract value — paid flexibly, any time, any amount)
    leaseAmount: { type: Number, required: true },
    leaseAmountPaid: { type: Number, default: 0 },
    leaseAmountRemaining: { type: Number, default: 0 },
    leasePaymentStatus: {
      type: String,
      enum: ["Pending", "Partially Paid", "Paid"],
      default: "Pending",
    },
    // References to individual flexible payments
    leasePayments: [{ type: Schema.Types.ObjectId, ref: "LeaseAmountPayment" }],

    // 📊 Status
    status: {
      type: String,
      enum: LEASE_STATUSES,
      default: "Pending Acceptance",
    },

    // 📜 Agreement Document (S3 URL or file path)
    agreementDocument: { type: String, default: null },

    // 🧾 Terms & Conditions (Lease-specific)
    terms: {
      // 🏗️ Maintenance (Optional — periodic billing)
      maintenanceIncluded: { type: Boolean, default: false },
      maintenanceCharges: { type: Number, default: 0 }, // amount per period
      maintenancePaymentMode: {
        type: String,
        enum: ["Prepaid", "Postpaid"],
        default: "Postpaid",
      },
      maintenanceDueDay: { type: Number, min: 1, max: 31, default: 10 }, // day of month/quarter/year due


      // ⏰ Late Fee (Optional — ONLY for maintenance charges, NOT for leaseAmount)
      lateFee: {
        enabled: { type: Boolean, default: false },
        frequency: { type: String, enum: ["Daily", "Weekly", "Monthly"], default: "Monthly" },
        type: { type: String, enum: ["Flat", "Percent"], default: "Flat" },
        value: { type: Number, default: 0 },
      },

      // ⚡ Utilities inclusion
      electricityIncluded: { type: Boolean, default: false },
      waterIncluded: { type: Boolean, default: false },

      // 📋 Clauses
      penaltyClause: { type: String, default: null },
      penaltyAmount: { type: Number, default: 0 },
      customTerms: { type: String, default: null },

      // 🚘 Parking
      parking: {
        car: { type: String, default: null },
        bike: { type: String, default: null },
        auto: { type: String, default: null },
      },

      // 🏠 Stay Info
      totalMembers: { type: Number, default: 1 },
      petsAllowed: { type: Boolean, default: false },
      foodPreference: {
        type: String,
        enum: ["No Preference", "Vegetarian", "Non-Vegetarian", "Vegan"],
        default: "No Preference",
      },
    },

    // 🔄 History (Snapshot-based auditing for contract changes)
    history: [
      {
        previousSnapshot: { type: Object },
        newSnapshot: { type: Object },
        changedBy: { type: Schema.Types.ObjectId, ref: "User" },
        changedByRole: { type: String },
        reason: { type: String },
        changedAt: { type: Date, default: Date.now },
      },
    ],

    // 📌 Termination details (only filled when status = "Terminated")
    termination: {
      terminatedBy: { type: Schema.Types.ObjectId, ref: "User" },
      terminatedByRole: { type: String },
      terminatedAt: { type: Date },
      reason: { type: String },
      penaltyApplied: { type: Number, default: 0 },
    },
  },
  { timestamps: true }
);

// ✅ Indexes for fast querying
leaseAgreementSchema.index({ tenant: 1, status: 1 });
leaseAgreementSchema.index({ flat: 1, status: 1 });
leaseAgreementSchema.index({ tenant: 1, flat: 1, status: 1 });
leaseAgreementSchema.index({ owner: 1, status: 1 });
leaseAgreementSchema.index({ building: 1, status: 1 });

// 🧠 Pre-save: auto-recalculate lease amount remaining
leaseAgreementSchema.pre("save", function (next) {
  this.leaseAmountRemaining = Math.max(0, (this.leaseAmount || 0) - (this.leaseAmountPaid || 0));
  next();
});

export const LeaseAgreement = mongoose.model("LeaseAgreement", leaseAgreementSchema);
export default LeaseAgreement;
