import { describe, expect, it } from "vitest";
import { graphemes, normalizeUsername, passwordProblem, usernameProblem } from "@/lib/credentials";

describe("normalizeUsername", () => {
  it("trims, NFKC-normalizes and lowercases, matching the old email mapping", () => {
    expect(normalizeUsername("  User@Example.COM ")).toBe("user@example.com");
    expect(normalizeUsername("ｆｕｌｌｗｉｄｔｈ")).toBe("fullwidth");
  });
});

describe("usernameProblem", () => {
  it("requires at least 8 characters", () => {
    expect(usernameProblem("seven77")).toBe("Username must be at least 8 characters.");
    expect(usernameProblem("eight888")).toBeNull();
  });

  it("caps the length at 254", () => {
    expect(usernameProblem("a".repeat(254))).toBeNull();
    expect(usernameProblem("a".repeat(255))).toBe("Username must be at most 254 characters.");
  });
});

describe("passwordProblem", () => {
  it("requires at least 20 characters", () => {
    expect(passwordProblem("abcdefghijklmnopqrs")).toBe("Password must be at least 20 characters.");
    expect(passwordProblem("abcdefghijklmnopqrst")).toBeNull();
  });

  it("requires at least 8 distinct characters", () => {
    expect(passwordProblem("abcdefg".repeat(3))).toBe("Password must use at least 8 different characters.");
    expect(passwordProblem("abcdefgh".repeat(3))).toBeNull();
  });

  it("counts an emoji as one character", () => {
    expect(graphemes("👍🏽a")).toHaveLength(2);
    expect(passwordProblem("👍🏽".repeat(10) + "abcdefghi")).toBe("Password must be at least 20 characters.");
  });
});
