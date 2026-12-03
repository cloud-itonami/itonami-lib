import { fireEvent, render, screen, within } from "@testing-library/react";
import { OsdkProvider } from "@osdk/react";
import { OsdkThemeProvider } from "@osdk/react-components/experimental/theme";
import { expect, it, vi } from "vitest";
import { createMockClient } from "../src/mock-client";
import { Review } from "../src/Review";

function renderReview() {
  const apply = vi.fn();
  const client = createMockClient(apply);
  render(<OsdkProvider client={client}><OsdkThemeProvider><Review /></OsdkThemeProvider></OsdkProvider>);
  return {
    apply,
    input: screen.getByRole("textbox", { name: "Review summary" }),
    preview: screen.getByRole("button", { name: "Preview review" }),
  };
}

it("validates without applying, supports cancellation, and applies the reviewed parameters once", async () => {
  const { apply, input, preview } = renderReview();
  fireEvent.change(input, { target: { value: " First review " } });
  fireEvent.click(preview);
  const dialog = await screen.findByRole("dialog", { name: "Apply this review?" });
  expect(within(dialog).getByText("First review")).toBeVisible();
  expect(apply).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
  expect(dialog).not.toBeVisible();
  expect(apply).not.toHaveBeenCalled();

  fireEvent.click(preview);
  const reopened = await screen.findByRole("dialog", { name: "Apply this review?" });
  const applyButton = within(reopened).getByRole("button", { name: "Apply review" });
  // Even a synthetic edit while the modal is open cannot replace the validated payload.
  fireEvent.change(input, { target: { value: "Changed after validation" } });
  fireEvent.click(applyButton);
  fireEvent.click(applyButton);
  expect(await screen.findByText("Review applied in this session: First review")).toBeVisible();
  expect(apply).toHaveBeenCalledExactlyOnceWith("First review");
});

it("suppresses composing Enter, rejects invalid input, and can switch the system theme", async () => {
  const { apply, input, preview } = renderReview();
  fireEvent.compositionStart(input);
  fireEvent.keyDown(input, { key: "Enter", isComposing: true });
  fireEvent.click(preview);
  expect(preview).toHaveAttribute("aria-disabled", "false");
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.compositionEnd(input);
  fireEvent.keyDown(input, { key: "Enter", keyCode: 229 });
  expect(preview).toHaveAttribute("aria-disabled", "false");
  fireEvent.keyDown(input, { key: "Enter" });
  expect(await screen.findByText("Enter a review summary of 1–180 characters.")).toBeVisible();
  expect(input).toHaveFocus();
  expect(apply).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Use dark theme" }));
  expect(document.documentElement).toHaveAttribute("data-bp-color-scheme", "dark");
});
