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
      ref: "Owner",
      required: true,
    },

    // 🔗 Linked to Manager (optional)
    manager: {
      type: Schema.Types.ObjectId,
      ref: "Manager",
      default: null,
    },
    tenant: { type: Schema.Types.ObjectId, ref: "Tenant", default: null },

    // 🏢 Floor number
    floorNumber: {
      type: Number,
      required: true,
      min: 1,
    },

    // 🏠 Flat number
    flatNumber: { type: String, required: true, trim: true },

    // 🏠 Flat Type
    flatType: {
      type: String,
      enum: [
        "1BHK", // ✅ auto layout
        "BHK",  // ✅ custom layout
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

    // 🧱 Layout details (used only if flatType === "BHK")
    layoutDetails: {
      kitchenCount: { type: Number, default: 1 },
      hallCount: { type: Number, default: 1 },
      diningCount: { type: Number, default: 0 },
      bedroomCount: { type: Number, default: 1 },
      attachedBathroomCount: { type: Number, default: 1 },
      commonBathroomCount: { type: Number, default: 0 },
    },

    // 📏 Flat Info
    areaInSqFt: { type: Number, required: true },
    rentAmount: { type: Number, required: true },
    depositAmount: { type: Number, default: 0 },
    isAvailable: { type: Boolean, default: true },

    // 🧾 Tenant (optional)
    tenant: {
      type: Schema.Types.ObjectId,
      ref: "Tenant",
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

    // 💰 Rent & Deposit
    rent: { type: Number, required: true },
    securityDeposit: { type: Number, required: true },
    rentNegotiable: { type: Boolean, default: false },

    maintenanceCharges: { type: Number, default: 0 },

    membersAllowed: { type: Number, required: true, default: 1 },

    // 🧘 Tenant Preferences (checkbox-based)
    preferences: {
      religionPreferenceEnabled: { type: Boolean, default: false },
      maritalStatusPreferenceEnabled: { type: Boolean, default: false },
      foodPreferenceEnabled: { type: Boolean, default: false },

      religion: {
        hindu: { type: Boolean, default: false },
        muslim: { type: Boolean, default: false },
        christian: { type: Boolean, default: false },
        sikh: { type: Boolean, default: false },
        buddhist: { type: Boolean, default: false },
        other: { type: Boolean, default: false },
      },
      maritalStatus: {
        single: { type: Boolean, default: false },
        married: { type: Boolean, default: false },
      },
      food: {
        vegetarian: { type: Boolean, default: false },
        nonVegetarian: { type: Boolean, default: false },
        vegan: { type: Boolean, default: false },
      },
    },

    // ⚡ Electricity Info
    electricity: {
      billIncluded: { type: Boolean, default: false },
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

    // 💧 Water Info
    water: {
      billIncluded: { type: Boolean, default: false },
      meterNumber: {
        type: String,
        required: function () {
          return this.water.billIncluded === false;
        },
        default: null,
      },
    },

    // 🔗 Flat Services
    flatServicesProvided: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: "FlatServiceProvided",
      },
    ],

    // ⚙️ Appliances (Booleans for checkboxes)
    appliances: {
      ceilingFan: { type: Boolean, default: false },
      light: { type: Boolean, default: false },
      airCooler: { type: Boolean, default: false },
      windowAC: { type: Boolean, default: false },
      splitAC: { type: Boolean, default: false },
      exhaustFan: { type: Boolean, default: false },
      geyser: { type: Boolean, default: false },
      refrigerator: { type: Boolean, default: false },
      washingMachine: { type: Boolean, default: false },
    },

    // 🍳 Kitchen Appliances
    kitchenAppliances: {
      microwave: { type: Boolean, default: false },
      blender: { type: Boolean, default: false },
      waterFilter: { type: Boolean, default: false },
      dishwasher: { type: Boolean, default: false },
      gasStove: { type: Boolean, default: false },
      inductionCooktop: { type: Boolean, default: false },
      chimney: { type: Boolean, default: false },
      cylinder: { type: Boolean, default: false },
      fridge: { type: Boolean, default: false },
    },

    // 🪑 Furniture Items
    furnitureItems: {
      singleBed: { type: Boolean, default: false },
      doubleBed: { type: Boolean, default: false },
      bunkBed: { type: Boolean, default: false },
      mattress: { type: Boolean, default: false },
      cupboard: { type: Boolean, default: false },
      wardrobe: { type: Boolean, default: false },
      sofa: { type: Boolean, default: false },
      diningTable: { type: Boolean, default: false },
      chair: { type: Boolean, default: false },
      table: { type: Boolean, default: false },
      bookshelf: { type: Boolean, default: false },
      tvUnit: { type: Boolean, default: false },
      coffeeTable: { type: Boolean, default: false },
      studyDesk: { type: Boolean, default: false },
    },

    // 🎮 Entertainment
    entertainment: {
      television: { type: Boolean, default: false },
      smartTV: { type: Boolean, default: false },
      dth: { type: Boolean, default: false },
      gamingConsole: { type: Boolean, default: false },
      projector: { type: Boolean, default: false },
      soundSystem: { type: Boolean, default: false },
    },

    // 🎨 Decorations
    decorations: {
      curtains: { type: Boolean, default: false },
      blinds: { type: Boolean, default: false },
      mattresses: { type: Boolean, default: false },
      blankets: { type: Boolean, default: false },
      cushions: { type: Boolean, default: false },
      lamps: { type: Boolean, default: false },
      rugs: { type: Boolean, default: false },
      wallArt: { type: Boolean, default: false },
      indoorPlants: { type: Boolean, default: false },
      vases: { type: Boolean, default: false },
      clocks: { type: Boolean, default: false },
    },

    // 🔐 Security Items
    securityItems: {
      smokeDetector: { type: Boolean, default: false },
      fireExtinguisher: { type: Boolean, default: false },
      firstAidKit: { type: Boolean, default: false },
      locksAndKeys: { type: Boolean, default: false },
      smartLock: { type: Boolean, default: false },
      securityCamera: { type: Boolean, default: false },
      spareKeys: { type: Boolean, default: false },
    },

    // 🧺 Miscellaneous Items
    otherItems: {
      dustbin: { type: Boolean, default: false },
      bucket: { type: Boolean, default: false },
      others: { type: Boolean, default: false },
    },
  },
  { timestamps: true }
);

// ✅ Prevent duplicate flat numbers on same floor in same building
flatSchema.index({ building: 1, floorNumber: 1, flatNumber: 1 }, { unique: true });

// 🧠 Pre-save middleware for layout logic
flatSchema.pre("save", function (next) {
  // If 1BHK, auto-fill layout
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

  // If custom BHK, ensure layout details exist
  if (this.flatType === "BHK" && !this.layoutDetails) {
    return next(new Error("Layout details are required for custom BHK flats."));
  }

  next();
});

export default mongoose.model("Flat", flatSchema);
