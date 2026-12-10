/** Per-scenario closeout state shared by synthetic organizers, reviewers and judges. */

export function createResearchCloseoutFixture(seed) {
  return { ...seed, closedAt: null, operation: null };
}

export function closeResearchFixture(scenario, actor, { payload, operation_id: operationId }) {
  if (!actor.roles.some((role) => role === "superAdmin" || role === "scientificAdministrator")) return { state: "denied" };
  if (payload.confirmation !== true || typeof payload.reason !== "string" || !payload.reason.trim()) return { state: "invalid" };
  const { closeout } = scenario;
  const fingerprint = JSON.stringify([actor.actorId, payload]);
  if (closeout.operation?.id === operationId) return { state: closeout.operation.fingerprint === fingerprint ? "updated" : "conflict" };
  if (closeout.closedAt) return { state: "locked" };
  closeout.closedAt = new Date(scenario.now ?? Date.now()).toISOString();
  closeout.operation = { id: operationId, fingerprint };
  return { state: "updated" };
}

export function reviewerCloseoutFixture(scenario, actor, action, input) {
  const { closeout } = scenario;
  if (!actor.roles.includes("abstractReviewer") || actor.actorId !== closeout.reviewerId) return { state: "denied" };
  if (closeout.closedAt) return { state: "closed" };
  if (action === "queue") return closeout.reviewerQueue;
  if (input.assignment_id !== closeout.reviewerAssignmentId) return { state: "denied" };
  if (action === "packet") return closeout.reviewerPacket;
  if (action === "scorecard" || action === "review_response") return { state: "updated", version: 2 };
  return { state: "denied" };
}
