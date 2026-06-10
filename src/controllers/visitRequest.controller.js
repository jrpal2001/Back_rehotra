import mongoose from "mongoose";
import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { ApiError } from "../utils/ApiError.js";
import { VisitRequest } from "../models/VisitRequest.model.js";
import { Assignment } from "../models/Assignment.model.js";
import { LeaseAgreement } from "../lease/LeaseAgreement.model.js";
import { notificationService } from "../services/notification.service.js";

/**
 * 🏢 Owner/Manager initiates a visit request
 */
const initiateVisitRequest = asyncHandler(async (req, res) => {
  const { assignmentId } = req.body;
  const user = req.user;

  if (!assignmentId) {
    throw new ApiError(400, "Assignment ID is required");
  }

  let assignment = await Assignment.findById(assignmentId)
    .populate("tenant flat building")
    .lean();

  let assignmentModel = "Assignment";

  if (!assignment) {
    assignment = await LeaseAgreement.findById(assignmentId)
      .populate("tenant flat building")
      .lean();
    if (assignment) {
      assignmentModel = "LeaseAgreement";
    }
  }

  if (!assignment) {
    throw new ApiError(404, "Assignment or Lease Agreement not found");
  }

  // Permission check: only owner or manager of this assignment
  const isOwner = user.role === "Owner" && assignment.owner?.toString() === user._id.toString();
  const isManager = user.role === "Manager" && assignment.manager?.toString() === user._id.toString();

  if (!isOwner && !isManager) {
    throw new ApiError(403, "You do not have permission to initiate a visit for this assignment");
  }

  const visitRequest = await VisitRequest.create({
    assignmentId,
    assignmentModel,
    tenant: assignment.tenant._id,
    flat: assignment.flat._id,
    building: assignment.building._id,
    owner: assignment.owner,
    requestedBy: user._id,
    requestedByRole: user.role === "Owner" ? "Owner" : "Manager",
    status: "Pending",
    timePeriod: {
      visitDate: req.body.visitDate ? new Date(req.body.visitDate) : null,
      startTime: req.body.startTime ? new Date(req.body.startTime) : null,
      endTime: req.body.endTime ? new Date(req.body.endTime) : null,
    },
  });

  // 🔔 Notify Tenant
  await notificationService.notifyVisitRequestPending(
    assignment.tenant._id,
    { 
      requestedByRole: user.role === "Owner" ? "Owner" : "Manager", 
      requestId: visitRequest._id 
    }
  );

  return res.status(201).json(ApiResponse.success(visitRequest, "Visit request initiated successfully"));
});

/**
 * ✅ Tenant accepts a visit request and sets the time period
 */
const tenantAcceptVisitRequest = asyncHandler(async (req, res) => {
  const { requestId } = req.params;
  const { visitDate, startTime, endTime } = req.body;
  const user = req.user;

  const visitRequest = await VisitRequest.findById(requestId).populate("flat building tenant");
  if (!visitRequest) {
    throw new ApiError(404, "Visit request not found");
  }

  if (!visitRequest.tenant.equals(user._id)) {
    throw new ApiError(403, "Access denied. Only the assigned tenant can accept this request.");
  }

  // Use tenant's provided time if available, otherwise fallback to owner's proposed time
  const finalVisitDate = visitDate ? new Date(visitDate) : visitRequest.timePeriod.visitDate;
  const finalStartTime = startTime ? new Date(startTime) : visitRequest.timePeriod.startTime;
  const finalEndTime = endTime ? new Date(endTime) : visitRequest.timePeriod.endTime;

  if (!finalVisitDate || !finalStartTime || !finalEndTime) {
    throw new ApiError(400, "Visit timing is incomplete. Please provide date and times or ensure the owner's proposal was complete.");
  }

  const dateEquals = (d1, d2) => {
    if (!d1 && !d2) return true;
    if (!d1 || !d2) return false;
    return new Date(d1).getTime() === new Date(d2).getTime();
  };

  const isTimeChanged = 
    (visitDate && !dateEquals(visitDate, visitRequest.timePeriod?.visitDate)) ||
    (startTime && !dateEquals(startTime, visitRequest.timePeriod?.startTime)) ||
    (endTime && !dateEquals(endTime, visitRequest.timePeriod?.endTime));

  const formattedDate = new Date(finalVisitDate).toLocaleDateString();
  const formattedTime = `${new Date(finalStartTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} - ${new Date(finalEndTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;

  visitRequest.timePeriod = {
    visitDate: finalVisitDate,
    startTime: finalStartTime,
    endTime: finalEndTime,
  };

  if (isTimeChanged) {
    visitRequest.status = "Pending Owner Approval";
    await visitRequest.save();

    // 🔔 Notify Owner/Manager about counter-proposed time
    await notificationService.notifyVisitRequestTimeChanged(
      visitRequest.requestedBy,
      {
        tenantName: visitRequest.tenant.fullName,
        flatNumber: visitRequest.flat.flatNumber,
        buildingName: visitRequest.building.buildingName || visitRequest.building.name,
        visitDate: formattedDate,
        visitTime: formattedTime,
        requestId: visitRequest._id
      }
    );

    return res.status(200).json(ApiResponse.success(visitRequest, "Visit request time updated, pending owner approval"));
  } else {
    visitRequest.status = "Accepted";
    await visitRequest.save();

    // 🔔 Notify Owner/Manager about acceptance
    await notificationService.notifyVisitRequestAccepted(
      visitRequest.requestedBy,
      {
        tenantName: visitRequest.tenant.fullName,
        flatNumber: visitRequest.flat.flatNumber,
        buildingName: visitRequest.building.buildingName || visitRequest.building.name,
        visitDate: formattedDate,
        visitTime: formattedTime,
        requestId: visitRequest._id
      }
    );

    return res.status(200).json(ApiResponse.success(visitRequest, "Visit request accepted"));
  }
});

/**
 * ❌ Tenant rejects a visit request
 */
const tenantRejectVisitRequest = asyncHandler(async (req, res) => {
  const { requestId } = req.params;
  const { rejectReason } = req.body;
  const user = req.user;

  if (!rejectReason) {
    throw new ApiError(400, "Rejection reason is required");
  }

  const visitRequest = await VisitRequest.findById(requestId).populate("flat tenant");
  if (!visitRequest) {
    throw new ApiError(404, "Visit request not found");
  }

  if (!visitRequest.tenant.equals(user._id)) {
    throw new ApiError(403, "Access denied.");
  }

  visitRequest.status = "Rejected";
  visitRequest.rejectReason = rejectReason;
  await visitRequest.save();

  // 🔔 Notify Owner/Manager
  await notificationService.notifyVisitRequestRejected(
    visitRequest.requestedBy,
    { 
      tenantName: visitRequest.tenant.fullName,
      flatNumber: visitRequest.flat.flatNumber,
      reason: rejectReason,
      requestId: visitRequest._id
    }
  );

  return res.status(200).json(ApiResponse.success(visitRequest, "Visit request rejected"));
});

/**
 * 🏁 Tenant completes a visit request (post-visit)
 */
const tenantCompleteVisitRequest = asyncHandler(async (req, res) => {
  const { requestId } = req.params;
  const { ownerVisited, ownerFeedback, noVisitReason } = req.body;
  const user = req.user;

  if (ownerVisited === undefined) {
    throw new ApiError(400, "ownerVisited status is required");
  }

  const visitRequest = await VisitRequest.findById(requestId);
  if (!visitRequest) {
    throw new ApiError(404, "Visit request not found");
  }

  if (!visitRequest.tenant.equals(user._id)) {
    throw new ApiError(403, "Access denied.");
  }

  if (visitRequest.status !== "Accepted") {
    throw new ApiError(400, "Only accepted requests can be completed.");
  }

  visitRequest.status = "Completed";
  visitRequest.completionDetails = {
    ownerVisited: !!ownerVisited,
    ownerFeedback: ownerVisited ? ownerFeedback : null,
    noVisitReason: !ownerVisited ? noVisitReason : null,
    completedAt: new Date(),
  };

  await visitRequest.save();

  return res.status(200).json(ApiResponse.success(visitRequest, "Visit request completed"));
});

/**
 * 📜 Get visit requests for an assignment (with pagination and filters)
 */
const getVisitRequests = asyncHandler(async (req, res) => {
  const { assignmentId } = req.params;
  const { status, page = 1, limit = 10 } = req.query;

  const query = { assignmentId };
  if (status) query.status = status;

  const skip = (page - 1) * limit;

  const [requests, totalCount] = await Promise.all([
    VisitRequest.find(query)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(Number(limit))
      .lean(),
    VisitRequest.countDocuments(query),
  ]);

  const totalPages = Math.ceil(totalCount / limit);

  return res.status(200).json(
    ApiResponse.success(
      {
        requests,
      },
      "Visit requests fetched successfully",
      {
      totalCount,
      totalPages,
      currentPage: Number(page),
      limit: Number(limit),
      }
    )
  );
});

/**
 * 🔍 Get single visit request details
 */
const getVisitDetails = asyncHandler(async (req, res) => {
  const { visitId } = req.params;

  const visitRequest = await VisitRequest.findById(visitId)
    .populate({
      path: "assignmentId",
      populate: { path: "manager owner", select: "fullName" }
    })
    .populate("tenant", "fullName")
    .populate("building", "buildingName name")
    .populate("flat", "floorNumber floorLabel")
    .lean();

  if (!visitRequest) {
    throw new ApiError(404, "Visit request not found");
  }

  const formattedResponse = {
    ...visitRequest,
    building: {
      id: visitRequest.building?._id,
      name: visitRequest.building?.buildingName || visitRequest.building?.name,
    },
    floor: {
      id: visitRequest.flat?.floorNumber,
      name: visitRequest.flat?.floorLabel,
    },
    manager: {
      id: visitRequest.assignmentId?.manager?._id || null,
      name: visitRequest.assignmentId?.manager?.fullName || "N/A",
    },
    owner: {
      id: visitRequest.assignmentId?.owner?._id,
      name: visitRequest.assignmentId?.owner?.fullName,
    },
    tenant: {
      id: visitRequest.tenant?._id,
      name: visitRequest.tenant?.fullName,
    },
  };

  // Clean up extra fields from spread if desired
  delete formattedResponse.flat;
  delete formattedResponse.assignmentId;

  return res.status(200).json(ApiResponse.success(formattedResponse, "Visit request details fetched successfully"));
});

/**
 * 🙋‍♂️ Owner/Manager decides (Accept or Reject) on a visit request with counter-proposed time
 */
const ownerDecisionVisitRequest = asyncHandler(async (req, res) => {
  const { requestId } = req.params;
  const { action, status } = req.body;
  const user = req.user;

  if (!action && !status) {
    throw new ApiError(400, "Action (Accept/Reject) or status (Accepted/Rejected) is required");
  }

  const normalizedAction = (action || status).toLowerCase();
  if (normalizedAction !== "accept" && normalizedAction !== "reject" && normalizedAction !== "accepted" && normalizedAction !== "rejected") {
    throw new ApiError(400, "Invalid action. Allowed values: Accept, Reject, Accepted, Rejected");
  }

  const visitRequest = await VisitRequest.findById(requestId).populate("flat building tenant");
  if (!visitRequest) {
    throw new ApiError(404, "Visit request not found");
  }

  if (!visitRequest.requestedBy.equals(user._id) && visitRequest.owner?.toString() !== user._id.toString()) {
    throw new ApiError(403, "Access denied. Only the initiator or owner can respond to this request.");
  }

  if (visitRequest.status !== "Pending Owner Approval") {
    throw new ApiError(400, "Visit request is not pending owner approval");
  }

  const ownerName = user.fullName;

  if (normalizedAction === "accept" || normalizedAction === "accepted") {
    visitRequest.status = "Accepted";
    await visitRequest.save();

    const formattedDate = visitRequest.timePeriod.visitDate ? new Date(visitRequest.timePeriod.visitDate).toLocaleDateString() : "";
    const formattedTime = (visitRequest.timePeriod.startTime && visitRequest.timePeriod.endTime) ?
      `${new Date(visitRequest.timePeriod.startTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} - ${new Date(visitRequest.timePeriod.endTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : "";

    // 🔔 Notify Tenant
    await notificationService.notifyVisitRequestOwnerAccepted(
      visitRequest.tenant._id,
      {
        ownerName,
        flatNumber: visitRequest.flat.flatNumber,
        buildingName: visitRequest.building.buildingName || visitRequest.building.name,
        visitDate: formattedDate,
        visitTime: formattedTime,
        requestId: visitRequest._id
      }
    );

    return res.status(200).json(ApiResponse.success(visitRequest, "Visit request accepted by owner"));
  } else {
    visitRequest.status = "Rejected";
    await visitRequest.save();

    // 🔔 Notify Tenant
    await notificationService.notifyVisitRequestOwnerRejected(
      visitRequest.tenant._id,
      {
        ownerName,
        flatNumber: visitRequest.flat.flatNumber,
        buildingName: visitRequest.building.buildingName || visitRequest.building.name,
        requestId: visitRequest._id
      }
    );

    return res.status(200).json(ApiResponse.success(visitRequest, "Visit request rejected by owner"));
  }
});

export {
  initiateVisitRequest,
  tenantAcceptVisitRequest,
  tenantRejectVisitRequest,
  tenantCompleteVisitRequest,
  getVisitRequests,
  getVisitDetails,
  ownerDecisionVisitRequest,
};
