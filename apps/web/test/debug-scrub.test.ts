import { describe, expect, it } from "vitest";
import { DEFAULT_MASKED, SCRUB_CATEGORIES, applyScrub, findSensitive, type ScrubCategory } from "../src/debug/scrub";

const find = (t: string, cat?: ScrubCategory) => findSensitive([t]).filter((f) => !cat || f.category === cat);
const all = (t: string[]) => {
  const fs = findSensitive(t);
  return { fs, scrub: (x: string) => applyScrub(x, fs, new Set(fs.map((f) => f.id))) };
};

describe("scrub: api constants", () => {
  it("lists every category once with defaults", () => {
    expect(new Set(SCRUB_CATEGORIES).size).toBe(11);
    expect(DEFAULT_MASKED.modelName).toBe(false);
    expect(DEFAULT_MASKED.timezone).toBe(false);
    expect(DEFAULT_MASKED.userAgent).toBe(false);
    expect(DEFAULT_MASKED.userPath).toBe(true);
  });
});

describe("scrub: user paths", () => {
  it("masks the user name segment in every path flavour", () => {
    const t = [
      "open C:\\Users\\kim\\Documents\\x",
      "mac /Users/lee/Library/y",
      "linux /home/park/.config",
      "fwd C:/Users/kim/AppData",
      "url file:///C:/Users/choi/a",
      'json "C:\\\\Users\\\\jung\\\\AppData"',
    ].join("\n");
    const { fs, scrub } = all([t]);
    const up = fs.filter((f) => f.category === "userPath").map((f) => f.original);
    expect(up).toEqual(expect.arrayContaining(["C:\\Users\\kim", "/Users/lee", "/home/park", "C:/Users/kim", "file:///C:/Users/choi", "C:\\\\Users\\\\jung"]));
    const out = scrub(t);
    expect(out).toContain("C:\\Users\\<user-1>\\Documents");
    expect(out).toContain("C:/Users/<user-1>/AppData"); // same name, same number
    expect(out).toContain("/Users/<user-2>/Library");
    expect(out).toContain("file:///C:/Users/<user-4>/a");
    expect(out).toContain('"C:\\\\Users\\\\<user-5>\\\\AppData"');
    for (const n of ["kim", "lee", "park", "choi", "jung"]) expect(out).not.toContain(n);
  });
  it("ignores generic directories and placeholders", () => {
    const t = "C:\\Users\\Public\\x /home/runner/work C:\\Users\\Default\\y C:\\Users\\<user-1>\\z /Users/Shared/q";
    expect(find(t, "userPath")).toEqual([]);
  });
});

describe("scrub: file names", () => {
  it("keeps the extension and handles spaces after a separator", () => {
    const t = 'opened "My Thesis.pdf" and C:\\docs\\final draft.tex plus refs.bib, a.synctex.gz notes.md r.docx n.txt';
    const { fs, scrub } = all([t]);
    expect(fs.filter((f) => f.category === "fileName").length).toBe(7);
    const out = scrub(t);
    expect(out).toMatch(/<file-\d+>\.pdf/);
    expect(out).toMatch(/<file-\d+>\.synctex\.gz/);
    expect(out).not.toMatch(/Thesis|final draft|refs|notes/);
  });
  it("masks only the name of a quoted path, so the folders and the user placeholder stay readable", () => {
    const text = String.raw`Error: ENOENT: no such file or directory, open 'C:\Users\kim\Documents\thesis draft.pdf'`;
    expect(find(text, "fileName").map((f) => f.original)).toEqual(["thesis draft.pdf"]);
    expect(all([text]).scrub(text)).toBe(String.raw`Error: ENOENT: no such file or directory, open 'C:\Users\<user-1>\Documents\<file-1>.pdf'`);
  });
  it("skips bundle names, notices and github URL paths", () => {
    const t = "index-abc.js app.css x.wasm THIRD_PARTY_NOTICES.txt https://github.com/o/r/blob/main/README.md";
    expect(find(t, "fileName")).toEqual([]);
    expect(find(t, "url")).toEqual([]);
  });
  it("does not split longer names at inner matches", () => {
    const { scrub } = all(["data.pdf and a.pdf"]);
    expect(scrub("data.pdf and a.pdf")).toBe("<file-1>.pdf and <file-2>.pdf");
  });
});

describe("scrub: e-mail", () => {
  it("finds addresses, ignores asset names", () => {
    const f = find("mail kim.lee+x@mail.example.org, icon@2x.png, @preact/signals", "email");
    expect(f.map((x) => x.original)).toEqual(["kim.lee+x@mail.example.org"]);
    expect(f[0].replacement).toBe("<email-1>");
  });
});

describe("scrub: ip", () => {
  it("finds IPv4 / IPv6 but not versions or loopback", () => {
    const t =
      "to 192.168.1.20:11434 and 10.0.0.5. UA Chrome/130.0.0.0 Version/17.4.1 web 0.23.1 Electron 33.2.0.1 v1.2.3.4 127.0.0.1 0.0.0.0 ::1 " +
      "addr fe80::1ff:fe23:4567:890a and 2001:db8::8a2e:370:7334 time 12:34:56";
    const ips = find(t, "ip").map((f) => f.original);
    expect(ips).toEqual(["192.168.1.20", "10.0.0.5", "fe80::1ff:fe23:4567:890a", "2001:db8::8a2e:370:7334"]);
  });
  it("keeps the port after the placeholder", () => {
    const { scrub } = all(["connect ECONNREFUSED 192.168.1.20:11434"]);
    expect(scrub("connect ECONNREFUSED 192.168.1.20:11434")).toBe("connect ECONNREFUSED <ip-1>:11434");
  });
  it("finds an IP in a URL and does not match version-like numbers", () => {
    expect(find("http://10.1.2.3:8080/v1", "ip").map((f) => f.original)).toEqual(["10.1.2.3"]);
    expect(find("version 1.2.3.4 build 9.9.9.9", "ip")).toEqual([]);
  });
});

describe("scrub: host / url", () => {
  it("flags private hosts in error text and host:port", () => {
    const t = "getaddrinfo ENOTFOUND myserver.local; fetch nas.lan:11434 failed; app.js:123:45; api.openai.com:443; localhost:5173";
    const h = find(t, "host").map((f) => f.original);
    expect(h).toEqual(["myserver.local", "nas.lan"]);
    const { scrub } = all([t]);
    expect(scrub(t)).toContain("ENOTFOUND <host-1>");
    expect(scrub(t)).toContain("<host-2>:11434");
  });
  it("does not flag allowlisted hosts or IP targets as hosts", () => {
    const t = "ENOTFOUND api.anthropic.com ECONNREFUSED 10.0.0.1:80 ECONNREFUSED localhost https://foo.github.io/x https://isaack.dev/pdf-reviewer/ https://generativelanguage.googleapis.com/v1 http://127.0.0.1:4173/a";
    expect(find(t, "host")).toEqual([]);
    expect(find(t, "url")).toEqual([]);
  });
  it("masks non-allowlisted URLs without trailing punctuation", () => {
    const t = 'see (https://my.corp.example/api/v1?q=1), and "http://nas.lan:11434/api".';
    const u = find(t, "url").map((f) => f.original);
    expect(u).toEqual(["https://my.corp.example/api/v1?q=1", "http://nas.lan:11434/api"]);
    expect(applyScrub(t, findSensitive([t]), new Set(findSensitive([t]).filter((f) => f.category === "url").map((f) => f.id)))).toBe('see (<url-1>), and "<url-2>".');
  });
  it("flags allowlisted URLs that carry a key", () => {
    expect(find("https://generativelanguage.googleapis.com/v1?key=AIzaXYZ", "url").length).toBe(1);
  });
});

describe("scrub: ai error / pdf / model / tz / ua", () => {
  const log = [
    "2025-01-01T00:00:00.000Z INFO  [main] ai: job review start (preset ollama, adapter openai, model llama3:8b-instruct)",
    "2025-01-01T00:00:01.000Z INFO  [main] ai: job review failed in 120 ms, tokens in 10 out 0, http: 401 bad prompt: my secret sentence",
    "  continued detail line",
    "2025-01-01T00:00:02.000Z WARN  [main] console: Warning: Cannot load system font: Garamond Premier, installing standard font",
    "2025-01-01T00:00:03.000Z WARN  [main] console: Warning: Unimplemented font feature XYZ-Font",
    "2025-01-01T00:00:04.000Z INFO  [main] env: page load: web 0.23.1 (build) · ui ko / ko,en · tz Europe/Rome · standalone=false · ua Mozilla/5.0 (X11; Linux) Chrome/130.0.0.0",
  ].join("\n");
  it("detects each category", () => {
    const by = (c: ScrubCategory) => find(log, c).map((f) => f.original);
    expect(by("aiError")).toEqual(["401 bad prompt: my secret sentence\n  continued detail line"]);
    expect(by("modelName")).toEqual(["llama3:8b-instruct"]);
    expect(by("pdfWarning")).toEqual(["Garamond Premier", "Unimplemented font feature XYZ-Font"]);
    expect(by("timezone")).toEqual(["Europe/Rome"]);
    expect(by("userAgent")).toEqual(["Mozilla/5.0 (X11; Linux) Chrome/130.0.0.0"]);
  });
  it("replaces them with the documented placeholders", () => {
    const { scrub } = all([log]);
    const out = scrub(log);
    expect(out).toContain("failed in 120 ms, tokens in 10 out 0, http: <ai-error-detail>");
    expect(out).toContain("model <model-1>)");
    expect(out).toContain("font: <font-1>, installing");
    expect(out).toContain("Warning: <pdf-warning>");
    expect(out).toContain("tz <tz>");
    expect(out).toContain("ua <user-agent>");
    expect(out).not.toMatch(/secret|continued|Garamond|Rome/);
  });
  it("handles the JSON report shapes", () => {
    const j = JSON.stringify({ userAgent: "Mozilla/5.0 Foo", timezone: "Asia/Seoul", usage: { model: "gpt-x" } });
    expect(find(j, "userAgent").map((f) => f.original)).toEqual(["Mozilla/5.0 Foo"]);
    expect(find(j, "timezone").map((f) => f.original)).toEqual(["Asia/Seoul"]);
    expect(find(j, "modelName").map((f) => f.original)).toEqual(["gpt-x"]);
  });
});

describe("scrub: consistency, partial masks, idempotence", () => {
  it("numbers consistently across texts in order of first appearance", () => {
    const a = "ENOTFOUND one.lan then two.lan";
    const b = "two.lan again, one.lan, three.lan";
    const { fs, scrub } = all([a, b]);
    expect(fs.filter((f) => f.category === "host").map((f) => [f.original, f.replacement, f.id])).toEqual([
      ["one.lan", "<host-1>", "host:1"],
      ["two.lan", "<host-2>", "host:2"],
      ["three.lan", "<host-3>", "host:3"],
    ]);
    expect(scrub(b)).toBe("<host-2> again, <host-1>, <host-3>");
    expect(fs.find((f) => f.original === "two.lan")!.count).toBe(2);
  });
  it("masks only the ip when the url stays unmasked, and the whole url otherwise", () => {
    const t = "GET http://10.1.2.3:8080/x failed";
    const fs = findSensitive([t]);
    const ip = fs.find((f) => f.category === "ip")!;
    const url = fs.find((f) => f.category === "url")!;
    expect(applyScrub(t, fs, new Set([ip.id]))).toBe("GET http://<ip-1>:8080/x failed");
    expect(applyScrub(t, fs, new Set([url.id]))).toBe("GET <url-1> failed");
    expect(applyScrub(t, fs, new Set([ip.id, url.id]))).toBe("GET <url-1> failed");
    expect(applyScrub(t, fs, new Set())).toBe(t);
  });
  it("is idempotent when everything is masked", () => {
    const t = [
      "C:\\Users\\kim\\a\\My Paper.pdf mail a@b.org 10.0.0.9 http://x.corp.example/p ENOTFOUND nas.lan",
      "job r failed in 5 ms, net: boom secret",
      "Warning: Cannot load system font: Foo, bar",
    ].join("\n");
    const fs = findSensitive([t]);
    const once = applyScrub(t, fs, new Set(fs.map((f) => f.id)));
    expect(findSensitive([once])).toEqual([]);
    const fs2 = findSensitive([once]);
    expect(applyScrub(once, fs2, new Set(fs2.map((f) => f.id)))).toBe(once);
  });
  it("returns the text unchanged when nothing is sensitive", () => {
    const t = "web 0.23.1 Chrome/130.0.0.0 loaded page 3 at https://github.com/x/y";
    expect(findSensitive([t])).toEqual([]);
  });
});

describe("scrub: performance", () => {
  it("handles a ~1 MB log quickly", () => {
    const line = "2025-01-01T00:00:00.000Z INFO  [main] doc: opened page 12 zoom 1.25 of C:\\Users\\kim\\Docs\\paper.pdf via 192.168.0.4:11434 Chrome/130.0.0.0 abcdefabcdefabcdef0123456789 ";
    const line2 = "2025-01-01T00:00:01.000Z DEBUG [main] input: click 123,456 target button.toolbar-x aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const parts: string[] = [];
    let size = 0;
    for (let i = 0; size < 1_000_000; i++) {
      const l = i % 3 === 0 ? line : line2;
      parts.push(l);
      size += l.length + 1;
    }
    const text = parts.join("\n");
    const t0 = performance.now();
    const fs = findSensitive([text]);
    const out = applyScrub(text, fs, new Set(fs.map((f) => f.id)));
    const dt = performance.now() - t0;
    expect(fs.length).toBeGreaterThan(0);
    expect(out).not.toContain("kim");
    expect(dt).toBeLessThan(500);
  });
});
