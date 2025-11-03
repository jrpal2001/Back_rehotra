import mongoose from 'mongoose';
import dotenv from 'dotenv';
import { seedAdmin } from '../seed/adminSeed.js'; 

dotenv.config();

const connectDB = async () => {
  try {
     let mongoURI = process.env.MONGODB_URI_TEST || '';
    if(process.env.production === 'prod'){
      mongoURI = process.env.MONGODB_URI || '';
      // console.log("prod");
    }
   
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
