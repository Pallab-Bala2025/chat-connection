import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../../../generated/prisma/client";
export function createDb(connectionString: string, maxConnections = 10) {
  return new PrismaClient({
    adapter: new PrismaPg({
      connectionString,
      max: maxConnections,
      connectionTimeoutMillis: 5000,
    }),
  });
}
export type DB = ReturnType<typeof createDb>;
