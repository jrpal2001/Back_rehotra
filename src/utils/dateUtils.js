import moment from "moment-timezone";

/**
 * 🗓️ Convert a stored UTC Date to a stable IST calendar date (moment)
 *
 * - Always returns a moment in "Asia/Kolkata" at start of that calendar day.
 * - We deliberately avoid any extra +1 day hacks; the Date in Mongo already
 *   represents the correct UTC instant, so converting to IST and taking
 *   year/month/day is enough.
 *
 * Usage examples:
 * - `const d = formatDateCorrectlyIST(rent.rentStartDate);`
 * - `d?.format("YYYY-MM-DD")`
 *
 * @param {Date | string | null} date
 * @returns {moment.Moment | null}
 */
export const formatDateCorrectlyIST = (date) => {
  if (!date) return null;

  // Interpret the stored UTC instant in IST timezone
  const istMoment = moment(date).tz("Asia/Kolkata");

  // Normalize to a pure calendar date in IST (no time component)
  return moment.tz(
    `${istMoment.year()}-${String(istMoment.month() + 1).padStart(2, "0")}-${String(
      istMoment.date()
    ).padStart(2, "0")}`,
    "YYYY-MM-DD",
    "Asia/Kolkata"
  );
};

