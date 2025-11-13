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
    aaddharCard: {
      type: String,
      required: true,
      trim: true,
    },
  },
  { timestamps: true }
);

// ✅ Allow same Aadhaar for different roles,
// but not multiple entries with same (Aadhaar + Role)
rehotraidSchema.index({ aaddharCard: 1, role: 1 }, { unique: true });

export const Rehotraid = mongoose.model("Rehotraid", rehotraidSchema);
