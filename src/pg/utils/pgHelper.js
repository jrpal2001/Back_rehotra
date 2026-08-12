import moment from "moment-timezone";

/**
 * Calculates the start, end, and due date for a PG billing cycle based on the tenant's check-in date
 * and a target date. Clamps check-in day to the last day of target month if check-in day > days in month.
 *
 * @param {Date|string} checkInDate - The date the tenant checked in
 * @param {Date|string} targetDate - The base date for the month we are generating billing for
 * @returns {object} - { rentStartDate, rentEndDate, dueDate, month, year }
 */
export const calculateRentPeriod = (checkInDate, targetDate = new Date(), rentDueDay = null) => {
  const tz = "Asia/Kolkata";
  const checkIn = moment(checkInDate).tz(tz);
  const target = moment(targetDate).tz(tz);

  const checkInDay = checkIn.date();

  // Set the day of the target month to the check-in day
  let rentStart = moment(target).tz(tz).date(checkInDay);

  // Clamp the day if it exceeds the number of days in the target month (e.g. 31st of month, but February only has 28 days)
  const daysInTargetMonth = target.daysInMonth();
  if (checkInDay > daysInTargetMonth) {
    rentStart = moment(target).tz(tz).date(daysInTargetMonth);
  }

  // Ensure start of day
  rentStart.startOf("day");

  // End date is start date + 1 month - 1 day (end of day)
  const rentEnd = moment(rentStart).tz(tz).add(1, "month").subtract(1, "day").endOf("day");

  // Determine due date: use rentDueDay if provided, else default to checkInDay
  const dueDayToUse = (rentDueDay !== null && rentDueDay !== undefined && rentDueDay > 0)
    ? rentDueDay
    : checkInDay;

  let dueDate = moment(rentStart).tz(tz).date(dueDayToUse);
  if (dueDayToUse > daysInTargetMonth) {
    dueDate = moment(rentStart).tz(tz).date(daysInTargetMonth);
  }
  dueDate.startOf("day");

  return {
    rentStartDate: rentStart.toDate(),
    rentEndDate: rentEnd.toDate(),
    dueDate: dueDate.toDate(),
    month: rentStart.format("MMMM"),
    year: rentStart.year()
  };
};

/**
 * Calculates pro-rated rent amount for a fractional cycle of stay
 *
 * @param {number} monthlyRent - Full cycle rent amount
 * @param {number} totalDays - Total days in the cycle
 * @param {number} occupiedDays - Number of days the bed was occupied
 * @returns {number} - The pro-rated rent amount rounded to nearest integer
 */
export const calculateProRatedRent = (monthlyRent, totalDays, occupiedDays) => {
  if (totalDays <= 0 || occupiedDays <= 0) return 0;
  if (occupiedDays >= totalDays) return monthlyRent;
  return Math.round((monthlyRent / totalDays) * occupiedDays);
};

/**
 * Calculates number of days between two dates inclusive of start day
 *
 * @param {Date|string} start - Start date
 * @param {Date|string} end - End date
 * @returns {number} - Total days
 */
export const getDaysCountInclusive = (start, end) => {
  const tz = "Asia/Kolkata";
  const startDate = moment(start).tz(tz).startOf("day");
  const endDate = moment(end).tz(tz).startOf("day");
  
  if (endDate.isBefore(startDate)) return 0;
  
  return endDate.diff(startDate, "days") + 1;
};

export const cleanMealConfig = (mealConfig) => {
  if (!mealConfig) return null;
  const config = mealConfig.toObject ? mealConfig.toObject() : JSON.parse(JSON.stringify(mealConfig));
  for (const key of ["breakfast", "lunch", "snacks", "dinner"]) {
    if (config[key] && config[key].enabled === false) {
      delete config[key];
    }
  }
  return config;
};

export default {
  calculateRentPeriod,
  calculateProRatedRent,
  getDaysCountInclusive,
  cleanMealConfig
};
