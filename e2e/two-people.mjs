// Drives two real copies of the app. Ana and Ben each have their own copy of the
// shared folder, and `carry` does what OneDrive or Nextcloud would. Ben has a
// narrow window and selects by touch. Cy uses the app as on an iPad, alone.
//
// Linux only: needs WebKitWebDriver (Debian/Ubuntu: webkit2gtk-driver) and a
// display (use xvfb-run on a server). Build the app first:
//   npm run tauri build -- --debug --no-bundle
// Pass a folder as the first argument to save screenshots there.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const APP = resolve("target/debug/relecta");
const shots = process.argv[2];
const dir = mkdtempSync(join(tmpdir(), "relecta-e2e-"));
// Where Ana's app looks for new versions. It finds an old one, well signed, that pretends to be new. The key that
// signed it was thrown away.
const UPDATE_KEY =
  "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDI4RUUzRDk2MjE3QUIxQkUKUldTK3NYb2hsajN1S0o0Q2l3QXlVNFo0QWtlMW84YytkMmkzb2RVQkYyaS9kTDlZOVFGVjlFMUoK";
const OLD_SIGNATURE =
  "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUlVTK3NYb2hsajN1S09DMnNUYUdoczJPMFJnVWEydmlpeTlJaVZMeGk1L2c1eXFkS1gzbUlneklDd2djc1UyNHV6a2RFTUhmV2JjVHFtYTBhK00vdHYySllDZnkxUGhVNndJPQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzk4NzMyOTkzCWZpbGU6b2xkCXZlcnNpb246OTguMC4wClJnVWpidWp5K0psYVVCSnQvRVZ5UmlNb3llZnM0b2R3cVdMTVhUZDRTWDk2aFpueFoydmZMWVFvL2ZqdVp2cHVVVTJSUTV4UmxIT1k5QWhoTktDeEFRPT0K";
const asked = [];
const updates = createServer((request, response) => {
  asked.push(request.url);
  if (request.url === "/new") return response.end("An old version");
  const url = `http://${request.headers.host}/new`;
  response.end(JSON.stringify({ version: "99.0.0", platforms: { "linux-x86_64": { url, signature: OLD_SIGNATURE } } }));
});
await new Promise((ready) => updates.listen(0, "127.0.0.1", ready));
const ELEMENT = "element-6066-11e4-a52e-4f735466cecf";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** An interview: three pages with a running header, page numbers and wrapped lines. */
const interview = (who) => [
  ["Interviewer: Can you tell me how it was when you", "first arrived at the clinic?", `${who}: I never felt safe there. The staff were`, "kind, but nobody ex-", "plained what would happen."],
  ["Interviewer: And later on?", `${who}: Later I met one nurse who listened. That`, "changed things. I started to trust her, and then I", "could ask questions."],
  ["Interviewer: Is there anything else?", `${who}: Only that it should not depend on luck.`],
];
function makePdf(pages, { header = "", author = "", turned = false } = {}) {
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>", "", "<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman /Encoding /WinAnsiEncoding >>"];
  const kids = [];
  pages.forEach((lines, i) => {
    const text = (x, y, s) => `BT /F1 12 Tf ${x} ${y} Td (${s.replace(/[()\\]/g, "\\$&")}) Tj ET\n`;
    let stream = header && text(72, 760, header) + text(300, 40, String(i + 1));
    lines.forEach((line, n) => (stream += text(72, 700 - n * 16, line)));
    objects.push(`<< /Length ${stream.length} >>\nstream\n${stream}endstream`);
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] ${turned ? "/Rotate 90 " : ""}/Contents ${objects.length} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`);
    kids.push(`${objects.length} 0 R`);
  });
  objects[1] = `<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${kids.length} >>`;
  objects.push(`<< /Author (${author}) >>`);
  let out = "%PDF-1.4\n";
  const offsets = objects.map((o, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return at;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  out += offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("");
  return out + `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info ${objects.length} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
}

class Person {
  static async start(name, port, env = {}) {
    const p = new Person();
    p.name = name;
    p.driver = spawn("WebKitWebDriver", [`--port=${port}`], {
      // Separate settings, as if on separate computers.
      env: { ...process.env, TAURI_WEBVIEW_AUTOMATION: "true", TAURI_AUTOMATION: "true", XDG_DATA_HOME: join(dir, name, "data"), ...env },
      stdio: "ignore",
    });
    p.base = `http://127.0.0.1:${port}`;
    for (let i = 0; ; i++) {
      try {
        await fetch(`${p.base}/status`);
        break;
      } catch (e) {
        if (i > 50) throw e;
        await sleep(100);
      }
    }
    const session = await p.call("POST", "/session", {
      capabilities: { alwaysMatch: { "webkitgtk:browserOptions": { binary: APP } } },
    });
    p.base += `/session/${session.sessionId}`;
    return p;
  }
  async call(method, path, body) {
    const res = await fetch(this.base + path, { method, body: body && JSON.stringify(body) });
    const { value } = await res.json();
    if (value?.error) throw new Error(`${this.name}: ${path}: ${value.error}: ${value.message}`);
    return value;
  }
  run(script, ...args) {
    return this.call("POST", "/execute/sync", { script, args });
  }
  /** Try again if the page was drawn anew just then. What was meant to happen hasn't yet. */
  async steady(work) {
    for (let i = 0; ; i++) {
      try {
        return await work();
      } catch (e) {
        if (i === 20 || !String(e).includes("stale element reference")) throw e;
        await sleep(100);
      }
    }
  }
  /** Wait for something visible matching a CSS selector and, optionally, text. */
  find(css, text) {
    return this.steady(() => this.findNow(css, text));
  }
  async findNow(css, text = "") {
    for (let i = 0; i < 100; i++) {
      const found = await this.run(
        `return [...document.querySelectorAll(arguments[0])].find(
           (e) => e.textContent.includes(arguments[1]) && e.getClientRects().length) ?? null`,
        css,
        text,
      );
      if (found) return found[ELEMENT];
      await sleep(100);
    }
    const page = await this.run("return document.body.innerText");
    throw new Error(`${this.name}: nothing matches ${css} "${text}". Page:\n${page}`);
  }
  async click(css, text) {
    await this.steady(async () => this.call("POST", `/element/${await this.find(css, text)}/click`, {}));
  }
  async type(css, text, { clear = false, within = "" } = {}) {
    const id = await this.find(css, within);
    if (clear) await this.call("POST", `/element/${id}/clear`, {});
    await this.call("POST", `/element/${id}/value`, { text });
  }
  /** Choose from a menu, whose choices can't be seen or clicked while it is closed. Waits for
   *  the choice, because it may be something that is still arriving from a colleague. */
  async choose(css, text) {
    await this.find(css);
    for (let i = 0; i < 100; i++) {
      const chosen = await this.run(
        `const menu = document.querySelector(arguments[0]);
         const choice = [...(menu?.options ?? [])].find((o) => o.textContent.includes(arguments[1]));
         if (!choice) return false;
         menu.value = choice.value;
         menu.dispatchEvent(new Event("change", { bubbles: true }));
         return true`,
        css,
        text,
      );
      if (chosen) return;
      await sleep(100);
    }
    throw new Error(`${this.name}: ${css} has no choice "${text}"`);
  }
  field(label, text) {
    return this.run(
      `const l = [...document.querySelectorAll("label")].find((l) => l.textContent.includes(arguments[0]));
       return l.querySelector("input, textarea")`,
      label,
    ).then((e) => this.call("POST", `/element/${e[ELEMENT]}/value`, { text }));
  }
  text(css = "body") {
    return this.run("return document.querySelector(arguments[0])?.innerText ?? ''", css);
  }
  /** The first and last letter of some words on the pages, which may be on different lines. */
  static LOCATE = `const texts = [];
    if (!document.querySelector(".text")) return null;
    const walk = document.createTreeWalker(document.querySelector(".text"), NodeFilter.SHOW_TEXT);
    for (let n; (n = walk.nextNode()); ) if (n.parentElement.closest("[data-ready] .textLayer"))
      [...n.data].forEach((c, i) => c.trim() && texts.push([n, i, c]));
    const wanted = arguments[0].replace(/\\s/g, "");
    const at = texts.map((t) => t[2]).join("").indexOf(wanted);
    if (at < 0) return null;
    const [first, last] = [texts[at], texts[at + wanted.length - 1]];`;
  async locate(script, words) {
    for (let i = 0; i < 100; i++) {
      const found = await this.run(Person.LOCATE + script, words);
      if (found) return found;
      await sleep(100);
    }
    await this.find(".text", words);
    throw new Error(`${this.name}: "${words}" isn't on the pages`);
  }
  /** Select words by dragging the real mouse pointer across them. */
  async select(words) {
    await this.locate(`first[0].parentElement.scrollIntoView({ block: "center" }); return true;`, words);
    await sleep(200);
    const box = await this.locate(
      `const box = ([n, i]) => { const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 1); return r.getBoundingClientRect(); };
       const a = box(first), b = box(last);
       // On a page turned on its side, lines run downwards.
       if (first[0].parentElement.closest("[data-main-rotation='90']")) {
         return { x1: a.left + a.width / 2, y1: a.top + 1, x2: b.left + b.width / 2, y2: b.bottom };
       }
       return { x1: a.left + 1, y1: a.top + a.height / 2, x2: b.right, y2: b.top + b.height / 2 };`,
      words,
    );
    const move = (x, y) => ({ type: "pointerMove", duration: 50, x: Math.round(x), y: Math.round(y) });
    await this.call("POST", "/actions", {
      actions: [{
        type: "pointer", id: "mouse", parameters: { pointerType: "mouse" },
        actions: [move(box.x1, box.y1), { type: "pointerDown", button: 0 }, move(box.x2 - 1, box.y2 - 1), move(box.x2, box.y2), { type: "pointerUp", button: 0 }],
      }],
    });
  }
  /** Select as touch does: the system changes the selection, then a button. */
  async touchSelect(words) {
    await this.locate(
      `document.querySelector(".text").dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerType: "touch" }));
       getSelection().setBaseAndExtent(first[0], first[1], last[0], last[1] + 1);
       return true;`,
      words,
    );
    await this.click(".code-this");
  }
  /** Choose a PDF, look at it, and add it. */
  async addPdf(path) {
    await this.type(".file-button input", path);
    await this.click("#add-source:not(:disabled)");
    await this.find(".text .textLayer");
  }
  /** Begin or end dragging files. The system itself hands over the files, which can't be done from here. */
  drag(kind, css) {
    return this.run(
      `const data = new DataTransfer();
       data.items.add(new File(["x"], "x.pdf"));
       document.querySelector(arguments[1]).dispatchEvent(
         new DragEvent(arguments[0], { bubbles: true, cancelable: true, dataTransfer: data }))`,
      kind, css,
    );
  }
  /** Drag a passage of the open interpretation below everything in its text. */
  async quote(words) {
    await this.find(".interpretation .passages li[draggable=true]", words);
    await this.run(
      `const li = [...document.querySelectorAll(".interpretation .passages li")].find((l) => l.innerText.includes(arguments[0]));
       const last = [...document.querySelectorAll("#writing .cm-line")].at(-1);
       last.scrollIntoView({ block: "center" });
       const { left, bottom } = last.getBoundingClientRect();
       const dataTransfer = new DataTransfer();
       const send = (to, kind) => to.dispatchEvent(
         new DragEvent(kind, { bubbles: true, cancelable: true, dataTransfer, clientX: left + 30, clientY: bottom - 3 }));
       send(li, "dragstart"); send(last, "dragover"); send(last, "drop"); send(li, "dragend")`,
      words,
    );
    await this.find(".quote-line", words);
  }
  async writeNote() {
    await this.open("#add-source-menu");
    await this.click(".menu-items button", "Write a field note");
  }
  /**
   * Drag something of the project onto something else, by way of a closed folder that has to open.
   * Not with the driver's own mouse, which can't drag things.
   */
  async dragOnto(from, words, folder, to) {
    const send = (kind, id) =>
      this.run(
        `if (arguments[0] === "dragstart") window.dragged = new DataTransfer();
         const rect = arguments[1].getBoundingClientRect();
         arguments[1].dispatchEvent(new DragEvent(arguments[0], {
           bubbles: true, cancelable: true, dataTransfer: window.dragged, clientX: rect.left + 5, clientY: rect.top + 5 }));`,
        kind, { [ELEMENT]: id },
      );
    await send("dragstart", await this.find(from, words));
    await this.click(folder);
    await this.find(`${folder}[aria-expanded=false]`);
    await send("dragover", await this.find(folder));
    const target = await this.find(".interpretations button", to);
    await send("dragover", target);
    await this.find(".receiving", to);
    await this.shot("28-dragging");
    await send("drop", target);
  }
  /** Right-click something in the list. Not with the driver's own mouse, because after that it types no capitals. */
  async rightClick(css, text) {
    await this.steady(async () =>
      this.run(
        `const { left, top } = arguments[0].getBoundingClientRect();
         arguments[0].dispatchEvent(new MouseEvent("contextmenu", {
           bubbles: true, cancelable: true, button: 2, clientX: left + 20, clientY: top + 10 }));`,
        { [ELEMENT]: await this.find(css, text) },
      ),
    );
  }
  /** Open something from the list, which narrow screens hide. */
  async open(css, text) {
    await this.find(".toggle");
    if (await this.run("return document.querySelector('#project-list').hidden")) await this.click(".toggle");
    await this.click(css, text);
  }
  async menu(which, item) {
    await this.click(`#${which}-menu`);
    await this.click(".menu-items button", item);
  }
  async code(words, name) {
    await this.select(words);
    await this.type("#pick-code", name + "\uE007");
    // Not just the selection, which is a mark as well: saving can move the list.
    await this.find("mark[data-ids]:not(.pending)", words.slice(0, 8));
  }
  /** Press keys one by one, wherever the cursor is. */
  async press(text) {
    const actions = [...text].flatMap((value) => [{ type: "keyDown", value }, { type: "keyUp", value }]);
    await this.call("POST", "/actions", { actions: [{ type: "key", id: "keys", actions }] });
  }
  /** Press a letter with Control. */
  async control(letter) {
    const key = (type, value) => ({ type, value });
    await this.call("POST", "/actions", {
      actions: [{ type: "key", id: "keys", actions: [key("keyDown", "\uE009"), key("keyDown", letter), key("keyUp", letter), key("keyUp", "\uE009")] }],
    });
    await sleep(100);
  }
  /** Continue the open interpretation at its end. */
  async write(text) {
    await this.click("#writing .cm-line");
    const key = (type, value) => ({ type, value });
    await this.call("POST", "/actions", {
      actions: [{ type: "key", id: "keys", actions: [key("keyDown", "\uE009"), key("keyDown", "\uE010"), key("keyUp", "\uE010"), key("keyUp", "\uE009")] }],
    });
    await this.press(text);
  }
  /** Whether something can be seen, rather than being covered or scrolled away. */
  visible(css) {
    return this.run(
      `const e = document.querySelector(arguments[0]), r = e.getClientRects()[0];
       const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
       return e.contains(top);`,
      css,
    );
  }
  /** Press Share, and return what is said afterwards. */
  async share(note = "") {
    await this.click("#share");
    if (note) await this.type("#note", note);
    await this.click("#share-now:not(:disabled)");
    await this.find("dialog h2", "Shared");
    const said = await this.text("dialog");
    await this.click("#share-close");
    return said;
  }
  /** Look for colleagues' work now, as when returning to the window. */
  look() {
    return this.run(`window.dispatchEvent(new Event("focus"))`);
  }
  async shot(name) {
    if (!shots) return;
    mkdirSync(shots, { recursive: true });
    await sleep(300);
    writeFileSync(join(shots, `${name}.png`), Buffer.from(await this.call("GET", "/screenshot"), "base64"));
  }
  async stop() {
    await this.call("DELETE", "").catch(() => {});
    this.driver.kill();
    await sleep(500);
  }
}

const people = [];
const folderOf = (p) => join(dir, `${p.name} shared`);
/** Bring files to a colleague, as OneDrive or Nextcloud would. */
async function carry(from, to) {
  cpSync(folderOf(from), folderOf(to), { recursive: true });
  await to.look();
}
/** Everything readable in the files that `p` has written or received. */
const inFolder = (p) =>
  readdirSync(folderOf(p), { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => readFileSync(join(f.parentPath, f.name), "utf8"))
    .join("\n");
/** Ask Relecta something, as an AI assistant does that connects to an address. */
async function ask({ url, headers }, method, params, other = {}) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...headers, ...other },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  return res.ok ? (await res.json()).result : res.status;
}
/** The same for an assistant that starts a program. */
async function askProgram({ command, args, env }, ...calls) {
  const program = spawn(command, args, { env: { ...process.env, ...env }, stdio: ["pipe", "pipe", "ignore"] });
  const hello = { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } };
  const lines = [
    { id: 0, method: "initialize", params: hello },
    { method: "notifications/initialized" },
    ...calls.map(([method, params], i) => ({ id: i + 1, method, params })),
  ];
  for (const line of lines) program.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...line }) + "\n");
  const results = [];
  let text = "";
  for await (const part of program.stdout) {
    text += part;
    const done = text.split("\n");
    text = done.pop();
    for (const { id, result } of done.map((l) => JSON.parse(l))) results[id] = result;
    if (calls.every((_, i) => results[i + 1])) break;
  }
  program.stdin.end();
  program.kill();
  return results.slice(1);
}
const textOf = (p) =>
  p.run(`return [...document.querySelectorAll("#writing .cm-line")].map((l) => l.innerText.replace(/[\\n\\u200b]/g, "")).join("\\n")`);

try {
  const pdf = join(dir, "Interview 1.pdf");
  writeFileSync(pdf, makePdf(interview("P1"), { header: "Patient Experience Study" }), "latin1");
  // As it came from the transcriber, with names.
  const named = join(dir, "Named.pdf");
  writeFileSync(named, makePdf(interview("Maria Lopez"), { author: "M. Lopez" }), "latin1");
  const scan = join(dir, "Scan.pdf");
  writeFileSync(scan, makePdf([[]]), "latin1");
  const word = join(dir, "Letter.docx");
  writeFileSync(word, "PK\x03\x04 not a PDF", "latin1");
  const notes = join(dir, "Field notes.pdf");
  writeFileSync(notes, makePdf([["Waiting room, 9 am.", "Caf\xe9 closed. P1 waves."]], { turned: true }), "latin1");

  const [ana, ben, cy] = await Promise.all([
    Person.start("Ana", 4551, {
      RELECTA_UPDATES_FROM: `http://127.0.0.1:${updates.address().port}`,
      RELECTA_UPDATE_KEY: UPDATE_KEY,
    }),
    Person.start("Ben", 4552),
    Person.start("Cy", 4553, { RELECTA_LIKE_IPAD: "1" }),
  ]);
  people.push(ana, ben, cy);
  for (const p of [ana, ben]) mkdirSync(folderOf(p));
  await ben.call("POST", "/window/rect", { x: 0, y: 0, width: 820, height: 1100 });

  // Ana makes a project and imports an interview.
  await ana.find("#own-risk", "at your own risk");
  await ana.shot("1-welcome");
  await ana.click("#about");
  await ana.find("dialog", "Based on Relecta");
  await ana.click("#licence summary");
  await ana.find("#licence pre", "Disclaimer of Warranty");
  await ana.shot("1-about");
  await ana.click("#licence summary");
  await ana.click("#notices summary");
  await ana.find("#notices pre", "react-dom");
  await ana.shot("1-notices");
  await ana.click("#about-close");
  await ana.click("#check-updates");
  await ana.find("#updates [role=status]", "Relecta 99.0.0 is available");
  await ana.shot("1-updates");
  await ana.click("#updates input");
  await ana.click("#updates-close");
  // A new version that isn't signed as it should be is never installed.
  await ana.find("#update", "Relecta 99.0.0 is available");
  await ana.shot("1-update");
  await ana.click("#update button");
  await ana.find("[role=alert]", "isn't signed as it should be");
  await ana.click("[role=alert] button", "Dismiss");
  assert.deepEqual(asked, ["/latest/download/latest.json", "/latest/download/latest.json", "/new"]);
  // Turned off, it doesn't look any more.
  await ana.call("POST", "/refresh", {});
  await ana.find("#about");
  await sleep(1000);
  assert.equal(asked.length, 3);
  assert.equal(await ana.run("return document.querySelector('#update')"), null);
  // One that built Relecta themselves isn't asked anything.
  await ben.click("#about");
  await ben.find("#licence");
  assert.equal(await ben.run("return document.querySelector('#check-updates')"), null);
  await ben.click("#about-close");
  await ana.click("[role=tab]", "New project");
  await ana.field("Project name", "Patient experience");
  await ana.field("Your name", "Ana");
  await ana.click("button.primary", "Create project");
  await ana.find("#share");

  // Files that can't be used are explained.
  for (const [file, why] of [[word, "only takes PDFs"], [scan, "text recognition"]]) {
    await ana.type(".file-button input", file);
    await ana.find(".checks", why);
    assert(await ana.run("return document.querySelector('#add-source').disabled"));
    await ana.click("button", "Cancel");
  }
  // She checks for names, finds some, and takes the right file instead.
  await ana.type(".file-button input", named);
  await ana.type("#find-name", "lopez");
  await ana.find("#found button", "3");
  await ana.find("#found", "Author: M. Lopez");
  await ana.find("mark.found", "Lopez");
  await ana.type("#title", "Lopez", { clear: true });
  await ana.find("#found", "Title above: Lopez");
  await ana.shot("2-import");
  await ana.click("button", "Cancel");
  await ana.type(".file-button input", pdf);
  await ana.type("#find-name", "Lopez");
  await ana.find("#found", "Not found");
  await ana.find(".checks", "Patient Experience Study");
  await ana.click("#add-source:not(:disabled)");
  await ana.find(".text .picture canvas");

  // Headers can't be coded. Everything else can.
  await ana.select("Patient Experience Study");
  await ana.find(".toast", "can't be coded");
  await ana.click(".toast button");
  await ana.select("I never felt safe there.");
  await ana.type("#pick-code", "Safety");
  await ana.shot("3-coding");
  await ana.type("#pick-code", "\uE007");
  await ana.find("mark", "I never felt safe");
  // Larger pages keep the same words in view.
  await ana.locate(`first[0].parentElement.scrollIntoView({ block: "center" }); return true;`, "started to trust her");
  await ana.click("[aria-label=Larger]");
  await sleep(300);
  assert(await ana.locate(`const y = first[0].parentElement.getBoundingClientRect().top; return y > 60 && y < innerHeight;`, "started to trust her"));
  await ana.click("[aria-label=Smaller]");
  await ana.code("I started to trust her", "Trust");
  // A word divided over two lines is whole in what is quoted.
  await ana.code("kind, but nobody ex-plained", "Silence");
  await ana.click("mark[data-ids]", "plained");
  await ana.find("aside q", "kind, but nobody explained");

  // She shares it through a folder, after agreeing to what that means.
  await ana.click("#share");
  await ana.type("#folder", folderOf(ana));
  await ana.find("#share-now:disabled");
  await ana.find("dialog .warning", "can't be undone");
  await ana.click("#allowed");
  await ana.find("#folder-advice", "Always Keep on This Device");
  await ana.shot("4-share");
  await ana.click("#share-now:not(:disabled)");
  await ana.find("dialog h2", "Shared");
  await ana.click("#share-close");
  await ana.find("#share:not(:has(.count))");

  // Ben joins and reads the same passage differently.
  cpSync(folderOf(ana), folderOf(ben), { recursive: true });
  await ben.click("[role=tab]", "Join a shared project");
  await ben.type("#join-folder", folderOf(ben));
  await ben.find("#folder-advice", "Add shortcut to My files");
  await ben.shot("4-join");
  await ben.click("button.primary", "Join project");
  await ben.find("h1", "Patient experience");
  await ben.type("form input", "Ben");
  await ben.click("button.primary", "Join");
  await ben.open(".sources button", "Interview 1");
  await ben.find("mark", "I never felt safe");
  assert(await ben.run("return document.querySelector('#project-list').hidden"));
  // Across pages, without the header in between.
  await ben.touchSelect("what would happen. Patient Experience Study 2 Interviewer: And later on?");
  await ben.click(".interpret-this");
  await ben.find("aside q", "what would happen.\nInterviewer: And later on?");
  await ben.click(".close-details");
  await ben.touchSelect("nobody ex-plained what would happen");
  await ben.shot("8-touch");
  await ben.type("#pick-code", "Being kept in the dark\uE007");
  await ben.find("mark", "nobody");
  // A trackpad or mouse works on an iPad too.
  await ben.select("felt safe there");
  await ben.type("#pick-code", "Trust\uE007");
  await ben.find("#share .count", "4");
  await ben.click("mark", "felt safe there");
  await ben.find("aside strong", "Trust");
  await ben.shot("5-overlap");

  // Both define "Trust" differently.
  await Promise.all(
    [[ana, "Relying on a person"], [ben, "Relying on the institution"]].map(async ([p, words]) => {
      await p.open(".codes button", "Trust");
      await p.type("#definition", words);
      await p.click("#save-code");
      await p.find("#save-code:disabled");
    }),
  );
  await ana.share("I defined trust");
  await carry(ana, ben);
  // Nothing interrupts Ben, but he can see that something waits.
  await ben.find("#waiting .count", "1");
  assert(!(await ben.run("return Boolean(document.querySelector('dialog'))")));
  await ben.shot("6-waiting");
  await ben.click("#waiting");
  await ben.find("dialog legend", "Trust: definition");
  await ben.click("dialog .option", "Relying on a person");
  assert(await ben.run("return document.querySelector('#share').getBoundingClientRect().right <= innerWidth"));
  await ben.shot("6-decide");
  await ben.click("dialog .decide:not(:disabled)");
  await ben.find("dialog", "Nothing is waiting any more");
  await ben.click("#waiting-close");
  // His first time sharing, he has to agree too.
  await ben.click("#share");
  await ben.find("#latest", "Latest from Ana:");
  await ben.shot("4-latest");
  await ben.click("#allowed");
  await ben.click("#share-now:not(:disabled)");
  await ben.find("dialog h2", "Shared");
  await ben.click("#share-close");
  await carry(ben, ana);

  await ana.find("main h2", "2 passages");
  for (const p of [ana, ben]) {
    await p.open(".codes button", "Trust");
    const definition = await p.run("return document.querySelector('#definition').value");
    assert.equal(definition, "Relying on a person");
    await p.find("main h2", "2 passages");
  }
  await ana.click("button", "Show history");
  await ana.find(".history", "kept Ana's");
  await ana.shot("7-code");

  // What isn't saved yet is still there after looking at something else.
  await ana.type("#definition", " or a place");
  await ana.click(".codes button", "Safety");
  await ana.find("main .code-name", "");
  await ana.click(".codes button", "Trust");
  await ana.find("#unsaved");
  assert.equal(await ana.run("return document.querySelector('#definition').value"), "Relying on a person or a place");
  await ana.click("#definition");
  await ana.press("\uE003".repeat(" or a place".length));
  await ana.find("#save-code:disabled");

  // Ana can jump to Ben's passage but not remove it.
  await ana.click(".passages button", "Ben");
  await ana.click("mark", "felt safe there");
  await ana.find("aside", "Ben");
  const buttons = await ana.run("return document.querySelectorAll('aside li button').length");
  assert.equal(buttons, 1);

  // Ana adds a page that is turned on its side, and starts to interpret.
  await ana.addPdf(notes);
  await ana.code("closed", "Barriers");

  await ana.click("[aria-label='Add an interpretation']");
  await ana.type("#new-interpretation", "What is trust?");
  await ana.click("#add-interpretation");
  await ana.type("#writing", "First idea.\uE007\uE007Second idea.");
  // Straight to sharing, without waiting for it to save itself.
  await ana.share();
  await carry(ana, ben);
  await ben.open(".interpretations button", "What is trust?");
  await ben.find("#writing", "Second idea.");
  assert.equal((await textOf(ben)).trim(), "First idea.\n\nSecond idea.");
  await ben.find(".privacy", "can read and edit it");

  // Both change the same paragraph. Ben is still typing when Ana's arrives.
  await ana.write(" Ana adds this.");
  await ana.share();
  await ben.write(" Ben adds that.");
  await carry(ana, ben);
  await ben.find("#versions", "2 versions");
  await ben.press(" And more.");
  await ben.find(".interpretation [role=status]", "Saved");
  await ben.find("#writing", "Ben adds that. And more.");
  await ben.click("#versions [role=tab]", "Ana");
  await ben.find("#writing", "Ana adds this.");
  await ben.shot("11-versions");
  await ben.click("#keep-all");
  await ben.find(".interpretation:not(:has(#versions))");
  await ben.share();
  await carry(ben, ana);
  for (const p of [ana, ben]) {
    await p.find("#writing", "Ana adds this.");
    await p.find("#writing", "Ben adds that. And more.");
  }
  await ana.menu("interpretation", "Show history");
  await ana.find(".history", "combined Ana's and their own text");
  await ana.shot("12-combined");

  // An earlier version can be read, and gone on with. So can the later one.
  const now = (await textOf(ana)).trim();
  await ana.run(`[...document.querySelectorAll(".history button")].at(-2).click()`);
  await ana.find("dialog .read-text", "Second idea.");
  await ana.shot("12-earlier");
  await ana.click("#put-back");
  await ana.find("body:not(:has(dialog))");
  await ana.find(".interpretation [role=status]", "Saved");
  assert.equal((await textOf(ana)).trim(), "First idea.\n\nSecond idea.");
  await ana.click(".history li:nth-child(2) button");
  await ana.click("#put-back:not(:disabled)");
  await ana.find("#writing", "And more.");
  await ana.find(".interpretation [role=status]", "Saved");
  assert.equal((await textOf(ana)).trim(), now);

  // Ana deletes something that Ben is typing in just then. What he typed stays.
  await ana.click("[aria-label='Add an interpretation']");
  await ana.type("#new-interpretation", "Passing thought");
  await ana.click("#add-interpretation");
  await ana.find("#writing");
  await ana.share();
  await carry(ana, ben);
  await ben.open(".interpretations button", "Passing thought");
  await ben.find("#writing");
  await ana.menu("interpretation", "Delete…");
  await ana.click("dialog button.danger");
  await ana.find("main", "Choose a source to read");
  await ana.share();
  await ben.write("Worth keeping.");
  await carry(ana, ben);
  await ben.find(".interpretation", "Ana deleted this");
  assert.equal((await textOf(ben)).trim(), "Worth keeping.");
  await ben.menu("interpretation", "Delete…");
  await ben.click("dialog button.danger");
  await ben.find("main", "Choose a source to read");
  await ben.share();
  await carry(ben, ana);
  await ben.open(".interpretations button", "What is trust?");

  // Ana keeps an interpretation private, and links to it from the shared one.
  await ana.click("[aria-label='Add an interpretation']");
  await ana.type("#new-interpretation", "Doubts about Ben\uE007Are they too quick?");
  await ana.click("#add-interpretation");
  await ana.find("#writing", "Are they too quick?");
  await ana.click("#private");
  await ana.find(".privacy", "only on this computer");
  await ana.find(".interpretations button", "private");
  await ana.shot("21-private");
  await ana.open(".interpretations button", "What is trust?");
  await ana.find(".interpretations button[aria-current]", "What is trust?");
  await ana.write("\uE007\uE007See [[Doubts");
  await ana.find(".cm-tooltip-autocomplete li", "Doubts about Ben");
  await sleep(200);
  await ana.press("\uE007");
  await ana.find(".chip.interpretation", "Doubts about Ben");
  await ana.find(".interpretation [role=status]", "Saved");

  // Ana links to a code while writing, by typing.
  await ana.write("\uE007\uE007Compare [[Barr");
  await ana.find(".cm-tooltip-autocomplete li", "Barriers");
  await ana.shot("13-suggest");
  await sleep(200);
  await ana.press("\uE007");
  await ana.find(".chip.code", "Barriers");
  assert.match(await ana.text("#writing"), /Compare Barriers/);

  // She adds an uncoded passage, and follows the links both ways.
  await ana.open(".sources button", "Interview 1");
  await ana.select("one nurse who listened");
  await ana.click(".interpret-this");
  await ana.choose("#interpret-as", "What is trust?");
  await ana.shot("14-add");
  await ana.click("#add-evidence:not(:disabled)");
  await ana.click(".interpreted .link", "What is trust?");
  await ana.find(".interpretation .passages li", "one nurse who listened");
  await ana.click("mark.bears", "one nurse who listened");
  await ana.find("aside .interpreted .link", "What is trust?");
  await ana.shot("15-added");
  await ana.shot("16-writing");
  // Other programs get what people see. Cut and pasted in Relecta, links stay links.
  const whole = await textOf(ana);
  await ana.click("#writing .cm-line");
  for (const letter of "axv") await ana.control(letter);
  await ana.find("#writing .chip.code", "Barriers");
  assert.equal((await textOf(ana)).trim(), whole.trim());
  for (const letter of "ac") await ana.control(letter);
  await ana.open("[aria-label='New code']");
  await ana.control("v");
  const pasted = await ana.run("return document.querySelector(\"[aria-label='New code']\").value");
  assert.match(pasted, /Compare Barriers/);
  assert(!pasted.includes("relecta:") && !pasted.includes(">"));
  await ana.control("a");
  await ana.press("\uE003");
  await ana.click(".interpretation .passages button", "one nurse who listened");
  await ana.find("mark.bears[aria-pressed=true]", "one nurse who listened");
  await ana.open(".codes button", "Barriers");
  await ana.click(".mentioned button", "What is trust?");

  // A renamed code shows its new name in the text.
  await ana.click(".chip.code", "Barriers");
  await ana.type(".code-view .code-name", "Closed doors", { clear: true });
  await ana.click("#save-code");
  await ana.find("#save-code:disabled");
  await ana.open(".interpretations button", "What is trust?");
  await ana.find(".chip.code", "Closed doors");

  // The source opens beside it, and passages can be added from there.
  await ana.click(".interpretation .passages button", "one nurse who listened");
  await ana.find("main.split .text", "I started to trust her");
  await ana.write("\uE007\uE007Being heard comes first.\uE007");
  // An empty line just started survives saving by itself.
  await ana.find(".interpretation [role=status]", "Saving");
  await ana.find(".interpretation [role=status]", "Saved");
  await ana.press("Then trust follows.");
  await ana.select("could ask questions");
  await ana.click(".interpret-this");
  await ana.choose("#interpret-as", "What is trust?");
  await ana.click("#add-evidence:not(:disabled)");
  await ana.find(".interpretation .passages li", "could ask questions");
  await ana.find("mark.bears", "could ask questions");
  assert.match(await textOf(ana), /first\.\nThen trust follows\.$/);

  // She says what a passage means to the person who said it, and then returns to it.
  await ana.select("should not depend on luck");
  await ana.click(".interpret-this");
  await ana.type("#interpret", "Care should be a rule.\uE007She is asking for one.");
  await ana.click("#add-evidence:not(:disabled)");
  await ana.find(".interpreted li", "Care should be a rule.");
  await ana.click(".close-details");
  await ana.click("mark.bears", "should not depend on luck");
  await ana.click("#interpret-this");
  await ana.type("#interpret", "She is thanking that one nurse.");
  await ana.click("#add-evidence:not(:disabled)");
  await ana.find(".interpreted li:nth-child(2)", "thanking");
  await sleep(200);
  assert(await ana.visible(".text .focus"), "Ana can see the passage she is reading");
  await ana.shot("18-beside");
  await ana.click("#close-writing");
  await ana.find("main:not(.split) .interpreted li:nth-child(2)", "thanking");
  await ana.shot("19-passage");

  // Ben sees the passage and the link too, by touch-sized screen.
  await ana.share();
  await carry(ana, ben);
  await ben.find(".chip.code", "Closed doors");
  // The private one stayed with Ana, title and all.
  await ben.find(".chip.interpretation", "private interpretation");
  assert(!inFolder(ben).includes("Doubts"));
  assert(!inFolder(ben).includes("too quick"));
  await ben.shot("17-writing-narrow");
  await ben.click(".interpretation .passages button", "one nurse who listened");
  await ben.find("main.split mark.bears", "one nurse who listened");

  // His text stays in view. What is known about the passage takes its place when asked for.
  await ben.shot("33-behind-narrow");
  await ben.click(".halves button", "This passage");
  await ben.find("aside q", "one nurse who listened");
  await ben.click(".halves button", "What is trust?");
  await ben.find("main.split:has(aside.behind)");
  await ben.click(".halves button", "This passage");
  await ben.click(".close-details");

  // He adds to hers, and it joins what she has.
  await ben.click("mark.bears", "should not depend on luck");
  await ben.click("#interpret-this");
  await ben.choose("#interpret-as", "Care should be a rule.");
  await ben.type("#evidence-why", "I hear anger here.");
  await ben.click("#add-evidence:not(:disabled)");
  await ben.find(".interpreted li:nth-child(3)", "Ben");
  await sleep(200);
  assert(await ben.visible(".text .focus"), "Ben can see the passage he is reading");
  await ben.shot("20-beside-narrow");
  await ben.share();
  await carry(ben, ana);
  await ana.find(".interpreted li:nth-child(3)", "I hear anger here.");

  // Ana writes down what she thinks is going on, starting from a passage.
  await ana.click(".about h1");
  await ana.select("I never felt safe there.");
  await ana.click(".interpret-this");
  await ana.find("#add-evidence:disabled");
  await ana.type("#interpret", "Trust needs time.");
  await ana.type("#evidence-why", "It was the first week");
  await ana.shot("25-interpret");
  await ana.click("#add-evidence:not(:disabled)");
  await ana.find("mark.bears", "I never");
  await ana.open(".interpretations button", "Trust needs time.");
  await ana.find(".interpretation .passages p", "It was the first week");
  await ana.share();
  await carry(ana, ben);

  // Ben finds a passage against it, by touch, and writes an interpretation of his own.
  await ben.click(".close-details");
  await ben.touchSelect("one nurse who listened");
  await ben.click(".interpret-this");
  await ben.choose("#interpret-as", "Trust needs time.");
  await ben.type("#evidence-why", "It took one person, not time");
  await ben.shot("26-interpret-narrow");
  await ben.click("#add-evidence:not(:disabled)");
  await ben.click(".interpreted .link", "Trust needs time.");
  await ben.open("[aria-label='Add an interpretation']");
  await ben.type("#new-interpretation", "Trust needs one person who listens.");
  await ben.click("#add-interpretation");
  await ben.find(".interpretation #title");
  // He puts it in a new folder.
  await ben.choose("#folder", "New folder…");
  await ben.type("#folder-name", "About trust");
  await ben.click("#save-folder:not(:disabled)");
  // The window over everything has to be gone first.
  await ben.find("body:not(:has(dialog))");
  await ben.click(".toggle");
  await ben.find(".interpretations .folder", "one person who listens");
  await ben.click(".toggle");
  await ben.share();
  await carry(ben, ana);
  await ana.find(".interpretation .passages", "It took one person, not time");
  await ana.find(".interpretations .folder", "one person who listens");
  // Ana puts another in it.
  await ana.choose("#folder", "About trust");
  await ana.find(".interpretations .folder .tally", "2");
  await ana.shot("27-interpretation");

  // Passages lead back to their place, and what is typed just before that stays.
  await ana.write("As she says herself.");
  await ana.click(".interpretation .passages button", "one nurse who listened");
  await ana.find("mark.bears[aria-pressed=true]", "one nurse who listened");
  await ana.find("#writing", "As she says herself.");
  await ana.click("#close-writing");
  // They can link to each other.
  await ana.open(".interpretations button", "What is trust?");
  await ana.write("\uE007\uE007So [[one person");
  await ana.find(".cm-tooltip-autocomplete li", "one person who listens");
  await sleep(200);
  await ana.press("\uE007");
  await ana.click(".chip.interpretation", "one person who listens");
  await ana.find(".interpretation .mentioned", "What is trust?");
  await ana.shot("28-linked");
  // She puts the source in a folder too, by right-clicking it. It is shared, so it can't be deleted.
  await ana.click("[aria-label='New folder for sources']");
  await ana.type("#folder-name", "Round one");
  await ana.click("#save-folder:not(:disabled)");
  await ana.find("body:not(:has(dialog))");
  await ana.rightClick(".sources button", "Interview 1");
  await ana.find(".source-menu:not(:has(#delete-source))", "can't be deleted");
  await ana.shot("28-source-menu");
  await ana.choose("#source-folder", "Round one");
  await ana.find(".sources .folder li", "Interview 1");
  // A passage of a code can be dragged into an interpretation.
  await ana.open(".codes button", "Trust");
  const [dragged] = (await ana.text(".passages li q")).split("\n");
  await ana.dragOnto(".code-view .passages li", dragged, ".interpretations .folder-name", "one person who listens");
  await ana.find(".added", "passage added");
  await ana.find(".code-view");
  await ana.click(".interpretations button", "one person who listens");
  await ana.find(".interpretation .passages li", dragged);
  // And from there into its text, as a quote that leads back to its place.
  await ana.quote(dragged);
  await ana.find("#writing .chip.passage");
  await ana.find(".interpretation [role=status]", "Saved");
  await ana.shot("28-quoted");
  await ana.share();
  await carry(ana, ben);
  // Ben has the folder with both.
  await ben.click(".toggle");
  await ben.find(".interpretations .folder .tally", "2");
  await ben.find(".sources .folder li", "Interview 1");
  await ben.shot("29-folder-narrow");

  // Ben writes a field note. Until it is finished, nobody else gets any of it.
  await ben.writeNote();
  await ben.find("#finish-note:disabled");
  assert.match(await ben.run("return document.querySelector('#note-date').value"), /^20\d\d-\d\d-\d\d$/);
  await ben.type("#note-title", "The waiting room");
  await ben.type("#note-place", "Clinic");
  await ben.type("#note-text", "Nobody looks up when a name is called.\uE007\uE007I felt like an intruder.");
  await ben.shot("30-note-narrow");
  // Straight to sharing: the draft is saved, but stays.
  await ben.click("#share");
  await ben.find("dialog", "Everything has been shared. 1 private or unfinished text stays");
  await ben.click("#share-cancel");
  await ben.open("nav input[placeholder='New code']");
  await ben.type("nav input[placeholder='New code']", "Rituals\uE007");
  await ben.find("#share .count", "1");
  await ben.share();
  await carry(ben, ana);
  assert(!inFolder(ana).includes("waiting room") && !inFolder(ana).includes("intruder"));
  // Finished, it is a source like any other.
  await ben.open(".drafts button", "Draft, only on this device");
  await ben.click("#finish-note:not(:disabled)");
  await ben.shot("31-finish");
  await ben.click("#finish-now");
  await ben.find(".text .textLayer", "Nobody looks up");
  await ben.touchSelect("I felt like an intruder.");
  await ben.type("#pick-code", "Safety\uE007");
  await ben.find("mark[data-ids]", "intruder");
  // Going on writing takes the code away, after asking.
  await ben.click("#reopen", "…");
  await ben.click("#reopen-now");
  await ben.find("#note-text");
  assert.match(await ben.run("return document.querySelector('#note-text').value"), /intruder\.$/);
  await ben.type("#note-text", " Why?");
  await ben.click("#finish-note:not(:disabled)");
  await ben.click("#finish-now");
  await ben.find(".text .textLayer", "Why?");
  assert.equal(await ben.run("return document.querySelectorAll('mark[data-ids]').length"), 0);
  await ben.share();
  // Now that it is shared, it stays as it is.
  await ben.find(".about:not(:has(#reopen))");
  await carry(ben, ana);
  await ana.open(".sources button:has(.tag)", "The waiting room");
  await ana.select("Nobody looks up when a name is called.");
  await ana.click(".interpret-this");
  await ana.type("#interpret", "People have stopped expecting to be next.");
  await ana.click("#add-evidence:not(:disabled)");
  await ana.find("mark.bears", "Nobody looks up");
  await ana.shot("32-field-note");
  await ana.share();
  await carry(ana, ben);
  // Once his app has taken it in.
  await ben.find("mark.bears", "Nobody looks up");

  // What a colleague did is pointed out, until it was looked at.
  for (const p of [ana, ben]) {
    await p.click("#news");
    await p.click("#see-all");
    await p.find("body:not(:has(#news)):not(:has(.new-dot))");
  }
  await ben.open(".sources button", "Interview 1");
  await ben.touchSelect("The staff were");
  await ben.type("#pick-code", "Kindness\uE007");
  await ben.find("mark[data-ids]", "The staff were");
  await ben.open(".codes button", "Silence");
  await ben.type("#definition", "Not being at risk");
  await ben.click("#save-code:not(:disabled)");
  await ben.find("#save-code:disabled");
  await ben.share("First round on the clinic interviews");
  await ana.open(".codes button", "Trust");
  await ana.click(".sources .folder-name", "Round one");
  await carry(ben, ana);
  await ana.find("#news", "New from Ben");
  await ana.find(".sources .folder-name:has(.new-dot)", "Round one");
  await ana.click(".sources .folder-name", "Round one");
  await ana.find(".codes .is-new", "Silence");
  await ana.click("#news");
  await ana.find(".news-people", "First round on the clinic interviews");
  await ana.find(".news-people li", "definition changed");
  await ana.shot("57-news");
  await ana.click(".news-people button", "1 passage coded");
  await ana.find(".news-bar", "Ben");
  await ana.find("mark[data-ids]", "The staff were");
  await ana.find(".sources:not(:has(.is-new))");
  await ana.shot("58-news-page");
  await ana.click(".codes button", "Silence");
  await ana.find(".codes:not(:has([aria-current] .new-dot)) .is-new", "Kindness");
  await ana.click(".codes button", "Kindness");
  await ana.find("body:not(:has(#news)):not(:has(.new-dot))");
  await ana.open(".sources button", "Interview 1");
  await ana.find("mark[data-ids]", "The staff were");
  assert(!(await ana.run("return Boolean(document.querySelector('.news-bar'))")));
  // On a narrow screen too.
  await ana.select("could ask questions");
  await ana.type("#pick-code", "Safety\uE007");
  await ana.find("mark[data-ids]", "could ask questions");
  await ana.share("Have a look at this");
  await carry(ana, ben);
  await ben.click("#news");
  await ben.find(".news-people", "Have a look at this");
  assert(
    await ben.run(
      `const { left, right, bottom } = document.querySelector("#news + .menu-items").getBoundingClientRect();
       return left >= 0 && right <= innerWidth && bottom <= innerHeight`,
    ),
  );
  await ben.shot("59-news-narrow");
  await ben.click(".news-people button", "Interview 1");
  await ben.find(".news-bar", "Ana");
  await ben.find("body:not(:has(#news))");
  await ben.shot("60-news-page-narrow");

  // Everything is shared, so both see the same project check.
  const checks = [];
  for (const p of [ana, ben]) {
    await p.click("#share");
    await p.find("dialog", "Everything has been shared");
    checks.push(await p.text(".fingerprint"));
    await p.click("#share-cancel");
  }
  assert.match(checks[0], /^[0-9a-f]{4} [0-9a-f]{4}$/);
  assert.equal(checks[0], checks[1]);

  // A stray copy is ignored, and mentioned without interrupting.
  const share = readdirSync(folderOf(ana), { recursive: true }).find((f) => f.endsWith(".relecta"));
  cpSync(join(folderOf(ana), share), join(folderOf(ana), share.replace(".relecta", " (conflicted copy).relecta")));
  await ana.look();
  await ana.find("#share .attention");
  await ana.click("#share");
  await ana.find("#folder-messages li");
  await ana.shot("22-messages");
  await ana.click("#share-cancel");

  // Both have exactly the same PDFs.
  const pdfs = (p) => readdirSync(join(dir, p.name, "data"), { recursive: true }).map(String).filter((f) => /\/pdfs\/./.test(f)).map((f) => f.slice(-68)).sort();
  assert.equal(pdfs(ana).length, 3);
  assert.deepEqual(pdfs(ana), pdfs(ben));
  assert(!inFolder(ana).includes("Lopez"));

  // Ana searches everything: a result leads to the words themselves.
  await ana.control("f");
  await ana.type("#search", "NEVER  felt");
  await ana.find("#results [aria-label=Sources] mark", "never felt");
  await ana.shot("30-search");
  await ana.click("#results [aria-label=Sources] .place");
  await ana.find("mark.focus", "never");
  assert(await ana.visible("mark.focus"));
  await ana.type("#search", "too quick", { clear: true });
  await ana.click("#results [aria-label=Interpretations] .place", "too quick");
  await ana.find("#writing", "Are they too quick?");
  await sleep(200);
  assert.equal(await ana.run("return getSelection().toString()"), "too quick");
  await ana.type("#search", "zzz", { clear: true });
  await ana.find("#results", "Nothing found");
  await ana.type("#search", "\uE00C");
  await ana.find(".sources button", "Interview 1");

  // She exports to Word. What is private stays out, until she wants it in.
  const document = join(dir, "Report.docx");
  await ana.menu("project", "About Relecta");
  await ana.find("dialog h2", "Relecta 0.");
  await ana.click("#about-close");
  await ana.menu("project", "Export to Word…");
  await ana.click("#export-codes");
  await ana.shot("31-export");
  await ana.type("#export-path", document);
  await ana.click("#export-now");
  await ana.find("dialog", "Report.docx");
  await ana.click("#export-close");
  const exported = readFileSync(document, "utf8");
  assert(exported.startsWith("PK") && exported.includes("I never felt safe there.") && exported.includes("Interview 1, p. 1"));
  assert(!exported.includes("Doubts about Ben") && !exported.includes("too quick"));
  if (shots) writeFileSync(join(shots, "Report.docx"), readFileSync(document));
  await ana.open(".interpretations button", "Doubts about Ben");
  await ana.menu("interpretation", "Export to Word…");
  await ana.find("dialog .warning", "a private interpretation");
  // A name that was typed never replaces a file.
  await ana.type("#export-path", join(dir, "Report"));
  await ana.click("#export-now");
  await ana.find("dialog .error", "already a document");
  assert.equal(readFileSync(document, "utf8"), exported);
  await ana.type("#export-path", " 2");
  await ana.click("#export-now");
  await ana.find("dialog", "Report 2.docx");
  await ana.click("#export-close");
  assert(readFileSync(join(dir, "Report 2.docx"), "utf8").includes("too quick"));

  // Ana makes a backup, codes something, and is reminded that it isn't shared.
  const backup = join(dir, "backup.relectabackup");
  await ana.menu("project", "Back up…");
  await ana.type("#backup-path", backup);
  await ana.click("#back-up");
  await ana.find("dialog h2", "Backed up");
  await ana.click("#backup-close");
  await ana.open(".codes button", "Safety");
  await ana.type("#definition", "Not being harmed");
  await ana.click("#save-code");
  await ana.find("#save-code:disabled");
  await ana.menu("project", "Close project");
  await ana.find("dialog h2", "Close without sharing?");
  await ana.shot("23-closing");
  await ana.click("#close-anyway");
  await ana.find(".recent button", "1 not shared yet");

  // The backup holds what is private, but not the later change.
  await ana.click("[role=tab]", "Restore a backup");
  await ana.type("#restore-path", backup);
  await ana.click("button.primary", "Restore project");
  await ana.open(".interpretations button", "Doubts about Ben");
  await ana.find("#writing", "Are they too quick?");
  await ana.open(".codes button", "Safety");
  assert.equal(await ana.run("return document.querySelector('#definition').value"), "");

  // She lets an AI assistant read the project. Nobody can before that.
  await ana.menu("project", "AI assistant…");
  await ana.find("dialog .warning", "goes to the AI model");
  await ana.shot("40-assistant-warning");
  await ana.click("#allow-assistant");
  const settings = async () => {
    await ana.find("#assistant-settings");
    return JSON.parse(await ana.run("return document.querySelector('#assistant-settings').value")).mcpServers.relecta;
  };
  const program = await settings();
  await ana.shot("41-assistant-settings");
  await ana.click("dialog .tabs button", "address");
  const address = await settings();
  await ana.click("#assistant-close");
  await ana.find("#assistant-on", "Assistant can read");
  // Only with the key, and never from a web page.
  assert.equal(await ask({ url: address.url }, "tools/list"), 401);
  assert.equal(await ask({ url: address.url, headers: { Authorization: "Bearer 0" } }, "tools/list"), 401);
  assert.equal(await ask(address, "tools/list", {}, { Origin: "http://127.0.0.1" }), 403);
  assert.equal((await ask(address, "tools/list")).tools.length, 7);
  const call = async (name, takes) => {
    const { content, isError } = await ask(address, "tools/call", { name, arguments: takes });
    return isError ? content[0].text : JSON.parse(content[0].text);
  };
  const book = await call("read_codebook", {});
  const listed = await call("list_project", {});
  assert(book.codes.some((c) => c.name === "Safety") && listed.sources.some((s) => s.title === "Interview 1"));
  for (const said of [listed, await call("search_project", { words: "doubts" }), await call("search_project", { words: "too quick" })]) {
    assert(!/doubts|too quick/i.test(JSON.stringify(said)));
  }
  const codings = [
    { quote: "The staff were", code: "Safety", why: "She looks at them first" },
    { quote: "changed things", new_code: { name: "Turning points", definition: "When something changes", why_no_existing_code_fits: "None is about change" } },
    { quote: "never said", code: "Safety" },
  ];
  assert.match(await call("suggest_codings", { source: "Interview 1", codebook_version: "old", codings }), /has changed/);
  await ana.open(".sources button", "Interview 1");
  const [tools, suggested] = await askProgram(
    program,
    ["tools/list", {}],
    ["tools/call", { name: "suggest_codings", arguments: { source: "Interview 1", codebook_version: book.version, codings } }],
  );
  assert.equal(tools.tools.length, 7);
  assert.deepEqual(JSON.parse(suggested.content[0].text).results.map((r) => r.result), ["suggested", "suggested", "refused"]);

  // They appear by themselves, and count only once she accepts them.
  await ana.find("#suggested-here", "2 suggestions");
  await ana.click("mark.suggested", "The staff");
  await ana.find("aside .offered", "She looks at them first");
  await ana.shot("42-suggested");
  await ana.click("aside .accept");
  await ana.find("aside li small", "Ana, suggested by an AI");
  await ana.click("#suggestions");
  await ana.click(".from-source button", "Accept all");
  await ana.find("#all-now:disabled");
  await ana.click("dialog button", "Cancel");
  await ana.shot("43-suggestions");
  await ana.click(".proposed button.primary", "Add this code");
  await ana.click(".from-source .accept");
  await ana.find(".suggestions", "Nothing is waiting");
  await ana.open(".codes button", "Turning points");
  await ana.find(".code-view .passages", "suggested by an AI");
  // It ends when she turns it off, and the settings stay the same.
  await ana.click("#assistant-on");
  await ana.click("#stop-assistant");
  await ana.click("dialog button", "Cancel");
  await assert.rejects(ask(address, "tools/list"));
  const [off] = await askProgram(program, ["tools/call", { name: "read_codebook", arguments: {} }]);
  assert(off.isError && off.content[0].text.includes("turn on access"));
  await ana.menu("project", "AI assistant…");
  await ana.click("#allow-assistant");
  assert.deepEqual(await settings(), program);
  await ana.click("#assistant-close");
  await ana.menu("project", "Close project");
  await ana.find(".recent");
  await assert.rejects(ask(address, "tools/list"));

  // Ben can remove his copy, because everything in it is shared.
  await ben.menu("project", "Close project");
  await ben.find(".recent button", "Patient experience");
  await ben.shot("9-projects");
  await ben.click(".recent button", "Remove");
  await ben.find("dialog", "safe in the shared folder");
  await ben.click("dialog button.danger");
  await ben.find(".recent", "No projects yet");
  assert(!readdirSync(join(dir, "Ben", "data"), { recursive: true }).some((f) => /project\.db$|\.pdf$/.test(f)));

  // On iPad, everything but sharing works.
  assert(!(await cy.text(".tabs")).includes("Join"));
  await cy.click("[role=tab]", "New project");
  await cy.field("Project name", "On my own");
  await cy.field("Your name", "Cy");
  await cy.click("button.primary", "Create project");
  await cy.addPdf(notes);
  await cy.touchSelect("closed");
  await cy.type("#pick-code", "Barriers\uE007");
  await cy.find("mark", "closed");
  assert(!(await cy.run("return Boolean(document.querySelector('#share'))")));
  await cy.click("#project-menu");
  await cy.find(".menu-items button", "Back up");
  assert(!(await cy.run("return Boolean(document.querySelector('#assistant'))")));
  await cy.click("#project-menu");
  // Field notes too.
  await cy.writeNote();
  await cy.type("#note-title", "First visit");
  await cy.type("#note-text", "Quiet.");
  await cy.click("#finish-note:not(:disabled)");
  await cy.click("#finish-now");
  await cy.find(".text .textLayer", "Quiet.");
  await cy.menu("project", "Back up…");
  await cy.click("#back-up");
  await cy.find("dialog", "On my own 1.relectabackup");
  await cy.click("#backup-close");
  await cy.open("#search");
  await cy.type("#search", "cafe");
  await sleep(300);
  await cy.shot("32-search-ipad");
  await cy.click("#results .place", "Café closed");
  await cy.find("mark.focus", "Café");
  await cy.open("#search");
  await cy.type("#search", "\uE00C");
  await cy.menu("project", "Export to Word…");
  await cy.click("#export-codes");
  assert(!(await cy.run("return Boolean(document.querySelector('#export-path'))")));
  await cy.click("#export-now");
  await cy.find("dialog", "On my own 1.docx");
  await cy.click("#export-close");
  // What was typed but not added is still there when opening the project again.
  await cy.open("[aria-label='Add an interpretation']");
  await cy.type("#new-interpretation", "A thought in between");
  await cy.click(".keep-private");
  await cy.menu("project", "Close project");
  await cy.click(".recent button", "On my own");
  await cy.open("[aria-label='Add an interpretation']");
  assert.deepEqual(
    await cy.run("return [document.querySelector('#new-interpretation').value, document.querySelector('.keep-private').checked]"),
    ["A thought in between", true],
  );
  await cy.menu("project", "Close project");
  await cy.click("[role=tab]", "Restore a backup");
  await cy.click(".recent button", "On my own 1");
  await cy.open(".sources button", "Field notes");
  await cy.find("mark", "closed");

  // Several files can be dropped at once, also while the list is hidden, and are checked one by one.
  await cy.find("#project-list .file-button:not(.drop-zone)", "Choose PDFs");
  await cy.shot("34-choose");
  await cy.click(".toggle.left");
  await cy.find("body:has(#project-list[hidden])");
  await cy.drag("dragenter", "main");
  await cy.find(".drop-zone.large", "Drop PDFs here");
  await cy.shot("35-dropping");
  await cy.type(".drop-zone.large input", [scan, named, pdf].join("\n"));
  await cy.drag("drop", "body");
  await cy.find("#which-file", "1 of 3");
  await cy.find(".checks", "text recognition");
  await cy.click("#skip-file");
  await cy.find("#which-file", "2 of 3");
  assert.equal(await cy.run("return document.querySelector('#title').value"), "Named");
  await cy.shot("36-several");
  await cy.click("#skip-file");
  await cy.find("#which-file", "3 of 3");
  await cy.click("#add-source:not(:disabled)");
  await cy.find(".text .textLayer", "I never felt safe");
  await cy.find("body:has(.drop-zone.large[hidden])");
  // What was stored is the file that was checked, and only that one.
  const kept = readdirSync(join(dir, "Cy", "data"), { recursive: true }).map((f) => basename(f));
  const sha = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
  assert(kept.includes(`${sha(pdf)}.pdf`) && !kept.includes(`${sha(named)}.pdf`));

  // Ana's iPad is Cy's device from here on. It is connected with a code, once.
  await cy.menu("project", "Close project");
  // Of her two copies, she keeps the one that is shared.
  const restored = await ana.run(
    `return [...document.querySelectorAll(".recent .row")].find((li) => !li.textContent.includes("not shared yet")).lastElementChild`,
  );
  await ana.call("POST", `/element/${restored[ELEMENT]}/click`, {});
  await ana.click("dialog button.danger");
  await ana.find("body:not(:has(.recent li + li))");
  await ana.click("#pair");
  await ana.click("#show-code");
  const code = await ana.run("return arguments[0].textContent", { [ELEMENT]: await ana.find("#nearby-code") });
  await ana.shot("50-code");
  await cy.click("#pair");
  await cy.type("#type-code", "ABCD");
  await cy.click("dialog button.primary");
  await cy.find("dialog .error", "16 letters");
  await cy.type("#type-code", code.toLowerCase(), { clear: true });
  await cy.click("dialog button.primary");
  await cy.shot("51-type-code");
  await cy.find("#other-state", "Connected");
  await ana.find("#other-state", "Connected");
  await ana.find("#theirs li", "On my own");
  // Nothing is copied until it is asked for.
  await cy.click("[aria-label='Copy Patient experience here']");
  await cy.find(".recent button:not(:disabled)", "Same on your Linux computer");
  await ana.find(".recent button", "Same on your iPad");
  // Cy's device has two copies of this one. Only one of them takes part.
  await ana.click("[aria-label='Copy On my own here']");
  await ana.find(".recent button", "On my own");
  await cy.find(".recent li:has(small) button", "On my own");
  await ana.find("body:has(.recent li + li):not(:has(#theirs))");
  assert.equal(await cy.run("return document.querySelectorAll('.recent small').length"), 2);
  await Promise.all([ana.shot("52-paired"), cy.shot("53-paired-ipad")]);

  // Both have it open. What one does appears on the other, but not private texts.
  await Promise.all([ana, cy].map((p) => p.click(".recent button", "Patient experience")));
  await cy.open(".sources button", "Interview 1");
  await cy.find("mark", "I never");
  await cy.touchSelect("Interviewer: And later on?");
  await cy.type("#pick-code", "Asked on the iPad\uE007");
  await ana.find(".codes button", "Asked on the iPad");
  await cy.open("[aria-label='Add an interpretation']");
  await cy.type("#new-interpretation", "Only on the iPad");
  await cy.click(".keep-private");
  await cy.click("button.primary", "Add");
  await cy.find("#synced", "Same on your");
  await ana.open(".codes button", "Asked on the iPad");
  await ana.type("#definition", "Written on the computer");
  await ana.click("#save-code");
  await cy.open(".codes button", "Asked on the iPad");
  for (let i = 0; (await cy.run("return document.querySelector('#definition').value")) !== "Written on the computer"; i++) {
    assert(i < 100, "the definition arrives while the code is open");
    await sleep(100);
  }
  await ana.find("#synced", "Same on your iPad");
  await cy.click("#synced");
  await cy.find("#last-synced");
  await cy.shot("54-synced");
  await cy.click("dialog button", "Close");
  assert(!(await ana.text()).includes("Only on the iPad"));
  await ana.shot("55-synced-computer");
  // It goes to colleagues when Ana shares it.
  await ana.find("#share .count");
  await ana.share("Worked on my iPad");
  await ana.find("#share:not(:has(.count:not(.attention)))");
  await ana.find("#synced", "Same on your iPad");
  assert(!inFolder(ana).includes("Only on the iPad"));

  // Disconnected on one is disconnected on both. The projects stay.
  await Promise.all([ana, cy].map((p) => p.menu("project", "Close project")));
  await ana.click("#unpair");
  await ana.shot("56-unpair");
  await ana.click("dialog button.danger");
  await ana.find("#pair");
  await cy.find("#pair");
  await cy.find(".recent button", "Patient experience");
  for (const p of ["Ana", "Cy"]) {
    assert(!readdirSync(join(dir, p, "data"), { recursive: true }).some((f) => f.includes("nearby.json")));
  }
  await cy.click(".recent button", "On my own");

  // Nothing can open in place of the app.
  for (const page of ["https://example.org/", "http://127.0.0.1:9/", pathToFileURL(pdf).href]) {
    await cy.run("location.href = arguments[0]", page).catch(() => {});
    await sleep(300);
    assert.match(await cy.run("return location.href"), /^tauri:/);
  }

  // A project from before is shown, but neither opened nor changed.
  const before = join(dir, "Cy/data/org.relecta.relecta/projects/before");
  mkdirSync(before);
  writeFileSync(join(before, "project.json"), '{"relecta":1,"name":"Old study"}');
  await cy.menu("project", "Close project");
  await cy.find("#old-projects li", "Old study");
  await cy.shot("24-old");
  assert.deepEqual(readdirSync(before), ["project.json"]);

  console.log("Two people coded, disagreed, and ended up with the same project.");
} catch (e) {
  for (const p of people) await p.shot(`failed-${p.name}`).catch(() => {});
  console.error(e);
  process.exitCode = 1;
} finally {
  await Promise.all(people.map((p) => p.stop()));
  updates.close();
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
}
