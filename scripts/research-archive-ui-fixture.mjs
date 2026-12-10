import { randomUUID } from "node:crypto";

/** Synthetic provider only. Archive permissions and state changes also run against PostgreSQL. */
export function seedResearchArchive(seed) {
  return { candidate: seed.award, record: null, operations: new Map() };
}

function recordForRead(scenario) {
  return scenario?.record ? [scenario.record] : [];
}

function mutate(scenario, actorId, input, change) {
  const key = `${actorId}:${input.operation_id}`;
  const fingerprint = JSON.stringify([input.action, input.payload]);
  const previous = scenario.operations.get(key);
  if (previous) return previous.fingerprint === fingerprint ? previous.result : { state: "conflict" };
  const result = change();
  if (["prepared", "saved", "published"].includes(result.state)) scenario.operations.set(key, { fingerprint, result });
  return result;
}

export function staffResearchArchive(scenario, person, input) {
  if (!person.roles.some((role) => role === "scientificAdministrator" || role === "superAdmin")) return { state: "denied" };
  if (!scenario) return { state: "closed" };
  const { awardId, displayName, awardLabel } = scenario.candidate;
  if (input.action === "list") return { state: "ready", publicEnabled: true,
    candidates: scenario.record ? [] : [{ awardId, displayName, awardLabel }], records: recordForRead(scenario) };
  return mutate(scenario, person.actorId, input, () => {
    const payload = input.payload;
    if (input.action === "prepare" && payload.awardId === awardId) {
      if (scenario.record) return { state: "conflict" };
      scenario.record = { id: randomUUID(), displayName, awardLabel, version: 0, state: "pending" };
      return { state: "prepared" };
    }
    if (input.action !== "publish" || scenario.record?.id !== payload.recordId) return { state: "denied" };
    if (scenario.record.state !== "consented" || scenario.record.version !== payload.expectedVersion) return { state: "conflict" };
    scenario.record.state = "published";
    return { state: "published" };
  });
}

export function ownerResearchArchive(scenario, person, input) {
  const owner = scenario?.candidate.ownerId === person.actorId;
  if (input.action === "list") return { state: "ready", enabled: true, records: owner ? recordForRead(scenario) : [] };
  if (!owner || input.action !== "consent" || scenario.record?.id !== input.payload.recordId) return { state: "denied" };
  return mutate(scenario, person.actorId, input, () => {
    const entry = scenario.record;
    const { granted, expectedVersion } = input.payload;
    if (entry.version !== expectedVersion) return { state: "conflict" };
    if (granted === ["consented", "published"].includes(entry.state)) return { state: "locked" };
    entry.version += 1;
    entry.state = granted ? "consented" : "revoked";
    return { state: "saved" };
  });
}

export function publicResearchArchive(scenarios) {
  return { state: "ready", winners: Array.from(scenarios).flatMap(({ record }) => record?.state === "published"
    ? [{ displayName: record.displayName, awardLabel: record.awardLabel }] : []) };
}
