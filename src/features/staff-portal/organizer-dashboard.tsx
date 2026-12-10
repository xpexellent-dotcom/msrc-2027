"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Link } from "@/components/ui/link";
import { FormField } from "@/components/forms/form-field";
import { conferenceDateLabel, conferenceConfig } from "@/config/conference";
import type { Locale } from "@/lib/i18n";
import type { Role } from "@/lib/permissions/contract";
import { formatStaffDate, formatStaffNumber, StaffDashboard } from "./console-shell";
import { staffAreaHref, type staffMenu, type StaffMenuKey } from "./menu";
import { staffCopy } from "./copy";
import { staffConferenceDayStatus } from "./conference-day-status";
import { requestStaff } from "./staff-client";
import { ORGANIZER_AUDIT_MODULES, type OrganizerAuditEvent, type OrganizerCell, type OrganizerDashboardData, type OrganizerExportKind, type OrganizerMatch, type OrganizerPayload, type OrganizerResponse } from "./organizer-contract";
import { organizerAuditActionLabel, organizerAuditResultLabel, organizerCopy, organizerError, organizerModuleLabel, organizerValueLabel } from "./organizer-copy";
import "@/styles/staff-organizer.css";

async function requestOrganizer(payload: OrganizerPayload, signal?: AbortSignal): Promise<OrganizerResponse> {
  try {
    // Form claims are single-use. Sibling panels and concurrent tabs must each
    // obtain a fresh nonce instead of replaying the dashboard's initial token.
    const admission = await requestStaff(undefined, { signal });
    if (admission.state !== "authenticated" || !admission.formToken) return { state: admission.state === "unavailable" ? "unavailable" : "denied" };
    const response = await fetch("/api/staff-portal/organizer", { method: "POST", credentials: "same-origin", cache: "no-store", signal,
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...payload, formToken: admission.formToken }) });
    if (!response.headers.get("content-type")?.includes("application/json")) return { state: "unavailable" };
    const value = await response.json() as OrganizerResponse;
    return value && typeof value.state === "string" ? value : { state: "unavailable" };
  } catch { return { state: "unavailable" }; }
}

type MenuItem = ReturnType<typeof staffMenu>[number];
const moduleAreas: Readonly<Partial<Record<string, StaffMenuKey>>> = {
  registrations: "registration", orders: "finance", submissions: "science", reviews: "review", accepted: "science",
  workshops: "workshops", attendance: "check-in", certificates: "certificates", announcements: "announcements",
  hackathon: "competitions", three_minute_thesis: "competitions", email_failures: "announcements",
};
const statisticGroups = {
  eventOperations: ["registrations", "workshops", "attendance", "certificates", "orders"],
  research: ["submissions", "reviews", "accepted", "hackathon", "three_minute_thesis"],
  communications: ["announcements", "email_failures"],
} as const;
const priorityRows = [
  { module: "registrations", dimension: "status", status: "pending_approval", area: "registration", label: "registrationApprovals", query: "?status=pending_approval" },
  { module: "submissions", dimension: "stage", status: "submitted", area: "science", label: "submissionsToScreen", query: "?stage=screening" },
  { module: "reviews", dimension: "research", status: "assigned", area: "review", label: "abstractAssignments" },
  { module: "reviews", dimension: "hackathon", status: "assigned", area: "competition-review", label: "hackathonAssignments" },
  { module: "reviews", dimension: "three_minute_thesis", status: "assigned", area: "competition-review", label: "thesisAssignments" },
  { module: "announcements", dimension: "delivery", status: "failed_permanent", area: "announcements", label: "announcementFailures" },
] as const;

function DashboardPriorities({ locale, cells, menu }: { locale: Locale; cells: readonly OrganizerCell[]; menu: readonly MenuItem[] }) {
  const copy = organizerCopy[locale];
  const rows = priorityRows.flatMap(({ module, dimension, status, area, label, ...options }) => {
    const science = area === "review" ? menu.find((item) => item.key === "science" && item.built) : undefined;
    const destination = science ?? menu.find((item) => item.key === area && item.built);
    const count = cells.find((cell) => cell.module === module && cell.dimension === dimension && cell.value === status)?.count;
    if (!destination || typeof count !== "number" || count === 0) return [];
    const query = science ? "?stage=reviews" : "query" in options ? options.query : "";
    return [{ label: copy[label], count, href: staffAreaHref(locale, destination) + query }];
  });

  return <section className="staff-organizer-priorities" aria-labelledby="organizer-priorities">
    <h3 id="organizer-priorities">{copy.priorities}</h3>
    {rows.length ? <ul role="list">{rows.map(({ label, count, href }) => <li key={label}>
      <Link href={href}><span>{label}</span><strong>{formatStaffNumber(count, locale)}</strong></Link>
    </li>)}</ul> : <p>{copy.noPriorities}</p>}
  </section>;
}

function DashboardAccounts({ locale, data, area }: { locale: Locale; data: OrganizerDashboardData; area?: MenuItem }) {
  const copy = organizerCopy[locale];
  const accounts = data.participantAccounts;
  const editionLinked = data.cells.find((cell) => cell.module === "accounts" && cell.dimension === "status" && cell.value === "verified")?.count;
  const metrics = [
    { key: "total", label: copy.accountTotal, count: accounts?.total },
    { key: "verified", label: copy.accountVerified, count: accounts?.verified },
    { key: "pending", label: copy.accountPending, count: accounts?.pending },
    { key: "edition-linked", label: copy.editionVerifiedAccounts, count: editionLinked },
  ];

  return <section className="staff-organizer-accounts" data-testid="organizer-card-accounts" aria-labelledby="organizer-account-title">
    <div className="staff-organizer-accounts-heading">
      <h3 id="organizer-account-title" tabIndex={-1}>{copy.modules.accounts}</h3>
      {area?.built ? <Link href={staffAreaHref(locale, area)}>{copy.openAccounts}</Link> : null}
    </div>
    <dl className="staff-organizer-account-metrics">
      {metrics.map(({ key, label, count }) => <div key={key}>
        <dt>{label}</dt>
        <dd data-testid={`organizer-account-${key}`} data-unavailable={typeof count !== "number" || undefined}>
          {typeof count === "number" ? formatStaffNumber(count, locale) : copy.countUnavailable}
        </dd>
      </div>)}
    </dl>
    <p>{accounts ? copy.accountScope : copy.accountReportingUnavailable}</p>
    {accounts && accounts.finalizing > 0 ? <p className="staff-organizer-account-finalizing">
      {copy.accountFinalizing.replace("{count}", formatStaffNumber(accounts.finalizing, locale))}
    </p> : null}
  </section>;
}

function DashboardModule({ locale, module, cells, area, attendanceStatus }: {
  locale: Locale; module: string; cells: readonly OrganizerCell[]; area?: MenuItem; attendanceStatus: ReturnType<typeof staffConferenceDayStatus>;
}) {
  const copy = organizerCopy[locale];
  const label = organizerModuleLabel(module, locale);
  const dimensions = new Map<string, OrganizerCell[]>();
  for (const cell of cells) {
    const group = dimensions.get(cell.dimension);
    if (group) group.push(cell);
    else dimensions.set(cell.dimension, [cell]);
  }

  return <li data-testid={`organizer-card-${module}`}>
    <details className="staff-organizer-module">
    <summary className="staff-organizer-module-heading" data-testid={`organizer-statistics-module-${module}`}>
      <span>{label}</span>
      <svg aria-hidden="true" width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"><path d="m5 8 5 5 5-5" /></svg>
    </summary>
    {!cells.length ? <p className="staff-organizer-empty">
      {module === "attendance" && attendanceStatus === "unset" ? copy.attendanceUnset : copy.empty}
    </p> : [...dimensions].map(([dimension, group]) => <div key={dimension} className="staff-organizer-dimension">
      <h5>{organizerValueLabel(dimension, locale)}</h5>
      <dl>{group.map((cell) => <div key={cell.value} className="staff-organizer-count">
        <dt><bdi lang={dimension === "specialty" ? "en" : undefined} dir={dimension === "specialty" ? "ltr" : undefined}>{
          dimension === "day" && attendanceStatus === "matches"
            ? conferenceDateLabel(locale, cell.value === conferenceConfig.dates?.day1 ? "day1" : "day2")
            : dimension === "specialty" ? cell.value : organizerValueLabel(cell.value, locale)
        }</bdi></dt>
        <dd data-testid={`organizer-cell-${module}-${dimension}-${cell.value}`} title={cell.count === null ? copy.suppression : undefined}>
          {cell.count === null ? <><span aria-hidden="true">—</span><span className="sr-only">{copy.hiddenCount}</span></> : formatStaffNumber(cell.count, locale)}
        </dd>
      </div>)}</dl>
    </div>)}
    {area?.built ? <Link className="staff-organizer-module-link" href={staffAreaHref(locale, area)}>
      <span lang={area.englishOnly ? "en" : undefined}>{staffCopy[area.englishOnly ? "en" : locale].areas[area.key]}</span>
      <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12h14m-6-6 6 6-6 6" /></svg>
    </Link> : null}
    </details>
  </li>;
}
function ModuleSelect({ id, locale, value, onChange, modules, disabled, all = true }: { id: string; locale: Locale; value: string; onChange: (value: string) => void; modules: readonly string[]; disabled: boolean; all?: boolean }) {
  const copy = organizerCopy[locale];
  return <div className="field"><label className="field-label" htmlFor={id}>{copy.module}</label><select className="field-input" id={id} data-testid={id} value={value} onChange={(event) => onChange(event.target.value)} disabled={disabled}>
    {all ? <option value="all">{copy.all}</option> : null}{modules.map((module) => <option key={module} value={module}>{organizerModuleLabel(module, locale)}</option>)}
  </select></div>;
}

function ParticipantFinder({ locale, token }: { locale: Locale; token: string }) {
  const copy = organizerCopy[locale], [query, setQuery] = useState(""), [matches, setMatches] = useState<OrganizerMatch[] | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const controller = useRef<AbortController | null>(null), currentToken = useRef(token);
  useEffect(() => { currentToken.current = token; }, [token]);
  useEffect(() => () => controller.current?.abort(), []);
  async function find() {
    if (controller.current) return;
    const pending = new AbortController(); controller.current = pending; setBusy(true); setError(""); setMatches(null);
    const response = await requestOrganizer({ action: "find", query: query.trim(), formToken: currentToken.current }, pending.signal);
    if (!pending.signal.aborted) {
      if (response.formToken) currentToken.current = response.formToken;
      if (response.state === "ready") setMatches(response.matches ?? []); else setError(organizerError(response.state, locale));
      setBusy(false);
    }
    controller.current = null;
  }
  return <section className="staff-panel staff-organizer-tool" aria-labelledby="organizer-find-title"><h2 id="organizer-find-title" tabIndex={-1}>{copy.find}</h2><p>{copy.findHint}</p>
    <form className="staff-search" aria-busy={busy} onSubmit={(event) => { event.preventDefault(); void find(); }}>
      <FormField id="organizer-find-query" data-testid="organizer-find-query" type="search" label={copy.query} value={query} onChange={(event) => { setQuery(event.target.value); setMatches(null); }} maxLength={254} dir="ltr" autoComplete="off" required disabled={busy} />
      <Button type="submit" data-testid="organizer-find-submit" disabled={busy || !query.trim()}>{copy.search}</Button>
    </form>
    {error ? <p className="staff-organizer-message" role="alert">{error}</p> : null}
    <div role="status" className={busy || matches?.length === 0 ? "staff-organizer-message" : "sr-only"}>
      {busy ? copy.finding : matches?.length === 0 ? copy.empty : matches ? copy.results.replace("{count}", formatStaffNumber(matches.length, locale)) : ""}
    </div>
    {matches?.length ? <ul className="staff-candidates">{matches.map((match) => <li key={match.actorId}><div><strong><bdi>{match.name}</bdi></strong><bdi dir="ltr">{match.email}</bdi><span>{copy.account}: <bdi dir="ltr">{match.actorId}</bdi></span><ul>{match.records.map((record) => <li key={`${record.module}:${record.reference}`}><span>{organizerModuleLabel(record.module, locale)} · </span><bdi dir="ltr">{record.reference}</bdi><span> · {organizerValueLabel(record.status, locale)}</span></li>)}</ul></div></li>)}</ul> : null}
  </section>;
}

function OrganizerExports({ locale, token, modules, superAdmin, attendanceMismatch }: { locale: Locale; token: string; modules: string[]; superAdmin: boolean; attendanceMismatch: boolean }) {
  const copy = organizerCopy[locale], [selectedModule, setModule] = useState("all"), [kind, setKind] = useState<OrganizerExportKind>("aggregate"), [status, setStatus] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState(""), [downloaded, setDownloaded] = useState(false);
  const activeModule = modules.includes(selectedModule) ? selectedModule : kind === "aggregate" ? "all" : modules[0] ?? "all";
  const controller = useRef<AbortController | null>(null), currentToken = useRef(token);
  useEffect(() => { currentToken.current = token; }, [token]);
  useEffect(() => () => controller.current?.abort(), []);
  async function download() {
    if (controller.current) return;
    const pending = new AbortController(); controller.current = pending; setBusy(true); setError(""); setDownloaded(false);
    try {
      const admission = await requestStaff(undefined, { signal: pending.signal });
      if (admission.state !== "authenticated" || !admission.formToken) { if (!pending.signal.aborted) setError(copy.denied); return; }
      const response = await fetch("/api/staff-portal/organizer", { method: "POST", credentials: "same-origin", cache: "no-store", signal: pending.signal,
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "export", module: activeModule, kind, status: kind === "aggregate" ? "all" : status.trim() || "all", formToken: admission.formToken }) });
      const renewed = response.headers.get("X-MSRC-Form-Token"); if (renewed) currentToken.current = renewed;
      if (!response.ok || !response.headers.get("content-type")?.includes("text/csv")) {
        const value = response.headers.get("content-type")?.includes("application/json") ? await response.json() as OrganizerResponse : { state: "unavailable" };
        if (value.formToken) currentToken.current = value.formToken;
        if (!pending.signal.aborted) setError(organizerError(value.state, locale));
        return;
      }
      const blob = await response.blob();
      if (pending.signal.aborted) return;
      const url = URL.createObjectURL(blob), link = document.createElement("a");
      link.href = url; link.download = `msrc-${activeModule}-${kind}.csv`; document.body.append(link); link.click(); link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000); setDownloaded(true);
    } catch { if (!pending.signal.aborted) setError(copy.unavailable); }
    finally { if (!pending.signal.aborted) setBusy(false); controller.current = null; }
  }
  return <section className="staff-panel staff-organizer-tool" aria-labelledby="organizer-export-title"><h2 id="organizer-export-title" tabIndex={-1}>{copy.export}</h2><p>{copy.exportHint}</p>
    {attendanceMismatch && (activeModule === "all" || activeModule === "attendance") ? <p className="staff-note">{copy.attendanceReportNote}</p> : null}
    <form className="staff-organizer-filters" aria-busy={busy} onSubmit={(event) => { event.preventDefault(); void download(); }}>
      <ModuleSelect id="organizer-export-module" locale={locale} value={activeModule} onChange={setModule} modules={modules} disabled={busy} all={kind === "aggregate"} />
      <div className="field"><label className="field-label" htmlFor="organizer-export-kind">{copy.kind}</label><select className="field-input" id="organizer-export-kind" data-testid="organizer-export-kind" value={kind} disabled={busy} onChange={(event) => { const next = event.target.value as OrganizerExportKind; setKind(next); if (next !== "aggregate" && activeModule === "all") setModule(modules[0] ?? "all"); }}>
        <option value="aggregate">{copy.kinds.aggregate}</option><option value="operational">{copy.kinds.operational}</option>{superAdmin ? <option value="personal">{copy.kinds.personal}</option> : null}
      </select></div>
      {kind !== "aggregate" ? <FormField id="organizer-export-status" data-testid="organizer-export-status" label={copy.statusFilter} hint={copy.statusHint} value={status} onChange={(event) => setStatus(event.target.value)} dir="ltr" maxLength={60} disabled={busy} /> : null}
      <Button type="submit" data-testid="organizer-export-download" disabled={busy || !modules.length}>{copy.download}</Button>
    </form>
    {kind === "personal" ? <p className="staff-note">{copy.personalHint}</p> : null}
    {error ? <p className="staff-organizer-message" role="alert">{error}</p> : null}
    <div role="status" className={busy || downloaded ? "staff-organizer-message" : "sr-only"}>{busy ? copy.preparingReport : downloaded ? copy.downloaded : ""}</div>
  </section>;
}

/** Counts come only from the role-scoped aggregate RPC; legacy summary totals are not used. */
export function OrganizerDashboard({ locale, roles, formToken, menu }: {
  locale: Locale; roles: readonly Role[]; formToken?: string; menu: readonly MenuItem[];
}) {
  const copy = organizerCopy[locale];
  const [data, setData] = useState<OrganizerDashboardData>();
  const [error, setError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<string>();
  const [announcedRefresh, setAnnouncedRefresh] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const lastAttempt = useRef(0);
  const superAdmin = roles.includes("superAdmin");
  const canLoad = Boolean(formToken);
  const refresh = useCallback(async (manual = false) => {
    if (!canLoad || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    lastAttempt.current = Date.now();
    setRefreshing(true);
    setAnnouncedRefresh(false);
    const deadline = window.setTimeout(() => controller.abort(), 20_000);
    const response = await requestOrganizer({ action: "dashboard" }, controller.signal);
    window.clearTimeout(deadline);
    if (pending.current !== controller) return;
    pending.current = null;
    setRefreshing(false);

    if (response.state === "ready" && response.dashboard) {
      setData(response.dashboard);
      setUpdatedAt(new Date().toISOString());
      setError("");
      setAnnouncedRefresh(manual);
    } else {
      if (["denied", "closed", "reauthentication-required", "area-not-ready"].includes(response.state)) {
        setData(undefined);
        setUpdatedAt(undefined);
      }
      setError(response.state === "ready" ? "unavailable" : response.state);
    }
  }, [canLoad]);

  useEffect(() => {
    if (!canLoad) return;
    const cancelPending = () => {
      const request = pending.current;
      pending.current = null;
      request?.abort();
    };
    const refreshVisible = () => {
      if (document.visibilityState === "visible" && navigator.onLine) void refresh();
    };
    const refreshAfterPause = () => {
      if (Date.now() - lastAttempt.current >= 15_000) refreshVisible();
    };
    const visibilityChanged = () => {
      if (document.visibilityState === "visible") refreshVisible();
      else {
        // Read again on return even if a request began shortly before hiding.
        cancelPending();
        setRefreshing(false);
      }
    };
    const start = window.setTimeout(() => {
      if (document.visibilityState === "visible") void refresh();
    }, 0);
    const timer = window.setInterval(refreshAfterPause, 60_000);
    document.addEventListener("visibilitychange", visibilityChanged);
    window.addEventListener("focus", refreshAfterPause);
    window.addEventListener("online", refreshVisible);
    return () => {
      window.clearTimeout(start);
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", visibilityChanged);
      window.removeEventListener("focus", refreshAfterPause);
      window.removeEventListener("online", refreshVisible);
      cancelPending();
    };
  }, [canLoad, refresh]);

  const modules = data?.modules ?? [];
  const showAccounts = superAdmin && modules.includes("accounts");
  const attendanceStatus = staffConferenceDayStatus(data?.cells.filter((cell) => cell.module === "attendance" && cell.dimension === "day").map((cell) => cell.value));
  const attendanceMismatch = modules.includes("attendance") && attendanceStatus === "mismatch";
  const attendanceDestination = menu.find((entry) => entry.key === "registration-settings") ?? menu.find((entry) => entry.key === "check-in");
  const accessDenied = ["denied", "closed", "reauthentication-required"].includes(error);
  const finderAvailable = superAdmin && formToken && !accessDenied;
  const busy = refreshing || !data && !error;

  return <div className="staff-organizer" data-testid="organizer-dashboard">
    <nav className="staff-organizer-index" aria-label={copy.onDashboard}>
      <ul role="list">
        <li><a href="#organizer-dashboard-title">{copy.statistics}</a></li>
        {showAccounts ? <li><a href="#organizer-account-title">{copy.modules.accounts}</a></li> : null}
        {finderAvailable ? <li><a href="#organizer-find-title">{copy.find}</a></li> : null}
        {data && formToken ? <li><a href="#organizer-export-title">{copy.export}</a></li> : null}
        <li><a href="#organizer-work-areas">{copy.areas}</a></li>
      </ul>
    </nav>
    <section className="staff-organizer-statistics" aria-labelledby="organizer-dashboard-title">
      <div className="staff-organizer-heading">
        <h2 id="organizer-dashboard-title" tabIndex={-1}>{copy.title}</h2>
        <Button variant="secondary" size="small" disabled={!formToken} aria-disabled={busy || undefined} onClick={() => { if (!busy) void refresh(true); }}>
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d="M20 11a8 8 0 0 0-14-5L3 9m0-5v5h5m-4 4a8 8 0 0 0 14 5l3-3m0 5v-5h-5" /></svg>
          {copy.refresh}
        </Button>
        {conferenceConfig.dates ? <p className="staff-organizer-date"><span>{copy.conferenceDates}</span><strong>{conferenceDateLabel(locale)}</strong></p> : null}
        {updatedAt ? <p className="staff-organizer-timestamp" data-testid="organizer-last-refreshed">
          {copy.lastRefreshed} <time dateTime={updatedAt}>{formatStaffDate(updatedAt, locale, "", "medium")}</time>
        </p> : null}
      </div>
      <div className={busy && !data ? "staff-organizer-message" : "sr-only"} role="status">
        {busy ? copy.loading : announcedRefresh ? copy.refreshed : ""}
      </div>
      {error ? <p className="staff-organizer-message" role="alert">{organizerError(error, locale)}{data ? ` ${copy.stale}` : ""}</p> : null}
      <div aria-busy={busy}>
        {attendanceMismatch ? <p className="staff-organizer-note staff-organizer-date-warning" data-testid="organizer-attendance-date-mismatch">
          {copy.attendanceMismatch}{attendanceDestination ? <> <Link href={staffAreaHref(locale, attendanceDestination)}>{staffCopy[locale].areas[attendanceDestination.key]}</Link></> : null}
        </p> : null}
        {data && !modules.length ? <p className="staff-organizer-message">{copy.empty}</p> : null}
        {data && modules.length ? <>
          {showAccounts ? <DashboardAccounts locale={locale} data={data} area={menu.find((item) => item.key === "participants")} /> : null}
          <DashboardPriorities locale={locale} cells={data.cells} menu={menu} />
          <section className="staff-organizer-breakdown" aria-labelledby="organizer-breakdown">
            <h3 id="organizer-breakdown">{copy.breakdown}</h3>
            <p>{copy.intro}</p>
            {!superAdmin ? <p className="staff-organizer-note">{copy.suppression}</p> : null}
            {modules.includes("orders") ? <p className="staff-organizer-note" data-testid="organizer-mock-payment-note">{copy.mock}</p> : null}
            <div className="staff-organizer-groups">{(Object.keys(statisticGroups) as (keyof typeof statisticGroups)[]).map((group) => {
              const groupModules = statisticGroups[group].filter((module) => modules.includes(module) && (module !== "attendance" || !attendanceMismatch));
              if (!groupModules.length) return null;
              return <section key={group} className="staff-organizer-group" aria-labelledby={`organizer-group-${group}`}>
                <h4 id={`organizer-group-${group}`}>{copy[group]}</h4>
                <ul role="list">{groupModules.map((module) => {
                  const area = menu.find((entry) => entry.key === moduleAreas[module]);
                  const cells = data.cells.filter((cell) => cell.module === module);
                  return <DashboardModule key={module} locale={locale} module={module} cells={cells} area={area} attendanceStatus={attendanceStatus} />;
                })}</ul>
              </section>;
            })}</div>
          </section>
        </> : null}
      </div>
    </section>
    {finderAvailable ? <ParticipantFinder locale={locale} token={formToken} /> : null}
    {data && formToken ? <OrganizerExports locale={locale} token={formToken} modules={data.modules} superAdmin={superAdmin} attendanceMismatch={attendanceMismatch} /> : null}
    <StaffDashboard locale={locale} menu={menu} />
  </div>;
}

export function OrganizerAuditPanel({ locale, formToken, fallback }: { locale: Locale; formToken?: string; fallback?: ReactNode }) {
  const copy = organizerCopy[locale], [module, setModule] = useState("all"), [actor, setActor] = useState(""), [event, setEvent] = useState(""), [from, setFrom] = useState(""), [to, setTo] = useState("");
  const [events, setEvents] = useState<OrganizerAuditEvent[]>([]), [hasMore, setHasMore] = useState(false), [offset, setOffset] = useState(0), [busy, setBusy] = useState(false), [loaded, setLoaded] = useState(false), [error, setError] = useState(""), [missing, setMissing] = useState(false);
  const currentToken = useRef(formToken), controller = useRef<AbortController | null>(null), filters = useRef<Omit<OrganizerPayload, "action">>({ module: "all" });
  useEffect(() => { currentToken.current = formToken; }, [formToken]);
  const load = useCallback(async (nextOffset: number, nextFilters: Omit<OrganizerPayload, "action">, token: string) => {
    controller.current?.abort(); const pending = new AbortController(); controller.current = pending;
    const response = await requestOrganizer({ action: "audit", ...nextFilters, offset: nextOffset, formToken: token }, pending.signal);
    if (pending.signal.aborted) return;
    if (response.formToken) currentToken.current = response.formToken;
    if (response.state === "ready") { setEvents(response.events ?? []); setHasMore(response.hasMore === true); setOffset(nextOffset); setError(""); setMissing(false); }
    else { setEvents([]); setHasMore(false); setError(organizerError(response.state, locale)); setMissing(response.state === "area-not-ready"); }
    setBusy(false); setLoaded(true); controller.current = null;
  }, [locale]);
  useEffect(() => { if (formToken) void load(0, filters.current, formToken); return () => controller.current?.abort(); }, [formToken, load]);
  function apply() {
    if (!currentToken.current) return;
    filters.current = { module, ...(actor.trim() ? { actor: actor.trim() } : {}), ...(event.trim() ? { event: event.trim() } : {}), ...(from ? { from } : {}), ...(to ? { to } : {}) };
    setBusy(true); void load(0, filters.current, currentToken.current);
  }
  return <section className="staff-panel staff-organizer-audit" data-testid="organizer-audit" aria-labelledby="organizer-audit-title"><h2 id="organizer-audit-title">{copy.audit}</h2><p>{copy.auditHint}</p>
    <form className="staff-organizer-filters" aria-busy={busy} onSubmit={(submit) => { submit.preventDefault(); apply(); }}>
      <ModuleSelect id="organizer-audit-module" locale={locale} value={module} onChange={setModule} modules={ORGANIZER_AUDIT_MODULES} disabled={busy} />
      <FormField id="organizer-audit-actor" data-testid="organizer-audit-actor" label={copy.actor} value={actor} onChange={(change) => setActor(change.target.value)} dir="ltr" maxLength={36} disabled={busy} />
      <FormField id="organizer-audit-event" data-testid="organizer-audit-event" label={copy.action} value={event} onChange={(change) => setEvent(change.target.value)} dir="ltr" maxLength={100} disabled={busy} />
      <FormField id="organizer-audit-from" data-testid="organizer-audit-from" type="date" label={copy.from} value={from} onChange={(change) => setFrom(change.target.value)} disabled={busy} />
      <FormField id="organizer-audit-to" data-testid="organizer-audit-to" type="date" label={copy.to} value={to} onChange={(change) => setTo(change.target.value)} disabled={busy} />
      <Button type="submit" data-testid="organizer-audit-filter" disabled={busy || !formToken}>{copy.filter}</Button>
    </form>
    {error ? <p role="alert">{error}</p> : !loaded ? <p role="status">{copy.loading}</p> : <>
      <div className="staff-table-scroll" role="region" aria-label={copy.audit} tabIndex={0}><table><thead><tr><th scope="col">{copy.when}</th><th scope="col">{copy.module}</th><th scope="col">{copy.actor}</th><th scope="col">{copy.action}</th><th scope="col">{copy.target}</th><th scope="col">{copy.result}</th><th scope="col">{copy.details}</th></tr></thead><tbody>{events.map((row) => <tr key={`${row.module}:${row.id}`}><td>{formatStaffDate(row.at, locale, "—")}</td><td>{organizerModuleLabel(row.module, locale)}</td><td><bdi dir="ltr">{row.actorId ?? "—"}</bdi></td><td><bdi>{organizerAuditActionLabel(row.action, locale)}</bdi></td><td><bdi dir="ltr">{row.targetId ?? "—"}</bdi></td><td>{organizerAuditResultLabel(row.result, locale)}</td><td><details><summary>{copy.details}</summary><pre className="staff-organizer-details" dir="ltr">{JSON.stringify(row.details, null, 2)}</pre></details></td></tr>)}</tbody></table></div>
      {!events.length ? <p>{copy.empty}</p> : null}<div className="staff-actions"><Button variant="secondary" disabled={busy || offset === 0} onClick={() => { setBusy(true); void load(Math.max(0, offset - 100), filters.current, currentToken.current ?? ""); }}>{copy.previous}</Button><Button variant="secondary" data-testid="organizer-audit-next" disabled={busy || !hasMore} onClick={() => { setBusy(true); void load(offset + 100, filters.current, currentToken.current ?? ""); }}>{copy.next}</Button></div>
    </>}{missing && fallback ? <details className="staff-history"><summary>{copy.legacyAudit}</summary>{fallback}</details> : null}
  </section>;
}
