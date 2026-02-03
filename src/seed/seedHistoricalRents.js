// src/seed/seedHistoricalRents.js
// 📅 Create 3 months of historical rent records + expenses + carry forward balances
// 
// USAGE:
//   All tenants:     node src/seed/seedHistoricalRents.js
//   Specific tenant: node src/seed/seedHistoricalRents.js <tenantId>
//
// Example:
//   node src/seed/seedHistoricalRents.js 6964b80d3592b05bb5d81774

// import mongoose from "mongoose";
// import dotenv from "dotenv";
// import moment from "moment";

// dotenv.config();

// // Import models
// import { Tenant } from "../models/users/Tenant.model.js";
// import { Owner } from "../models/users/Owner.model.js";
// import { Manager } from "../models/users/Manager.model.js";
// import Flat from "../models/flat.model.js";
// import Building from "../models/building.model.js";
// import Rent from "../models/rent.model.js";
// // import Payment from "../models/payment.model.js";
// import FlatExpense from "../models/flatExpense.model.js";

// const MONTHS_TO_CREATE = 5; // How many months back to create (Oct, Nov, Dec, Jan, Feb)

// // Get specific tenant ID from command line (optional)
// const SPECIFIC_TENANT_ID = process.argv[2] || null;

// // Recurring expenses (addEveryMonth: true) - Created once per tenant
// const RECURRING_EXPENSE_TYPES = [
//     { serviceType: "WiFi/Internet", amount: 500, remark: "Monthly internet bill" },
//     { serviceType: "Monthly Maintenance", amount: 200, remark: "Society maintenance" },
// ];

// // One-time expenses (addEveryMonth: false) - Random per month
// const ONE_TIME_EXPENSE_TYPES = [
//     { serviceType: "Electrician", amount: 300, remark: "Fan repair" },
//     { serviceType: "Plumber", amount: 500, remark: "Pipe leakage fix" },
//     { serviceType: "Electricity Bill", amount: 800, remark: "Monthly bill" },
//     { serviceType: "Water Bill", amount: 200, remark: "Monthly water bill" },
//     { serviceType: "Pest Control", amount: 400, remark: "Quarterly pest control" },
//     { serviceType: "AC Repair & Installation", amount: 1200, remark: "AC servicing" },
//     { serviceType: "House Cleaning", amount: 350, remark: "Deep cleaning" },
//     { serviceType: "Gas Cylinder", amount: 900, remark: "LPG refill" },
// ];

// const getMonthName = (monthIndex) => {
//     const months = [
//         "January", "February", "March", "April", "May", "June",
//         "July", "August", "September", "October", "November", "December",
//     ];
//     return months[monthIndex];
// };

// const seedHistoricalRents = async () => {
//     try {
//         console.log("🔗 Connecting to database...");
//         const dbURI = `${process.env.MONGODB_URI}${process.env.DB_NAME}`;
//         console.log(`🔌 URI: ${process.env.MONGODB_URI}***${process.env.DB_NAME}`);
//         await mongoose.connect(`${process.env.MONGODB_URI}${process.env.DB_NAME}`);
//         console.log("✅ Connected to MongoDB");

//         // Build query
//         const targetIds = [
//             "6980816669fdbecbbb56cba5",
//             "6980804c69fdbecbbb56cb96",
//             "69807eb569fdbecbbb56ca04",
//             "69807b9469fdbecbbb56c849"
//         ];

//         // Ensure IDs are valid ObjectIds
//         const query = {
//             isActiveTenant: true,
//             _id: { $in: targetIds.map(id => new mongoose.Types.ObjectId(id)) }
//         };

//         console.log(`🎯 Targeted Tenants: ${targetIds.length}`);

//         console.log("🔍 Executing Query:", JSON.stringify(query));

//         // Get tenants
//         const tenants = await Tenant.find(query)
//             .populate("flat", "flatNumber maintenanceCharges")
//             .populate("building", "buildingName")
//             .lean();

//         console.log(`📋 Found ${tenants.length} tenant(s)`);

//         if (tenants.length === 0) {
//             console.log("⚠️ No tenants found. Exiting.");
//             process.exit(0);
//         }

//         let createdRentCount = 0;
//         let createdExpenseCount = 0;
//         let skippedCount = 0;

//         for (const tenant of tenants) {
//             console.log(`\n${"=".repeat(60)}`);
//             console.log(`👤 Tenant: ${tenant.fullName}`);
//             console.log(`   📍 Flat: ${tenant.flat?.flatNumber || "N/A"}`);
//             console.log(`   💳 Payment Mode: ${tenant.conditions?.paymentMode || "Postpaid"}`);
//             console.log(`   📅 Rent Due Day: ${tenant.rentDueDay || 25}`);
//             console.log(`${"=".repeat(60)}`);

//             // Skip tenants without flat or building
//             if (!tenant.flat || !tenant.building) {
//                 console.log("  ⚠️ Skipping - No flat or building assigned");
//                 skippedCount++;
//                 continue;
//             }

//             const paymentMode = tenant.conditions?.paymentMode || "Postpaid";
//             const rentDueDay = tenant.rentDueDay || 25;
//             const baseRent = tenant.rentAmount || 0;
//             const maintenanceCharges = tenant.flat?.maintenanceCharges || 0;

//             // ============================================================
//             // 📦 CREATE RECURRING EXPENSES (Only once per tenant)
//             // ============================================================
//             for (const expType of RECURRING_EXPENSE_TYPES) {
//                 const existingRecurring = await FlatExpense.findOne({
//                     tenant: tenant._id,
//                     flat: tenant.flat._id,
//                     serviceType: expType.serviceType,
//                     addEveryMonth: true,
//                 });

//                 if (!existingRecurring) {
//                     const recurringExpense = new FlatExpense({
//                         owner: tenant.owner,
//                         manager: tenant.manager || null,
//                         building: tenant.building._id,
//                         flat: tenant.flat._id,
//                         tenant: tenant._id,
//                         serviceType: expType.serviceType,
//                         amount: expType.amount,
//                         includeInRent: true,
//                         addEveryMonth: true,
//                         remark: expType.remark,
//                         expenseDate: moment().subtract(3, "months").toDate(),
//                         createdBy: "Owner",
//                     });
//                     await recurringExpense.save();
//                     createdExpenseCount++;
//                     console.log(`  🔄 Recurring: ${expType.serviceType} (₹${expType.amount}/month)`);
//                 }
//             }

//             // ============================================================
//             // 📊 TRACK CARRY FORWARD BETWEEN MONTHS
//             // ============================================================
//             let previousBalance = 0;     // Unpaid balance from previous month
//             let carryForwardCredit = 0;  // Overpayment credit from previous month

//             // Create rent records for 5 months ending with CURRENT MONTH
//             // i=4 (Oct), i=3 (Nov), i=2 (Dec), i=1 (Jan), i=0 (Feb)
//             for (let i = MONTHS_TO_CREATE - 1; i >= 0; i--) {
//                 const targetDate = moment().subtract(i, "months");
//                 const month = getMonthName(targetDate.month());
//                 const year = targetDate.year();

//                 // Check if rent already exists for this month
//                 const existingRent = await Rent.findOne({
//                     tenant: tenant._id,
//                     flat: tenant.flat._id,
//                     month,
//                     year,
//                 });

//                 if (existingRent) {
//                     console.log(`  🗑️ Deleting existing rent for ${month} ${year} to regenerate...`);
//                     await Rent.findByIdAndDelete(existingRent._id);
//                     // Also delete associated payments
//                     // await Payment.deleteMany({ rent: existingRent._id });
//                 }

//                 // ============================================================
//                 // 📋 CREATE ONE-TIME EXPENSE FOR THIS MONTH (Random 0-2)
//                 // ============================================================
//                 const numOneTimeExpenses = Math.floor(Math.random() * 3); // 0, 1, or 2
//                 let monthlyExpenseTotal = 0;

//                 for (let e = 0; e < numOneTimeExpenses; e++) {
//                     const randomExp = ONE_TIME_EXPENSE_TYPES[Math.floor(Math.random() * ONE_TIME_EXPENSE_TYPES.length)];
//                     const expenseDate = moment(targetDate).date(Math.floor(Math.random() * 28) + 1).toDate();

//                     const oneTimeExpense = new FlatExpense({
//                         owner: tenant.owner,
//                         manager: tenant.manager || null,
//                         building: tenant.building._id,
//                         flat: tenant.flat._id,
//                         tenant: tenant._id,
//                         serviceType: randomExp.serviceType,
//                         amount: randomExp.amount,
//                         includeInRent: true,
//                         addEveryMonth: false,
//                         remark: `${randomExp.remark} - ${month} ${year}`,
//                         expenseDate: expenseDate,
//                         createdBy: "Owner",
//                     });
//                     await oneTimeExpense.save();
//                     createdExpenseCount++;
//                     monthlyExpenseTotal += randomExp.amount;
//                     console.log(`  📝 One-time: ${randomExp.serviceType} (₹${randomExp.amount}) - ${month}`);
//                 }

//                 // Add recurring expenses to monthly total
//                 const recurringTotal = RECURRING_EXPENSE_TYPES.reduce((sum, e) => sum + e.amount, 0);
//                 monthlyExpenseTotal += recurringTotal;

//                 // Calculate dates
//                 // Calculate dates based on tenant's bill cycle
//                 const cycleStartDay = tenant.conditions?.rentStartDate
//                     ? moment(tenant.conditions.rentStartDate).date()
//                     : 1;

//                 // Adjust target date to match the cycle start day
//                 const rentStartDate = moment(targetDate).date(cycleStartDay).startOf("day").toDate();
//                 const rentEndDate = moment(rentStartDate).add(1, "month").subtract(1, "day").endOf("day").toDate();

//                 // Due Date Logic:
//                 let rentDueDateMoment;

//                 if (tenant.conditions?.paymentMode === "Prepaid") {
//                     rentDueDateMoment = moment(rentStartDate);
//                 } else {
//                     rentDueDateMoment = moment(rentEndDate).add(1, "day");
//                 }

//                 if (tenant.rentDueDay) {
//                     rentDueDateMoment.date(tenant.rentDueDay);
//                 }
//                 const rentDueDate = rentDueDateMoment.endOf("day").toDate();

//                 // ============================================================
//                 // 💰 TOTAL PAYABLE (Current + Previous Balance - Credit)
//                 // ============================================================
//                 const currentMonthAmount = baseRent + maintenanceCharges + monthlyExpenseTotal;
//                 const totalPayable = currentMonthAmount + previousBalance - carryForwardCredit;
//                 const effectivePreviousBalance = previousBalance;

//                 // ============================================================
//                 // 💳 PAYMENT STATUS LOGIC (Prepaid vs Postpaid)
//                 // ============================================================
//                 let paymentStatus, totalPaid, remainingBalance, lastPaymentDate, paymentCarryForward = 0;

//                 if (paymentMode === "Prepaid") {
//                     const random = Math.random();

//                     if (random < 0.7) {
//                         // 70% - Paid exact amount
//                         paymentStatus = "Paid";
//                         totalPaid = totalPayable;
//                         remainingBalance = 0;
//                         lastPaymentDate = moment(rentStartDate).subtract(Math.floor(Math.random() * 5) + 1, "days").toDate();
//                     } else if (random < 0.85) {
//                         // 15% - Overpaid (carry forward)
//                         paymentStatus = "Paid";
//                         const overpayment = Math.floor(Math.random() * 2000) + 500; // Random ₹500-2500 extra
//                         totalPaid = totalPayable + overpayment;
//                         remainingBalance = 0;
//                         paymentCarryForward = overpayment;
//                         lastPaymentDate = moment(rentStartDate).subtract(Math.floor(Math.random() * 5) + 1, "days").toDate();
//                     } else {
//                         // 15% - Partially paid
//                         paymentStatus = "Partially Paid";
//                         totalPaid = Math.floor(totalPayable * 0.6);
//                         remainingBalance = totalPayable - totalPaid;
//                         lastPaymentDate = moment(rentStartDate).toDate();
//                     }

//                 } else {
//                     // POSTPAID

//                     // FORCE PENDING FOR CURRENT MONTH (i=0 -> February)
//                     if (i === 0) {
//                         paymentStatus = "Pending";
//                         totalPaid = 0;
//                         remainingBalance = totalPayable;
//                         lastPaymentDate = null;
//                         console.log(`     ⚠️ Forcing Pending for Current Month (Postpaid)`);
//                     } else {
//                         const random = Math.random();

//                         if (random < 0.5) {
//                             // 50% - Paid exactly
//                             paymentStatus = "Paid";
//                             totalPaid = totalPayable;
//                             remainingBalance = 0;
//                             lastPaymentDate = moment(rentDueDate).subtract(Math.floor(Math.random() * 10), "days").toDate();
//                         } else if (random < 0.65) {
//                             // 15% - Overpaid (carry forward)
//                             paymentStatus = "Paid";
//                             const overpayment = Math.floor(Math.random() * 2000) + 500;
//                             totalPaid = totalPayable + overpayment;
//                             remainingBalance = 0;
//                             paymentCarryForward = overpayment;
//                             lastPaymentDate = moment(rentDueDate).subtract(Math.floor(Math.random() * 5), "days").toDate();
//                         } else if (random < 0.85) {
//                             // 20% - Partially Paid
//                             paymentStatus = "Partially Paid";
//                             totalPaid = Math.floor(totalPayable * (0.4 + Math.random() * 0.4));
//                             remainingBalance = totalPayable - totalPaid;
//                             lastPaymentDate = moment(rentDueDate).add(Math.floor(Math.random() * 15), "days").toDate();
//                         } else {
//                             // 15% - Overdue/Unpaid
//                             paymentStatus = "Overdue";
//                             totalPaid = 0;
//                             remainingBalance = totalPayable;
//                             lastPaymentDate = null;
//                         }
//                     }
//                 }

//                 // Create rent record
//                 const rentRecord = new Rent({
//                     tenant: tenant._id,
//                     flat: tenant.flat._id,
//                     building: tenant.building._id,
//                     owner: tenant.owner,
//                     manager: tenant.manager || null,
//                     flatNumber: tenant.flat?.flatNumber,
//                     buildingName: tenant.building?.buildingName,
//                     month,
//                     year,
//                     rentStartDate,
//                     rentEndDate,
//                     rentDueDate,
//                     baseRent,
//                     previousBalance: effectivePreviousBalance, // ✅ Carry from previous month
//                     maintenanceCharges,
//                     expenses: monthlyExpenseTotal,
//                     totalPayable,
//                     totalPaid,
//                     remainingBalance,
//                     paymentStatus,
//                     status: "Active",
//                     lastPaymentDate,
//                     delayDays: lastPaymentDate && lastPaymentDate > rentDueDate
//                         ? Math.ceil((lastPaymentDate - rentDueDate) / (1000 * 60 * 60 * 24))
//                         : 0,
//                     remarks: `Historical rent (${paymentMode}) | PrevBal: ₹${effectivePreviousBalance}`,
//                 });

//                 await rentRecord.save();
//                 createdRentCount++;

//                 // Update for next month
//                 previousBalance = remainingBalance;     // Unpaid carries to next month
//                 carryForwardCredit = paymentCarryForward; // Overpayment credit for next month

//                 const modeLabel = paymentMode === "Prepaid" ? "💚 PREPAID" : "💙 POSTPAID";
//                 let balanceInfo = "";
//                 if (effectivePreviousBalance > 0) balanceInfo += ` | PrevBal: ₹${effectivePreviousBalance}`;
//                 if (paymentCarryForward > 0) balanceInfo += ` | CarryFwd: ₹${paymentCarryForward}`;
//                 if (remainingBalance > 0) balanceInfo += ` | Remaining: ₹${remainingBalance}`;

//                 console.log(`  ✅ ${month} ${year} - ${paymentStatus} [${modeLabel}]${balanceInfo}`);

//                 // If paid, create a payment record
//                 /*
//                 if (totalPaid > 0) {
//                     const payment = new Payment({
//                         rent: rentRecord._id,
//                         tenant: tenant._id,
//                         flat: tenant.flat._id,
//                         building: tenant.building._id,
//                         owner: tenant.owner,
//                         amount: totalPaid,
//                         paymentDate: lastPaymentDate,
//                         paymentMethod: ["Cash", "UPI", "Bank Transfer"][Math.floor(Math.random() * 3)],
//                         transactionId: `HIST-${Date.now()}-${Math.random().toString(36).substring(7)}`,
//                         receivedBy: "Owner",
//                         remarks: paymentCarryForward > 0
//                             ? `Historical payment with ₹${paymentCarryForward} carry forward`
//                             : `Historical payment (${paymentMode})`,
//                         carryForwardAmount: paymentCarryForward, // ✅ Store overpayment
//                     });
//                     await payment.save();

//                     rentRecord.payments.push(payment._id);
//                     await rentRecord.save();
//                 }
//                 */
//             } // End of For Loop (Months)
//         } // End of For Loop (Tenants)

//         console.log("\n" + "=".repeat(60));
//         console.log(`📊 SUMMARY:`);
//         console.log(`   ✅ Rent Records Created: ${createdRentCount}`);
//         console.log(`   💰 Expense Records Created: ${createdExpenseCount}`);
//         console.log(`   ⏩ Tenants Skipped: ${skippedCount}`);
//         console.log("=".repeat(60));

//         process.exit(0);
//     } catch (error) {
//         console.error("❌ Error seeding historical rents:", error);
//         process.exit(1);
//     }
// };

// seedHistoricalRents();
