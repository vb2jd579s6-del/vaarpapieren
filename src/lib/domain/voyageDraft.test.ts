import { describe, expect, it } from "vitest";
import type { SeaService } from "./seaTime";
import { asVoyage, draftFrom, draftProblem } from "./voyageDraft";
import type { VoyageProposal } from "./voyageText";

const service = (vessel: number, on: string, off: string | null): SeaService => ({
  id: vessel, vessel_id: vessel, vessel_name: `Ship ${vessel}`, vessel_type: null, imo_number: null, rank: null, sign_on: on, sign_off: off, notes: null,
  counts_for_internship: 0, planned_sign_off: null, created_at: "", updated_at: "",
});
const services = [service(1, "2026-08-31", null), service(2, "2026-08-03", "2026-08-13")];
const stay = (extra: Partial<VoyageProposal> = {}): VoyageProposal => ({
  kind: "stay", from: { id: 5, name: "Rotterdam" }, to: { id: null, name: "" }, departure: "2026-08-03", departureTime: null, arrival: "2026-08-13", arrivalTime: null,
  open: false, distance: null, notes: "", vesselId: null, source: "text", doubts: [], ...extra,
});
const trip = (extra: Partial<VoyageProposal> = {}) => stay({ kind: "passage", to: { id: 6, name: "Hamburg" }, ...extra });

describe("a draft from text", () => {
  it("belongs to the vessel the user was aboard of then, not to the present one", () => {
    expect(draftFrom(stay(), services, 1)).toMatchObject({ input: { vessel_id: 2, to_port: "Rotterdam", to_port_id: 5, distance_nm: 0, notes: null }, missing: [], doubts: [] });
    expect(draftFrom(stay({ vesselId: 7 }), services, 1).input.vessel_id).toBe(7);
    expect(draftFrom(stay({ departure: "2026-08-20", arrival: "2026-08-22" }), services, 1)).toMatchObject({ input: { vessel_id: 1 }, doubts: ["aboard"] });
  });
  it("tells what is missing", () => {
    expect(draftFrom(trip({ arrival: null }), services, 1).missing).toEqual(["end"]);
    expect(draftFrom(trip({ arrival: null, open: true }), services, 1).missing).toEqual([]);
    expect(draftFrom(trip({ from: { id: null, name: "" }, departure: null, arrival: null }), services, 1).missing).toEqual(["port", "start", "end"]);
  });
});

describe("saving a draft", () => {
  const draft = draftFrom(stay(), services, 1);
  it("is possible when it is complete and new", () => {
    expect(draftProblem(draft, [])).toBeNull();
    // Leaving on the last day of the stay is fine.
    expect(draftProblem(draftFrom(trip({ departure: "2026-08-13", arrival: "2026-08-15" }), services, 1), [asVoyage(draft.input, 1)])).toBeNull();
  });
  it("is not possible twice, nor at the same time as another voyage", () => {
    expect(draftProblem(draft, [asVoyage(draft.input, 1)])).toEqual({ kind: "exists" });
    const other = asVoyage(draftFrom(trip({ departure: "2026-08-10", arrival: "2026-08-15" }), services, 1).input, 9);
    expect(draftProblem(draft, [other])).toEqual({ kind: "overlap", with: other });
  });
  it("is not possible while something is missing or the end is before the start", () => {
    expect(draftProblem(draftFrom(stay({ arrival: null }), services, 1), [])).toEqual({ kind: "missing" });
    expect(draftProblem(draftFrom(trip({ arrival: "2026-08-01" }), services, 1), [])).toEqual({ kind: "backwards" });
  });
});
