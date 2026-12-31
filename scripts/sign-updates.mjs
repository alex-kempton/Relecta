// Sign the downloads that Relecta updates itself with, and list them for the app in latest.json:
//   node scripts/sign-updates.mjs <folder with the downloads> <address of the release>/download/v0.0.2
// Needs TAURI_SIGNING_PRIVATE_KEY (and its _PASSWORD), and RELECTA_UPDATE_KEY, the public key
// that is in the app. Signing with another key would leave everyone unable to update, so each
// signature is checked with that one.
import { execFileSync } from "node:child_process";
import { createHash, createPublicKey, verify } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [folder, address] = process.argv.slice(2);
const { version } = JSON.parse(readFileSync("package.json", "utf8"));
const KINDS = [
  [".AppImage", ["linux-x86_64-appimage"]],
  [".deb", ["linux-x86_64-deb"]],
  [".app.tar.gz", ["darwin-aarch64", "darwin-x86_64"]],
];

const decode = (text) => Buffer.from(text, "base64");
const lines = (text) => decode(text.trim()).toString("utf8").split("\n");

/** As minisign does it: a signature of the file, and one of that together with the comment. */
function check(data, signature) {
  // Two bytes for the kind, eight that say which key it is, and the key.
  const key = decode(lines(process.env.RELECTA_UPDATE_KEY)[1]);
  const [, first, comment, second] = lines(signature);
  const signed = decode(first);
  if (!signed.subarray(2, 10).equals(key.subarray(2, 10))) throw new Error("Signed with another key than the app has");
  const x = key.subarray(10).toString("base64url");
  const pub = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x }, format: "jwk" });
  const said = comment.replace(/^trusted comment: /, "");
  const good =
    signed.subarray(0, 2).toString() === "ED" &&
    verify(null, createHash("blake2b512").update(data).digest(), pub, signed.subarray(10)) &&
    verify(null, Buffer.concat([signed.subarray(10), Buffer.from(said)]), pub, decode(second));
  if (!good) throw new Error("The signature is wrong");
  if (!said.split("\t").includes(`version:${version}`)) throw new Error(`Not signed as version ${version}: ${said}`);
}

const platforms = {};
for (const [ending, targets] of KINDS) {
  const files = readdirSync(folder).filter((name) => name.endsWith(ending));
  if (files.length !== 1) throw new Error(`Expected one file ending in ${ending}, not ${files.length}`);
  const file = join(folder, files[0]);
  execFileSync("node_modules/.bin/tauri", ["signer", "sign", "--app-version", version, file], { stdio: ["ignore", "ignore", "inherit"] });
  const signature = readFileSync(`${file}.sig`, "utf8").trim();
  check(readFileSync(file), signature);
  for (const target of targets) platforms[target] = { url: `${address}/${files[0]}`, signature };
}
writeFileSync(join(folder, "latest.json"), JSON.stringify({ version, platforms }, null, 2));
console.log(`Signed version ${version} for ${Object.keys(platforms).join(", ")}`);
