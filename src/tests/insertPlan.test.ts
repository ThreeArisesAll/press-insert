import { describe, expect, it } from "vitest";
import contractCases from "../../tests/contracts/insert-plan.json";
import { createInsertPlan, type InsertPlanEntry, type InsertPlanPart } from "../utils/insertPlan";

interface InsertPlanContractCase {
  name: string;
  parts: InsertPlanPart[];
  separator: string;
  sentenceEnd: string;
  expected: InsertPlanEntry[];
}

describe("insert plan contract", () => {
  for (const contractCase of contractCases as InsertPlanContractCase[]) {
    it(contractCase.name, () => {
      expect(createInsertPlan(contractCase.parts, contractCase.separator, contractCase.sentenceEnd)).toEqual(
        contractCase.expected,
      );
    });
  }
});
