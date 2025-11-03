// src/models/otp.model.js
import mongoose from "mongoose";

const otpSchema = new mongoose.Schema(
  {
    phone: {
      type: String,
      required: true,
    },
    otp: {
      type: String,
      required: true,
    },
    // purpose: {
    //   type: String,
    //   enum: ["register", "login", "resetPassword", "verifyPhone"],
    //   default: "verifyPhone",
    // },
    expiresAt: {
      type: Date,
      required: true,
      default: () => Date.now() + 5 * 60 * 1000, // expires in 5 minutes
    },
  },
  { timestamps: true }
);

// ✅ Auto-remove expired OTPs
otpSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const Otp = mongoose.model("Otp", otpSchema);
export default Otp;
