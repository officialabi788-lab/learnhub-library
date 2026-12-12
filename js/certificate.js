const PDF_LIBRARIES = [
  "https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js",
  "https://cdn.jsdelivr.net/npm/jspdf@2.5.1/dist/jspdf.umd.min.js"
];
let pdfLoader;
function loadJsPdf(){
  if(window.jspdf?.jsPDF)return Promise.resolve(window.jspdf.jsPDF);
  if(pdfLoader)return pdfLoader;
  pdfLoader=new Promise((resolve,reject)=>{
    let index=0;
    const attempt=()=>{
      if(window.jspdf?.jsPDF)return resolve(window.jspdf.jsPDF);
      if(index>=PDF_LIBRARIES.length)return reject(new Error("PDF library could not be loaded."));
      const script=document.createElement("script");
      script.src=PDF_LIBRARIES[index++];script.async=true;script.crossOrigin="anonymous";
      script.onload=()=>window.jspdf?.jsPDF?resolve(window.jspdf.jsPDF):attempt();
      script.onerror=attempt;document.head.appendChild(script);
    };
    attempt();
  });
  return pdfLoader;
}
function safeFileName(value){return String(value||"LearnHub-Certificate").normalize("NFKD").replace(/[^a-zA-Z0-9_-]+/g,"-").replace(/^-|-$/g,"").slice(0,80)||"LearnHub-Certificate";}
function printCertificate(record){
  const popup=window.open("","_blank","noopener,noreferrer,width=1000,height=760");
  if(!popup)throw new Error("Allow pop-ups to print your certificate, then try again.");
  const esc=value=>String(value??"").replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
  popup.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>LearnHub Certificate</title><style>
    @page{size:A4 landscape;margin:12mm}*{box-sizing:border-box}body{margin:0;background:#f5f7fc;font-family:Arial,sans-serif;color:#17264a}.paper{height:180mm;border:3px double #4568e8;outline:1px solid #c8a66a;outline-offset:-10px;padding:24mm 18mm;text-align:center;background:#fff}.brand{color:#4568e8;font-weight:bold;letter-spacing:4px}.kicker{margin:16mm 0 3mm;color:#7b8ac1;letter-spacing:5px;font-size:11px}.paper h1{font-size:38px;letter-spacing:3px;margin:0 0 12mm}.muted{color:#778198}.student{font-family:Georgia,serif;font-size:34px;color:#4568e8;margin:5mm 0;border-bottom:1px solid #c8a66a;padding-bottom:5mm}.course{font-size:24px;margin:5mm auto;max-width:80%}.meta{display:flex;justify-content:space-between;margin-top:22mm;color:#66718a;font-size:10px;letter-spacing:1px}
    @media print{body{background:#fff}.paper{height:180mm;break-inside:avoid}}
  </style></head><body><main class="paper"><div class="brand">✦ LEARNHUB</div><div class="kicker">CERTIFICATE OF COMPLETION</div><h1>Certificate</h1><p class="muted">This certificate is proudly presented to</p><div class="student">${esc(record.studentName)}</div><p class="muted">for successfully completing</p><h2 class="course">${esc(record.title)}</h2><div class="meta"><span>COMPLETED ${new Date(record.completedAt).toLocaleDateString()}</span><span>${esc(record.certificateId)}</span></div></main><script>window.onload=()=>setTimeout(()=>window.print(),300)<\/script></body></html>`);
  popup.document.close();
}
export async function downloadCertificatePdf(record){
  if(!record?.certificateId||!record?.title)throw new Error("Certificate details are incomplete.");
  let jsPDF;
  try{jsPDF=await loadJsPdf();}catch(error){printCertificate(record);return {method:"print",record};}
  const pdf=new jsPDF({orientation:"landscape",unit:"mm",format:"a4"});
  const width=pdf.internal.pageSize.getWidth(),height=pdf.internal.pageSize.getHeight();
  pdf.setFillColor(249,250,254);pdf.rect(0,0,width,height,"F");
  pdf.setDrawColor(69,104,232);pdf.setLineWidth(1.2);pdf.rect(9,9,width-18,height-18);
  pdf.setDrawColor(202,166,106);pdf.setLineWidth(.45);pdf.rect(13,13,width-26,height-26);
  pdf.setTextColor(69,104,232);pdf.setFont("helvetica","bold");pdf.setFontSize(12);pdf.text("LEARNHUB  •  LEARN  •  READ  •  GROW",width/2,29,{align:"center"});
  pdf.setTextColor(27,39,65);pdf.setFontSize(29);pdf.text("CERTIFICATE",width/2,54,{align:"center"});
  pdf.setFont("helvetica","normal");pdf.setFontSize(11);pdf.setTextColor(112,122,143);pdf.text("OF COMPLETION",width/2,63,{align:"center"});
  pdf.setFontSize(13);pdf.text("This certificate is proudly presented to",width/2,83,{align:"center"});
  pdf.setFont("times","italic");pdf.setFontSize(26);pdf.setTextColor(69,104,232);pdf.text(pdf.splitTextToSize(String(record.studentName||"Guest learner"),width-55),width/2,101,{align:"center"});
  pdf.setDrawColor(202,166,106);pdf.line(55,108,width-55,108);
  pdf.setFont("helvetica","normal");pdf.setFontSize(12);pdf.setTextColor(90,99,117);pdf.text("for successfully completing",width/2,120,{align:"center"});
  pdf.setFont("helvetica","bold");pdf.setFontSize(18);pdf.setTextColor(27,39,65);pdf.text(pdf.splitTextToSize(String(record.title),width-65),width/2,136,{align:"center"});
  pdf.setFont("helvetica","normal");pdf.setFontSize(9);pdf.setTextColor(100,110,130);
  pdf.text("Completion date: "+new Date(record.completedAt).toLocaleDateString(),25,height-27);
  pdf.text("Certificate ID: "+record.certificateId,width-25,height-27,{align:"right"});
  pdf.text("LearnHub • Keep learning",width/2,height-18,{align:"center"});
  pdf.save(safeFileName("LearnHub-Certificate-"+record.certificateId)+".pdf");
  return {method:"jspdf",record};
}
