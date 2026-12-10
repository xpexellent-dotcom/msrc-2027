/** Synthetic award transitions shared by organizer, judge and presenter browser fixtures. */
import { createHash, randomUUID } from "node:crypto";
import { onsiteJudgingBasis } from "./research-onsite-ui-fixture.mjs";

export function createAwardFixture(settings) {
  return { settings, records: new Map(), operations: new Map() };
}

function instant(scenario) {
  return new Date(scenario.now ?? Date.now()).toISOString();
}

function score({ rubric, scorecard }) {
  return rubric.reduce((sum, item) => sum + (scorecard.scores.find((value) => value.criterionId === item.id)?.value ?? 0), 0);
}

function category(scenario, categoryId) {
  const { settings } = scenario.awards;
  const required = settings.judgeCount;
  const candidates = scenario.entries.filter((entry) => entry.categoryId === categoryId).map((entry) => {
    const cards = onsiteJudgingBasis(scenario, entry);
    const completed = cards.length;
    return { entry, cards, completed, required, total: completed === required ? cards.reduce((sum, card) => sum + score(card), 0) : null };
  });
  const complete = candidates.length > 0 && candidates.every((candidate) => candidate.completed === required);
  const comparable = complete && candidates.every(({ cards }) => cards.every(({ rubric }) => JSON.stringify(rubric) === JSON.stringify(settings.rubric)));
  const totals = comparable ? candidates.map(({ total }) => total).sort((left, right) => right - left) : [];
  const basisDigest = comparable ? createHash("sha256").update(JSON.stringify([settings, categoryId, candidates.map(({ entry, cards }) => [entry.id, entry.version,
    scenario.publishedAllocations.get(entry.id)?.id, cards.map((card) => [card.assignmentId, entry.assignments.find(({ id }) => id === card.assignmentId)?.version, card.scorecard, card.rubric]),
  ])])).digest("hex") : null;
  return { categoryId, state: comparable ? "ready" : complete ? "incomparable" : "incomplete", basisDigest,
    entries: candidates.map(({ entry, completed, required: count, total }) => ({ submissionId: entry.id, completed, required: count,
      total: comparable ? String(total) : null, rank: comparable ? totals.indexOf(total) + 1 : null, tied: comparable && totals.filter((value) => value === total).length > 1,
    })),
  };
}

export function awardReconciliation(scenario) {
  return scenario.awards.settings.categories.map(({ id }) => category(scenario, id)).filter(({ entries }) => entries.length);
}

function currentBasis(scenario, award) {
  return award.basisDigest === category(scenario, award.categoryId).basisDigest;
}

export function staffAward(scenario, entry, actor) {
  const record = scenario.awards.records.get(entry.id);
  if (!record) return null;
  const { id, categoryId, label, status, reason, tieResolution, supervisor } = record;
  const validate = actor.roles.includes("scientificAdministrator") || actor.roles.includes("superAdmin");
  return { id, categoryId, label, status, reason, tieResolution, basisCurrent: currentBasis(scenario, record),
    supervisorReady: Boolean(supervisor), ...(validate ? { supervisor } : {}),
  };
}

export function participantAward(scenario, entry) {
  const award = scenario.awards.records.get(entry.id);
  if (!award) return { award: null, supervisorRequest: null };
  const published = award.status === "published" ? { categoryId: award.categoryId, label: award.label, publishedAt: award.publishedAt } : null;
  const { supervisorDeadline: deadline, supervisorEvidence: evidence } = scenario.awards.settings;
  const supervisor = award.supervisor;
  const details = supervisor ? { name: supervisor.name, affiliation: supervisor.affiliation, email: supervisor.email, confirmed: supervisor.confirmed } : null;
  const editable = award.status === "winner_pending_supervisor" && currentBasis(scenario, award) && Date.parse(instant(scenario)) < Date.parse(deadline);
  return { award: published, supervisorRequest: { awardId: award.id, deadline, evidence, details, editable } };
}

function recall(scenario, actorId, operationId, input, run) {
  const key = `${actorId}:${operationId}`;
  const fingerprint = JSON.stringify(input);
  const existing = scenario.awards.operations.get(key);
  if (existing) return existing.fingerprint === fingerprint ? existing.result : { state: "conflict" };
  const result = run();
  if (["prepared", "saved", "confirmed", "published", "withdrawn"].includes(result.state)) scenario.awards.operations.set(key, { fingerprint, result });
  return result;
}

export function saveAwardSupervisor(scenario, actor, { award_id: awardId, details, operation_id: operationId }) {
  const record = scenario.awards.records.get(actor.presenterScenario.ownerSubmissionId);
  if (!record || record.id !== awardId) return { state: "denied" };
  return recall(scenario, actor.actorId, operationId, [awardId, details], () => {
    if (!currentBasis(scenario, record) || record.status !== "winner_pending_supervisor") return { state: "locked" };
    if (Date.parse(instant(scenario)) >= Date.parse(scenario.awards.settings.supervisorDeadline)) return { state: "expired" };
    record.supervisor = { ...details, id: randomUUID() };
    return { state: "saved" };
  });
}

function prepare(scenario, entry, payload) {
  const { categoryId, reason, tieResolution, basisDigest } = payload;
  if (entry.categoryId !== categoryId) return { state: "invalid" };
  const reconciliation = category(scenario, categoryId);
  if (reconciliation.state !== "ready") return { state: "reviews_incomplete" };
  if (basisDigest !== reconciliation.basisDigest) return { state: "conflict" };
  const candidate = reconciliation.entries.find(({ submissionId }) => submissionId === entry.id);
  if ((candidate?.tied || reconciliation.entries.some(({ rank, tied }) => rank === 1 && tied)) && !tieResolution.trim()) return { state: "tie_resolution_required" };
  const { settings, records } = scenario.awards;
  if (Date.parse(instant(scenario)) >= Date.parse(settings.supervisorDeadline)) return { state: "locked" };
  if (records.get(entry.id)?.status === "confirmed" || records.get(entry.id)?.status === "published") return { state: "locked" };
  const label = settings.categories.find(({ id }) => id === categoryId).label;
  records.set(entry.id, { id: randomUUID(), status: "winner_pending_supervisor", categoryId, label, basisDigest, reason, tieResolution,
    supervisor: null, publishedAt: null,
  });
  return { state: "prepared" };
}

function applyAward(scenario, actor, { action, payload }) {
  const entry = scenario.entries.find(({ id }) => id === payload.submissionId);
  if (!entry) return { state: "denied" };
  if (entry.version !== payload.expectedVersion) return { state: "conflict" };
  if (action === "prepare_award") return prepare(scenario, entry, payload);
  const award = scenario.awards.records.get(entry.id);
  if (!award || award.id !== payload.awardId) return { state: "denied" };
  if (action === "withdraw_award") {
    const administrator = actor.roles.includes("superAdmin") || actor.roles.includes("scientificAdministrator");
    if (award.status === "published" || award.status === "confirmed" && (!administrator || currentBasis(scenario, award))) return { state: "locked" };
    scenario.awards.records.delete(entry.id);
    return { state: "withdrawn" };
  }
  if (!currentBasis(scenario, award)) return { state: "reviews_incomplete" };
  if (action === "confirm_award") {
    if (award.status !== "winner_pending_supervisor") return { state: "locked" };
    if (!award.supervisor) return { state: "supervisor_required" };
    if (award.supervisor.id !== payload.supervisorId) return { state: "conflict" };
    award.status = "confirmed";
    return { state: "confirmed" };
  }
  if (action !== "publish_award") return { state: "invalid" };
  if (award.status === "published") return { state: "locked" };
  if (award.status !== "confirmed") return { state: "confirmation_required" };
  award.publishedAt = instant(scenario);
  award.status = "published";
  return { state: "published" };
}

export function staffAwardWrite(scenario, actor, input) {
  return recall(scenario, actor.actorId, input.operation_id, [input.action, input.payload], () => applyAward(scenario, actor, input));
}
