import mongoose from "mongoose";
const { Schema } = mongoose;

const flatSchema = new Schema(
  {
    // 🔗 Linked to Building
    building: {
      type: Schema.Types.ObjectId,
      ref: "Building",
      required: true,
    },

    // 🔗 Linked to Owner (User)
    owner: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    // 🏢 Floor number
    floorNumber: {
      type: Number,
      required: true,
      min: 1,
    },

    // 🏠 Flat Info
    flatNumber: { type: String, required: true },

    flatType: {
      type: String,
      enum: [
        "1BHK", "BHK", "Flat", "Office", "Shop", "Stall", "Restaurant", "Warehouse", "Hospital",
        "Factory", "Company", "Showroom", "Garage", "Basement", "Cabin", "Villa", "Other",
      ],
      required: true,
    },

    // 🧱 Layout details (only used if flatType === "BHK")
    layoutDetails: {
      kitchenCount: { type: Number, default: 1 },
      hallCount: { type: Number, default: 1 },
      diningCount: { type: Number, default: 0 },
      bedroomCount: { type: Number, default: 1 },
      attachedBathroomCount: { type: Number, default: 1 },
      commonBathroomCount: { type: Number, default: 0 },
    },

    areaInSqFt: { type: Number, required: true },
    rentAmount: { type: Number, required: true },
    depositAmount: { type: Number, default: 0 },
    isAvailable: { type: Boolean, default: true },

    // 🧾 Tenant (optional)
    tenant: {
      type: Schema.Types.ObjectId,
      ref: "User",
      default: null,
    },

    // 🛠️ Optional Service Providers
    serviceProviders: [
      {
        type: Schema.Types.ObjectId,
        ref: "ServiceProvider",
      },
    ],

    flatImage: {
      type: String,
      default: null,
    },

    rent: {
      type: Number,
      required: true,
    },
    seccurityDeposit: {
      type: Number,
      required: true,
    },  
    rentNegotiable: {
      type: String,
      enum: ["Negotiable", "Non-Negotiable"],
      required: true,
      default: "Non-Negotiable",
    },

    maintenanceCharges: {
      type: Number,
      required: optional,
    },

    menbersAllowed: {
      type: Number,
      required: true,
      default: 1,
    },
    religionPreference: {
      type: String,
      enum: ['No Preference', 'Hindu', 'Muslim', 'Christian', 'Sikh', 'Taoism/Shinto', 'Judaism', 'Buddhism', 'Other'],
      default: 'No Preference',
    },
    maritalStatusPreference: {
      type: String,
      enum: ['No Preference', 'Single', 'Married'],
      default: 'No Preference',
    },
    foodPreference: {
      type: String,
      enum: ['No Preference', 'Vegetarian', 'Non-Vegetarian', 'Vegan'],
      default: 'No Preference',
    },
    electricity: {
      billIncluded: {
      type: Boolean,
      default: false,
      },
    rrNumber: {
      type: String,
      required: function () {
      return this.electricity.billIncluded === false;
      },
      default: null,
      },
      customerId: {
      type: String,
      required: function () {
      return this.electricity.billIncluded === false;
      },
      default: null,
      },
    },
    water: {
      billIncluded: {
      type: Boolean,
      default: false,
      },
    meterNumber: {
      type: String,
      required: function () {
      return this.water.billIncluded === false;
      },
      default: null,
      },
    },
    flatServicesProvided: [
    {
     type: mongoose.Schema.Types.ObjectId,
     ref: "FlatServiceProvided",
     },
    ],

    appliances: [
      {
    name: {
      type: String,
      required: true,
      trim: true,
      enum: [
        "Ceiling Fan",
        "Light",
        "Air Cooler",
        "Window AC",
        "Split AC",
        "Exhaust Fan",
        "Geyser",
        "Refrigerator",
        "Washing Machine",
      ],
    },
    count: {
      type: Number,
    },
     },
    ],
    kitchenAppliances: [
     {
    name: {
      type: String,
      required: true,
      trim: true,
      enum: [ "Microwave", "Blender", "Water Filter", "Dishwasher", "Gas Stove", "Induction Cooktop",
               "Chimney", "Cylinder", "Washing Machine", "Fridge",],
    },
    count: {
      type: Number,
    },
      },
    ],
    furnitureItems: [
     {
    name: {
      type: String,
      required: true,
      trim: true,
      enum: [
        "single Bed", "Double Bed", "Bunk Bed", "Mattress", "Cupboard", "Wardrobe",
        "Sofa", "Dining Table", "Chair", "Table", "Bookshelf", "TV Unit", "Coffee Table", "Study Desk", ],
    },
    count: {
      type: Number,
    },
      },
    ],
    EntertainmentAppliances: [
     {
    name: {
      type: String,
      required: true,
      trim: true,
      enum: [
        "Television",
        "smart TV",
        "DTH",
        "Gaming Console",
        "Projector",
        "Sound System",
      ],
    },
    count: {
      type: Number,
    },
      },
    ],
    decorationItems: [
     {
    name: {
      type: String,
      required: true,
      trim: true,
      enum: [
        "Curtains",
        "blinds",
        "mattresses",
        "blankets",
        "cushions",
        "lamps",
        "Rugs",
        "Wall Art",
        "Indoor Plants",
        "Vases",
        "Clocks",
      ],
    },
    count: {
      type: Number,
    },
      },
    ],
    securityItems: [
     {
    name: {
      type: String,
      required: true,
      trim: true,
      enum: [
        "Smoke Detector",
        "Fire Extinguisher",
        "First Aid Kit",
        "Locks and keys",
        "Smart Lock",
        "Security Camera",
        "keys",
      ],
    },
    count: {
      type: Number,
    },
      },
    ],
    otherItems: [
      {
        name: {
          type: String,
          required: true,
          trim: true,
          enum: [
            "dustbin",
            "bucket",
            "other"
          ],
        },
        count: {
          type: Number,
        },
        customName: {
          type: String,
          trim: true,
          default: null, // used only when name === "Other"
        },
      },
    ],

  },
  { timestamps: true }
);

// ✅ Prevent duplicate flat numbers on same floor in same building
flatSchema.index({ building: 1, floorNumber: 1, flatNumber: 1 }, { unique: true });

// 🧠 Pre-save middleware
flatSchema.pre("save", function (next) {
  // Require layoutDetails only if flatType is "BHK"
  if (this.flatType === "BHK" && !this.layoutDetails) {
    return next(new Error("Layout details are required for custom BHK flats."));
  }

  // Auto-fill layout for 1BHK
  if (this.flatType === "1BHK") {
    this.layoutDetails = {
      kitchenCount: 1,
      hallCount: 1,
      diningCount: 0,
      bedroomCount: 1,
      attachedBathroomCount: 1,
      commonBathroomCount: 0,
    };
  }

  next();
});

export default mongoose.model("Flat", flatSchema);
