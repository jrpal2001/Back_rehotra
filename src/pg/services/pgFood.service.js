import pgRepository from "../repository/pg.repository.js";
import moment from "moment-timezone";
import { cleanMealConfig } from "../utils/pgHelper.js";


/**
 * Update daily meal opt-out status for a tenant with previous-day 8:00 PM cutoff validation
 *
 * @param {string} tenantId - Tenant ID
 * @param {Date|string} date - Date of the meal
 * @param {string} mealType - "breakfast", "lunch", "snacks", or "dinner"
 * @param {boolean} optOut - True to opt-out (set meal flag to false), false to opt-in (set to true)
 * @returns {Promise<object>} - Updated attendance record
 */
const updateMealOptOut = async (tenantId, date, mealType, optOut, foodChoice) => {
  const tz = "Asia/Kolkata";
  const now = moment().tz(tz);
  const mealDate = moment(date).tz(tz).startOf("day");
  const tomorrow = moment().tz(tz).add(1, "day").startOf("day");

  // Validate cutoff logic
  if (mealDate.isSame(tomorrow, "day")) {
    // Cutoff time: 20:00 (8:00 PM) today
    if (now.hour() >= 20) {
      throw new Error("Opt-out cutoff time (8:00 PM today) has passed for tomorrow's meals");
    }
  } else if (mealDate.isBefore(tomorrow, "day")) {
    throw new Error("Cannot modify attendance or opt-outs for past or current day meals");
  }

  // Get active check-in to identify building
  const checkIn = await pgRepository.findActiveCheckInByTenant(tenantId);
  if (!checkIn) throw new Error("Tenant does not have an active PG tenancy");

  // Find or create daily attendance
  let attendance = await pgRepository.findAttendanceByTenantAndDate(tenantId, mealDate.toDate());
  if (!attendance) {
    attendance = await pgRepository.createAttendance({
      tenant: tenantId,
      pgBuilding: checkIn.pgBuilding._id,
      date: mealDate.toDate(),
      status: "Present",
      meals: { breakfast: true, lunch: true, snacks: true, dinner: true },
      optOutSubmitted: false
    });
  }

  // Set the specific meal opt-out flag or choice
  if (optOut) {
    attendance.meals[mealType] = false;
  } else {
    attendance.meals[mealType] = foodChoice || true;
  }
  attendance.optOutSubmitted = true;
  attendance.markModified("meals");

  return pgRepository.saveDoc(attendance);
};

/**
 * Calculate total meal portions required for a specific building and date
 *
 * @param {string} buildingId - PG Building ID
 * @param {Date|string} date - Date to fetch prep count for
 * @param {Array} [activeCheckIns] - Pre-fetched active check-ins list (optional, for optimization)
 * @returns {Promise<object>} - Portion count for each meal type
 */
const calculateMealCounts = async (buildingId, date, activeCheckIns) => {
  const normalizedDate = moment(date).tz("Asia/Kolkata").startOf("day").toDate();

  // Find all attendance records logged for the building on that day
  const attendances = await pgRepository.findAttendanceByBuildingAndDate(buildingId, normalizedDate);
  const attendanceMap = new Map(attendances.map(a => [a.tenant.toString(), a]));

  // Find all active check-ins in this building
  const checkIns = activeCheckIns || await pgRepository.findActiveCheckInsInBuilding(buildingId);

  // Retrieve the menu items for this date to check for OFF meals
  const override = await pgRepository.findMenuScheduleByBuildingAndDate(buildingId, normalizedDate);
  let dayMenu = {};
  if (override) {
    dayMenu = {
      breakfast: override.breakfast,
      lunch: override.lunch,
      snacks: override.snacks,
      dinner: override.dinner
    };
  } else {
    const dayOfWeek = moment(normalizedDate).tz("Asia/Kolkata").format("dddd");
    const template = await pgRepository.findMenuTemplateByBuilding(buildingId);
    if (template && template.menuItems) {
      template.menuItems.forEach((item) => {
        const isMatch = Array.isArray(item.dayOfWeek) 
          ? item.dayOfWeek.includes(dayOfWeek) 
          : item.dayOfWeek === dayOfWeek;
        if (isMatch) {
          dayMenu[item.mealType.toLowerCase()] = item.menuItem;
        }
      });
    }
  }

  // Helper to determine tenant's default choice from User preference
  const getTenantDefaultChoice = (tenant) => {
    if (!tenant || !tenant.foodPreference) return "Veg";
    const pref = tenant.foodPreference;
    if (pref === "Non-Vegetarian") return "Non-Veg";
    return "Veg"; // Vegetarian, Vegan, No Preference
  };

  // Helper to calculate statistics for a specific meal type
  const calculateMealStats = (mealType) => {
    const stats = { eating: 0, skipping: 0, veg: 0, nonVeg: 0 };

    // Force zero portions if meal is OFF or empty
    const menuItem = dayMenu[mealType.toLowerCase()] || "";
    if (menuItem.toUpperCase() === "OFF" || menuItem.toUpperCase() === "CLOSED" || menuItem.trim() === "") {
      stats.skipping = checkIns.length;
      return stats;
    }

    checkIns.forEach((checkIn) => {
      const defaultChoice = getTenantDefaultChoice(checkIn.tenant);
      const att = attendanceMap.get(checkIn.tenant._id.toString());

      if (att) {
        const mealVal = att.meals[mealType];
        // Skip condition: if status is Absent, or meal is explicitly false / "Skip"
        if (att.status === "Absent" || mealVal === false || mealVal === "Skip" || mealVal === "None") {
          stats.skipping++;
        } else if (mealVal === "Veg") {
          stats.eating++;
          stats.veg++;
        } else if (mealVal === "Non-Veg") {
          stats.eating++;
          stats.nonVeg++;
        } else {
          // mealVal is true (standard eating)
          stats.eating++;
          if (defaultChoice === "Non-Veg") {
            stats.nonVeg++;
          } else {
            stats.veg++;
          }
        }
      } else {
        // No daily attendance submitted -> Default to eating
        stats.eating++;
        if (defaultChoice === "Non-Veg") {
          stats.nonVeg++;
        } else {
          stats.veg++;
        }
      }
    });

    return stats;
  };

  return {
    date: moment(date).tz("Asia/Kolkata").format("YYYY-MM-DD"),
    totalStaying: checkIns.length,
    breakfast: calculateMealStats("breakfast"),
    lunch: calculateMealStats("lunch"),
    snacks: calculateMealStats("snacks"),
    dinner: calculateMealStats("dinner")
  };
};

/**
 * Saves a menu override for a specific date
 *
 * @param {object} overrideData
 * @param {string} overrideData.pgBuilding
 * @param {Date|string} overrideData.date
 * @param {string} [overrideData.breakfast]
 * @param {string} [overrideData.lunch]
 * @param {string} [overrideData.snacks]
 * @param {string} [overrideData.dinner]
 * @returns {Promise<object>} The saved override document
 */
const saveMenuOverride = async (overrideData) => {
  let { pgBuilding, date, breakfast, lunch, snacks, dinner, fullDayOff } = overrideData;
  if (fullDayOff === true) {
    breakfast = "OFF";
    lunch = "OFF";
    snacks = "OFF";
    dinner = "OFF";
  }
  const tz = "Asia/Kolkata";
  const startOfDay = moment(date).tz(tz).startOf("day").toDate();
  const dayOfWeek = moment(date).tz(tz).format("dddd");

  // Fetch template to use as fallback for unspecified meals in a new override
  const template = await pgRepository.findMenuTemplateByBuilding(pgBuilding);
  const templateMap = {};
  if (template && template.menuItems) {
    template.menuItems.forEach((item) => {
      if (Array.isArray(item.dayOfWeek)) {
        item.dayOfWeek.forEach((d) => {
          if (!templateMap[d]) templateMap[d] = {};
          templateMap[d][item.mealType] = item.menuItem;
        });
      } else if (item.dayOfWeek) {
        if (!templateMap[item.dayOfWeek]) templateMap[item.dayOfWeek] = {};
        templateMap[item.dayOfWeek][item.mealType] = item.menuItem;
      }
    });
  }
  const dayMenu = templateMap[dayOfWeek] || {};

  const getMealValue = (mealName, inputVal) => {
    if (inputVal && inputVal.toUpperCase() === "TEMPLATE") {
      const templateKey = mealName.charAt(0).toUpperCase() + mealName.slice(1).toLowerCase();
      return dayMenu[templateKey] || "";
    }
    return inputVal;
  };

  let override = await pgRepository.findMenuScheduleByBuildingAndDate(pgBuilding, startOfDay);
  if (override) {
    if (breakfast !== undefined) override.breakfast = getMealValue("breakfast", breakfast);
    if (lunch !== undefined) override.lunch = getMealValue("lunch", lunch);
    if (snacks !== undefined) override.snacks = getMealValue("snacks", snacks);
    if (dinner !== undefined) override.dinner = getMealValue("dinner", dinner);
    override.isOverride = true;
    return pgRepository.saveDoc(override);
  } else {
    return pgRepository.createMenuSchedule({
      pgBuilding,
      date: startOfDay,
      dayOfWeek,
      breakfast: breakfast !== undefined ? getMealValue("breakfast", breakfast) : (dayMenu["Breakfast"] || ""),
      lunch: lunch !== undefined ? getMealValue("lunch", lunch) : (dayMenu["Lunch"] || ""),
      snacks: snacks !== undefined ? getMealValue("snacks", snacks) : (dayMenu["Snacks"] || ""),
      dinner: dinner !== undefined ? getMealValue("dinner", dinner) : (dayMenu["Dinner"] || ""),
      isOverride: true
    });
  }
};

/**
 * Retrieve menu schedule dynamically with flexible filtering by date, range, day of week, and meal type.
 *
 * @param {object} params
 * @param {string} params.buildingId
 * @param {string} [params.startDate]
 * @param {string} [params.endDate]
 * @param {string} [params.date]
 * @param {string} [params.day]
 * @param {string} [params.mealType]
 * @returns {Promise<Array>}
 */
const getMenuSchedule = async ({ buildingId, startDate, endDate, date, day, mealType, page }) => {
  let finalStartDate;
  let finalEndDate;

  if (date) {
    finalStartDate = moment(date).tz("Asia/Kolkata").startOf("day").toDate();
    finalEndDate = moment(date).tz("Asia/Kolkata").endOf("day").toDate();
  } else if (page !== undefined) {
    const pageNum = parseInt(page, 10) || 0;
    finalStartDate = moment().tz("Asia/Kolkata").startOf("day").add(pageNum * 7, "days").toDate();
    finalEndDate = moment(finalStartDate).tz("Asia/Kolkata").add(6, "days").endOf("day").toDate();
  } else if (startDate || endDate) {
    if (startDate && endDate) {
      finalStartDate = moment(startDate).tz("Asia/Kolkata").startOf("day").toDate();
      finalEndDate = moment(endDate).tz("Asia/Kolkata").endOf("day").toDate();
    } else if (startDate) {
      finalStartDate = moment(startDate).tz("Asia/Kolkata").startOf("day").toDate();
      finalEndDate = moment(finalStartDate).tz("Asia/Kolkata").add(6, "days").endOf("day").toDate();
    } else {
      finalEndDate = moment(endDate).tz("Asia/Kolkata").endOf("day").toDate();
      finalStartDate = moment(finalEndDate).tz("Asia/Kolkata").subtract(6, "days").startOf("day").toDate();
    }
  } else {
    finalStartDate = moment().tz("Asia/Kolkata").startOf("day").toDate();
    finalEndDate = moment(finalStartDate).tz("Asia/Kolkata").add(6, "days").endOf("day").toDate();
  }

  // Fetch overrides in range
  const overrides = await pgRepository.findMenuSchedules({
    buildingId,
    startDate: finalStartDate,
    endDate: finalEndDate
  });

  const overrideMap = new Map();
  overrides.forEach((o) => {
    const dateKey = moment(o.date).tz("Asia/Kolkata").format("YYYY-MM-DD");
    overrideMap.set(dateKey, o);
  });

  // Fetch Building for mealConfig timings
  const building = await pgRepository.findBuildingById(buildingId);
  const mealConfig = building ? building.mealConfig : null;

  // Fetch Template
  const template = await pgRepository.findMenuTemplateByBuilding(buildingId);
  const templateMap = {};
  if (template && template.menuItems) {
    template.menuItems.forEach((item) => {
      if (Array.isArray(item.dayOfWeek)) {
        item.dayOfWeek.forEach((d) => {
          if (!templateMap[d]) templateMap[d] = {};
          templateMap[d][item.mealType] = item.menuItem;
        });
      } else if (item.dayOfWeek) {
        if (!templateMap[item.dayOfWeek]) templateMap[item.dayOfWeek] = {};
        templateMap[item.dayOfWeek][item.mealType] = item.menuItem;
      }
    });
  }

  const getMealInfo = (mealName, menuItem) => {
    const configKey = mealName.toLowerCase();
    const config = mealConfig && mealConfig[configKey] ? mealConfig[configKey] : {};
    const item = menuItem || "";
    const isOff = item.toUpperCase() === "OFF" || item.toUpperCase() === "CLOSED" || item.trim() === "";
    return {
      menuItem: item,
      isOff,
      enabled: config.enabled !== undefined ? config.enabled : true,
      startTime: config.startTime || "",
      endTime: config.endTime || ""
    };
  };

  // Fetch active check-ins once for the building
  const activeCheckIns = await pgRepository.findActiveCheckInsInBuilding(buildingId);

  const schedules = [];
  let currentDay = moment(finalStartDate).tz("Asia/Kolkata").startOf("day");
  const lastDay = moment(finalEndDate).tz("Asia/Kolkata").endOf("day");

  while (currentDay.isSameOrBefore(lastDay)) {
    const dateStr = currentDay.format("YYYY-MM-DD");
    const dayOfWeekStr = currentDay.format("dddd");

    // Calculate portions count for this date using pre-fetched check-ins
    const portionCounts = await calculateMealCounts(buildingId, currentDay.toDate(), activeCheckIns);

    if (overrideMap.has(dateStr)) {
      const o = overrideMap.get(dateStr).toObject();
      const br = getMealInfo("breakfast", o.breakfast);
      const lu = getMealInfo("lunch", o.lunch);
      const sn = getMealInfo("snacks", o.snacks);
      const di = getMealInfo("dinner", o.dinner);

      const enabledMeals = [];
      if (br.enabled) enabledMeals.push(br);
      if (lu.enabled) enabledMeals.push(lu);
      if (sn.enabled) enabledMeals.push(sn);
      if (di.enabled) enabledMeals.push(di);

      const fullDayOff = enabledMeals.length > 0 && enabledMeals.every(m => m.isOff);

      const finalPortions = {
        date: portionCounts.date,
        totalStaying: portionCounts.totalStaying
      };
      if (br.enabled) finalPortions.breakfast = portionCounts.breakfast;
      if (lu.enabled) finalPortions.lunch = portionCounts.lunch;
      if (sn.enabled) finalPortions.snacks = portionCounts.snacks;
      if (di.enabled) finalPortions.dinner = portionCounts.dinner;

      const scheduleObj = {
        _id: o._id,
        pgBuilding: o.pgBuilding,
        date: dateStr, // Local IST Date String
        dayOfWeek: o.dayOfWeek,
        fullDayOff,
        isOverride: o.isOverride,
        foodPortions: finalPortions
      };
      if (br.enabled) scheduleObj.breakfast = br;
      if (lu.enabled) scheduleObj.lunch = lu;
      if (sn.enabled) scheduleObj.snacks = sn;
      if (di.enabled) scheduleObj.dinner = di;

      schedules.push(scheduleObj);
    } else {
      const dayMenu = templateMap[dayOfWeekStr] || {};
      const br = getMealInfo("breakfast", dayMenu["Breakfast"]);
      const lu = getMealInfo("lunch", dayMenu["Lunch"]);
      const sn = getMealInfo("snacks", dayMenu["Snacks"]);
      const di = getMealInfo("dinner", dayMenu["Dinner"]);

      const enabledMeals = [];
      if (br.enabled) enabledMeals.push(br);
      if (lu.enabled) enabledMeals.push(lu);
      if (sn.enabled) enabledMeals.push(sn);
      if (di.enabled) enabledMeals.push(di);

      const fullDayOff = enabledMeals.length > 0 && enabledMeals.every(m => m.isOff);

      const finalPortions = {
        date: portionCounts.date,
        totalStaying: portionCounts.totalStaying
      };
      if (br.enabled) finalPortions.breakfast = portionCounts.breakfast;
      if (lu.enabled) finalPortions.lunch = portionCounts.lunch;
      if (sn.enabled) finalPortions.snacks = portionCounts.snacks;
      if (di.enabled) finalPortions.dinner = portionCounts.dinner;

      const scheduleObj = {
        _id: null,
        pgBuilding: buildingId,
        date: dateStr, // Local IST Date String
        dayOfWeek: dayOfWeekStr,
        fullDayOff,
        isOverride: false,
        foodPortions: finalPortions
      };
      if (br.enabled) scheduleObj.breakfast = br;
      if (lu.enabled) scheduleObj.lunch = lu;
      if (sn.enabled) scheduleObj.snacks = sn;
      if (di.enabled) scheduleObj.dinner = di;

      schedules.push(scheduleObj);
    }
    currentDay.add(1, "day");
  }

  let filteredSchedules = schedules;
  if (day) {
    const capitalizedDay = day.charAt(0).toUpperCase() + day.slice(1).toLowerCase();
    filteredSchedules = filteredSchedules.filter(s => s.dayOfWeek === capitalizedDay);
  }

  if (mealType) {
    const validMealTypes = ["breakfast", "lunch", "snacks", "dinner"];
    const normalizedMeal = mealType.toLowerCase();
    if (!validMealTypes.includes(normalizedMeal)) {
      throw new Error("Invalid mealType. Must be one of Breakfast, Lunch, Snacks, or Dinner.");
    }

    return filteredSchedules.map(s => ({
      _id: s._id || null,
      pgBuilding: s.pgBuilding,
      date: s.date,
      dayOfWeek: s.dayOfWeek,
      mealType: mealType.charAt(0).toUpperCase() + mealType.slice(1).toLowerCase(),
      menuItem: s[normalizedMeal].menuItem,
      isOff: s[normalizedMeal].isOff,
      enabled: s[normalizedMeal].enabled,
      startTime: s[normalizedMeal].startTime,
      endTime: s[normalizedMeal].endTime,
      isOverride: s.isOverride,
      foodPortions: s.foodPortions ? s.foodPortions[normalizedMeal] : null,
      totalStaying: s.foodPortions ? s.foodPortions.totalStaying : 0
    }));
  }

  return filteredSchedules;
};

const getMenuTemplate = async (buildingId) => {
  return pgRepository.findMenuTemplateByBuilding(buildingId);
};

/**
 * Patch master food menu template (add, update, delete items or configurations)
 *
 * @param {object} params
 * @param {string} params.buildingId
 * @param {object} params.body
 * @param {object} params.user
 * @param {string} params.userType
 * @returns {Promise<object>}
 */
const patchMenuTemplate = async ({ buildingId, body, user, userType }) => {
  const { menuItemId, dayOfWeek, mealType, menuItem, deleteMenuItemIds, addMenuItems, menuItems, mealConfig } = body;

  let template = await pgRepository.findMenuTemplateByBuilding(buildingId);
  if (!template) {
    const err = new Error("Menu template not found for this building.");
    err.statusCode = 404;
    throw err;
  }

  const building = await pgRepository.findBuildingById(buildingId);
  if (!building) {
    const err = new Error("Associated building not found.");
    err.statusCode = 404;
    throw err;
  }

  const isOwner = userType === "owner" && building.owner.toString() === user._id.toString();
  const isManager = userType === "manager" && building.manager && building.manager.toString() === user._id.toString();
  if (userType !== "admin" && !isOwner && !isManager) {
    const err = new Error("Access Denied. You do not own/manage this building.");
    err.statusCode = 403;
    throw err;
  }

  let updated = false;

  // 1. Delete menu items
  if (deleteMenuItemIds && deleteMenuItemIds.length > 0) {
    template.menuItems = template.menuItems.filter(
      (item) => !deleteMenuItemIds.includes(item._id.toString())
    );
    template.markModified("menuItems");
    updated = true;
  }

  // 2. Add menu items
  if (addMenuItems && addMenuItems.length > 0) {
    addMenuItems.forEach((item) => {
      template.menuItems.push({
        dayOfWeek: item.dayOfWeek,
        mealType: item.mealType,
        menuItem: item.menuItem
      });
    });
    template.markModified("menuItems");
    updated = true;
  }

  // 3. Update single menu item
  if (menuItemId) {
    const item = template.menuItems.id(menuItemId);
    if (!item) {
      const err = new Error("Menu item not found in the template.");
      err.statusCode = 404;
      throw err;
    }

    if (dayOfWeek !== undefined) item.dayOfWeek = dayOfWeek;
    if (mealType !== undefined) item.mealType = mealType;
    if (menuItem !== undefined) item.menuItem = menuItem;

    template.markModified("menuItems");
    updated = true;
  }

  // 4. Overwrite entire menuItems if no specific add/delete/single-update params were passed
  if (!menuItemId && (!deleteMenuItemIds || deleteMenuItemIds.length === 0) && (!addMenuItems || addMenuItems.length === 0)) {
    if (menuItems !== undefined) {
      template.menuItems = menuItems;
      template.markModified("menuItems");
      updated = true;
    }
  }

  if (updated) {
    await pgRepository.saveDoc(template);
  }

  if (mealConfig) {
    if (!building.mealConfig) {
      building.mealConfig = {};
    }
    for (const key of ["breakfast", "lunch", "snacks", "dinner"]) {
      if (mealConfig[key] !== undefined) {
        if (!building.mealConfig[key]) {
          building.mealConfig[key] = { enabled: true, startTime: "08:00", endTime: "10:00" };
        }
        if (mealConfig[key].enabled !== undefined) {
          building.mealConfig[key].enabled = mealConfig[key].enabled;
        }
        if (mealConfig[key].startTime !== undefined) {
          building.mealConfig[key].startTime = mealConfig[key].startTime;
        }
        if (mealConfig[key].endTime !== undefined) {
          building.mealConfig[key].endTime = mealConfig[key].endTime;
        }
      }
    }
    building.markModified("mealConfig");
    await pgRepository.saveDoc(building);
  }

  return {
    ...template.toObject(),
    mealConfig: cleanMealConfig(building.mealConfig)
  };
};

export const pgFoodService = {
  updateMealOptOut,
  calculateMealCounts,
  getMenuSchedule,
  getMenuTemplate,
  saveMenuOverride,
  patchMenuTemplate
};

export default pgFoodService;
