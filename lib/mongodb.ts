import mongoose from "mongoose";
import { resolveMongoDatabaseName } from "@/lib/config/mongodb";

const MONGODB_URI = process.env.MONGODB_URI;
const MONGODB_DB_NAME = process.env.MONGODB_DB_NAME?.trim();

if (!MONGODB_URI) {
  throw new Error("MONGODB_URI가 .env.local에 설정되지 않았습니다.");
}

declare global {
  var mongooseCache:
    | {
        conn: typeof mongoose | null;
        promise: Promise<typeof mongoose> | null;
      }
    | undefined;
}

let cached = global.mongooseCache;

if (!cached) {
  cached = global.mongooseCache = { conn: null, promise: null };
}

export default async function connectDB() {
  if (cached!.conn) return cached!.conn;

  if (!cached!.promise) {
    cached!.promise = mongoose
      .connect(MONGODB_URI!, {
        dbName: resolveMongoDatabaseName(MONGODB_URI!, MONGODB_DB_NAME),
        serverSelectionTimeoutMS: 5000,
      })
      .catch((error) => {
        cached!.promise = null;
        throw error;
      });
  }

  cached!.conn = await cached!.promise;
  return cached!.conn;
}
