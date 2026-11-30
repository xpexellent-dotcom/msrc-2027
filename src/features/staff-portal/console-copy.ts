import type { Locale } from "@/lib/i18n";
import type { StaffRegistrationEvent, StaffRegistrationStatus } from "./ui-contract";
import type { StaffMenuKey } from "./menu";

type LandingKey = "finance" | "check-in" | "review" | "science" | "judging" | "faculty-judging" | "content" | "sponsorship";

export const workspaceCopy = {
  en: {
    areas: "Work areas",
    skip: "Skip to workspace",
    directory: "All work areas",
    capabilities: "What you can do",
    groups: { operations: "Event operations", scientific: "Research and judging", communications: "Content and communications", setup: "Registration and launch", administration: "Administration", unavailable: "Unavailable work areas" },
  },
  ar: {
    areas: "مساحات العمل",
    skip: "انتقل إلى مساحة العمل",
    directory: "جميع مساحات العمل",
    capabilities: "ما يمكنك القيام به",
    groups: { operations: "عمليات المؤتمر", scientific: "الأبحاث والتحكيم", communications: "المحتوى والتواصل", setup: "التسجيل والإطلاق", administration: "الإدارة", unavailable: "مساحات العمل غير المتاحة" },
  },
} as const;

/** ORG-055 console wording. Landing pages describe planned tools; they open no workflow. */
export const consoleCopy = {
  en: {
    overview: "Overview", overviewIntro: "Your areas and what needs attention.", open: "Open",
    cards: { pending: "Seat requests waiting", approved: "Seats approved", offered: "Offers waiting for a reply", remaining: "Seats remaining", capacityUnset: "Capacity not set", participants: "Participant accounts", staff: "Staff members", audit: "Audit events in the last 24 hours", priority: "Organizing-team members marked" },
    registration: {
      requests: "Seat requests",
      intro: "Review seat requests, approve them one at a time or together, and move requests to the waitlist when seats run out.",
      loading: "Loading seat requests…", empty: "No seat requests match the current filters.",
      filter: "Show", statuses: { all: "All requests", pending_approval: "Waiting for approval", approved: "Approved", approved_awaiting_payment: "Approved, awaiting payment", waitlisted: "Waitlisted", offered: "Offered a seat", confirmed: "Confirmed", cancelled: "Cancelled", expired: "Expired" } satisfies Record<StaffRegistrationStatus | "all", string>,
      search: "Search name or email", select: "Select", selectAll: "Select all shown", selected: (count: number) => `${count} selected`,
      approve: "Approve", approveSelected: "Approve selected", waitlist: "Move to waitlist", waitlistSelected: "Waitlist selected",
      requested: "Requested", priority: "Organizing team", seats: "Seats", capacity: "Capacity", remaining: "Remaining", pending: "Waiting", approved: "Approved", waitlisted: "Waitlisted",
      capacityUnset: "Capacity is not set yet. Approvals open once the organizers confirm it.",
      decided: (approved: number, waitlisted: number, skipped: number, offered = 0) => [approved ? `${approved} approved` : "", offered ? `${offered} offered a seat` : "", waitlisted ? `${waitlisted} moved to the waitlist` : "", skipped ? `${skipped} unchanged` : ""].filter(Boolean).join(" · ") || "Nothing changed.",
      reviewSelected: (count: number) => `Seat requests selected for this action (${count.toLocaleString("en-US")}).`,
      offer: "Offer a seat", offerSelected: "Offer seats to selected", offered: "Offered", expired: "Offers expired", offerEnds: "Offer ends",
      details: "Details", detailTitle: "Request details", history: "Request history", noHistory: "No events yet.", by: "By", automatic: "Automatic", participant: "Participant", staff: "Staff", submitted: "Submitted", closeDetails: "Close details",
      loadingDetails: "Loading request details…",
      automaticOffer: "Seat offered automatically",
      events: { "request.submitted": "Request submitted", "request.approved": "Request approved", "request.waitlisted": "Moved to the waitlist", "request.offered": "Seat offered", "request.offer_expired": "Offer expired", "request.offer_accepted": "Accepted the offer", "request.offer_declined": "Declined the offer", "request.cancelled": "Registration cancelled", "request.confirmation_opened": "Confirmation window opened", "request.seat_confirmed": "Seat confirmed", "request.seat_released": "Seat released", "request.confirmation_kept": "Unconfirmed seat kept", "ticket.issued": "Ticket issued", "ticket.revoked": "Ticket revoked" } satisfies Record<StaffRegistrationEvent, string>,
      exportCsv: "Download CSV", exportNote: "Super Admin only. ID numbers stay masked, and every download is recorded in the audit log.",
      ticket: "Ticket", ticketStatuses: { issued: "Issued", revoked: "Revoked", none: "Not issued" },
    },
    earlyAccess: {
      intro: "Add the email each person will verify on their MSRC account. A matching verified email allows them to request a conference seat during the saved early-access window. Each request still needs approval.",
      scheduleLink: "View registration windows", paste: "Emails to add", pasteHint: "Paste one or more emails, one per line or separated by commas.", add: (count: number) => count ? `Add ${count} to the list` : "Add to the list",
      noneEntered: "Enter at least one email.", invalid: (count: number) => `${count} ${count === 1 ? "entry is" : "entries are"} not a valid email. Correct them above and add again.`,
      added: (added: number, invalid: number) => [`${added} added to the list`, invalid ? `${invalid} not valid` : ""].filter(Boolean).join(" · "),
      list: "Early-access list", search: "Search email", email: "Email", account: "Account", request: "Seat request", addedOn: "Added", by: "By",
      hasAccount: "Has an account", noAccount: "No account yet", requested: "Requested", remove: "Remove", removeSelected: "Remove selected",
      select: "Select", selectAll: "Select all shown", selected: (count: number) => `${count.toLocaleString("en-US")} selected`,
      reviewRemove: (count: number) => `Email addresses selected for removal (${count.toLocaleString("en-US")}). Removing them ends access through this list.`,
      removed: (count: number) => `${count} removed from the list`, empty: "No emails on the list yet.", loading: "Loading the list…",
    },
    priority: {
      intro: "Mark organizing-team members and volunteers so staff can identify them in the registration queue. The designation can also be used for workshops that require it. Each change needs a reason and appears in the audit log.",
      earlyAccessLink: "Manage early-access emails", find: "Find a participant", findHint: "Search by name or email, then mark them.", mark: "Mark as organizing team", remove: "Remove", reason: "Reason", reasonHint: "For example: Logistics committee member.",
      current: "Currently marked", history: "Removed", markedBy: "Marked by", markedOn: "Marked", removedOn: "Removed", none: "No one is marked yet.", reasonRequired: "Add a reason before saving.",
    },
    landing: {
      status: "Unavailable", oversight: "You see this area as a Super Admin. Scoring and decisions stay with the assigned reviewers and judges, so your view will be read-only.",
      areas: {
        finance: { title: "Finance", body: "General conference attendance is free. The Faculty of Medicine payment platform is the approved route for any paid workflow.", waiting: "Real payment confirmation and reconciliation still require approval. Any payment figures in the dashboard are from the mock system." },
        "check-in": { title: "Check-in", body: "Scan conference QR tickets or enter their reference codes to record attendance for the selected conference day.", waiting: "Workshop attendance is recorded in Workshop bookings." },
        review: { title: "Abstract reviews", body: "Read anonymous abstracts assigned to you and score them against the research rubric.", waiting: "Competition reviews have a separate queue." },
        science: { title: "Research submissions", body: "Screen abstracts, assign reviewers and prepare decisions for the scientific committee.", waiting: "Use the submission window settings to check readiness." },
        judging: { title: "Research judging setup", body: "Prepare research presentation allocations, judging assignments and awards.", waiting: "Research judging is closed in this environment." },
        "faculty-judging": { title: "Research judging", body: "Score your assigned research presentations using the approved criteria.", waiting: "Research judging is closed in this environment." },
        content: { title: "Content and media", body: "Edit bilingual public content and manage images for the website.", waiting: "Open the content editor to update people and sessions. Open the media library to manage images." },
        sponsorship: { title: "Sponsorship and PR", body: "Sponsorship inquiries are handled through the public Contact form. Published partner details are maintained in Content and media.", waiting: "An inquiry queue is unavailable here." },
      } satisfies Record<LandingKey, { title: string; body: string; waiting: string }>,
    },
  },
  ar: {
    overview: "نظرة عامة", overviewIntro: "مجالات عملك وما يحتاج إلى متابعة.", open: "فتح",
    cards: { pending: "طلبات مقاعد بانتظار الموافقة", approved: "مقاعد معتمدة", offered: "عروض بانتظار الرد", remaining: "مقاعد متبقية", capacityUnset: "لم تُحدَّد السعة", participants: "حسابات المشاركين", staff: "أعضاء الفريق", audit: "أحداث التدقيق خلال ٢٤ ساعة", priority: "أعضاء فريق التنظيم المحددون" },
    registration: {
      requests: "طلبات المقاعد",
      intro: "راجع طلبات المقاعد، واعتمدها فرديًا أو مجتمعة، وانقل الطلبات إلى قائمة الانتظار عند نفاد المقاعد.",
      loading: "جارٍ تحميل طلبات المقاعد…", empty: "لا توجد طلبات مقاعد تطابق عوامل التصفية الحالية.",
      filter: "عرض", statuses: { all: "جميع الطلبات", pending_approval: "بانتظار الموافقة", approved: "معتمد", approved_awaiting_payment: "معتمد بانتظار الدفع", waitlisted: "في قائمة الانتظار", offered: "عُرض عليه مقعد", confirmed: "مؤكَّد", cancelled: "ملغى", expired: "منتهٍ" } satisfies Record<StaffRegistrationStatus | "all", string>,
      search: "البحث بالاسم أو البريد", select: "تحديد", selectAll: "تحديد كل المعروض", selected: (count: number) => `تم تحديد ${count.toLocaleString("ar-SA")}`,
      approve: "اعتماد", approveSelected: "اعتماد المحدد", waitlist: "نقل إلى قائمة الانتظار", waitlistSelected: "نقل المحدد إلى الانتظار",
      requested: "تاريخ الطلب", priority: "فريق التنظيم", seats: "المقاعد", capacity: "السعة", remaining: "المتبقي", pending: "بانتظار", approved: "معتمد", waitlisted: "في الانتظار",
      capacityUnset: "لم تُحدَّد السعة بعد. تُتاح الموافقات بعد تأكيدها من المنظمين.",
      decided: (approved: number, waitlisted: number, skipped: number, offered = 0) => [approved ? `اعتُمد ${approved.toLocaleString("ar-SA")}` : "", offered ? `عُرض مقعد على ${offered.toLocaleString("ar-SA")}` : "", waitlisted ? `نُقل ${waitlisted.toLocaleString("ar-SA")} إلى الانتظار` : "", skipped ? `لم يتغير ${skipped.toLocaleString("ar-SA")}` : ""].filter(Boolean).join(" · ") || "لم يتغير شيء.",
      reviewSelected: (count: number) => `عدد طلبات المقاعد المحددة لهذا الإجراء ${count.toLocaleString("ar-SA")}.`,
      offer: "عرض مقعد", offerSelected: "عرض مقاعد على المحدَّدين", offered: "عُرض عليهم مقعد", expired: "عروض منتهية", offerEnds: "ينتهي العرض",
      details: "التفاصيل", detailTitle: "تفاصيل الطلب", history: "سجل الطلب", noHistory: "لا توجد أحداث بعد.", by: "بواسطة", automatic: "تلقائي", participant: "المشارك", staff: "عضو الفريق", submitted: "قُدِّم الطلب", closeDetails: "إغلاق التفاصيل",
      loadingDetails: "جارٍ تحميل تفاصيل الطلب…",
      automaticOffer: "عُرض مقعد تلقائيًا",
      events: { "request.submitted": "قُدِّم الطلب", "request.approved": "اعتُمد الطلب", "request.waitlisted": "نُقل إلى قائمة الانتظار", "request.offered": "عُرض مقعد", "request.offer_expired": "انتهت صلاحية العرض", "request.offer_accepted": "قَبِل العرض", "request.offer_declined": "رفض العرض", "request.cancelled": "أُلغي التسجيل", "request.confirmation_opened": "فُتحت مهلة تأكيد المقعد", "request.seat_confirmed": "تم تأكيد المقعد", "request.seat_released": "تم تحرير المقعد", "request.confirmation_kept": "احتُفظ بالمقعد غير المؤكد", "ticket.issued": "أُصدرت التذكرة", "ticket.revoked": "أُلغيت التذكرة" } satisfies Record<StaffRegistrationEvent, string>,
      exportCsv: "تنزيل ملف CSV", exportNote: "للمشرف الأعلى فقط. تبقى أرقام الهوية مخفية جزئيًا، وتُسجَّل كل عملية تنزيل في سجل التدقيق.",
      ticket: "التذكرة", ticketStatuses: { issued: "صادرة", revoked: "ملغاة", none: "لم تصدر" },
    },
    earlyAccess: {
      intro: "أضف البريد الإلكتروني الذي سيوثّقه كل شخص في حسابه للمؤتمر. يتيح تطابق البريد الموثّق مع القائمة تقديم طلب مقعد في المؤتمر خلال فترة الوصول المبكر المحفوظة. ويظل كل طلب بحاجة إلى الموافقة.",
      scheduleLink: "عرض فترات التسجيل", paste: "عناوين البريد المراد إضافتها", pasteHint: "الصق بريدًا واحدًا أو أكثر، كل بريد في سطر أو مفصولة بفواصل.", add: (count: number) => count ? `إضافة ${count.toLocaleString("ar-SA")} إلى القائمة` : "إضافة إلى القائمة",
      noneEntered: "أدخل بريدًا إلكترونيًا واحدًا على الأقل.", invalid: (count: number) => `${count.toLocaleString("ar-SA")} من المدخلات ليست بريدًا صالحًا. صحّحها أعلاه ثم أضفها مجددًا.`,
      added: (added: number, invalid: number) => [`أُضيف ${added.toLocaleString("ar-SA")} إلى القائمة`, invalid ? `${invalid.toLocaleString("ar-SA")} غير صالح` : ""].filter(Boolean).join(" · "),
      list: "قائمة الوصول المبكر", search: "البحث بالبريد", email: "البريد الإلكتروني", account: "الحساب", request: "طلب المقعد", addedOn: "تاريخ الإضافة", by: "بواسطة",
      hasAccount: "لديه حساب", noAccount: "لا يوجد حساب بعد", requested: "قدّم طلبًا", remove: "إزالة", removeSelected: "إزالة المحدَّد",
      select: "تحديد", selectAll: "تحديد كل المعروض", selected: (count: number) => `تم تحديد ${count.toLocaleString("ar-SA")}`,
      reviewRemove: (count: number) => `عدد عناوين البريد المحددة للإزالة ${count.toLocaleString("ar-SA")}. تؤدي إزالتها إلى إلغاء الوصول عبر هذه القائمة.`,
      removed: (count: number) => `أُزيل ${count.toLocaleString("ar-SA")} من القائمة`, empty: "لا توجد رسائل بريد في القائمة بعد.", loading: "جارٍ تحميل القائمة…",
    },
    priority: {
      intro: "حدّد أعضاء فريق التنظيم والمتطوعين ليتمكن الفريق من التعرّف عليهم في قائمة طلبات التسجيل. ويمكن استخدام التحديد أيضًا للورش التي تشترطه. يتطلب كل تغيير سببًا ويُسجَّل في سجل التدقيق.",
      earlyAccessLink: "إدارة قائمة الوصول المبكر", find: "البحث عن مشارك", findHint: "ابحث بالاسم أو البريد ثم حدّده.", mark: "تحديده عضوًا في فريق التنظيم", remove: "إزالة", reason: "السبب", reasonHint: "مثال: عضو في لجنة الخدمات اللوجستية.",
      current: "المحددون حاليًا", history: "أُزيلوا", markedBy: "حدّده", markedOn: "تاريخ التحديد", removedOn: "تاريخ الإزالة", none: "لم يُحدَّد أحد بعد.", reasonRequired: "أضف سببًا قبل الحفظ.",
    },
    landing: {
      status: "غير متاح", oversight: "ترى هذا المجال بصفتك مشرفًا أعلى. يبقى التقييم والقرارات للمراجعين والمحكّمين المكلّفين، لذا سيكون عرضك للاطلاع فقط.",
      areas: {
        finance: { title: "المالية", body: "الحضور العام للمؤتمر مجاني. منصة الدفع التابعة لكلية الطب هي المسار المعتمد لأي إجراء مدفوع.", waiting: "لا تزال آلية تأكيد المدفوعات الفعلية ومطابقتها بحاجة إلى اعتماد. تعكس أي أرقام للمدفوعات في اللوحة بيانات النظام التجريبي." },
        "check-in": { title: "تسجيل الحضور", body: "امسح رمز QR لتذكرة المؤتمر أو أدخل رمزها المرجعي لتسجيل الحضور في اليوم المحدد.", waiting: "يُسجَّل حضور الورش في صفحة حجوزات ورش العمل." },
        review: { title: "مراجعة الملخصات", body: "Read anonymous abstracts assigned to you and score them against the research rubric.", waiting: "Competition reviews have a separate queue." },
        science: { title: "طلبات المشاركة البحثية", body: "افحص الملخصات ووزّعها على المراجعين وجهّز قرارات اللجنة العلمية.", waiting: "راجع الجاهزية في إعدادات فترة تقديم الملخصات." },
        judging: { title: "إعداد تحكيم الأبحاث", body: "جهّز توزيع العروض البحثية وتكليفات المحكّمين والجوائز.", waiting: "تحكيم الأبحاث مغلق في هذه البيئة." },
        "faculty-judging": { title: "تحكيم الأبحاث", body: "Score your assigned research presentations using the approved criteria.", waiting: "Research judging is closed in this environment." },
        content: { title: "المحتوى والوسائط", body: "حرّر المحتوى العام باللغتين وأدر صور الموقع.", waiting: "استخدم محرر المحتوى لتحديث بيانات الأشخاص والجلسات، ومكتبة الوسائط لإدارة الصور." },
        sponsorship: { title: "الرعاية والعلاقات العامة", body: "تُستقبل استفسارات الرعاية عبر نموذج التواصل العام. ويمكن تحديث بيانات الشركاء المنشورة في صفحة المحتوى والوسائط.", waiting: "قائمة متابعة الاستفسارات غير متاحة هنا." },
      } satisfies Record<LandingKey, { title: string; body: string; waiting: string }>,
    },
  },
} as const;

/** Reviewer and faculty-judge screens are English-only (AGENTS.md); their landing text stays English. */
export const englishOnlyLanding = new Set<StaffMenuKey>(["review", "faculty-judging"]);
export type { LandingKey };
export function isLandingKey(key: string): key is LandingKey {
  return ["finance", "check-in", "review", "science", "judging", "faculty-judging", "content", "sponsorship"].includes(key);
}
export function consoleCopyFor(locale: Locale) { return consoleCopy[locale]; }
