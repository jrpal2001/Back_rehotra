import mongoose from "mongoose";
const { Schema } = mongoose;

const downloadSchema = new Schema(
  {
    // USER INFO SENT FROM APP
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    userName: { type: String, required: true },
    userRole: { type: String, enum: ["Owner", "Manager", "Tenant"], required: true },

    // EXTRA INFO FROM USER MODEL
    userProfilePhoto: { type: String, default: null },
    userRehotraID: { type: String, default: null },

    // BUILDING INFO
    buildingId: { type: Schema.Types.ObjectId, ref: "Building", default: null },
    buildingName: { type: String, default: null },

    // STATUS
    status: {
      type: String,
      enum: ["Pending", "Approved", "Denied"],
      default: "Pending",
    },

    // Track if user has used their download approval
    hasDownloaded: { type: Boolean, default: false },

    // ADMIN REVIEW
    reviewedBy: { type: Schema.Types.ObjectId, ref: "Admin", default: null },
    adminNote: { type: String, default: null },
  },
  { timestamps: true }
);

export const Download = mongoose.model("Download", downloadSchema);
