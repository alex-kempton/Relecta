// The version is in three places, and in the name of a release: node scripts/check-version.mjs v0.0.1
import { readFileSync } from "node:fs";

const read = (name) => readFileSync(new URL(`../${name}`, import.meta.url), "utf8");
const found = {
  "package.json": JSON.parse(read("package.json")).version,
  "src-tauri/tauri.conf.json": JSON.parse(read("src-tauri/tauri.conf.json")).version,
  "src-tauri/Cargo.toml": /^version = "(.*)"$/m.exec(read("src-tauri/Cargo.toml"))?.[1],
};
const wanted = process.argv[2]?.replace(/^v/, "") ?? found["package.json"];
const wrong = Object.entries(found).filter(([, version]) => version !== wanted);
for (const [name, version] of wrong) console.error(`${name} has version ${version}, not ${wanted}`);
process.exit(wrong.length ? 1 : 0);
