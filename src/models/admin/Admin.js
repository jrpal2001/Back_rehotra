import mongoose from "mongoose";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";

const adminSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  phone: { type: String, required: true, unique: true, trim: true },
  password: { type: String, required: true },
  refreshToken: { type: String, default: null },
  fcmToken: { type: String, default: null }, // ✅ Added FCM Token field
  createdAt: { type: Date, default: Date.now },
});

// ✅ Hash password before saving
adminSchema.pre("save", async function (next) {
  if (this.isModified("password")) {
    const salt = await bcrypt.genSalt(10);
    this.password = await bcrypt.hash(this.password, salt);
  }
  next();
});

// ✅ Compare password
adminSchema.methods.comparePassword = async function (password) {
  return bcrypt.compare(password, this.password);
};

// ✅ Generate Access Token
adminSchema.methods.generateAccessToken = function () {
  return jwt.sign(
    {
      _id: this._id,
      userType: "admin", // ✅ hardcoded so verifyJWT knows it's an admin
    },
    process.env.ACCESS_TOKEN_SECRET,
    { expiresIn: "2d" } // (2m) minutes for day (2d)
  );
};

// ✅ Generate Refresh Token
adminSchema.methods.generateRefreshToken = function () {
  return jwt.sign(
    {
      _id: this._id,
      email: this.email,
      userType: "admin", // ✅ must include this as well
    },
    process.env.REFRESH_TOKEN_SECRET,
    { expiresIn: "7d" }
  );
};

const Admin = mongoose.model("Admin", adminSchema);
export default Admin;
