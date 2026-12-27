import mongoose from "mongoose";

let pendingConnection: Promise<typeof mongoose> | null = null;

export async function connectDatabase(uri: string): Promise<typeof mongoose> {
  if (mongoose.connection.readyState === 1) {
    return mongoose;
  }
  if (pendingConnection !== null) {
    return pendingConnection;
  }
  const connectionPromise = mongoose.connect(uri).catch((error: unknown) => {
    pendingConnection = null;
    throw error;
  });
  pendingConnection = connectionPromise;
  return connectionPromise;
}

export async function disconnectDatabase(): Promise<void> {
  pendingConnection = null;
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}
