import { describe, expect, it } from "vitest";
import { applyNoteChanges, channelName, detachedUrl, diffNotes, isEnvelope, parseRole, viewerUrl } from "../src/session/protocol";

const SID = "0f8fad5b-d9cb-469f-a165-70867728950e";

describe("parseRole", () => {
  it("recognises detached pane windows", () => {
    expect(parseRole(`?pane=notes&session=${SID}`)).toEqual({ kind: "detached", pane: "notes", sessionId: SID });
    expect(parseRole(`?pane=pdf&session=${SID}`)).toEqual({ kind: "detached", pane: "pdf", sessionId: SID });
  });
  it("falls back to main for anything else", () => {
    expect(parseRole("")).toEqual({ kind: "main" });
    expect(parseRole(`?pane=other&session=${SID}`)).toEqual({ kind: "main" });
    expect(parseRole("?pane=notes&session=bad<id>")).toEqual({ kind: "main" });
  });
  it("recognises the full-view window and round-trips viewerUrl", () => {
    expect(parseRole(`?view=full&session=${SID}`)).toEqual({ kind: "viewer", sessionId: SID });
    expect(parseRole(viewerUrl("/pdf-reviewer/", SID).split("/pdf-reviewer/")[1])).toEqual({ kind: "viewer", sessionId: SID });
    expect(parseRole("?view=full")).toEqual({ kind: "main" });
    expect(parseRole("?view=full&session=bad<id>")).toEqual({ kind: "main" });
    expect(parseRole(`?view=other&session=${SID}`)).toEqual({ kind: "main" });
  });
  it("recognises incoming document windows", () => {
    expect(parseRole(`?open=${SID}`)).toEqual({ kind: "incoming", nonce: SID });
  });
  it("round-trips detachedUrl", () => {
    expect(parseRole(detachedUrl("/pdf-reviewer/", "notes", SID).split("/pdf-reviewer/")[1])).toEqual({
      kind: "detached",
      pane: "notes",
      sessionId: SID,
    });
  });
});

describe("notes diff", () => {
  it("reports changed, added and removed pages and applies them", () => {
    const a = new Map([
      [1, "a"],
      [2, "b"],
    ]);
    const b = new Map([
      [1, "a"],
      [3, "c"],
    ]);
    const d = diffNotes(a, b);
    expect(d).toEqual([
      [3, "c"],
      [2, null],
    ]);
    expect([...applyNoteChanges(a, d)]).toEqual([...b]);
  });
  it("returns the same Map when nothing changes", () => {
    const a = new Map([[1, "a"]]);
    expect(applyNoteChanges(a, [[1, "a"], [2, null]])).toBe(a);
  });
});

describe("naming and envelopes", () => {
  it("uses the §12.2 channel prefix", () => {
    expect(channelName(SID)).toBe(`pdf-reviewer:review-${SID}`);
  });
  it("accepts only namespaced messages", () => {
    expect(isEnvelope({ ns: "pdf-reviewer", from: "x", type: "heartbeat", pane: null })).toBe(true);
    expect(isEnvelope({ type: "heartbeat" })).toBe(false);
    expect(isEnvelope(null)).toBe(false);
  });
});
