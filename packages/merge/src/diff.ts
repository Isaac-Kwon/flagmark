// Minimal line diff (Myers) and unified diff output for --dry-run.

type Op = { t: "eq" | "del" | "add"; a: number; b: number };

function myers(a: string[], b: string[]): Op[] {
  const n = a.length;
  const m = b.length;
  const max = n + m;
  const off = max + 1;
  const V = new Int32Array(2 * max + 3);
  const trace: Int32Array[] = [];
  let found = -1;
  for (let d = 0; d <= max && found < 0; d++) {
    trace.push(V.slice(off - d - 1, off + d + 2)); // snapshot of round d-1 values, indexed k + d + 1
    for (let k = -d; k <= d; k += 2) {
      let x: number;
      if (k === -d || (k !== d && V[off + k - 1] < V[off + k + 1])) x = V[off + k + 1];
      else x = V[off + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      V[off + k] = x;
      if (x >= n && y >= m) {
        found = d;
        break;
      }
    }
  }
  const ops: Op[] = [];
  let x = n;
  let y = m;
  for (let d = found; d > 0; d--) {
    const Vd = trace[d];
    const k = x - y;
    const prevK = k === -d || (k !== d && Vd[k - 1 + d + 1] < Vd[k + 1 + d + 1]) ? k + 1 : k - 1;
    const prevX = Vd[prevK + d + 1];
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      x--;
      y--;
      ops.push({ t: "eq", a: x, b: y });
    }
    if (x === prevX) {
      y--;
      ops.push({ t: "add", a: x, b: y });
    } else {
      x--;
      ops.push({ t: "del", a: x, b: y });
    }
  }
  while (x > 0 && y > 0) {
    x--;
    y--;
    ops.push({ t: "eq", a: x, b: y });
  }
  return ops.reverse();
}

function splitKeep(text: string): string[] {
  return text.length ? (text.match(/[^\n]*\n|[^\n]+$/g) ?? []) : [];
}

/** Unified diff of two texts (3 lines of context); "" when equal. Line endings are shown as they are. */
export function unifiedDiff(label: string, before: string, after: string, context = 3): string {
  if (before === after) return "";
  const a = splitKeep(before);
  const b = splitKeep(after);
  let p = 0;
  while (p < a.length && p < b.length && a[p] === b[p]) p++;
  let s = 0;
  while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
  const mid = myers(a.slice(p, a.length - s), b.slice(p, b.length - s)).map((o) => ({ ...o, a: o.a + p, b: o.b + p }));
  const ops: Op[] = [];
  for (let i = 0; i < p; i++) ops.push({ t: "eq", a: i, b: i });
  ops.push(...mid);
  for (let i = s; i > 0; i--) ops.push({ t: "eq", a: a.length - i, b: b.length - i });

  const out: string[] = [`--- a/${label}`, `+++ b/${label}`];
  const fmt = (prefix: string, line: string) => (line.endsWith("\n") ? prefix + line.slice(0, -1) : `${prefix}${line}\n\\ No newline at end of file`);
  const changes = ops.map((o, i) => (o.t === "eq" ? -1 : i)).filter((i) => i >= 0);
  let ci = 0;
  while (ci < changes.length) {
    let first = changes[ci];
    let last = first;
    ci++;
    while (ci < changes.length && changes[ci] - last <= 2 * context + 1) last = changes[ci++];
    const from = Math.max(0, first - context);
    const to = Math.min(ops.length - 1, last + context);
    let aStart = -1;
    let bStart = -1;
    let aCount = 0;
    let bCount = 0;
    const body: string[] = [];
    for (let i = from; i <= to; i++) {
      const o = ops[i];
      if (aStart < 0 && o.t !== "add") aStart = o.a;
      if (bStart < 0 && o.t !== "del") bStart = o.b;
      if (o.t === "eq") {
        body.push(fmt(" ", a[o.a]));
        aCount++;
        bCount++;
      } else if (o.t === "del") {
        body.push(fmt("-", a[o.a]));
        aCount++;
      } else {
        body.push(fmt("+", b[o.b]));
        bCount++;
      }
    }
    if (aStart < 0) aStart = ops.slice(from).find((o) => o.t !== "add")?.a ?? a.length;
    if (bStart < 0) bStart = ops.slice(from).find((o) => o.t !== "del")?.b ?? b.length;
    out.push(`@@ -${aCount ? aStart + 1 : aStart},${aCount} +${bCount ? bStart + 1 : bStart},${bCount} @@`);
    out.push(...body);
  }
  return out.join("\n") + "\n";
}
