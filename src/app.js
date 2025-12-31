import express from 'express';
import dotenv from 'dotenv';
import corsMiddleware from './utils/cors.js';     // ✅ CORS setup
import ApiError from './utils/ApiError.js';        // ✅ Custom error handler class
import apiRoutes from './routes/routes.js';         // ✅ Import main API router

// Load environment variables
dotenv.config();

// Initialize express app
const app = express();

// ✅ Apply middlewares
app.use(corsMiddleware); // Enable CORS
app.use(express.json({ limit: '50mb' })); // Parse JSON bodies
app.use(express.urlencoded({ extended: true, limit: '50mb' })); // Parse URL-encoded bodies

// ✅ Health check route
app.get('/test', (req, res) => {
  res.json({
    success: true,
    message: `${process.env.PORT}Rehotra Server is working!! 99`,
    timestamp: new Date().toISOString(),
  });
});

// ✅ Mount all versioned API routes
app.use('/rehotra/api', apiRoutes);
// ✅ Global error handling middleware
app.use((err, req, res, next) => {
  console.error('❌ Error:', err);

  if (err instanceof ApiError) {
    return res.status(err.statusCode).json(err.toJSON());
  }

  res.status(500).json({
    success: false,
    message: err.message || 'Internal Server Error',
    data: null,
  });
});

// ✅ Export app for server.js or testing
export default app;

