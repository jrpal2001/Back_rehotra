import dotenv from 'dotenv';
import connectDB from './src/config/db.js';
import app from './src/app.js';

dotenv.config();

const startServer = async () => {
  try {
    await connectDB();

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
