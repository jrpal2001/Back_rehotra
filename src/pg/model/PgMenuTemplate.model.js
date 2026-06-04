import mongoose from "mongoose";
const { Schema } = mongoose;

const pgMenuTemplateSchema = new Schema({
  pgBuilding: { type: Schema.Types.ObjectId, ref: "PgBuilding", required: true },
  menuItems: [{
    dayOfWeek: [{ 
      type: String, 
      enum: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"], 
      required: true 
    }],
    mealType: { 
      type: String, 
      enum: ["Breakfast", "Lunch", "Snacks", "Dinner"], 
      required: true 
    },
    menuItem: { type: String, required: true, trim: true }
  }]
}, { timestamps: true });

pgMenuTemplateSchema.index({ pgBuilding: 1 }, { unique: true });

export const PgMenuTemplate = mongoose.model("PgMenuTemplate", pgMenuTemplateSchema);
export default PgMenuTemplate;
