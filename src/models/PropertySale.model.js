import mongoose from "mongoose";
const { Schema } = mongoose;

const propertySaleSchema = new Schema(
  {
    // 🔗 Linked to Owner
    owner: {
      type: Schema.Types.ObjectId,
      ref: "Owner",
      required: true,
    },

    // 📦 Basic Property Info
    propertyType: {
      type: String,
      enum: ["Building", "Flat", "Plot", "Villa", "Commercial"],
      required: true,
    },
    title: { type: String, required: true, trim: true },
    description: { type: String, trim: true },
    propertyStatus: {
      type: String,
      enum: ["Available", "Under Offer", "Sold"],
      default: "Available",
    },

    // 📍 Location Details
    address: { type: String, required: true },
    city: { type: String, required: true },
    state: { type: String, required: true },
    pinCode: { type: String, required: true },
    location: { type: String, required: true }, // Google Map link or lat,long string

    // 📏 Property Dimensions
    builtUpAreaSqft: { type: Number, required: true },
    carpetAreaSqft: { type: Number },
    plotAreaSqft: { type: Number },
    totalFloors: { type: Number },
    floorNumber: { type: Number },

    // 🛏️ Room Details (for Flats/Villas)
    bedrooms: { type: Number, default: 0 },
    bathrooms: { type: Number, default: 0 },
    balconies: { type: Number, default: 0 },

    // 💰 Pricing Details
    expectedPrice: { type: Number, required: true },
    pricePerSqft: { type: Number },
    maintenanceCharge: { type: Number, default: 0 },
    negotiable: { type: Boolean, default: false },

    // 🧭 Direction Facing
    propertyDirection: {
      north: { type: Boolean, default: false },
      south: { type: Boolean, default: false },
      east: { type: Boolean, default: false },
      west: { type: Boolean, default: false },
      northEast: { type: Boolean, default: false },
      northWest: { type: Boolean, default: false },
      southEast: { type: Boolean, default: false },
      southWest: { type: Boolean, default: false },
    },

    // 🏗️ Furnishing
    furnishing: {
      unfurnished: { type: Boolean, default: false },
      semiFurnished: { type: Boolean, default: false },
      fullyFurnished: { type: Boolean, default: false },
    },

    // 🌟 Amenities
    amenities: {
      lift: { type: Boolean, default: false },
      parking: { type: Boolean, default: false },
      powerBackup: { type: Boolean, default: false },
      security: { type: Boolean, default: false },
      swimmingPool: { type: Boolean, default: false },
      gym: { type: Boolean, default: false },
      garden: { type: Boolean, default: false },
      clubHouse: { type: Boolean, default: false },
      playArea: { type: Boolean, default: false },
      intercom: { type: Boolean, default: false },
      fireSafety: { type: Boolean, default: false },
      maintenanceStaff: { type: Boolean, default: false },
    },

    // 🏞️ Nearby Landmarks
    nearbyLandmarks: [String],

    // 📸 Images
    propertyImages: [String],

    // 🗓️ Status & Audit
    isApproved: { type: Boolean, default: false }, // For Admin moderation
    listedDate: { type: Date, default: Date.now },
    lastUpdated: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

// 🧠 Auto-update `lastUpdated` timestamp
propertySaleSchema.pre("save", function (next) {
  this.lastUpdated = new Date();
  next();
});

export default mongoose.model("PropertySale", propertySaleSchema);
