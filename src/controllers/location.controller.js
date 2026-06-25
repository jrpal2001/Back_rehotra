import Location from "../models/users/Location.model.js";
import Service from "../models/Services.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { asyncHandler } from "../utils/asyncHandler.js";

// ==============================
// 📍 USER LOCATION APIs
// ==============================

/**
 * 📌 Update User Location
 * POST/PUT API to store or update user's current location
 */
export const updateUserLocation = asyncHandler(async (req, res) => {
  try {
    const user = req.user; // from auth middleware
    const {
      latitude,
      longitude,
      address,
      accuracy,
      locationSource
    } = req.body;

    // Validate required fields
    if (!latitude || !longitude) {
      return res.status(400).json(
        ApiResponse.error("Latitude and longitude are required.")
      );
    }

    // Validate coordinates
    if (
      latitude < -90 || latitude > 90 ||
      longitude < -180 || longitude > 180
    ) {
      return res.status(400).json(
        ApiResponse.error("Invalid coordinates. Latitude must be between -90 and 90, longitude between -180 and 180.")
      );
    }

    // Check if location already exists for this user
    let userLocation = await Location.findOne({
      user: user._id,
      userType: user.role
    });

    if (userLocation) {
      // Update existing location
      userLocation.location.coordinates = [longitude, latitude];
      if (address) userLocation.address = address;
      if (accuracy) userLocation.accuracy = accuracy;
      if (locationSource) userLocation.locationSource = locationSource;
      userLocation.isActive = true;
      userLocation.lastUpdated = new Date();

      await userLocation.save();

      return res.status(200).json(
        ApiResponse.success("Location updated successfully", {
          location: userLocation
        })
      );
    } else {
      // Create new location
      const newLocation = await Location.create({
        user: user._id,
        userType: user.role,
        location: {
          type: "Point",
          coordinates: [longitude, latitude]
        },
        address: address || {},
        accuracy: accuracy || null,
        locationSource: locationSource || "GPS",
        isActive: true
      });

      return res.status(201).json(
        ApiResponse.success("Location saved successfully", {
          location: newLocation
        })
      );
    }
  } catch (error) {
    console.error("❌ Error updating user location:", error);
    return res.status(500).json(
      ApiResponse.error("Failed to update location", error.message)
    );
  }
});

/**
 * 📍 Get User Location
 * GET API to retrieve user's current location
 */
export const getUserLocation = asyncHandler(async (req, res) => {
  try {
    const user = req.user;

    const userLocation = await Location.findOne({
      user: user._id,
      userType: user.role,
      isActive: true
    });

    if (!userLocation) {
      return res.status(404).json(
        ApiResponse.error("Location not found. Please update your location first.")
      );
    }

    return res.status(200).json(
      ApiResponse.success("Location retrieved successfully", {
        location: {
          latitude: userLocation.location.coordinates[1],
          longitude: userLocation.location.coordinates[0],
          address: userLocation.address,
          accuracy: userLocation.accuracy,
          lastUpdated: userLocation.lastUpdated
        }
      })
    );
  } catch (error) {
    console.error("❌ Error fetching user location:", error);
    return res.status(500).json(
      ApiResponse.error("Failed to fetch location", error.message)
    );
  }
});

// ==============================
// 🗺️ NEARBY SERVICE PROVIDER APIs
// ==============================

/**
 * 🔍 Get Nearby Service Providers
 * POST API to find service providers near user's location
 * Supports distance filtering and service type filtering
 */
export const getNearbyServiceProviders = asyncHandler(async (req, res) => {
  try {
    const {
      latitude,
      longitude,
      maxDistance, // in kilometers (e.g., 10 for 10km)
      minDistance, // optional, in kilometers
      serviceType, // optional filter by service provided
      isVerifiedOnly, // optional, show only verified providers
      minCost,
      maxCost,
      search,
    } = req.body;
    console.log(req.body, "body");
    // Validate required fields
    if (!latitude || !longitude) {
      return res.status(400).json(
        ApiResponse.error("Latitude and longitude are required.")
      );
    }

    // Default max distance to 50km if not provided
    const maxDistanceKm = maxDistance || 50;
    const minDistanceKm = minDistance || 0;

    // Convert km to meters for MongoDB geospatial query
    const maxDistanceMeters = maxDistanceKm * 1000;
    const minDistanceMeters = minDistanceKm * 1000;

    // Build query
    const query = {
      location: {
        $near: {
          $geometry: {
            type: "Point",
            coordinates: [longitude, latitude]
          },
          $maxDistance: maxDistanceMeters,
          $minDistance: minDistanceMeters
        }
      },
      isAvailable: true
    };
    console.log(query, "query");
    // Add optional filters
    if (serviceType) {
      query.serviceProvided = serviceType;
    }

    if (isVerifiedOnly === true) {
      query.isVerified = true;
    }

    const keyword = typeof search === "string" ? search.trim() : "";
    if (keyword) {
      const regex = new RegExp(keyword.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
      query.$or = [
        { fullName: regex },
        { serviceProvided: regex },
        { serviceAreaAvailability: regex },
      ];
    }

    if (minCost !== undefined || maxCost !== undefined) {
      const serviceChargeFilter = {};
      const parsedMinCost = parseFloat(minCost);
      const parsedMaxCost = parseFloat(maxCost);

      if (!Number.isNaN(parsedMinCost)) {
        serviceChargeFilter.$gte = parsedMinCost;
      }

      if (!Number.isNaN(parsedMaxCost)) {
        serviceChargeFilter.$lte = parsedMaxCost;
      }

      if (Object.keys(serviceChargeFilter).length) {
        query["serviceCharges.price"] = serviceChargeFilter;
      }
    }

    // 1️⃣ Find user's own created service providers (ignore filters, sort by recent created one)
    let ownProviders = [];
    if (req.user?._id) {
      ownProviders = await Service.find({ createdBy: req.user._id }).sort({ createdAt: -1 });
    }

    // 2️⃣ Exclude user's own providers from the standard query
    if (req.user?._id) {
      query.createdBy = { $ne: req.user._id };
    }

    // Find other nearby service providers
    const otherProviders = await Service.find(query).limit(50);

    // Calculate distance and format own providers
    const ownFormatted = ownProviders.map(provider => {
      const providerLon = provider.location?.coordinates?.[0];
      const providerLat = provider.location?.coordinates?.[1];

      // Calculate distance using Haversine formula
      const distance = (providerLon !== undefined && providerLat !== undefined)
        ? calculateDistance(latitude, longitude, providerLat, providerLon)
        : 0;

      return {
        _id: provider._id,
        fullName: provider.fullName,
        phoneNumber: provider.phoneNumber,
        serviceProvided: provider.serviceProvided,
        serviceType: provider.serviceType,
        serviceCharges: provider.serviceCharges,
        workingHours: provider.workingHours,
        serviceAreaAvailability: provider.serviceAreaAvailability,
        serviceRangeKm: provider.serviceRangeKm,
        profileImage: provider.profileImage,
        isVerified: provider.isVerified,
        isAvailable: provider.isAvailable,
        experience: provider.experience,
        location: {
          latitude: providerLat,
          longitude: providerLon
        },
        distance: {
          km: distance,
          meters: Math.round(distance * 1000)
        },
        isWithinRange: distance <= provider.serviceRangeKm,
        createdByMe: true,
        createdAt: provider.createdAt
      };
    });

    // Calculate distance and format other providers
    const otherFormatted = otherProviders.map(provider => {
      const providerLon = provider.location.coordinates[0];
      const providerLat = provider.location.coordinates[1];

      // Calculate distance using Haversine formula
      const distance = calculateDistance(
        latitude,
        longitude,
        providerLat,
        providerLon
      );

      return {
        _id: provider._id,
        fullName: provider.fullName,
        phoneNumber: provider.phoneNumber,
        serviceProvided: provider.serviceProvided,
        serviceType: provider.serviceType,
        serviceCharges: provider.serviceCharges,
        workingHours: provider.workingHours,
        serviceAreaAvailability: provider.serviceAreaAvailability,
        serviceRangeKm: provider.serviceRangeKm,
        profileImage: provider.profileImage,
        isVerified: provider.isVerified,
        isAvailable: provider.isAvailable,
        experience: provider.experience,
        location: {
          latitude: providerLat,
          longitude: providerLon
        },
        distance: {
          km: distance,
          meters: Math.round(distance * 1000)
        },
        isWithinRange: distance <= provider.serviceRangeKm,
        createdByMe: false,
        createdAt: provider.createdAt
      };
    });

    // 3️⃣ Sort other providers by recent created time (createdAt descending)
    otherFormatted.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

    // Combine both: user's own providers first, then others
    const providersWithDistance = [...ownFormatted, ...otherFormatted];

    // ⭐ PAGINATION ⭐
    const { page = 1, limit = 10 } = req.query; // Accept pagination via query params

    const currentPage = Math.max(parseInt(page) || 1, 1);
    const perPage = Math.max(parseInt(limit) || 10, 1);

    const totalProviders = providersWithDistance.length;
    const totalPages = Math.ceil(totalProviders / perPage);
    const paginationInfo = {
      page: currentPage,
      limit: perPage,
      totalProviders,
      totalPages,
    };

    // Slice data for current page
    const paginatedProviders = providersWithDistance.slice(
      (currentPage - 1) * perPage,
      currentPage * perPage
    );
    // Group by distance ranges
    const grouped = {
      within5km: providersWithDistance.filter(p => p.distance.km <= 5),
      within10km: providersWithDistance.filter(p => p.distance.km > 5 && p.distance.km <= 10),
      moreThan10km: providersWithDistance.filter(p => p.distance.km > 10)
    };


    const hasMinDistanceFilter = minDistance !== undefined && minDistance !== null && minDistance !== "";
    const hasMaxDistanceFilter = maxDistance !== undefined && maxDistance !== null && maxDistance !== "";

    return res.status(200).json(
      ApiResponse.success(
        {
          userLocation: { latitude, longitude },
          searchRadius: { min: minDistanceKm, max: maxDistanceKm },
          ...(!hasMinDistanceFilter && { defaultMinDistance: 0 }),
          ...(!hasMaxDistanceFilter && { defaultMaxDistance: 50 }),
          totalProviders: providersWithDistance.length,
          providers: paginatedProviders,
          groupedCount: {
            within5km: grouped.within5km.length,
            within10km: grouped.within10km.length,
            moreThan10km: grouped.moreThan10km.length
          },
        },
        "Nearby service providers retrieved successfully",
        {
          pagination: paginationInfo,
        }
      )
    );
  } catch (error) {
    console.error("❌ Error fetching nearby service providers:", error);
    return res.status(500).json(
      ApiResponse.error("Failed to fetch nearby service providers", error.message)
    );
  }
});

/**
 * 📍 Get Nearby Service Providers (Using Saved User Location)
 * GET API to find service providers near users saved location
 */
export const getNearbyServiceProvidersFromProfile = asyncHandler(async (req, res) => {
  try {
    const user = req.user;
    const { maxDistance, serviceType, isVerifiedOnly } = req.query;

    // Get user's saved location
    const userLocation = await Location.findOne({
      user: user._id,
      userType: user.role,
      isActive: true
    });

    if (!userLocation) {
      return res.status(404).json(
        ApiResponse.error("Location not found. Please update your location first.")
      );
    }

    const longitude = userLocation.location.coordinates[0];
    const latitude = userLocation.location.coordinates[1];

    // Use the main nearby function logic
    const maxDistanceKm = maxDistance ? parseFloat(maxDistance) : 50;
    const maxDistanceMeters = maxDistanceKm * 1000;

    const query = {
      location: {
        $near: {
          $geometry: {
            type: "Point",
            coordinates: [longitude, latitude]
          },
          $maxDistance: maxDistanceMeters
        }
      },
      isAvailable: true
    };

    if (serviceType) {
      query.serviceProvided = serviceType;
    }

    if (isVerifiedOnly === "true") {
      query.isVerified = true;
    }

    const serviceProviders = await Service.find(query).limit(50);

    const providersWithDistance = serviceProviders.map(provider => {
      const providerLon = provider.location.coordinates[0];
      const providerLat = provider.location.coordinates[1];

      const distance = calculateDistance(
        latitude,
        longitude,
        providerLat,
        providerLon
      );

      return {
        _id: provider._id,
        fullName: provider.fullName,
        phoneNumber: provider.phoneNumber,
        serviceProvided: provider.serviceProvided,
        serviceType: provider.serviceType,
        serviceCharges: provider.serviceCharges,
        workingHours: provider.workingHours,
        serviceAreaAvailability: provider.serviceAreaAvailability,
        serviceRangeKm: provider.serviceRangeKm,
        profileImage: provider.profileImage,
        isVerified: provider.isVerified,
        experience: provider.experience,
        distance: {
          km: distance,
          meters: Math.round(distance * 1000)
        }
      };
    });

    return res.status(200).json(
      ApiResponse.success("Nearby service providers retrieved successfully", {
        userLocation: { latitude, longitude },
        searchRadius: maxDistanceKm,
        totalProviders: providersWithDistance.length,
        providers: providersWithDistance
      })
    );
  } catch (error) {
    console.error("❌ Error fetching nearby service providers:", error);
    return res.status(500).json(
      ApiResponse.error("Failed to fetch nearby service providers", error.message)
    );
  }
});

// ==============================
// 🧮 UTILITY FUNCTIONS
// ==============================

/**
 * Calculate distance between two coordinates using Haversine formula
 * Returns distance in kilometers
 */
function calculateDistance(lat1, lon1, lat2, lon2) {
  const R = 6371; // Earth's radius in kilometers
  const dLat = toRadians(lat2 - lat1);
  const dLon = toRadians(lon2 - lon1);

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(lat1)) *
    Math.cos(toRadians(lat2)) *
    Math.sin(dLon / 2) *
    Math.sin(dLon / 2);

  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  const distance = R * c;

  return Math.round(distance * 100) / 100; // Round to 2 decimal places
}

function toRadians(degrees) {
  return degrees * (Math.PI / 180);
}

// ==============================
// 📤 EXPORTS
// ==============================

export const locationController = {
  updateUserLocation,
  getUserLocation,
  getNearbyServiceProviders,
  getNearbyServiceProvidersFromProfile
};
