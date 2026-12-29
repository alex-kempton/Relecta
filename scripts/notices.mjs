// Collect the notices of everything by others that is in the app, for the About window. Made
// anew for each build, so that it matches what is really in it. Tools that are only used for
// building aren't listed.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const LICENCE_FILE = /^(un)?licen[cs]e|^copying|^notice|^copyright/i;
const MIT = `Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.`;
const BSD_3 = `Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:

1. Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer.

2. Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution.

3. Neither the name of the copyright holder nor the names of its contributors may be used to endorse or promote products derived from this software without specific prior written permission.

THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.`;

/** What each text is for. Many have the same. */
const texts = new Map();
const add = (what, text) => {
  const tidy = text.replace(/\r/g, "").replace(/[ \t]+$/gm, "").replace(/^\n+/, "").trimEnd();
  texts.set(tidy, [...(texts.get(tidy) ?? []), what]);
};
const licencesIn = (dir) => readdirSync(dir, { withFileTypes: true }).filter((f) => f.isFile() && LICENCE_FILE.test(f.name)).map((f) => f.name);

// ---- libraries in Rust ---------------------------------------------------------------------

const systems = ["x86_64-unknown-linux-gnu", "aarch64-apple-darwin", "x86_64-apple-darwin", "aarch64-apple-ios"];
const metadata = JSON.parse(
  execFileSync("cargo", ["metadata", "--format-version", "1", "--locked", ...systems.flatMap((s) => ["--filter-platform", s])], {
    maxBuffer: 1 << 28,
    stdio: ["ignore", "pipe", "inherit"],
  }),
);
const packages = new Map(metadata.packages.map((p) => [p.id, p]));
const links = new Map(metadata.resolve.nodes.map((n) => [n.id, n.deps]));
const inApp = new Set();
const todo = [metadata.packages.find((p) => p.name === "relecta").id];
while (todo.length) {
  const id = todo.pop();
  if (inApp.has(id)) continue;
  inApp.add(id);
  for (const { pkg, dep_kinds } of links.get(id)) {
    const used = dep_kinds.some((k) => k.kind === null);
    if (used && !packages.get(pkg).targets.some((t) => t.kind.includes("proc-macro"))) todo.push(pkg);
  }
}
const own = new Set(metadata.workspace_members);
const missing = [];
for (const p of [...inApp].map((id) => packages.get(id)).sort((a, b) => a.name.localeCompare(b.name))) {
  if (own.has(p.id)) continue;
  const what = `${p.name} ${p.version}`;
  const dir = dirname(p.manifest_path);
  const licence = p.license ?? "";
  // Where there is a choice, Relecta uses the shortest: MIT.
  const choice = /\bMIT\b/.test(licence) && !/\bAND\b/.test(licence);
  const files = licencesIn(dir);
  const mit = files.filter((f) => /mit/i.test(f));
  const chosen = choice && mit.length ? [...mit, ...files.filter((f) => /^(notice|copyright)/i.test(f))] : files;
  for (const file of chosen) add(what, readFileSync(join(dir, file), "utf8"));
  if (chosen.length) continue;
  // It names its licence, but doesn't come with the text.
  const authors = p.authors.map((a) => a.replace(/\s*<.*>/, "")).join(", ") || `the authors of ${p.name}`;
  const from = `Copyright (c) ${authors}${p.repository ? `\n${p.repository}` : ""}`;
  if (choice) add(what, `MIT License\n\n${from}\n\n${MIT}`);
  else if (licence === "BSD-3-Clause") add(what, `BSD 3-Clause License\n\n${from}\n\n${BSD_3}`);
  else if (licence === "MPL-2.0") add(what, `${from}\n\nUnder the Mozilla Public License 2.0, which is in this list, and at https://mozilla.org/MPL/2.0/`);
  else missing.push(`${what} (${licence || "no licence"})`);
}
add("Rust's standard library", `MIT License\n\nCopyright (c) The Rust Project Contributors\nhttps://github.com/rust-lang/rust\n\n${MIT}`);

// ---- libraries in JavaScript ---------------------------------------------------------------

const seen = new Set();
const visit = (name) => {
  if (seen.has(name)) return;
  seen.add(name);
  const dir = join("node_modules", name);
  const { version, dependencies = {} } = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  const files = licencesIn(dir);
  if (!files.length) missing.push(name);
  for (const file of files) add(`${name} ${version}`, readFileSync(join(dir, file), "utf8"));
  Object.keys(dependencies).forEach(visit);
};
Object.keys(JSON.parse(readFileSync("package.json", "utf8")).dependencies).forEach(visit);

// ---- fonts, and what comes with PDF.js -----------------------------------------------------

for (const [what, dir] of [
  ["In PDF.js", "node_modules/pdfjs-dist/cmaps"],
  ["In PDF.js", "node_modules/pdfjs-dist/standard_fonts"],
  ["In PDF.js", "node_modules/pdfjs-dist/wasm"],
  ["Font", "crates/core/fonts"],
]) {
  const files = licencesIn(dir);
  if (!files.length) missing.push(dir);
  for (const file of files) add(`${what}: ${file.replace(/^LICENSE_?/, "") || "character maps"}`, readFileSync(join(dir, file), "utf8"));
}

if (missing.length) {
  console.error(`No licence text found for:\n  ${missing.join("\n  ")}`);
  process.exit(1);
}
const line = "-".repeat(60);
const all = [...texts].map(([text, what]) => `${line}\n${what.join(", ")}\n${line}\n\n${text}\n`);
const intro = `Relecta uses these libraries and fonts, which others made. Not all of them are in the app for every
system. Relecta changes PDF.js a little: see scripts/pdfjs-assets.mjs in its source code.\n`;
if (!existsSync("public")) mkdirSync("public");
writeFileSync("public/notices.txt", `${intro}\n${all.join("\n")}`);
console.log(`Notices of ${inApp.size - own.size + seen.size} libraries, ${texts.size} different texts`);
