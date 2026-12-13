// MongoDB connection. Tests (NODE_ENV=test) always use the parking_test database,
// so they can never touch parking_dev or the demo data.
import mongoose from 'mongoose';
import { config } from './config.js';

export function resolveMongoUri(uri = config.mongoUri, nodeEnv = config.nodeEnv) {
  if (nodeEnv !== 'test') return uri;
  const url = new URL(uri);
  url.pathname = '/parking_test';
  return url.toString();
}

export async function connectDb() {
  await mongoose.connect(resolveMongoUri(), { serverSelectionTimeoutMS: 10000 });
  return mongoose.connection;
}

export async function disconnectDb() {
  await mongoose.disconnect();
}
