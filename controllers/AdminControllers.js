import Admin from '../models/Admin.js';
import { asyncHandler } from '../utils/asyncHandler.js'; 

// ✅ Admin Login Controller
const loginAdmin = asyncHandler(async (req, res) => {
  const { email, password } = req.body;

  // Validate input
  if (!email || !password) {
    res.status(400);
    throw new Error('Email and password are required');
  }

  // Check if admin exists
  const admin = await Admin.findOne({ email });
  if (!admin) {
    res.status(401);
    throw new Error('Invalid email or password');
  }

  // Compare passwords
  const isMatch = await admin.comparePassword(password);
  if (!isMatch) {
    res.status(401);
    throw new Error('Invalid email or password');
  }

  // Generate tokens
  const accessToken = admin.generateAccessToken();
  const refreshToken = admin.generateRefreshToken();

  // Save refresh token in DB
  admin.refreshToken = refreshToken;
  await admin.save();

  // Send success response
  res.status(200).json({
    message: 'Login successful',
    accessToken,
    refreshToken,
    admin: {
      id: admin._id,
      name: admin.name,
      email: admin.email,
      phone: admin.phone,
      userType: admin.userType,
    },
  });
});

export { loginAdmin };
