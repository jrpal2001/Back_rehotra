import mongoose from "mongoose";

const onboardingImageSchema = new mongoose.Schema(
    {
        title: { type: String, required: true, trim: true },
        description: { type: String, trim: true, default: "" },
        imageUrl: [{ type: String }], // Multiple images
    },
    { timestamps: true }
);

const OnboardingImage = mongoose.model("OnboardingImage", onboardingImageSchema);

export default OnboardingImage;
