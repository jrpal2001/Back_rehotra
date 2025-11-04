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
    // 🏢 Interlinks
    owner: { type: mongoose.Schema.Types.ObjectId, ref: "Owner", required: true },
    manager: { type: mongoose.Schema.Types.ObjectId, ref: "Manager", default: null },
    building: { type: mongoose.Schema.Types.ObjectId, ref: "Building", required: true },
    flat: { type: mongoose.Schema.Types.ObjectId, ref: "Flat", required: true },

    // 🧾 Work Info
    workAddress: { type: String, trim: true, default: null },

    // 👨‍👩‍👧‍👦 Family Details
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

    // 💰 Rent & Lease Info
    rentAmount: { type: Number, required: true },
    leaseStart: { type: Date, required: true },
    leaseEnd: { type: Date, required: true },
    securityDeposit: { type: Number, default: 0 },
    rentDueDay: { type: Number, default: 5 }, // rent due on 5th by default

    // 🧾 Rent Payment Tracking
    rentHistory: [{ type: mongoose.Schema.Types.ObjectId, ref: "Rent" }],

    // 🚘 Parking Info
    parking: {
      car: { type: Boolean, default: false },
      bike: { type: Boolean, default: false },
      auto: { type: Boolean, default: false },
    },

    // 🏠 Stay Info
    totalMembers: { type: Number, default: 1 },
    petsAllowed: { type: Boolean, default: false },
    foodPreference: {
      type: String,
      enum: ["No Preference", "Vegetarian", "Non-Vegetarian", "Vegan"],
      default: "No Preference",
    },

    // ⚙️ Status
    isActiveTenant: { type: Boolean, default: true },
    rentStatus: {
      type: String,
      enum: ["Pending", "Paid", "Overdue", "Partially Paid"],
      default: "Pending",
    },
  },
  { timestamps: true }
);

// 🧠 Auto update rent status if needed
TenantSchema.methods.updateRentStatus = async function () {
  const Rent = mongoose.model("Rent");
  const latestRent = await Rent.findOne({ tenant: this._id }).sort({ createdAt: -1 });
  if (!latestRent) return;

  this.rentStatus = latestRent.paymentStatus || "Pending";
  await this.save();
};

export const Tenant = User.discriminator("Tenant", TenantSchema);
