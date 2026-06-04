import dotenv from 'dotenv';
import connectDB from './src/config/db.js';
import app from './src/app.js';
import { startRentCron } from './src/utils/cron/rentCron.js';
import { startAssignmentCrons } from './src/utils/cron/assignmentCron.js';
import { startLeaseMaintenanceCron } from './src/utils/cron/leaseMaintenanceCron.js';
import { startPgCron } from './src/utils/cron/pgCron.js';

dotenv.config();

const startServer = async () => {
  try {
    await connectDB();

    // ✅ 2. Start your cron job AFTER DB connection
    startRentCron(); 
    console.log("🕒 Rent cron initialized successfully.");

    // ✅ 3. Start assignment cron jobs (auto-unassign, condition updates)
    startAssignmentCrons();
    console.log("🕒 Assignment crons initialized successfully.");

    // ✅ 4. Start lease maintenance cron (periodic maintenance + late fees)
    startLeaseMaintenanceCron();
    console.log("🕒 Lease maintenance cron initialized successfully.");

    // ✅ 5. Start PG cycle billing cron
    startPgCron();
    console.log("🕒 PG cron initialized successfully.");

    const port = process.env.PORT || 5000;

    app.listen(port, '0.0.0.0', () => {
      console.log(
        `🚀 Rehotra Server running on http://0.0.0.0:${port} at ${new Date().toLocaleString('en-IN', {
          timeZone: 'Asia/Kolkata',
        })}`
      );
    });
  } catch (err) {
    console.error('❌ Server startup failed:', err);
    process.exit(1);
  }
};

startServer();
