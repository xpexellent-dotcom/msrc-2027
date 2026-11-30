"use client";

import { useState } from "react";
import { FormField } from "@/components/forms/form-field";
import { Button } from "@/components/ui/button";
import { Link } from "@/components/ui/link";
import type { Locale } from "@/lib/i18n";
import { staffCopy } from "./copy";
import { consoleCopy } from "./console-copy";
import { formatStaffDate, formatStaffNumber } from "./console-shell";
import { StaffBulkConfirmation } from "./staff-bulk-confirmation";
import type { StaffPayload, StaffResponse } from "./ui-contract";

/** Splits and normalizes pasted text; the server revalidates every entry. */
export function parseEarlyAccessEmails(value: string) {
  return [...new Set(value.split(/[\s,;]+/).map((entry) => entry.trim().toLowerCase()).filter(Boolean))];
}

/** ORG-056: Super Admin-only early-access list. Eligibility is enforced by the database at request time. */
export function EarlyAccessPanel({ locale, data, busy, query, onQuery, onSearch, act, onResult }: {
  locale: Locale; data?: StaffResponse["earlyAccess"]; busy: boolean; query: string; onQuery: (value: string) => void; onSearch: () => void;
  act: (payload: Omit<StaffPayload, "formToken">) => Promise<StaffResponse>; onResult: (text: string) => void;
}) {
  const copy = staffCopy[locale], text = consoleCopy[locale].earlyAccess;
  const [pasted, setPasted] = useState(""), [invalid, setInvalid] = useState<string[]>([]), [selected, setSelected] = useState<string[]>([]);
  const [removeBatch, setRemoveBatch] = useState<string[]>([]);
  const emails = parseEarlyAccessEmails(pasted), entries = data?.entries ?? [];
  const selectedIds = entries.filter((entry) => selected.includes(entry.id)).map((entry) => entry.id);
  const allSelected = selectedIds.length === entries.length;
  const number = (value: number) => formatStaffNumber(value, locale);

  async function add() {
    if (!emails.length) { onResult(text.noneEntered); return; }
    const response = await act({ action: "early-access-add", emails });
    if (response.state !== "updated") return;
    const rejected = response.invalid ?? [];
    setInvalid(rejected); setPasted(rejected.join("\n"));
    onResult(text.added(response.added ?? 0, rejected.length));
  }
  async function remove(ids: string[]) {
    const response = await act({ action: "early-access-remove", entryIds: ids });
    if (response.state === "updated") { setSelected([]); onResult(text.removed(response.removed ?? 0)); }
    return response;
  }

  return <>
    <section className="staff-panel" aria-labelledby="staff-early-title">
      <h2 id="staff-early-title">{copy.areas["early-access"]}</h2>
      <p>{text.intro}</p><p><Link href={`/${locale}/staff/registration-settings`}>{text.scheduleLink}</Link></p>
      <form className="staff-early-form" onSubmit={(event) => { event.preventDefault(); void add(); }}>
        <label className="field" htmlFor="staff-early-emails"><span className="field-label">{text.paste}</span>
          <span className="field-hint" id="staff-early-hint">{text.pasteHint}</span>
          <textarea id="staff-early-emails" className="field-input staff-early-input" dir="ltr" rows={6} value={pasted} disabled={busy}
            aria-describedby="staff-early-hint" aria-invalid={invalid.length > 0 || undefined} onChange={(event) => { setPasted(event.target.value); setInvalid([]); }} />
        </label>
        {invalid.length ? <p className="staff-note" role="note">{text.invalid(invalid.length)}</p> : null}
        <div className="staff-actions"><Button type="submit" disabled={busy || !emails.length} data-testid="early-add">{text.add(emails.length)}</Button></div>
      </form>
    </section>
    <section className="staff-panel" aria-labelledby="staff-early-list">
      <h2 id="staff-early-list">{text.list}{data ? ` (${number(entries.length)})` : ""}</h2>
      <form className="staff-search" onSubmit={(event) => { event.preventDefault(); setSelected([]); onSearch(); }}>
        <FormField id="staff-early-search" type="search" label={text.search} value={query} onChange={(event) => onQuery(event.target.value)} maxLength={120} disabled={busy} />
        <Button type="submit" disabled={busy}>{copy.search}</Button>
      </form>
      {selectedIds.length ? <div className="staff-bulk-bar" role="region" aria-label={text.selected(selectedIds.length)}>
        <span aria-live="polite">{text.selected(selectedIds.length)}</span>
        <Button size="small" variant="secondary" disabled={busy} aria-haspopup="dialog" onClick={() => setRemoveBatch(selectedIds)} data-testid="early-remove-selected">{text.removeSelected}</Button>
      </div> : null}
      {removeBatch.length ? <StaffBulkConfirmation locale={locale} title={text.removeSelected} description={text.reviewRemove(removeBatch.length)} busy={busy}
        onCancel={() => setRemoveBatch([])} onConfirm={() => remove(removeBatch)} /> : null}
      {entries.length ? <div className="staff-table-scroll" role="region" aria-label={text.list} tabIndex={0}>
        <table><thead><tr>
          <th scope="col"><label className="staff-check"><input type="checkbox" disabled={busy} checked={allSelected} ref={(input) => { if (input) input.indeterminate = !allSelected && selectedIds.length > 0; }}
            onChange={(event) => setSelected(event.target.checked ? entries.map((entry) => entry.id) : [])} /><span className="sr-only">{text.selectAll}</span></label></th>
          <th scope="col">{text.email}</th><th scope="col">{text.account}</th><th scope="col">{text.request}</th><th scope="col" className="staff-nowrap">{text.addedOn}</th><th scope="col">{copy.action}</th>
        </tr></thead><tbody>{entries.map((entry) => <tr key={entry.id} data-testid="early-row">
          <td><label className="staff-check"><input type="checkbox" disabled={busy} checked={selected.includes(entry.id)}
            onChange={(event) => setSelected((current) => event.target.checked ? [...current, entry.id] : current.filter((id) => id !== entry.id))} /><span className="sr-only">{text.select} {entry.email}</span></label></td>
          <th scope="row"><bdi dir="ltr">{entry.email}</bdi></th>
          <td><span className={entry.hasAccount ? "staff-status staff-status--approved" : "staff-status"}>{entry.hasAccount ? text.hasAccount : text.noAccount}</span></td>
          <td>{entry.hasRequest ? text.requested : "—"}</td>
          <td>{formatStaffDate(entry.addedAt, locale, copy.unknown)}{entry.addedByName ? <span className="staff-muted staff-offer-ends">{text.by}: <bdi>{entry.addedByName}</bdi></span> : null}</td>
          <td className="staff-nowrap"><Button size="small" variant="secondary" disabled={busy} aria-label={`${text.remove}: ${entry.email}`} onClick={() => void remove([entry.id])}>{text.remove}</Button></td>
        </tr>)}</tbody></table>
      </div> : busy || data ? <p role="status">{busy ? text.loading : query.trim() ? copy.noRecords : text.empty}</p> : null}
    </section>
  </>;
}
