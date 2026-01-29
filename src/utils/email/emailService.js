// src/utils/email/emailService.js
// 📧 Email service using Nodemailer for sending complaints and suggestions

import nodemailer from "nodemailer";

// Create reusable transporter
const createTransporter = () => {
  return nodemailer.createTransport({
    service: "gmail",
    auth: {
      user: process.env.EMAIL_USER,
      pass: process.env.EMAIL_APP_PASSWORD, // Use Gmail App Password
    },
  });
};

/**
 * Send email for complaint or suggestion
 * @param {Object} options - Email options
 * @param {string} options.type - 'Complaint' or 'Suggestion'
 * @param {string} options.subject - Email subject
 * @param {string} options.message - Email body message
 * @param {string} options.senderName - Name of the person sending
 * @param {string} options.senderEmail - Email of the person sending
 * @param {string} options.senderPhone - Phone of the person sending
 * @param {string} options.userRole - Role (Owner/Manager/Tenant)
 */
export const sendFeedbackEmail = async (options) => {
  const {
    type,
    subject,
    message,
    senderName,
    senderEmail,
    senderPhone,
    userRole,
    category,
  } = options;

  const transporter = createTransporter();

  const emailHtml = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
      <h2 style="color: ${type === 'Complaint' ? '#dc3545' : '#28a745'};">
        New ${type} 
      </h2>
      
      <table style="width: 100%; border-collapse: collapse; margin: 20px 0;">
        <tr>
          <td style="padding: 10px; border: 1px solid #ddd; background: #f8f9fa; width: 150px;"><strong>Type</strong></td>
          <td style="padding: 10px; border: 1px solid #ddd;">${type}</td>
        </tr>
        <tr>
          <td style="padding: 10px; border: 1px solid #ddd; background: #f8f9fa;"><strong>From</strong></td>
          <td style="padding: 10px; border: 1px solid #ddd;">${senderName} (${userRole})</td>
        </tr>
        <tr>
          <td style="padding: 10px; border: 1px solid #ddd; background: #f8f9fa;"><strong>Email</strong></td>
          <td style="padding: 10px; border: 1px solid #ddd;">${senderEmail}</td>
        </tr>
        <tr>
          <td style="padding: 10px; border: 1px solid #ddd; background: #f8f9fa;"><strong>Phone</strong></td>
          <td style="padding: 10px; border: 1px solid #ddd;">${senderPhone || 'N/A'}</td>
        </tr>
        <tr>
          <td style="padding: 10px; border: 1px solid #ddd; background: #f8f9fa;"><strong>Subject</strong></td>
          <td style="padding: 10px; border: 1px solid #ddd;">${subject}</td>
        </tr>
      </table>
      
      <div style="margin: 20px 0; padding: 15px; background: #f8f9fa; border-left: 4px solid ${type === 'Complaint' ? '#dc3545' : '#28a745'};">
        <strong>Message:</strong>
        <p style="margin: 10px 0 0 0; white-space: pre-wrap;">${message}</p>
      </div>
    </div>
  `;

  const mailOptions = {
    from: `"Rehotra Support" <${process.env.EMAIL_USER}>`,
    to: process.env.SUPPORT_EMAIL || process.env.EMAIL_USER,
    cc: senderEmail, // ✅ CC sender so they get a copy of their complaint
    replyTo: senderEmail,
    subject: `[${type}] ${subject}`,
    html: emailHtml,
    text: `New ${type}\n\nFrom: ${senderName} (${userRole})\nEmail: ${senderEmail}\nPhone: ${senderPhone || 'N/A'}\nSubject: ${subject}\n\nMessage:\n${message}`,
  };

  return transporter.sendMail(mailOptions);
};

export default { sendFeedbackEmail };
