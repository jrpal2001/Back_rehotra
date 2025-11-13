import mongoose from "mongoose";
const { Schema } = mongoose;

const locationSchema = new Schema(
  {
    // 👤 User Reference (Owner, Tenant, or Manager)
    user: {
      type: Schema.Types.ObjectId,
      required: true,
      refPath: "userType", // Dynamic reference based on userType
    },
    userType: {
      type: String,
      required: true,
      enum: ["Owner", "Tenant", "Manager"],
    },

    // 📍 Location Coordinates (GeoJSON format for geospatial queries)
    location: {
      type: {
        type: String,
        enum: ["Point"],
        default: "Point",
      },
      coordinates: {
        type: [Number], // [longitude, latitude]
        required: true,
        validate: {
          validator: function (coords) {
            return (
              coords.length === 2 &&
              coords[0] >= -180 &&
              coords[0] <= 180 && // longitude
              coords[1] >= -90 &&
              coords[1] <= 90 // latitude
            );
          },
          message: "Invalid coordinates. Format: [longitude, latitude]",
        },
      },
    },

    // 📍 Address Details
    address: {
      street: { type: String, trim: true },
      city: { type: String, trim: true },
      state: { type: String, trim: true },
      country: { type: String, trim: true, default: "India" },
      pincode: { type: String, trim: true },
    },

    // 🎯 Location Metadata
    accuracy: {
      type: Number, // Accuracy in meters
      default: null,
    },
    locationSource: {
      type: String,
      enum: ["GPS", "Network", "Manual"],
      default: "GPS",
    },

    // ⏰ Activity Tracking
    isActive: {
      type: Boolean,
      default: true,
    },
    lastUpdated: {
      type: Date,
      default: Date.now,
    },
  },
  { timestamps: true }
);

// 🗺️ Create geospatial index for location-based queries
locationSchema.index({ location: "2dsphere" });

// 🔍 Index for fast user lookup
locationSchema.index({ user: 1, userType: 1 });

// 🔄 Update lastUpdated on save
locationSchema.pre("save", function (next) {
  this.lastUpdated = new Date();
  next();
});

export default mongoose.model("Location", locationSchema);
