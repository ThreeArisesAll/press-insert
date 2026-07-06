import { describe, it, expect, beforeEach } from "vitest";
import { useQuickInsertStore } from "../store/useQuickInsertStore";

describe("useQuickInsertStore — combo insert support", () => {
  beforeEach(() => {
    useQuickInsertStore.getState().returnToNormal();
    useQuickInsertStore.getState().clearConfirmedTokens();
  });

  it("starts with empty confirmedTokens", () => {
    expect(useQuickInsertStore.getState().confirmedTokens).toEqual([]);
  });

  it("addConfirmedToken appends to the list", () => {
    useQuickInsertStore.getState().addConfirmedToken("1");
    useQuickInsertStore.getState().addConfirmedToken("2");
    expect(useQuickInsertStore.getState().confirmedTokens).toEqual(["1", "2"]);
  });

  it("removeLastConfirmedToken removes the last entry", () => {
    useQuickInsertStore.getState().addConfirmedToken("1");
    useQuickInsertStore.getState().addConfirmedToken("2");
    useQuickInsertStore.getState().removeLastConfirmedToken();
    expect(useQuickInsertStore.getState().confirmedTokens).toEqual(["1"]);
  });

  it("removeLastConfirmedToken is a no-op when empty", () => {
    useQuickInsertStore.getState().removeLastConfirmedToken();
    expect(useQuickInsertStore.getState().confirmedTokens).toEqual([]);
  });

  it("clearConfirmedTokens empties the list", () => {
    useQuickInsertStore.getState().addConfirmedToken("1");
    useQuickInsertStore.getState().addConfirmedToken("2");
    useQuickInsertStore.getState().clearConfirmedTokens();
    expect(useQuickInsertStore.getState().confirmedTokens).toEqual([]);
  });

  it("returnToNormal clears confirmedTokens", () => {
    useQuickInsertStore.getState().addConfirmedToken("1");
    useQuickInsertStore.getState().activateInputMode();
    useQuickInsertStore.getState().returnToNormal();
    expect(useQuickInsertStore.getState().confirmedTokens).toEqual([]);
  });

  it("activateInputMode clears confirmedTokens for a fresh session", () => {
    useQuickInsertStore.getState().addConfirmedToken("1");
    useQuickInsertStore.getState().activateInputMode();
    expect(useQuickInsertStore.getState().confirmedTokens).toEqual([]);
  });

  it("addConfirmedToken clears errors", () => {
    useQuickInsertStore.getState().setError({ key: "test" });
    useQuickInsertStore.getState().addConfirmedToken("1");
    expect(useQuickInsertStore.getState().error).toBeNull();
  });
});
