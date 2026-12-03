import { createClient } from "@osdk/client";
import { SeriesAppRecord, SeriesConsoleView } from "../.generated/sdk/index.js";

export { SeriesAppRecord, SeriesConsoleView };

/** Explicit host-side connection. The offline series viewer never calls this. */
export function createSeriesReader(...connection: Parameters<typeof createClient>) {
  const client = createClient(...connection);
  return {
    getAppRecord(appId: string) {
      return client(SeriesAppRecord).fetchOne(appId);
    },
    async getConsoleSample(appId: string) {
      const sample = await client(SeriesConsoleView).fetchOne(appId);
      if (sample.dataMode !== "sample") {
        throw new Error("SeriesConsoleView does not contain a console sample");
      }
      return { dataMode: "sample" as const, record: sample };
    },
  };
}
