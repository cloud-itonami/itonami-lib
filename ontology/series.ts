import { defineObject } from "@osdk/maker";

const stringProperty = () => ({ type: "string" as const });

export const seriesAppRecord = defineObject({
  apiName: "SeriesAppRecord",
  displayName: "Series App Record",
  pluralDisplayName: "Series App Records",
  primaryKeyPropertyApiName: "appId",
  titlePropertyApiName: "title",
  properties: {
    appId: stringProperty(),
    title: stringProperty(),
    classification: stringProperty(),
    source: stringProperty(),
    version: stringProperty(),
    descriptorJson: stringProperty(),
    sourcesJson: stringProperty(),
  },
});

export const seriesConsoleView = defineObject({
  apiName: "SeriesConsoleView",
  displayName: "Series Console View",
  pluralDisplayName: "Series Console Views",
  primaryKeyPropertyApiName: "appId",
  titlePropertyApiName: "appId",
  properties: {
    appId: stringProperty(),
    dataMode: stringProperty(),
    sourcePath: stringProperty(),
    sampleJson: stringProperty(),
  },
});
