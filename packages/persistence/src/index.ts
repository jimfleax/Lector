/**
 * @lector/persistence
 * Infrastructure adapter for MongoDB Atlas via Mongoose.
 * MongoDB ObjectIds and Mongoose models remain encapsulated in this package.
 */
import mongoose from "mongoose";

export async function connectDatabase(uri: string): Promise<typeof mongoose> {
  if (mongoose.connection.readyState === 1) {
    return mongoose;
  }
  return mongoose.connect(uri);
}

export async function disconnectDatabase(): Promise<void> {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}
