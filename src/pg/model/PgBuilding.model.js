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
  buildingLocation: { type: String, trim: true }, // coordinates or map link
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
    breakfast: { type: mealTimeSchema, default: () => ({ enabled: true, startTime: "08:00", endTime: "10:00" }) },
    lunch: { type: mealTimeSchema, default: () => ({ enabled: true, startTime: "12:30", endTime: "14:30" }) },
    snacks: { type: mealTimeSchema, default: () => ({ enabled: false, startTime: "16:30", endTime: "18:00" }) },
    dinner: { type: mealTimeSchema, default: () => ({ enabled: true, startTime: "20:00", endTime: "22:00" }) }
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
  toJSON: { virtuals: true },
  toObject: { virtuals: true }
});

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
