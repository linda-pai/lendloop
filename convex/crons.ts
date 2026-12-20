import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

// Forget expired JWT ids and surface claims n8n never finished.
crons.interval("automation cleanup", { hours: 1 }, internal.automation.cleanup);

export default crons;
