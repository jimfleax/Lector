/**
 * @lector/persistence
 * Infrastructure adapter for MongoDB Atlas via Mongoose.
 * MongoDB ObjectIds and Mongoose models remain encapsulated in this package.
 */
export { connectDatabase, disconnectDatabase } from "./connection.js";
export {
  pingDatabase,
  type DatabaseHealthStatus,
  type PingableConnection,
  type PingableDb,
} from "./health.js";
export * from "./migrations/index.js";
export * from "./models/index.js";
export * from "./repositories/index.js";
