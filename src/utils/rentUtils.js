import moment from "moment";

/**
 * 💰 Calculate rent increase based on tenant conditions
 */
export const calculateRentIncrease = (tenant) => {
  const { rentAmount, conditions } = tenant;
  const { rentIncreaseType, rentIncreaseValue } = conditions;

  if (!rentIncreaseValue || rentIncreaseValue <= 0) return rentAmount;

  if (rentIncreaseType === "Percent") {
    const increase = rentAmount * (rentIncreaseValue / 100);
    return Math.round(rentAmount + increase);
  } else if (rentIncreaseType === "Flat") {
    return rentAmount + rentIncreaseValue;
  }

  return rentAmount;
};

/**
 * 📅 Calculate Rent Due Date based on Payment Mode
 * 
 * PREPAID MODE:
 * - Tenant pays BEFORE the rent period starts
 * - rentDueDate = rentStartDate (pay on the start date or before)
 * - Example: If rentStartDate is Jan 5, rent is due on Jan 5
 * 
 * POSTPAID MODE:
 * - Tenant pays AFTER living in the flat for the month
 * - rentDueDate = rentStartDate + 1 month (pay at the start of next period)
 * - Example: If rentStartDate is Jan 5, rent is due on Feb 5
 * 
 * @param {Date} rentStartDate - Start date of the rent period
 * @param {string} paymentMode - "Prepaid" or "Postpaid"
 * @returns {Date} - The rent due date
 */
export const calculateRentDueDate = (rentStartDate, paymentMode = "Postpaid") => {
  const startMoment = moment(rentStartDate);

  if (paymentMode === "Prepaid") {
    // For Prepaid: Rent is due on the start date (pay in advance before living)
    return startMoment.toDate();
  } else {
    // For Postpaid: Rent is due at the start of next period (pay after living)
    return startMoment.clone().add(1, "month").toDate();
  }
};

/**
 * 📆 Generate rent period details
 * 
 * @param {Object} tenant - Tenant document with conditions
 * @param {Date} baseDate - Base date to calculate from (default: today)
 * @returns {Object} - { rentStartDate, rentEndDate, rentDueDate, month, year }
 */
export const generateRentPeriod = (tenant, baseDate = new Date()) => {
  const paymentMode = tenant?.conditions?.paymentMode || "Postpaid";
  const m = moment(baseDate);

  // Calculate rent period start based on payment mode
  let rentStartDate;
  if (paymentMode === "Prepaid") {
    // For Prepaid: Rent period starts from next month
    rentStartDate = m.clone().add(1, "month").startOf("month");
  } else {
    // For Postpaid: Rent period starts from current month
    rentStartDate = m.clone().startOf("month");
  }

  const rentEndDate = rentStartDate.clone().endOf("month");
  const rentDueDate = calculateRentDueDate(rentStartDate.toDate(), paymentMode);

  return {
    rentStartDate: rentStartDate.toDate(),
    rentEndDate: rentEndDate.toDate(),
    rentDueDate,
    month: rentStartDate.format("MMMM"),
    year: rentStartDate.year(),
  };
};

