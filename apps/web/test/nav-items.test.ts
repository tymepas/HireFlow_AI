import { describe, expect, it } from "vitest";
import { isActivePath, NAV_ITEMS } from "@/components/shell/nav-items";

const activeOn = (pathname: string) =>
  NAV_ITEMS.filter((item) => isActivePath(item.href, pathname)).map((item) => item.label);

describe("isActivePath", () => {
  it("selects Dashboard on its own page, not on the public landing page", () => {
    expect(activeOn("/dashboard")).toEqual(["Dashboard"]);
    expect(activeOn("/")).toEqual([]);
  });

  it("selects a section on its own page and the pages below it", () => {
    expect(activeOn("/jobs")).toEqual(["Jobs"]);
    expect(activeOn("/jobs/123")).toEqual(["Jobs"]);
  });

  it("does not match a path that only starts with the same letters", () => {
    expect(activeOn("/jobs-archive")).toEqual([]);
  });
});
