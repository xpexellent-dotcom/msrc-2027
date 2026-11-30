"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import type { Locale } from "@/lib/i18n";
import { staffCopy } from "./copy";
import { confirmationCopy } from "./confirmation-copy";
import type { StaffResponse } from "./ui-contract";

/** Confirm the exact set of records before a consequential bulk action. */
export function StaffBulkConfirmation({ locale, title, description, busy, onCancel, onConfirm }: {
  locale: Locale;
  title: string;
  description: string;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => Promise<StaffResponse>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const copy = staffCopy[locale];
  const locked = busy || submitting;

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    cancel.current?.focus();
    return () => element?.close();
  }, []);

  async function submit() {
    setSubmitting(true);
    setError("");
    const response = await onConfirm();
    setSubmitting(false);
    if (response.state === "updated") dismiss();
    else setError(copy.states[response.state as keyof typeof copy.states] ?? copy.states.unavailable);
  }

  function dismiss() {
    dialog.current?.close();
    onCancel();
  }

  return <dialog ref={dialog} className="staff-confirmation-dialog staff-bulk-dialog" aria-labelledby="staff-batch-title" aria-describedby="staff-batch-description"
    onCancel={(event) => { event.preventDefault(); if (!locked) dismiss(); }}>
    <h3 id="staff-batch-title">{title}</h3>
    <p id="staff-batch-description">{description}</p>
    {error ? <p role="alert">{error}</p> : null}
    <div className="staff-actions">
      <Button ref={cancel} variant="secondary" disabled={locked} onClick={dismiss}>{confirmationCopy[locale].cancel}</Button>
      <Button loading={submitting} disabled={busy} onClick={() => void submit()}>{title}</Button>
    </div>
  </dialog>;
}
