import mongoose from "mongoose";
const { Schema } = mongoose;

const buildingSaleSchema = new Schema(
  {
    // type
    type: {
      type: String,
      default: "building",
      immutable: true, // cannot be modified once saved
    },
    // 🧍 Listed By (User)
    listedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    propertyType: {
      type: String,
      enum: ["Residential", "Commercial", "Agricultural", "Industrial"],

    },
    listedByRole: {
      type: String,
      enum: ["Owner", "Tenant"],
      required: true,
    },

    // 🏠 Basic Info
    buildingName: { type: String, required: true, trim: true },

    // 🔢 Floor Structure
    totalFloors: { type: Number, required: true }, // e.g., 5

    // 🏢 Floor-wise Flats (Matches UI)
    floorWiseFlats: [
      {
        floorNumber: { type: Number, required: true },
        floorLabel: { type: String, required: true }, // Ground, 1st Floor, etc.

        flatType: {
          type: String,
          enum: [
            "Parking",
            "1 RK",
            "1 BHK",
            "2 BHK",
            "3 BHK",
            "4 BHK",
            "5 BHK",
            "6 BHK",
            "7 BHK",
            "8 BHK",
            "9 BHK",
            "10 BHK",
            "Flat",
            "Office",
            "Shop",
            "Stall",
            "Restaurant",
            "Warehouse",
            "Hospital",
            "Factory",
            "Company",
            "Showroom",
            "Garage",
            "Basement",
            "Cabin",
            "Villa",
            "Other",
          ],
          required: true,
        },

        flatsCount: { type: Number, required: true }, // UI: + / - buttons
      },
    ],

    // 📍 Address
    address: { type: String, required: true },
    city: { type: String, required: true },
    state: { type: String, required: true },
    pinCode: { type: String, required: true },
    location: { type: String }, // lat,long or map link

    // 📏 Measurements
    carpetAreaSqft: Number,
    builtUpAreaSqft: Number,
    propertyLengthFt: Number,
    propertyWidthFt: Number,

    // 🧭 Direction
    propertyDirection: {
      type: String,
      enum: [
        "East",
        "West",
        "North",
        "South",
        "North-East",
        "North-West",
        "South-East",
        "South-West",
      ],
    },

    // 💸 Pricing Details
    expectedPrice: { type: Number, required: true },
    pricePerSqft: Number,
    monthlyMaintenanceCharge: Number,

    // 🛋 Furnishing
    furnishing: {
      type: String,
      enum: ["Unfurnished", "Semi-Furnished", "Fully Furnished"],
      default: "Unfurnished",
    },

    // 🌟 Amenities
    amenities: {
      gatedSecurity: { type: Boolean, default: false },
      lift: { type: Boolean, default: false },
      powerBackup: { type: Boolean, default: false },
      parking: { type: Boolean, default: false },
      garden: { type: Boolean, default: false },
      playArea: { type: Boolean, default: false },
      gym: { type: Boolean, default: false },
      swimmingPool: { type: Boolean, default: false },
      clubHouse: { type: Boolean, default: false },
      sportsFacility: { type: Boolean, default: false },
    },

    // 🖼 Images
    propertyImages: [String],

    // 🗺️ Nearby Landmarks (UI EXACT)
    nearbyLandmarks: [
      {
        type: {
          type: String,
          enum: [
            "Metro Station",
            "Railway Station",
            "Bus Stop",
            "Airport",
            "Taxi/Auto Stand",
            "Highway/National Highway",
            "Multi-speciality Hospital",
            "Clinic",
            "Pharmacy/Medical Store",
            "Pre-Schools/Day Care",
            "Schools (CBSE/ICSE/State/International)",
            "Colleges",
            "Universities",
            "Coaching Centres/Tuition Centres",
            "Supermarket",
            "Vegetable & Fruit Market",
            "Malls",
            "Restaurants/Cafes",
            "Hotels",
            "Multiplex/Cinema Theater",
            "Gyms/Fitness Centers/Sports Clubs",
            "Spa/Beauty Salon",
            "Bank",
            "ATMs",
            "Post Office",
            "Police Station",
            "Parks (Garden, Lakes)",
            "Petrol Pumps",
            "EV Charging Stations",
            "Car Service/Garage",
            "Car/Bike Wash Stations",
            "Temple",
            "Other"
          ],
        },
        distanceValue: Number, // entered number
        distanceUnit: {
          type: String,
          enum: ["mtrs", "km"], // dropdown
        },
      },
    ],

    // 📝 Additional Details
    additionalDetails: String,
    ownerName: String,
    ownerPhone: String,
    // 🏷️ Status
    propertyStatus: {
      type: String,
      enum: ["Available", "Under Offer", "Sold"],
      default: "Available",
    },

    listedDate: { type: Date, default: Date.now },
    lastUpdated: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

buildingSaleSchema.pre("save", function (next) {
  this.lastUpdated = new Date();
  next();
});

export const BuildingSale = mongoose.model("BuildingSale", buildingSaleSchema);
