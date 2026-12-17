const scanMarkers = {
  clean: "MSRC_SYNTHETIC_SCAN_CLEAN",
  blocked: "MSRC_SYNTHETIC_SCAN_BLOCKED",
  failure: "MSRC_SYNTHETIC_SCAN_FAILURE",
  transferFailure: "MSRC_SYNTHETIC_TRANSFER_FAILURE",
};

export function syntheticMaterialPdf(name: string, verdict: keyof typeof scanMarkers = "clean") {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << >> >>",
  ];
  let contents = `%PDF-1.4\n% ${scanMarkers[verdict]}\n% ${name.replace(/[^a-z0-9_.-]/gi, "_")}\n`;
  const offsets = ["0000000000 65535 f \n"];
  for (const [index, object] of objects.entries()) {
    offsets.push(`${String(contents.length).padStart(10, "0")} 00000 n \n`);
    contents += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xref = contents.length;
  contents += `xref\n0 ${offsets.length}\n${offsets.join("")}trailer\n<< /Root 1 0 R /Size ${offsets.length} >>\nstartxref\n${xref}\n%%EOF\n`;
  return { name, mimeType: "application/pdf", buffer: Buffer.from(contents, "ascii") };
}
