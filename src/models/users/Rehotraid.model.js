import mongoose from "mongoose";
const { Schema } = mongoose;

const rehotraidSchema = new Schema(
  {
    rehotraidId: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    role: {
      type: String,
      enum: ["Owner", "Manager", "Tenant"],
      required: true,
    },
    // Optional / Legacy field for backward compatibility 
    aaddharCard: {
      type: String,
      trim: true,
    },
    phonenumber: {
      type: String,
      required: true,
      trim: true,
    },
  },
  { timestamps: true }
);

// ✅ Allow same Phone for different roles,
// but not multiple entries with same (Phone + Role)
rehotraidSchema.index({ phonenumber: 1, role: 1 }, { unique: true });

export const Rehotraid = mongoose.model("Rehotraid", rehotraidSchema);
