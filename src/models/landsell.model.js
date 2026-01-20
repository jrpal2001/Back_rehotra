import mongoose from "mongoose";
const { Schema } = mongoose;

const landSellSchema = new Schema(
  {
    // 🧍 Who listed it?
    listedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    listedByRole: {
      type: String,
      enum: ["Owner", "Tenant"],
    },

    // 🏡 Land Basic Info
    propertyName: { type: String, required: true },
    propertyType: {
      type: String,
      enum: ["Residential", "Commercial", "Agricultural", "Industrial"],

    },

    // 📍 Address
    address: { type: String, },
    city: { type: String, },
    state: { type: String, },
    pinCode: { type: String, },
    location: { type: String }, // lat,long or map link

    // 📏 Land Measurements
    propertyLength: Number,
    propertyWidth: Number,
    totalAreaSqft: Number,
    pricePerSqft: Number,
    totalPrice: { type: Number, },

    // 🧭 Direction
    propertyDirection: {
      type: String,
      enum: ["East", "West", "North", "South",
        "North-East", "North-West", "South-East", "South-West"],
    },

    // 📸 Images
    propertyImages: [String],

    // type

    type: {
      type: String,
      default: "land",
      immutable: true,   // so nobody can modify it
    },

    // 🌍 Nearby Landmarks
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
        distanceValue: { type: Number },
        distanceUnit: {
          type: String,
          enum: ["mtrs", "km"],
        }
      }],


    // 📝 Extra fields
    additionalDetails: String,
    ownerName: String,
    ownerPhone: String,

    // 🔖 Status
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

// auto update
landSellSchema.pre("save", function (next) {
  this.lastUpdated = new Date();
  next();
});

export const LandSell = mongoose.model("LandSell", landSellSchema);
