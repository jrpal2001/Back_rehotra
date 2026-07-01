import mongoose from "mongoose";
import dotenv from "dotenv";
import PgBill from "./src/pg/model/PgBill.model.js";

dotenv.config();

const run = async () => {
  try {
    const mongoURI = process.env.MONGODB_URI_TEST || "mongodb+srv://jyotiranjanpalsipu_db_user:e6DRD6YCPHbvecNQ@cluster0.yrrwtqv.mongodb.net/?appName=Cluster0";
    const dbName = process.env.DB_NAME || "Rehotra";

    await mongoose.connect(mongoURI, { dbName });
    console.log("Connected to MongoDB");

    const bills = await PgBill.find({
      pgRoom: "6a2fa32312f21e182830dd38",
      month: "June",
      year: 2026
    }).populate("tenant", "fullName").lean();

    console.log("June 2026 Bills for Room:");
    console.log(JSON.stringify(bills, null, 2));

    await mongoose.disconnect();
  } catch (error) {
    console.error(error);
  }
};

run();
