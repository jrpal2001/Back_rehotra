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
        const { tenantId } = req.params;

        if (!user || !["Owner", "Manager"].includes(user.role)) {
            return res.status(403).json(ApiResponse.error("Access denied. Only owners/managers can view security deposit."));
        }

        if (!mongoose.Types.ObjectId.isValid(tenantId)) {
            return res.status(400).json(ApiResponse.error("Invalid tenant ID"));
        }

        const tenant = await Tenant.findById(tenantId)
            .select("fullName phone securityDeposit flat building owner")
            .populate("flat", "flatNumber floorLabel")
            .populate("building", "buildingName")
            .populate({
                path: "securityDeposit.payments",
                model: "SecurityDepositPayment",
                select: "paymentDate amount paymentMethod transactionId remarks receivedBy createdAt",
            })
            .lean();

        if (!tenant) {
            return res.status(404).json(ApiResponse.error("Tenant not found"));
        }

        // Check permission
        if (user.role === "Owner" && tenant.owner?.toString() !== user._id.toString()) {
            return res.status(403).json(ApiResponse.error("Access denied. Tenant does not belong to you."));
        }

        const response = {
            tenantId: tenant._id,
            tenantName: tenant.fullName,
            tenantPhone: tenant.phone,
            flat: {
                flatId: tenant.flat?._id,
                flatNumber: tenant.flat?.flatNumber,
                floorLabel: tenant.flat?.floorLabel,
            },
            building: {
                buildingId: tenant.building?._id,
                buildingName: tenant.building?.buildingName,
            },
            securityDeposit: {
                totalDeposit: tenant.securityDeposit?.totalDeposit || 0,
                paidDeposit: tenant.securityDeposit?.paidDeposit || 0,
                remainingDeposit: tenant.securityDeposit?.remainingDeposit || 0,
                paymentStatus: tenant.securityDeposit?.paymentStatus || "Pending",
                paymentHistory: tenant.securityDeposit?.payments || [],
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
        const { tenantId } = req.params;
        const { amount, paymentDate, paymentMethod, transactionId, remarks } = req.body;

        if (!user || !["Owner", "Manager"].includes(user.role)) {
            return res.status(403).json(ApiResponse.error("Access denied. Only owners/managers can add payment."));
        }

        if (!mongoose.Types.ObjectId.isValid(tenantId)) {
            return res.status(400).json(ApiResponse.error("Invalid tenant ID"));
        }

        if (!amount || amount <= 0) {
            return res.status(400).json(ApiResponse.error("Valid payment amount is required"));
        }

        if (!paymentMethod) {
            return res.status(400).json(ApiResponse.error("Payment method is required"));
        }

        const tenant = await Tenant.findById(tenantId);
        if (!tenant) {
            return res.status(404).json(ApiResponse.error("Tenant not found"));
        }

        if (!tenant.isActiveTenant) {
            return res.status(400).json(ApiResponse.error("Tenant is not currently assigned to a flat"));
        }

        // Check permission
        if (user.role === "Owner" && tenant.owner?.toString() !== user._id.toString()) {
            return res.status(403).json(ApiResponse.error("Access denied. Tenant does not belong to you."));
        }

        // Check if already fully paid
        const remaining = tenant.securityDeposit?.remainingDeposit || 0;
        if (remaining <= 0) {
            return res.status(400).json(ApiResponse.error("Security deposit is already fully paid"));
        }

        // Validate amount doesn't exceed remaining
        if (amount > remaining) {
            return res.status(400).json(
                ApiResponse.error(`Payment amount (${amount}) exceeds remaining deposit (${remaining})`)
            );
        }



        // 🧾 Generate Receipt Number
        const receiptNumber = await generateReceiptNumber(tenant.owner, "SDP", paymentDate || new Date());

        // Create payment record
        const payment = await SecurityDepositPayment.create({
            tenant: tenant._id,
            flat: tenant.flat,
            building: tenant.building,
            owner: tenant.owner,
            manager: tenant.manager,
            paymentDate: paymentDate || new Date(),
            amount,
            paymentMethod,
            transactionId: transactionId || null,
            remarks: remarks || null,
            receivedBy: user.role,
            receiptNumber, // ✅ Save receipt number
        });

        // Fetch updated tenant
        const updatedTenant = await Tenant.findById(tenantId)
            .select("securityDeposit")
            .lean();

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
                        totalDeposit: updatedTenant.securityDeposit?.totalDeposit || 0,
                        paidDeposit: updatedTenant.securityDeposit?.paidDeposit || 0,
                        remainingDeposit: updatedTenant.securityDeposit?.remainingDeposit || 0,
                        paymentStatus: updatedTenant.securityDeposit?.paymentStatus || "Pending",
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
