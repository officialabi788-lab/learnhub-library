import { jsPDF } from "https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.es.min.js";

export async function downloadCertificatePdf(record) {
  if (!record?.certificateId || !record?.studentName || !record?.title) {
    throw new Error("The certificate record is incomplete.");
  }
  const pdf = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
  const width = pdf.internal.pageSize.getWidth();
  const height = pdf.internal.pageSize.getHeight();
  pdf.setFillColor(247, 249, 255);
  pdf.rect(0, 0, width, height, "F");
  pdf.setDrawColor(39, 67, 145); pdf.setLineWidth(1.4); pdf.rect(9, 9, width - 18, height - 18);
  pdf.setDrawColor(190, 157, 83); pdf.setLineWidth(.5); pdf.rect(13, 13, width - 26, height - 26);
  pdf.setTextColor(39, 67, 145); pdf.setFont("helvetica", "bold"); pdf.setFontSize(13);
  pdf.text("LEARNHUB • LEARN • READ • GROW", width / 2, 30, { align: "center" });
  pdf.setTextColor(27, 39, 65); pdf.setFontSize(30); pdf.text("CERTIFICATE", width / 2, 58, { align: "center" });
  pdf.setFontSize(12); pdf.setFont("helvetica", "normal"); pdf.setTextColor(100, 110, 130);
  pdf.text("OF ACHIEVEMENT", width / 2, 68, { align: "center" });
  pdf.setFontSize(14); pdf.text("This certificate is proudly presented to", width / 2, 91, { align: "center" });
  pdf.setFont("times", "italic"); pdf.setFontSize(28); pdf.setTextColor(39, 67, 145);
  pdf.text(record.studentName, width / 2, 108, { align: "center", maxWidth: width - 50 });
  pdf.setDrawColor(190, 157, 83); pdf.line(55, 113, width - 55, 113);
  pdf.setFont("helvetica", "normal"); pdf.setFontSize(13); pdf.setTextColor(80, 90, 110);
  pdf.text("for successfully completing", width / 2, 128, { align: "center" });
  pdf.setFont("helvetica", "bold"); pdf.setFontSize(19); pdf.setTextColor(27, 39, 65);
  pdf.text(pdf.splitTextToSize(record.title, width - 70), width / 2, 143, { align: "center" });
  pdf.setFont("helvetica", "normal"); pdf.setFontSize(10); pdf.setTextColor(100, 110, 130);
  pdf.text("Completion date: " + new Date(record.completedAt).toLocaleDateString(), 25, height - 29);
  pdf.text("Final score: " + record.score + "%", width / 2, height - 29, { align: "center" });
  pdf.text("Verification ID: " + record.certificateId, width - 25, height - 29, { align: "right" });
  pdf.setFontSize(8);
  pdf.text("Verify online: " + (record.verificationUrl || location.href), width / 2, height - 18, { align: "center" });
  pdf.save("LearnHub-Certificate-" + record.certificateId + ".pdf");
}
