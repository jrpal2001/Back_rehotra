import { User } from "./User.model.js";
import mongoose from "mongoose";

const ManagerSchema = new mongoose.Schema({
  managedBuildings: [{ type: mongoose.Schema.Types.ObjectId, ref: "Building" }],
  experience: { type: Number, default: 0 },
});

export const Manager = User.discriminator("Manager", ManagerSchema);
