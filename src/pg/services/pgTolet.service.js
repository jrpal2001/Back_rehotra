import mongoose from "mongoose";
import PgBuilding from "../model/PgBuilding.model.js";
import { cleanMealConfig } from "../utils/pgHelper.js";
import PgRoom from "../model/PgRoom.model.js";
import PgBed from "../model/PgBed.model.js";
import PgMenuTemplate from "../model/PgMenuTemplate.model.js";

/**
 * Helper: Resolve building IDs owned or managed by a user
 */
const resolveUserBuildings = async (user, userType, pgBuildingId = null) => {
  let query = {};
  if (userType === "owner") {
    query = { owner: user._id };
  } else if (userType === "manager") {
    query = { manager: user._id };
  } else {
    // Admin or fallback
    query = { owner: user._id };
  }

  let buildings = await PgBuilding.find(query);
  let buildingIds = buildings.map(b => b._id.toString());

  if (pgBuildingId) {
    if (!mongoose.Types.ObjectId.isValid(pgBuildingId)) {
      const err = new Error("Invalid Building ID format.");
      err.statusCode = 400;
      throw err;
    }
    if (!buildingIds.includes(pgBuildingId.toString())) {
      const err = new Error("Access Denied: Building does not belong to user.");
      err.statusCode = 403;
      throw err;
    }
    return [new mongoose.Types.ObjectId(pgBuildingId)];
  }

  return buildingIds.map(id => new mongoose.Types.ObjectId(id));
};

/**
 * 1️⃣ Get Owner/Manager empty beds grouped by room (To-Let Selection Help)
 */
const getEmptyBedsGroupedByRoom = async (user, userType, pgBuildingId = null) => {
  const buildingIds = await resolveUserBuildings(user, userType, pgBuildingId);

  if (buildingIds.length === 0) {
    return [];
  }

  // Find all available beds in these buildings (both online and offline)
  const beds = await PgBed.find({
    pgBuilding: { $in: buildingIds },
    status: "Available"
  })
    .populate("pgRoom")
    .populate("pgBuilding", "_id name buildingCity buildingAddress")
    .lean();

  const roomMap = new Map();

  beds.forEach(bed => {
    if (!bed.pgRoom) return; // Skip if no room populated
    const roomId = bed.pgRoom._id.toString();

    if (!roomMap.has(roomId)) {
      roomMap.set(roomId, {
        roomId: bed.pgRoom._id,
        roomNumber: bed.pgRoom.roomNumber || "",
        roomType: bed.pgRoom.roomType || "",
        floorNo: bed.pgRoom.floorNo,
        baseRentPerBed: bed.pgRoom.baseRentPerBed || 0,
        securityDepositPerBed: bed.pgRoom.securityDepositPerBed || 0,
        isOffline: bed.pgRoom.isOffline || false,
        building: {
          id: bed.pgBuilding?._id,
          name: bed.pgBuilding?.name || "",
          city: bed.pgBuilding?.buildingCity || "",
          address: bed.pgBuilding?.buildingAddress || ""
        },
        beds: []
      });
    }

    roomMap.get(roomId).beds.push({
      bedId: bed._id,
      bedCode: bed.bedCode,
      status: bed.status,
      isOffline: bed.isOffline || false
    });
  });

  return Array.from(roomMap.values());
};

/**
 * 2️⃣ Toggle online/offline to-let status of a room or bed
 */
const toggleToletStatus = async (user, userType, targetType, targetId, isOffline) => {
  if (!mongoose.Types.ObjectId.isValid(targetId)) {
    const err = new Error(`Invalid targetId format.`);
    err.statusCode = 400;
    throw err;
  }

  if (targetType === "room") {
    const room = await PgRoom.findById(targetId);
    if (!room) {
      const err = new Error("PG Room not found.");
      err.statusCode = 404;
      throw err;
    }

    const building = await PgBuilding.findById(room.pgBuilding);
    if (!building) {
      const err = new Error("Associated PG Building not found.");
      err.statusCode = 404;
      throw err;
    }

    // Verify ownership
    const isOwner = userType === "owner" && building.owner.toString() === user._id.toString();
    const isManager = userType === "manager" && building.manager && building.manager.toString() === user._id.toString();
    if (!isOwner && !isManager) {
      const err = new Error("Access Denied: You do not own or manage this building.");
      err.statusCode = 403;
      throw err;
    }

    await PgRoom.updateOne({ _id: targetId }, { $set: { isOffline } });

    // Propagate to all beds in this room
    await PgBed.updateMany({ pgRoom: targetId }, { $set: { isOffline } });

    return {
      message: `Room ${room.roomNumber} and all its beds have been marked ${isOffline ? "offline" : "online"} successfully.`,
      targetType: "room",
      targetId: room._id,
      isOffline
    };
  } else if (targetType === "bed") {
    const bed = await PgBed.findById(targetId);
    if (!bed) {
      const err = new Error("PG Bed not found.");
      err.statusCode = 404;
      throw err;
    }

    const building = await PgBuilding.findById(bed.pgBuilding);
    if (!building) {
      const err = new Error("Associated PG Building not found.");
      err.statusCode = 404;
      throw err;
    }

    // Verify ownership
    const isOwner = userType === "owner" && building.owner.toString() === user._id.toString();
    const isManager = userType === "manager" && building.manager && building.manager.toString() === user._id.toString();
    if (!isOwner && !isManager) {
      const err = new Error("Access Denied: You do not own or manage this building.");
      err.statusCode = 403;
      throw err;
    }

    await PgBed.updateOne({ _id: targetId }, { $set: { isOffline } });

    return {
      message: `Bed ${bed.bedCode} has been marked ${isOffline ? "offline" : "online"} successfully.`,
      targetType: "bed",
      targetId: bed._id,
      isOffline
    };
  } else {
    const err = new Error("Invalid targetType. Must be 'room' or 'bed'.");
    err.statusCode = 400;
    throw err;
  }
};

/**
 * 3️⃣ Get Owner/Manager online rooms (in there the beds are also there)
 */
const getOwnerOnlineRooms = async (user, userType, pgBuildingId = null) => {
  const buildingIds = await resolveUserBuildings(user, userType, pgBuildingId);

  if (buildingIds.length === 0) {
    return [];
  }

  // Find all rooms in these buildings that are online
  const rooms = await PgRoom.find({
    pgBuilding: { $in: buildingIds },
    isOffline: { $ne: true }
  })
    .populate("pgBuilding", "_id name buildingAddress buildingCity")
    .lean();

  const roomIds = rooms.map(r => r._id);
  const beds = await PgBed.find({ pgRoom: { $in: roomIds }, status: { $ne: "Occupied" } }).lean();

  const bedsMap = new Map();
  beds.forEach(bed => {
    const rId = bed.pgRoom.toString();
    if (!bedsMap.has(rId)) {
      bedsMap.set(rId, []);
    }
    bedsMap.get(rId).push({
      bedId: bed._id,
      bedCode: bed.bedCode,
      status: bed.status,
      isOffline: bed.isOffline || false
    });
  });

  return rooms.map(room => ({
    roomId: room._id,
    roomNumber: room.roomNumber,
    floorNo: room.floorNo,
    roomType: room.roomType,
    bathroomType: room.bathroomType,
    sharingCapacity: room.sharingCapacity,
    baseRentPerBed: room.baseRentPerBed,
    securityDepositPerBed: room.securityDepositPerBed,
    isOffline: room.isOffline || false,
    building: {
      id: room.pgBuilding?._id,
      name: room.pgBuilding?.name || "",
      address: room.pgBuilding?.buildingAddress || "",
      city: room.pgBuilding?.buildingCity || ""
    },
    beds: bedsMap.get(room._id.toString()) || []
  }));
};

/**
 * Unified Helper: Fetch online/available buildings matching filters
 */
const fetchOnlineBuildings = async (excludeUser = null, includeUser = null, includeUserType = null, filters = {}) => {
  const matchStage = {
    isActive: { $ne: false }
  };

  if (excludeUser) {
    matchStage.owner = { $ne: new mongoose.Types.ObjectId(excludeUser._id) };
    if (excludeUser.manager) {
      matchStage.manager = { $ne: new mongoose.Types.ObjectId(excludeUser.manager) };
    }
  }

  if (includeUser && includeUserType) {
    if (includeUserType === "owner") {
      matchStage.owner = new mongoose.Types.ObjectId(includeUser._id);
    } else if (includeUserType === "manager") {
      matchStage.manager = new mongoose.Types.ObjectId(includeUser._id);
    } else {
      matchStage.owner = new mongoose.Types.ObjectId(includeUser._id);
    }
  }

  if (filters.city) {
    matchStage.buildingCity = { $regex: filters.city, $options: "i" };
  }
  if (filters.genderType) {
    matchStage.genderType = filters.genderType;
  }
  if (filters.search) {
    matchStage.name = { $regex: filters.search, $options: "i" };
  }

  const pipeline = [
    { $match: matchStage },
    // Lookup rooms
    {
      $lookup: {
        from: "pgrooms",
        localField: "_id",
        foreignField: "pgBuilding",
        as: "rooms"
      }
    },
    // Filter rooms to only online rooms
    {
      $addFields: {
        rooms: {
          $filter: {
            input: "$rooms",
            as: "r",
            cond: { $ne: ["$$r.isOffline", true] }
          }
        }
      }
    },
    // Filter out buildings with 0 online rooms
    { $match: { "rooms.0": { $exists: true } } },
    // Lookup beds
    {
      $lookup: {
        from: "pgbeds",
        localField: "_id",
        foreignField: "pgBuilding",
        as: "beds"
      }
    },
    // Filter beds to only online, available beds
    {
      $addFields: {
        availableBeds: {
          $filter: {
            input: "$beds",
            as: "b",
            cond: {
              $and: [
                { $eq: ["$$b.status", "Available"] },
                { $ne: ["$$b.isOffline", true] },
                { $in: ["$$b.pgRoom", "$rooms._id"] }
              ]
            }
          }
        }
      }
    },
    // Filter out buildings with 0 available beds
    { $match: { "availableBeds.0": { $exists: true } } },
    // Project clean fields
    {
      $project: {
        _id: 1,
        name: 1,
        description: 1,
        buildingAddress: 1,
        buildingCity: 1,
        buildingState: 1,
        buildingPinCode: 1,
        genderType: 1,
        foodAllowType: 1,
        pgImages: 1,
        totalFloors: 1,
        caretaker: 1,
        mealConfig: 1,
        commonAmenities: 1,
        availableBedsCount: { $size: "$availableBeds" },
        availableRoomsCount: { $size: { $setUnion: [ "$availableBeds.pgRoom" ] } }
      }
    }
  ];

  const results = await PgBuilding.aggregate(pipeline);
  const cleanedResults = await Promise.all(
    results.map(async (b) => {
      if (b.mealConfig) {
        b.mealConfig = cleanMealConfig(b.mealConfig);
      }

      // Fetch menu template for this building
      const menuTemplate = await PgMenuTemplate.findOne({ pgBuilding: b._id }).lean();
      const daysOrder = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

      const foodMenu = daysOrder.map(day => {
        const dayMenu = {
          dayOfWeek: day,
          breakfast: "",
          lunch: "",
          snacks: "",
          dinner: ""
        };

        if (menuTemplate && menuTemplate.menuItems) {
          menuTemplate.menuItems.forEach(item => {
            if (item.dayOfWeek && item.dayOfWeek.includes(day)) {
              const mealKey = item.mealType.toLowerCase();
              dayMenu[mealKey] = item.menuItem || "";
            }
          });
        }
        return dayMenu;
      });

      b.food = foodMenu;

      return b;
    })
  );

  const total = cleanedResults.length;

  if (filters.page || filters.limit) {
    const page = parseInt(filters.page, 10) || 1;
    const limit = parseInt(filters.limit, 10) || 10;
    const skip = (page - 1) * limit;

    const paginatedBuildings = cleanedResults.slice(skip, skip + limit);
    return {
      buildings: paginatedBuildings,
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit)
      }
    };
  }

  return cleanedResults;
};

/**
 * Unified Helper: Fetch online rooms in building that have available online beds
 */
const fetchOnlineRooms = async (buildingId, filters = {}) => {
  if (!mongoose.Types.ObjectId.isValid(buildingId)) {
    const err = new Error("Invalid Building ID format.");
    err.statusCode = 400;
    throw err;
  }

  const rooms = await PgRoom.find({
    pgBuilding: buildingId,
    isOffline: { $ne: true }
  }).lean();

  const roomIds = rooms.map(r => r._id);
  const beds = await PgBed.find({
    pgRoom: { $in: roomIds },
    status: "Available",
    isOffline: { $ne: true }
  }).lean();

  const availableBedsMap = new Map();
  beds.forEach(bed => {
    const rId = bed.pgRoom.toString();
    if (!availableBedsMap.has(rId)) {
      availableBedsMap.set(rId, []);
    }
    availableBedsMap.get(rId).push(bed);
  });

  const allRoomsData = rooms
    .map(room => {
      const roomBeds = availableBedsMap.get(room._id.toString()) || [];
      return {
        roomId: room._id,
        roomNumber: room.roomNumber,
        floorNo: room.floorNo,
        roomType: room.roomType,
        bathroomType: room.bathroomType,
        sharingCapacity: room.sharingCapacity,
        baseRentPerBed: room.baseRentPerBed,
        securityDepositPerBed: room.securityDepositPerBed,
        roomAmenities: room.roomAmenities || [],
        roomImages: room.roomImages || [],
        availableBedsCount: roomBeds.length
      };
    })
    .filter(r => r.availableBedsCount > 0);

  const total = allRoomsData.length;

  if (filters.page || filters.limit) {
    const page = parseInt(filters.page, 10) || 1;
    const limit = parseInt(filters.limit, 10) || 10;
    const skip = (page - 1) * limit;

    const paginatedRooms = allRoomsData.slice(skip, skip + limit);
    return {
      rooms: paginatedRooms,
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit)
      }
    };
  }

  return allRoomsData;
};

/**
 * Unified Helper: Fetch available beds in room
 */
const fetchOnlineBeds = async (roomId) => {
  if (!mongoose.Types.ObjectId.isValid(roomId)) {
    const err = new Error("Invalid Room ID format.");
    err.statusCode = 400;
    throw err;
  }

  const beds = await PgBed.find({
    pgRoom: roomId,
    status: "Available",
    isOffline: { $ne: true }
  }).lean();

  return beds.map(b => ({
    bedId: b._id,
    bedCode: b.bedCode,
    status: b.status,
    bedAmenities: b.bedAmenities || []
  }));
};

/**
 * 4️⃣ Get other owners' online PG buildings
 */
const getOtherOwnersOnlineBuildings = async (user, filters = {}) => {
  return fetchOnlineBuildings(user, null, null, filters);
};

/**
 * 5️⃣ Get other owners' online rooms in building
 */
const getOtherOwnersOnlineRooms = async (buildingId) => {
  return fetchOnlineRooms(buildingId);
};

/**
 * 6️⃣ Get other owners' online beds in room
 */
const getOtherOwnersOnlineBeds = async (roomId) => {
  return fetchOnlineBeds(roomId);
};

/**
 * 7️⃣ Tenant: Get all online PG buildings
 */
const getTenantOnlineBuildings = async (filters = {}) => {
  return fetchOnlineBuildings(null, null, null, filters);
};

/**
 * 8️⃣ Tenant: Get online rooms in building
 */
const getTenantOnlineRooms = async (buildingId, filters = {}) => {
  return fetchOnlineRooms(buildingId, filters);
};

/**
 * 9️⃣ Tenant: Get online beds in room
 */
const getTenantOnlineBeds = async (roomId) => {
  return fetchOnlineBeds(roomId);
};

/**
 * 🔟 Owner/Manager: Get his own online PG buildings
 */
const getOwnerOnlineBuildings = async (user, userType, filters = {}) => {
  return fetchOnlineBuildings(null, user, userType, filters);
};

export default {
  getEmptyBedsGroupedByRoom,
  toggleToletStatus,
  getOwnerOnlineRooms,
  getOtherOwnersOnlineBuildings,
  getOtherOwnersOnlineRooms,
  getOtherOwnersOnlineBeds,
  getTenantOnlineBuildings,
  getTenantOnlineRooms,
  getTenantOnlineBeds,
  getOwnerOnlineBuildings
};
