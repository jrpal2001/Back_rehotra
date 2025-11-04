import mongoose from "mongoose";
const { Schema } = mongoose;

const buildingSchema = new Schema(
  {
    // 👤 Linked Owner and Manager
    owner: {
      type: Schema.Types.ObjectId,
      ref: "Owner",
      required: true,
    },
    manager: {
      type: Schema.Types.ObjectId,
      ref: "Manager",
      default: null,
    },

    // 🏠 Basic Info
    buildingName: { type: String, required: true, trim: true },
    phoneNumber: {
      type: String,
      required: true,
      unique: true,
      sparse: true,
      index: true,
      trim: true,
    },
    buildingImage: { type: String, default: null },

    // 📍 Address Info
    buildingAddress: { type: String, required: true, trim: true },
    buildingCity: { type: String, required: true, trim: true },
    buildingState: { type: String, required: true, trim: true },
    buildingPinCode: { type: String, required: true, trim: true },
    buildingLocation: { type: String, required: true, trim: true }, // coordinates or map link

    // 🧱 Structure
    numberOfFloors: { type: Number, required: true, min: 1 },
    floors: [
      {
        floorNumber: { type: Number, required: true },
        flatsCount: { type: Number, default: 0 },
      },
    ],

    // ⚙️ Utilities & Features (boolean checkbox structure)
    amenities: {
      gatedSecurity: { type: Boolean, default: false },
      lift: { type: Boolean, default: false },
      powerBackup: { type: Boolean, default: false },
      carParking: { type: Boolean, default: false },
      bikeParking: { type: Boolean, default: false },
      water24x7: { type: Boolean, default: false }, // ✅ renamed key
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
    },

    // 💧 Utility Meters (optional)
    utilities: {
      motorelectricity: {
        shared: { type: Boolean, default: false }, // toggle switch
        rrNumber: { 
          type: String, 
          default: null,
          required: function () { return this.utilities?.electricity?.shared; }
        },
        customerId: { 
          type: String, 
          default: null,
          required: function () { return this.utilities?.electricity?.shared; }
        },
      },
      water: {
        shared: { type: Boolean, default: false }, // toggle switch
        rrNumber: { 
          type: String, 
          default: null,
          required: function () { return this.utilities?.water?.shared; }
        },
        customerId: { 
          type: String, 
          default: null,
          required: function () { return this.utilities?.water?.shared; }
        },
      },
    },


    // 🔗 Linked Collections
    flats: [{ type: Schema.Types.ObjectId, ref: "Flat" }],
    tenants: [{ type: Schema.Types.ObjectId, ref: "Tenant" }],

    // 📊 Summary Stats (for dashboard)
    totalFlats: { type: Number, default: 0 },
    occupiedFlats: { type: Number, default: 0 },
    vacantFlats: { type: Number, default: 0 },
  },
  { timestamps: true }
);

//
// 🧠 Auto-generate floor structure before save
//
buildingSchema.pre("save", function (next) {
  if (this.isModified("numberOfFloors")) {
    this.floors = Array.from({ length: this.numberOfFloors }, (_, i) => ({
      floorNumber: i + 1,
      flatsCount: this.floors?.[i]?.flatsCount || 0,
    }));
  }
  next();
});

//
// 🧮 Calculate flat stats automatically
//
buildingSchema.methods.updateFlatStats = async function () {
  const Flat = mongoose.model("Flat");
  const flats = await Flat.find({ building: this._id });

  const total = flats.length;
  const occupied = flats.filter((f) => !f.isAvailable).length;
  const vacant = total - occupied;

  this.totalFlats = total;
  this.occupiedFlats = occupied;
  this.vacantFlats = vacant;

  await this.save();
};

export default mongoose.model("Building", buildingSchema);
