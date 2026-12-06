import {
  PLAN_DEFS, planValueNow, projectMaturity, esc, fmt, fmtDate, fmtDateTime,
  AVATAR_COLORS, ANIMALS, colorFor, avatarColorOf, avatarGlyphOf, computeAppTheme, DEFAULT_THEME_COLOR,
} from "./finance.js";
import { OfflineError } from "./data.js";

export function start({ data, config }) {
  const root = document.getElementById("app");

  if (!data) {
    root.innerHTML = `<div class="empty"><span class="mark">⚠️</span>
      <h2 class="disp">חסרה הגדרת חיבור</h2>
      <p>צריך למלא את <code>supabaseUrl</code> ו-<code>supabaseAnonKey</code> בקובץ config.js (ראו README).</p></div>`;
    return;
  }

  // ---------- state ----------
  let me = null; // {id}
  let members = [];
  let kids = {}, kidOrder = [], selectedKidId = null;
  let txList = [], savList = [];
  let unsubKids = null, unsubDetail = null;

  const elBanner = document.getElementById("bannerSlot");
  const elFamilyTotal = document.getElementById("familyTotal");
  const elFamilyTotalVal = document.getElementById("familyTotalVal");
  const elKidStrip = document.getElementById("kidStrip");
  const elMain = document.getElementById("main");
  const elTopbar = document.getElementById("topbarRight");
  const scrim = document.getElementById("scrim");
  const sheetEl = document.getElementById("sheet");

  function showBanner(kind, html) { elBanner.innerHTML = `<div class="banner ${kind}">${html}</div>`; }
  function clearBanner() { elBanner.innerHTML = ""; }
  function closeSheet() { scrim.hidden = true; sheetEl.innerHTML = ""; }
  function openSheet(html) { sheetEl.innerHTML = html; scrim.hidden = false; }
  scrim.addEventListener("click", (e) => { if (e.target === scrim) closeSheet(); });

  function applyAppTheme(hex) {
    const t = computeAppTheme(hex);
    const app = document.getElementById("app");
    app.style.setProperty("--primary", t.primary);
    app.style.setProperty("--primary-dark", t.primaryDark);
    app.style.setProperty("--primary-tint", t.primaryTint);
    app.style.setProperty("--hero-ink", t.heroInk);
    app.style.setProperty("--hero-ink-soft", t.heroInkSoft);
  }

  // ================= AUTH SCREENS =================
  async function renderAuthGate() {
    root.hidden = false;
    document.getElementById("authGate").hidden = false;
    document.getElementById("shell").hidden = true;
    let hasAdmin = true;
    try { hasAdmin = await data.hasAnyMember(); }
    catch (e) { renderAuthError(e); return; }
    if (hasAdmin) renderLoginForm(); else renderBootstrapForm();
  }

  function authCardHtml(title, note, fields, submitLabel) {
    return `
      <div class="auth-card">
        <div class="auth-mark">🐷</div>
        <h2 class="disp">${title}</h2>
        ${note ? `<p class="auth-note">${note}</p>` : ""}
        ${fields}
        <div class="sheet-err" id="authErr"></div>
        <button class="btn solid" id="authSubmit" style="width:100%">${submitLabel}</button>
      </div>`;
  }

  function renderBootstrapForm() {
    document.getElementById("authGate").innerHTML = authCardHtml(
      "הקמת חשבון ראשון",
      "את/ה ההורה הראשון/ה — בחר/י שם כניסה וסיסמה. אחר כך תוכל/י להוסיף את ההורה השני/ה מתוך האפליקציה.",
      `<div class="fld"><label>השם שלך (מוצג באפליקציה)</label><input id="bDisplay" maxlength="40" placeholder="לדוגמה: אמא"></div>
       <div class="fld"><label>שם כניסה</label><input id="bLogin" maxlength="30" placeholder="לדוגמה: אמא"></div>
       <div class="fld"><label>סיסמה (לפחות 6 תווים)</label><input id="bPass" type="password" placeholder="••••••"></div>`,
      "יצירת החשבון"
    );
    document.getElementById("authSubmit").addEventListener("click", async () => {
      const display = document.getElementById("bDisplay").value.trim();
      const login = document.getElementById("bLogin").value.trim();
      const pass = document.getElementById("bPass").value;
      const err = document.getElementById("authErr");
      if (!display || !login) { err.textContent = "יש למלא שם ושם כניסה"; return; }
      if (pass.length < 6) { err.textContent = "הסיסמה צריכה להיות לפחות 6 תווים"; return; }
      try { await data.bootstrapAdmin(login, display, pass); onSignedIn(); }
      catch (e) { err.textContent = e.message; }
    });
  }

  function renderLoginForm() {
    document.getElementById("authGate").innerHTML = authCardHtml(
      "בנק הקטנים",
      "כניסת הורים",
      `<div class="fld"><label>שם כניסה</label><input id="lLogin" maxlength="30" placeholder="השם שלך"></div>
       <div class="fld"><label>סיסמה</label><input id="lPass" type="password" placeholder="••••••"></div>`,
      "כניסה"
    );
    document.getElementById("authSubmit").addEventListener("click", submitLogin);
    document.getElementById("lPass").addEventListener("keydown", (e) => { if (e.key === "Enter") submitLogin(); });
    async function submitLogin() {
      const login = document.getElementById("lLogin").value.trim();
      const pass = document.getElementById("lPass").value;
      const err = document.getElementById("authErr");
      if (!login || !pass) { err.textContent = "יש למלא שם כניסה וסיסמה"; return; }
      try { await data.signInWithPassword(login, pass); onSignedIn(); }
      catch (e) { err.textContent = e instanceof OfflineError ? e.message : "השם או הסיסמה שגויים"; }
    }
  }

  function renderAuthError(e) {
    document.getElementById("authGate").innerHTML = `<div class="auth-card">
      <div class="auth-mark">⚠️</div><h2 class="disp">לא ניתן להתחבר</h2>
      <p class="auth-note">${esc(e.message || String(e))}</p>
      <button class="btn outline" style="width:100%" onclick="location.reload()">רענון</button></div>`;
  }

  // ================= MAIN APP =================
  async function onSignedIn() {
    me = await data.getUser();
    document.getElementById("authGate").hidden = true;
    document.getElementById("shell").hidden = false;
    data.onSignOut(() => location.reload());
    try { members = await data.loadMembers(); } catch (e) { /* non-fatal */ }
    renderTopbar();
    subscribeKids();
  }

  function renderTopbar() {
    const mine = members.find((m) => m.user_id === me?.id);
    elTopbar.innerHTML = `
      <button class="link-btn" id="exportBackupBtn">⬇ גיבוי</button>
      <button class="viewer-chip" id="parentsBtn">${esc(mine?.display_name || "")} ⚙</button>`;
    document.getElementById("exportBackupBtn").addEventListener("click", exportBackup);
    document.getElementById("parentsBtn").addEventListener("click", openParentsSheet);
  }

  function subscribeKids() {
    if (unsubKids) unsubKids();
    reloadKids();
    unsubKids = data.subscribeKids(() => reloadKids());
  }
  async function reloadKids() {
    try {
      const list = await data.loadKids();
      kids = {}; list.forEach((k) => { kids[k.id] = k; });
      kidOrder = list.map((k) => k.id);
      if (!selectedKidId || !kids[selectedKidId]) selectKid(kidOrder[0] || null, true);
      renderAll();
    } catch (e) { handleLoadError(e); }
  }

  function selectKid(id, skipHistory) {
    if (id === selectedKidId && !skipHistory) return;
    selectedKidId = id;
    if (unsubDetail) { unsubDetail(); unsubDetail = null; }
    txList = []; savList = [];
    if (id) {
      reloadDetail(id);
      unsubDetail = data.subscribeKidDetail(id, () => reloadDetail(id));
    }
    renderAll();
  }
  async function reloadDetail(id) {
    try {
      const [tx, sav] = await Promise.all([data.loadTx(id), data.loadSavings(id)]);
      if (id !== selectedKidId) return;
      txList = tx; savList = sav;
      renderMain();
    } catch (e) { handleLoadError(e); }
  }

  function handleLoadError(e) {
    showBanner("err", e instanceof OfflineError ? esc(e.message) : "שגיאה בטעינת הנתונים: " + esc(e.message || String(e)));
  }

  // ---------- mutations ----------
  // Every mutation re-reads afterward rather than relying solely on the realtime subscription:
  // realtime covers the OTHER parent's changes live, but a write should never wait on its own echo.
  async function addKid(name, startBalance, color, animal) {
    name = (name || "").trim(); if (!name) return;
    const bal = Math.max(0, Number(startBalance) || 0);
    color = color || colorFor(kidOrder.length);
    animal = animal || ANIMALS[kidOrder.length % ANIMALS.length];
    const kid = await data.addKid({ name, color, animal, checking: bal });
    if (bal > 0) await data.addTx({ kid_id: kid.id, type: "deposit", amount: bal, delta: bal, note: "יתרת פתיחה", balance_after: bal });
    await reloadKids();
    selectKid(kid.id, true);
  }
  async function updateKid(kidId, patch) { await data.updateKid(kidId, patch); await reloadKids(); }
  async function deleteKid(kidId) {
    if (selectedKidId === kidId) selectedKidId = null;
    await data.deleteKid(kidId);
    await reloadKids();
  }
  async function doTx(kidId, type, amount, note) {
    amount = Number(amount);
    if (!(amount > 0)) throw { code: "invalid" };
    const delta = type === "deposit" ? amount : -amount;
    const newBal = await data.adjustChecking(kidId, delta, delta >= 0);
    await data.addTx({ kid_id: kidId, type, amount, delta, note: note || "", balance_after: newBal });
    await Promise.all([reloadKids(), reloadDetail(kidId)]);
  }
  async function openSavings(kidId, planType, amount) {
    amount = Number(amount);
    const def = PLAN_DEFS[planType];
    if (!(amount > 0)) throw { code: "invalid" };
    const newBal = await data.adjustChecking(kidId, -amount, false);
    const plan = await data.addSavingsPlan({ kid_id: kidId, plan_type: planType, principal: amount, rate_annual: def.rate, term_days: def.termDays, status: "active" });
    await data.addTx({ kid_id: kidId, plan_id: plan.id, type: "open_savings", amount, delta: -amount, note: "פתיחת " + def.label, balance_after: newBal });
    await Promise.all([reloadKids(), reloadDetail(kidId)]);
  }
  // "Opened by mistake": unlike closeSavings, this erases the plan and its opening transaction
  // entirely (no trace, no interest) rather than recording a close/early-withdrawal event.
  async function deletePlanMistake(kidId, plan) {
    await data.adjustChecking(kidId, plan.principal, true);
    await data.deleteSavingsPlan(plan.id);
    await Promise.all([reloadKids(), reloadDetail(kidId)]);
  }
  async function closeSavings(kidId, plan, early) {
    const def = PLAN_DEFS[plan.plan_type];
    const pv = planValueNow(plan);
    const payout = early ? plan.principal : pv.value;
    const note = def.label + (early ? " — פדיון מוקדם (ללא ריבית)" : " — נפרע עם ריבית");
    const newBal = await data.adjustChecking(kidId, payout, true);
    await data.closeSavingsPlan(plan.id, { status: early ? "broken" : "closed", closed_ts: new Date().toISOString(), payout });
    await data.addTx({ kid_id: kidId, type: early ? "early_close" : "close_savings", amount: payout, delta: payout, note, balance_after: newBal });
    await Promise.all([reloadKids(), reloadDetail(kidId)]);
  }

  // ---------- rendering ----------
  function renderKidStrip() {
    let html = "";
    kidOrder.forEach((id) => {
      const k = kids[id]; const active = id === selectedKidId;
      html += `<button class="kid-chip${active ? " active" : ""}" data-select="${id}">
        <span class="avatar" style="background:${avatarColorOf(k)}">${esc(avatarGlyphOf(k))}</span>
        <span class="nm">${esc(k.name)}</span></button>`;
    });
    html += `<button class="kid-chip add-kid-chip" id="addKidBtn"><span class="avatar">+</span><span class="nm">הוספת ילד/ה</span></button>`;
    elKidStrip.innerHTML = html;
    elKidStrip.querySelectorAll("[data-select]").forEach((b) => b.addEventListener("click", () => selectKid(b.getAttribute("data-select"))));
    document.getElementById("addKidBtn").addEventListener("click", openAddKidSheet);
  }

  function renderFamilyTotal() {
    if (kidOrder.length < 2) { elFamilyTotal.hidden = true; return; }
    const total = kidOrder.reduce((s, id) => s + (kids[id].checking || 0), 0);
    elFamilyTotal.hidden = false;
    elFamilyTotalVal.textContent = fmt(total);
  }

  function activeSavingsFor(planType) {
    return savList.filter((s) => s.plan_type === planType && s.status === "active").sort((a, b) => new Date(a.start_ts) - new Date(b.start_ts));
  }

  function savingsSummaryText() {
    const all = [...activeSavingsFor("annual"), ...activeSavingsFor("monthly")];
    if (!all.length) return "אין פיקדון פעיל כרגע";
    const total = all.reduce((s, p) => s + planValueNow(p).value, 0);
    const countText = all.length === 1 ? "פיקדון פעיל אחד" : `${all.length} פיקדונות פעילים`;
    return `${countText} · ${fmt(total)}`;
  }

  function planItemHtml(plan) {
    const pv = planValueNow(plan);
    return `<div class="plan-item">
      <div class="pi-top"><span class="value num">${fmt(pv.value)}</span><span class="interest-line">+${fmt(pv.interest)} ריבית</span></div>
      <div class="progress-wrap"><div class="progress-bar" style="width:${(pv.progress * 100).toFixed(1)}%"></div></div>
      <div class="meta-line"><span>קרן: ${fmt(plan.principal)} · נפתח ${fmtDate(plan.start_ts)}</span><span>${pv.matured ? "הגיע לפדיון" : pv.daysLeft + " ימים נותרו"}</span></div>
      ${pv.matured
        ? `<button class="btn solid cta" data-close-plan="${plan.id}" data-early="0">העברה לעובר ושב</button>`
        : `<button class="btn danger-outline cta" data-close-plan="${plan.id}" data-early="1">פדיון מוקדם</button>`}
      <button type="button" class="danger-link" data-delete-plan="${plan.id}" style="align-self:center">נפתח בטעות? מחיקה</button>
      </div>`;
  }

  function planTypeSectionHtml(planType) {
    const def = PLAN_DEFS[planType];
    const list = activeSavingsFor(planType);
    const itemsHtml = list.length ? list.map(planItemHtml).join("") : `<div class="plan-items-empty">אין כרגע פיקדון פעיל מסוג זה</div>`;
    return `<div class="plan-type">
      <div class="plan-type-head"><span class="ptitle">${esc(def.label)}</span>
        <span class="prate"><b>${(def.rate * 100).toFixed(0)}%</b> לשנה · נעילה ל${def.short}</span></div>
      <div class="plan-items">${itemsHtml}</div>
      <button class="btn outline plan-add-btn" data-open-plan="${planType}">+ פתיחת ${esc(def.label)} חדש</button>
      </div>`;
  }

  function txRowHtml(t) {
    const isOut = t.delta < 0;
    const cls = (t.type === "open_savings" || t.type === "close_savings" || t.type === "early_close") ? "sav" : (isOut ? "out" : "in");
    const noteText = t.note ? esc(t.note) : (t.type === "deposit" ? "הפקדה" : t.type === "withdraw" ? "משיכה" : "");
    return `<div class="tx-row">
      <span class="tx-icon ${cls}">${isOut ? "−" : "+"}</span>
      <span class="tx-body"><div class="tx-note">${noteText}</div><div class="tx-date">${fmtDateTime(t.created_at)}</div></span>
      <span class="tx-amt num ${t.delta < 0 ? "neg" : "pos"}">${t.delta < 0 ? "-" : "+"}${fmt(Math.abs(t.delta)).replace("₪", "")}</span>
      </div>`;
  }

  function renderMain() {
    if (!kidOrder.length) {
      applyAppTheme(DEFAULT_THEME_COLOR);
      elMain.innerHTML = `<div class="empty"><span class="mark">🐽</span>
        <h2 class="disp">ברוכים הבאים לבנק הקטנים</h2>
        <p>כאן אפשר לנהל את הכסף של הילדים, להפקיד ולמשוך, ולפתוח תוכניות חיסכון שמלמדות אותם על ריבית וסבלנות.</p>
        <button class="btn solid" id="emptyAddKid" style="padding:13px 22px;">הוספת ילד/ה ראשונ/ה</button></div>`;
      document.getElementById("emptyAddKid")?.addEventListener("click", openAddKidSheet);
      return;
    }
    const k = kids[selectedKidId];
    if (!k) { elMain.innerHTML = ""; return; }
    applyAppTheme(avatarColorOf(k));
    elMain.innerHTML = `
      <div class="hero">
        <div class="top"><span class="avatar-lg">${esc(avatarGlyphOf(k))}</span>
          <div class="top-info"><div class="nm">${esc(k.name)}</div><div class="label">יתרה בעובר ושב</div></div>
          <button class="edit-btn" id="btnEditKid" title="עריכת פרטים">✏️</button></div>
        <div class="bal num">${fmt(k.checking || 0)}</div></div>
      <div class="actions-row">
        <button class="btn solid" id="btnDeposit">+ הוספת כסף</button>
        <button class="btn outline" id="btnWithdraw">− משיכה</button></div>
      <button class="savings-entry" id="btnSavings">
        <span class="se-chev">‹</span>
        <span class="se-text"><span class="se-title">תוכניות חיסכון</span><span class="se-sub">${esc(savingsSummaryText())}</span></span>
      </button>
      <section><div class="shead"><h3 class="disp">תנועות אחרונות</h3></div>
        <div class="tx-list">${txList.length ? txList.map(txRowHtml).join("") : `<div class="tx-empty">אין עדיין תנועות ל${esc(k.name)}</div>`}</div>
      </section>`;
    document.getElementById("btnDeposit").addEventListener("click", () => openTxSheet("deposit"));
    document.getElementById("btnWithdraw").addEventListener("click", () => openTxSheet("withdraw"));
    document.getElementById("btnEditKid").addEventListener("click", () => openEditKidSheet(selectedKidId));
    document.getElementById("btnSavings").addEventListener("click", openSavingsSheet);
  }

  function wirePlanButtons(container) {
    container.querySelectorAll("[data-open-plan]").forEach((b) => b.addEventListener("click", () => openPlanSheet(b.getAttribute("data-open-plan"))));
    container.querySelectorAll("[data-close-plan]").forEach((b) => b.addEventListener("click", () => {
      const plan = savList.find((s) => s.id === b.getAttribute("data-close-plan"));
      if (plan) openClosePlanSheet(plan, b.getAttribute("data-early") === "1");
    }));
    container.querySelectorAll("[data-delete-plan]").forEach((b) => b.addEventListener("click", () => {
      const plan = savList.find((s) => s.id === b.getAttribute("data-delete-plan"));
      if (plan) openDeletePlanSheet(plan);
    }));
  }

  function openDeletePlanSheet(plan) {
    const def = PLAN_DEFS[plan.plan_type];
    openSheet(`<div class="grabber"></div><h3 class="disp">מחיקת ${esc(def.label)}</h3>
      <div class="sheet-note">הפיקדון יימחק לגמרי, כאילו מעולם לא נפתח — בלי רישום בתנועות. הקרן (${fmt(plan.principal)}) תוחזר לעובר ושב, בלי ריבית.</div>
      <div class="sheet-err" id="sheetErr"></div>
      <div class="sheet-actions"><button class="btn outline" id="cancelBtn" style="flex:1">ביטול</button><button class="btn danger-outline" id="saveBtn" style="flex:2">מחיקת הפיקדון</button></div>`);
    document.getElementById("cancelBtn").addEventListener("click", closeSheet);
    const btn = document.getElementById("saveBtn");
    btn.addEventListener("click", async () => {
      if (btn.disabled) return;
      btn.disabled = true;
      try { await deletePlanMistake(selectedKidId, plan); closeSheet(); }
      catch (e) { document.getElementById("sheetErr").textContent = e.message || "משהו לא הצליח"; }
      finally { btn.disabled = false; }
    });
  }

  function openSavingsSheet() {
    const k = kids[selectedKidId];
    openSheet(`<div class="grabber"></div><h3 class="disp">תוכניות חיסכון — ${esc(k.name)}</h3>
      <p class="sheet-note" style="margin:0">כל פיקדון עצמאי — לא קופה משותפת</p>
      ${planTypeSectionHtml("annual")}${planTypeSectionHtml("monthly")}
      <button class="btn outline" id="closeSavingsBtn" style="width:100%">סגירה</button>`);
    document.getElementById("closeSavingsBtn").addEventListener("click", closeSheet);
    wirePlanButtons(sheetEl);
  }

  function renderAll() { renderKidStrip(); renderFamilyTotal(); renderMain(); }

  // ---------- sheets ----------
  function colorAnimalPickerHtml(selColor, selAnimal) {
    const colorsHtml = AVATAR_COLORS.map((c) => `<button type="button" class="color-dot${c === selColor ? " sel" : ""}" style="background:${c}" data-color="${c}"></button>`).join("");
    const animalsHtml = ANIMALS.map((a) => `<button type="button" class="animal-btn${a === selAnimal ? " sel" : ""}" data-animal="${a}">${a}</button>`).join("");
    return `<div class="fld"><label>צבע רקע לחשבון</label><div class="color-row" id="colorRow">${colorsHtml}</div></div>
            <div class="fld"><label>בחירת חיה</label><div class="animal-grid" id="animalGrid">${animalsHtml}</div></div>`;
  }
  function wireColorAnimalPicker() {
    document.querySelectorAll("#colorRow .color-dot").forEach((b) => b.addEventListener("click", () => {
      document.querySelectorAll("#colorRow .color-dot").forEach((x) => x.classList.remove("sel")); b.classList.add("sel");
    }));
    document.querySelectorAll("#animalGrid .animal-btn").forEach((b) => b.addEventListener("click", () => {
      document.querySelectorAll("#animalGrid .animal-btn").forEach((x) => x.classList.remove("sel")); b.classList.add("sel");
    }));
  }
  function pickedColor(fallback) { return document.querySelector("#colorRow .color-dot.sel")?.getAttribute("data-color") || fallback; }
  function pickedAnimal(fallback) { return document.querySelector("#animalGrid .animal-btn.sel")?.getAttribute("data-animal") || fallback; }

  function openAddKidSheet() {
    const defColor = colorFor(kidOrder.length), defAnimal = ANIMALS[kidOrder.length % ANIMALS.length];
    openSheet(`<div class="grabber"></div><h3 class="disp">ילד/ה חדש/ה</h3>
      <div class="fld"><label>שם</label><input id="newKidName" maxlength="24" placeholder="לדוגמה: נועה"></div>
      <div class="fld"><label>יתרת פתיחה (אופציונלי)</label><input id="newKidBal" type="number" min="0" step="0.5" placeholder="0"></div>
      ${colorAnimalPickerHtml(defColor, defAnimal)}
      <div class="sheet-err" id="sheetErr"></div>
      <div class="sheet-actions"><button class="btn outline" id="cancelBtn" style="flex:1">ביטול</button><button class="btn solid" id="saveBtn" style="flex:2">הוספה</button></div>`);
    wireColorAnimalPicker();
    document.getElementById("cancelBtn").addEventListener("click", closeSheet);
    const btn = document.getElementById("saveBtn");
    btn.addEventListener("click", async () => {
      if (btn.disabled) return;
      const name = document.getElementById("newKidName").value.trim();
      const err = document.getElementById("sheetErr");
      if (!name) { err.textContent = "צריך למלא שם"; return; }
      btn.disabled = true;
      try { await addKid(name, document.getElementById("newKidBal").value, pickedColor(defColor), pickedAnimal(defAnimal)); closeSheet(); }
      catch (e) { err.textContent = e.message || "משהו לא הצליח"; }
      finally { btn.disabled = false; }
    });
  }

  function openEditKidSheet(kidId) {
    const k = kids[kidId]; if (!k) return;
    openSheet(`<div class="grabber"></div><h3 class="disp">עריכת פרטי ${esc(k.name)}</h3>
      <div class="fld"><label>שם</label><input id="editKidName" maxlength="24" value="${esc(k.name)}"></div>
      ${colorAnimalPickerHtml(avatarColorOf(k), avatarGlyphOf(k))}
      <div class="sheet-err" id="sheetErr"></div>
      <div class="sheet-actions"><button class="btn outline" id="cancelBtn" style="flex:1">ביטול</button><button class="btn solid" id="saveBtn" style="flex:2">שמירה</button></div>
      <button type="button" class="danger-link" id="askDeleteBtn">מחיקת ילד/ה</button>
      <div id="deleteConfirmSlot"></div>`);
    wireColorAnimalPicker();
    document.getElementById("cancelBtn").addEventListener("click", closeSheet);
    const btn = document.getElementById("saveBtn");
    btn.addEventListener("click", async () => {
      if (btn.disabled) return;
      const name = document.getElementById("editKidName").value.trim();
      const err = document.getElementById("sheetErr");
      if (!name) { err.textContent = "צריך למלא שם"; return; }
      btn.disabled = true;
      try { await updateKid(kidId, { name, color: pickedColor(avatarColorOf(k)), animal: pickedAnimal(avatarGlyphOf(k)) }); closeSheet(); }
      catch (e) { err.textContent = e.message || "משהו לא הצליח"; }
      finally { btn.disabled = false; }
    });
    document.getElementById("askDeleteBtn").addEventListener("click", () => {
      document.getElementById("deleteConfirmSlot").innerHTML = `<div class="confirm-box">
        <span>למחוק את ${esc(k.name)} לצמיתות, כולל כל ההיסטוריה שלו/ה?</span>
        <button type="button" class="btn danger-outline" id="confirmDeleteBtn" style="flex:0 0 auto;padding:7px 12px;">כן, מחיקה</button></div>`;
      const delBtn = document.getElementById("confirmDeleteBtn");
      delBtn.addEventListener("click", async () => {
        if (delBtn.disabled) return;
        delBtn.disabled = true;
        try { await deleteKid(kidId); closeSheet(); }
        finally { delBtn.disabled = false; }
      });
    });
  }

  function openTxSheet(type) {
    const isDep = type === "deposit";
    const quickNotes = isDep ? ["דמי כיס", "מתנה", "פרס", "החזר"] : ["קניה", "צעצוע", "מתנה לחבר/ה"];
    openSheet(`<div class="grabber"></div><h3 class="disp">${isDep ? "הוספת כסף" : "משיכת כסף"} — ${esc(kids[selectedKidId].name)}</h3>
      <div class="fld"><label>סכום</label><input id="txAmt" type="number" min="0" step="0.5" placeholder="0" inputmode="decimal"></div>
      <div class="fld"><label>סיבה (אופציונלי)</label>
        <div class="chip-row" id="noteChips">${quickNotes.map((n) => `<button class="pick-chip" data-note="${esc(n)}">${esc(n)}</button>`).join("")}</div>
        <input id="txNote" maxlength="40" placeholder="הערה חופשית" style="margin-top:8px"></div>
      <div class="sheet-err" id="sheetErr"></div>
      <div class="sheet-actions"><button class="btn outline" id="cancelBtn" style="flex:1">ביטול</button><button class="btn ${isDep ? "solid" : "danger-outline"}" id="saveBtn" style="flex:2">אישור</button></div>`);
    document.getElementById("cancelBtn").addEventListener("click", closeSheet);
    document.querySelectorAll("#noteChips [data-note]").forEach((c) => c.addEventListener("click", () => {
      document.getElementById("txNote").value = c.getAttribute("data-note");
      document.querySelectorAll("#noteChips .pick-chip").forEach((x) => x.classList.remove("sel")); c.classList.add("sel");
    }));
    const btn = document.getElementById("saveBtn");
    btn.addEventListener("click", async () => {
      if (btn.disabled) return;
      const amt = Number(document.getElementById("txAmt").value);
      const err = document.getElementById("sheetErr");
      if (!(amt > 0)) { err.textContent = "יש להזין סכום תקין"; return; }
      btn.disabled = true;
      try { await doTx(selectedKidId, type, amt, document.getElementById("txNote").value.trim()); closeSheet(); }
      catch (e) { err.textContent = e.code === "insufficient" ? "אין מספיק כסף בעובר ושב" : (e.message || "משהו לא הצליח"); }
      finally { btn.disabled = false; }
    });
  }

  function planPreviewHtml(planType, amt) {
    const def = PLAN_DEFS[planType];
    if (!(amt > 0)) return `הזינו סכום כדי לראות כמה יתקבל בסוף ה${def.short}.`;
    const proj = projectMaturity(planType, amt);
    return `בעוד ${def.termDays} ימים (בתום ה${def.short}) ישתחררו <b class="num">${fmt(proj.payout)}</b> — קרן ${fmt(amt)} + ריבית ${fmt(proj.interest)}.`;
  }

  function openPlanSheet(planType) {
    const def = PLAN_DEFS[planType];
    const cur = kids[selectedKidId].checking || 0;
    const existing = activeSavingsFor(planType).length;
    openSheet(`<div class="grabber"></div><h3 class="disp">פתיחת ${esc(def.label)}</h3>
      <div class="sheet-note">הכסף ייצא מהעובר ושב של ${esc(kids[selectedKidId].name)} ויניב ${(def.rate * 100).toFixed(0)}% ריבית שנתית, בתנאי שהוא נשאר בפיקדון ${def.short} שלם. משיכה מוקדמת תחזיר את הקרן בלבד, בלי ריבית.${existing ? " זהו פיקדון חדש ונפרד — הוא לא יתמזג עם הפיקדון הקיים." : ""}</div>
      <div class="fld"><label>סכום להפקדה (יתרה זמינה: ${fmt(cur)})</label><input id="planAmt" type="number" min="0" max="${cur}" step="0.5" placeholder="0" inputmode="decimal"></div>
      <div class="sheet-preview" id="planPreview">${planPreviewHtml(planType, 0)}</div>
      <div class="sheet-err" id="sheetErr"></div>
      <div class="sheet-actions"><button class="btn outline" id="cancelBtn" style="flex:1">ביטול</button><button class="btn solid" id="saveBtn" style="flex:2">פתיחת פיקדון</button></div>`);
    document.getElementById("planAmt").addEventListener("input", function () {
      document.getElementById("planPreview").innerHTML = planPreviewHtml(planType, Number(this.value));
    });
    document.getElementById("cancelBtn").addEventListener("click", closeSheet);
    const btn = document.getElementById("saveBtn");
    btn.addEventListener("click", async () => {
      if (btn.disabled) return;
      const amt = Number(document.getElementById("planAmt").value);
      const err = document.getElementById("sheetErr");
      if (!(amt > 0)) { err.textContent = "יש להזין סכום תקין"; return; }
      btn.disabled = true;
      try { await openSavings(selectedKidId, planType, amt); closeSheet(); }
      catch (e) { err.textContent = e.code === "insufficient" ? "אין מספיק כסף בעובר ושב" : (e.message || "משהו לא הצליח"); }
      finally { btn.disabled = false; }
    });
  }

  function openClosePlanSheet(plan, early) {
    const def = PLAN_DEFS[plan.plan_type];
    const pv = planValueNow(plan);
    const body = early
      ? `<div class="sheet-note">הפיקדון עדיין לא הגיע ל${def.short} מלא. פדיון מוקדם יחזיר רק את הקרן (${fmt(plan.principal)}), ותפספסו את הריבית שנצברה עד כה (${fmt(pv.interest)}).</div>`
      : `<div class="sheet-note">הפיקדון הגיע לפדיון! הקרן והריבית יועברו לעובר ושב.</div>`;
    openSheet(`<div class="grabber"></div><h3 class="disp">${early ? "פדיון מוקדם" : "קבלת הכסף"} — ${esc(def.label)}</h3>${body}
      <div class="meta-line" style="font-size:14px"><span>יוחזר לעובר ושב</span><span class="num" style="font-weight:700">${fmt(early ? plan.principal : pv.value)}</span></div>
      <div class="sheet-err" id="sheetErr"></div>
      <div class="sheet-actions"><button class="btn outline" id="cancelBtn" style="flex:1">ביטול</button><button class="btn ${early ? "danger-outline" : "solid"}" id="saveBtn" style="flex:2">${early ? "אישור פדיון מוקדם" : "העברה לעובר ושב"}</button></div>`);
    document.getElementById("cancelBtn").addEventListener("click", closeSheet);
    const btn = document.getElementById("saveBtn");
    btn.addEventListener("click", async () => {
      if (btn.disabled) return;
      btn.disabled = true;
      try { await closeSavings(selectedKidId, plan, early); closeSheet(); }
      catch (e) { document.getElementById("sheetErr").textContent = e.message || "משהו לא הצליח"; }
      finally { btn.disabled = false; }
    });
  }

  function openParentsSheet() {
    const rows = members.map((m) => `<div class="tx-row">
        <span class="tx-body"><div class="tx-note">${esc(m.display_name)}</div><div class="tx-date">${esc(m.login_name || "")}</div></span>
        <button class="pick-chip" data-change-pw="${m.user_id}" data-name="${esc(m.display_name)}">שינוי סיסמה</button>
      </div>`).join("");
    openSheet(`<div class="grabber"></div><h3 class="disp">הורים</h3>
      <div class="tx-list">${rows}</div>
      <button class="btn outline" id="addParentBtn" style="width:100%">+ הוספת הורה</button>
      <button class="btn outline" id="signOutBtn" style="width:100%">יציאה</button>`);
    document.getElementById("addParentBtn").addEventListener("click", openAddParentSheet);
    document.getElementById("signOutBtn").addEventListener("click", () => data.signOut());
    document.querySelectorAll("[data-change-pw]").forEach((b) => b.addEventListener("click", () =>
      openChangePasswordSheet(b.getAttribute("data-change-pw"), b.getAttribute("data-name"))));
  }

  function openChangePasswordSheet(userId, displayName) {
    const isMe = userId === me?.id;
    openSheet(`<div class="grabber"></div><h3 class="disp">שינוי סיסמה ל${esc(displayName)}${isMe ? " (את/ה)" : ""}</h3>
      <div class="fld"><label>סיסמה חדשה (לפחות 6 תווים)</label><input id="newPass" type="password" placeholder="••••••"></div>
      <div class="fld"><label>אימות סיסמה</label><input id="newPass2" type="password" placeholder="••••••"></div>
      <div class="sheet-err" id="sheetErr"></div>
      <div class="sheet-actions"><button class="btn outline" id="cancelBtn" style="flex:1">ביטול</button><button class="btn solid" id="saveBtn" style="flex:2">שמירה</button></div>`);
    document.getElementById("cancelBtn").addEventListener("click", closeSheet);
    const btn = document.getElementById("saveBtn");
    btn.addEventListener("click", async () => {
      if (btn.disabled) return;
      const p1 = document.getElementById("newPass").value;
      const p2 = document.getElementById("newPass2").value;
      const err = document.getElementById("sheetErr");
      if (p1.length < 6) { err.textContent = "הסיסמה צריכה להיות לפחות 6 תווים"; return; }
      if (p1 !== p2) { err.textContent = "הסיסמאות לא תואמות"; return; }
      btn.disabled = true;
      try { await data.setUserPassword(userId, p1); closeSheet(); }
      catch (e) { err.textContent = e.message || "משהו לא הצליח"; }
      finally { btn.disabled = false; }
    });
  }

  function openAddParentSheet() {
    openSheet(`<div class="grabber"></div><h3 class="disp">הוספת הורה</h3>
      <div class="fld"><label>שם (מוצג באפליקציה)</label><input id="pDisplay" maxlength="40"></div>
      <div class="fld"><label>שם כניסה</label><input id="pLogin" maxlength="30"></div>
      <div class="fld"><label>סיסמה</label><input id="pPass" type="password"></div>
      <div class="sheet-err" id="sheetErr"></div>
      <div class="sheet-actions"><button class="btn outline" id="cancelBtn" style="flex:1">ביטול</button><button class="btn solid" id="saveBtn" style="flex:2">הוספה</button></div>`);
    document.getElementById("cancelBtn").addEventListener("click", closeSheet);
    const btn = document.getElementById("saveBtn");
    btn.addEventListener("click", async () => {
      if (btn.disabled) return;
      const displayName = document.getElementById("pDisplay").value.trim();
      const loginName = document.getElementById("pLogin").value.trim();
      const password = document.getElementById("pPass").value;
      const err = document.getElementById("sheetErr");
      if (!displayName || !loginName || password.length < 6) { err.textContent = "יש למלא את כל השדות (סיסמה — 6 תווים לפחות)"; return; }
      btn.disabled = true;
      try {
        await data.createFamilyUser({ loginName, displayName, password });
        members = await data.loadMembers();
        closeSheet();
      } catch (e) { err.textContent = e.message || "משהו לא הצליח"; }
      finally { btn.disabled = false; }
    });
  }

  function exportBackup() {
    const btn = document.getElementById("exportBackupBtn");
    const orig = btn.textContent;
    btn.textContent = "מכין גיבוי..."; btn.disabled = true;
    data.gatherAllData().then((backup) => {
      const stamp = new Date().toISOString().slice(0, 10);
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = `kids-bank-backup-${stamp}.json`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      btn.textContent = "הגיבוי נשמר!";
    }).catch(() => { btn.textContent = "הייצוא נכשל"; })
      .then(() => setTimeout(() => { btn.disabled = false; btn.textContent = orig; }, 2000));
  }

  setInterval(() => { if (selectedKidId && kids[selectedKidId]) renderMain(); }, 5000);

  renderAuthGate();
}
