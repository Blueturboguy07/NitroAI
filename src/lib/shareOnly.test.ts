import { describe, expect, it } from "vitest";
import { balanceLine } from "./publik";

const plan = { balanceMicros: 3_120_000, onPlan: true, weekUsedMicros: 1_200_000, weekBudgetMicros: 4_620_000 };

describe("the balance line with a plan", () => {
  it("says the share and no dollar amount", () => {
    expect(balanceLine(plan)).toBe("26% of your plan used");
    /* Response headers name the budget, not the plan. */
    expect(balanceLine({ ...plan, onPlan: undefined })).toBe("26% of your plan used");
  });
  it("names bought extra credit without an amount", () => {
    expect(balanceLine({ ...plan, extraCredit: true })).toBe("26% of your plan used, and you have extra credit");
  });
  it("says words when there is no share", () => {
    expect(balanceLine({ ...plan, weekBudgetMicros: null })).toBe("Your publik plan is active");
  });
  it("keeps the dollar balance with no plan", () => {
    expect(balanceLine({ balanceMicros: 3_120_000, onPlan: false, weekBudgetMicros: null })).toBe("$3.12 left");
  });
});
