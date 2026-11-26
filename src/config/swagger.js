import swaggerJSDoc from 'swagger-jsdoc';
import dotenv from 'dotenv';
import { allPaths, allSchemas } from '../docs/index.js';

dotenv.config();
const port = process.env.PORT || 5000;

const swaggerDefinition = {
  openapi: '3.0.0',
  info: {
    title: 'Rehotra API Documentation',
    version: '2.0.0',
    description: `
## Rehotra Backend API Specification (Phase-2)
Comprehensive documentation for developers, frontend engineers, and mobile app teams.

### Features Covered:
- **Authentication & User Management**: Owner, Manager, Tenant registration, OTP flow, JWT sessions.
- **Flat Assignment & Tenancy**: Assigning flats to tenants/bachelors, room-mates, conditions handshake, and unassignment.
- **Expense Tracking**: Itemized expenses for Flats, Leases, and PG check-ins.
- **PG Living & Bed Allocation**: PG hostel onboarding, bed assignment, room transfer preview/schedule, cyclic billing, and meal opt-outs.
- **Rent Collections & Payments**: Current rent check, backdated payments, month-wise rent generation, discounts, and deposit receipts.
- **Financial & Audit Reports**: Consolidated and building-wise reports for rents, tenants, deposits, and settlements.
- **Admin System**: Operations dashboard, user blocking, approvals, notifications broadcast.
- **Building & Flat Management**: Floor planning, unit vacancy tracking, to-let marketplace listings.
- **Lease Lifecycle**: Long-term lease agreements, maintenance payments, deposits, deductions.
- **Value-Added Services**: Nearby handyman / service providers, property sales, settlements.

### Authentication:
All protected endpoints require a valid JWT token in the Authorization header:
\`\`\`
Authorization: Bearer <your_jwt_token>
\`\`\`
Use the **Authorize** button above to authenticate requests in this UI.
    `,
  },
  servers: [
    {
      url: `http://localhost:${port}/rehotra/api`,
      description: `Local development server (Port ${port})`,
    },
    {
      url: '/rehotra/api',
      description: 'Current environment server (relative path)',
    },
  ],
  tags: [
    { name: 'Auth & Users', description: 'User login, registration, OTP verification, and profiles' },
    { name: 'Flat Assignment & Tenancy', description: 'Assign flat to tenant/roommates, agreement uploads, conditions handshake, and unassignment' },
    { name: 'Expenses', description: 'Expenditure tracking for Flats, Leases, and PG Living check-ins' },
    { name: 'Rent & Payments', description: 'Rent collection, backdated payments, monthly rent generation, discounts, and security deposits' },
    { name: 'Financial & Audit Reports', description: 'Comprehensive reports for buildings, tenants, rents, security deposits, and settlements' },
    { name: 'PG Assignment & Tenancy', description: 'PG bed assignments, empty bed queries, room transfers (preview/schedule), and check-outs' },
    { name: 'PG Management', description: 'Hostel buildings, rooms, billing cycles, weekly food menus, meal opt-outs, and complaints' },
    { name: 'Building', description: 'Property onboarding, floor layouts, and building details' },
    { name: 'Flat', description: 'Flat creation, vacancy tracking, and to-let listings' },
    { name: 'Lease System', description: 'Long-term lease contracts, monthly maintenance, and lease settlements' },
    { name: 'Admin', description: 'Platform administration, verification, and dashboard analytics' },
    { name: 'Services', description: 'On-demand service providers (plumbing, electrical, cleaning)' },
    { name: 'Sell & Properties', description: 'Direct property and land sale listings' },
    { name: 'Settlement', description: 'Security deposit calculation, disputes, and refunds' },
    { name: 'Visit Requests', description: 'Scheduling and tracking visits to available properties' },
    { name: 'Feedback & Complaints', description: 'Tenant complaints and platform suggestions' },
    { name: 'Notifications', description: 'Firebase Cloud Messaging (FCM) notifications' },
    { name: 'Location', description: 'Pincode validation and geographical coordinates' },
    { name: 'Demo Images', description: 'Sample floor plans and property imagery' },
  ],
  paths: allPaths,
  components: {
    securitySchemes: {
      bearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
        description: 'Enter your JWT token as: Bearer <token>',
      },
    },
    schemas: allSchemas,
  },
};

const options = {
  swaggerDefinition,
  apis: [
    './src/routes/**/*.js',
    './src/lease/**/*.js',
    './src/pg/**/*.js',
    './src/firebase/**/*.js',
    './src/app.js',
  ],
};

const swaggerSpec = swaggerJSDoc(options);

export default swaggerSpec;
