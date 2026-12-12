export async function issueCertificate({ app, user, studentName, item }) {
  if (!app || !user || !item?.id || !item?.title) throw new Error("Sign in and complete a learning resource first.");
  const [{ jsPDF }, { getFirestore, doc, setDoc }] = await Promise.all([
    import("https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.es.min.js"),
    import("https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js")
  ]);
  const db = getFirestore(app);
  const certificateId = "LH-" + crypto.randomUUID().toUpperCase();
  const completedAt = new Date();
  const record = {
    certificateId, uid: user.uid, itemId: String(item.id),
    studentName: String(studentName || user.displayName || user.email || "Learner").slice(0,120),
    title: String(item.title).slice(0,240), category: String(item.category || "Learning"),
    type: item.type, completedAt: completedAt.toISOString(), issuer: "LearnHub"
  };
  await setDoc(doc(db, "certificates", certificateId), record);
  const pdf = new jsPDF({ orientation:"landscape", unit:"mm", format:"a4" });
  const w=pdf.internal.pageSize.getWidth(), h=pdf.internal.pageSize.getHeight();
  pdf.setFillColor(248,249,253);pdf.rect(0,0,w,h,"F");
  pdf.setDrawColor(48,73,155);pdf.setLineWidth(1.2);pdf.rect(9,9,w-18,h-18);
  pdf.setDrawColor(205,169,98);pdf.setLineWidth(.45);pdf.rect(13,13,w-26,h-26);
  pdf.setTextColor(48,73,155);pdf.setFont("helvetica","bold");pdf.setFontSize(12);pdf.text("LEARNHUB  •  LEARN  •  READ  •  GROW",w/2,29,{align:"center"});
  pdf.setTextColor(27,39,65);pdf.setFontSize(29);pdf.text("CERTIFICATE",w/2,55,{align:"center"});
  pdf.setFont("helvetica","normal");pdf.setFontSize(11);pdf.setTextColor(104,113,132);pdf.text("OF COMPLETION",w/2,64,{align:"center"});
  pdf.setFontSize(13);pdf.text("This certificate is proudly presented to",w/2,84,{align:"center"});
  pdf.setFont("times","italic");pdf.setFontSize(26);pdf.setTextColor(48,73,155);pdf.text(record.studentName,w/2,101,{align:"center",maxWidth:w-50});
  pdf.setDrawColor(205,169,98);pdf.line(55,107,w-55,107);
  pdf.setFont("helvetica","normal");pdf.setFontSize(12);pdf.setTextColor(90,99,117);pdf.text("for successfully completing",w/2,120,{align:"center"});
  pdf.setFont("helvetica","bold");pdf.setFontSize(18);pdf.setTextColor(27,39,65);
  const titleLines=pdf.splitTextToSize(record.title,w-65);pdf.text(titleLines,w/2,135,{align:"center"});
  pdf.setFont("helvetica","normal");pdf.setFontSize(9);pdf.setTextColor(100,110,130);
  pdf.text("Completion date: "+completedAt.toLocaleDateString(),25,h-27);
  pdf.text("Verification ID: "+certificateId,w-25,h-27,{align:"right"});
  pdf.text("Verify online: "+location.origin+location.pathname+"?verify="+certificateId,w/2,h-18,{align:"center"});
  pdf.save("LearnHub-Certificate-"+certificateId+".pdf");
  return record;
}