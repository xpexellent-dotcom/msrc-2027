/** Shared synthetic state for the onsite research judging browser journeys. */
import { randomUUID } from "node:crypto";
import { seedSyntheticMaterial } from "./research-materials-ui-storage.mjs";

const scorecardStates = new Set(["assigned", "draft", "completed"]);
const materialBucket = "msrc-research-final-materials";
const materialMime = "application/pdf";

export function createOnsiteFixture({ files }, settings, allocations) {
  const stored = new Map();
  for (const { id, submissionId, name, state, pdfBase64 } of files) {
    const bytes = Buffer.from(pdfBase64, "base64");
    const path = `${randomUUID()}/${id}.pdf`;
    seedSyntheticMaterial(path, bytes, materialMime);
    stored.set(id, { id, submissionId, allocationId: allocations.get(submissionId)?.id, name, state, path, size: bytes.length, mime: materialMime, shared: false });
  }
  return { files: stored, pi: new Map(), settings };
}

function clock(scenario) {
  return scenario.now ?? Date.now();
}

function findAssignment(scenario, id) {
  for (const entry of scenario.entries) {
    const assignment = entry.assignments.find((row) => row.id === id);
    if (assignment) return { entry, assignment };
  }
  return null;
}

function excluded(scenario, entry, actorId) {
  const allocation = scenario.publishedAllocations.get(entry.id);
  if (allocation?.format !== "oral") return null;
  const pi = scenario.onsite.pi.get(entry.id);
  if (!pi || pi.allocationId !== allocation.id) return "pi_required";
  return pi.actorId === actorId ? "coi" : null;
}

function eligibleAssignment(scenario, entry, assignment, actorId) {
  const allocation = scenario.publishedAllocations.get(entry.id);
  return allocation && assignment.allocationId === allocation.id && assignment.judgeId === actorId && scorecardStates.has(assignment.status) && !excluded(scenario, entry, actorId);
}

export function onsiteJudgingBasis(scenario, entry) {
  return entry.assignments.filter((assignment) => assignment.status === "completed" && eligibleAssignment(scenario, entry, assignment, assignment.judgeId))
    .map(({ id, judgeId, scorecard, rubric }) => ({ assignmentId: id, judgeId, scorecard, rubric }));
}

export function onsiteJudgeQueue(scenario, actorId) {
  return scenario.entries.flatMap((entry) => entry.assignments.filter((assignment) => eligibleAssignment(scenario, entry, assignment, actorId))
    .map(({ id, categoryId, version, status, rubric, lockAt, scorecard }) => ({ id, submissionId: entry.id, title: entry.title, categoryId, version, status, rubric, lockAt, scorecard,
      packet: { title: entry.title, body: "Synthetic English background and completed research results." },
      approvedFiles: approvedFiles(scenario, entry.id).map(safeFile), scoreLocked: clock(scenario) >= Date.parse(lockAt),
    })));
}

function safeFile({ id, name, size, mime }) {
  return { id, name, size, mime };
}

function approvedFiles(scenario, submissionId) {
  const allocationId = scenario.publishedAllocations.get(submissionId)?.id;
  return [...scenario.onsite.files.values()].filter((file) => file.submissionId === submissionId && file.allocationId === allocationId && file.state === "clean" && file.shared);
}

export function onsiteMaterialRead(scenario, actorId, assignmentId, fileId) {
  const match = findAssignment(scenario, assignmentId);
  if (!match || !eligibleAssignment(scenario, match.entry, match.assignment, actorId)) return { state: "denied" };
  const file = approvedFiles(scenario, match.entry.id).find((row) => row.id === fileId);
  return file ? { state: "available", fileId, bucket: materialBucket, path: file.path, name: file.name, size: file.size, mime: file.mime } : { state: "denied" };
}

export function onsiteStaffProjection(scenario, entry) {
  const allocation = scenario.publishedAllocations.get(entry.id);
  if (!allocation) return undefined;
  const pi = scenario.onsite.pi.get(entry.id);
  const files = [...scenario.onsite.files.values()].filter((file) => file.submissionId === entry.id && file.allocationId === allocation.id && file.state === "clean")
    .map((file) => ({ ...safeFile(file), shared: file.shared }));
  const piStatus = allocation.format !== "oral" ? "not_required" : !pi ? "required" : pi.allocationId !== allocation.id ? "stale" : pi.actorId ? "matched" : "no_match";
  return { allocationId: allocation.id, format: allocation.format, piVerificationVersion: pi?.version ?? 0, piStatus, files };
}

export function onsiteStaffFixture(scenario, actor, { action, payload }) {
  const scientific = actor.roles.some((role) => role === "superAdmin" || role === "scientificAdministrator");
  if (!scientific) return { state: "denied" };
  const entry = scenario.entries.find((row) => row.id === payload.submissionId);
  if (!entry) return { state: "denied" };
  const allocation = scenario.publishedAllocations.get(entry.id);
  if (!allocation || entry.version !== payload.expectedVersion || allocation.id !== payload.allocationId) return { state: "conflict" };
  if (action === "verify_oral_pi") {
    const previous = scenario.onsite.pi.get(entry.id);
    const version = previous?.allocationId === allocation.id ? previous.version : 0;
    if (payload.expectedPiVersion !== version) return { state: "conflict" };
    if (allocation.format !== "oral") return { state: "invalid" };
    scenario.onsite.pi.set(entry.id, { allocationId: allocation.id, actorId: payload.piActorId, version: version + 1 });
    return { state: "updated" };
  }
  if (action !== "share_judge_material" && action !== "unshare_judge_material") return { state: "invalid" };
  const file = scenario.onsite.files.get(payload.fileId);
  if (!file || file.submissionId !== entry.id || file.allocationId !== allocation.id || file.state !== "clean") return { state: "denied" };
  file.shared = action === "share_judge_material";
  return { state: "updated" };
}

export function onsiteAssignmentWrite(scenario, actor, { action, payload }, fixtures) {
  if (action === "judge" || action === "conflict") {
    const match = findAssignment(scenario, payload.assignmentId);
    if (!actor.roles.includes("facultyJudge") || !match || !eligibleAssignment(scenario, match.entry, match.assignment, actor.actorId)) return { state: "denied" };
    const { assignment } = match;
    if (assignment.version !== payload.expectedVersion) return { state: "conflict" };
    if (action === "judge" && clock(scenario) >= Date.parse(assignment.lockAt)) return { state: "locked" };
    assignment.version++;
    if (action === "conflict") assignment.status = "conflict";
    else {
      assignment.scorecard = payload.scorecard;
      assignment.status = payload.submit ? "completed" : "draft";
    }
    return { state: "updated" };
  }

  const entry = scenario.entries.find((row) => row.id === payload.submissionId);
  const allocation = scenario.publishedAllocations.get(payload.submissionId);
  if (!entry) return { state: "denied" };
  if (!allocation) return { state: "allocation_required" };
  if (entry.version !== payload.expectedVersion) return { state: "conflict" };
  const { settings } = scenario.onsite;
  if (clock(scenario) >= Date.parse(settings.lockAt)) return { state: "closed" };
  const faculty = fixtures.get(payload.judgeId);
  if (!faculty?.roles.includes("facultyJudge") || faculty.presenterScenario?.key !== actor.presenterScenario.key) return { state: "denied" };
  const conflict = excluded(scenario, entry, payload.judgeId);
  if (conflict) return { state: conflict };

  const previous = action === "reassign" ? entry.assignments.find((row) => row.id === payload.assignmentId) : null;
  if (action === "reassign" && (!previous || previous.status !== "conflict" && previous.status !== "withdrawn")) return { state: "invalid" };
  if (entry.assignments.some((row) => row.judgeId === payload.judgeId && row.status !== "withdrawn")) return { state: "duplicate" };
  if (entry.assignments.filter((row) => scorecardStates.has(row.status)).length >= settings.judgeCount) return { state: "full" };
  if (previous) previous.status = "withdrawn";
  const categoryId = previous?.categoryId ?? payload.categoryId;
  entry.categoryId = categoryId;
  entry.assignments.push({ id: randomUUID(), judgeId: faculty.actorId, allocationId: allocation.id, version: 1, status: "assigned", categoryId,
    lockAt: settings.lockAt, rubric: settings.rubric, scorecard: null,
  });
  return { state: "assigned" };
}
