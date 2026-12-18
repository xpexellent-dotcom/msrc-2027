import { sparkName } from "@/content/competition-brands";
import type { Locale } from "@/lib/i18n";
import { auditActionLabel, auditResultLabel } from "./audit-labels";

export const organizerCopy = {
  en: {
    title: "Conference dashboard", intro: "Counts reflect what your role can access. Open a work area to see individual records.",
    suppression: "For roles other than Super Admin, counts below 5, including zero, and related cells are hidden. Hidden cells are shown as —.",
    mock: "Order totals are for mock payments. General conference admission is free.", loading: "Loading dashboard…", empty: "No records in this scope.", refresh: "Refresh", areas: "Your work areas",
    onDashboard: "Dashboard sections", statistics: "Overview", hiddenCount: "Count hidden", refreshed: "Dashboard refreshed.",
    conferenceDates: "Confirmed conference dates",
    lastRefreshed: "Last updated (Riyadh time)",
    stale: "Showing the last available counts.",
    priorities: "Needs attention",
    noPriorities: "No visible items need attention. Open a work area for its full queue.",
    breakdown: "Statistics by work area",
    eventOperations: "Event operations",
    research: "Research and competitions",
    communications: "Communications",
    accountTotal: "Total sign-ups",
    accountVerified: "Email verified",
    accountPending: "Awaiting email verification",
    editionVerifiedAccounts: "Verified and linked to this edition",
    openAccounts: "Open Participants",
    accountScope: "Edition-linked accounts are verified accounts with a workflow record for MSRC 2027.",
    accountReportingUnavailable: "Overall sign-up and verification counts are unavailable. The edition-linked count still reflects the current reporting scope.",
    accountFinalizing: "Account setup pending after email confirmation ({count}).",
    countUnavailable: "Unavailable",
    attendanceMismatch: "Saved check-in dates differ from the confirmed conference dates. Attendance counts are hidden here until the dates match.",
    attendanceUnset: "Check-in dates have not been saved. Attendance counts will appear once the approved days are configured.",
    attendanceReportNote: "Attendance exports can include previously configured dates.",
    registrationApprovals: "Registration requests awaiting approval",
    submissionsToScreen: "Submitted research abstracts",
    abstractAssignments: "Abstract reviews assigned",
    hackathonAssignments: `${sparkName} reviews assigned`,
    thesisAssignments: "3MT reviews assigned",
    announcementFailures: "Permanent announcement email failures",
    find: "Find a participant", findHint: "Enter a full email address or record reference for this edition. Super Admin lookups are audited.", query: "Email or reference", search: "Find participant", reference: "Reference", status: "State", account: "Account",
    finding: "Searching for a match…", results: "Matches found ({count}).",
    export: "Export reports", exportHint: "Download records and counts available to your role. Each export is audited.",
    module: "Module", all: "All modules", kind: "Report type", kinds: { aggregate: "Summary counts", operational: "Operational records", personal: "Personal records" },
    statusFilter: "State filter (exact code)", statusHint: "Leave blank for all states.", download: "Download CSV", preparingReport: "Preparing CSV…", downloaded: "CSV downloaded.", personalHint: "Personal-data exports contain sensitive participant information. Store them only in approved private locations.",
    audit: "Unified audit timeline", auditHint: "Read-only events from existing module audit records. No additional personal data is added.", actor: "Actor ID", action: "Action (exact code)", from: "From date", to: "Through date", filter: "Apply filters", next: "Next page", previous: "Previous page", when: "Time", target: "Target", result: "Result", details: "Recorded details", code: "Code", legacyAudit: "Existing security audit", unavailable: "This area is unavailable. Try again later.", missing: "Reporting setup is pending. You can still open your work areas.", denied: "Your current session cannot access this area.", invalid: "Check the filters and try again.", limited: "Too many requests. Wait before trying again.",
    modules: { registrations: "Conference seat requests", registration: "Conference seat requests", accounts: "Participant accounts", orders: "Orders and exceptions (mock)", submissions: "Submissions", abstracts: "Abstracts", reviews: "Review workload", accepted: "Accepted work", workshops: "Workshops", attendance: "Conference attendance", certificates: "Certificates", announcements: "Announcement delivery", competitions: `${sparkName} and 3MT`, sponsorship: "Sponsor inquiries", email: "Email delivery", staff: "Staff", security: "Security", participant: "Participant accounts", content: "Content", media: "Media", sessions: "Sessions", staff_email: "Staff email checks", authorization: "Authorization", organizer: "Dashboard and exports", surveys: "Survey completion" },
    labels: { state: "State", status: "State", track: "Track", specialty: "Specialty", stage: "Stage", day: "Conference day", kind: "Kind", total: "Total", verified: "Verified", pending_approval: "Awaiting approval", approved: "Approved", approved_awaiting_payment: "Approved, awaiting mock payment", waitlisted: "Waitlisted", offered: "Offered", confirmed: "Confirmed", cancelled: "Cancelled", expired: "Expired", draft: "Draft", submitted: "Submitted", finalized: "Finalized", under_review: "Under review", revision_requested: "Revision requested", revised: "Revised", accepted: "Accepted", rejected: "Rejected", withdrawn: "Withdrawn", eligible: "Eligible", issued: "Issued", revoked: "Revoked", pending: "Pending", completed: "Completed", assigned: "Assigned", active: "Active", held: "Held", hold: "Hold", reserved: "Reserved", waitlist: "Waitlist", delivered: "Delivered", sent: "Sent", failed: "Failed", queued: "Queued", suppressed: "Suppressed", research: "Research", hackathon: sparkName, threeMinuteThesis: "Three Minute Thesis", three_minute_thesis: "Three Minute Thesis", conference: "Conference", workshop: "Workshop", exceptions: "Exceptions", workload: "Workload", completion: "Completion", eligibility: "Eligibility", checked_in: "Checked in", email_failures: "Email failures", not_configured: "Not configured", mock: "Mock payments", mock_only: "Mock payments only" },
  },
  ar: {
    title: "لوحة المؤتمر", intro: "تعكس الأعداد السجلات المتاحة لدورك. افتح مجال العمل للاطلاع على السجلات الفردية.",
    suppression: "تُخفى الأعداد الأقل من ٥، بما فيها الصفر، والخلايا المرتبطة بها عن جميع الأدوار عدا المشرف الأعلى. تظهر الخلايا المخفية بالرمز —.",
    mock: "تعرض أعداد الطلبات المدفوعات التجريبية. الحضور العام للمؤتمر مجاني.", loading: "جارٍ تحميل اللوحة…", empty: "لا توجد سجلات ضمن هذا النطاق.", refresh: "تحديث", areas: "مجالات عملك",
    onDashboard: "أقسام اللوحة", statistics: "نظرة عامة", hiddenCount: "العدد مخفي", refreshed: "تم تحديث اللوحة.",
    conferenceDates: "موعد المؤتمر المعتمد",
    lastRefreshed: "آخر تحديث بتوقيت الرياض",
    stale: "تُعرض آخر الأعداد المتاحة.",
    priorities: "مهام تحتاج إلى متابعة",
    noPriorities: "لا توجد مهام ظاهرة تحتاج إلى متابعة. افتح مساحة العمل للاطلاع على القائمة الكاملة.",
    breakdown: "الإحصاءات حسب مجال العمل",
    eventOperations: "عمليات المؤتمر",
    research: "الأبحاث والمسابقات",
    communications: "التواصل",
    accountTotal: "إجمالي الحسابات المنشأة",
    accountVerified: "البريد الإلكتروني موثّق",
    accountPending: "بانتظار توثيق البريد الإلكتروني",
    editionVerifiedAccounts: "حسابات موثّقة مرتبطة بهذه النسخة",
    openAccounts: "فتح قائمة المشاركين",
    accountScope: "الحسابات المرتبطة بهذه النسخة هي حسابات موثّقة لها سجل في إحدى مسارات المشاركة في مؤتمر ٢٠٢٧.",
    accountReportingUnavailable: "أعداد الحسابات الإجمالية وحالات التوثيق غير متاحة. يظل عدد الحسابات المرتبطة بهذه النسخة متاحًا ضمن نطاق التقارير الحالي.",
    accountFinalizing: "حسابات بانتظار اكتمال الإعداد بعد توثيق البريد ({count}).",
    countUnavailable: "غير متاح",
    attendanceMismatch: "تختلف أيام تسجيل الحضور المحفوظة عن موعد المؤتمر المعتمد. تُخفى أعداد الحضور هنا إلى أن تتطابق التواريخ.",
    attendanceUnset: "لم تُحفظ أيام تسجيل الحضور بعد. ستظهر الأعداد بعد ضبط الأيام المعتمدة.",
    attendanceReportNote: "قد تتضمن تقارير الحضور المصدّرة تواريخ سبق ضبطها.",
    registrationApprovals: "طلبات التسجيل بانتظار الموافقة",
    submissionsToScreen: "ملخصات الأبحاث المقدّمة",
    abstractAssignments: "مراجعات الملخصات المسندة",
    hackathonAssignments: `مراجعات ${sparkName} المسندة`,
    thesisAssignments: "مراجعات الأطروحة في ثلاث دقائق المسندة",
    announcementFailures: "رسائل الإعلانات التي تعذّر إرسالها نهائيًا",
    find: "البحث عن مشارك", findHint: "أدخل عنوان البريد الإلكتروني أو مرجع السجل كاملًا لهذه النسخة من المؤتمر. تُسجَّل عمليات بحث المشرف الأعلى في سجل التدقيق.", query: "البريد الإلكتروني أو المرجع", search: "البحث عن مشارك", reference: "المرجع", status: "الحالة", account: "الحساب",
    finding: "جارٍ البحث عن سجل مطابق…", results: "السجلات المطابقة ({count}).",
    export: "تصدير التقارير", exportHint: "نزّل السجلات والأعداد المتاحة لدورك. تُسجَّل كل عملية تصدير في سجل التدقيق.",
    module: "الوحدة", all: "جميع الوحدات", kind: "نوع التقرير", kinds: { aggregate: "ملخص الأعداد", operational: "سجلات تشغيلية", personal: "سجلات شخصية" },
    statusFilter: "تصفية الحالة (الرمز الكامل)", statusHint: "اتركه فارغًا لعرض جميع الحالات.", download: "تنزيل CSV", preparingReport: "جارٍ إعداد ملف CSV…", downloaded: "نُزِّل ملف CSV.", personalHint: "تتضمن صادرات البيانات الشخصية معلومات حساسة عن المشاركين. احفظها في المواقع الخاصة المعتمدة فقط.",
    audit: "السجل الموحد للتدقيق", auditHint: "أحداث للقراءة فقط من سجلات تدقيق الوحدات الحالية، دون إضافة بيانات شخصية جديدة.", actor: "معرّف منفّذ الإجراء", action: "الإجراء (الرمز الكامل)", from: "من تاريخ", to: "حتى تاريخ", filter: "تطبيق التصفية", next: "الصفحة التالية", previous: "الصفحة السابقة", when: "الوقت", target: "الهدف", result: "النتيجة", details: "التفاصيل المسجلة", code: "الرمز", legacyAudit: "سجل تدقيق الأمان الحالي", unavailable: "هذا المجال غير متاح. حاول لاحقًا.", missing: "إعداد التقارير قيد الانتظار. لا يزال بإمكانك فتح مجالات عملك.", denied: "لا تسمح جلستك الحالية بالوصول إلى هذا المجال.", invalid: "راجع عوامل التصفية وحاول مجددًا.", limited: "طلبات كثيرة. انتظر قبل المحاولة مجددًا.",
    modules: { registrations: "طلبات مقاعد المؤتمر", registration: "طلبات مقاعد المؤتمر", accounts: "حسابات المشاركين", orders: "الطلبات والاستثناءات (تجريبية)", submissions: "المشاركات العلمية", abstracts: "الملخصات", reviews: "مهام المراجعة", accepted: "الأعمال المقبولة", workshops: "ورش العمل", attendance: "حضور المؤتمر", certificates: "الشهادات", announcements: "تسليم الإعلانات", competitions: `${sparkName} والأطروحة في ثلاث دقائق`, sponsorship: "استفسارات الرعاية", email: "تسليم البريد", staff: "الفريق", security: "الأمان", participant: "حسابات المشاركين", content: "المحتوى", media: "الوسائط", sessions: "الجلسات", staff_email: "تحقق بريد الفريق", authorization: "الصلاحيات", organizer: "اللوحة والصادرات", surveys: "إتمام الاستبيانات" },
    labels: { state: "الحالة", status: "الحالة", track: "المسار", specialty: "التخصص", stage: "المرحلة", day: "يوم المؤتمر", kind: "النوع", total: "الإجمالي", verified: "موثق", pending_approval: "بانتظار الموافقة", approved: "معتمد", approved_awaiting_payment: "معتمد بانتظار الدفع التجريبي", waitlisted: "في قائمة الانتظار", offered: "عُرض عليه مقعد", confirmed: "مؤكد", cancelled: "ملغى", expired: "منتهٍ", draft: "مسودة", submitted: "مُرسل", finalized: "نهائي", under_review: "قيد المراجعة", revision_requested: "طُلب تعديل", revised: "مُعدَّل", accepted: "مقبول", rejected: "مرفوض", withdrawn: "منسحب", eligible: "مؤهل", issued: "صادرة", revoked: "ملغاة", pending: "بانتظار", completed: "مكتمل", assigned: "مُسند", active: "نشط", held: "محجوز مؤقتًا", hold: "حجز مؤقت", reserved: "محجوز", waitlist: "قائمة الانتظار", delivered: "مُسلَّم", sent: "مُرسل", failed: "فشل", queued: "في قائمة الإرسال", suppressed: "موقوف", research: "البحث العلمي", hackathon: sparkName, threeMinuteThesis: "الأطروحة في ثلاث دقائق", three_minute_thesis: "الأطروحة في ثلاث دقائق", conference: "المؤتمر", workshop: "ورشة عمل", exceptions: "الاستثناءات", workload: "عبء المراجعة", completion: "الإتمام", eligibility: "الأهلية", checked_in: "مسجل الحضور", email_failures: "إخفاقات البريد", not_configured: "غير مهيأ", mock: "مدفوعات تجريبية", mock_only: "مدفوعات تجريبية فقط" },
  },
} as const;

export function organizerModuleLabel(value: string, locale: Locale) {
  const labels: Record<string, string> = organizerCopy[locale].modules;
  const extra: Record<Locale, Record<string, string>> = {
    en: { hackathon: sparkName, three_minute_thesis: "Three Minute Thesis", email_failures: "Email failures", participant_retention: "Participant retention", registration_settings: "Registration settings", site_import: "Site imports", announcement_retention: "Announcement retention", announcement_delivery: "Announcement delivery", identity_retention: "Identity retention", reporting: "Dashboards and exports" },
    ar: { hackathon: sparkName, three_minute_thesis: "الأطروحة في ثلاث دقائق", email_failures: "إخفاقات البريد", participant_retention: "الاحتفاظ بحسابات المشاركين", registration_settings: "إعدادات التسجيل", site_import: "استيراد الموقع", announcement_retention: "الاحتفاظ بالإعلانات", announcement_delivery: "تسليم الإعلانات", identity_retention: "الاحتفاظ بوثائق الهوية", reporting: "اللوحات والصادرات" },
  };
  return Object.hasOwn(labels, value) ? labels[value] : Object.hasOwn(extra[locale], value) ? extra[locale][value] : value;
}
export function organizerValueLabel(value: string, locale: Locale) {
  const labels: Record<string, string> = organizerCopy[locale].labels;
  const extra: Record<Locale, Record<string, string>> = {
    en: { mock_settled: "Settled (mock only)", mock_exceptions: "Exceptions (mock only)", delivery: "Delivery", sending: "Sending", scheduled: "Scheduled", scientific_review: "Scientific review", revision_expired: "Revision deadline expired", judging: "Judging", failed_retryable: "Retryable delivery failure", failed_permanent: "Permanent delivery failure", declined: "Declined", conflict: "Conflict", review: "Review", eligible_conference: "Conference eligibility", eligible_workshop: "Workshop eligibility", replaced: "Replaced", draft_review: "Draft review" },
    ar: { mock_settled: "مسوّى (تجريبي فقط)", mock_exceptions: "استثناءات (تجريبية فقط)", delivery: "التسليم", sending: "جارٍ الإرسال", scheduled: "مجدول", scientific_review: "المراجعة العلمية", revision_expired: "انتهت مهلة التعديل", judging: "التحكيم", failed_retryable: "فشل تسليم قابل لإعادة المحاولة", failed_permanent: "فشل تسليم دائم", declined: "مرفوض", conflict: "تعارض", review: "المراجعة", eligible_conference: "أهلية شهادة المؤتمر", eligible_workshop: "أهلية شهادة الورشة", replaced: "مستبدلة", draft_review: "مراجعة مسودة" },
  };
  return Object.hasOwn(labels, value) ? labels[value] : Object.hasOwn(extra[locale], value) ? extra[locale][value] : value;
}
export function organizerError(state: string, locale: Locale) {
  const copy = organizerCopy[locale];
  return state === "area-not-ready" ? copy.missing : state === "denied" || state === "closed" || state === "reauthentication-required" ? copy.denied : state === "invalid-input" || state === "invalid" ? copy.invalid : state === "too-many-rows" ? locale === "ar" ? "السجلات كثيرة جدًا. حدّد وحدة وحالة أضيق ثم أعد التصدير." : "Too many rows. Choose a narrower module and state, then export again." : state === "limited" ? copy.limited : copy.unavailable;
}

/** Translate the reporting events added by ENG-079; existing module enums retain their labels. */
export function organizerAuditActionLabel(value: string, locale: Locale) {
  const labels: Record<Locale, Record<string, string>> = {
    en: { "participant.find": "Find participant", "export.generate": "Generate export", "audit.read": "Read unified audit", "settings.saved": "Save registration settings", "site.imported": "Import site content", "retention.completed": "Complete retention run" },
    ar: { "participant.find": "البحث عن مشارك", "export.generate": "إنشاء تصدير", "audit.read": "قراءة سجل التدقيق الموحد", "settings.saved": "حفظ إعدادات التسجيل", "site.imported": "استيراد محتوى الموقع", "retention.completed": "إتمام تشغيل سياسة الاحتفاظ" },
  };
  return Object.hasOwn(labels[locale], value) ? labels[locale][value] : auditActionLabel(value, locale);
}
export function organizerAuditResultLabel(value: string, locale: Locale) {
  return value === "recorded" ? locale === "ar" ? "مسجّل" : "Recorded" : auditResultLabel(value, locale);
}
