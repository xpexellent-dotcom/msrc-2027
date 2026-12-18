import type { Locale } from "@/lib/i18n";
import { awardsCopy } from "@/content/awards";
import { sparkLabel, sparkMark } from "@/content/competition-brands";
import { brandLogo } from "@/content/brand-identity";
import type { HomepageSponsor } from "@/content/sponsor-belt";

type Bilingual = Readonly<Record<Locale, string>>;
export type PublicPage = Readonly<{
  id: string;
  path: string;
  label: Bilingual;
  /** Only existing preview destinations are links. null means unpublished. */
  previewHref: string | null;
}>;

/** S1 SCP-02: full future public sitemap; it does not claim empty pages exist. */
export const publicSitemap = [
  { id: "research", path: "/abstracts", label: { en: "Research competition", ar: "مسابقة الأبحاث" }, previewHref: "/abstracts" },
  { id: "hackathon", path: "/hackathon", label: sparkLabel, previewHref: "/hackathon" },
  { id: "awards", path: "/awards", label: { en: awardsCopy.en.name, ar: awardsCopy.ar.name }, previewHref: "/awards" },
  { id: "home", path: "/", label: { en: "Home", ar: "الرئيسية" }, previewHref: "/" },
  { id: "dates", path: "/dates-venue", label: { en: "Dates & venue", ar: "المواعيد والمقر" }, previewHref: "/dates-venue" },
  { id: "program", path: "/program", label: { en: "Program", ar: "البرنامج" }, previewHref: "/program" },
  { id: "speakers", path: "/speakers", label: { en: "Speakers", ar: "المتحدثون" }, previewHref: "/speakers" },
  { id: "workshops", path: "/workshops", label: { en: "Workshops", ar: "ورش العمل" }, previewHref: "/workshops" },
  { id: "participation", path: "/participation", label: { en: "Participation & submission guidelines", ar: "المشاركة وإرشادات التقديم" }, previewHref: "/participate" },
  { id: "teams", path: "/team", label: { en: "Our Team", ar: "فريقنا" }, previewHref: "/team" },
  { id: "sponsors", path: "/sponsors", label: { en: "Sponsors", ar: "الرعاة" }, previewHref: "/sponsors" },
  { id: "gallery", path: "/past-editions", label: { en: "Media & past editions", ar: "الوسائط والنسخ السابقة" }, previewHref: "/media" },
  { id: "announcements", path: "/announcements", label: { en: "Announcements", ar: "الإعلانات" }, previewHref: null },
  { id: "faq", path: "/faq", label: { en: "FAQ", ar: "الأسئلة الشائعة" }, previewHref: "/#faq" },
  { id: "contact", path: "/contact", label: { en: "Contact", ar: "التواصل" }, previewHref: "/contact" },
  { id: "privacy", path: "/privacy", label: { en: "Privacy", ar: "الخصوصية" }, previewHref: "/privacy" },
  { id: "terms", path: "/terms", label: { en: "Terms", ar: "الشروط" }, previewHref: "/terms" },
] as const satisfies readonly PublicPage[];

/** Names and logos explicitly approved for placement on the homepage. */
const homepageSponsors: readonly HomepageSponsor[] = [];

export const homepageAssets = {
  // User-approved 18.7s previous-edition cut; source original stays private.
  heroPoster: "/media/msrc2026/poster-desktop-v1.jpg",
  heroVideo: {
    approval: "approved",
    src: "/media/msrc2026/hero-desktop-v1.mp4",
    mobileSrc: "/media/msrc2026/hero-mobile-v1.mp4",
    poster: "/media/msrc2026/poster-desktop-v1.jpg",
    mobilePoster: "/media/msrc2026/poster-mobile-v1.jpg",
  },
  finalLogo: brandLogo.onPurple,
  sponsors: homepageSponsors,
  gallery: [],
} as const;

type Pathway = { title: string; description: string; category: string; href: string };
type ProgramRow = { title: string; description: string; format: string };
type HomepageCopy = {
  kicker: string; title: readonly [string, string]; lead: string; explore: string;
  programLink: string; institution: string; city: string;
  aboutEyebrow: string; aboutTitle: string; aboutBody: string; aboutLink: string;
  participationLabel: string; participationStatus: string;
  pathwaysEyebrow: string; pathwaysTitle: string; pathwaysBody: string; closed: string;
  pathways: readonly Pathway[]; programEyebrow: string; programTitle: string;
  programBody: string; programRows: readonly ProgramRow[];
  legacyEyebrow: string; legacyTitle: string; legacyBody: string;
  legacyArtLabel: string; endingTitle: string; backToTop: string;
  dateLabel: string; venueLabel: string; pending: string; editionLabel: string;
};

/** Concise bilingual public copy; no session or eligibility claims. */
export const homepageCopy: Record<Locale, HomepageCopy> = {
  en: {
    kicker: "The 5th Medical Students Research Conference",
    title: ["Where curiosity", "becomes discovery."],
    lead: "Medical students. Shared ideas. New discoveries.",
    explore: "Explore the conference", programLink: "The experience",
    institution: "King Abdulaziz University", city: "Jeddah, Saudi Arabia",
    aboutEyebrow: "1 / The conference", aboutTitle: "Research\nconnects us.",
    aboutBody: "Meet a community of medical students exploring ideas, sharing research and learning together.",
    aboutLink: "Discover MSRC", participationLabel: "Participation", participationStatus: "Not open yet",
    pathwaysEyebrow: "2 / Find your path", pathwaysTitle: "Choose your\npath.",
    pathwaysBody: "Research. Innovation. Communication. Hands-on learning.", closed: "Not open yet",
    pathways: [
      { category: "Attend", title: "Be part of the conversation", description: "Meet the people asking the next questions in medicine.", href: "/registration" },
      { category: "Research competition", title: "Share your research", description: "Present completed research and discuss your scientific findings.", href: "/abstracts" },
      { category: "Workshops", title: "Learn by doing", description: "Build practical skills through hands-on learning.", href: "/workshops" },
      { category: sparkMark, title: "Build on an idea", description: "Turn research into practice, or advance the way medical students do research.", href: "/hackathon" },
    ],
    programEyebrow: "3 / The experience", programTitle: "Ideas take\nthe stage.",
    programBody: "Research presentations, scientific conversations, and practical learning. The full schedule will follow when confirmed.",
    programRows: [
      { format: "Present", title: "Research presentations", description: "Student questions and scientific findings from completed research." },
      { format: "Discuss", title: "Scientific exchange", description: "Different perspectives on evidence and practice." },
      { format: "Practice", title: "Practical learning", description: "Focused skills, explored together." },
    ],
    legacyEyebrow: "5 / The previous edition", legacyTitle: "Inside\nMSRC 2026.",
    legacyBody: "From MSRC2026 to our fifth edition in 2027. New questions. A shared curiosity.",
    legacyArtLabel: "The next chapter", endingTitle: "See you in Jeddah.",
    backToTop: "Back to the beginning", dateLabel: "Conference dates", venueLabel: "Conference venue", pending: "To be announced", editionLabel: "Fifth edition / 2027",
  },
  ar: {
    kicker: "المؤتمر الخامس لأبحاث طلاب الطب",
    title: ["حيث يتحوّل الفضول", "إلى اكتشاف."],
    lead: "طلاب طب. أفكار نتشاركها. واكتشافات جديدة.",
    explore: "اكتشف المؤتمر", programLink: "تجربة المؤتمر",
    institution: "جامعة الملك عبدالعزيز", city: "جدة، المملكة العربية السعودية",
    aboutEyebrow: "١ / عن المؤتمر", aboutTitle: "البحث\nيجمعنا.",
    aboutBody: "مجتمع من طلاب الطب يجمعنا لاستكشاف الأفكار، ومشاركة الأبحاث، والتعلّم معًا.",
    aboutLink: "تعرّف إلى المؤتمر", participationLabel: "المشاركة", participationStatus: "لم تُفتح بعد",
    pathwaysEyebrow: "٢ / اختر مسارك", pathwaysTitle: "اختر\nمسارك.",
    pathwaysBody: "بحث. ابتكار. تواصل. وتعلّم بالممارسة.", closed: "لم يُفتح بعد",
    pathways: [
      { category: "الحضور", title: "كن جزءًا من الحوار", description: "التقِ بمن يطرحون أسئلة الطب القادمة.", href: "/registration" },
      { category: "مسابقة الأبحاث", title: "شارك بحثك", description: "اعرض بحثًا مكتملًا وناقش نتائجك العلمية.", href: "/abstracts" },
      { category: "ورش العمل", title: "تعلّم بالممارسة", description: "طوّر مهاراتك العملية بالتعلّم التطبيقي.", href: "/workshops" },
      { category: sparkMark, title: "ابنِ على فكرتك", description: "حوّل البحث إلى تطبيق، أو طوّر طريقة إجراء طلاب الطب لأبحاثهم.", href: "/hackathon" },
    ],
    programEyebrow: "٣ / تجربة المؤتمر", programTitle: "أفكار\nعلى المنصّة.",
    programBody: "عروض أبحاث، وحوارات علمية، وتعلّم عملي. سنعلن الجدول الكامل بعد تأكيده.",
    programRows: [
      { format: "عرض", title: "عروض الأبحاث", description: "أسئلة طلابية ونتائج علمية من أبحاث مكتملة." },
      { format: "نقاش", title: "تبادل المعرفة العلمية", description: "وجهات نظر مختلفة حول الأدلة والممارسة." },
      { format: "تطبيق", title: "تعلّم عملي", description: "مهارات نكتشفها ونطوّرها معًا." },
    ],
    legacyEyebrow: "٥ / النسخة السابقة", legacyTitle: "لحظات من\nنسخة ٢٠٢٦.",
    legacyBody: "من نسخة ٢٠٢٦ إلى نسختنا الخامسة في ٢٠٢٧. أسئلة جديدة، وفضول يجمعنا.",
    legacyArtLabel: "الفصل القادم", endingTitle: "نلتقي في جدة.",
    backToTop: "العودة إلى الأعلى", dateLabel: "موعد المؤتمر", venueLabel: "مقر المؤتمر", pending: "سيُعلن لاحقًا", editionLabel: "النسخة الخامسة / ٢٠٢٧",
  },
};
