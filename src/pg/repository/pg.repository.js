import mongoose from "mongoose";
import PgBuilding from "../model/PgBuilding.model.js";
import moment from "moment-timezone";
import PgRoom from "../model/PgRoom.model.js";
import PgBed from "../model/PgBed.model.js";
import PgBooking from "../model/PgBooking.model.js";
import PgCheckIn from "../model/PgCheckIn.model.js";
import PgCheckOut from "../model/PgCheckOut.model.js";
import PgBill from "../model/PgBill.model.js";
import PgPayment from "../model/PgPayment.model.js";
import PgExpense from "../model/PgExpense.model.js";
import PgComplaint from "../model/PgComplaint.model.js";
import PgVisitor from "../model/PgVisitor.model.js";
import PgAttendance from "../model/PgAttendance.model.js";
import PgLeaveRequest from "../model/PgLeaveRequest.model.js";
import PgMenuTemplate from "../model/PgMenuTemplate.model.js";
import PgMenuSchedule from "../model/PgMenuSchedule.model.js";
import PgRoomChange from "../model/PgRoomChange.model.js";
import { Tenant } from "../../models/users/Tenant.model.js";
import { Manager } from "../../models/users/Manager.model.js";
import { Owner } from "../../models/users/Owner.model.js";
import { User } from "../../models/users/User.model.js";

// General Save Helper
const saveDoc = async (doc) => {
  return doc.save();
};

// ==========================================
// 🏢 PG Building Repositories
// ==========================================
const findBuildingById = async (id) => {
  return PgBuilding.findById(id);
};

const findBuildingsByOwner = async (ownerId) => {
  return PgBuilding.find({ owner: ownerId }).populate("totalRooms totalBeds");
};

const findBuildingsByManager = async (managerId) => {
  return PgBuilding.find({ manager: managerId }).populate("totalRooms totalBeds");
};

const findBuildingsMini = async (query) => {
  return PgBuilding.find(query).select("_id name").lean();
};

const createBuilding = async (data) => {
  const building = new PgBuilding(data);
  return building.save();
};

const updateBuildingById = async (id, updateData) => {
  return PgBuilding.findByIdAndUpdate(id, updateData, {
    new: true,
    runValidators: true
  }).populate("totalRooms totalBeds");
};

// ==========================================
// 🚪 PG Room Repositories
// ==========================================
const findRoomById = async (id) => {
  return PgRoom.findById(id).populate("pgBuilding");
};

const findRoomsInBuilding = async (buildingId, query = {}, options = {}) => {
  const q = PgRoom.find({ pgBuilding: buildingId, ...query });
  if (options.skip !== undefined) q.skip(options.skip);
  if (options.limit !== undefined) q.limit(options.limit);
  return q;
};

const countRoomsInBuilding = async (buildingId, query = {}) => {
  return PgRoom.countDocuments({ pgBuilding: buildingId, ...query });
};

const createRoom = async (data) => {
  const room = new PgRoom(data);
  return room.save();
};

const updateRoomById = async (id, updateData) => {
  return PgRoom.findByIdAndUpdate(id, updateData, {
    new: true,
    runValidators: true
  }).populate("pgBuilding");
};

// ==========================================
// 🛏️ PG Bed Repositories
// ==========================================
const findBedById = async (id) => {
  return PgBed.findById(id).populate("pgRoom").populate("pgBuilding");
};

const findBedsInRoom = async (roomId) => {
  return PgBed.find({ pgRoom: roomId });
};

const findBedsInBuilding = async (buildingId) => {
  return PgBed.find({ pgBuilding: buildingId });
};

const createBed = async (data) => {
  const bed = new PgBed(data);
  return bed.save();
};

const deleteBedById = async (id) => {
  return PgBed.findByIdAndDelete(id);
};

const deleteBedsByBuilding = async (buildingId) => {
  return PgBed.deleteMany({ pgBuilding: buildingId });
};

const deleteRoomsByBuilding = async (buildingId) => {
  return PgRoom.deleteMany({ pgBuilding: buildingId });
};

const deleteBuildingById = async (buildingId) => {
  return PgBuilding.findByIdAndDelete(buildingId);
};

const deleteBedsByRoom = async (roomId) => {
  return PgBed.deleteMany({ pgRoom: roomId });
};

const deleteRoomById = async (roomId) => {
  return PgRoom.findByIdAndDelete(roomId);
};

// ==========================================
// 📅 PG Booking Repositories
// ==========================================
const findBookingById = async (id) => {
  return PgBooking.findById(id)
    .populate("tenant", "_id fullName phone email")
    .populate("pgBuilding")
    .populate("pgRoom")
    .populate("pgBed");
};

const findBookingsByBuilding = async (buildingId, query = {}) => {
  return PgBooking.find({ pgBuilding: buildingId, ...query })
    .populate("tenant", "_id fullName phone email")
    .populate("pgRoom")
    .populate("pgBed");
};

const createBooking = async (data) => {
  const booking = new PgBooking(data);
  return booking.save();
};

// ==========================================
// 🔐 PG Check-In Repositories
// ==========================================
const findCheckInById = async (id) => {
  return PgCheckIn.findById(id)
    .populate("tenant", "_id fullName phone email")
    .populate("pgBuilding")
    .populate("pgRoom")
    .populate("pgBed");
};

const findActiveCheckInByBed = async (bedId) => {
  return PgCheckIn.findOne({ pgBed: bedId, status: "Active" });
};

const findActiveCheckInByTenant = async (tenantId) => {
  return PgCheckIn.findOne({ tenant: tenantId, status: "Active" })
    .populate("pgBuilding")
    .populate("pgRoom")
    .populate("pgBed");
};

const findActiveCheckInsInBuilding = async (buildingId) => {
  const query = { status: "Active" };
  if (buildingId) {
    query.pgBuilding = buildingId;
  }
  return PgCheckIn.find(query)
    .populate("tenant", "_id fullName phone email")
    .populate("pgRoom")
    .populate("pgBed");
};

const createCheckIn = async (data) => {
  const checkIn = new PgCheckIn(data);
  return checkIn.save();
};

// ==========================================
// 🚪 PG Check-Out Repositories
// ==========================================
const findCheckOutById = async (id) => {
  return PgCheckOut.findById(id).populate("pgCheckIn").populate("tenant");
};

const createCheckOut = async (data) => {
  const checkOut = new PgCheckOut(data);
  return checkOut.save();
};

// ==========================================
// 🧾 PG Bill Repositories
// ==========================================
const findBillById = async (id) => {
  return PgBill.findById(id)
    .populate("tenant", "_id fullName phone email")
    .populate("pgBuilding")
    .populate("pgRoom")
    .populate("pgBed");
};

const findBillByCheckInMonthYear = async (checkInId, month, year) => {
  return PgBill.findOne({ pgCheckIn: checkInId, month, year });
};

const findPendingOrPartiallyPaidBill = async (checkInId) => {
  return PgBill.findOne({
    pgCheckIn: checkInId,
    status: { $in: ["Pending", "Partially Paid"] }
  }).sort({ rentStartDate: 1 });
};

const findBillsByCheckIn = async (checkInId) => {
  return PgBill.find({ pgCheckIn: checkInId }).sort({ rentStartDate: -1 });
};

const createBill = async (data) => {
  const bill = new PgBill(data);
  return bill.save();
};

// ==========================================
// 💳 PG Payment Repositories
// ==========================================
const findPaymentById = async (id) => {
  return PgPayment.findById(id).populate("tenant").populate("pgBill");
};

const findPaymentsByCheckIn = async (checkInId) => {
  return PgPayment.find({ pgCheckIn: checkInId }).sort({ paymentDate: -1 });
};

const findDetailedPaymentsByCheckIn = async (checkInId, options = {}) => {
  const { page = 1, limit = 10 } = options;
  const pageNum = Math.max(parseInt(page, 10) || 1, 1);
  const limitNum = Math.max(parseInt(limit, 10) || 10, 1);
  const skip = (pageNum - 1) * limitNum;

  const filter = { pgCheckIn: checkInId };

  const total = await PgPayment.countDocuments(filter);

  const totalPaidAmountResult = await PgPayment.aggregate([
    { $match: { pgCheckIn: new mongoose.Types.ObjectId(checkInId) } },
    { $group: { _id: null, total: { $sum: "$amount" } } }
  ]);
  const totalPaidAmount = totalPaidAmountResult[0]?.total || 0;

  const payments = await PgPayment.find(filter)
    .populate("tenant", "_id fullName phone profilePhoto")
    .populate("pgBill", "_id month year totalPayable status")
    .sort({ paymentDate: -1, createdAt: -1 })
    .skip(skip)
    .limit(limitNum)
    .lean();

  return {
    payments,
    total,
    page: pageNum,
    limit: limitNum,
    totalPages: Math.ceil(total / limitNum) || 0,
    totalPaidAmount
  };
};

const createPayment = async (data) => {
  const payment = new PgPayment(data);
  return payment.save();
};

// ==========================================
// 🔧 PG Expense Repositories
// ==========================================
const findExpenseById = async (id) => {
  return PgExpense.findById(id);
};

const findUnpaidExpensesForBedRoomBuilding = async ({ pgBuilding, pgRoom, pgBed }) => {
  const filter = { status: "Unpaid", pgBuilding };
  if (pgRoom) filter.pgRoom = pgRoom;
  if (pgBed) filter.pgBed = pgBed;
  return PgExpense.find(filter);
};

const findUnpaidExpensesForCheckIn = async (checkInId) => {
  return PgExpense.find({ pgCheckIn: checkInId, status: "Unpaid", pgBill: null, isRecurring: { $ne: true } });
};

const createExpense = async (data) => {
  const expense = new PgExpense(data);
  return expense.save();
};

// ==========================================
// 📋 PG Complaint Repositories
// ==========================================
const findComplaintById = async (id) => {
  return PgComplaint.findById(id)
    .populate("tenant", "_id fullName phone")
    .populate("pgBuilding")
    .populate("pgRoom")
    .populate("pgCheckIn");
};

const findComplaintsByBuilding = async (buildingId, query = {}) => {
  return PgComplaint.find({ pgBuilding: buildingId, ...query })
    .populate("tenant", "_id fullName phone")
    .populate("pgRoom")
    .populate("pgCheckIn");
};

const createComplaint = async (data) => {
  const complaint = new PgComplaint(data);
  return complaint.save();
};

// ==========================================
// 👤 PG Visitor Repositories
// ==========================================
const findVisitorById = async (id) => {
  return PgVisitor.findById(id).populate("tenant", "_id fullName phone");
};

const findVisitorsByTenant = async (tenantId) => {
  return PgVisitor.find({ tenant: tenantId }).sort({ checkInTime: -1 });
};

const createVisitor = async (data) => {
  const visitor = new PgVisitor(data);
  return visitor.save();
};

// ==========================================
// 📅 PG Attendance Repositories
// ==========================================
const findAttendanceById = async (id) => {
  return PgAttendance.findById(id);
};

const findAttendanceByTenantAndDate = async (tenantId, date) => {
  // Normalize date to start of day in IST for exact matching
  const startOfDay = moment(date).tz("Asia/Kolkata").startOf("day").toDate();
  return PgAttendance.findOne({ tenant: tenantId, date: startOfDay });
};

const findAttendanceByBuildingAndDate = async (buildingId, date) => {
  const startOfDay = moment(date).tz("Asia/Kolkata").startOf("day").toDate();
  return PgAttendance.find({ pgBuilding: buildingId, date: startOfDay }).populate("tenant", "_id fullName phone");
};

const createAttendance = async (data) => {
  const attendance = new PgAttendance(data);
  return attendance.save();
};

// ==========================================
// 🌴 PG Leave Request Repositories
// ==========================================
const findLeaveRequestById = async (id) => {
  return PgLeaveRequest.findById(id)
    .populate("tenant", "_id fullName phone")
    .populate("pgBuilding");
};

const findApprovedUnappliedLeaves = async (checkInId) => {
  return PgLeaveRequest.find({
    pgCheckIn: checkInId,
    status: "Approved",
    leaveDiscountApplied: false
  });
};

const findLeavesOverlap = async (tenantId, checkInId, startDate, endDate) => {
  return PgLeaveRequest.findOne({
    tenant: tenantId,
    pgCheckIn: checkInId,
    status: { $ne: "Rejected" },
    $or: [
      { startDate: { $lte: endDate, $gte: startDate } },
      { endDate: { $lte: endDate, $gte: startDate } },
      { startDate: { $lte: startDate }, endDate: { $gte: endDate } }
    ]
  });
};

const createLeaveRequest = async (data) => {
  const request = new PgLeaveRequest(data);
  return request.save();
};

// ==========================================
// 🍳 PG Menu Template Repositories
// ==========================================
const findMenuTemplateByBuilding = async (buildingId) => {
  return PgMenuTemplate.findOne({ pgBuilding: buildingId });
};

const createMenuTemplate = async (data) => {
  const template = new PgMenuTemplate(data);
  return template.save();
};

// ==========================================
// 🗓️ PG Menu Schedule Repositories
// ==========================================
const findMenuScheduleByBuildingAndDate = async (buildingId, date) => {
  const startOfDay = moment(date).tz("Asia/Kolkata").startOf("day").toDate();
  return PgMenuSchedule.findOne({ pgBuilding: buildingId, date: startOfDay });
};

const findMenuSchedulesByBuildingRange = async (buildingId, startDate, endDate) => {
  return PgMenuSchedule.find({
    pgBuilding: buildingId,
    date: { $gte: startDate, $lte: endDate }
  }).sort({ date: 1 });
};

const findMenuSchedules = async ({ buildingId, startDate, endDate, date, day }) => {
  const query = { pgBuilding: buildingId };

  if (date) {
    const startOfDay = moment(date).tz("Asia/Kolkata").startOf("day").toDate();
    const endOfDay = moment(date).tz("Asia/Kolkata").endOf("day").toDate();
    query.date = { $gte: startOfDay, $lte: endOfDay };
  } else if (startDate || endDate) {
    query.date = {};
    if (startDate) {
      query.date.$gte = moment.tz(startDate, "Asia/Kolkata").startOf("day").toDate();
    }
    if (endDate) {
      query.date.$lte = moment.tz(endDate, "Asia/Kolkata").endOf("day").toDate();
    }
  }

  if (day) {
    const capitalizedDay = day.charAt(0).toUpperCase() + day.slice(1).toLowerCase();
    query.dayOfWeek = capitalizedDay;
  }

  return PgMenuSchedule.find(query).sort({ date: 1 });
};

const createMenuSchedule = async (data) => {
  const schedule = new PgMenuSchedule(data);
  return schedule.save();
};

// ==========================================
// 🔁 PG Room Change Repositories
// ==========================================
const findRoomChangeById = async (id) => {
  return PgRoomChange.findById(id)
    .populate("tenant")
    .populate("fromBuilding toBuilding")
    .populate("fromRoom toRoom")
    .populate("fromBed toBed");
};

const findRoomChangesByCheckIn = async (checkInId) => {
  return PgRoomChange.find({ pgCheckIn: checkInId }).sort({ changeDate: -1 });
};

const createRoomChange = async (data) => {
  const roomChange = new PgRoomChange(data);
  return roomChange.save();
};

const findPgBuildingsWithStats = async ({ initialMatch, search, skip, limit }) => {
  const pipeline = [
    { $match: initialMatch },
    ...(search ? [{
      $match: {
        $or: [
          { name: { $regex: search, $options: "i" } },
          { description: { $regex: search, $options: "i" } },
          { buildingCity: { $regex: search, $options: "i" } },
          { buildingState: { $regex: search, $options: "i" } },
          { buildingAddress: { $regex: search, $options: "i" } },
          { "caretaker.name": { $regex: search, $options: "i" } },
          { "caretaker.phone": { $regex: search, $options: "i" } }
        ]
      }
    }] : []),

    // Lookup rooms
    {
      $lookup: {
        from: "pgrooms",
        localField: "_id",
        foreignField: "pgBuilding",
        as: "rooms"
      }
    },

    // Lookup beds
    {
      $lookup: {
        from: "pgbeds",
        localField: "_id",
        foreignField: "pgBuilding",
        as: "beds"
      }
    },

    // Compute stats
    {
      $addFields: {
        totalRooms: { $size: "$rooms" },
        totalBeds: { $size: "$beds" },
        totalOccupied: {
          $size: {
            $filter: {
              input: "$beds",
              as: "bed",
              cond: { $eq: ["$$bed.status", "Occupied"] }
            }
          }
        },
        totalVacant: {
          $size: {
            $filter: {
              input: "$beds",
              as: "bed",
              cond: { $eq: ["$$bed.status", "Available"] }
            }
          }
        }
      }
    },

    { $sort: { createdAt: -1 } },
    { $skip: skip },
    { $limit: limit },

    // Project specified fields
    {
      $project: {
        _id: 1,
        name: 1,
        description: 1,
        buildingAddress: 1,
        buildingCity: 1,
        buildingState: 1,
        buildingPinCode: 1,
        buildingLocation: 1,
        buildingLocationImage: 1,
        pgImages: 1,
        genderType: 1,
        foodAllowType: 1,
        caretaker: 1,
        menuEndDate: 1,
        isActive: 1,
        totalRooms: 1,
        totalBeds: 1,
        totalOccupied: 1,
        totalVacant: 1,
        createdAt: 1,
        updatedAt: 1
      }
    }
  ];

  return PgBuilding.aggregate(pipeline);
};

const countPgBuildingsWithStats = async ({ initialMatch, search }) => {
  const pipeline = [
    { $match: initialMatch },
    ...(search ? [{
      $match: {
        $or: [
          { name: { $regex: search, $options: "i" } },
          { description: { $regex: search, $options: "i" } },
          { buildingCity: { $regex: search, $options: "i" } },
          { buildingState: { $regex: search, $options: "i" } },
          { buildingAddress: { $regex: search, $options: "i" } },
          { "caretaker.name": { $regex: search, $options: "i" } },
          { "caretaker.phone": { $regex: search, $options: "i" } }
        ]
      }
    }] : []),
    { $count: "total" }
  ];
  const result = await PgBuilding.aggregate(pipeline);
  return result.length > 0 ? result[0].total : 0;
};

const findPgRoomsWithStats = async ({ buildingIds, buildingId, search, skip, limit }) => {
  const matchQuery = {};
  if (buildingId) {
    matchQuery.pgBuilding = new mongoose.Types.ObjectId(buildingId);
  } else {
    matchQuery.pgBuilding = { $in: buildingIds.map(id => new mongoose.Types.ObjectId(id)) };
  }

  if (search) {
    matchQuery.$or = [
      { roomNumber: { $regex: search, $options: "i" } },
      { roomType: { $regex: search, $options: "i" } },
      { bathroomType: { $regex: search, $options: "i" } }
    ];
  }

  const pipeline = [
    { $match: matchQuery },

    // Lookup beds for this room
    {
      $lookup: {
        from: "pgbeds",
        localField: "_id",
        foreignField: "pgRoom",
        as: "beds"
      }
    },

    // Populate building details
    {
      $lookup: {
        from: "pgbuildings",
        localField: "pgBuilding",
        foreignField: "_id",
        as: "building"
      }
    },
    { $unwind: "$building" },

    // Compute stats
    {
      $addFields: {
        totalBeds: { $size: "$beds" },
        remainingBeds: {
          $size: {
            $filter: {
              input: "$beds",
              as: "bed",
              cond: { $eq: ["$$bed.status", "Available"] }
            }
          }
        }
      }
    },

    { $sort: { roomNumber: 1 } },
    { $skip: skip },
    { $limit: limit }
  ];

  return PgRoom.aggregate(pipeline);
};

const countPgRoomsWithStats = async ({ buildingIds, buildingId, search }) => {
  const matchQuery = {};
  if (buildingId) {
    matchQuery.pgBuilding = new mongoose.Types.ObjectId(buildingId);
  } else {
    matchQuery.pgBuilding = { $in: buildingIds.map(id => new mongoose.Types.ObjectId(id)) };
  }

  if (search) {
    matchQuery.$or = [
      { roomNumber: { $regex: search, $options: "i" } },
      { roomType: { $regex: search, $options: "i" } },
      { bathroomType: { $regex: search, $options: "i" } }
    ];
  }

  return PgRoom.countDocuments(matchQuery);
};

const findTenantIdsByCheckInQuery = async (query) => {
  return PgCheckIn.find(query).distinct("tenant");
};

const findTenantsPaginated = async (query, skip, limit) => {
  const total = await Tenant.countDocuments(query);
  const tenants = await Tenant.find(query)
    .select("profilePhoto fullName rehotraID phone religion maritalStatus")
    .skip(skip)
    .limit(limit)
    .lean();
  return { tenants, total };
};

export const pgRepository = {
  findTenantIdsByCheckInQuery,
  findTenantsPaginated,
  saveDoc,
  // Building
  findBuildingById,
  findBuildingsByOwner,
  findBuildingsByManager,
  findBuildingsMini,
  createBuilding,
  updateBuildingById,
  deleteBuildingById,
  findPgBuildingsWithStats,
  countPgBuildingsWithStats,
  // Room
  findRoomById,
  findRoomsInBuilding,
  countRoomsInBuilding,
  createRoom,
  updateRoomById,
  deleteRoomById,
  deleteRoomsByBuilding,
  findPgRoomsWithStats,
  countPgRoomsWithStats,
  // Bed
  findBedById,
  findBedsInRoom,
  findBedsInBuilding,
  createBed,
  deleteBedById,
  deleteBedsByBuilding,
  deleteBedsByRoom,
  // Booking
  findBookingById,
  findBookingsByBuilding,
  createBooking,
  // Check-In
  findCheckInById,
  findActiveCheckInByBed,
  findActiveCheckInByTenant,
  findActiveCheckInsInBuilding,
  createCheckIn,
  // Check-Out
  findCheckOutById,
  createCheckOut,
  // Bill
  findBillById,
  findBillByCheckInMonthYear,
  findPendingOrPartiallyPaidBill,
  findBillsByCheckIn,
  createBill,
  // Payment
  findPaymentById,
  findPaymentsByCheckIn,
  findDetailedPaymentsByCheckIn,
  createPayment,
  // Expense
  findExpenseById,
  findUnpaidExpensesForBedRoomBuilding,
  findUnpaidExpensesForCheckIn,
  createExpense,
  // Complaint
  findComplaintById,
  findComplaintsByBuilding,
  createComplaint,
  // Visitor
  findVisitorById,
  findVisitorsByTenant,
  createVisitor,
  // Attendance
  findAttendanceById,
  findAttendanceByTenantAndDate,
  findAttendanceByBuildingAndDate,
  createAttendance,
  // Leave Request
  findLeaveRequestById,
  findApprovedUnappliedLeaves,
  findLeavesOverlap,
  createLeaveRequest,
  // Menu Template
  findMenuTemplateByBuilding,
  createMenuTemplate,
  // Menu Schedule
  findMenuScheduleByBuildingAndDate,
  findMenuSchedulesByBuildingRange,
  findMenuSchedules,
  createMenuSchedule,
  // Room Change
  findRoomChangeById,
  findRoomChangesByCheckIn,
  createRoomChange,
};

export default pgRepository;
