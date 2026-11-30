"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import Image from "next/image";
import { FormField } from "@/components/forms/form-field";
import { Button } from "@/components/ui/button";
import { Link } from "@/components/ui/link";
import { brandLogo } from "@/content/brand-identity";
import type { Locale } from "@/lib/i18n";
import type { Role } from "@/lib/permissions/contract";
import { staffActionSummary, staffCopy } from "./copy";
import { auditActionLabel, auditResultLabel, auditSearchQuery } from "./audit-labels";
import { canChangeOwnPassword, STAFF_ROLES, staffMenu, type StaffMenuKey, type StaffMenuOptions } from "./menu";
import { PasswordChangeForm } from "./password-change-form";
import { clearStaffDraft, normalizeStaffCode, requestStaff, updateStaffDraft, useStaffDraft } from "./staff-client";
import { isStaffNavigationArea, type StaffAction, type StaffPayload, type StaffPerson, type StaffProfile, type StaffResponse, type StaffScreen, type StaffEmailPreview } from "./ui-contract";
import { StaffLanding, StaffSidebar } from "./console-shell";
import { OrganizerAuditPanel, OrganizerDashboard } from "./organizer-dashboard";
import type { LandingKey } from "./console-copy";
import { RegistrationQueue, type RegistrationFilter } from "./registration-queue";
import { PriorityPanel } from "./priority-panel";
import { EarlyAccessPanel } from "./early-access-panel";
import { RegistrationSettingsPanel } from "./registration-settings-panel";
import { consoleCopy, workspaceCopy } from "./console-copy";
import { EmailPreviewsPanel } from "./email-previews-panel";
import { LaunchReadinessPanel } from "./launch-readiness-panel";
import { CheckInPanel } from "./check-in-panel";
import { ParticipantDetailPanel } from "./participant-detail-panel";
import { MediaLibraryPanel } from "./media-library-panel";
import { ContentEditorPanel } from "./content-editor-panel";
import { contentCopy } from "./content-editor-copy";
import { mediaCopy } from "./media-copy";
import { ReviewPanel } from "./research-panel";
import { ScienceWorkspace } from "./science-workspace";
import { AnnouncementsPanel } from "@/features/announcements/staff-panel";
import { CertificateStaffPanel } from "@/components/certificates/staff-panel";
import { WorkshopStaffPanel } from "@/features/workshops/staff-panel";

const areaFailures = new Set(["area-not-ready", "unavailable", "denied"]);
const errors = new Set(["area-not-ready", "offer-window-not-set", "closed", "unavailable", "invalid-input", "invalid-credentials", "invalid-code", "denied", "limited", "reauthentication-required", "capacity-not-set", "payment-configuration-required", "capacity-below-held", "enable-not-allowed-here", "operation-conflict"]);
function date(value: string | null, locale: Locale, fallback: string) {
  const parsed = value ? Date.parse(value) : NaN;
  return Number.isFinite(parsed) ? new Intl.DateTimeFormat(locale === "ar" ? "ar-SA" : "en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Riyadh", calendar: "gregory" }).format(parsed) : fallback;
}

function RolePicker({ locale, roles, onChange, disabled, ownSuperAdmin = false, id }: { locale: Locale; roles: Role[]; onChange: (roles: Role[]) => void; disabled: boolean; ownSuperAdmin?: boolean; id: string }) {
  const copy = staffCopy[locale];
  return <fieldset className="staff-role-picker" disabled={disabled} id={id}><legend>{copy.roles}</legend>
    {STAFF_ROLES.map((role) => <label key={role}><input type="checkbox" value={role} checked={roles.includes(role)} disabled={ownSuperAdmin && role === "superAdmin"} onChange={(event) => onChange(event.target.checked ? [...roles, role] : roles.filter((item) => item !== role))} /><span>{copy.roleLabels[role]}</span></label>)}
  </fieldset>;
}

function PersonActions({ locale, person, actorId, busy, act }: { locale: Locale; person: StaffPerson; actorId: string; busy: boolean; act: (payload: Omit<StaffPayload, "formToken">) => Promise<StaffResponse> }) {
  const copy = staffCopy[locale];
  const [roles, setRoles] = useState(person.roles);
  const own = person.actorId === actorId;
  const superAdmin = person.roles.includes("superAdmin");
  return <details className="staff-person-actions"><summary>{copy.editRoles}</summary>
    <RolePicker locale={locale} roles={roles} onChange={setRoles} disabled={busy} ownSuperAdmin={own && superAdmin} id={`roles-${person.actorId}`} />
    <div className="staff-actions">
      <Button size="small" disabled={busy} onClick={() => void act({ action: "roles", targetId: person.actorId, roles })}>{copy.saveRoles}</Button>
      {!own ? <Button size="small" variant="secondary" disabled={busy} onClick={() => void act({ action: person.status === "active" ? "suspend" : "reactivate", targetId: person.actorId })}>{person.status === "active" ? copy.suspend : copy.reactivate}</Button> : null}
      <Button size="small" variant="secondary" disabled={busy} onClick={() => void act({ action: "revoke-sessions", targetId: person.actorId })}>{copy.revokeSessions}</Button>
      {superAdmin && !own ? <><Button size="small" variant="secondary" disabled={busy} onClick={() => void act({ action: "reset-authenticator", targetId: person.actorId })}>{copy.resetAuthenticator}</Button><Button size="small" variant="secondary" disabled={busy} onClick={() => void act({ action: "reset-account", targetId: person.actorId })}>{copy.resetAccount}</Button></> : null}
    </div>
  </details>;
}

export function StaffPortal({
  locale, screen, landing, initialProfile, initialPasswordChangeAvailable = false, initialEmailPreviews, initialNavigationFormToken,
  testMode = false, menuOptions, initialRegistrationFilter = "all",
}: {
  locale: Locale; screen: StaffScreen; landing?: LandingKey; initialProfile: StaffProfile | null; initialPasswordChangeAvailable?: boolean;
  initialEmailPreviews?: StaffEmailPreview[]; initialNavigationFormToken?: string; testMode?: boolean;
  menuOptions?: StaffMenuOptions; initialRegistrationFilter?: RegistrationFilter;
}) {
  const copy = staffCopy[locale], router = useRouter(), draft = useStaffDraft();
  const [view, setView] = useState<StaffResponse>({ state: initialProfile ? "authenticated" : "ready", profile: initialProfile, emailPreviews: initialEmailPreviews });
  const [busy, setBusy] = useState(true), [outcome, setOutcome] = useState<string>(""), [query, setQuery] = useState("");
  const [signOutFailure, setSignOutFailure] = useState(false);
  const [participantDetail, setParticipantDetail] = useState<string | null>(null);
  const [queueStatus, setQueueStatus] = useState<RegistrationFilter>(initialRegistrationFilter), [decidedText, setDecidedText] = useState("");
  const queueStatusRef = useRef<RegistrationFilter>(initialRegistrationFilter);
  const [passwordChangeRequested, setPasswordChangeRequested] = useState(false);
  const activity = useRef(0), acknowledgedActivity = useRef(-1);
  const restores = useRef(new Set<AbortController>());
  const inviteEmail = draft.inviteEmail, inviteRoles = draft.inviteRoles;
  const setInviteEmail = (value: string) => updateStaffDraft({ inviteEmail: value });
  const setInviteRoles = (value: Role[]) => updateStaffDraft({ inviteRoles: value });
  const lock = useRef(false), formToken = useRef<string | undefined>(undefined), feedback = useRef<HTMLDivElement>(null);
  const searchQuery = useRef("");
  const logoutRequested = useRef(false);
  const generation = useRef(0), alive = useRef(true), area = isStaffNavigationArea(screen) ? screen : undefined;
  const passwordChangeAvailable = view.passwordChangeAvailable ?? initialPasswordChangeAvailable;
  const profile = view.profile ?? null, menu = profile ? staffMenu(profile.roles, { ...menuOptions, passwordChangeAvailable }) : [];
  const permitted = screen === "security" ? passwordChangeAvailable && !!profile && canChangeOwnPassword(profile.roles) : screen === "certificates" ? !!profile?.roles.some((role) => role === "superAdmin" || role === "registrationWorkshopAdministrator") : screen === "announcements" ? !!profile?.roles.includes("superAdmin") : screen === "workshops" ? !!profile?.roles.some((role) => role !== "participant") : landing ? menu.some((entry) => entry.key === landing) : !area || menu.some((entry) => entry.key === area);
  const enrollment = view.enrollment ?? draft.enrollment;
  const verification = view.state === "pending-email" || view.state === "pending-totp" || view.state === "enroll-totp";
  const language = locale === "en" ? "ar" : "en";
  const restore = useCallback(async (signal?: AbortSignal, search = "", recordActivity = false, navigationFormToken?: string) => {
    const controller = new AbortController(), cancel = () => controller.abort();
    restores.current.add(controller);
    signal?.addEventListener("abort", cancel, { once: true });
    if (signal?.aborted) cancel();
    const requestSignal = controller.signal;
    try {
      const before = generation.current;
      const activitySequence = activity.current;
      let response: StaffResponse;
      const canRecordActivity = () => !logoutRequested.current && !lock.current && before === generation.current;
      const defaultFilter = area !== "registration" || queueStatusRef.current === "all";
      const startup = navigationFormToken && recordActivity && defaultFilter && canRecordActivity() && !requestSignal.aborted
        ? await requestStaff({ action: "activity", ...(area ? { area } : {}), formToken: navigationFormToken }, { signal: requestSignal })
        : undefined;

      if (startup?.state === "authenticated") {
        response = startup;
        acknowledgedActivity.current = activitySequence;
      } else {
        // Recover the session and obtain a fresh token if a rendered token was
        // already used (such as on Back), expired, or the session changed.
        if (startup && (requestSignal.aborted || !canRecordActivity())) return;
        response = await requestStaff(undefined, { signal: requestSignal });
        // Only a mounted navigation or actual input can request an idle-clock touch.
        // Visibility polling by itself observes, so an unattended tab still expires.
        if (canRecordActivity() && recordActivity && response.state === "authenticated" && response.formToken) {
          response = await requestStaff({ action: "activity", formToken: response.formToken }, { signal: requestSignal });
          if (response.state === "authenticated") acknowledgedActivity.current = activitySequence;
        }
        if (!logoutRequested.current && response.state === "authenticated" && area) {
          // A failed area read keeps the signed-in console and explains itself; only the session read decides sign-in state.
          const areaResponse = await requestStaff(undefined, { area, query: area === "audit" ? auditSearchQuery(search, locale) : search, status: area === "registration" ? queueStatusRef.current : undefined, signal: requestSignal });
          response = areaResponse.state === "authenticated" || !areaFailures.has(areaResponse.state) ? areaResponse
            : { ...response, formToken: areaResponse.formToken ?? response.formToken, areaFailure: areaResponse.state };
        }
      }
      if (!alive.current || requestSignal.aborted || lock.current || before !== generation.current) return;
      formToken.current = response.formToken;
      setView((previous) => logoutRequested.current ? { state: "ready", profile: null } : { ...response, enrollment: response.state === "pending-totp" ? previous.enrollment : undefined });
      if (errors.has(response.state)) setOutcome(response.state);
      else if (response.areaFailure) setOutcome(response.areaFailure);
      setBusy(false);
    } finally { signal?.removeEventListener("abort", cancel); restores.current.delete(controller); }
  }, [area, locale]);

  useEffect(() => {
    alive.current = true;
    const pendingRestores = restores.current;
    const controller = new AbortController();
    const startup = window.setTimeout(() => { void restore(controller.signal, "", true, initialNavigationFormToken); }, 0);
    if (screen === "accept-invitation") {
      const parameters = new URLSearchParams(window.location.hash.slice(1));
      const invitationId = parameters.get("invitation"), token = parameters.get("token");
      if (invitationId && token) updateStaffDraft({ invitationId, token });
      if (window.location.hash) window.history.replaceState(window.history.state, "", window.location.pathname);
    }
    const input = (event: Event) => { if (event.isTrusted && document.visibilityState === "visible") activity.current += 1; };
    // Scroll events can also be caused by focus restoration or application code;
    // wheel/pointer/keyboard events distinguish deliberate reading interactions.
    const inputEvents = ["pointerdown", "keydown", "wheel"] as const;
    for (const event of inputEvents) window.addEventListener(event, input, { passive: true });
    const timer = window.setInterval(() => { if (document.visibilityState === "visible" && !lock.current) void restore(undefined, searchQuery.current, activity.current !== acknowledgedActivity.current); }, 60_000);
    const clearPrivate = () => { formToken.current = undefined; setView({ state: "ready", profile: null }); };
    const resume = (event: PageTransitionEvent) => { if (event.persisted) void restore(undefined, searchQuery.current, true); };
    window.addEventListener("pagehide", clearPrivate); window.addEventListener("pageshow", resume);
    return () => { alive.current = false; controller.abort(); for (const pending of pendingRestores) pending.abort(); window.clearTimeout(startup); window.clearInterval(timer); window.removeEventListener("pagehide", clearPrivate); window.removeEventListener("pageshow", resume); for (const event of inputEvents) window.removeEventListener(event, input); };
  }, [initialNavigationFormToken, restore, screen]);

  useEffect(() => { if (outcome && (errors.has(outcome) || outcome in copy.errors)) feedback.current?.focus(); }, [outcome, copy.errors]);

  async function act(payload: Omit<StaffPayload, "formToken">): Promise<StaffResponse> {
    if (lock.current || !formToken.current && payload.action !== "logout") return { state: "unavailable" };
    lock.current = true; generation.current += 1; setBusy(true); setOutcome(""); setDecidedText("");
    setSignOutFailure(false);
    if (payload.action === "logout") {
      logoutRequested.current = true;
      for (const pending of restores.current) pending.abort();
      setView({ state: "ready", profile: null });
      clearStaffDraft();
    }
    if (payload.action === "password-change") setPasswordChangeRequested(true);
    const response = await requestStaff({ ...payload, formToken: formToken.current ?? "" });
    formToken.current = response.formToken;
    if (!alive.current) { lock.current = false; return response; }
    setOutcome(payload.action === "check-in" && response.checkInResult ? "" : response.state);
    if (payload.action === "registration-settings-save" && response.state === "area-not-ready") setView((previous) => ({ ...previous, areaFailure: "area-not-ready" }));
    if (payload.action === "password-change" && ["password-changed", "reauthentication-required", "unavailable"].includes(response.state)) {
      logoutRequested.current = true;
      setView({ state: "ready", profile: null });
      clearStaffDraft();
    }
    if (["signin", "invite-accept"].includes(payload.action) && ["authenticated", "pending-email", "pending-totp", "enroll-totp"].includes(response.state)) logoutRequested.current = false;
    if (["signin", "invite-accept", "enroll-totp", "challenge-totp", "challenge-email", "verify-email", "verify-totp", "logout"].includes(payload.action)) {
      if (!errors.has(response.state)) setView((previous) => ({ ...response, enrollment: response.state === "pending-totp" ? response.enrollment ?? previous.enrollment : undefined }));
      if (!errors.has(response.state)) updateStaffDraft({ password: "", code: "", ...(payload.action === "invite-accept" ? { invitationId: "", token: "" } : {}) });
      if (response.enrollment) updateStaffDraft({ enrollment: response.enrollment });
      if (response.state === "authenticated" || response.state === "signed-out") updateStaffDraft({ enrollment: undefined });
      if (response.state === "authenticated") router.replace(`/${locale}/staff`);
      if (payload.action === "logout") {
        setView({ state: "ready", profile: null });
        clearStaffDraft();
        setSignOutFailure(response.state !== "signed-out");
        if (response.state === "signed-out") router.replace(`/${locale}/staff/sign-in`);
      }
    }
    lock.current = false; setBusy(false);
    if (!response.formToken) await restore();
    if ((["invited", "updated"].includes(response.state) && !["reveal-identity", "check-in", "check-in-undo"].includes(payload.action))
      || ["reset-authenticator", "reset-account"].includes(payload.action) && response.state === "unavailable") await restore(undefined, query);
    return response;
  }

  function submit(event: FormEvent, action: StaffAction) {
    event.preventDefault();
    if (["verify-email", "verify-totp"].includes(action)) {
      if (!/^\d{6}$/.test(draft.code)) { setOutcome("code"); return; }
      void act({ action, code: draft.code, ...(action === "verify-totp" ? { factorId: view.factorId, challengeId: view.challengeId } : {}) }); return;
    }
    if (!draft.password || (action === "signin" ? !draft.email.trim() : !draft.name.trim())) { setOutcome("required"); return; }
    if (action === "invite-accept" && (Array.from(draft.password).length < 10 || new TextEncoder().encode(draft.password).length > 72)) { setOutcome("password"); return; }
    void act({ action, password: draft.password, ...(action === "signin" ? { email: draft.email } : { name: draft.name, invitationId: draft.invitationId, token: draft.token }) });
  }
  const passwordReentry = screen === "security" && passwordChangeRequested && ["password-changed", "reauthentication-required", "unavailable"].includes(outcome);
  const message = signOutFailure ? copy.signOutFailed : decidedText && !errors.has(outcome) && !(outcome in copy.errors) ? decidedText : passwordReentry && outcome === "unavailable" ? copy.passwordChangeUnknown : outcome === "identity-unavailable" ? copy.identityPending : outcome in copy.states ? copy.states[outcome as keyof typeof copy.states] : outcome in copy.errors ? copy.errors[outcome as keyof typeof copy.errors] : "";
  const acceptedInvitation = screen === "accept-invitation" && view.state === "accepted" && !profile;
  const landingTitle = landing ? (landing === "review" || landing === "faculty-judging" ? consoleCopy.en : consoleCopy[locale]).landing.areas[landing].title : null;
  const title = passwordReentry ? copy.security : verification ? view.state === "pending-email" ? copy.emailStep : view.state === "enroll-totp" ? copy.enroll : copy.totpStep : screen === "accept-invitation" && !profile ? copy.accept : !profile ? copy.signIn : landingTitle ? landingTitle : screen === "home" || screen === "sign-in" || screen === "accept-invitation" ? copy.home : screen === "registration" || screen === "priority" || screen === "early-access" || screen === "registration-settings" || screen === "email-previews" || screen === "check-in" || screen === "launch-readiness" || screen === "announcements" || screen === "workshops" || screen === "certificates" ? copy.areas[screen] : copy[screen];
  const inConsole = !!profile && !verification && !passwordReentry && !acceptedInvitation;
  const current: StaffMenuKey | "home" = landing ?? (screen === "home" || screen === "sign-in" || screen === "accept-invitation" ? "home" : screen);
  const englishHeading = inConsole && landing === "faculty-judging";
  const signOut = <Button variant="secondary" size="small" disabled={busy} onClick={() => void act({ action: "logout" })}>{copy.signOut}</Button>;
  const roleDetails = view.state === "authenticated" && !verification && profile && profile.roles.length > 0 ? <>
    <p data-testid="staff-current-roles">{copy.yourRoles}: {profile.roles.map((role) => copy.roleLabels[role]).join(locale === "ar" ? "، " : ", ")}</p>
    <details className="staff-role-details">
      <summary>{workspaceCopy[locale].capabilities}</summary>
      <p data-testid="staff-action-summary">{staffActionSummary(locale, profile.roles, { ...menuOptions, passwordChangeAvailable })}</p>
    </details>
  </> : null;
  const heading = <div className="staff-heading">
    <h1 id={inConsole ? "staff-workspace-title" : undefined} lang={englishHeading ? "en" : undefined} dir={englishHeading ? "ltr" : undefined} tabIndex={-1}>{title}</h1>
    {profile ? <div className="staff-session">
      <p className="staff-name" data-testid="staff-name"><bdi>{profile.name}</bdi></p>
      {roleDetails}
      {!inConsole ? <div className="staff-actions"><Link href={`/${locale}/staff`}>{copy.home}</Link>{signOut}</div> : null}
    </div> : null}
  </div>;
  const feedbackRegion = <div ref={feedback} tabIndex={-1} className={message ? "staff-feedback" : "staff-feedback staff-feedback--empty"} role={errors.has(outcome) || outcome in copy.errors ? "alert" : "status"} aria-live="polite">{busy ? copy.loading : message}</div>;
  const retrySignOut = signOutFailure ? <Button variant="secondary" disabled={busy} onClick={() => void act({ action: "logout" })}>{copy.retrySignOut}</Button> : null;
  const searchArea = (search = query) => {
    searchQuery.current = search;
    setDecidedText("");
    setOutcome("");
    setBusy(true);
    void restore(undefined, search);
  };
  const workspace = <>
    {profile && !permitted ? <p role="alert">{copy.states.denied}</p> : null}
    {profile && permitted && screen === "home" && !landing ? <OrganizerDashboard key={[...profile.roles].sort().join(",")} locale={locale} roles={profile.roles} formToken={view.formToken} menu={menu} /> : null}
    {profile && permitted && landing === "content" ? <div className="staff-content-workspace">
      <nav className="staff-actions" aria-label={copy.areas.content}>
        <Link href="#content-editor-title">{contentCopy[locale].title}</Link>
        <Link href="#media-library-title">{mediaCopy[locale].title}</Link>
      </nav>
      <ContentEditorPanel locale={locale} />
      <MediaLibraryPanel locale={locale} />
    </div> : profile && permitted && landing === "science" ? <ScienceWorkspace locale={locale} roles={profile.roles} /> : profile && permitted && landing === "review" ? <ReviewPanel roles={profile.roles} /> : profile && permitted && landing ? <StaffLanding locale={locale} area={landing} roles={profile.roles} /> : null}
    {profile && permitted && screen === "security" ? <PasswordChangeForm locale={locale} busy={busy} act={act} /> : null}
    {profile && permitted && screen === "registration" ? <RegistrationQueue locale={locale} data={view.registration} busy={busy} status={queueStatus} onStatus={(value) => { setQueueStatus(value); queueStatusRef.current = value; setBusy(true); void restore(undefined, query); }} query={query} onQuery={setQuery} onSearch={searchArea} act={act} onDecided={setDecidedText} canExport={profile.roles.includes("superAdmin")} loadConfirmationPreview={() => requestStaff(undefined, { area: "registration-confirmation-preview" })} loadDetail={(requestId) => requestStaff(undefined, { area: "registration-detail", requestId })} /> : null}
    {profile && permitted && screen === "priority" ? <PriorityPanel locale={locale} data={view.priority} busy={busy} query={query} onQuery={setQuery} onSearch={searchArea} act={act} /> : null}
    {profile && permitted && screen === "early-access" ? <EarlyAccessPanel locale={locale} data={view.earlyAccess} busy={busy} query={query} onQuery={setQuery} onSearch={searchArea} act={act} onResult={setDecidedText} /> : null}
    {profile && permitted && screen === "launch-readiness" ? <LaunchReadinessPanel locale={locale} data={view.launchReadiness} areaFailure={!!view.areaFailure} /> : null}
    {profile && permitted && screen === "email-previews" ? <EmailPreviewsPanel locale={locale} previews={view.emailPreviews} /> : null}
    {profile && permitted && screen === "announcements" ? <AnnouncementsPanel locale={locale} /> : null}
    {profile && permitted && screen === "certificates" ? <CertificateStaffPanel locale={locale} roles={profile.roles} /> : null}
    {profile && permitted && screen === "workshops" ? <WorkshopStaffPanel locale={locale} roles={profile.roles} /> : null}
    {profile && permitted && screen === "check-in" && view.checkIn ? <CheckInPanel locale={locale} data={view.checkIn} busy={busy} canUndo={profile.roles.includes("superAdmin")} act={act} /> : null}
    {profile && permitted && screen === "registration-settings" ? <RegistrationSettingsPanel locale={locale} data={view.registrationSettings} areaFailure={view.areaFailure} busy={busy} act={act} onResult={setDecidedText} /> : null}
    {profile && permitted && screen === "people" ? <>
      <section className="staff-panel" aria-labelledby="staff-invite-heading"><h2 id="staff-invite-heading">{copy.invite}</h2><p>{copy.inviteHint}</p><form onSubmit={(event) => { event.preventDefault(); if (!inviteRoles.length || !inviteEmail) { setOutcome("required"); return; } void act({ action: "invite", email: inviteEmail, roles: inviteRoles }); }} aria-busy={busy}>
        <FormField id="staff-invite-email" type="email" label={copy.email} value={inviteEmail} onChange={(event) => setInviteEmail(event.target.value)} dir="ltr" required maxLength={254} disabled={busy} /><RolePicker locale={locale} roles={inviteRoles} onChange={setInviteRoles} disabled={busy} id="invite-roles" /><Button type="submit" disabled={busy}>{copy.inviteSend}</Button>
      </form></section>
      <section className="staff-panel"><h2>{copy.staff}</h2><form className="staff-search" onSubmit={(event) => { event.preventDefault(); searchArea(); }}><FormField id="staff-people-search" type="search" label={copy.searchPeople} value={query} onChange={(event) => setQuery(event.target.value)} maxLength={120} disabled={busy} /><Button type="submit" disabled={busy}>{copy.search}</Button></form><p className="staff-muted">{copy.resultLimit}</p><div className="staff-table-scroll" role="region" aria-label={copy.staff} tabIndex={0}><table><thead><tr><th scope="col">{copy.name}</th><th scope="col">{copy.roles}</th><th scope="col">{copy.status}</th><th scope="col">{copy.lastSignIn}</th><th scope="col">{copy.action}</th></tr></thead><tbody>{view.people?.map((person) => <tr key={person.actorId}><th scope="row"><bdi>{person.name}</bdi><span className="staff-email"><bdi dir="ltr">{person.email}</bdi></span></th><td>{person.roles.map((role) => copy.roleLabels[role]).join(locale === "ar" ? "، " : ", ")}</td><td><span>{copy.statuses[person.status]}</span>{person.recoveryState && person.recoveryState !== "none" ? <span className="staff-recovery-state">{copy.recoveryStates[person.recoveryState]}</span> : null}</td><td>{date(person.lastSignIn, locale, copy.unknown)}</td><td><PersonActions locale={locale} person={person} actorId={profile.actorId} busy={busy} act={act} /></td></tr>)}</tbody></table></div>{!view.people?.length ? <p>{copy.noRecords}</p> : null}</section>
      <section className="staff-panel"><h2>{copy.invitations}</h2><ul className="staff-invitations">{view.invitations?.map((invitation) => <li key={invitation.id}><bdi dir="ltr">{invitation.email}</bdi><span>{invitation.roles.map((role) => copy.roleLabels[role]).join(locale === "ar" ? "، " : ", ")} · {copy.statuses[invitation.status]}</span><span>{copy.expires}: {date(invitation.expiresAt, locale, copy.unknown)}</span>{invitation.status === "pending" || invitation.status === "expired" ? <div className="staff-actions"><Button size="small" variant="secondary" disabled={busy} onClick={() => void act({ action: "invite-resend", email: invitation.email, roles: invitation.roles })}>{copy.resend}</Button><Button size="small" variant="secondary" disabled={busy || invitation.status !== "pending"} onClick={() => void act({ action: "invite-revoke", invitationId: invitation.id })}>{copy.revokeInvite}</Button></div> : null}</li>)}</ul>{!view.invitations?.length ? <p>{copy.noRecords}</p> : null}</section>
    </> : null}
    {profile && permitted && (screen === "audit" || screen === "participants") ? <section className="staff-panel">
      <h2>{copy[screen]}</h2>
      <p>{screen === "audit" ? copy.auditIntro : copy.participantIntro}</p>
      <form className="staff-search" onSubmit={(event) => { event.preventDefault(); searchArea(); }}>
        <FormField id="staff-search" type="search" label={screen === "audit" ? copy.searchAudit : copy.searchParticipants} value={query} onChange={(event) => setQuery(event.target.value)} maxLength={120} disabled={busy} />
        <div className="staff-actions">
          <Button type="submit" disabled={busy}>{copy.search}</Button>
          {screen === "participants" ? <Button type="button" variant="secondary" aria-disabled={busy || undefined} onClick={() => { if (!busy) searchArea(searchQuery.current); }}>{copy.refreshParticipants}</Button> : null}
        </div>
      </form>
      <p className="staff-muted">{copy.resultLimit}</p>
      {screen === "participants" ? <p className={busy ? "staff-muted" : "sr-only"} role="status">{busy ? copy.loadingParticipants : ""}</p> : null}
      <div className="staff-table-scroll" role="region" aria-label={copy[screen]} aria-busy={busy} tabIndex={0}>
        {screen === "audit" ? <table><thead><tr><th scope="col">{copy.actor}</th><th scope="col">{copy.action}</th><th scope="col">{copy.target}</th><th scope="col">{copy.when}</th><th scope="col">{copy.result}</th></tr></thead><tbody>{view.audit?.map((row) => <tr key={row.id}><td><bdi>{row.actorName ?? row.actorId ?? copy.unknown}</bdi></td><td><bdi>{auditActionLabel(row.action, locale)}</bdi></td><td><bdi>{row.targetName ?? row.targetId ?? copy.unknown}</bdi></td><td>{date(row.occurredAt, locale, copy.unknown)}</td><td><bdi>{auditResultLabel(row.result, locale)}</bdi></td></tr>)}</tbody></table> :
          <table>
            <thead><tr><th scope="col">{copy.name}</th><th scope="col">{copy.email}</th><th scope="col">{copy.participantStatus}</th><th scope="col">{copy.created}</th><th scope="col">{copy.identifier}</th></tr></thead>
            <tbody>{view.participants?.map((person) => <tr key={person.actorId}>
              <th scope="row"><button type="button" className="staff-link-button" aria-expanded={participantDetail === person.actorId} onClick={() => setParticipantDetail(person.actorId)}><bdi>{person.name}</bdi></button></th>
              <td><bdi dir="ltr">{person.email}</bdi></td>
              <td>{copy.participantStatuses[person.status]}</td>
              <td>{date(person.createdAt, locale, copy.unknown)}</td>
              <td><bdi dir="ltr">{person.identityMasked ?? "—"}</bdi></td>
            </tr>)}</tbody>
          </table>}
      </div>
      {!busy && !view.areaFailure && !(screen === "audit" ? view.audit : view.participants)?.length ? <p>{copy.noRecords}</p> : null}
      {screen === "participants" && participantDetail ? <ParticipantDetailPanel key={participantDetail} locale={locale} actorId={participantDetail} onClose={() => setParticipantDetail(null)} /> : null}
    </section> : null}
    {profile && permitted && screen === "audit" ? <OrganizerAuditPanel locale={locale} formToken={view.formToken} /> : null}
  </>;
  const languageHref = `/${language}/staff${landing ? `/${landing}` : screen === "home" ? "" : `/${screen}`}`;
  const brand = <>
    <Image className="staff-seal" src={brandLogo.onPurple} alt="" width={48} height={48} unoptimized />
    <span className="staff-brand-text"><strong>{copy.portal}</strong><span>{copy.private}</span></span>
  </>;
  return <div className="staff-portal" lang={locale} dir={locale === "ar" ? "rtl" : "ltr"} data-testid="staff-portal" data-screen={screen} data-console={inConsole ? "true" : undefined}>
    {inConsole ? <a className="skip-link" href="#staff-workspace-title">{workspaceCopy[locale].skip}</a> : null}
    <header className="staff-topbar">
      {inConsole
        ? <Link className="staff-brand" href={`/${locale}/staff`} aria-label={`${copy.portal} · ${copy.home}`}>{brand}</Link>
        : <div className="staff-brand">{brand}</div>}
      <div className="staff-topbar-actions">
        {landing !== "review" ? <Link className="staff-language" href={languageHref} hrefLang={language} lang={language} dir={language === "ar" ? "rtl" : "ltr"}>{language === "ar" ? "العربية" : "English"}</Link> : null}
        {inConsole ? signOut : null}
      </div>
    </header>
    {testMode ? <p className="staff-test-note">{copy.testMode}</p> : null}
    {inConsole ? <div className="staff-shell">
      <StaffSidebar locale={locale} menu={menu} current={current} />
      <div className="staff-workspace">{heading}{feedbackRegion}{retrySignOut}{workspace}</div>
    </div> : <>
      {heading}{feedbackRegion}{retrySignOut}
      {acceptedInvitation ? <section className="staff-panel staff-auth-panel"><p>{copy.inviteAcceptedFallback}</p><Link href={`/${locale}/staff/sign-in`}>{copy.signIn}</Link></section> : null}
      {passwordReentry ? <section className="staff-panel staff-auth-panel"><Link href={`/${locale}/staff/sign-in`}>{copy.signInAgain}</Link></section> : null}
      {!profile && !verification && !acceptedInvitation && !passwordReentry ? <section className="staff-panel staff-auth-panel">
        <p>{screen === "accept-invitation" ? copy.acceptIntro : copy.passwordIntro}</p>
        <p>{copy.inviteOnly}</p>
        {screen === "accept-invitation" && !draft.invitationId ? <p role="alert">{copy.inviteMissing}</p> : null}
        <form onSubmit={(event) => submit(event, screen === "accept-invitation" ? "invite-accept" : "signin")} aria-busy={busy}>
          {screen === "accept-invitation" ? <FormField id="staff-name" label={copy.name} value={draft.name} onChange={(event) => updateStaffDraft({ name: event.target.value })} autoComplete="name" required maxLength={120} disabled={busy} /> : <FormField id="staff-email" label={copy.email} type="email" value={draft.email} onChange={(event) => updateStaffDraft({ email: event.target.value })} dir="ltr" autoComplete="username" required maxLength={254} disabled={busy} />}
          <FormField id="staff-password" label={copy.password} type="password" hint={screen === "accept-invitation" ? copy.passwordHint : undefined} value={draft.password} onChange={(event) => updateStaffDraft({ password: event.target.value })} autoComplete={screen === "accept-invitation" ? "new-password" : "current-password"} required disabled={busy} />
          <Button type="submit" disabled={busy || screen === "accept-invitation" && !draft.invitationId}>{copy.next}</Button>
        </form>
      </section> : null}
      {verification ? <section className="staff-panel staff-auth-panel">
        <p>{view.state === "pending-email" ? copy.emailIntro : view.state === "enroll-totp" || enrollment ? copy.enrollIntro : copy.totpIntro}</p>
        {view.state === "enroll-totp" ? <Button disabled={busy} onClick={() => void act({ action: "enroll-totp" })}>{copy.startEnroll}</Button> : <>
          {enrollment ? <div className="staff-enrollment"><Image src={enrollment.qrCode} width={256} height={256} unoptimized alt={copy.qrAlt} /><details><summary>{copy.manual}</summary><code dir="ltr">{enrollment.secret}</code></details></div> : null}
          <form onSubmit={(event) => submit(event, view.state === "pending-email" ? "verify-email" : "verify-totp")} aria-busy={busy}>
            <FormField id="staff-code" label={view.state === "pending-email" ? copy.emailCode : copy.totpCode} hint={copy.codeHint} value={draft.code} onChange={(event) => updateStaffDraft({ code: normalizeStaffCode(event.target.value) })} dir="ltr" inputMode="numeric" autoComplete="one-time-code" maxLength={6} required disabled={busy} />
            <div className="staff-actions"><Button type="submit" disabled={busy || view.state === "pending-email" && !view.challengeId}>{copy.verify}</Button><Button variant="secondary" disabled={busy} onClick={() => void act({ action: view.state === "pending-email" ? "challenge-email" : "challenge-totp" })}>{view.state === "pending-email" ? copy.requestCode : copy.newChallenge}</Button></div>
          </form>
        </>}
      </section> : null}
    </>}
  </div>;
}
