import mongoose from "mongoose";

const NOTIFICATION_KEYS = Object.freeze([
  "upcomingMonthRent",
  "yearlyRentIncrease",
  "agreementRenewal",
  "rentPendingReminder",
  "rentBalance",
]);

const NotificationSettingSchema = new mongoose.Schema(
  {
    owner: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Owner",
      required: true,
      unique: true,
    },
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Owner",
      select: false,
    },
    upcomingMonthRent: { type: Boolean, default: true },
    yearlyRentIncrease: { type: Boolean, default: true },
    agreementRenewal: { type: Boolean, default: true },
    rentPendingReminder: { type: Boolean, default: true },
    rentBalance: { type: Boolean, default: true },
  },
  {
    timestamps: true,
  }
);

// NotificationSettingSchema.index({ owner: 1 }, { unique: true });

const NotificationSetting = mongoose.model("NotificationSetting", NotificationSettingSchema);

export { NotificationSetting, NOTIFICATION_KEYS };
