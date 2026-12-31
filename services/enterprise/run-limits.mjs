// SPDX-License-Identifier: AGPL-3.0-only
// Only the deployment operator sets capacity. Public demos cannot raise it.
export function runLimits(env = {}, demo = false) {
  function value(key, fallback) {
    const raw = env[key];
    if (raw === undefined) return fallback;
    if (typeof raw !== "string" || !/^[1-9][0-9]*$/.test(raw) || Number(raw) > 2147483647)
      throw Error(key + " must be a positive PostgreSQL integer");
    return demo ? Math.min(fallback, Number(raw)) : Number(raw);
  }
  return Object.freeze({
    runsPerUserDay: value("ENTERPRISE_RUNS_PER_USER_DAY", 10),
    totalRunsPerDay: value("ENTERPRISE_RUNS_PER_DAY", 40),
    maxParallelRuns: value("ENTERPRISE_PARALLEL_RUNS", 3),
  });
}

export function fitsDaily(limits, counts, needed = 1) {
  return counts.own + needed <= limits.runsPerUserDay &&
    counts.total + needed <= limits.totalRunsPerDay;
}
