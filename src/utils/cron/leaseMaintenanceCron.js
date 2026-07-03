import cron from "node-cron";
import moment from "moment-timezone";
import { LeaseAgreement } from "../../lease/LeaseAgreement.model.js";
import { MaintenancePayment } from "../../lease/LeasePayment.model.js";
import { LeaseExpense } from "../../lease/LeaseExpense.model.js";
import {
  notifyAgreementRenewal,
  notifyLeaseMaintenanceReminder,
} from "../../services/notification.service.js";
import { leaseService } from "../../lease/lease.service.js";

const IST = "Asia/Kolkata";

/**
 * 🗓️ Daily Cron Job for Lease Maintenance
 * Runs every day at 01:30 AM IST
 *
 * Responsibilities:
 * 1. Apply late fees to overdue MaintenancePayments (daily indexed scan)
 * 2. Auto-clone recurring LeaseExpenses — ONLY when today matches lease start day-of-month
 * 3. Merge newly cloned recurring expenses into this month's open MaintenancePayment
 */
export function startLeaseMaintenanceCron() {
  cron.schedule("30 1 * * *", async () => {
    try {
      const now = moment().tz(IST);
      const todayDay = now.date(); // e.g., 15
      console.log(`⏰ [Cron] Lease Maintenance check started at ${now.format("YYYY-MM-DD HH:mm:ss")} IST (day=${todayDay})`);

      // ============================================
      // STEP 1: APPLY LATE FEES TO OVERDUE PAYMENTS
      // (Runs every day — fast indexed query on status)
      // ============================================
      const pendingPayments = await MaintenancePayment.find({
        status: { $in: ["Pending", "Partially Paid", "Overdue"] },
      });

      // Batch-load all unique leases to avoid N+1 queries
      const leaseIds = [...new Set(pendingPayments.map((p) => String(p.leaseAgreement)))];
      const leasesMap = {};
      if (leaseIds.length > 0) {
        const leases = await LeaseAgreement.find({ _id: { $in: leaseIds } }).lean();
        leases.forEach((l) => { leasesMap[String(l._id)] = l; });
      }

      let lateFeeCount = 0;
      let overdueCount = 0;
      for (const payment of pendingPayments) {
        const lease = leasesMap[String(payment.leaseAgreement)];
        if (!lease) continue;

        const dueDate = moment.tz(payment.dueDate, IST);

        if (lease.terms?.lateFee?.enabled) {
          if (now.isAfter(dueDate)) {
            // ============================================================
            // ⚠️ RULE: Late fee applies ONLY when NOTHING is paid.
            // If tenant has made ANY payment (even partial), skip late fee.
            // ============================================================
            if ((payment.totalPaid || 0) > 0) {
              // Partially paid — no late fee, just mark Overdue status
              if (payment.status !== "Overdue") {
                payment.status = "Overdue";
                await payment.save();
                overdueCount++;
              }
              continue; // Skip to next payment
            }

            let lateFeeAmount = 0;
            const frequency = lease.terms.lateFee.frequency;
            const delayDays = now.diff(dueDate, "days");

            // =====================================================
            // MONTHLY = applied ONCE per billing cycle.
            // =====================================================
            if (frequency === "Monthly") {
              if (!payment.lateFeeApplied) {
                if (lease.terms.lateFee.type === "Flat") {
                  lateFeeAmount = lease.terms.lateFee.value;
                } else if (lease.terms.lateFee.type === "Percent") {
                  lateFeeAmount = Math.round((payment.maintenanceAmount * lease.terms.lateFee.value) / 100);
                }
                if (lateFeeAmount > 0) {
                  payment.lateFeeAmount = lateFeeAmount;
                  payment.delayDays = delayDays;
                  payment.lateFeeApplied = true; // 🔒 Never re-apply for Monthly
                  payment.status = "Overdue";
                  await payment.save();
                  await leaseService.cascadeMaintenancePayments(payment.leaseAgreement, payment.installmentNumber + 1);
                  lateFeeCount++;
                }
              } else if (payment.status !== "Overdue") {
                payment.status = "Overdue";
                await payment.save();
              }
            }

            // =====================================================
            // DAILY — accumulates each day
            // =====================================================
            else if (frequency === "Daily") {
              if (lease.terms.lateFee.type === "Flat") {
                lateFeeAmount = lease.terms.lateFee.value * delayDays;
              } else if (lease.terms.lateFee.type === "Percent") {
                if (!payment.lateFeeApplied) {
                  lateFeeAmount = Math.round((payment.maintenanceAmount * lease.terms.lateFee.value) / 100);
                  payment.lateFeeApplied = true;
                }
              }
              if (lateFeeAmount > 0) {
                payment.lateFeeAmount = lateFeeAmount;
                payment.delayDays = delayDays;
                payment.status = "Overdue";
                await payment.save();
                await leaseService.cascadeMaintenancePayments(payment.leaseAgreement, payment.installmentNumber + 1);
                lateFeeCount++;
              }
            }

            // =====================================================
            // WEEKLY — pro-rated for partial weeks.
            // =====================================================
            else if (frequency === "Weekly") {
              if (lease.terms.lateFee.type === "Flat") {
                const fullWeeks = Math.floor(delayDays / 7);
                const remainderDays = delayDays % 7;
                const fullWeekFee = fullWeeks * lease.terms.lateFee.value;
                const partialFee = remainderDays > 0
                  ? Number(((lease.terms.lateFee.value / 7) * remainderDays).toFixed(2))
                  : 0;
                lateFeeAmount = fullWeekFee + partialFee;
              } else if (lease.terms.lateFee.type === "Percent") {
                if (!payment.lateFeeApplied) {
                  lateFeeAmount = Math.round((payment.maintenanceAmount * lease.terms.lateFee.value) / 100);
                  payment.lateFeeApplied = true;
                }
              }
              if (lateFeeAmount > 0) {
                payment.lateFeeAmount = lateFeeAmount;
                payment.delayDays = delayDays;
                payment.status = "Overdue";
                await payment.save();
                await leaseService.cascadeMaintenancePayments(payment.leaseAgreement, payment.installmentNumber + 1);
                lateFeeCount++;
              }
            }
          }
        } else if (now.isAfter(dueDate) && payment.status !== "Overdue") {
          // No late fee configured — just mark overdue
          payment.status = "Overdue";
          await payment.save();
          overdueCount++;
        }
      }
      console.log(`⚠️  [Cron] Step 1: Late fees applied on ${lateFeeCount} payment(s), ${overdueCount} marked Overdue.`);

      // ============================================
      // STEP 1B: CARRY-FORWARD PREVIOUS BALANCE
      // When a new month opens (today === lease start day), check
      // the prior month's remainingBalance and stamp it as
      // previousBalance on the current month's open installment.
      // This block ONLY runs on the lease's start day-of-month.
      // ============================================
      const leasesStartingToday = await LeaseAgreement.find({
        status: "Active",
        "terms.maintenanceIncluded": true,
        $expr: { $eq: [{ $dayOfMonth: "$leaseStartDate" }, todayDay] },
      }).lean();

      let carryForwardCount = 0;
      for (const lease of leasesStartingToday) {
        const now2 = moment().tz(IST);
        const currentMonth = now2.format("MMM");
        const currentYear = now2.year();

        // Find the PREVIOUS month's payment (installment just before current)
        const prevMonthStart = now2.clone().subtract(1, "months").startOf("month").toDate();
        const prevMonthEnd = now2.clone().subtract(1, "months").endOf("month").toDate();

        const prevPayment = await MaintenancePayment.findOne({
          leaseAgreement: lease._id,
          dueDate: { $gte: prevMonthStart, $lte: prevMonthEnd },
        }).lean();

        if (!prevPayment || prevPayment.remainingBalance <= 0) continue;

        // Find the CURRENT month's open installment
        const currMonthStart = now2.clone().startOf("month").toDate();
        const currMonthEnd = now2.clone().endOf("month").toDate();

        const currPayment = await MaintenancePayment.findOne({
          leaseAgreement: lease._id,
          dueDate: { $gte: currMonthStart, $lte: currMonthEnd },
          status: { $nin: ["Paid", "Late Paid"] },
        });

        if (!currPayment) continue;

        // Stamp previous balance — pre-save hook will recalculate totalPayable
        currPayment.previousBalance = prevPayment.remainingBalance;
        await currPayment.save();
        await leaseService.cascadeMaintenancePayments(currPayment.leaseAgreement, currPayment.installmentNumber + 1);
        carryForwardCount++;
        console.log(`💳 [Cron] Carry-forward ₹${prevPayment.remainingBalance} from ${prevPayment.periodLabel} → ${currentMonth} ${currentYear} (Lease: ${lease._id})`);
      }
      console.log(`🔄 [Cron] Step 1B: Carry-forward applied to ${carryForwardCount} installment(s).`);


      // ============================================
      // STEP 2: AUTO-CLONE RECURRING EXPENSES
      // ⚡ Day-of-Month Strategy: Only runs queries when today matches lease start day.
      //    On all other days this entire block is skipped → ZERO extra DB load.
      // ============================================

      // Find leases where startDay === todayDay (in-memory after one lean query)
      const leasesForToday = await LeaseAgreement.find({
        status: "Active",
        // MongoDB day-of-month extraction
        $expr: { $eq: [{ $dayOfMonth: "$leaseStartDate" }, todayDay] },
      }).lean();

      let clonedCount = 0;
      let mergedCount = 0;

      if (leasesForToday.length > 0) {
        const currentMonth = now.format("MMM");
        const currentYear = now.year();

        for (const lease of leasesForToday) {
          // Find all recurring template expenses for this lease
          const recurringExpenses = await LeaseExpense.find({
            leaseAgreement: lease._id,
            addEveryMonth: true,
            isRecurringClone: false, // only the source templates
          }).lean();

          if (recurringExpenses.length === 0) continue;

          for (const template of recurringExpenses) {
            // Check if a clone already exists for this month (idempotency guard)
            const alreadyCloned = await LeaseExpense.exists({
              recurringSourceId: template._id,
              month: currentMonth,
              year: currentYear,
            });
            if (alreadyCloned) continue;

            const cloneStatus = lease.terms?.maintenanceIncluded ? "Merged" : "Pending";

            const clone = await LeaseExpense.create({
              leaseAgreement: lease._id,
              tenant: lease.tenant,
              flat: lease.flat,
              owner: lease.owner,
              manager: lease.manager || null,
              serviceType: template.serviceType,
              amount: template.amount,
              remark: template.remark || "",
              addEveryMonth: false, // Clones are NOT themselves templates
              recurringDay: template.recurringDay,
              month: currentMonth,
              year: currentYear,
              expenseDate: now.toDate(),
              status: cloneStatus,
              createdBy: template.createdBy,
              isRecurringClone: true,
              recurringSourceId: template._id,
            });
            clonedCount++;

            // STEP 3: If maintenanceIncluded, merge this clone into the open MaintenancePayment
            if (lease.terms?.maintenanceIncluded) {
              const startOfMonth = now.clone().startOf("month").toDate();
              const endOfMonth = now.clone().endOf("month").toDate();

              const mp = await MaintenancePayment.findOne({
                leaseAgreement: lease._id,
                dueDate: { $gte: startOfMonth, $lte: endOfMonth },
                status: { $nin: ["Paid", "Late Paid"] },
              });

              if (mp) {
                mp.expenses.push(clone._id);
                mp.expensesTotal = (mp.expensesTotal || 0) + clone.amount;
                await mp.save(); // pre-save hook recalculates totalPayable

                clone.linkedMaintenancePayment = mp._id;
                await clone.save();
                mergedCount++;
              }
            }
          }
        }
      }

      console.log(`✅ [Cron] Step 2: Cloned ${clonedCount} recurring expense(s), merged ${mergedCount} into maintenance bills.`);

      // ============================================
      // STEP 3: LEASE EXPIRATION REMINDERS
      // (Runs every day)
      // 1. 30 days (1 month) before leaseEndDate
      // 2. 10 days before leaseEndDate
      // 3. 2 days before leaseEndDate
      // ============================================
      const activeLeases = await LeaseAgreement.find({
        status: "Active",
      })
        .populate("tenant")
        .populate("flat")
        .populate("building")
        .lean();

      let leaseRenewalCount = 0;
      for (const lease of activeLeases) {
        if (!lease.leaseEndDate) continue;

        const leaseEndDate = moment.tz(lease.leaseEndDate, IST).startOf("day");
        const daysRemaining = leaseEndDate.diff(now.clone().startOf("day"), "days");

        if ([30, 10, 2].includes(daysRemaining)) {
          try {
            await notifyAgreementRenewal(
              lease.owner,
              lease.manager,
              lease.tenant?._id || lease.tenant,
              {
                tenantName: lease.tenant?.fullName || "Tenant",
                buildingName: lease.building?.buildingName || "",
                flatNumber: lease.flat?.flatNumber || "",
                renewalDate: leaseEndDate.format("DD MMM YYYY"),
                daysRemaining: daysRemaining,
              }
            );
            leaseRenewalCount++;
            console.log(`✅ [Cron] Sent ${daysRemaining}-day lease renewal reminder for Flat ${lease.flat?.flatNumber || "unknown"}`);
          } catch (err) {
            console.error(`❌ [Cron] Failed to send lease renewal reminder for lease ${lease._id}:`, err);
          }
        }
      }
      console.log(`⏰ [Cron] Step 3: Lease expiration check finished. Sent ${leaseRenewalCount} reminder(s).`);

      // ============================================
      // STEP 4: LEASE MAINTENANCE PAYMENT REMINDERS
      // (Runs every day)
      // 1. 2 days before paymentStartDate
      // 2. On paymentStartDate
      // 3. On dueDate
      // ============================================
      const activePayments = await MaintenancePayment.find({
        status: { $in: ["Pending", "Partially Paid", "Overdue"] },
      })
        .populate("tenant")
        .populate("flat")
        .lean();

      const paymentLeaseIds = [...new Set(activePayments.map((p) => String(p.leaseAgreement)))];
      const activeLeasesMap = {};
      if (paymentLeaseIds.length > 0) {
        const leases = await LeaseAgreement.find({ _id: { $in: paymentLeaseIds }, status: "Active" })
          .populate("building")
          .lean();
        leases.forEach((l) => { activeLeasesMap[String(l._id)] = l; });
      }

      let maintenanceReminderCount = 0;
      for (const payment of activePayments) {
        const lease = activeLeasesMap[String(payment.leaseAgreement)];
        if (!lease) continue;

        const tenantName = payment.tenant?.fullName || lease.tenant?.fullName || "Tenant";
        const flatNumber = payment.flat?.flatNumber || lease.flat?.flatNumber || "Unknown";
        const buildingName = lease.building?.buildingName || "";

        const isPrepaid = lease.terms?.maintenancePaymentMode === "Prepaid";

        let paymentStartDate;
        if (isPrepaid) {
          if (!payment.startDate) continue;
          paymentStartDate = moment.tz(payment.startDate, IST).startOf("day");
        } else {
          if (!payment.endDate) continue;
          paymentStartDate = moment.tz(payment.endDate, IST).add(1, "day").startOf("day");
        }

        const dueDate = moment.tz(payment.dueDate, IST).startOf("day");
        const todayStart = now.clone().startOf("day");

        const daysUntilPaymentStart = paymentStartDate.diff(todayStart, "days");
        const isPaymentStartToday = paymentStartDate.isSame(todayStart, "day");
        const isDueDateToday = dueDate.isSame(todayStart, "day");

        let reminderType = null;
        if (daysUntilPaymentStart === 2) {
          reminderType = "upcoming_2_days";
        } else if (isPaymentStartToday) {
          reminderType = "start_day";
        } else if (isDueDateToday) {
          reminderType = "due_day";
        }

        if (reminderType) {
          try {
            await notifyLeaseMaintenanceReminder(
              lease.owner,
              lease.manager,
              payment.tenant?._id || lease.tenant,
              {
                tenantName,
                buildingName,
                flatNumber,
                periodLabel: payment.periodLabel || `${payment.month} ${payment.year}`,
                amount: payment.totalPayable || 0,
                dueDate: dueDate.format("DD MMM YYYY"),
                type: reminderType,
              }
            );
            maintenanceReminderCount++;
            console.log(`✅ [Cron] Sent lease maintenance reminder (${reminderType}) for Flat ${flatNumber}, period ${payment.periodLabel}`);
          } catch (err) {
            console.error(`❌ [Cron] Failed to send maintenance reminder for payment ${payment._id}:`, err);
          }
        }
      }
      console.log(`⏰ [Cron] Step 4: Lease maintenance payment check finished. Sent ${maintenanceReminderCount} reminder(s).`);

    } catch (err) {
      console.error("❌ [Cron] Lease maintenance check failed:", err);
    }
  }, { timezone: "Asia/Kolkata" });

  console.log("🕒 Lease Maintenance cron scheduled (01:30 AM IST daily)");
}


