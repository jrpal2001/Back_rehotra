import mongoose from "mongoose";
const { Schema } = mongoose;

// 🖼️ Image sub-schema
const imageSchema = new Schema(
  {
    url: {
      type: String,
      required: true,
    },
    key: {
      type: String,
      required: true,
    },
  },
  { _id: false }
);

// 📂 Sub Category sub-schema
const subCategorySchema = new Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },

    description: {
      type: String,
      default: "",
      trim: true,
    },

    icon: {
      url: String,
      key: String,
    },

    displayOrder: {
      type: Number,
      default: 0,
    },

    images: [imageSchema],

    isActive: {
      type: Boolean,
      default: true,
    },
  },
  { _id: true }
);

// 🏷️ Main Category schema
const demoImageSchema = new Schema(
  {
    category: {
      type: String,
      enum: ["Building", "Room"],
      required: true,
    },

    subCategories: [subCategorySchema],

    isActive: {
      type: Boolean,
      default: true,
    },
  },
  { timestamps: true }
);

demoImageSchema.index({
  category: 1,
  isActive: 1,
});

export const DemoImage = mongoose.model("DemoImage", demoImageSchema);
export default DemoImage;
