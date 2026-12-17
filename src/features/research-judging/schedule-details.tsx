import { formatWindowInstant } from "@/features/submissions/window-copy";
import type { Locale } from "@/lib/i18n";
import { scheduleCopy } from "./schedule-copy";

export function PresentationScheduleDetails({ locale, title, room, start, end }: {
  locale: Locale;
  title?: string;
  room: string;
  start: string;
  end: string;
}) {
  const copy = scheduleCopy[locale];
  return (
    <>
      {title ? <div><dt>{copy.session}</dt><dd><bdi>{title}</bdi></dd></div> : null}
      <div><dt>{copy.room}</dt><dd><bdi>{room}</bdi></dd></div>
      <div><dt>{copy.start}</dt><dd><time dateTime={start}>{formatWindowInstant(start, locale)}</time></dd></div>
      <div><dt>{copy.end}</dt><dd><time dateTime={end}>{formatWindowInstant(end, locale)}</time></dd></div>
    </>
  );
}
