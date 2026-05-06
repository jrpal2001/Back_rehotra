import { User } from "./User.model.js";
import mongoose from "mongoose";

const familyRelations = [
  // Immediate Family
  "Father", "Mother", "Son", "Daughter", "Brother", "Sister", "Wife", "Husband",

  // Extended Family
  "Grandfather", "Grandmother", "Grandson", "Granddaughter",

  // In-laws
  "Father-in-law", "Mother-in-law", "Son-in-law", "Daughter-in-law",
  "Brother-in-law", "Sister-in-law", "Co-brother", "Co-sister",

  // Nephews, Nieces, Cousins
  "Nephew", "Niece", "Cousin", "Cousin-in-law",

  // Uncles & Aunts
  "Uncle", "Aunt", "Great-uncle", "Great-aunt",

  // Step Family
  "Stepfather", "Stepmother", "Stepson", "Stepdaughter", "Stepbrother", "Stepsister",

  // Adoptive / Foster / Guardian
  "Adoptive father", "Adoptive mother", "Adoptive child",
  "Foster parent", "Foster child", "Guardian", "Ward",

  // Other social relations
  "Godparent", "Godchild", "Family friend", "Companion", "Caretaker",

  // Romantic / Partner types
  "Fiancé", "Fiancée", "Boyfriend", "Girlfriend", "Partner", "Spouse",

  // Others / Misc
  "Ex-husband", "Ex-wife", "Other"
];

const TenantSchema = new mongoose.Schema(
  {
    // 🏢 Interlinks — DEPRECATED: Use Assignment model instead
    // Kept for backward compatibility / migration reads
    owner: { type: mongoose.Schema.Types.ObjectId, ref: "Owner", default: null },
    manager: { type: mongoose.Schema.Types.ObjectId, ref: "Manager", default: null },
    building: { type: mongoose.Schema.Types.ObjectId, ref: "Building", default: null },
    flat: { type: mongoose.Schema.Types.ObjectId, ref: "Flat", default: null },

    // 📝 Creator tracking (who originally created this tenant)
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    createdByRole: { type: String, enum: ["Owner", "Manager"], default: null },

    // 🏷️ Tenant type — DEPRECATED: Now tracked per Assignment
    tenantType: {
      type: String,
      enum: ["Primary", "Roommate"],
      default: "Primary"
    },

    // 👤 Marital Status (used for bachelor-sharing rules)
    maritalStatus: {
      type: String,
      enum: ["Bachelor", "Family"],
      default: null,
    },

    // 🧾 Work Info
    workAddress: { type: String, trim: true, default: null },

    // 👨‍👩‍👧‍👦 Family Details (required if maritalStatus is "Family")
    familyDetails: [
      {
        name: { type: String, trim: true },
        relation: { type: String, enum: familyRelations },
        phone: { type: String, trim: true },
        familyPhoto: { type: String, default: null },
      },
    ],

    // 📞 Emergency Contact
    emergencyContact: {
      name: { type: String, trim: true },
      relation: { type: String, trim: true },
      phone: { type: String, trim: true },
    },

    // ─── DEPRECATED FIELDS (now live on Assignment model) ───
    // Kept for backward compatibility during migration phase.
    // DO NOT rely on these for new logic — use Assignment instead.
    rentAmount: { type: Number },
    leaseStart: { type: Date },
    leaseEnd: { type: Date },
    rentDueDay: { type: Number },

    securityDeposit: {
      totalDeposit: { type: Number },
      paidDeposit: { type: Number, default: 0 },
      remainingDeposit: { type: Number },
      paymentStatus: {
        type: String,
        enum: ["Pending", "Partially Paid", "Paid"],
        default: "Pending"
      },
      payments: [{ type: mongoose.Schema.Types.ObjectId, ref: "SecurityDepositPayment" }],
    },

    rentHistory: [{ type: mongoose.Schema.Types.ObjectId, ref: "Rent" }],

    parking: {
      car: { type: String, default: null },
      bike: { type: String, default: null },
      auto: { type: String, default: null },
    },

    totalMembers: { type: Number },
    petsAllowed: { type: Boolean },
    foodPreference: {
      type: String,
      enum: ["No Preference", "Vegetarian", "Non-Vegetarian", "Vegan"],
    },

    isActiveTenant: { type: Boolean, default: false },
    rentStatus: {
      type: String,
      enum: ["Pending", "Paid", "Partially Paid", "Overdue", "Late Paid"],
    },

    conditions: {
      rentIncreaseAfterMonths: { type: Number },
      rentIncreaseType: { type: String, enum: ["Flat", "Percent"] },
      rentIncreaseValue: { type: Number },
      paymentMode: { type: String, enum: ["Prepaid", "Postpaid"] },
      paidDateForEveryMonth: { type: Number, min: 1, max: 31, default: 5 },
      securityDepositAmount: { type: Number },
      securityDepositDate: { type: Date },
      moveInDate: { type: Date },
      rentStartDate: { type: Date },
      leaseType: { type: String, enum: ["Until Tenant Leaves", "Fixed and Defined"] },
      lastIncreaseDate: { type: Date },
      agreement: String,
    },

    rentIncreaseHistory: [
      {
        previousRent: { type: Number },
        newRent: { type: Number },
        increaseType: { type: String, enum: ["Percent", "Flat"] },
        increaseValue: { type: Number },
        increasedOn: { type: Date, default: Date.now },
      },
    ],
    // ─── END DEPRECATED FIELDS ───
  },

  { timestamps: true }
);

// 🧠 Pre-save: Recalculate security deposit remaining (backward compat)
TenantSchema.pre("save", async function (next) {
  try {
    if (this.securityDeposit) {
      this.securityDeposit.remainingDeposit = Math.max(
        0,
        (this.securityDeposit.totalDeposit || 0) -
        (this.securityDeposit.paidDeposit || 0)
      );
    }
    next();
  } catch (error) {
    next(error);
  }
});

export const Tenant = User.discriminator("Tenant", TenantSchema);
