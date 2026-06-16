import mongoose from "mongoose";
const { Schema } = mongoose;

const mealTimeSchema = new Schema({
  enabled: { type: Boolean, default: true },
  startTime: { type: String, default: "08:00" }, // Format: "HH:MM"
  endTime: { type: String, default: "10:00" }
}, { _id: false });

const amenitySchema = new Schema({
  name: { type: String, required: true, trim: true },
  count: { type: Number, default: null }
}, { _id: false });

const pgBuildingSchema = new Schema({
  owner: { type: Schema.Types.ObjectId, ref: "Owner", required: true },
  manager: { type: Schema.Types.ObjectId, ref: "Manager", default: null },
  name: { type: String, required: true, trim: true },
  description: { type: String, trim: true },
  
  // 📍 Address Info
  buildingAddress: { type: String, required: true, trim: true },
  buildingCity: { type: String, required: true, trim: true },
  buildingState: { type: String, required: true, trim: true },
  buildingPinCode: { type: String, required: true, trim: true },
  buildingLocation: {
    type: {
      type: String,
      enum: ["Point"],
      default: "Point"
    },
    coordinates: {
      type: [Number], // [longitude, latitude]
      required: true
    }
  },
  buildingLocationImage: { type: String, default: null },

  genderType: { type: String, enum: ["Boys", "Girls", "Unisex"], required: true },
  foodAllowType: { type: String, enum: ["Veg", "Non-Veg", "Both"], required: true },
  rules: [{ type: String }], 
  pgImages: [{ type: String }],
  totalFloors: { type: Number, required: true },
  commonAmenities: [amenitySchema],
  
  // 👤 Caretaker Info
  caretaker: {
    name: { type: String, required: true, trim: true },
    phone: { type: String, required: true, trim: true },
    alternatePhone: { type: String, trim: true },
    email: { type: String, trim: true }
  },

  // 🕒 Meal Configurations (TIMINGS ONLY - STRICTLY FOR UI DISPLAY TO TENANTS; NOT USED IN AUTOMATED SCHEDULING LOGIC)
  mealConfig: {
    breakfast: { type: mealTimeSchema, default: null },
    lunch: { type: mealTimeSchema, default: null },
    snacks: { type: mealTimeSchema, default: null },
    dinner: { type: mealTimeSchema, default: null }
  },

  // 🧹 Cleaning Config
  cleaningConfig: {
    enabled: { type: Boolean, default: false },
    cleaningDays: [{ 
      type: String, 
      enum: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] 
    }],
    startTime: { type: String, default: "09:00" }, // Format: "HH:MM"
    endTime: { type: String, default: "17:00" }
  },

  menuEndDate: { type: Date, default: null }, 
  isActive: { type: Boolean, default: true }
}, { 
  timestamps: true,
  toJSON: { 
    virtuals: true,
    transform: (doc, ret) => {
      if (ret.mealConfig) {
        for (const key of ["breakfast", "lunch", "snacks", "dinner"]) {
          if (ret.mealConfig[key] && ret.mealConfig[key].enabled === false) {
            delete ret.mealConfig[key];
          }
        }
      }
      return ret;
    }
  },
  toObject: { 
    virtuals: true,
    transform: (doc, ret) => {
      if (ret.mealConfig) {
        for (const key of ["breakfast", "lunch", "snacks", "dinner"]) {
          if (ret.mealConfig[key] && ret.mealConfig[key].enabled === false) {
            delete ret.mealConfig[key];
          }
        }
      }
      return ret;
    }
  }
});

pgBuildingSchema.index({ buildingLocation: "2dsphere" });

pgBuildingSchema.virtual("totalRooms", {
  ref: "PgRoom",
  localField: "_id",
  foreignField: "pgBuilding",
  count: true
});

pgBuildingSchema.virtual("totalBeds", {
  ref: "PgBed",
  localField: "_id",
  foreignField: "pgBuilding",
  count: true
});

export const PgBuilding = mongoose.model("PgBuilding", pgBuildingSchema);
export default PgBuilding;
