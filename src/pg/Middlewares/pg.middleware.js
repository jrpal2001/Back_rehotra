import ApiError from "../../utils/ApiError.js";

export const isOwner = (req, res, next) => {
  if (req.userType !== "owner") {
    return res.status(403).json({
      success: false,
      message: "Access Denied: Owner role required."
    });
  }
  next();
};

export const isManager = (req, res, next) => {
  if (req.userType !== "manager") {
    return res.status(403).json({
      success: false,
      message: "Access Denied: Manager role required."
    });
  }
  next();
};

export const isTenant = (req, res, next) => {
  if (req.userType !== "tenant") {
    return res.status(403).json({
      success: false,
      message: "Access Denied: Tenant role required."
    });
  }
  next();
};

export const isAdmin = (req, res, next) => {
  if (req.userType !== "admin") {
    return res.status(403).json({
      success: false,
      message: "Access Denied: Admin role required."
    });
  }
  next();
};

export const isOwnerOrManager = (req, res, next) => {
  if (!["owner", "manager"].includes(req.userType)) {
    return res.status(403).json({
      success: false,
      message: "Access Denied: Owner or Manager role required."
    });
  }
  next();
};

export const isOwnerOrManagerOrAdmin = (req, res, next) => {
  if (!["owner", "manager", "admin"].includes(req.userType)) {
    return res.status(403).json({
      success: false,
      message: "Access Denied: Owner, Manager, or Admin role required."
    });
  }
  next();
};

export const isOwnerOrManagerOrTenantOrAdmin = (req, res, next) => {
  if (!["owner", "manager", "tenant", "admin"].includes(req.userType)) {
    return res.status(403).json({
      success: false,
      message: "Access Denied: Owner, Manager, Tenant, or Admin role required."
    });
  }
  next();
};

export const processPgBuildingUploads = (req, res, next) => {
  // Parse JSON strings for nested fields if they come from multipart/form-data
  if (req.body.caretaker && typeof req.body.caretaker === "string") {
    try {
      req.body.caretaker = JSON.parse(req.body.caretaker);
    } catch (e) {}
  }
  if (req.body.mealConfig && typeof req.body.mealConfig === "string") {
    try {
      req.body.mealConfig = JSON.parse(req.body.mealConfig);
    } catch (e) {}
  }
  if (req.body.commonAmenities && typeof req.body.commonAmenities === "string") {
    try {
      req.body.commonAmenities = JSON.parse(req.body.commonAmenities);
    } catch (e) {}
  }
  if (req.body.rules && typeof req.body.rules === "string") {
    try {
      req.body.rules = JSON.parse(req.body.rules);
    } catch (e) {}
  }
  if (req.body.buildingLocation && typeof req.body.buildingLocation === "string") {
    try {
      req.body.buildingLocation = JSON.parse(req.body.buildingLocation);
    } catch (e) {}
  }
  if (req.body.cleaningConfig && typeof req.body.cleaningConfig === "string") {
    try {
      req.body.cleaningConfig = JSON.parse(req.body.cleaningConfig);
    } catch (e) {}
  }

  // Handle uploaded images
  if (req.s3Uploads) {
    if (req.s3Uploads.pgImages) {
      const uploadedImages = Array.isArray(req.s3Uploads.pgImages)
        ? req.s3Uploads.pgImages.map(img => img.url)
        : [req.s3Uploads.pgImages.url];
      req.body.pgImages = uploadedImages;
    }
    if (req.s3Uploads.buildingLocationImage) {
      req.body.buildingLocationImage = Array.isArray(req.s3Uploads.buildingLocationImage)
        ? req.s3Uploads.buildingLocationImage[0].url
        : req.s3Uploads.buildingLocationImage.url;
    }
  }
  next();
};

export const processPgRoomUploads = (req, res, next) => {
  if (req.body.roomAmenities && typeof req.body.roomAmenities === "string") {
    try {
      req.body.roomAmenities = JSON.parse(req.body.roomAmenities);
    } catch (e) {}
  }
  if (req.s3Uploads) {
    if (req.s3Uploads.roomImages) {
      const uploadedImages = Array.isArray(req.s3Uploads.roomImages)
        ? req.s3Uploads.roomImages.map(img => img.url)
        : [req.s3Uploads.roomImages.url];
      req.body.roomImages = uploadedImages;
    }
  }
  next();
};

