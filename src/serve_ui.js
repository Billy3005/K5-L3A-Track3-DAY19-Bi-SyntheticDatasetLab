import { startAppServer } from './webapp.js';

const port = Number(process.env.PORT || 3019);
const server = await startAppServer({ port });
console.log(`Lab 19 Constrained Cart UI running at ${server.baseUrl}/task/0`);
