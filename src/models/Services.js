import e from "express";
import mongoose from "mongoose";
const { Schema } = mongoose;

const serviceSchema = new Schema(
  {
    fullName: {
      type: String,
      required: true
    },
    phoneNumber: {
      type: String,
      required: true,
      unique: true,
      sparse: true,
      index: true
    },
    dateOfBirth: {
      type: Date,
      default: null
    },
    gender: {
      type: String,
      enum: ['Male', 'Female', 'Other'],
      default: null
    },
    religion: {
      type: String,
      enum: ['Hindu', 'Muslim', 'Christian', 'Sikh', 'Taoism/Shinto', 'Judaism', 'Buddhism', 'Other'],
      default: null
    },
    profileImage: {
      type: String,
      default: null
    },
    idProof: {
      type: String,
      default: null
    },
    addressProof: {
      type: String,
      default: null
    },
    pancaCard: {
      type: String,
      default: null
    },
    LicenseNumber: {
      type: String,
      required: optional,
    },
    LicenseNumberImage: {
      type: String,
      required: optional,
    },
    serviceProvided: {
      type: String,
      enum: [
        'Home Cleaning',
        'Deep Cleaning',
        'Plumbing',
        'Electrical',
        'Carpentry',
        'Painting',
        'Pest Control',
        'AC Installation & Repair',
        'Refrigerator Repair',
        'Washing Machine Repair',
        'Microwave Repair',
        'Appliance Repair',
        'Furniture Repair',
        'Glass Repair & Cleaning',
        'Floor Polishing',
        'Water Tank Cleaning',

        // 🌿 Outdoor & Utility
        'Gardening & Landscaping',
        'Pest Management',
        'Pool Cleaning',
        'Waterproofing',
        'Masonry Work',
        'Roof Maintenance',
        'Solar Panel Cleaning',
        'Drainage Maintenance',

        // 🧰 Technical & Infrastructure
        'CCTV Installation',
        'Security Systems',
        'Lift Maintenance',
        'Generator Service',
        'Internet & Wi-Fi Setup',
        'Networking',
        'Fire Safety Maintenance',
        'Inverter & Battery Service',

        // 🚗 Vehicle & Exterior
        'Vehicle Washing',
        'Parking Maintenance',
        'Gate Repair',
        'Signage Installation',

        // 🧑‍💼 Property & Other Services
        'Waste Collection',
        'Pest Disinfection',
        'Interior Designing',
        'Renovation & Remodeling',
        'Fabrication Work',
        'Civil Work',
        'Tile Work',
        'Glass Fitting',
        'Curtain & Blind Installation',
        'Lighting Installation',
        'Sound System Setup',
        'Event Maintenance',
        'Other'
      ],
      required: true
    },
    serviceType: {
      type: String,
      enum: ['Offline', 'Online'],
      required: true
    },
    serviceCharges: {
      type: {
      type: String,
      enum: ['per month', 'per day', 'per service', 'per hour'],
      required: true,
        },
    price: {
      type: Number,
      required: true,
        },
    },
    workingHours: {
        days: {
            type: [String],
            enum: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'],
            required: true
        },
        startTime: {
            type: String, // e.g. "09:00 AM"
            required: true
        },
        endTime: {
            type: String, // e.g. "06:00 PM"
            required: true
        }
    },
    // Service Provider location
    serviceAreaAvailability: {
      type: String,
      required: true
    },
    serviceRange: {
      type: Number,
      required: true
    },

  },
  {
    timestamps: true,
  }
);

const Service = mongoose.model("Service", serviceSchema);

export default Service;