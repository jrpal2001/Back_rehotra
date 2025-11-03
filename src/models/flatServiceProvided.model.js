import mongoose from "mongoose";
const { Schema } = mongoose;

const flatServiceProvidedSchema = new Schema(
  {
    // 🔗 Linked to Flat
    flat: {
      type: Schema.Types.ObjectId,
      ref: "Flat",
      required: true,
    },

    // 🔗 Linked to Building (optional, helps in reporting)
    building: {
      type: Schema.Types.ObjectId,
      ref: "Building",
      required: true,
    },

    // 🧾 Type of Service
    serviceType: {
      type: String,
      required: true,
      enum: [
        "Water Supply",
        "Maintenance",
        "Security",
        "Cleaning",
        "Internet",
        "Laundry",
        "Electricity",
        "Parking",
        "Gas Supply",
        "Waste Collection",
        "Other",
      ],
    },

    // 💰 Service Price
    price: {
      type: Number,
      required: true,
      min: 0,
    },

    // 📝 Optional note/remark
    remark: {
      type: String,
      trim: true,
      default: "",
    },

    // ✅ Checkbox — whether to include this cost in rent
    includeInRent: {
      type: Boolean,
      default: false,
    },
  },
  { timestamps: true }
);

export default mongoose.model("FlatServiceProvided", flatServiceProvidedSchema);
