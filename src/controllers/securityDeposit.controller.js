import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { Tenant } from "../models/users/Tenant.model.js";
import SecurityDepositPayment from "../models/securityDepositPayment.model.js";
import { generateReceiptNumber } from "../utils/receiptGenerator.js"; // 🧾 Import Generator
import mongoose from "mongoose";

/**
 * GET /owner/tenant/:tenantId/security-deposit
 * Get security deposit details with payment history
 */
const getSecurityDepositDetails = asyncHandler(async (req, res) => {
    try {
        const user = req.user;
        const { assignmentId } = req.params;

        if (!mongoose.Types.ObjectId.isValid(assignmentId)) {
            return res.status(400).json(ApiResponse.error("Invalid assignment ID"));
        }

        const assignment = await mongoose.model("Assignment").findById(assignmentId)
            .populate({
                path: "tenant",
                select: "fullName phone owner",
            })
            .populate("flat", "flatNumber floorLabel owner")
            .populate("building", "buildingName")
            .populate({
                path: "securityDeposit.payments",
                model: "SecurityDepositPayment",
                select: "paymentDate amount paymentMethod transactionId remarks receivedBy createdAt",
            })
            .lean();

        if (!assignment || !assignment.tenant) {
            return res.status(404).json(ApiResponse.error("Assignment or Tenant not found"));
        }

        const tenant = assignment.tenant;

        // Check permission
        if (user.role === "Owner" && assignment.flat?.owner?.toString() !== user._id.toString()) {
            return res.status(403).json(ApiResponse.error("Access denied. Flat does not belong to you."));
        }

        const response = {
            assignmentId: assignment._id,
            tenantId: tenant._id,
            tenantName: tenant.fullName,
            tenantPhone: tenant.phone,
            flat: {
                flatId: assignment.flat?._id,
                flatNumber: assignment.flat?.flatNumber,
                floorLabel: assignment.flat?.floorLabel,
            },
            building: {
                buildingId: assignment.building?._id,
                buildingName: assignment.building?.buildingName,
            },
            securityDeposit: {
                totalDeposit: assignment.securityDeposit?.totalDeposit || 0,
                paidDeposit: assignment.securityDeposit?.paidDeposit || 0,
                remainingDeposit: assignment.securityDeposit?.remainingDeposit || 0,
                paymentStatus: assignment.securityDeposit?.paymentStatus || "Pending",
                // Deduplicate payment history by _id (safety net for any existing duplicate data)
                paymentHistory: (assignment.securityDeposit?.payments || []).filter(
                    (p, index, self) => self.findIndex(t => t._id?.toString() === p._id?.toString()) === index
                ),
            },
        };

        return res.status(200).json(
            ApiResponse.success(response, "Security deposit details fetched successfully")
        );
    } catch (error) {
        console.error("❌ Error fetching security deposit:", error);
        return res.status(500).json(ApiResponse.error("Failed to fetch security deposit", error.message));
    }
});

/**
 * POST /owner/tenant/:tenantId/security-deposit/payment
 * Add security deposit payment (installment)
 */
const addSecurityDepositPayment = asyncHandler(async (req, res) => {
    try {
        const user = req.user;
        const { assignmentId } = req.params;
        const { amount, paymentDate, paymentMethod, transactionId, remarks } = req.body;

        if (!user || !["Owner", "Manager"].includes(user.role)) {
            return res.status(403).json(ApiResponse.error("Access denied. Only owners/managers can add payment."));
        }

        if (!mongoose.Types.ObjectId.isValid(assignmentId)) {
            return res.status(400).json(ApiResponse.error("Invalid assignment ID"));
        }

        if (!amount || amount <= 0) {
            return res.status(400).json(ApiResponse.error("Valid payment amount is required"));
        }

        if (!paymentMethod) {
            return res.status(400).json(ApiResponse.error("Payment method is required"));
        }

        const assignment = await mongoose.model("Assignment").findById(assignmentId).populate("tenant", "owner");
        if (!assignment) {
            return res.status(404).json(ApiResponse.error("Assignment not found"));
        }

        if (assignment.status !== "Active" && assignment.status !== "Pending Acceptance") {
            return res.status(400).json(ApiResponse.error("Assignment is not active."));
        }

        const tenant = assignment.tenant;

        // Check permission
        if (user.role === "Owner" && assignment.owner?.toString() !== user._id.toString()) {
            return res.status(403).json(ApiResponse.error("Access denied. Assignment does not belong to you."));
        }

        // Check if already fully paid
        const remaining = assignment.securityDeposit?.remainingDeposit || 0;
        if (remaining <= 0) {
            return res.status(400).json(ApiResponse.error("Security deposit is already fully paid"));
        }

        // Validate amount doesn't exceed remaining
        if (amount > remaining) {
            return res.status(400).json(
                ApiResponse.error(`Payment amount (${amount}) exceeds remaining deposit (${remaining})`)
            );
        }



        // Fetch accurate legacy tenant for fallback info
        const legacyTenant = await Tenant.findById(assignment.tenant._id);

        // 🧾 Generate Receipt Number
        const receiptNumber = await generateReceiptNumber(assignment.owner, "SDP", paymentDate || new Date());

        // Create payment record
        const payment = await SecurityDepositPayment.create({
            tenant: assignment.tenant._id,
            flat: assignment.flat,
            assignment: assignment._id, // Add explicit ref linkage
            building: assignment.building,
            owner: assignment.owner,
            manager: assignment.manager,
            paymentDate: paymentDate || new Date(),
            amount,
            paymentMethod,
            transactionId: transactionId || null,
            remarks: remarks || null,
            receivedBy: user.role,
            receiptNumber, // ✅ Save receipt number
        });

        // 🟢 Update assignment security deposit tracking natively
        if (!assignment.securityDeposit) {
            assignment.securityDeposit = { totalDeposit: 0, paidDeposit: 0, remainingDeposit: 0, paymentStatus: "Pending", payments: [] };
        }

        // ✅ Recalculate paidDeposit from actual payment records (self-healing, prevents string concat bugs)
        const allDepositPayments = await SecurityDepositPayment.find({ assignment: assignmentId }).lean();
        const calculatedPaid = allDepositPayments.reduce((sum, p) => sum + Number(p.amount || 0), 0);

        const totalDeposit = Number(assignment.securityDeposit.totalDeposit || 0);
        assignment.securityDeposit.paidDeposit = calculatedPaid;
        assignment.securityDeposit.remainingDeposit = Math.max(0, totalDeposit - calculatedPaid);
        assignment.securityDeposit.paymentStatus = assignment.securityDeposit.remainingDeposit <= 0 ? "Paid" : "Partially Paid";

        // ✅ Use $addToSet to prevent duplicate payment IDs (guards against double-tap / race condition)
        await mongoose.model("Assignment").findByIdAndUpdate(assignmentId, {
            $set: {
                "securityDeposit.paidDeposit": assignment.securityDeposit.paidDeposit,
                "securityDeposit.remainingDeposit": assignment.securityDeposit.remainingDeposit,
                "securityDeposit.paymentStatus": assignment.securityDeposit.paymentStatus,
            },
            $addToSet: { "securityDeposit.payments": payment._id },
        });

        // 🔙 Legacy Fallback: mirror onto Tenant model (also using $addToSet)
        if (legacyTenant) {
            await Tenant.findByIdAndUpdate(legacyTenant._id, {
                $set: {
                    "securityDeposit.totalDeposit": assignment.securityDeposit.totalDeposit,
                    "securityDeposit.paidDeposit": assignment.securityDeposit.paidDeposit,
                    "securityDeposit.remainingDeposit": assignment.securityDeposit.remainingDeposit,
                    "securityDeposit.paymentStatus": assignment.securityDeposit.paymentStatus,
                },
                $addToSet: { "securityDeposit.payments": payment._id },
            });
        }

        return res.status(201).json(
            ApiResponse.success(
                {
                    payment: {
                        paymentId: payment._id,
                        amount: payment.amount,
                        paymentDate: payment.paymentDate,
                        paymentMethod: payment.paymentMethod,
                        transactionId: payment.transactionId,
                    },
                    securityDeposit: {
                        totalDeposit: assignment.securityDeposit.totalDeposit,
                        paidDeposit: assignment.securityDeposit.paidDeposit,
                        remainingDeposit: assignment.securityDeposit.remainingDeposit,
                        paymentStatus: assignment.securityDeposit.paymentStatus,
                    },
                },
                "Security deposit payment added successfully"
            )
        );
    } catch (error) {
        console.error("❌ Error adding security deposit payment:", error);
        return res.status(500).json(ApiResponse.error("Failed to add payment", error.message));
    }
});

export const securityDepositController = {
    getSecurityDepositDetails,
    addSecurityDepositPayment,
};
