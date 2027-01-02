// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import { fork } from "node:child_process";
let stopping = false,
  child;
function start() {
  let restart = false;
  child = fork(new URL("./server.mjs", import.meta.url), [], {
    stdio: ["inherit", "inherit", "inherit", "ipc"],
  });
  child.on("message", (m) => {
    if (m === "drain") restart = true;
  });
  child.once("exit", (code) => {
    if (stopping) process.exit(0);
    if (!restart || code !== 0) process.exit(1);
    // Only the old worker's clean exit proves it can no longer answer /health.
    // Losing an optional observer must not stop the replacement worker.
    if (process.connected) process.send("enterprise:restarting", () => {});
    console.log("Enterprise runtime restarting after approval");
    start();
  });
}
for (const s of ["SIGTERM", "SIGINT"])
  process.on(s, () => {
    stopping = true;
    child.kill(s);
  });
start();
