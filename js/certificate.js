import { jsPDF } from "https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.es.min.js";
import { doc, getFirestore, setDoc } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";

export async function issueCertificate({ app, user, studentName, item }) {
  if (!app || !user || !item?.id || !item?.title) throw new Error("Sign in and complete a learning resource first.");
  const db = getFirestore(app);
  const certificateId = "LH-" + crypto.randomUUID().toUpperCase();
  const completedAt = new Date();
  const record = {
    certificateId, uid: user.uid, studentName: studentName || user.displayName || user.email,
    title: item.title, category: item.category || "Learning", type: item.type,
    completedAt: completedAt.toISOString(), issuer: "LearnHub"
  };
  await setDoc(doc(db, "certificates", certificateId), record);
  const pdf = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
  const w = pdf.internal.pageSize.getWidth(), h = pdf.internal.pageSize.getHeight();
  pdf.setFillColor(247, 249, 255); pdf.rect(0, 0, w, h, "F");
  pdf.setDrawColor(39, 67, 145); pdf.setLineWidth(1.4); pdf.rect(9, 9, w - 18, h - 18);
  pdf.setDrawColor(190, 157, 83); pdf.setLineWidth(.5); pdf.rect(13, 13, w - 26, h - 26);
  pdf.setTextColor(39, 67, 145); pdf.setFont("helvetica", "bold"); pdf.setFontSize(13);
  pdf.text("LEARNHUB • LEARN • READ • GROW", w / 2, 30, { align: "center" });
  pdf.setTextColor(27, 39, 65); pdf.setFontSize(30); pdf.text("CERTIFICATE", w / 2, 58, { align: "center" });
  pdf.setFontSize(12); pdf.setFont("helvetica", "normal"); pdf.setTextColor(100, 110, 130);
  pdf.text("OF COMPLETION", w / 2, 68, { align: "center" });
  pdf.setFontSize(14); pdf.text("This certificate is proudly presented to", w / 2, 91, { align: "center" });
  pdf.setFont("times", "italic"); pdf.setFontSize(28); pdf.setTextColor(39, 67, 145);
  pdf.text(record.studentName, w / 2, 108, { align: "center", maxWidth: w - 50 });
  pdf.setDrawColor(190, 157, 83); pdf.line(55, 113, w - 55, 113);
  pdf.setFont("helvetica", "normal"); pdf.setFontSize(13); pdf.setTextColor(80, 90, 110);
  pdf.text("for successfully completing", w / 2, 128, { align: "center" });
  pdf.setFont("helvetica", "bold"); pdf.setFontSize(19); pdf.setTextColor(27, 39, 65);
  const titleLines = pdf.splitTextToSize(item.title, w - 70);
  pdf.text(titleLines, w / 2, 143, { align: "center" });
  pdf.setFont("helvetica", "normal"); pdf.setFontSize(10); pdf.setTextColor(100, 110, 130);
  pdf.text("Completion date: " + completedAt.toLocaleDateString(), 25, h - 29);
  pdf.text("Verification ID: " + certificateId, w - 25, h - 29, { align: "right" });
  pdf.setFontSize(9); pdf.text("Verify at: " + location.origin + location.pathname + "?verify=" + certificateId, w / 2, h - 19, { align: "center" });
  pdf.save("LearnHub-Certificate-" + certificateId + ".pdf");
  return record;
}
