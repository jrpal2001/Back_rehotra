import mongoose from "mongoose";
import moment from "moment-timezone";
import pgRepository from "../repository/pg.repository.js";
import PgBed from "../model/PgBed.model.js";
import PgCheckIn from "../model/PgCheckIn.model.js";
import PgCheckOut from "../model/PgCheckOut.model.js";
import PgBill from "../model/PgBill.model.js";
import { deleteObjectByUrl } from "../../utils/Aws/deletObject.js";

/**
 * Format floor label based on floorNo or roomNumber fallback
 */
const getFloorLabel = (floorNo, roomNumber) => {
  if (floorNo !== undefined && floorNo !== null) {
    const num = parseInt(floorNo, 10);
    if (num === 0) return "Ground Floor";
    const suffix = num === 1 ? "st" : num === 2 ? "nd" : num === 3 ? "rd" : "th";
    return `${num}${suffix} Floor`;
  }

  const firstChar = roomNumber ? roomNumber.trim().charAt(0) : "";
  if (firstChar === "G" || firstChar === "g" || firstChar === "0") {
    return "Ground Floor";
  } else if (!isNaN(parseInt(firstChar, 10))) {
    const num = parseInt(firstChar, 10);
    const suffix = num === 1 ? "st" : num === 2 ? "nd" : num === 3 ? "rd" : "th";
    return `${num}${suffix} Floor`;
  }

  return "Ground Floor";
};

/**
 * Onboard a new PG Building
 *
 * @param {object} buildingData - Building details
 * @returns {Promise<object>} - Saved building document
 */
const onboardBuilding = async (buildingData) => {
  return pgRepository.createBuilding(buildingData);
};

/**
 * Onboard a new PG Room and automatically generate its beds based on sharing capacity
 *
 * @param {object} roomData - Room details
 * @returns {Promise<object>} - Object containing the saved room and generated beds
 */
const onboardRoom = async (roomData) => {
  // 1️⃣ Fetch building and validate floorNo
  const building = await pgRepository.findBuildingById(roomData.pgBuilding);
  if (!building) {
    const err = new Error("Associated PG Building not found.");
    err.statusCode = 404;
    throw err;
  }
  if (roomData.floorNo >= building.totalFloors) {
    const err = new Error(`Cannot add room to floor ${roomData.floorNo}. The building only has ${building.totalFloors} floors (valid floors: 0 to ${building.totalFloors - 1}).`);
    err.statusCode = 400;
    throw err;
  }

  // 2️⃣ Create Room
  const room = await pgRepository.createRoom(roomData);

  // 2️⃣ Generate Beds automatically
  const beds = [];
  const capacity = room.sharingCapacity || 1;
  const roomNumber = room.roomNumber;

  for (let i = 0; i < capacity; i++) {
    // Generate bed code: "101-A", "101-B", etc.
    const bedCode = `${roomNumber}-${String.fromCharCode(65 + i)}`;

    const bed = await pgRepository.createBed({
      pgBuilding: room.pgBuilding,
      pgRoom: room._id,
      bedCode,
      status: "Available",
      currentTenant: null,
      currentCheckIn: null,
      bedAmenities: [] // Initially empty, can be customized later
    });

    beds.push(bed);
  }

  return {
    room,
    beds
  };
};

/**
 * Update an existing PG Building
 * Handles S3 image cleanup (pgImages + buildingLocationImage),
 * strips immutable fields, and delegates to the repository.
 *
 * @param {string} buildingId - The building's MongoDB _id
 * @param {object} updateData - The incoming update payload (already parsed by middleware)
 * @param {object} s3Uploads - req.s3Uploads (processed by uploadManagerDocsToS3)
 * @param {object} user - The authenticated user (req.user)
 * @param {string} userType - "owner" | "manager"
 * @returns {Promise<object>} - The updated building document
 */
const updateBuilding = async (buildingId, updateData, s3Uploads, user, userType) => {
  // 1️⃣ Find existing building
  const building = await pgRepository.findBuildingById(buildingId);
  if (!building) {
    throw new Error("PG Building not found.");
  }

  // 2️⃣ Authorization
  const isOwnerOfBuilding = userType === "owner" && building.owner.toString() === user._id.toString();
  const isManagerOfBuilding = userType === "manager" && building.manager && building.manager.toString() === user._id.toString();
  if (!isOwnerOfBuilding && !isManagerOfBuilding) {
    const err = new Error("You are not authorized to update this building.");
    err.statusCode = 403;
    throw err;
  }

  // 3️⃣ Handle S3 image cleanup — pgImages
  const existingPgImages = building.pgImages || [];
  const clearImages = updateData.clearImages === true || updateData.clearImages === "true";

  if (clearImages) {
    for (const imgUrl of existingPgImages) {
      if (imgUrl) await deleteObjectByUrl(imgUrl);
    }
    updateData.pgImages = [];
  } else if (s3Uploads && s3Uploads.pgImages) {
    const uploadedImages = Array.isArray(s3Uploads.pgImages)
      ? s3Uploads.pgImages.map(img => img.url)
      : [s3Uploads.pgImages.url];
    for (const imgUrl of existingPgImages) {
      if (imgUrl) await deleteObjectByUrl(imgUrl);
    }
    updateData.pgImages = uploadedImages;
  } else if (updateData.pgImages !== undefined) {
    if (updateData.pgImages === "" || (Array.isArray(updateData.pgImages) && updateData.pgImages.length === 0)) {
      for (const imgUrl of existingPgImages) {
        if (imgUrl) await deleteObjectByUrl(imgUrl);
      }
      updateData.pgImages = [];
    } else {
      const images = Array.isArray(updateData.pgImages) ? updateData.pgImages : [updateData.pgImages];
      updateData.pgImages = images.filter(img => img && img.trim());
      const newImagesSet = new Set(updateData.pgImages);
      for (const imgUrl of existingPgImages) {
        if (imgUrl && !newImagesSet.has(imgUrl)) {
          await deleteObjectByUrl(imgUrl);
        }
      }
    }
  }

  // 4️⃣ Handle S3 image cleanup — buildingLocationImage
  if (s3Uploads && s3Uploads.buildingLocationImage) {
    updateData.buildingLocationImage = Array.isArray(s3Uploads.buildingLocationImage)
      ? s3Uploads.buildingLocationImage[0].url
      : s3Uploads.buildingLocationImage.url;
    if (building.buildingLocationImage) await deleteObjectByUrl(building.buildingLocationImage);
  }

  // 5️⃣ Strip immutable fields
  const disallowedFields = ["owner", "_id", "createdAt", "updatedAt", "clearImages"];
  disallowedFields.forEach(field => delete updateData[field]);

  // 6️⃣ Delegate to repository
  const updatedBuilding = await pgRepository.updateBuildingById(buildingId, updateData);
  return updatedBuilding;
};

/**
 * Update an existing PG Room
 * Handles S3 image cleanup (roomImages), sharingCapacity sync, and authorization.
 *
 * @param {string} roomId - The room's MongoDB _id
 * @param {object} updateData - The incoming update payload
 * @param {object} s3Uploads - req.s3Uploads
 * @param {object} user - Authenticated user
 * @param {string} userType - "owner" | "manager"
 * @returns {Promise<object>} - Updated room document
 */
const updateRoom = async (roomId, updateData, s3Uploads, user, userType) => {
  // 1️⃣ Find existing room
  const room = await pgRepository.findRoomById(roomId);
  if (!room) {
    throw new Error("Room not found.");
  }

  // 2️⃣ Authorization & Validation
  const building = room.pgBuilding;
  if (!building) {
    throw new Error("Building details not found for this room.");
  }
  const isOwnerOfBuilding = userType === "owner" && building.owner.toString() === user._id.toString();
  const isManagerOfBuilding = userType === "manager" && building.manager && building.manager.toString() === user._id.toString();
  if (!isOwnerOfBuilding && !isManagerOfBuilding) {
    const err = new Error("You are not authorized to update this room.");
    err.statusCode = 403;
    throw err;
  }

  if (updateData.floorNo !== undefined) {
    if (updateData.floorNo >= building.totalFloors) {
      const err = new Error(`Cannot update room to floor ${updateData.floorNo}. The building only has ${building.totalFloors} floors (valid floors: 0 to ${building.totalFloors - 1}).`);
      err.statusCode = 400;
      throw err;
    }
  }

  // 3️⃣ Handle roomImages S3 cleanup
  const existingRoomImages = room.roomImages || [];
  const clearImages = updateData.clearImages === true || updateData.clearImages === "true";

  if (clearImages) {
    for (const imgUrl of existingRoomImages) {
      if (imgUrl) await deleteObjectByUrl(imgUrl);
    }
    updateData.roomImages = [];
  } else if (s3Uploads && s3Uploads.roomImages) {
    const uploadedImages = Array.isArray(s3Uploads.roomImages)
      ? s3Uploads.roomImages.map(img => img.url)
      : [s3Uploads.roomImages.url];
    for (const imgUrl of existingRoomImages) {
      if (imgUrl) await deleteObjectByUrl(imgUrl);
    }
    updateData.roomImages = uploadedImages;
  } else if (updateData.roomImages !== undefined) {
    if (updateData.roomImages === "" || (Array.isArray(updateData.roomImages) && updateData.roomImages.length === 0)) {
      for (const imgUrl of existingRoomImages) {
        if (imgUrl) await deleteObjectByUrl(imgUrl);
      }
      updateData.roomImages = [];
    } else {
      const images = Array.isArray(updateData.roomImages) ? updateData.roomImages : [updateData.roomImages];
      updateData.roomImages = images.filter(img => img && img.trim());
      const newImagesSet = new Set(updateData.roomImages);
      for (const imgUrl of existingRoomImages) {
        if (imgUrl && !newImagesSet.has(imgUrl)) {
          await deleteObjectByUrl(imgUrl);
        }
      }
    }
  }

  // 4️⃣ Handle Room Number Change and Bed Codes Sync
  const oldRoomNumber = room.roomNumber;
  const newRoomNumber = updateData.roomNumber !== undefined ? updateData.roomNumber : oldRoomNumber;

  // Let's get current beds in this room
  const beds = await pgRepository.findBedsInRoom(roomId);
  const currentCapacity = beds.length;

  // 5️⃣ Handle Sharing Capacity Change
  const newCapacity = updateData.sharingCapacity !== undefined ? Number(updateData.sharingCapacity) : currentCapacity;

  if (newCapacity > currentCapacity) {
    // Need to generate more beds
    for (let i = currentCapacity; i < newCapacity; i++) {
      const bedCode = `${newRoomNumber}-${String.fromCharCode(65 + i)}`;
      await pgRepository.createBed({
        pgBuilding: building._id,
        pgRoom: room._id,
        bedCode,
        status: "Available",
        currentTenant: null,
        currentCheckIn: null,
        bedAmenities: []
      });
    }
  } else if (newCapacity < currentCapacity) {
    // Need to remove trailing beds
    const sortedBeds = [...beds].sort((a, b) => a.bedCode.localeCompare(b.bedCode));
    const toDeleteCount = currentCapacity - newCapacity;
    const bedsToDelete = sortedBeds.slice(-toDeleteCount);

    // Check if any bed to be deleted is occupied or booked
    for (const bed of bedsToDelete) {
      if (bed.status !== "Available" || bed.currentTenant !== null || bed.currentCheckIn !== null) {
        const err = new Error(`Cannot decrease room sharing capacity to ${newCapacity} because bed ${bed.bedCode} is currently occupied, booked, or in maintenance.`);
        err.statusCode = 400;
        throw err;
      }
    }

    // Safe to delete
    for (const bed of bedsToDelete) {
      await pgRepository.deleteBedById(bed._id);
    }
  }

  // 6️⃣ If Room Number has changed, sync the bed codes of remaining beds
  if (newRoomNumber !== oldRoomNumber) {
    const activeBeds = await pgRepository.findBedsInRoom(roomId);
    for (const bed of activeBeds) {
      const suffix = bed.bedCode.split("-").pop();
      const newBedCode = `${newRoomNumber}-${suffix}`;
      bed.bedCode = newBedCode;
      await pgRepository.saveDoc(bed);
    }
  }

  // 7️⃣ Strip immutable fields
  const disallowedFields = ["pgBuilding", "_id", "createdAt", "updatedAt", "clearImages"];
  disallowedFields.forEach(field => delete updateData[field]);

  // 8️⃣ Delegate to repository
  const updatedRoom = await pgRepository.updateRoomById(roomId, updateData);
  return updatedRoom;
};

/**
 * Search PG Buildings or PG Rooms
 *
 * @param {object} params - Search criteria & pagination
 * @returns {Promise<object>} - Search results with meta information
 */
const searchPgProperties = async ({ user, userType, search, searchType = "building", buildingId, page = 1, limit = 10 }) => {
  const skip = (page - 1) * limit;
  const normalizedSearchType = searchType.toLowerCase();

  // 1️⃣ Access/Roles control
  let initialMatch = {};
  if (userType === "owner") {
    initialMatch = { owner: new mongoose.Types.ObjectId(user._id) };
  } else if (userType === "manager") {
    initialMatch = { manager: new mongoose.Types.ObjectId(user._id) };
  } else {
    initialMatch = {};
  }

  // 2️⃣ Perform search based on searchType
  if (normalizedSearchType === "room") {
    const buildings = await pgRepository.findPgBuildingsWithStats({
      initialMatch,
      search: "",
      skip: 0,
      limit: 10000
    });
    const buildingIds = buildings.map(b => b._id);

    const total = await pgRepository.countPgRoomsWithStats({
      buildingIds,
      buildingId,
      search
    });

    const rooms = await pgRepository.findPgRoomsWithStats({
      buildingIds,
      buildingId,
      search,
      skip,
      limit
    });

    const formattedRooms = rooms.map(room => {
      const floorLabel = getFloorLabel(room.floorNo, room.roomNumber);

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
        floorLabel,
        totalBeds: room.totalBeds,
        remainingBeds: room.remainingBeds,
        building: room.building ? {
          buildingId: room.building._id,
          name: room.building.name,
          buildingAddress: room.building.buildingAddress,
          buildingCity: room.building.buildingCity,
          buildingState: room.building.buildingState,
          buildingPinCode: room.building.buildingPinCode
        } : null
      };
    });

    return {
      results: formattedRooms,
      meta: {
        responseType: "rooms",
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
        searchApplied: Boolean(search),
        searchTerm: search || null,
        searchType: "room",
        buildingId: buildingId || null
      }
    };
  } else {
    const total = await pgRepository.countPgBuildingsWithStats({ initialMatch, search });
    const buildings = await pgRepository.findPgBuildingsWithStats({ initialMatch, search, skip, limit });

    return {
      results: buildings,
      meta: {
        responseType: "buildings",
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
        searchApplied: Boolean(search),
        searchTerm: search || null,
        searchType: "building"
      }
    };
  }
};

/**
 * Delete a PG Building and its associated rooms/beds if no beds are occupied.
 *
 * @param {string} buildingId
 * @returns {Promise<boolean>}
 */
const deleteBuilding = async (buildingId) => {
  const building = await pgRepository.findBuildingById(buildingId);
  if (!building) {
    throw new Error("PG Building not found.");
  }

  const hasOccupiedBeds = await PgBed.exists({ pgBuilding: buildingId, status: "Occupied" });
  if (hasOccupiedBeds) {
    throw new Error("Cannot delete building because one or more beds in this building are occupied by a tenant.");
  }

  // 1️⃣ Cleanup S3 images for the building
  if (building.buildingLocationImage) {
    await deleteObjectByUrl(building.buildingLocationImage);
  }
  if (building.pgImages && building.pgImages.length > 0) {
    for (const imgUrl of building.pgImages) {
      if (imgUrl) await deleteObjectByUrl(imgUrl);
    }
  }

  // 2️⃣ Cleanup S3 images for all rooms in this building
  const rooms = await pgRepository.findRoomsInBuilding(buildingId);
  for (const r of rooms) {
    if (r.roomImages && r.roomImages.length > 0) {
      for (const imgUrl of r.roomImages) {
        if (imgUrl) await deleteObjectByUrl(imgUrl);
      }
    }
  }

  // 3️⃣ Cascade delete beds, rooms, and building
  await pgRepository.deleteBedsByBuilding(buildingId);
  await pgRepository.deleteRoomsByBuilding(buildingId);
  await pgRepository.deleteBuildingById(buildingId);
  return true;
};

/**
 * Delete a PG Room and its associated beds if no beds are occupied.
 *
 * @param {string} roomId
 * @returns {Promise<boolean>}
 */
const deleteRoom = async (roomId) => {
  const room = await pgRepository.findRoomById(roomId);
  if (!room) {
    throw new Error("PG Room not found.");
  }

  const hasOccupiedBeds = await PgBed.exists({ pgRoom: roomId, status: "Occupied" });
  if (hasOccupiedBeds) {
    throw new Error("Cannot delete room because one or more beds in this room are occupied by a tenant.");
  }

  // 1️⃣ Cleanup S3 images for the room
  if (room.roomImages && room.roomImages.length > 0) {
    for (const imgUrl of room.roomImages) {
      if (imgUrl) await deleteObjectByUrl(imgUrl);
    }
  }

  // 2️⃣ Cascade delete beds and the room
  await pgRepository.deleteBedsByRoom(roomId);
  await pgRepository.deleteRoomById(roomId);
  return true;
};

/**
 * Get detailed room statistics and information for a specific building.
 *
 * @param {string} buildingId - The building's MongoDB _id
 * @param {object} user - The authenticated user (req.user)
 * @param {string} userType - "owner" | "manager"
 * @returns {Promise<Array>} - List of formatted rooms with occupancy details
 */
const getRoomsDetailsByBuilding = async (buildingId, user, userType, filters = {}) => {
  // 1️⃣ Validate ObjectId
  if (!mongoose.Types.ObjectId.isValid(buildingId)) {
    const err = new Error("Invalid Building ID.");
    err.statusCode = 400;
    throw err;
  }

  // 2️⃣ Find the building
  const building = await pgRepository.findBuildingById(buildingId);
  if (!building) {
    const err = new Error("PG Building not found.");
    err.statusCode = 404;
    throw err;
  }

  // Self-healing check: Fix any rooms missing floorNo in database by deriving it from roomNumber
  const PgRoom = mongoose.model("PgRoom");
  const unconfiguredRooms = await PgRoom.find({
    pgBuilding: buildingId,
    $or: [
      { floorNo: { $exists: false } },
      { floorNo: null }
    ]
  });

  if (unconfiguredRooms.length > 0) {
    for (const room of unconfiguredRooms) {
      const firstChar = room.roomNumber ? room.roomNumber.trim().charAt(0) : "";
      let derivedFloor = 0;
      if (firstChar === "G" || firstChar === "g" || firstChar === "0") {
        derivedFloor = 0;
      } else if (!isNaN(parseInt(firstChar, 10))) {
        derivedFloor = parseInt(firstChar, 10);
      }
      room.floorNo = derivedFloor;
      await room.save();
    }
  }

  // 3️⃣ Verify Owner or Manager authorization
  const isOwnerOfBuilding = userType === "owner" && building.owner.toString() === user._id.toString();
  const isManagerOfBuilding = userType === "manager" && building.manager && building.manager.toString() === user._id.toString();
  if (!isOwnerOfBuilding && !isManagerOfBuilding) {
    const err = new Error("You are not authorized to view details for this building.");
    err.statusCode = 403;
    throw err;
  }

  // 4️⃣ Fetch rooms and beds with filters
  const roomFilter = {};

  if (filters.search) {
    roomFilter.roomNumber = { $regex: filters.search, $options: "i" };
  }

  if (filters.minRent !== undefined && filters.minRent !== "" || filters.maxRent !== undefined && filters.maxRent !== "") {
    roomFilter.baseRentPerBed = {};
    if (filters.minRent !== undefined && filters.minRent !== "") {
      roomFilter.baseRentPerBed.$gte = Number(filters.minRent);
    }
    if (filters.maxRent !== undefined && filters.maxRent !== "") {
      roomFilter.baseRentPerBed.$lte = Number(filters.maxRent);
    }
  }

  if (filters.sharing !== undefined && filters.sharing !== "") {
    roomFilter.sharingCapacity = Number(filters.sharing);
  }

  if (filters.floor !== undefined && filters.floor !== "") {
    roomFilter.floorNo = Number(filters.floor);
  }

  const page = parseInt(filters.page, 10) || 1;
  const limit = parseInt(filters.limit, 10) || 10;
  const skip = (page - 1) * limit;

  const total = await pgRepository.countRoomsInBuilding(buildingId, roomFilter);
  const rooms = await pgRepository.findRoomsInBuilding(buildingId, roomFilter, { skip, limit });
  const beds = await pgRepository.findBedsInBuilding(buildingId);

  // Group beds by room ID
  const bedsByRoom = {};
  beds.forEach(bed => {
    if (bed.pgRoom) {
      const roomIdStr = bed.pgRoom.toString();
      if (!bedsByRoom[roomIdStr]) {
        bedsByRoom[roomIdStr] = [];
      }
      bedsByRoom[roomIdStr].push(bed);
    }
  });

  // 5️⃣ Format response
  const formattedRooms = rooms.map(room => {
    const roomBeds = bedsByRoom[room._id.toString()] || [];
    const totalBeds = roomBeds.length;
    const remainingBeds = roomBeds.filter(bed => bed.status === "Available").length;
    const occupiedBeds = roomBeds.filter(bed => bed.status === "Occupied").length;

    const floorLabel = getFloorLabel(room.floorNo, room.roomNumber);

    return {
      roomId: room._id,
      roomNumber: room.roomNumber,
      floorNo: room.floorNo,
      roomType: room.roomType,
      bathroomType: room.bathroomType,
      sharingCapacity: room.sharingCapacity,
      sharingLabel: `${room.sharingCapacity} Sharing`,
      baseRentPerBed: room.baseRentPerBed,
      securityDepositPerBed: room.securityDepositPerBed,
      roomAmenities: room.roomAmenities || [],
      roomImages: room.roomImages || [],
      floorLabel,
      totalBeds,
      remainingBeds,
      occupiedBeds
    };
  });

  // Sort rooms by roomNumber numerically/naturally
  formattedRooms.sort((a, b) => {
    return a.roomNumber.localeCompare(b.roomNumber, undefined, { numeric: true, sensitivity: 'base' });
  });

  return {
    rooms: formattedRooms,
    pagination: {
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit)
    }
  };
};

/**
 * Get floor configuration details for a specific building.
 *
 * @param {string} buildingId - Building MongoDB _id
 * @param {object} user - Requesting user
 * @param {string} userType - "owner" | "manager"
 * @returns {Promise<object>} - Object containing floors list with labels
 */
const getBuildingFloors = async (buildingId, user, userType) => {
  // 1️⃣ Validate ObjectId
  if (!mongoose.Types.ObjectId.isValid(buildingId)) {
    const err = new Error("Invalid Building ID.");
    err.statusCode = 400;
    throw err;
  }

  // 2️⃣ Find building
  const building = await pgRepository.findBuildingById(buildingId);
  if (!building) {
    const err = new Error("PG Building not found.");
    err.statusCode = 404;
    throw err;
  }

  // 3️⃣ Verify Owner or Manager authorization
  const isOwnerOfBuilding = userType === "owner" && building.owner.toString() === user._id.toString();
  const isManagerOfBuilding = userType === "manager" && building.manager && building.manager.toString() === user._id.toString();
  if (!isOwnerOfBuilding && !isManagerOfBuilding) {
    const err = new Error("You are not authorized to view details for this building.");
    err.statusCode = 403;
    throw err;
  }

  // 4️⃣ Generate floors list
  const totalFloors = building.totalFloors || 0;
  const floors = [];
  for (let i = 0; i < totalFloors; i++) {
    floors.push({
      floorNo: i,
      floorLabel: getFloorLabel(i, "")
    });
  }

  return {
    buildingId,
    totalFloors,
    floors
  };
};

/**
 * Get unified room profile, bed structure, active tenants, and checkout history.
 *
 * @param {string} roomId - Room's MongoDB _id
 * @param {object} user - Requesting user
 * @param {string} userType - "owner" | "manager"
 * @returns {Promise<object>} - Object containing room profile, beds, activeTenants, and lastTenants
 */
const getRoomDetails = async (roomId, user, userType) => {
  // 1️⃣ Validate ObjectId
  if (!mongoose.Types.ObjectId.isValid(roomId)) {
    const err = new Error("Invalid Room ID.");
    err.statusCode = 400;
    throw err;
  }

  // 2️⃣ Fetch room and populate building
  const room = await pgRepository.findRoomById(roomId);
  if (!room) {
    const err = new Error("PG Room not found.");
    err.statusCode = 404;
    throw err;
  }

  const building = room.pgBuilding;
  if (!building) {
    const err = new Error("Building details not found for this room.");
    err.statusCode = 404;
    throw err;
  }

  // 3️⃣ Verify Owner or Manager authorization
  const isOwnerOfBuilding = userType === "owner" && building.owner.toString() === user._id.toString();
  const isManagerOfBuilding = userType === "manager" && building.manager && building.manager.toString() === user._id.toString();
  if (!isOwnerOfBuilding && !isManagerOfBuilding) {
    const err = new Error("You are not authorized to view details for this room.");
    err.statusCode = 403;
    throw err;
  }

  // 4️⃣ Fetch beds in the room
  const beds = await pgRepository.findBedsInRoom(roomId);

  // Compute room status dynamically
  const totalBeds = beds.length;
  const availableBeds = beds.filter(b => b.status === "Available").length;
  const roomStatus = availableBeds > 0 ? "Available" : "Occupied";

  // 5️⃣ Fetch active tenants (status: "Active")
  const activeCheckIns = await PgCheckIn.find({ pgRoom: roomId, status: "Active" })
    .populate("tenant", "_id fullName phone email rehotraID profilePhoto")
    .populate("pgBed", "_id bedCode status");

  const activeCheckInIds = activeCheckIns.map(c => c._id);
  const today = new Date();

  // Find active bills for current month covering today
  const currentBills = await PgBill.find({
    pgCheckIn: { $in: activeCheckInIds },
    rentStartDate: { $lte: today },
    rentEndDate: { $gte: today }
  });

  const billMap = {};
  currentBills.forEach(b => {
    billMap[b.pgCheckIn.toString()] = b;
  });

  // Fallback to latest bill for checkIns with no bill covering today
  const missingCheckInIds = activeCheckInIds.filter(id => !billMap[id.toString()]);
  if (missingCheckInIds.length > 0) {
    const fallbackBills = await PgBill.find({
      pgCheckIn: { $in: missingCheckInIds }
    }).sort({ rentStartDate: -1 });

    fallbackBills.forEach(b => {
      const key = b.pgCheckIn.toString();
      if (!billMap[key]) {
        billMap[key] = b;
      }
    });
  }

  const activeTenants = activeCheckIns.map(c => {
    const bill = billMap[c._id.toString()] || null;
    return {
      checkInId: c._id,
      tenantId: c.tenant ? c.tenant.rehotraID || c.tenant._id : null,
      tenantName: c.tenant ? c.tenant.fullName : "Unknown",
      phone: c.tenant ? c.tenant.phone : "Unknown",
      email: c.tenant ? c.tenant.email : "",
      profilePhoto: c.tenant ? c.tenant.profilePhoto || null : null,
      bedCode: c.pgBed ? c.pgBed.bedCode : "N/A",
      bedId: c.pgBed ? c.pgBed._id : null,
      moveInDate: c.checkInDate,
      expectedCheckOutDate: c.expectedCheckOutDate,
      rentAmount: c.rentAmount,
      securityDepositPaid: c.securityDepositPaid,
      addOns: c.addOns,
      dueDate: bill && bill.dueDate ? moment(bill.dueDate).tz("Asia/Kolkata").toISOString(true) : null,
      totalPayable: bill ? bill.totalPayable : 0
    };
  });

  // 6️⃣ Fetch past tenants (status: "Completed")
  const completedCheckIns = await PgCheckIn.find({ pgRoom: roomId, status: "Completed" })
    .populate("tenant", "_id fullName phone email rehotraID profilePhoto")
    .populate("pgBed", "_id bedCode status")
    .sort({ updatedAt: -1 });

  const completedCheckInIds = completedCheckIns.map(c => c._id);
  const checkOuts = await PgCheckOut.find({ pgCheckIn: { $in: completedCheckInIds } });

  const checkOutMap = {};
  checkOuts.forEach(co => {
    checkOutMap[co.pgCheckIn.toString()] = co;
  });

  const lastTenants = completedCheckIns.map(c => {
    const co = checkOutMap[c._id.toString()];
    return {
      checkInId: c._id,
      tenantId: c.tenant ? c.tenant.rehotraID || c.tenant._id : null,
      tenantName: c.tenant ? c.tenant.fullName : "Unknown",
      phone: c.tenant ? c.tenant.phone : "Unknown",
      email: c.tenant ? c.tenant.email : "",
      profilePhoto: c.tenant ? c.tenant.profilePhoto || null : null,
      bedCode: c.pgBed ? c.pgBed.bedCode : "N/A",
      moveInDate: c.checkInDate,
      checkOutDate: co ? co.checkOutDate : c.expectedCheckOutDate,
      status: "Completed"
    };
  });

  // 7️⃣ Construct final formatted response
  const floorLabel = getFloorLabel(room.floorNo, room.roomNumber);

  const roomInfo = {
    roomId: room._id,
    roomNumber: room.roomNumber,
    floorNo: room.floorNo,
    floorLabel,
    roomType: room.roomType,
    bathroomType: room.bathroomType,
    sharingCapacity: room.sharingCapacity,
    sharingLabel: `${room.sharingCapacity} Sharing`,
    baseRentPerBed: room.baseRentPerBed,
    securityDepositPerBed: room.securityDepositPerBed,
    roomAmenities: room.roomAmenities || [],
    roomImages: room.roomImages || [],
    status: roomStatus,
    totalBeds,
    remainingBeds: availableBeds
  };

  return {
    room: roomInfo,
    beds: beds.map(b => ({
      bedId: b._id,
      bedCode: b.bedCode,
      status: b.status,
      currentTenant: b.currentTenant,
      currentCheckIn: b.currentCheckIn
    })),
    activeTenants,
    lastTenants
  };
};

/**
 * Get detailed configuration, current tenant, and previous tenancy history for a specific bed.
 *
 * @param {string} bedId - Bed's MongoDB _id
 * @param {object} user - Requesting user
 * @param {string} userType - "owner" | "manager"
 * @returns {Promise<object>} - Detailed bed information
 */
const getBedDetails = async (bedId, user, userType) => {
  // 1️⃣ Validate ObjectId
  if (!mongoose.Types.ObjectId.isValid(bedId)) {
    const err = new Error("Invalid Bed ID.");
    err.statusCode = 400;
    throw err;
  }

  // 2️⃣ Find the bed and populate room + building
  const bed = await pgRepository.findBedById(bedId);
  if (!bed) {
    const err = new Error("PG Bed not found.");
    err.statusCode = 404;
    throw err;
  }

  const room = bed.pgRoom;
  const building = bed.pgBuilding;

  if (!room || !building) {
    const err = new Error("Room or Building details not found for this bed.");
    err.statusCode = 404;
    throw err;
  }

  // 3️⃣ Verify Owner or Manager authorization
  const isOwnerOfBuilding = userType === "owner" && building.owner.toString() === user._id.toString();
  const isManagerOfBuilding = userType === "manager" && building.manager && building.manager.toString() === user._id.toString();
  if (!isOwnerOfBuilding && !isManagerOfBuilding) {
    const err = new Error("You are not authorized to view details for this bed.");
    err.statusCode = 403;
    throw err;
  }

  // 4️⃣ Fetch current tenant check-in details (if occupied)
  let currentTenant = null;
  if (bed.status === "Occupied" && bed.currentCheckIn) {
    const checkIn = await PgCheckIn.findById(bed.currentCheckIn)
      .populate("tenant", "-securityDeposit -parking -conditions -rentHistory -FcmTokens -token -owner -manager -building -flat -rentIncreaseHistory -refreshTokens");
    if (checkIn) {
      currentTenant = {
        checkInId: checkIn._id,
        tenantId: checkIn.tenant ? checkIn.tenant.rehotraID || checkIn.tenant._id : null,
        tenantName: checkIn.tenant ? checkIn.tenant.fullName : "Unknown",
        phone: checkIn.tenant ? checkIn.tenant.phone : "Unknown",
        email: checkIn.tenant ? checkIn.tenant.email : "",
        tenant: checkIn.tenant || null, // Full tenant details
        moveInDate: checkIn.checkInDate,
        expectedCheckOutDate: checkIn.expectedCheckOutDate,
        rentAmount: checkIn.rentAmount,
        securityDepositPaid: checkIn.securityDepositPaid,
        addOns: checkIn.addOns
      };
    }
  }

  // 5️⃣ Fetch previous tenants (status: "Completed")
  const completedCheckIns = await PgCheckIn.find({ pgBed: bedId, status: "Completed" })
    .populate("tenant", "_id fullName phone email rehotraID")
    .sort({ updatedAt: -1 });

  const completedCheckInIds = completedCheckIns.map(c => c._id);
  const checkOuts = await PgCheckOut.find({ pgCheckIn: { $in: completedCheckInIds } });

  const checkOutMap = {};
  checkOuts.forEach(co => {
    checkOutMap[co.pgCheckIn.toString()] = co;
  });

  const previousTenants = completedCheckIns.map(c => {
    const co = checkOutMap[c._id.toString()];
    return {
      checkInId: c._id,
      tenantId: c.tenant ? c.tenant.rehotraID || c.tenant._id : null,
      tenantName: c.tenant ? c.tenant.fullName : "Unknown",
      phone: c.tenant ? c.tenant.phone : "Unknown",
      email: c.tenant ? c.tenant.email : "",
      moveInDate: c.checkInDate,
      checkOutDate: co ? co.checkOutDate : c.expectedCheckOutDate,
      status: "Completed"
    };
  });

  const floorLabel = getFloorLabel(room.floorNo, room.roomNumber);

  return {
    bed: {
      bedId: bed._id,
      bedCode: bed.bedCode,
      status: bed.status,
      bedAmenities: bed.bedAmenities || []
    },
    room: {
      roomId: room._id,
      roomNumber: room.roomNumber,
      floorNo: room.floorNo,
      floorLabel,
      roomType: room.roomType,
      bathroomType: room.bathroomType,
      sharingCapacity: room.sharingCapacity,
      baseRentPerBed: room.baseRentPerBed
    },
    building: {
      buildingId: building._id,
      name: building.name,
      buildingAddress: building.buildingAddress,
      buildingCity: building.buildingCity,
      buildingState: building.buildingState
    },
    currentTenant,
    previousTenants
  };
};

const getBuildingDetails = async (buildingId, user, userType) => {
  // 1️⃣ Validate ObjectId
  if (!mongoose.Types.ObjectId.isValid(buildingId)) {
    const err = new Error("Invalid Building ID.");
    err.statusCode = 400;
    throw err;
  }

  // 2️⃣ Find the building
  const building = await pgRepository.findBuildingById(buildingId);
  if (!building) {
    const err = new Error("PG Building not found.");
    err.statusCode = 404;
    throw err;
  }

  // 3️⃣ Verify Owner or Manager authorization
  const isOwnerOfBuilding = userType === "owner" && building.owner.toString() === user._id.toString();
  const isManagerOfBuilding = userType === "manager" && building.manager && building.manager.toString() === user._id.toString();
  if (userType !== "admin" && !isOwnerOfBuilding && !isManagerOfBuilding) {
    const err = new Error("You are not authorized to view details for this building.");
    err.statusCode = 403;
    throw err;
  }

  await building.populate("totalRooms totalBeds");
  return building;
};

/**
 * Assign a PG Building to a Manager
 *
 * @param {string} buildingId
 * @param {string} managerId
 * @param {string} ownerId
 * @returns {Promise<object>}
 */
const assignPgBuildingToManager = async (buildingId, managerId, ownerId) => {
  const PgBuilding = mongoose.model("PgBuilding");
  const Manager = mongoose.model("Manager");

  // 1️⃣ Fetch PG Building and verify ownership
  const building = await PgBuilding.findById(buildingId);
  if (!building) {
    const err = new Error("PG Building not found.");
    err.statusCode = 404;
    throw err;
  }
  if (building.owner.toString() !== ownerId.toString()) {
    const err = new Error("Access Denied. You do not own this PG building.");
    err.statusCode = 403;
    throw err;
  }

  // 2️⃣ Fetch Manager and verify relationship
  const manager = await Manager.findOne({ _id: managerId, owner: ownerId });
  if (!manager) {
    const err = new Error("Manager not found or not authorized.");
    err.statusCode = 404;
    throw err;
  }

  // 3️⃣ Verify if building is already assigned to another manager
  if (building.manager && building.manager.toString() !== managerId.toString()) {
    const err = new Error("This building is already assigned to another manager. Please unassign first.");
    err.statusCode = 400;
    throw err;
  }

  // 4️⃣ Assign building to manager
  building.manager = managerId;
  await building.save();

  // 5️⃣ Update manager's managedBuildings list
  if (!manager.managedBuildings.includes(buildingId)) {
    manager.managedBuildings.push(buildingId);
    await manager.save();
  }

  return {
    buildingId,
    managerId,
    message: "Manager assigned successfully to PG building"
  };
};

/**
 * Unassign a Manager from a PG Building
 *
 * @param {string} buildingId
 * @param {string} ownerId
 * @returns {Promise<object>}
 */
const unassignPgBuildingManager = async (buildingId, ownerId) => {
  const PgBuilding = mongoose.model("PgBuilding");
  const Manager = mongoose.model("Manager");

  // 1️⃣ Fetch PG Building and verify ownership
  const building = await PgBuilding.findById(buildingId);
  if (!building) {
    const err = new Error("PG Building not found.");
    err.statusCode = 404;
    throw err;
  }
  if (building.owner.toString() !== ownerId.toString()) {
    const err = new Error("Access Denied. You do not own this PG building.");
    err.statusCode = 403;
    throw err;
  }

  const managerId = building.manager;

  // 2️⃣ Unassign manager from building
  building.manager = null;
  await building.save();

  // 3️⃣ Remove building from manager's managedBuildings list
  if (managerId) {
    const manager = await Manager.findById(managerId);
    if (manager) {
      manager.managedBuildings = manager.managedBuildings.filter(
        (b) => b.toString() !== buildingId.toString()
      );
      await manager.save();
    }
  }

  return {
    buildingId,
    message: "Manager unassigned successfully from PG building"
  };
};

/**
 * Get all PG Buildings with their assigned Managers
 *
 * @param {string} ownerId
 * @returns {Promise<array>}
 */
const getPgBuildingsWithManagers = async (ownerId) => {
  const PgBuilding = mongoose.model("PgBuilding");

  const buildings = await PgBuilding.find({ owner: ownerId })
    .select("_id name manager")
    .populate("manager", "_id fullName phone profilePhoto")
    .lean();

  return buildings.map((building) => ({
    buildingId: building._id,
    buildingName: building.name,
    manager: building.manager ? {
      managerId: building.manager._id,
      managerName: building.manager.fullName,
      phone: building.manager.phone,
      profilePhoto: building.manager.profilePhoto
    } : null
  }));
};

export const pgSetupService = {
  onboardBuilding,
  onboardRoom,
  updateBuilding,
  updateRoom,
  searchPgProperties,
  deleteBuilding,
  deleteRoom,
  getRoomsDetailsByBuilding,
  getBuildingFloors,
  getRoomDetails,
  getBedDetails,
  getBuildingDetails,
  assignPgBuildingToManager,
  unassignPgBuildingManager,
  getPgBuildingsWithManagers
};

export default pgSetupService;
