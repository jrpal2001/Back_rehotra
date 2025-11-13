import mongoose from "mongoose";
const { Schema } = mongoose;

const serviceSchema = new Schema(
  {
    // 👤 Basic Details
    fullName: {
      type: String,
      required: true,
      trim: true,
    },
    phoneNumber: {
      type: String,
      required: true,
      trim: true,
    },
    dateOfBirth: {
      type: Date,
      default: null,
    },
    gender: {
      type: String,
      enum: ["Male", "Female", "Other"],
      default: null,
    },
    religion: {
      type: String,
      enum: [
        "Hindu",
        "Muslim",
        "Christian",
        "Sikh",
        "Taoism/Shinto",
        "Judaism",
        "Buddhism",
        "Other",
      ],
      default: null,
    },

    // 🪪 Identification & Verification
    profileImage: { type: String, default: null },
    idProof: { type: String, default: null },
    addressProof: { type: String, default: null },
    panCard: { type: String, default: null },
    licenseNumber: { type: String, default: null },
    licenseNumberImage: { type: String, default: null },

    // 🧰 Service Details
    serviceProvided: {
      type: String,
      enum: [
        // 🏠 Home & Indoor
        "Home Cleaning",
        "Deep Cleaning",
        "Plumbing",
        "Electrical",
        "Carpentry",
        "Painting",
        "Pest Control",
        "AC Installation & Repair",
        "Refrigerator Repair",
        "Washing Machine Repair",
        "Microwave Repair",
        "Appliance Repair",
        "Furniture Repair",
        "Glass Repair & Cleaning",
        "Floor Polishing",
        "Water Tank Cleaning",

        // 🌿 Outdoor & Utility
        "Gardening & Landscaping",
        "Pest Management",
        "Pool Cleaning",
        "Waterproofing",
        "Masonry Work",
        "Roof Maintenance",
        "Solar Panel Cleaning",
        "Drainage Maintenance",

        // 🧰 Technical & Infrastructure
        "CCTV Installation",
        "Security Systems",
        "Lift Maintenance",
        "Generator Service",
        "Internet & Wi-Fi Setup",
        "Networking",
        "Fire Safety Maintenance",
        "Inverter & Battery Service",

        // 🚗 Vehicle & Exterior
        "Vehicle Washing",
        "Parking Maintenance",
        "Gate Repair",
        "Signage Installation",

        // 🧑‍💼 Property & Other Services
        "Waste Collection",
        "Pest Disinfection",
        "Interior Designing",
        "Renovation & Remodeling",
        "Fabrication Work",
        "Civil Work",
        "Tile Work",
        "Glass Fitting",
        "Curtain & Blind Installation",
        "Lighting Installation",
        "Sound System Setup",
        "Event Maintenance",
        "Other",
      ],
      required: true,
      trim: true,
    },

    // 🕹️ Service Type
    serviceType: {
      type: String,
      enum: ["Offline", "Online"],
      required: true,
    },

    // 💰 Charges
    serviceCharges: {
      chargeType: {
        type: String,
        enum: ["per month", "per day", "per service", "per hour"],
        required: true,
      },
      price: {
        type: Number,
        required: true,
        min: 0,
      },
    },

    // ⏰ Working Hours
    workingHours: {
      days: {
        type: [String],
        enum: [
          "Monday",
          "Tuesday",
          "Wednesday",
          "Thursday",
          "Friday",
          "Saturday",
          "Sunday",
        ],
        required: true,
      },
      startTime: {
        type: String, // e.g. "09:00 AM"
        required: true,
      },
      endTime: {
        type: String, // e.g. "06:00 PM"
        required: true,
      },
    },

    // 📍 Location & Range
    location: {
      type: {
        type: String,
        enum: ["Point"],
        default: "Point",
      },
      coordinates: {
        type: [Number], // [longitude, latitude]
        required: true,
      },
    },
    serviceAreaAvailability: {
      type: String,
      required: true,
      trim: true,
    },
    serviceRangeKm: {
      type: Number,
      required: true,
      min: 1,
    },

    // ⚙️ Availability
    isVerified: { type: Boolean, default: false },
    isAvailable: { type: Boolean, default: true },
  },
  { timestamps: true }
);

// 🗺️ Create geospatial index for location-based queries
serviceSchema.index({ location: "2dsphere" });

export default mongoose.model("Service", serviceSchema);
