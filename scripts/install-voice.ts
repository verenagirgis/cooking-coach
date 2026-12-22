/** Downloads the natural voice (about 93 MB, Apache 2.0) into .cache/kokoro. npm run voice:install */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { VOICE_DIR } from "../src/server/kokoro.ts";

// A fixed revision and checksums: what was tested is exactly what gets installed.
const BASE = "https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/1939ad2a8e416c0acfeecc08a694d14ef25f2231";
const FILES = {
  "onnx/model_quantized.onnx": "fbae9257e1e05ffc727e951ef9b9c98418e6d79f1c9b6b13bd59f5c9028a1478",
  "tokenizer.json": "77a02c8e164413299b4b4c403b14f8e0e1c1b727db4d46a09d6327b861060a34",
  "voices/af_heart.bin": "d583ccff3cdca2f7fae535cb998ac07e9fcb90f09737b9a41fa2734ec44a8f0b",
};
const sha256 = (data: Uint8Array) => createHash("sha256").update(data).digest("hex");

mkdirSync(VOICE_DIR, { recursive: true });
for (const [remote, expected] of Object.entries(FILES)) {
  const target = path.join(VOICE_DIR, path.basename(remote));
  if (existsSync(target) && sha256(readFileSync(target)) === expected) {
    console.log(`✓ ${path.basename(remote)} is already here`);
    continue;
  }
  console.log(`Downloading ${path.basename(remote)}…`);
  const res = await fetch(`${BASE}/${remote}`);
  if (!res.ok) throw new Error(`Download failed: ${res.status}`);
  const data = new Uint8Array(await res.arrayBuffer());
  if (sha256(data) !== expected) throw new Error(`${remote} does not match its checksum. Nothing was saved.`);
  writeFileSync(`${target}.part`, data);
  renameSync(`${target}.part`, target);
  console.log(`✓ ${path.basename(remote)}`);
}
console.log("The natural voice is ready. Restart the app to use it.");
