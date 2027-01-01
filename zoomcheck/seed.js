// Runs in the page of the app: three notes, a chat, and a person who did the setup.
(async () => {
  const now = Date.now(), B = (type, text, more = {}) => ({ id: crypto.randomUUID(), type, text, ...more });
  const blocks = [B("heading1", "Cell Respiration"), B("paragraph", "Cells turn sugar into energy. This happens in three steps: glycolysis, the citric acid cycle and the electron transport chain.")];
  for (let i = 1; i <= 8; i++) blocks.push(B("heading2", `Part ${i}: how the cell keeps the energy`), B("paragraph", "Glucose goes through ten reactions in the cytosol. The cell gets two ATP and two NADH from each molecule. The next step takes place in the mitochondrion, where oxygen takes the electrons at the end."), B("bullet", "Glycolysis makes pyruvate"), B("bullet", "The cycle gives NADH and FADH2"), B("callout", "Oxygen is the last electron acceptor.", { emoji: "💡" }));
  blocks.splice(6, 0, B("math", "C_6H_{12}O_6 + 6O_2 \\rightarrow 6CO_2 + 6H_2O"), B("table", "", { rows: [["Step", "Place", "ATP"], ["Glycolysis", "Cytosol", "2"], ["Citric acid cycle", "Matrix", "2"], ["Electron transport", "Inner membrane", "about 28"]] }));
  const note = (id, title, more = {}) => ({ id, title, sourceKind: "text", sourceText: "Cells turn sugar into energy.", blocks, createdAt: now, updatedAt: now, lastOpenedAt: now, ...more });
  const db = await new Promise((ok, no) => { const r = indexedDB.open("nitroai"); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
  const tx = db.transaction(["notes", "chat"], "readwrite");
  tx.objectStore("notes").put(note("n1", "Biology 101: Cell Respiration and the long name of a lecture"));
  tx.objectStore("notes").put(note("n2", "World History, week 4"));
  tx.objectStore("notes").put(note("n3", "Linear Algebra"));
  for (let i = 0; i < 6; i++) tx.objectStore("chat").put({ id: `c${i}`, noteId: "n1", role: i % 2 ? "assistant" : "user", at: now + i, content: i % 2 ? "Oxygen takes the electrons at the end of the chain. Without oxygen the chain stops, and the cell gets only the two ATP of glycolysis." : "Why does the cell need oxygen?" });
  await new Promise((ok, no) => { tx.oncomplete = ok; tx.onerror = () => no(tx.error); });
  db.close();
  localStorage.setItem("nitroai.prefs", JSON.stringify({ mode: "publik", onboarded: true, publikDisclosureAck: 1 }));
  localStorage.setItem("publik-feedback-step", "1");
  return "seeded";
})()
