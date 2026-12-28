/**
 * @lector/persistence
 * Infrastructure adapter for MongoDB Atlas via Mongoose.
 * MongoDB ObjectIds and Mongoose models remain encapsulated in this package.
 */
export {
  DatabaseConnectionError,
  SERVERLESS_MONGOOSE_OPTIONS,
  STATEFUL_MONGOOSE_OPTIONS,
  _resetConnectionCacheForTesting,
  connectDatabase,
  disconnectDatabase,
  getDefaultMongooseOptions,
  isServerlessRuntime,
  maskMongoUri,
  type ConnectDatabaseOptions,
  type DatabaseConnectionErrorOptions,
  type DatabaseLogger,
  type DatabaseRuntimeMode,
} from "./connection.js";
export {
  checkDatabaseHealth,
  pingDatabase,
  type DatabaseHealthDetails,
  type DatabaseHealthStatus,
  type PingableConnection,
  type PingableDb,
} from "./health.js";
export * from "./migrations/index.js";
export * from "./models/index.js";
export * from "./repositories/index.js";
