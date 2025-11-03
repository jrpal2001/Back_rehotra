import mongoose from "mongoose";
const { Schema } = mongoose;

const buildingSchema = new Schema(
  {
    // 🔗 Reference to Building Owner (User)
    owner: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    buildingName: {
      type: String,
      required: true,
      trim: true,
    },

    phoneNumber: {
      type: String,
      required: true,
      unique: true,
      sparse: true,
      index: true,
    },

    buildingImage: {
      type: String,
      default: null,
    },

    buildingAddress: {
      type: String,
      required: true,
      trim: true,
    },
    buildingCity: {
      type: String,
      required: true,
      trim: true,
    },
    buildingState: {
      type: String,
      required: true,
      trim: true,
    },
    buildingPinCode: {
      type: String,
      required: true,
      trim: true,
    },
    buildingLocation: {
      type: String,
      required: true,
    },

    // 📊 Type of billing
    sharingBilling: {
      type: Boolean,
      default: false,
    },
    

    // 🏗️ Floors info
    numberOfFloors: {
      type: Number,
      required: true,
      min: 1,
    },

    floors: [
      {
        floorNumber: { type: Number, required: true },
        flatsCount: { type: Number, default: 0 },
      },
    ],

    // 🧩 Amenities
    amenities: {
      basicAmenities: {
        type: [String],
        enum: [
          "Gated Society",
          "24/7 Water",
          "Car Parking",
          "Bike Parking",
          "Lift",
          "Security Guard",
          "Visitor Parking",
          "Waste Disposal",
        ],
        default: [],
      },
      ecoFriendlyFeatures: {
        type: [String],
        enum: [
          "Rainwater Harvesting",
          "Solar Heater",
          "Solar Panel",
          "Recycling System",
          "Green Landscaping",
        ],
        default: [],
      },
      utilities: {
        type: [String],
        enum: [
          "Power Backup",
          "Gas Line",
          "CCTV",
          "Free WiFi",
          "Paid WiFi",
          "Water Purifier",
          "Laundry Room",
          "Intercom",
        ],
        default: [],
      },
      lifestyle: {
        type: [String],
        enum: [
          "Kids Friendly",
          "Pet Friendly",
          "Gym",
          "Club House",
          "Swimming Pool",
          "Garden Area",
          "Playground",
          "Community Hall",
        ],
        default: [],
      },
      safetyAndMaintenance: {
        type: [String],
        enum: [
          "Fire Safety",
          "Earthquake Resistant",
          "24/7 Security",
          "Maintenance Staff",
          "Emergency Exit",
          "First Aid Kit",
        ],
        default: [],
      },
      accessibility: {
        type: [String],
        enum: [
          "Wheelchair Access",
          "Lift Access",
          "Nearby Bus Stop",
          "Nearby Metro Station",
          "Hospital Nearby",
          "School Nearby",
          "Market Nearby",
          "Public Park Nearby",
        ],
        default: [],
      },
      direction: {
        type: [String],
        enum: [
          "North",
          "South",
          "East",
          "West",
          "North-East",
          "North-West",
          "South-East",
          "South-West",
        ],
        default: [],
      },
    },
  },
  { timestamps: true }
);

// 🧠 Auto-generate floors based on numberOfFloors
buildingSchema.pre("save", function (next) {
  if (!this.isModified("numberOfFloors")) return next();

  this.floors = Array.from({ length: this.numberOfFloors }, (_, i) => ({
    floorNumber: i + 1,
    flatsCount: this.floors?.[i]?.flatsCount || 0,
  }));

  next();
});

export default mongoose.model("Building", buildingSchema);
