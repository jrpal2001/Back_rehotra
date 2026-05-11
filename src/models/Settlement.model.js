import mongoose from "mongoose";

export const SETTLEMENT_STATUSES = Object.freeze([
  "owner_requested",
  "tenant_accepted",
  "tenant_rejected",
  "escalated_to_admin",
  "admin_sent_to_tenant",
  "admin_auto_accepted",
  "admin_resolved",
  // Legacy statuses kept for backward compatibility
  "pending",
  "completed",
]);

export const OPEN_SETTLEMENT_STATUSES = Object.freeze([
  "owner_requested",
  "tenant_rejected",
  "escalated_to_admin",
  "admin_sent_to_tenant",
  "pending",
]);

export const CLOSED_SETTLEMENT_STATUSES = Object.freeze([
  "tenant_accepted",
  "admin_auto_accepted",
  "admin_resolved",
  "completed",
]);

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
    // 🔗 Assignment (source of truth for tenant-flat relationship)
    assignmentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Assignment",
      default: null,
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
      enum: SETTLEMENT_STATUSES,
      default: "owner_requested",
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    createdByRole: {
      type: String,
      enum: ["Owner", "Manager", "Admin"],
      default: undefined,
    },
    escalatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },
    escalatedAt: {
      type: Date,
      default: null,
    },
    reviewedByAdmin: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Admin",
      default: null,
    },
    adminSentToTenantAt: {
      type: Date,
      default: null,
    },
    tenantResponseDueAt: {
      type: Date,
      default: null,
    },
    tenantRespondedAt: {
      type: Date,
      default: null,
    },
    tenantResponseAction: {
      type: String,
      enum: ["accept", "reject"],
      default: undefined,
    },
    tenantRejectionReason: {
      type: String,
      trim: true,
      default: null,
    },
    resolutionSource: {
      type: String,
      enum: ["tenant_direct", "tenant_after_admin", "admin_auto", "admin_manual", "legacy"],
      default: undefined,
    },
    resolvedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true }
);

settlementSchema.index({ assignmentId: 1, status: 1 });
settlementSchema.index({ tenantResponseDueAt: 1, status: 1 });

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
