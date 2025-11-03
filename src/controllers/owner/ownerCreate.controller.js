import { asyncHandler } from "../../utils/asyncHandler.js";
import{ApiResponse}from"../../utils/ApiResponse.js";
import {ApiError} from"../../utils/ApiError.js";

const createManager = asyncHandler(async (req, res) => {
});
const createTenant = asyncHandler(async (req, res) => {
});


export const ownerCreateController = {
  createManager,
  createTenant,
};