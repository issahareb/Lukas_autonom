// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
// Operator-only counterpart of the read-only goal supervision startup gate.
// Never executed by installation, deployment, scheduled work or test scripts.
if (process.argv.length !== 3 || process.argv[2] !== "--allow-paid") {
  console.error("Manual model checks require --allow-paid and may incur provider charges.");
  process.exitCode = 2;
} else {
  try {
    const { register } = await import("tsx/esm/api");
    const unregister = register();
    try {
      const { reviewProbe } = await import("../src/lib/review-probe.ts");
      await reviewProbe({ allowPaid: true });
    } finally { unregister(); }
  } catch {
    // A provider error can contain request data or configuration.
    console.error("Manual review could not be verified. No automatic retry.");
    process.exitCode = 1;
  }
}
