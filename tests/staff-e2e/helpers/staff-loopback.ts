import { createCipheriv, randomBytes } from "node:crypto";
import { expect, type BrowserContext } from "@playwright/test";
import type { Role } from "../../../src/lib/permissions/contract";

export const staffOrigin = "http://127.0.0.1:3219";
const provider = "http://127.0.0.1:3220";
const headers = { apikey: "sb_secret_staff_mock_only" };

/** Exercise the real app handlers using the isolated synthetic staff provider. */
export async function createLoopbackStaffSession(
  context: BrowserContext,
  roles: Role[],
  fixture: Record<string, unknown>,
  actorId = `fb000000-0000-4000-8000-${randomBytes(6).toString("hex")}`,
) {
  const sessionId = `fc000000-0000-4000-8000-${randomBytes(6).toString("hex")}`;
  const now = Date.now();
  const deadline = now + 8 * 3_600_000;
  const timestamp = Math.floor(now / 1000);
  const admin = roles.includes("superAdmin");
  const claims = {
    sub: actorId,
    session_id: sessionId,
    role: "authenticated",
    aal: admin ? "aal2" : "aal1",
    exp: timestamp + 3600,
    amr: [{ method: "password", timestamp }, ...(admin ? [{ method: "totp", timestamp }] : [])],
  };
  const accessToken = "synthetic." + Buffer.from(JSON.stringify(claims)).toString("base64url") + ".synthetic";
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", Buffer.from("b".repeat(64), "hex"), iv);
  cipher.setAAD(Buffer.from("msrc-staff-cookie-v1"));
  const session = { actorId, sessionId, accessToken, refreshToken: "synthetic", deadline, origin: staffOrigin, challengeId: null, factorId: null, challengeExpiresAt: null };
  const sealed = Buffer.concat([cipher.update(JSON.stringify(session), "utf8"), cipher.final()]);
  const value = Buffer.concat([iv, cipher.getAuthTag(), sealed]).toString("base64url");
  const setup = await context.request.post(provider + "/__synthetic/organizer-fixture", {
    headers,
    data: { dashboard: { modules: [], cells: [], suppressionThreshold: 5 }, ...fixture, actorId, sessionId, roles, now, deadline },
  });
  expect(setup.ok()).toBe(true);
  return {
    activate: () => context.addCookies([{ name: "msrc-staff-test", value, url: staffOrigin, httpOnly: true, sameSite: "Strict" }]),
    actions: async (): Promise<{ name: string; [key: string]: unknown }[]> => {
      const response = await context.request.post(provider + "/__synthetic/organizer-actions", { headers, data: { actorId } });
      expect(response.ok()).toBe(true);
      return (await response.json()).actions;
    },
  };
}

export async function useLoopbackStaffSession(context: BrowserContext, roles: Role[], fixture: Record<string, unknown>) {
  const session = await createLoopbackStaffSession(context, roles, fixture);
  await session.activate();
  return session.actions;
}
