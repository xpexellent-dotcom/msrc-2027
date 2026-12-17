import type { Locale } from "@/lib/i18n";
import type { PresenterResponse } from "./presenter-response";

const en = {
  heading: "Presenter response",
  deadline: "Response deadline (Riyadh time)",
  respondBy: "Respond by",
  open: "Open presenter RSVP",
  staffHint: "Set a response deadline for the published presentation format. The presenter can respond in their account.",
  invalidDeadline: "Enter a valid response deadline in Riyadh time.",
  choice: "Will you present your research?",
  confirm: "Confirm presentation",
  decline: "Decline presentation",
  finalChoice: "Your response is final once saved.",
  save: "Save response",
  saved: "Your presenter response was saved.",
  conflict: "The presenter response has changed. Check the current status below.",
  locked: "This presenter response is closed.",
  expired: "The deadline passed before your response was saved.",
  invalid: "We could not save your response. Refresh and try again.",
  recorded: "Response recorded",
  states: {
    not_open: "RSVP not open",
    pending: "Awaiting response",
    confirmed: "Presentation confirmed",
    declined: "Presentation declined",
    expired: "Response window expired",
  } satisfies Record<PresenterResponse["state"], string>,
};

export const presenterCopy = {
  en,
  ar: {
    heading: "ردّ مقدّم العرض",
    deadline: "الموعد النهائي للرد (بتوقيت الرياض)",
    respondBy: "الموعد النهائي للردّ",
    open: "فتح الرد على العرض",
    staffHint: "حدّد موعدًا نهائيًا للردّ على نوع العرض المنشور. سيتمكّن مقدّم العرض من الردّ في حسابه.",
    invalidDeadline: "أدخل موعدًا نهائيًا صالحًا للردّ بتوقيت الرياض.",
    choice: "هل ستقدّم بحثك؟",
    confirm: "تأكيد المشاركة بالعرض",
    decline: "الاعتذار عن تقديم العرض",
    finalChoice: "يصبح ردّك نهائيًا بعد حفظه.",
    save: "حفظ الردّ",
    saved: "تم حفظ ردّك على العرض.",
    conflict: "تغيّر ردّ مقدّم العرض. تحقّق من الحالة الحالية أدناه.",
    locked: "أُغلق الردّ على هذا العرض.",
    expired: "انتهت مهلة الردّ قبل حفظ ردّك.",
    invalid: "تعذّر حفظ ردّك. حدّث الصفحة وحاول مرة أخرى.",
    recorded: "وقت تسجيل الردّ",
    states: {
      not_open: "الردّ غير متاح",
      pending: "بانتظار الردّ",
      confirmed: "تم تأكيد المشاركة بالعرض",
      declined: "تم الاعتذار عن تقديم العرض",
      expired: "انتهت مهلة الردّ",
    },
  },
} satisfies Record<Locale, typeof en>;
