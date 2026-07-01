import mongoose from "mongoose";
import dotenv from "dotenv";
import PgCheckIn from "./src/pg/model/PgCheckIn.model.js";

dotenv.config();

const run = async () => {
  try {
    const mongoURI = process.env.MONGODB_URI_TEST || "mongodb+srv://jyotiranjanpalsipu_db_user:e6DRD6YCPHbvecNQ@cluster0.yrrwtqv.mongodb.net/?appName=Cluster0";
    const dbName = process.env.DB_NAME || "Rehotra";

    await mongoose.connect(mongoURI, { dbName });
    console.log("Connected to MongoDB");

    const checkIns = await PgCheckIn.find({
      pgRoom: "6a2fa32312f21e182830dd38",
      status: "Active"
    }).populate("tenant", "fullName").lean();

    console.log("Active CheckIns for Room:");
    console.log(JSON.stringify(checkIns, null, 2));

    await mongoose.disconnect();
  } catch (error) {
    console.error(error);
  }
};

run();
