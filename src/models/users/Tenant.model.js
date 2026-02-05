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
    // 🏢 Interlinks (optional during creation, can be assigned later)
    owner: { type: mongoose.Schema.Types.ObjectId, ref: "Owner", default: null },
    manager: { type: mongoose.Schema.Types.ObjectId, ref: "Manager", default: null },
    building: { type: mongoose.Schema.Types.ObjectId, ref: "Building", default: null },
    flat: { type: mongoose.Schema.Types.ObjectId, ref: "Flat", default: null },

    // 📝 Creator tracking (who originally created this tenant)
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: "User", default: null },
    createdByRole: { type: String, enum: ["Owner", "Manager"], default: null },

    // 🏷️ Tenant type (Primary = first tenant, Roommate = added via bachelor sharing)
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

    // 💰 Rent & Lease Info (set only when assigned to flat)
    rentAmount: { type: Number },
    leaseStart: { type: Date },
    leaseEnd: { type: Date },
    rentDueDay: { type: Number },

    // 💵 Security Deposit (auto from Flat when assigned)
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

    // 🧾 Rent Payment Tracking
    rentHistory: [{ type: mongoose.Schema.Types.ObjectId, ref: "Rent" }],

    // 🚘 Parking Info (set when assigned to flat)
    parking: {
      car: { type: Boolean },
      bike: { type: Boolean },
      auto: { type: Boolean },
    },

    // 🏠 Stay Info (set when assigned to flat)
    totalMembers: { type: Number },
    petsAllowed: { type: Boolean },
    foodPreference: {
      type: String,
      enum: ["No Preference", "Vegetarian", "Non-Vegetarian", "Vegan"],
    },

    // ⚙️ Status (set when assigned to flat)
    isActiveTenant: { type: Boolean, default: false }, // false until assigned to flat
    rentStatus: {
      type: String,
      enum: ["Pending", "Paid", "Partially Paid", "Overdue", "Late Paid"],
    },

    conditions: {
      rentIncreaseAfterMonths: { type: Number },
      rentIncreaseType: { type: String, enum: ["Flat", "Percent"] },
      rentIncreaseValue: { type: Number }, // e.g., 500 or 5%
      paymentMode: { type: String, enum: ["Prepaid", "Postpaid"] },
      paidDateForEveryMonth: { type: Number, min: 1, max: 31, default: 5 }, // Day of month when rent is due
      securityDepositAmount: { type: Number }, // Security deposit amount (from flat)
      securityDepositDate: { type: Date }, // Date when security deposit was paid
      moveInDate: { type: Date },
      rentStartDate: { type: Date },
      leaseType: { type: String, enum: ["Until Tenant Leaves", "Fixed and Defined"] },
      lastIncreaseDate: { type: Date }, // track last rent hike date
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

  },


  { timestamps: true }
);

// 🧠 Pre-save hook: auto-fetch deposit from Flat and calculate remaining
TenantSchema.pre("save", async function (next) {
  try {
    if (this.isNew || this.isModified("flat")) {
      const Flat = mongoose.model("Flat");
      const flatRecord = await Flat.findById(this.flat);
      if (flatRecord) {
        this.securityDeposit.totalDeposit = flatRecord.securityDeposit || 0;
      }
    }

    // Always recalc remaining
    this.securityDeposit.remainingDeposit = Math.max(
      0,
      (this.securityDeposit.totalDeposit || 0) -
      (this.securityDeposit.paidDeposit || 0)
    );

    next();
  } catch (error) {
    next(error);
  }
});

// 🧠 Auto update rent status based on latest rent record
TenantSchema.methods.updateRentStatus = async function () {
  const Rent = mongoose.model("Rent");
  const latestRent = await Rent.findOne({ tenant: this._id }).sort({ createdAt: -1 });
  if (!latestRent) return;
  this.rentStatus = latestRent.paymentStatus || "Pending";
  await this.save();
};

export const Tenant = User.discriminator("Tenant", TenantSchema);
