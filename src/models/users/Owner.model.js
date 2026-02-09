import { User } from "./User.model.js";
import mongoose from "mongoose";

const OwnerSchema = new mongoose.Schema({
  buildings: [{ type: mongoose.Schema.Types.ObjectId, ref: "Building" }],
  managers: [{ type: mongoose.Schema.Types.ObjectId, ref: "Manager" }],
  tenants: [{ type: mongoose.Schema.Types.ObjectId, ref: "Tenant" }],
  totalFlats: { type: Number, default: 0 },

  notifications: {
    upcomingRent: { type: Boolean, default: true },
    rentDue: { type: Boolean, default: true },
    agreementRenewal: { type: Boolean, default: true },
    rentBalance: { type: Boolean, default: true },
  },

  // 🧾 Receipt Tracking
  ownerCode: { type: String, unique: true, sparse: true, trim: true }, // e.g., OWN001
  currentReceiptSequence: { type: Number, default: 0 }, // Global running counter
});

export const Owner = User.discriminator("Owner", OwnerSchema);
