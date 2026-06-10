import mongoose from "mongoose";
const { Schema } = mongoose;

const visitRequestSchema = new Schema(
  {
    assignmentId: { type: Schema.Types.ObjectId, refPath: "assignmentModel", required: true },
    assignmentModel: { type: String, enum: ["Assignment", "LeaseAgreement"], default: "Assignment", required: true },
    tenant: { type: Schema.Types.ObjectId, ref: "Tenant", required: true },
    flat: { type: Schema.Types.ObjectId, ref: "Flat", required: true },
    building: { type: Schema.Types.ObjectId, ref: "Building", required: true },
    owner: { type: Schema.Types.ObjectId, ref: "Owner", required: true },
    
    requestedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    requestedByRole: { type: String, enum: ["Owner", "Manager"], required: true },

    status: {
      type: String,
      enum: ["Pending", "Accepted", "Rejected", "Completed", "Pending Owner Approval"],
      default: "Pending",
    },

    // Set by tenant when accepting
    timePeriod: {
      visitDate: { type: Date },
      startTime: { type: Date },
      endTime: { type: Date },
    },

    // Set by tenant when rejecting
    rejectReason: { type: String },

    // Set by tenant when completing
    completionDetails: {
      ownerVisited: { type: Boolean },
      ownerFeedback: { type: String },
      noVisitReason: { type: String },
      completedAt: { type: Date },
    },
  },
  { timestamps: true }
);

// Indexes for common queries
visitRequestSchema.index({ assignmentId: 1, status: 1 });
visitRequestSchema.index({ tenant: 1, status: 1 });
visitRequestSchema.index({ owner: 1, status: 1 });

export const VisitRequest = mongoose.model("VisitRequest", visitRequestSchema);
export default VisitRequest;
