import mongoose from "mongoose";
import jwt from "jsonwebtoken";

const { Schema } = mongoose;

const userBaseOptions = {
  discriminatorKey: "role",
  collection: "users",
  timestamps: true,
};

const UserSchema = new Schema(
  {
    token: {
      type: [String],
      default: [],
    },
    FcmTokens: {
      type: [String],
      default: [],
    },
    fullName: { type: String, required: true, trim: true },
    phone: { type: String, required: true, trim: true },
    email: { type: String, lowercase: true, trim: true },
    address: { type: String, trim: true },
    isActive: { type: Boolean, default: true },
    role: { type: String, enum: ["Owner", "Manager", "Tenant", "Admin"], required: true },
    isBlocked: { type: Boolean, default: false },

    religion: {
      type: String,
      enum: ["Hindu", "Muslim", "Christian", "Sikh", "Buddhist", "Jainism", "Taoism", "Shinto", "Other"],
      default: null,
    },
    gender: { type: String, enum: ["Male", "Female", "Other"], default: null },
    dateOfBirth: { type: Date },
    education: String,
    occupation: String,

    // ✅ Identity Proofs
    idProof: String,
    addressProof: String,
    panCard: String,
    profilePhoto: String,

    // ✅ Bank Details
    bankDetails: {
      bankName: String,
      accountNumber: String,
      ifscCode: String,
      accountHolderName: String,
      upiId: String,
      signature: String,
    },

    // ✅ Refresh tokens array for multi-device support
    refreshTokens: [{
      token: { type: String, required: true },
      deviceInfo: { type: String, default: "Unknown Device" },
      createdAt: { type: Date, default: Date.now }
    }],

    // ✅ Rehotra ID
    rehotraID: { type: String, trim: true, default: null },
  },
  userBaseOptions
);

//
// 🔑 Access Token Generator (Short-lived)
//
UserSchema.methods.generateAccessToken = function () {
  return jwt.sign(
    {
      _id: this._id,
      phone: this.phone,
      role: this.role,
    },
    process.env.ACCESS_TOKEN_SECRET,
    { expiresIn: "2d" } // (2m) minutes if for day (2d)
  );
};

//
// 🔁 Refresh Token Generator (Long-lived)
//
UserSchema.methods.generateRefreshToken = function () {
  return jwt.sign(
    { _id: this._id },
    process.env.REFRESH_TOKEN_SECRET,
    { expiresIn: "7d" } // 7 days
  );
};

export const User = mongoose.model("User", UserSchema);
