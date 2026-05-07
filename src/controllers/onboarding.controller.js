import mongoose from "mongoose";
import { asyncHandler } from "../utils/asyncHandler.js";
import ApiResponse from "../utils/ApiResponse.js";
import OnboardingImage from "../models/OnboardingImage.model.js";
import { deleteObjectByUrl } from "../utils/Aws/deletObject.js";

/**
 * 📸 Create Onboarding Image (Admin only)
 */
const createOnboardingImage = asyncHandler(async (req, res) => {
    try {
        if (req.userType !== "admin") {
            return res.status(403).json(ApiResponse.error("Access denied. Admin only."));
        }

        const { title, description } = req.body;

        if (!title) {
            return res.status(400).json(ApiResponse.error("Title is required"));
        }

        // Get ALL image URLs from S3 upload
        let imageUrl = [];
        if (req.s3Uploads?.onboardingImage) {
            if (Array.isArray(req.s3Uploads.onboardingImage)) {
                imageUrl = req.s3Uploads.onboardingImage.map(img => img.url);
            } else {
                imageUrl = [req.s3Uploads.onboardingImage.url];
            }
        }

        if (imageUrl.length === 0) {
            return res.status(400).json(ApiResponse.error("At least one image is required"));
        }

        const onboardingImage = await OnboardingImage.create({
            title,
            description: description || "",
            imageUrl,
        });

        return res.status(201).json(
            ApiResponse.success(onboardingImage, "Onboarding image created successfully")
        );
    } catch (error) {
        console.error("❌ Error creating onboarding image:", error);
        return res.status(500).json(ApiResponse.error("Failed to create", error.message));
    }
});

/**
 * 📋 Get All Onboarding Images (Public - for app)
 */
const getAllOnboardingImages = asyncHandler(async (req, res) => {
    try {
        const images = await OnboardingImage.find()
            .sort({ createdAt: -1 })
            .select("_id title description imageUrl")
            .lean();

        return res.status(200).json(
            ApiResponse.success(images, "Onboarding images fetched successfully")
        );
    } catch (error) {
        console.error("❌ Error fetching onboarding images:", error);
        return res.status(500).json(ApiResponse.error("Failed to fetch", error.message));
    }
});

/**
 * ✏️ Update Onboarding Image (Admin only)
 */
const updateOnboardingImage = asyncHandler(async (req, res) => {
    try {
        if (req.userType !== "admin") {
            return res.status(403).json(ApiResponse.error("Access denied. Admin only."));
        }

        const { id } = req.params;
        const { title, description } = req.body;

        if (!mongoose.Types.ObjectId.isValid(id)) {
            return res.status(400).json(ApiResponse.error("Invalid image ID"));
        }

        const image = await OnboardingImage.findById(id);
        if (!image) {
            return res.status(404).json(ApiResponse.error("Onboarding image not found"));
        }

        // Update fields if provided
        if (title) image.title = title;
        if (description !== undefined) image.description = description;

        // Update images if new ones uploaded
        if (req.s3Uploads?.onboardingImage) {
            // Delete old images from S3
            if (image.imageUrl && Array.isArray(image.imageUrl)) {
                for (const imgUrl of image.imageUrl) {
                    if (imgUrl) await deleteObjectByUrl(imgUrl);
                }
            }

            if (Array.isArray(req.s3Uploads.onboardingImage)) {
                image.imageUrl = req.s3Uploads.onboardingImage.map(img => img.url);
            } else {
                image.imageUrl = [req.s3Uploads.onboardingImage.url];
            }
        }

        await image.save();

        return res.status(200).json(
            ApiResponse.success(image, "Onboarding image updated successfully")
        );
    } catch (error) {
        console.error("❌ Error updating onboarding image:", error);
        return res.status(500).json(ApiResponse.error("Failed to update", error.message));
    }
});

/**
 * 🗑️ Delete Onboarding Image (Admin only)
 */
const deleteOnboardingImage = asyncHandler(async (req, res) => {
    try {
        if (req.userType !== "admin") {
            return res.status(403).json(ApiResponse.error("Access denied. Admin only."));
        }

        const { id } = req.params;

        if (!mongoose.Types.ObjectId.isValid(id)) {
            return res.status(400).json(ApiResponse.error("Invalid image ID"));
        }

        const image = await OnboardingImage.findById(id);
        if (!image) {
            return res.status(404).json(ApiResponse.error("Onboarding image not found"));
        }

        if (image.imageUrl && Array.isArray(image.imageUrl)) {
            for (const imgUrl of image.imageUrl) {
                if (imgUrl) await deleteObjectByUrl(imgUrl);
            }
        }

        await image.deleteOne();

        return res.status(200).json(
            ApiResponse.success(null, "Onboarding image deleted successfully")
        );
    } catch (error) {
        console.error("❌ Error deleting onboarding image:", error);
        return res.status(500).json(ApiResponse.error("Failed to delete", error.message));
    }
});

export const onboardingController = {
    createOnboardingImage,
    getAllOnboardingImages,
    updateOnboardingImage,
    deleteOnboardingImage,
};
