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

    // 🔗 Assignment (source of truth for tenant-flat relationship)
    assignment: { type: Schema.Types.ObjectId, ref: "Assignment", default: null },

    // 🧩 Expense Details
    serviceType: {
      type: String,
      enum: [
        // 🏠 Home & Property Services
        "Electrician",
        "Plumber",
        "Carpenter",
        "Painter",
        "Masonry / Civil Work",
        "AC Repair & Installation",
        "Appliance Repair",
        "Pest Control",
        "Water Tank Cleaning",
        "House Cleaning",
        "Deep Cleaning",
        "Sofa / Carpet Cleaning",
        "Interior Design & Renovation",
        "CCTV Installation / Security System",
        "Solar Panel Installation & Service",
        "Fabrication & Welding",
        "RO / Water Purifier Service",
        "Locksmith",

        // 🚗 Automobile Services
        "Car Mechanic",
        "Bike Mechanic",
        "Car Spa / Cleaning",
        "Car AC Service",
        "Car Towing & Breakdown Assistance",

        // 💆 Personal & Lifestyle Services
        "Beauty & Salon",
        "Spa / Massage Services",
        "Fitness Trainer / Yoga Trainer",
        "Tattoo Artist",
        "Tailor / Alteration",
        "Laundry / Dry Cleaning",

        // 💻 IT & Electronic Services
        "Laptop / Computer Repair",
        "Mobile Repair",
        "Network & Wi-Fi Setup",
        "Printer / Office Device Support",
        "CCTV / Home Automation Technician",

        // 🏗️ Construction & Real Estate
        "Civil Contractor",
        "Architecture Services",
        "Site Supervisor",
        "Land Surveyor",
        "Structural Engineer",
        "Interior Work Professionals",

        // 🏠 Household Assistance
        "Cook / Chef",
        "Maid / Housekeeping",
        "Baby Care / Nanny",
        "Elderly Care",
        "Driver on Call",
        "Security Guard",

        // 🎉 Events & Photography
        "Photographer / Videographer",
        "Event Planner",
        "Caterer",
        "Decoration Services",
        "DJ / Sound System",

        // 📦 Moving & Storage
        "Packers & Movers",
        "Warehouse / Storage Services",
        "Transportation & Courier Services",

        // 🐕 Pet Services
        "Pet Grooming",
        "Pet Training",
        "Veterinary Services",

        // 💼 Professional Services
        "Document Notary",
        "Insurance Agent",
        "Tax Consultant / CA",
        "Real Estate Agent",
        "Travel Agent",

        // 💰 Bills & Utilities (existing)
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
        "Health/CheckUp",
        "Car/Bike Parking",
        "Yearly Maintenance",
        "Monthly Maintenance",
        "Property Tax",
        "Other Taxes",
        "Late Fees",
        "Penalty/Fine",
        "Advertising",
        "Attorney/Court",
        "Commissions",
        "Insurance",
        "Supplies",
        "Gas Cylinder",
        "Admin Charges",
        "Electricity Bill",
        "Gas Bill",
        "Extra/Other Expense",
        "Other",
      ],
      required: true,
    },

    // 💰 Amount Info
    amount: { type: Number, required: true, min: 0 },
    includeInRent: { type: Boolean, default: true },

    // 🗓️ Payment and Cycle
    addEveryMonth: { type: Boolean, default: false }, // ✅ recurring toggle

    // 📝 Additional Details
    remark: { type: String, trim: true, default: "" },
    expenseDate: { type: Date, default: Date.now },  // Date of the expense
    createdBy: {
      type: String,
      enum: ["Owner", "Manager"],
      required: true,
    },
  },
  { timestamps: true }
);

export default mongoose.model("FlatExpense", flatExpenseSchema);
