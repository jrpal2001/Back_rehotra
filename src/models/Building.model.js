import mongoose from "mongoose";
const { Schema } = mongoose;

const buildingSchema = new Schema(
  {
    // 👤 Linked Owner and Managers
    owner: {
      type: Schema.Types.ObjectId,
      ref: "Owner",
      required: true,
    },
    // 👥 Multiple managers can be assigned to a building
    managers: [{
      type: Schema.Types.ObjectId,
      ref: "Manager",
    }],
    // 🏠 Basic Info
    buildingOwnerName: { type: String, trim: true },
    buildingName: { type: String, required: true, trim: true },
    phoneNumber: { type: String, required: true, trim: true },
    buildingImage: [{ type: String }], // Multiple building images

    // Address Info
    buildingAddress: { type: String, required: true, trim: true },
    buildingCity: { type: String, required: true, trim: true },
    buildingState: { type: String, required: true, trim: true },
    buildingPinCode: { type: String, required: true, trim: true },
    buildingLocation: { type: String, trim: true }, // coordinates or map link
    buildingLocationImage: { type: String, default: null },
    // 🧱 Structure
    numberOfFloors: { type: Number, required: true, min: 1 },
    flatsPerFloor: { type: Number, default: 0 },

    floors: [
      {
        floorNumber: { type: Number, required: true }, // e.g., -1 (Basement), 0 (Ground), etc.
        floorLabel: { type: String, trim: true }, // “Ground Floor”, “1st Floor”, etc.
        flatsCount: { type: Number, default: 0 },
      },
    ],

    // ⚙️ Amenities
    amenities: {
      gatedSecurity: { type: Boolean, default: false },
      lift: { type: Boolean, default: false },
      powerBackup: { type: Boolean, default: false },
      carParking: { type: Boolean, default: false },
      bikeParking: { type: Boolean, default: false },
      water24x7: { type: Boolean, default: false },
      cctv: { type: Boolean, default: false },
      wasteDisposal: { type: Boolean, default: false },
      maintenanceStaff: { type: Boolean, default: false },
      solarHeater: { type: Boolean, default: false },
      solarPanel: { type: Boolean, default: false },
      rainWaterHarvesting: { type: Boolean, default: false },
      kidsPlayArea: { type: Boolean, default: false },
      petFriendly: { type: Boolean, default: false },
      gym: { type: Boolean, default: false },
      garden: { type: Boolean, default: false },
      communityHall: { type: Boolean, default: false },
      visitorParking: { type: Boolean, default: false },
      hospitalNearby: { type: Boolean, default: false },
      marketNearby: { type: Boolean, default: false },
      schoolNearby: { type: Boolean, default: false },

      // 🆕 New Amenities added
      freeWifi: { type: Boolean, default: false },
      paidWifi: { type: Boolean, default: false },
      gasLine: { type: Boolean, default: false },
      playground: { type: Boolean, default: false },
      club: { type: Boolean, default: false },
      fireSafety: { type: Boolean, default: false },
      onSiteMaintenance: { type: Boolean, default: false },
      elevator: { type: Boolean, default: false }, // Alias for lift
      rampAccess: { type: Boolean, default: false },
      kidsFriendly: { type: Boolean, default: false },
    },

    // ⚡ Electricity Info (Building Level)
    electricity: {
      billIncluded: { type: Boolean, default: true },
      rrNumber: { type: String, default: null },
      customerId: { type: String, default: null },
    },

    // 💧 Water Info (Building Level)
    water: {
      billIncluded: { type: Boolean, default: true },
      rrNumber: { type: String, default: null },
      customerId: { type: String, default: null },
    },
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

    // 🏷️ Property Mode (Rent, Lease, or Both)
    propertyMode: {
      type: String,
      enum: ["Rent", "Lease", "Both"],
      default: "Both",
    },

    // 🔗 Linked Collections
    flats: [{ type: Schema.Types.ObjectId, ref: "Flat" }],
    tenants: [{ type: Schema.Types.ObjectId, ref: "Tenant" }],

    // 📊 Dashboard Stats
    totalFlats: { type: Number, default: 0 },
    occupiedFlats: { type: Number, default: 0 },
    vacantFlats: { type: Number, default: 0 },
  },
  { timestamps: true }
);

//
// 🧩 Utility: Convert floorNumber → human-readable label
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

//
// 🧠 Auto-generate floors when creating or changing floor count
//
buildingSchema.pre("save", function (next) {
  if (this.isNew || this.isModified("numberOfFloors")) {
    const floorsArray = [];

    // Add Basement
    floorsArray.push({ floorNumber: -1, floorLabel: "Basement", flatsCount: 0 });

    // Add Ground floor
    floorsArray.push({ floorNumber: 0, floorLabel: "Ground Floor", flatsCount: 0 });

    // Add numbered floors
    for (let i = 1; i <= this.numberOfFloors; i++) {
      floorsArray.push({
        floorNumber: i,
        floorLabel: getFloorLabel(i),
        flatsCount: 0,
      });
    }

    this.floors = floorsArray;
  }
  next();
});

//
// 🧮 Fixed updateFlatStats() to prevent version conflicts
//
buildingSchema.methods.updateFlatStats = async function () {
  const Flat = mongoose.model("Flat");

  const flats = await Flat.find({ building: this._id });
  const total = flats.length;
  const occupied = flats.filter((f) => !f.isAvailable).length;
  const vacant = total - occupied;

  const floorCounts = {};
  flats.forEach((f) => {
    floorCounts[f.floorNumber] = (floorCounts[f.floorNumber] || 0) + 1;
  });

  this.floors = this.floors.map((f) => ({
    ...f.toObject(),
    flatsCount: floorCounts[f.floorNumber] || 0,
  }));

  this.totalFlats = total;
  this.occupiedFlats = occupied;
  this.vacantFlats = vacant;

  // ✅ Direct DB update to avoid version conflict errors
  await mongoose.model("Building").findByIdAndUpdate(
    this._id,
    {
      floors: this.floors,
      totalFlats: this.totalFlats,
      occupiedFlats: this.occupiedFlats,
      vacantFlats: this.vacantFlats,
    },
    { new: true, useFindAndModify: false }
  );
};

export default mongoose.model("Building", buildingSchema);
