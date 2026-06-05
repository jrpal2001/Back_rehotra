import pgRepository from "../repository/pg.repository.js";
import { calculateRentPeriod, getDaysCountInclusive } from "../utils/pgHelper.js";
import PgBill from "../model/PgBill.model.js";
import PgExpense from "../model/PgExpense.model.js";
import PgLeaveRequest from "../model/PgLeaveRequest.model.js";
import moment from "moment-timezone";

/**
 * Automates bill generation for all active check-ins whose billing cycles are starting soon (in 3-5 days)
 * Runs daily via cron.
 *
 * @returns {Promise<object>} - Array of generated bills details
 */
const generateCycleBills = async () => {
  const tz = "Asia/Kolkata";
  const today = moment().tz(tz).startOf("day");

  // 1️⃣ Find all active check-ins
  const activeCheckIns = await pgRepository.findActiveCheckInsInBuilding(); // Fetches all active check-ins in database if no building is passed
  const generatedBills = [];

  for (const checkIn of activeCheckIns) {
    try {
      // 2️⃣ Find the latest bill generated for this check-in
      const bills = await pgRepository.findBillsByCheckIn(checkIn._id);
      if (bills.length === 0) {
        // Should not happen as confirmCheckIn creates the first bill, but fallback just in case
        continue;
      }

      const latestBill = bills[0]; // Ordered by rentStartDate desc
      const nextCycleStart = moment(latestBill.rentEndDate).tz(tz).add(1, "second").startOf("day");

      // 3️⃣ Verify if today is between 3 to 5 days before the next cycle start date
      const daysRemaining = nextCycleStart.diff(today, "days");
      
      if (daysRemaining <= 5 && daysRemaining >= 0) {
        // Check if we have already generated a bill for this next cycle to avoid duplicates
        const alreadyExists = await PgBill.findOne({
          pgCheckIn: checkIn._id,
          rentStartDate: nextCycleStart.toDate()
        });

        if (alreadyExists) continue;

        // 4️⃣ Compute next cycle dates
        const period = calculateRentPeriod(checkIn.checkInDate, nextCycleStart.toDate());

        // Apply scheduled updates if due for this next cycle
        if (checkIn.pendingUpdates && checkIn.pendingUpdates.effectiveDate) {
          const effectiveDate = moment(checkIn.pendingUpdates.effectiveDate).tz(tz).startOf("day");
          if (nextCycleStart.isSameOrAfter(effectiveDate)) {
            if (checkIn.pendingUpdates.rentAmount !== undefined && checkIn.pendingUpdates.rentAmount !== null) {
              checkIn.rentAmount = checkIn.pendingUpdates.rentAmount;
            }
            if (checkIn.pendingUpdates.bedAmenities && checkIn.pendingUpdates.bedAmenities.length > 0) {
              const bedId = checkIn.pgBed._id || checkIn.pgBed;
              const bed = await pgRepository.findBedById(bedId);
              if (bed) {
                bed.bedAmenities = checkIn.pendingUpdates.bedAmenities;
                await pgRepository.saveDoc(bed);
              }
            }
            checkIn.pendingUpdates = null;
            await pgRepository.saveDoc(checkIn);
          }
        }

        // 5️⃣ Base Rent and Add-ons
        const baseRent = checkIn.rentAmount;
        let foodCharges = 0;
        let otherCharges = 0; // laundry

        if (checkIn.addOns && checkIn.addOns.food && checkIn.addOns.food.enabled) {
          foodCharges = checkIn.addOns.food.monthlyCharges || 0;
        }

        if (checkIn.addOns && checkIn.addOns.laundry && checkIn.addOns.laundry.enabled) {
          otherCharges = checkIn.addOns.laundry.monthlyCharges || 0;
        }

        // 6️⃣ Carry-Forward Balance (Dues or Credits)
        // carryOver = previousBill.totalPayable - previousBill.totalPaid
        const previousBalance = latestBill.totalPayable - latestBill.totalPaid;

        // 7️⃣ Fetch Approved Unapplied Leaves for this cycle
        const approvedLeaves = await pgRepository.findApprovedUnappliedLeaves(checkIn._id);
        let discountAmount = 0;
        approvedLeaves.forEach((leave) => {
          discountAmount += leave.discountAmount || 0;
        });

        // 8️⃣ Fetch Unpaid Expenses logged during the previous cycle to append
        const unpaidExpenses = await pgRepository.findUnpaidExpensesForBedRoomBuilding({
          pgBuilding: checkIn.pgBuilding._id,
          pgRoom: checkIn.pgRoom._id,
          pgBed: checkIn.pgBed._id
        });

        let expenseCharges = 0;
        unpaidExpenses.forEach((exp) => {
          expenseCharges += exp.amount || 0;
        });

        // 9️⃣ Calculate Total Payable
        const totalPayable = Math.max(
          0,
          baseRent + foodCharges + otherCharges + expenseCharges + previousBalance - discountAmount
        );

        // 🔟 Create PgBill
        const nextBill = await pgRepository.createBill({
          pgCheckIn: checkIn._id,
          tenant: checkIn.tenant._id,
          pgBuilding: checkIn.pgBuilding._id,
          pgRoom: checkIn.pgRoom._id,
          pgBed: checkIn.pgBed._id,
          month: period.month,
          year: period.year,
          rentStartDate: period.rentStartDate,
          rentEndDate: period.rentEndDate,
          dueDate: period.dueDate,
          baseRent,
          foodCharges,
          electricityCharges: 0,
          otherCharges, // Laundry charges added here
          expenseCharges,
          previousBalance,
          discountAmount,
          totalPayable,
          totalPaid: 0,
          status: "Pending"
        });

        // Mark leaves as applied and link to the new bill
        if (approvedLeaves.length > 0) {
          await PgLeaveRequest.updateMany(
            { _id: { $in: approvedLeaves.map(l => l._id) } },
            { $set: { discountApplied: true } }
          );
        }

        // Mark expenses as paid and link to the new bill (if any)
        if (unpaidExpenses.length > 0) {
          await PgExpense.updateMany(
            { _id: { $in: unpaidExpenses.map(e => e._id) } },
            { $set: { status: "Paid" } }
          );
        }

        generatedBills.push(nextBill);
      }
    } catch (err) {
      console.error(`❌ Billing generation failed for CheckIn ${checkIn._id}:`, err);
    }
  }

  return {
    count: generatedBills.length,
    bills: generatedBills
  };
};

/**
 * Real-time integration of a new PgExpense into an active Pending or Partially Paid PgBill
 *
 * @param {string} expenseId - Newly logged PgExpense ID
 * @returns {Promise<object|null>} - Updated PgBill if applied, null otherwise
 */
const integrateNewExpense = async (expenseId) => {
  const expense = await pgRepository.findExpenseById(expenseId);
  if (!expense || expense.status !== "Unpaid") return null;

  // Search if there is an active tenant checked-in at this location (bed takes precedence, then room)
  let activeCheckIn = null;
  if (expense.pgBed) {
    activeCheckIn = await pgRepository.findActiveCheckInByBed(expense.pgBed);
  }

  // If no check-in on that specific bed (e.g. general room damage), fallback to check-ins in the room
  if (!activeCheckIn && expense.pgRoom) {
    const roomCheckIns = await pgRepository.findActiveCheckInsInBuilding(expense.pgBuilding);
    activeCheckIn = roomCheckIns.find(c => c.pgRoom._id.toString() === expense.pgRoom.toString());
  }

  if (!activeCheckIn) return null;

  // Find a pending or partially paid bill for this active check-in
  const activeBill = await pgRepository.findPendingOrPartiallyPaidBill(activeCheckIn._id);
  if (activeBill) {
    // Dynamically append the expense to the bill
    activeBill.expenseCharges += expense.amount;
    activeBill.totalPayable = Math.max(
      0,
      activeBill.baseRent + activeBill.foodCharges + activeBill.electricityCharges + 
      activeBill.otherCharges + activeBill.expenseCharges + activeBill.previousBalance - 
      activeBill.discountAmount
    );
    
    await pgRepository.saveDoc(activeBill);

    // Mark the expense as Paid since it has been added to the invoice ledger
    expense.status = "Paid";
    await pgRepository.saveDoc(expense);

    return activeBill;
  }

  return null;
};

export const pgBillingService = {
  generateCycleBills,
  integrateNewExpense
};

export default pgBillingService;
