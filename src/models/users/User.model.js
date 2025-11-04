import mongoose from "mongoose";
import jwt from "jsonwebtoken";

const { Schema } = mongoose;

const userBaseOptions = {
  discriminatorKey: "role", // field that identifies the model type
  collection: "users", // all stored in one collection
  timestamps: true, // adds createdAt & updatedAt
};

// ✅ Base user schema (common fields)
const UserSchema = new Schema(
  {
    fullName: { type: String, required: true, trim: true },
    email: { type: String, required: false, lowercase: true },
    phone: { type: String, trim: true },
    address: { type: String },
    udiquId: { type: String, },
    isActive: { type: Boolean, default: true },
    religion: {
      type: String,
      enum: ['Hindu', 'Muslim', 'Christian', 'Sikh', 'Taoism/Shinto', 'Judaism', 'Buddhism', 'Other'],
      default: null
    },
    gender: {
      type: String,
      enum: ['Male', 'Female', 'Other'],
      default: null
    },
     dateOfBirth: {
      type: Date,
      default: null
    }, 

    // Identity Proofs
    idProof: { type: String, default: null },
    addressProof: { type: String, default: null },
    pancaCard: { type: String, default: null },
    aadharCard: { type: String, default: null },   


  // ✅ Bank Details (nested object)
  bankDetails: {
    bankName: { type: String, trim: true },
    accountNumber: { type: String, trim: true },
    ifscCode: { type: String, trim: true, uppercase: true },
    accountHolderName: { type: String, trim: true },
    upiId: { type: String, trim: true },
    signature: { type: String, default: null },
  },
  refreshToken: { type: String, default: null },
  },
  userBaseOptions
);


UserSchema.methods.generateAccessToken = function () {
  return jwt.sign(
    {
      _id: this._id,
      phone: this.phone,
      role: this.role,
    },
    process.env.ACCESS_TOKEN_SECRET,
    { expiresIn: "1h" } // 1 hour validity
  );
};

UserSchema.methods.generateRefreshToken = function () {
  return jwt.sign(
    { _id: this._id },
    process.env.REFRESH_TOKEN_SECRET,
    { expiresIn: "7d" } // 7 days validity
  );
};

// Base model
export const User = mongoose.model("User", UserSchema);
