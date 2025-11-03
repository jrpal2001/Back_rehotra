import { User } from "./User.model.js";
import mongoose from "mongoose";

const TenantSchema = new mongoose.Schema({
  flatNumber: { type: String, required: true },
  rentAmount: { type: Number },
  leaseStart: { type: Date },
  leaseEnd: { type: Date },
  owner: { type: mongoose.Schema.Types.ObjectId, ref: "Owner" },
});

export const Tenant = User.discriminator("Tenant", TenantSchema);
