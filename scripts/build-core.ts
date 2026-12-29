/**
 * Compiles the Rust core to WebAssembly and puts it next to the code that loads it.
 * The result is committed, so building the site does not need Rust.
 */
import { copyFileSync, statSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

const root = path.resolve(import.meta.dirname, "..");
const TARGET = "wasm32-unknown-unknown";

const build = spawnSync(
  "cargo",
  ["build", "--release", "--locked", "--target", TARGET, "--manifest-path", path.join(root, "core/Cargo.toml")],
  { stdio: "inherit" },
);
if (build.status !== 0) {
  console.error(`\nThe core did not compile. If the target is missing: rustup target add ${TARGET}`);
  process.exit(build.status ?? 1);
}

const from = path.join(root, "core/target", TARGET, "release/vision_rust_core.wasm");
const to = path.join(root, "src/lib/core/core.wasm");
copyFileSync(from, to);
console.log(`src/lib/core/core.wasm: ${(statSync(to).size / 1024).toFixed(0)} KB`);
