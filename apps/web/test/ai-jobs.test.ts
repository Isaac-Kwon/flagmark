import { emptyHarness } from "../src/ai/agent/harnessConfig";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AiError, splitThink } from "../src/ai/client";
import { providerFromPreset, AI_PRESETS } from "../src/ai/config";
import { aiConfig } from "../src/ai/store";
import {
  _resetJobsForTests,
  clearFinished,
  dispatchLocal,
  enqueue,
  jobById,
  jobCounts,
  jobHost,
  jobs,
  registerJobKind,
  type RunCtl,
} from "../src/ai/jobs";

const ollama = AI_PRESETS.find((p) => p.id === "ollama")!;
const provA = { ...providerFromPreset(ollama, "pa"), model: "m-a" };
const provB = { ...providerFromPreset(ollama, "pb"), model: "m-b" };

/** A controllable runner: each started job waits until the test resolves or rejects it. */
function deferredKind() {
  const pending = new Map<string, { resolve: () => void; reject: (e: unknown) => void; ctl: RunCtl<{ n: number; out?: string }> }>();
  registerJobKind<{ n: number; out?: string }>({
    kind: "ask",
    run: (ctl) =>
      new Promise<void>((resolve, reject) => {
        pending.set(String(ctl.data().n), { resolve, reject, ctl });
        ctl.signal.addEventListener("abort", () => reject(new AiError("aborted", "Cancelled")));
      }),
    reset: (d) => ({ n: d.n }),
    act: (ctx, name, args) => {
      if (name === "apply") ctx.setNote({ kind: "info", text: `applied ${String(args)}` });
    },
  });
  return pending;
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("AI job queue", () => {
  beforeEach(() => {
    _resetJobsForTests();
    aiConfig.value = { providers: [provA, provB], defaultId: null, quickAccess: { contextMenu: false, selection: false }, tasks: {}, translateTargets: [], explore: false, harness: emptyHarness() };
    jobHost.docSha = () => "sha1";
  });
  afterEach(() => _resetJobsForTests());

  it("runs one job per provider at a time, in queue order, and others in parallel", async () => {
    const pending = deferredKind();
    const spec = (n: number, provider = provA) => ({ kind: "ask" as const, title: "t", subtitle: "", page: 1, provider, data: { n } });
    const a1 = enqueue(spec(1));
    const a2 = enqueue(spec(2));
    const b1 = enqueue(spec(3, provB));
    await flush();
    expect(jobById(a1)!.status).toBe("running");
    expect(jobById(a2)!.status).toBe("queued");
    expect(jobById(b1)!.status).toBe("running");
    expect(jobCounts.value).toMatchObject({ running: 2, queued: 1 });

    pending.get("1")!.ctl.setText("partial");
    pending.get("1")!.ctl.setThinking("hmm");
    pending.get("1")!.ctl.addUsage({ model: "m-a", input: 3, output: 4 });
    pending.get("1")!.ctl.addUsage({ model: "m-a", input: 1, output: 1 });
    expect(jobById(a1)).toMatchObject({ text: "partial", thinking: "hmm", usage: { input: 4, output: 5 } });
    pending.get("1")!.resolve();
    await flush();
    expect(jobById(a1)!.status).toBe("done");
    expect(jobById(a2)!.status).toBe("running");
    expect(jobCounts.value.unseen).toBe(1);
  });

  it("maps errors and cancellation, and retries with reset data", async () => {
    const pending = deferredKind();
    const id = enqueue({ kind: "ask", title: "t", subtitle: "", page: null, provider: provA, data: { n: 1 } });
    await flush();
    pending.get("1")!.ctl.patchData((d) => ({ ...d, out: "x" }));
    pending.get("1")!.reject(new AiError("auth", "bad key"));
    await flush();
    expect(jobById(id)).toMatchObject({ status: "error", error: { kind: "auth", message: "bad key" } });

    await dispatchLocal(id, { type: "retry" });
    await flush();
    expect(jobById(id)).toMatchObject({ status: "running", error: null, data: { n: 1 } });
    await dispatchLocal(id, { type: "cancel" });
    await flush();
    expect(jobById(id)!.status).toBe("cancelled");
  });

  it("refuses kind actions when the job's document is no longer open", async () => {
    const pending = deferredKind();
    const id = enqueue({ kind: "ask", title: "t", subtitle: "", page: null, provider: provA, data: { n: 1 } });
    await flush();
    pending.get("1")!.resolve();
    await flush();
    await dispatchLocal(id, { type: "do", name: "apply", args: 7 });
    expect(jobById(id)!.note).toEqual({ kind: "info", text: "applied 7" });
    jobHost.docSha = () => "other";
    await dispatchLocal(id, { type: "do", name: "apply", args: 8 });
    expect(jobById(id)!.note?.kind).toBe("error");
  });

  it("fails a job whose provider is not usable, and clears finished jobs", async () => {
    deferredKind();
    const broken = { ...provA, id: "px", model: "" };
    aiConfig.value = { ...aiConfig.value, providers: [provA, broken] };
    const id = enqueue({ kind: "ask", title: "t", subtitle: "", page: null, provider: broken, data: { n: 1 } });
    await flush();
    expect(jobById(id)).toMatchObject({ status: "error", error: { kind: "config" } });
    clearFinished();
    expect(jobs.value).toHaveLength(0);
  });
});

describe("splitThink", () => {
  it("splits a leading think block", () => {
    expect(splitThink("<think>a\nb</think>\n\nAnswer")).toEqual({ thinking: "a\nb", answer: "Answer" });
    expect(splitThink("  <think>still going")).toEqual({ thinking: "still going", answer: "" });
    expect(splitThink("No think <think>x</think>")).toEqual({ thinking: "", answer: "No think <think>x</think>" });
  });
});

describe("relocateRange", () => {
  it("finds text the user moved while a job ran", async () => {
    const { relocateRange } = await import("../src/ai/tasks");
    expect(relocateRange("abc rough def", 4, "rough")).toBe(4);
    expect(relocateRange("NEW abc rough def", 4, "rough")).toBe(8);
    expect(relocateRange("rough x rough", 9, "rough")).toBe(8);
    expect(relocateRange("gone", 0, "rough")).toBeNull();
  });
});

describe("per-task AI", () => {
  it("resolves a task's own provider and model, else the default, else asks", async () => {
    const { taskProvider } = await import("../src/ai/store");
    const base = { providers: [provA, provB], quickAccess: { contextMenu: false, selection: false }, translateTargets: [], explore: false, harness: emptyHarness() };
    aiConfig.value = { ...base, defaultId: "pa", tasks: { polish: { use: "pb", model: "tiny" }, check: { use: "ask", model: "" } } };
    expect(taskProvider("polish")).toMatchObject({ id: "pb", model: "tiny" });
    expect(taskProvider("ask")).toMatchObject({ id: "pa", model: "m-a" });
    expect(taskProvider("check")).toBeNull();
    aiConfig.value = { ...base, defaultId: null, tasks: {} };
    expect(taskProvider("ask")).toBeNull();
  });

  it("a job runs on its own model, not the provider's", async () => {
    _resetJobsForTests();
    aiConfig.value = { providers: [provA], defaultId: "pa", quickAccess: { contextMenu: false, selection: false }, tasks: {}, translateTargets: [], explore: false, harness: emptyHarness() };
    let seen = "";
    registerJobKind<{ n: number }>({ kind: "polish", run: async (ctl) => void (seen = ctl.provider.model) });
    const id = enqueue({ kind: "polish", title: "t", subtitle: "", page: null, provider: { ...provA, model: "override" }, data: { n: 1 } });
    await flush();
    await flush();
    expect(seen).toBe("override");
    expect(jobById(id)).toMatchObject({ status: "done", model: "override" });
    _resetJobsForTests();
  });
});
