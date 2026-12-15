import { expect, it } from "vitest";
import { parseMeasurements } from "./stitching";

it("parses measurement lines in common formats", () => {
  expect(parseMeasurements("Chest: 40\nLength 42\nSleeve:23\n\nWaist = 34 in\nnovalue")).toEqual([
    { name: "Chest", value: "40" },
    { name: "Length", value: "42" },
    { name: "Sleeve", value: "23" },
    { name: "Waist", value: "34 in" },
  ]);
});
