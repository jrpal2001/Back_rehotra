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

    // 🏢 Floor number and label
    floorNumber: { type: Number, required: true }, // can be -1, 0, 1, 2...
    floorLabel: { type: String, trim: true }, // auto-generated from floorNumber

    // 🏠 Flat number (unique per floor in a building)
    flatNumber: { type: String, required: true, trim: true },

    // 🏠 Flat Type
    flatType: {
      type: String,
      enum: [
        "1BHK",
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

    // 🧱 Layout details (auto or custom)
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
    isAvailable: { type: Boolean, default: true },

    // 🛠️ Optional Service Providers
    serviceProviders: [{ type: Schema.Types.ObjectId, ref: "ServiceProvider" }],

    flatImage: { type: String, default: null },

    // 💰 Rent & Deposit
    rent: { type: Number, required: true },
    securityDeposit: { type: Number, required: true },
    rentNegotiable: { type: Boolean, default: false },
    maintenanceCharges: { type: Number, default: 0 },
    membersAllowed: { type: Number, required: true, default: 1 },

    // 🧘 Tenant Preferences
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
      billIncluded: { type: Boolean, default: true }, // ✅ assume included by default
      rrNumber: {
        type: String,
        required: function () {
          return this.electricity?.billIncluded === false;
        },
        default: null,
      },
      customerId: {
        type: String,
        required: function () {
          return this.electricity?.billIncluded === false;
        },
        default: null,
      },
    },

    // 💧 Water Info
    water: {
      billIncluded: { type: Boolean, default: true }, // ✅ assume included by default
      meterNumber: {
        type: String,
        required: function () {
          return this.water?.billIncluded === false;
        },
        default: null,
      },
    },


    // ⚙️ Appliances, Furniture, and Other Amenities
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

    furnitureItems: {
      singleBed: { type: Boolean, default: false },
      doubleBed: { type: Boolean, default: false },
      sofa: { type: Boolean, default: false },
      diningTable: { type: Boolean, default: false },
      chair: { type: Boolean, default: false },
      table: { type: Boolean, default: false },
      cupboard: { type: Boolean, default: false },
      wardrobe: { type: Boolean, default: false },
    },

    decorations: {
      curtains: { type: Boolean, default: false },
      blinds: { type: Boolean, default: false },
      lamps: { type: Boolean, default: false },
      wallArt: { type: Boolean, default: false },
      indoorPlants: { type: Boolean, default: false },
    },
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

  // Auto layout setup for 1BHK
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

  // Validate custom BHK
  if (this.flatType === "BHK" && !this.layoutDetails) {
    return next(new Error("Layout details are required for custom BHK flats."));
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
