import mongoose from "mongoose";
const { Schema } = mongoose;

const flatExpenseSchema = new Schema(
  {
    // 🔗 Relations
    owner: { type: Schema.Types.ObjectId, ref: "Owner", required: true },
    manager: { type: Schema.Types.ObjectId, ref: "Manager", default: null },
    building: { type: Schema.Types.ObjectId, ref: "Building", required: true },
    flat: { type: Schema.Types.ObjectId, ref: "Flat", required: true },
    tenant: { type: Schema.Types.ObjectId, ref: "Tenant", required: true },

    // 🧩 Expense Details
    serviceType: {
      type: String,
      enum: [
        "WiFi/Internet",
        "Food/Meals",
        "Inverter/Generator",
        "Cable/Dish",
        "Surveillance/Cameras",
        "Laundry",
        "Water Bill",
        "Plumbing Charges",
        "Water Heater",
        "AC",
        "Light, Bulbs Etc",
        "Repair/Fixes",
        "Furnishing",
        "House Cleaning",
        "Health/CheckUp",
        "Car/Bike Parking",
        "Yearly Maintenance",
        "Property Tax",
        "Other Taxes",
        "Late Fees",
        "Penalty/Fine",
        "Advertising",
        "Attorney/Court",
        "Commissions",
        "Insurance",
        "Supplies",
        "Extra/Other Expense",
        "Gas Cylinder",
        "Monthly Maintenance",
        "Admin Charges",
        "Electricity Bill",
        "Gas Bill",
        "Other",
      ],
      required: true,
    },

    // 💰 Amount Info
    amount: { type: Number, required: true, min: 0 },
    includeInRent: { type: Boolean, default: false },

    // 🗓️ Payment and Cycle
    addEveryMonth: { type: Boolean, default: false }, // ✅ recurring toggle
    paymentStatus: {
      type: String,
      enum: ["Paid", "Not Paid",],
      default: "Not Paid",
    },
    dueDate: { type: Date, default: null },

    // 📝 Additional Details
    remark: { type: String, trim: true, default: "" },
    createdBy: {
      type: String,
      enum: ["Owner", "Manager"],
      required: true,
    },
  },
  { timestamps: true }
);

export default mongoose.model("FlatExpense", flatExpenseSchema);
