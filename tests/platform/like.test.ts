import { describe, expect, it } from "vitest";
import { escapeLike } from "@/lib/platform/like";

describe("escapeLike", () => {
  it("escapes wildcards and the escape character", () => {
    expect(escapeLike("a_b%c\\d")).toBe("a\\_b\\%c\\\\d");
  });

  it("leaves ordinary text alone", () => {
    expect(escapeLike("deploy gagal")).toBe("deploy gagal");
  });
});
