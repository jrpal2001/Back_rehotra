import mongoose from "mongoose";
const { Schema } = mongoose;

const messageSchema = new Schema(
  {
    tenant: { type: Schema.Types.ObjectId, ref: "Tenant", required: true },
    owner: { type: Schema.Types.ObjectId, ref: "Owner", required: true },
    manager: { type: Schema.Types.ObjectId, ref: "Manager", default: null },

    building: { type: Schema.Types.ObjectId, ref: "Building", required: true },
    flat: { type: Schema.Types.ObjectId, ref: "Flat", required: true },

    // 🆕 Subject
    subject: { type: String, required: true, trim: true },

    // 🆕 Message Content
    message: { type: String, required: true, trim: true },

    // 👤 Sender
    senderRole: {
      type: String,
      enum: ["Tenant", "Owner", "Manager"],
      required: true,
    },
    senderId: { type: Schema.Types.ObjectId, required: true },

    // 👤 Receiver
    receiverRole: {
      type: String,
      enum: ["Owner", "Manager"],
      required: true,
    },
    receiverId: { type: Schema.Types.ObjectId, required: true },

    // 📌 Delivery Status
    status: {
      type: String,
      enum: ["Sent", "Delivered", "Seen"],
      default: "Sent",
    },

    // 🧾 Request Status
    requestStatus: {
      type: String,
      enum: ["Pending", "Approved", "Rejected"],
      default: "Pending",
    },
  },
  { timestamps: true }
);

export default mongoose.model("Message", messageSchema);
