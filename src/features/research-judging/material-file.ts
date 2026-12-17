export const materialMime = {
  pdf: "application/pdf",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
} as const;
export type MaterialFormat = keyof typeof materialMime;
export const materialMaxBytes = 50_000_000;
export const materialBucket = "msrc-research-final-materials";

export function materialFileInput(name: unknown, mime?: unknown): MaterialFormat | null {
  if (typeof name !== "string" || Array.from(name).length > 180 || !name.trim() || name !== name.trim() || /[/\\\p{Cc}\p{Zl}\p{Zp}]/u.test(name)) return null;
  const extension = /\.([a-z]+)$/i.exec(name)?.[1]?.toLowerCase();
  if (!extension || !Object.hasOwn(materialMime, extension) || name.length <= extension.length + 1) return null;
  const format = extension as MaterialFormat;
  return mime === undefined || mime === "" || mime === materialMime[format] ? format : null;
}
