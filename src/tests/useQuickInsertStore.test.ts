import { describe, it, expect, beforeEach } from "vitest";
import { useQuickInsertStore } from "../store/useQuickInsertStore";

describe("useQuickInsertStore — combo insert support", () => {
  beforeEach(() => {
    useQuickInsertStore.getState().returnToNormal();
    useQuickInsertStore.getState().clearConfirmedIds();
  });

  it("starts with empty confirmedIds", () => {
    expect(useQuickInsertStore.getState().confirmedIds).toEqual([]);
  });

  it("addConfirmedId appends to the list", () => {
    useQuickInsertStore.getState().addConfirmedId(1);
    useQuickInsertStore.getState().addConfirmedId(2);
    expect(useQuickInsertStore.getState().confirmedIds).toEqual([1, 2]);
  });

  it("removeLastConfirmedId removes the last entry", () => {
    useQuickInsertStore.getState().addConfirmedId(1);
    useQuickInsertStore.getState().addConfirmedId(2);
    useQuickInsertStore.getState().removeLastConfirmedId();
    expect(useQuickInsertStore.getState().confirmedIds).toEqual([1]);
  });

  it("removeLastConfirmedId is a no-op when empty", () => {
    useQuickInsertStore.getState().removeLastConfirmedId();
    expect(useQuickInsertStore.getState().confirmedIds).toEqual([]);
  });

  it("clearConfirmedIds empties the list", () => {
    useQuickInsertStore.getState().addConfirmedId(1);
    useQuickInsertStore.getState().addConfirmedId(2);
    useQuickInsertStore.getState().clearConfirmedIds();
    expect(useQuickInsertStore.getState().confirmedIds).toEqual([]);
  });

  it("returnToNormal clears confirmedIds", () => {
    useQuickInsertStore.getState().addConfirmedId(1);
    useQuickInsertStore.getState().activateInputMode();
    useQuickInsertStore.getState().returnToNormal();
    expect(useQuickInsertStore.getState().confirmedIds).toEqual([]);
  });

  it("activateInputMode clears confirmedIds for a fresh session", () => {
    useQuickInsertStore.getState().addConfirmedId(1);
    useQuickInsertStore.getState().activateInputMode();
    expect(useQuickInsertStore.getState().confirmedIds).toEqual([]);
  });

  it("addConfirmedId clears errors", () => {
    useQuickInsertStore.getState().setError({ key: "test" });
    useQuickInsertStore.getState().addConfirmedId(1);
    expect(useQuickInsertStore.getState().error).toBeNull();
  });
});
