import { asyncHandler } from "../../utils/asyncHandler.js";
import{ApiResponse}from"../../utils/ApiResponse.js";
import {ApiError} from"../../utils/ApiError.js";


export const tenantLogin = asyncHandler(async (req, res) => {
});
export const tenantProfile = asyncHandler(async (req, res) => {
});
export const tenantEditProfile = asyncHandler(async (req, res) => {
});
export const managerDeleteProfile = asyncHandler(async (req, res) => {
});
export const tenantDeleteProfile = asyncHandler(async (req, res) => {
});

export const tenantAuthController = {
  tenantLogin,
  tenantProfile,
  tenantEditProfile,
  tenantDeleteProfile
};