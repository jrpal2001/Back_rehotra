import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';

import ApiError from './utils/ApiError.js';

dotenv.config();

const app = express();

app.use(
  cors({
    origin: (origin, callback) => {
      const allowedOrigins = process.env.CORS_ORIGIN?.split(',').map(o => o.trim()) || [
        'http://localhost:3000',
        'http://localhost:5173',
      ];
      if (!origin || allowedOrigins.includes(origin)) {
        callback(null, true);
      } else {
        callback(new Error('Not allowed by CORS'));
      }
    },
    credentials: true,
  })
);

app.use(express.json({ limit: '16kb' }));
app.use(express.urlencoded({ extended: true, limit: '16kb' }));


app.get('/test', (req, res) => {
  res.json({
    success: true,
    message: 'Rehotra Server is working! 🚀',
    timestamp: new Date().toISOString(),
  });
});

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

export default app;
