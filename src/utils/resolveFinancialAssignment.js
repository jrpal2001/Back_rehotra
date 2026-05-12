import Assignment from "../models/Assignment.model.js";

/**
 * Resolves the financial assignment for a given tenant.
 * If the tenant is the primary (financial owner), it returns their own assignment ID.
 * If the tenant is a roommate, it returns the primary assignment's ID.
 * 
 * @param {String|ObjectId} tenantId 
 * @returns {Promise<ObjectId>} The financial assignment ID
 */
export const resolveFinancialAssignment = async (tenantId) => {
  const assignment = await Assignment.findOne({
    tenant: tenantId,
    status: { $in: ["Active", "Pending Acceptance"] },
  });

  if (!assignment) {
    throw new Error("No active assignment found for tenant");
  }

  if (assignment.isFinancialOwner) {
    return assignment._id;
  }

  return assignment.primaryAssignment;
};
