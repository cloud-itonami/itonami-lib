import { defineCreateObjectAction, defineObject } from "@osdk/maker";

const text = () => ({ type: "string" as const });

export const review = defineObject({
  apiName: "TemplateReview",
  displayName: "Template Review",
  pluralDisplayName: "Template Reviews",
  primaryKeyPropertyApiName: "reviewId",
  titlePropertyApiName: "summary",
  properties: { reviewId: text(), summary: text() },
});

export const createReview = defineCreateObjectAction({
  objectType: review,
  apiName: "create-review",
  displayName: "Create Review",
  primaryKeyOption: "userInput",
});
