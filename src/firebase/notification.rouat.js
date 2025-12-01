import { notificationController } from "./notification.controller.js";
import express from "express";

const router = express.Router();

router.post("/all", notificationController.sendNotificationToAll);
router.post("/", notificationController.sendNotificationToUsers);
router.get("/", notificationController.getNotifications);
router.post("/subscribeToken", notificationController.saveAndSubscribeToken);

export default router;