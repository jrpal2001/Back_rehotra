import { User } from "./User.model.js";
import mongoose from "mongoose";

const indianStates = [
  "Andhra Pradesh","Arunachal Pradesh","Assam",  "Bihar","Chhattisgarh",  "Goa",  "Gujarat",  "Haryana",
    "Himachal Pradesh",  "Jharkhand",  "Karnataka",  "Kerala",  "Madhya Pradesh",  "Maharashtra",
  "Manipur",  "Meghalaya",  "Mizoram",  "Nagaland", "Odisha",  "Punjab",  "Rajasthan",  "Sikkim",  "Tamil Nadu",
  "Telangana",  "Tripura",  "Uttar Pradesh",  "Uttarakhand",  "West Bengal",  "Andaman and Nicobar Islands",
  "Chandigarh",  "Dadra and Nagar Haveli and Daman and Diu",  "Delhi",  "Jammu and Kashmir",  "Ladakh",  "Lakshadweep",  "Puducherry",
];


const ManagerSchema = new mongoose.Schema({
  education: { type: String },
  occupation: { type: String },
  managedBuildings: [{ type: mongoose.Schema.Types.ObjectId, ref: "Building" }],
  address: { type: String, trim: true },
  city: { type: String, trim: true },
  state: {
    type: String,
    trim: true,
    enum: indianStates
    // required: true,
  },
  pincode: { type: String, trim: true },
});

export const Manager = User.discriminator("Manager", ManagerSchema);
