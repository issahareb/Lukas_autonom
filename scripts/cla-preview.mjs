// SPDX-License-Identifier: AGPL-3.0-only
// Offline simulation. Never use as authorization, CI status or contract evidence.
const id = (x) => typeof x === "string" && /^[1-9][0-9]*$/.test(x);
const timestamp = (value) => {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)
  )
    return NaN;
  const ms = Date.parse(value);
  const normalized = value.includes(".") ? value : value.slice(0, -1) + ".000Z";
  return Number.isFinite(ms) && new Date(ms).toISOString() === normalized
    ? ms
    : NaN;
};
export function preview(pr, registry, policy, asOf = Date.now()) {
  const review = (reason) => ({
    mode: "preview",
    decision: "manual-review",
    reason,
  });
  if (
    !Number.isFinite(asOf) ||
    !policy ||
    !/^[0-9a-f]{64}$/.test(policy.digest ?? "") ||
    !policy.version ||
    !policy.repo ||
    !Array.isArray(registry)
  )
    return review("configuration");
  if (
    !pr ||
    !/^[0-9a-f]{40}$/.test(pr.head ?? "") ||
    pr.head !== pr.reviewedHead ||
    pr.repo !== policy.repo ||
    pr.allContributorsResolved !== true ||
    !Array.isArray(pr.people) ||
    pr.people.length === 0
  )
    return review("scope-or-revision");
  for (const p of pr.people) {
    if (!id(p?.id) || p.kind !== "individual" || p.authorityVerified !== true)
      return review("identity-or-authority");
    const hits = registry.filter(
      (r) =>
        r?.id === p.id &&
        r.repo === pr.repo &&
        r.version === policy.version &&
        r.digest === policy.digest,
    );
    if (
      hits.length !== 1 ||
      hits[0].status !== "verified" ||
      hits[0].allowsAlternativeLicensing !== true ||
      typeof hits[0].evidence !== "string" ||
      !hits[0].evidence.trim() ||
      !(timestamp(hits[0].signedAt) <= asOf)
    )
      return review("evidence");
  }
  return {
    mode: "preview",
    decision: "record-found",
    reason: "manual-legal-review-still-required",
  };
}
