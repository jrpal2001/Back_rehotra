// import axios from "axios";

// const API_URL = "https://api.exchangerate-api.com/v4/latest/";

// /**
//  * Convert currency using live exchange rate
//  * @param {Number} amount - amount to convert
//  * @param {String} from - base currency (e.g. INR)
//  * @param {String} to - target currency (e.g. USD)
//  */
// export const convertCurrency = async (amount, from = "INR", to = "USD") => {
//   try {
//     const { data } = await axios.get(`${API_URL}${from}`);

//     if (!data || !data.rates[to]) {
//       throw new Error("Invalid currency code or API response.");
//     }

//     const rate = data.rates[to];
//     const converted = amount * rate;

//     return {
//       from,
//       to,
//       rate,
//       originalAmount: amount,
//       convertedAmount: Number(converted.toFixed(2)),
//     };
//   } catch (err) {
//     console.error("❌ Currency conversion failed:", err.message);
//     throw err;
//   }
// };
