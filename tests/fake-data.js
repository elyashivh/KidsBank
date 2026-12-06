// In-memory stand-in for data.js, same method surface, no network — for trying the app
// locally before a real Supabase project exists. See tests/e2e.html.
import { loginEmail } from "../data.js";

export function createFakeData() {
  const db = { members: [], kids: [], tx: [], sav: [] };
  let signedInAs = null;
  let signOutCb = null;
  const uid = () => "id_" + Math.random().toString(36).slice(2);

  return {
    async getUser() { return signedInAs ? { id: signedInAs } : null; },
    onSignOut(cb) { signOutCb = cb; },
    async hasAnyMember() { return db.members.length > 0; },
    async bootstrapAdmin(loginName, displayName, password) {
      if (db.members.length) throw new Error("כבר קיים חשבון הורה.");
      const id = uid();
      db.members.push({ user_id: id, display_name: displayName, login_name: loginName, role: "admin", password, created_at: new Date().toISOString() });
      signedInAs = id;
    },
    async signInWithPassword(name, password) {
      const m = db.members.find((m) => m.login_name === name.trim());
      if (!m || m.password !== password) throw new Error("השם או הסיסמה שגויים.");
      signedInAs = m.user_id;
    },
    async signOut() { signedInAs = null; signOutCb && signOutCb(); },
    async createFamilyUser({ loginName, displayName, password }) {
      if (db.members.some((m) => m.login_name === loginName)) throw new Error("כבר יש הורה עם שם הכניסה הזה");
      db.members.push({ user_id: uid(), display_name: displayName, login_name: loginName, role: "admin", password, created_at: new Date().toISOString() });
    },
    async setUserPassword(userId, password) { const m = db.members.find((m) => m.user_id === userId); if (m) m.password = password; },
    async removeMember(userId) { db.members = db.members.filter((m) => m.user_id !== userId); },
    async loadMembers() { return db.members.map(({ password, ...rest }) => rest); },

    async loadKids() { return db.kids; },
    async addKid(kid) { const row = { id: uid(), created_at: new Date().toISOString(), ...kid }; db.kids.push(row); return row; },
    async updateKid(id, patch) { Object.assign(db.kids.find((k) => k.id === id), patch); },
    async deleteKid(id) { db.kids = db.kids.filter((k) => k.id !== id); },
    async adjustChecking(kidId, delta, allowNegative) {
      const k = db.kids.find((k) => k.id === kidId);
      const newBal = (k.checking || 0) + delta;
      if (!allowNegative && newBal < 0) { const e = new Error("אין מספיק כסף בעובר ושב"); e.code = "insufficient"; throw e; }
      k.checking = newBal;
      return newBal;
    },

    async loadTx(kidId) { return db.tx.filter((t) => t.kid_id === kidId).sort((a, b) => new Date(b.created_at) - new Date(a.created_at)); },
    async loadSavings(kidId) { return db.sav.filter((s) => s.kid_id === kidId); },
    async addTx(row) { db.tx.push({ id: uid(), created_at: new Date().toISOString(), ...row }); },
    async addSavingsPlan(row) { const r = { id: uid(), start_ts: new Date().toISOString(), ...row }; db.sav.push(r); return r; },
    async closeSavingsPlan(id, patch) { Object.assign(db.sav.find((s) => s.id === id), patch); },
    // Mirrors the real schema's ON DELETE CASCADE: removing a plan also removes its opening tx.
    async deleteSavingsPlan(id) {
      db.sav = db.sav.filter((s) => s.id !== id);
      db.tx = db.tx.filter((t) => t.plan_id !== id);
    },

    subscribeKids() { return () => {}; },
    subscribeKidDetail() { return () => {}; },

    async gatherAllData() {
      return {
        exportedAt: new Date().toISOString(),
        kids: db.kids.map((k) => ({
          ...k,
          transactions: db.tx.filter((t) => t.kid_id === k.id),
          savingsPlans: db.sav.filter((s) => s.kid_id === k.id),
        })),
      };
    },
  };
}
