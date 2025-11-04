import { User } from "./User.model.js";
import mongoose from "mongoose";

const OwnerSchema = new mongoose.Schema({
  education: { type: String, required: false },
  occupation: { type: String, required: false },
  buildingCount: { type: Number, default: 0 },
});

export const Owner = User.discriminator("Owner", OwnerSchema);
