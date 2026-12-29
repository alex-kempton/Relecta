import { expect, test } from "vitest";
import { ago } from "./ui";

test("says how long ago something was", () => {
  const now = Date.parse("2027-01-08T12:00:00Z");
  const at = (time: string) => ago(time, now);
  expect(at("2027-01-08T11:59:40Z")).toBe("just now");
  expect(at("2027-01-08T12:05:00Z")).toBe("just now");
  expect(at("2027-01-08T11:20:00Z")).toBe("40 minutes ago");
  expect(at("2027-01-08T09:00:00Z")).toBe("3 hours ago");
  expect(at("2027-01-07T11:00:00Z")).toBe("yesterday");
  expect(at("2027-01-05T11:00:00Z")).toBe("3 days ago");
});
