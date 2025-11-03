import { asyncHandler } from "../../utils/asyncHandler.js";
import{ApiResponse}from"../../utils/ApiResponse.js";
import {ApiError} from"../../utils/ApiError.js";


const managerLogin = asyncHandler(async (req, res) => {
});
const managerProfile = asyncHandler(async (req, res) => {
});
const managerEditProfile = asyncHandler(async (req, res) => {
});
const managerDeleteProfile = asyncHandler(async (req, res) => {
});

export const managerAuthController = {
  managerLogin,
  managerProfile,
  managerEditProfile,
  managerDeleteProfile,
};