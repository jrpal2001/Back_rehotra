import axios from "axios";
import { ApiError } from "../utils/ApiError.js";

/**
 * Service to fetch address details using Indian PIN code.
 * @param {string} pincode 
 * @returns {Promise<object>}
 */
export const getAddressByPincode = async (pincode) => {
  try {
    const response = await axios.get(`https://api.postalpincode.in/pincode/${pincode}`, {
      timeout: 5000,
    });

    const result = response.data;

    if (!Array.isArray(result) || result.length === 0) {
      throw new ApiError(404, "No address found for the provided PIN code.");
    }

    const { Status, Message, PostOffice } = result[0];

    if (Status === "Error") {
      throw new ApiError(404, "No address found for the provided PIN code.");
    }

    if (Status !== "Success" || !PostOffice || !Array.isArray(PostOffice) || PostOffice.length === 0) {
      throw new ApiError(404, "No address found for the provided PIN code.");
    }

    // Extract state and district from the first PostOffice entry
    const state = PostOffice[0].State;
    const district = PostOffice[0].District;

    // Map areas
    const areas = PostOffice.map((po) => ({
      name: po.Name,
      block: po.Block && po.Block !== "No" ? po.Block : null,
      // branchType: po.BranchType || null,
    }));

    return {
      pincode,
      state,
      district,
      areas,
    };
  } catch (error) {
    if (error instanceof ApiError) {
      throw error;
    }
    console.error("❌ Error fetching pincode details from India Post:", error.message);
    throw new ApiError(
      error.response?.status || 500,
      "Failed to fetch address details from postal service. Please try again."
    );
  }
};
