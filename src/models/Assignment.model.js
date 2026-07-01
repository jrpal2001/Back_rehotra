import mongoose from "mongoose";
const { Schema } = mongoose;

const assignmentSchema = new Schema(
  {
    // 🔗 Core relationships
    tenant: { type: Schema.Types.ObjectId, ref: "Tenant", required: true },
    flat: { type: Schema.Types.ObjectId, ref: "Flat", required: true },
    building: { type: Schema.Types.ObjectId, ref: "Building", required: true },
    owner: { type: Schema.Types.ObjectId, ref: "Owner", required: true },
    manager: { type: Schema.Types.ObjectId, ref: "Manager", default: null },

    // 📝 Creator tracking (who created this assignment)
    createdBy: { type: Schema.Types.ObjectId, ref: "User", default: null },
    createdByRole: { type: String, enum: ["Owner", "Manager"], default: null },

    // 🏷️ Assignment type (Primary = first tenant, Roommate = added via bachelor sharing)
    tenantType: {
      type: String,
      enum: ["Primary", "Roommate"],
      default: "Primary",
    },

    // 💸 Billing flags for shared flats
    isFinancialOwner: {
      type: Boolean,
      default: true,
    },
    primaryAssignment: {
      type: Schema.Types.ObjectId,
      ref: "Assignment",
      default: null,
    },

    // 📊 Assignment status — NEVER delete, only transition
    status: {
      type: String,
      enum: ["Active", "Completed", "Cancelled", "Upcoming", "Pending Acceptance"],
      default: "Active",
    },

    // 💰 Rent & Lease Info
    rentAmount: { type: Number, required: true },
    leaseStart: { type: Date },
    leaseEnd: { type: Date },
    rentDueDay: { type: Number },

    // 💵 Security Deposit (tracked per-assignment)
    securityDeposit: {
      totalDeposit: { type: Number, default: 0 },
      paidDeposit: { type: Number, default: 0 },
      remainingDeposit: { type: Number, default: 0 },
      paymentStatus: {
        type: String,
        enum: ["Pending", "Partially Paid", "Paid"],
        default: "Pending",
      },
      payments: [{ type: Schema.Types.ObjectId, ref: "SecurityDepositPayment" }],
    },

    // 🚘 Parking Info
    parking: {
      car: { type: String, default: null },
      bike: { type: String, default: null },
      auto: { type: String, default: null },
    },

    // 🏠 Stay InfO
    totalMembers: { type: Number, default: 1 },
    petsAllowed: { type: Boolean, default: false },
    foodPreference: {
      type: String,
      enum: ["No Preference", "Vegetarian", "Non-Vegetarian", "Vegan"],
      default: "No Preference",
    },

    // ⚙️ Rent Status (based on latest rent in this assignment)
    rentStatus: {
      type: String,
      enum: ["Pending", "Paid", "Partially Paid", "Overdue", "Late Paid"],
    },

    // 🧾 Conditions (rent increase rules, payment mode, etc.)
    conditions: {
      rentIncreaseAfterMonths: { type: Number },
      rentIncreaseType: { type: String, enum: ["Flat", "Percent"] },
      rentIncreaseValue: { type: Number },
      paymentMode: { type: String, enum: ["Prepaid", "Postpaid"] },
      paidDateForEveryMonth: { type: Number, min: 1, max: 31, default: 5 },
      securityDepositAmount: { type: Number },
      securityDepositDate: { type: Date },
      moveInDate: { type: Date },
      moveOutDate: { type: Date },
      rentStartDate: { type: Date },
      leaseType: { type: String, enum: ["Until Tenant Leaves", "Fixed and Defined"] },
      lastIncreaseDate: { type: Date },
      agreement: String,
      maintenanceCharges: { type: Number, default: 0 },
      lateFee: {
        enabled: { type: Boolean, default: false },
        frequency: { type: String, enum: ["Daily", "Weekly", "Monthly"], default: "Weekly" },
        type: { type: String, enum: ["Flat", "Percent"], default: "Flat" },
        value: { type: Number, default: 0 }
      },
    },

    // 📈 Rent Increase History (audit trail)
    rentIncreaseHistory: [
      {
        previousRent: { type: Number },
        newRent: { type: Number },
        increaseType: { type: String, enum: ["Percent", "Flat"] },
        increaseValue: { type: Number },
        increasedOn: { type: Date, default: Date.now },
      },
    ],

    // 📬 Pending Updates (Reassignment / Condition Update proposals)
    pendingUpdates: {
      type: {
        type: String,
        enum: ["Reassignment", "ConditionUpdate", "Permission"],
      },
      status: {
        type: String,
        enum: ["Pending", "Approved", "Rejected"],
      },
      step: {
        type: String,
        enum: ["Permission", "Condition"],
        default: "Permission"
      },
      effectiveDate: { type: Date },
      proposedLeaseEnd: { type: Date },
      proposedRentAmount: { type: Number },
      proposedConditions: {
        rentIncreaseAfterMonths: { type: Number },
        rentIncreaseType: { type: String, enum: ["Flat", "Percent"] },
        rentIncreaseValue: { type: Number },
        paymentMode: { type: String, enum: ["Prepaid", "Postpaid"] },
        paidDateForEveryMonth: { type: Number, min: 1, max: 31 },
        securityDepositAmount: { type: Number },
        securityDepositDate: { type: Date },
        moveInDate: { type: Date },
        moveOutDate: { type: Date },
        rentStartDate: { type: Date },
        leaseType: { type: String, enum: ["Until Tenant Leaves", "Fixed and Defined"] },
        agreement: String,
        maintenanceCharges: { type: Number },
        lateFee: {
          enabled: { type: Boolean },
          frequency: { type: String, enum: ["Daily", "Weekly", "Monthly"] },
          type: { type: String, enum: ["Flat", "Percent"] },
          value: { type: Number }
        },
      },
      proposedParking: {
        car: { type: String, default: null },
        bike: { type: String, default: null },
        auto: { type: String, default: null },
      },
      proposedStayInfo: {
        totalMembers: { type: Number },
        petsAllowed: { type: Boolean },
        foodPreference: { type: String, enum: ["No Preference", "Vegetarian", "Non-Vegetarian", "Vegan"] },
      },
      proposedBy: { type: Schema.Types.ObjectId, ref: "User" },
      proposedByRole: { type: String, enum: ["Owner", "Manager"] },
      proposedAt: { type: Date },
      respondedAt: { type: Date },

      // ✅ ADD THIS
      previousSnapshot: {
        conditions: { type: Object },
        parking: { type: Object },
        stayInfo: {
          totalMembers: Number,
          petsAllowed: Boolean,
          foodPreference: String,
        },
        rentAmount: Number,
        leaseEnd: Date,
      },
    },

    // 🔥 Permanent Storage for Condition History
    conditionHistory: [
      {
        previousSnapshot: Object,
        newSnapshot: Object,

        changedBy: { type: Schema.Types.ObjectId, ref: "User" },
        changedByRole: String,

        effectiveDate: Date,
        createdAt: { type: Date, default: Date.now },
      }
    ],

    // 🧾 Rent records linked to this assignment
    rentHistory: [{ type: Schema.Types.ObjectId, ref: "Rent" }],
  },
  { timestamps: true }
);

// ✅ Indexes for fast querying
assignmentSchema.index({ tenant: 1, status: 1 });
assignmentSchema.index({ flat: 1, status: 1 });
assignmentSchema.index({ tenant: 1, flat: 1, status: 1 });
assignmentSchema.index({ owner: 1, status: 1 });
assignmentSchema.index({ building: 1, status: 1 });

// 🧠 Pre-save: auto-recalculate security deposit remaining
assignmentSchema.pre("save", function (next) {
  if (this.securityDeposit) {
    this.securityDeposit.remainingDeposit = Math.max(
      0,
      (this.securityDeposit.totalDeposit || 0) -
        (this.securityDeposit.paidDeposit || 0)
    );
  }
  next();
});

export const Assignment = mongoose.model("Assignment", assignmentSchema);
export default Assignment;
