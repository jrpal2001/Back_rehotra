import { User } from "./User.model.js";
import mongoose from "mongoose";

const indianStates = [
  "Andhra Pradesh", "Arunachal Pradesh", "Assam", "Bihar", "Chhattisgarh", "Goa", "Gujarat", "Haryana",
  "Himachal Pradesh", "Jharkhand", "Karnataka", "Kerala", "Madhya Pradesh", "Maharashtra", "Manipur",
  "Meghalaya", "Mizoram", "Nagaland", "Odisha", "Punjab", "Rajasthan", "Sikkim", "Tamil Nadu", "Telangana",
  "Tripura", "Uttar Pradesh", "Uttarakhand", "West Bengal", "Andaman and Nicobar Islands", "Chandigarh",
  "Dadra and Nagar Haveli and Daman and Diu", "Delhi", "Jammu and Kashmir", "Ladakh", "Lakshadweep", "Puducherry"
];

const ManagerSchema = new mongoose.Schema(
  {
    // 🎓 Personal Info
    education: { type: String, trim: true },
    occupation: { type: String, trim: true },
    address: { type: String, trim: true },
    city: { type: String, trim: true },
    state: { type: String, enum: indianStates },
    pincode: { type: String, trim: true },

    // 🧩 Interlinks
    owner: { type: mongoose.Schema.Types.ObjectId, ref: "Owner", required: true },
    managedBuildings: [{ type: mongoose.Schema.Types.ObjectId, ref: "Building" }],
    managedFlats: [{ type: mongoose.Schema.Types.ObjectId, ref: "Flat" }],
    createdTenants: [{ type: mongoose.Schema.Types.ObjectId, ref: "Tenant" }],

    // 📊 Quick Stats for Dashboard
    buildingCount: { type: Number, default: 0 },
    flatCount: { type: Number, default: 0 },
    tenantCount: { type: Number, default: 0 },


    responsibilities: {
    rentCollection: { type: Boolean, default: false },
    maintenanceOversight: { type: Boolean, default: false },
    tenantCommunication: { type: Boolean, default: false },
    propertyInspection: { type: Boolean, default: false },
    tenantAdd: { type: Boolean, default: false },
    tenantAssign: { type: Boolean, default: false },
    moveTenant: { type: Boolean, default: false },
    removeTenant: { type: Boolean, default: false },
    managerDashboard: { type: Boolean, default: false },
  },

  // 🏢 Track assigned buildings/flats
  assignedProperties: [
    {
      building: { type: mongoose.Schema.Types.ObjectId, ref: "Building" },
      flats: [{ type: mongoose.Schema.Types.ObjectId, ref: "Flat" }],
    },
  ],
    // ⚙️ Status
    isActive: { type: Boolean, default: true },
    lastLogin: { type: Date, default: null },
  },
  { timestamps: true }
);

//
// 🧮 Helper method: update counts (buildings, flats, tenants)
//
ManagerSchema.methods.updateManagerStats = async function () {
  const Building = mongoose.model("Building");
  const Flat = mongoose.model("Flat");
  const Tenant = mongoose.model("Tenant");

  const [buildings, flats, tenants] = await Promise.all([
    Building.countDocuments({ manager: this._id }),
    Flat.countDocuments({ owner: this.owner, manager: this._id }),
    Tenant.countDocuments({ manager: this._id }),
  ]);

  this.buildingCount = buildings;
  this.flatCount = flats;
  this.tenantCount = tenants;
  await this.save();
};

//
// 🧠 Virtual Population (optional but useful for .populate())
// → You can populate manager.buildings directly.
//
ManagerSchema.virtual("buildings", {
  ref: "Building",
  localField: "managedBuildings",
  foreignField: "_id",
});

ManagerSchema.virtual("flats", {
  ref: "Flat",
  localField: "managedFlats",
  foreignField: "_id",
});

ManagerSchema.virtual("tenants", {
  ref: "Tenant",
  localField: "createdTenants",
  foreignField: "_id",
});

export const Manager = User.discriminator("Manager", ManagerSchema);
