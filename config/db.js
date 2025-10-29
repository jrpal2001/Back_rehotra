import mongoose from 'mongoose';
import dotenv from 'dotenv';
import { seedAdmin } from '../utils/seedAdmin.js'; 

dotenv.config();

const connectDB = async () => {
  try {
    const mongoURI = process.env.MONGODB_URI || '';
    const dbName = process.env.DB_NAME || 'Rehotra';

    if (!mongoURI) {
      throw new Error('❌ MONGODB_URI is missing in .env file');
    }

    const conn = await mongoose.connect(mongoURI, { dbName });



    // ✅ Run the Admin seeder after successful connection
    await seedAdmin();


  } catch (error) {
    console.error('❌ MongoDB Connection Error:', error.message);
    process.exit(1);
  }
};

export default connectDB;
