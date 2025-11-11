import moment from "moment";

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
