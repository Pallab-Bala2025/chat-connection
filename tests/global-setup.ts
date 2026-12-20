import { startDatabase } from "../scripts/database";
import type { TestProject } from "vitest/node";
export default async function setup(project: TestProject) {
  const db = await startDatabase(true);
  project.provide("databaseUrl", db.url);
  return () => db.stop();
}
declare module "vitest" {
  export interface ProvidedContext {
    databaseUrl: string;
  }
}
