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

    // 🏡 Land Basic Info
    propertyName: { type: String, required: true },
    propertyType: {
      type: String,
      enum: ["Residential", "Commercial", "Agricultural", "Industrial"],
      
    },

    // 📍 Address
    address: { type: String,  },
    city: { type: String,  },
    state: { type: String,  },
    pinCode: { type: String,  },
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
      enum: ["East","West","North","South",
        "North-East","North-West","South-East","South-West"],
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
        "School","Mall","Park","Hospital","Bank","Bus Stop","Metro Station",
        "Airport","Railway Station","Temple","Restaurant","Supermarket","Other"],
      
    },
    distanceValue: {type: Number},
    distanceUnit: {
      type: String,
      enum: ["mtrs", "km"],}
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
