import mongoose from "mongoose";
const { Schema } = mongoose;

const flatServiceProvidedSchema = new Schema(
  {
    flat: { type: Schema.Types.ObjectId, ref: "Flat", required: true },
    building: { type: Schema.Types.ObjectId, ref: "Building", required: true },
    serviceType: {
      type: String,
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
      required: true,
    },
    price: { type: Number, required: true },
    includeInRent: { type: Boolean, default: false },
    remark: { type: String, trim: true },
  },
  { timestamps: true }
);

export default mongoose.model("FlatServiceProvided", flatServiceProvidedSchema);
