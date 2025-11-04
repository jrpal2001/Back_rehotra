import { User } from "./User.model.js";
import mongoose from "mongoose";

const TenantSchema = new mongoose.Schema({
  workaddress: { type: String, required: false },
  familyDetails: {
    members: [
      {
        name: {
          type: String,
          required: false,
          trim: true,
        },
        relation: {
          type: String,
          enum: ['Spouse', 'Child', 'Parent', 'Sibling', 'Other'],
          required: false,
        },
        phone: {
          type: String,
          required: false,
          trim: true,
        },
        familyPhoto: {
          type: String,
          default: null,
        },
      },
    ],  
  },
  flatNumber: { type: String, required: false },
  rentAmount: { type: Number, required: false },
  leaseStart: { type: Date, required: false },
  leaseEnd: { type: Date, required: false },
  owner: { type: mongoose.Schema.Types.ObjectId, ref: "Owner" },
});

export const Tenant = User.discriminator("Tenant", TenantSchema);
