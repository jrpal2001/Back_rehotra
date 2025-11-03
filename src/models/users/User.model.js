// import e from "express";
// import mongoose from "mongoose";
// const { Schema } = mongoose;

// const userSchema = new Schema(


//     profileImage: {
//       type: String,
//       default: null
//     },
//     refreshToken: {
//       type: String,
//       default: null
//     },
//     isBlocked: {
//       type: Boolean,
//       default: false
//     },
//     address: {
//       type: String,
//       default: null
//     },
//     aadharCard: {
//       type: String,
//       default: null
//     },  
//     // ✅ Bank Details (for all users)
//     bankDetails: {
//         bankName: {
//           type: String,
//           required: false,
//           trim: true,
//         },
//         accountNumber: {
//           type: String,
//           required: false,
//           trim: true,
//         },
//         ifscCode: {
//           type: String,
//           required: false,
//           trim: true,
//           uppercase: true,
//         },
//         accountHolderName: {
//           type: String,
//           required: false,
//           trim: true,
//         },
//         upiId: {
//           type: String,
//           required: false,
//           trim: true,
//         },
//         signature: {
//           type: String, // store image URL (e.g., Cloudinary)
//           default: null,
//         },      
//     },

//     //owner specific fields

//     education: {
//       type: String,
//       default: null
//     },
//     occupation: {
//       type: String,
//       default: null
//     },
//     //manager specific fields
//     city: {
//       type: String,
//       default: null
//     },
//     state: {
//       type: String,
//       default: null
//     },
//     pinCode: {
//       type: String,
//       default: null
//     },
//     //tenant specific fields
//     workaddress: {
//       type: String,
//       default: null
//     },
//     tenantPhoto: {
//       type: String,
//       default: null
//     },
//     familyDetails: {
//       status: {
//         type: String,
//         enum: ['Single', 'Married', 'With Family'],
//         default: null,
//       },
//       members: [
//         {
//           name: {
//             type: String,
//             required: true,
//             trim: true,
//           },
//           relation: {
//             type: String,
//             enum: ['Spouse', 'Child', 'Parent', 'Sibling', 'Other'],
//             required: true,
//           },
//           phone: {
//             type: String,
//             required: false,
//             trim: true,
//           },
//           familyPhoto: {
//             type: String,
//             default: null,
//           },
//         },
//       ],
//     },

//   },
//       { timestamps: true }
// );


// export const User = mongoose.model("User", userSchema);

import mongoose from "mongoose";

const { Schema } = mongoose;

const userBaseOptions = {
  discriminatorKey: "role", // field that identifies the model type
  collection: "users", // all stored in one collection
  timestamps: true, // adds createdAt & updatedAt
};

// ✅ Base user schema (common fields)
const UserSchema = new Schema(
  {
    fullName: { type: String, required: true, trim: true },
    email: { type: String, required: false, unique: true, lowercase: true },
    phone: { type: String, trim: true },
    address: { type: String },
    isActive: { type: Boolean, default: true },
    religion: {
      type: String,
      enum: ['Hindu', 'Muslim', 'Christian', 'Sikh', 'Taoism/Shinto', 'Judaism', 'Buddhism', 'Other'],
      default: null
    },
    gender: {
      type: String,
      enum: ['Male', 'Female', 'Other'],
      default: null
    },
     dateOfBirth: {
      type: Date,
      default: null
    }, 

    // Identity Proofs
    idProof: { type: String, default: null },
    addressProof: { type: String, default: null },
    pancaCard: { type: String, default: null },
    aadharCard: { type: String, default: null },   


  // ✅ Bank Details (nested object)
  bankDetails: {
    bankName: { type: String, trim: true },
    accountNumber: { type: String, trim: true },
    ifscCode: { type: String, trim: true, uppercase: true },
    accountHolderName: { type: String, trim: true },
    upiId: { type: String, trim: true },
    signature: { type: String, default: null },
  },
  },
  userBaseOptions
);

// Base model
export const User = mongoose.model("User", UserSchema);
