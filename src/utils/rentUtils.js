import moment from "moment-timezone";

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

/**
 * 📅 Calculate Payment Deadline based on Payment Mode
 * 
 * PREPAID MODE:
 * - Deadline = rentEndDate (must pay within the rent period)
 * - Example: Rent Period 05-01 to 04-02, must pay by 04-02
 * 
 * POSTPAID MODE:
 * - Deadline = Next Period's rentEndDate (can pay within next month's cycle)
 * - Example: Rent Period 05-01 to 04-02, can pay by 04-03 (next period's end)
 * 
 * @param {Object} rent - Rent document with rentStartDate, rentEndDate
 * @param {string} paymentMode - "Prepaid" or "Postpaid"
 * @returns {Date} - The payment deadline
 */
export const calculatePaymentDeadline = (rent, paymentMode = "Postpaid") => {
  const rentEndDate = moment(rent.rentEndDate);

  if (paymentMode === "Prepaid") {
    // Prepaid: Must pay within the rent period (by rentEndDate)
    return rentEndDate.endOf("day").toDate();
  } else {
    // Postpaid: Can pay within the NEXT month's cycle
    // Next period ends 1 month after current rentEndDate
    const nextPeriodEnd = rentEndDate.clone().add(1, "month");
    return nextPeriodEnd.endOf("day").toDate();
  }
};

/**
 * 🔴 Check if payment was made LATE
 * 
 * @param {Object} rent - Rent document
 * @param {string} paymentMode - "Prepaid" or "Postpaid"
 * @returns {boolean|null} - true if late, false if on-time, null if no payment made
 */
export const isPaymentLate = (rent, paymentMode = "Postpaid") => {
  if (!rent.lastPaymentDate || !rent.rentDueDate) return null;

  // Use IST timezone to extract correct date (server may run in UTC)
  const payDateIST = moment(rent.lastPaymentDate).tz("Asia/Kolkata").startOf("day");
  const dueDateIST = moment(rent.rentDueDate).tz("Asia/Kolkata").startOf("day");

  return payDateIST.isAfter(dueDateIST);
};

/**
 * 🟢 Check if payment was made ON-TIME
 * 
 * @param {Object} rent - Rent document
 * @param {string} paymentMode - "Prepaid" or "Postpaid"
 * @returns {boolean} - true if on-time, false otherwise
 */
export const isPaymentOnTime = (rent, paymentMode = "Postpaid") => {
  if (!rent.lastPaymentDate || !rent.rentDueDate) return false;

  // Use IST timezone to extract correct date (server may run in UTC)
  const payDateIST = moment(rent.lastPaymentDate).tz("Asia/Kolkata").startOf("day");
  const dueDateIST = moment(rent.rentDueDate).tz("Asia/Kolkata").startOf("day");

  return payDateIST.isSameOrBefore(dueDateIST);
};

/**
 * 📊 Calculate days late (past deadline)
 * 
 * @param {Object} rent - Rent document
 * @param {string} paymentMode - "Prepaid" or "Postpaid"
 * @returns {number} - Days late (0 if on-time or no payment)
 */
export const calculateDaysLate = (rent, paymentMode = "Postpaid") => {
  if (!rent.lastPaymentDate || !rent.rentDueDate) return 0;

  const payDateIST = moment(rent.lastPaymentDate).tz("Asia/Kolkata").startOf("day");
  const dueDateIST = moment(rent.rentDueDate).tz("Asia/Kolkata").startOf("day");

  const diffDays = payDateIST.diff(dueDateIST, "days");
  return diffDays > 0 ? diffDays : 0;
};

/**
 * ⏰ Check if rent deadline has passed (for previous balance calculation)
 * 
 * @param {Object} rent - Rent document
 * @param {string} paymentMode - "Prepaid" or "Postpaid"
 * @returns {boolean} - true if deadline has passed
 */
export const isDeadlinePassed = (rent, paymentMode = "Postpaid") => {
  const deadline = calculatePaymentDeadline(rent, paymentMode);
  const now = new Date();

  return now > deadline;
};

