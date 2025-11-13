// import { convertCurrency } from "../utils/currency.js";
// import ApiResponse from "../utils/ApiResponse.js";
// import { asyncHandler } from "../utils/asyncHandler.js";

// export const currencyController = {
//   convert: asyncHandler(async (req, res) => {
//     const { amount, from, to } = req.body;

//     if (!amount || !from || !to) {
//       return res
//         .status(400)
//         .json(ApiResponse.error("amount, from, to are required"));
//     }

//     const result = await convertCurrency(Number(amount), from, to);

//     return res.status(200).json(ApiResponse.success(result, "Converted successfully"));
//   }),
// };
