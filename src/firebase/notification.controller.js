import moment from "moment-timezone";
import { asyncHandler } from "../utils/asyncHandler.js";
import Notification from "./notification.model.js";
import admin from "./firebase.js";
import { User } from "../models/users/User.model.js";

// Constants
const IST_TIMEZONE = 'Asia/Kolkata';
const SUPPORTED_DATE_FORMATS = [
  moment.ISO_8601,
  'YYYY-MM-DD HH:mm',
  'YYYY-MM-DDTHH:mm'
];

function createNotificationMessageToAll(title, body) {
  return {
    topic: "all", // Send to all subscribed to this topic
    notification: { title, body },
    android: { priority: 'high' },
    apns: {
      payload: {
        aps: {
          sound: 'default',
          'content-available': 1
        }
      }
    },
    webpush: {
      notification: { title, body, icon: 'icon.png' },
      fcm_options: { link: 'https://yourwebsite.com' }
    }
  };
}
// Utility function to convert date-time to IST
function convertDateTimeFormat(input) {
  try {
    const date = moment(input, SUPPORTED_DATE_FORMATS, true);
    if (!date.isValid()) {
      throw new Error('Invalid date format');
    }
    const dateIST = date.tz(IST_TIMEZONE);
    console.log('Converted date-time:', { input, formatted: dateIST.format() });
    return dateIST.toDate();
  } catch (error) {
    console.error('Error parsing date-time:', error.message);
    return moment().tz(IST_TIMEZONE).toDate(); // Fallback to current IST time
  }
}
// Common notification message structure
function createNotificationMessage(title, body) {
  return {
    notification: { title, body },
    android: { priority: 'high' },
    apns: {
      payload: {
        aps: {
          sound: 'default',
          'content-available': 1
        }
      }
    },
    webpush: {
      notification: { title, body, icon: 'icon.png' },
      fcm_options: { link: 'https://yourwebsite.com' }
    }
  };
}

async function scheduleNotificationWithCron(scheduleDate, message, tokens, notificationId) {
  console.log(scheduleDate, "scheduleDate")
  console.log(message, "message")
  console.log(tokens, "tokens")
  console.log(notificationId, "notificationId")
  try {
    // const dateIST = moment.tz(scheduleDate, moment.ISO_8601, "Asia/Kolkata");
    const dateIST = moment.tz(scheduleDate, "YYYY-MM-DDTHH:mm", "Asia/Kolkata");
    const nowIST = moment().tz("Asia/Kolkata");

    if (dateIST.isBefore(nowIST.add(5, "seconds"))) {
      console.log("Scheduled time is in the past, notification not scheduled");
      return;
    }
    const scheduleNotefication = scheduleJob(dateIST.toDate(), async () => {

      const results = [];
      const errors = [];

      for (const token of tokens) {
        try {
          const response = await admin.messaging().send({ ...message, token });
          results.push({ token, success: true, response });
          await User.findOneAndUpdate(
            { token },
            { $inc: { count: 1 } },
            { upsert: true }
          );
        } catch (error) {
          errors.push({ token, error: error.message });
        }
      }
      console.log("👍");

      await Notification.findByIdAndUpdate(notificationId, { sent: true });
      // console.log("Notification results:", { results, errors });
    });
    await Notification.findByIdAndUpdate(notificationId, { NotificationName: scheduleNotefication.name });
    //     console.log("----------------");
    //     console.log("🚀 ~ scheduleNotefication ~ scheduleNotefication:", scheduleNotefication.name)

    //     console.log(scheduledJobs,"==========scheduledJobs");

    // console.log("----------------");
  } catch (error) {
    console.error("Failed to schedule notification:", error.message);
  }
}
// Send immediate notification
async function scheduleNotificationWithoutCron(message, tokens, notificationId) {
  const results = [];
  const errors = [];
  console.log("👍");

  try {
    for (const token of tokens) {
      try {
        const response = await admin.messaging().send({ ...message, token });
        results.push({ token, success: true, response });
        console.log(`Notification sent to ${token}`);

        await User.findOneAndUpdate(
          { token },
          { $inc: { count: 1 } },
          { upsert: true }
        );
      } catch (error) {
        errors.push({ token, error: error.message });
        // console.error(`Failed to send to ${token}:`, error.message);
      }
    }

    if (notificationId) {
      await Notification.findByIdAndUpdate(notificationId, { sent: true });
    }
  } catch (error) {
    console.error('Failed to send notification:', error.message);
    errors.push({ error: error.message });
  }

  return { results, errors };
}

const getNotifications = asyncHandler(async (req, res) => {
  try {
    const {
      page = 1,
      limit = 10,
      search = "",
      groupName = "",
    } = req.query;

    const query = {};

    // Search filter
    if (search) {
      query.$or = [
        { title: { $regex: search, $options: "i" } },
        { body: { $regex: search, $options: "i" } },
      ];
    }

    // Group filter
    if (groupName) {
      query.groupName = groupName;
    }

    const skip = (page - 1) * limit;

    const [notifications, total] = await Promise.all([
      Notification.find(query)
        .sort({ createdAt: -1 }) // latest first
        .skip(skip)
        .limit(Number(limit)),

      Notification.countDocuments(query),
    ]);

    return res.status(200).json({
      success: true,
      message: "Notifications fetched successfully",
      data: notifications,
      meta: {
        total,
        page: Number(page),
        limit: Number(limit),
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message || "Failed to fetch notifications",
    });
  }
});


const saveAndSubscribeToken = asyncHandler(async (req, res) => {
    const { token } = req.body;
    console.log("🚀 Token received:", token);

    if (!token || typeof token !== "string") {
        return res.status(400).json({ message: "Valid device token is required." });
    }

    try {
        // ✅ Subscribe token to a topic "all"
        const response = await admin.messaging().subscribeToTopic(token, "all");

        if (response.failureCount > 0) {
            return res.status(400).json({
                message: "Failed to subscribe token",
                error: response.errors[0].error,
            });
        }


        return res.status(200).json({
            message: "Token subscribed to 'all' topic successfully",
            firebaseResponse: response,
        });
    } catch (error) {
        console.error("🔥 Subscription Error:", error);
        return res.status(500).json({ message: "Internal Server Error", error: error.message });
    }
});
export const sendNotification = asyncHandler(async (req, res) => {

  // console.log("Single notification request:  file", req.file);
  console.log(req.body, "body================");

  let { title, body, selectedIds, NotificationTime, link } = req.body;
  console.log("🚀 ~ sendSingleNotification ~ body:", body)
  console.log("🚀 ~ sendSingleNotification ~ title:", title)
  console.log("🚀 ~ sendSingleNotification ~ selectedIds:", selectedIds)
  const file = req.file; // ✅ Image file (if uploaded via multipart/form-data)
  console.log("Single notification request:", req.body);
  if (typeof selectedIds === "string") {
    try {
      selectedIds = JSON.parse(selectedIds);
    } catch {
      selectedIds = [];
    }
  }
  if (!title || !body || !Array.isArray(selectedIds) || !selectedIds.length) {
    return res.status(400).json({
      message: "Title, body, and a non-empty array of user IDs are required",
    });
  }

  // ✅ Upload image if present
  let imageUrl = "";
  if (file) {
    try {
      const filePath = `notification-images/${Date.now()}-${file.originalname}`;
      const { url } = await putObject(
        { data: file.buffer, mimetype: file.mimetype },
        filePath
      );
      imageUrl = url;
    } catch (uploadError) {
      console.error("Image upload failed:", uploadError);
      return res.status(500).json({ message: "Image upload failed" });
    }
  }


  try {
    const userTokenDocs = await User.find({ _id: { $in: selectedIds } });

    if (!userTokenDocs?.length) {
      return res.status(404).json({ message: "No valid device tokens found for the provided IDs" });
    }

    // Collect all tokens from each device's token array
    const tokens = userTokenDocs.flatMap(doc => doc.token).filter(Boolean);

    if (!tokens.length) {
      return res.status(404).json({ message: "No valid tokens found in user records." });
    }

    const notificationTime = NotificationTime
      ? convertDateTimeFormat(NotificationTime)
      : moment().tz(IST_TIMEZONE).toDate();

    const notification = new Notification({
      title,
      body,
      img: imageUrl ?? "",
      link: link ?? "",
      groupName: "",
      user: selectedIds,
      NotificationTime: notificationTime,
      sent: false,

    });
    await notification.save();
    console.log("Notification saved:", notification);
    const message = createNotificationMessage(title, body);
    const notificationTimeIST = moment(notificationTime)
      .tz(IST_TIMEZONE)
      .format("YYYY-MM-DD HH:mm");

    if (!NotificationTime) {
      const { results, errors } = await scheduleNotificationWithoutCron(message, tokens, notification._id);

      return res.status(200).json({
        message: `Notification sent. ${results.length} succeeded, ${errors.length} failed`,
        notification,
        sentAtIST: moment().tz(IST_TIMEZONE).format("YYYY-MM-DD HH:mm"),
        firebaseResponse: { successCount: results.length, failureCount: errors.length, errors },
      });
    }

    // Scheduled send
    if (moment(notificationTime).tz(IST_TIMEZONE).isBefore(moment())) {
      return res.status(200).json({
        message: "Notification saved but not sent (scheduled time in the past)",
        notification,
        scheduledNotificationTimeIST: notificationTimeIST,
      });
    }

    await scheduleNotificationWithCron(notificationTime, message, tokens, notification._id);

    return res.status(200).json({
      message: "Notification scheduled and saved successfully",
      notification,
      scheduledNotificationTimeIST: notificationTimeIST,
    });
  } catch (error) {
    console.error("Error processing single notification:", error);
    return res.status(500).json({
      message: "Failed to process notification",
      error: error.message,
    });
  }
});

// export const sendNotificationToAll = asyncHandler(async (req, res) => {
//     const { title, body, link, img } = req.body;

//     if (!title || !body) {
//         return res.status(400).json({ message: "Title and body are required" });
//     }

//     try {
//         // Build notification payload
//         const message = {
//             notification: { title, body, image: img || undefined },
//             topic: "all",
//             android: { priority: "high" },
//             apns: { payload: { aps: { sound: "default" } } },
//             webpush: {
//                 notification: { title, body, icon: img || "icon.png" },
//                 fcm_options: { link: link || "https://yourwebsite.com" },
//             },
//             data: link ? { link } : {},
//         };

//         // Send notification via Firebase
//         const firebaseResponse = await admin.messaging().send(message);

//         // Save notification to DB
//         const newNotification = await Notification.create({
//             title,
//             body,
//             link: link ?? "",
//             img: img ?? "",
//         });

//         // Optionally link notification to all customers
//         // await User.updateMany(
//         //     {}, // all customers
//         //     { $push: { notifications: newNotification._id } }
//         // );

//         return res.status(200).json({
//             message: "Notification sent successfully to topic 'all' and linked to customers",
//             firebaseResponse,
//             sentAtIST: moment().tz(IST_TIMEZONE).format("YYYY-MM-DD HH:mm"),
//         });

//     } catch (error) {
//         console.error("🔥 Error sending notifications:", error);
//         return res.status(500).json({ message: "Failed to send notifications", error: error.message });
//     }
// });

export const sendNotificationToAll = asyncHandler(async (req, res) => {
  try {
    const { title, body, link, img } = req.body;

    const message = {
      topic: "all",

      // (Android + iOS use this)
      notification: {
        title,
        body,
        image: img || undefined,
      },

      // (WEB PUSH uses THIS ONLY)
      webpush: {
        headers: {
          TTL: "4500",
        },

        notification: {
          title,
          body,
          icon: img || "/icon.png",
          image: img || undefined,
          click_action: link || "/", // <-- CRITICAL FOR WEB PUSH POPUP
        },

        fcm_options: {
          link: link || "https://yourwebsite.com", // IMPORTANT
        },
      },

      android: {
        priority: "high",
      },

      apns: {
        payload: {
          aps: {
            sound: "default",
          },
        },
      },

      data: {
        link: link || "",
      },
    };

    console.log("🚀 message:", message);

    const firebaseResponse = await admin.messaging().send(message);
    console.log("🚀 firebaseResponse:", firebaseResponse);

    return res.status(200).json({
      success: true,
      message: "Notification sent to topic 'all'",
      firebaseResponse,
    });

  } catch (error) {
    console.error("Error sending FCM:", error);
    res.status(500).json({ success: false, error: error.message });
  }
});



export const notificationController = {
    sendNotificationToAll,
  sendNotification,
  getNotifications,
  saveAndSubscribeToken,
};