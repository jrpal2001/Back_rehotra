import mongoose from "mongoose";
const { Schema } = mongoose;

//
// 🧠 Helper: Convert floor number → readable floor label
//
const getFloorLabel = (num) => {
  if (num === -1) return "Basement";
  if (num === 0) return "Ground Floor";
  const suffix =
    num % 10 === 1 && num !== 11
      ? "st"
      : num % 10 === 2 && num !== 12
        ? "nd"
        : num % 10 === 3 && num !== 13
          ? "rd"
          : "th";
  return `${num}${suffix} Floor`;
};

const flatSchema = new Schema(
  {
    // 🔗 Linked to Building
    building: {
      type: Schema.Types.ObjectId,
      ref: "Building",
      required: true,
    },

    // 🔗 Linked to Owner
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

    // 🔗 Linked to Tenant (optional)
    tenant: {
      type: Schema.Types.ObjectId,
      ref: "Tenant",
      default: null,
    },

    // 📜 Previous Tenants History
    previousTenants: [
      {
        assignment: {
          type: Schema.Types.ObjectId,
          ref: "Assignment",
          default: null,
        },
        tenant: {
          type: Schema.Types.ObjectId,
          ref: "Tenant",
          required: true,
        },
        moveInDate: { type: Date },
        moveOutDate: { type: Date },
        rentAmount: { type: Number },
        addedAt: { type: Date, default: Date.now },
      },
    ],

    // 🏢 Floor number and label
    floorNumber: { type: Number, required: true }, // can be -1, 0, 1, 2...
    floorLabel: { type: String, trim: true }, // auto-generated from floorNumber

    // 🏠 Flat number (unique per floor in a building)
    flatNumber: { type: String, required: true, trim: true },

    // 🏠 Flat Type
    flatType: {
      type: String,
      enum: [
        "1RK",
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
        "BHK",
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

    // 🧱 Layout details - only for custom "BHK" type (no defaults to prevent auto-creation)
    layoutDetails: {
      type: {
        kitchenCount: { type: Number },
        hallCount: { type: Number },
        diningCount: { type: Number },
        bedroomCount: { type: Number },
        attachedBathroomCount: { type: Number },
        commonBathroomCount: { type: Number },
      },
      default: null,
    },

    // 📏 Flat Info
    areaInSqFt: { type: Number, required: true },
    isAvailable: { type: Boolean, default: true },

    // 🛏️ Bachelor vacancy - tracks if more bachelors can join (separate from isAvailable)
    hasVacancy: { type: Boolean, default: false },

    // 🛠️ Optional Service Providers
    serviceProviders: [{ type: Schema.Types.ObjectId, ref: "ServiceProvider" }],

    flatImage: [{ type: String, default: null }],

    // 💰 Rent & Deposit
    rent: { type: Number, required: true },
    securityDeposit: { type: Number, required: true },
    rentNegotiable: { type: Boolean, default: false },
    maintenanceCharges: { type: Number, default: 0 },
    membersAllowed: { type: Number, required: true, default: 1 },

    // 🧘 Tenant Preferences
    preferences: {
      // religionPreferenceEnabled: { type: Boolean, default: false },
      // foodPreferenceEnabled: { type: Boolean, default: false },
      religion: {
        hindu: { type: Boolean, default: false },
        muslim: { type: Boolean, default: false },
        christian: { type: Boolean, default: false },
        sikh: { type: Boolean, default: false },
        buddhist: { type: Boolean, default: false },
        judism: { type: Boolean, default: false },
        taoism: { type: Boolean, default: false },
        shinto: { type: Boolean, default: false },
        other: { type: Boolean, default: false },
        jainism: { type: Boolean, default: false },
      },
      maritalStatus: {
        Bachelor: { type: Boolean, default: false },
        Family: { type: Boolean, default: false },
      },
      food: {
        vegetarian: { type: Boolean, default: false },
        nonVegetarian: { type: Boolean, default: false },
        vegan: { type: Boolean, default: false },
      },
    },
    petsAllowed: { type: Boolean, default: false },
    parking: {
      car: { type: Boolean },
      bike: { type: Boolean },
      auto: { type: Boolean },
    },    
    // ⚡ Electricity Info (Flat Level - Optional)
    electricity: {
      rrNumber: { type: String, default: null },
      customerId: { type: String, default: null },
    },

    // 💧 Water Info (Flat Level - Optional)
    water: {
      rrNumber: { type: String, default: null },
      customerId: { type: String, default: null },
    },

    tolet: { type: Boolean, default: true },
    toletSince: { type: Date, default: null }, // When the flat was made available for to-let

    // ⚙️ Appliances, Furniture, and Other Amenities
    appliances: {
      ceilingFan: { type: String, default: null },
      light: { type: String, default: null },
      airCooler: { type: String, default: null },
      windowAC: { type: String, default: null },
      splitAC: { type: String, default: null },
      exhaustFan: { type: String, default: null },
      geyser: { type: String, default: null },
      refrigerator: { type: String, default: null },
      washingMachine: { type: String, default: null },
    },

    electronnics: {
      router: { type: Boolean, default: false },
      computer: { type: Boolean, default: false },
      inverterbattery: { type: Boolean, default: false },
    },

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
      oven: { type: Boolean, default: false },
    },
    entertainment: {
      tv: { type: String, default: null },
      smarttv: { type: String, default: null },
      dishbox: { type: String, default: null },
      projector: { type: String, default: null },
      soundsystem: { type: String, default: null },
    },
    furnitureItems: {
      singleBed: { type: String, default: null },
      almari: { type: String, default: null },
      doubleBed: { type: String, default: null },
      bunkbed: { type: String, default: null },
      sofa: { type: String, default: null },
      chair: { type: String, default: null },
      table: { type: String, default: null },
      cupboard: { type: String, default: null },
      wardrobe: { type: String, default: null },
    },

    decorations: {
      curtains: { type: String, default: null },
      blinds: { type: String, default: null },
      blanket: { type: String, default: null },
      wallArt: { type: String, default: null },
      wallclock: { type: String, default: null },
      mattress: { type: String, default: null },
      pillow: { type: String, default: null },

    },
    security: {
      smartlock: { type: String, default: null },
      keys: { type: String, default: null },
      locks: { type: String, default: null },
    },
    other: {
      dustbin: { type: String, default: null },
      bucket: { type: String, default: null },
    }
  },
  { timestamps: true }
);

//
// ✅ Prevent duplicate flat numbers on same floor in same building
//
flatSchema.index({ building: 1, floorNumber: 1, flatNumber: 1 }, { unique: true });

//
// 🧩 Pre-save hooks
//
flatSchema.pre("save", function (next) {
  // Auto-generate readable floor label
  this.floorLabel = getFloorLabel(this.floorNumber);

  // Validate custom BHK - layoutDetails is ONLY required for custom "BHK" type
  if (this.flatType === "BHK" && !this.layoutDetails) {
    return next(new Error("Layout details are required for custom BHK flats."));
  }

  // For specific BHK types (1 BHK to 10 BHK) and other types, layoutDetails should be null
  if (this.flatType !== "BHK") {
    this.layoutDetails = null;
  }

  // Auto-set toletSince when tolet becomes true
  if (this.isModified("tolet")) {
    if (this.tolet === true && !this.toletSince) {
      this.toletSince = new Date();
    } else if (this.tolet === false) {
      this.toletSince = null;
    }
  }

  // Set toletSince on new document if tolet is true
  if (this.isNew && this.tolet === true && !this.toletSince) {
    this.toletSince = new Date();
  }

  next();
});

//
// 🔁 Update building stats after creating/updating/deleting flats
//
flatSchema.post("save", async function () {
  try {
    const Building = mongoose.model("Building");
    const building = await Building.findById(this.building);
    if (building) await building.updateFlatStats();
  } catch (err) {
    console.error("❌ Error updating building stats after flat save:", err);
  }
});

flatSchema.post("remove", async function () {
  try {
    const Building = mongoose.model("Building");
    const building = await Building.findById(this.building);
    if (building) await building.updateFlatStats();
  } catch (err) {
    console.error("❌ Error updating building stats after flat delete:", err);
  }
});

export default mongoose.model("Flat", flatSchema);
