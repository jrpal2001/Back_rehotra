import { commonSchemas } from './schemas.js';
import { authPaths } from './auth.docs.js';
import { adminPaths } from './admin.docs.js';
import { buildingPaths } from './building.docs.js';
import { flatPaths } from './flat.docs.js';
import { leasePaths } from './lease.docs.js';
import { pgPaths } from './pg.docs.js';
import { assignmentPaths } from './assignment.docs.js';
import { expensePaths } from './expense.docs.js';
import { rentPaths } from './rent.docs.js';
import { commonPaths } from './common.docs.js';

export const allPaths = {
  ...authPaths,
  ...adminPaths,
  ...buildingPaths,
  ...flatPaths,
  ...assignmentPaths,
  ...expensePaths,
  ...rentPaths,
  ...pgPaths,
  ...leasePaths,
  ...commonPaths,
};

export const allSchemas = {
  ...commonSchemas,
};
