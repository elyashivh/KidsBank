// All communication with Supabase. The app only talks to this object.

export class OfflineError extends Error {}

// Name-and-password logins: Supabase needs an email, so a login name maps to a made-up internal address.
// "אמא" -> "u<32 hex>@family.invalid" (".invalid" can never receive mail). Spacing/case don't matter.
export function normalizeLoginName(name) {
  return String(name).normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
}

export async function loginEmail(name) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(normalizeLoginName(name)));
  const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `u${hex.slice(0, 32)}@family.invalid`;
}

function friendly(error) {
  const msg = error?.message || String(error);
  if (/Failed to fetch|NetworkError|Load failed|network/i.test(msg)) {
    return new OfflineError("אין חיבור לאינטרנט. נסו שוב כשהחיבור יחזור.");
  }
  if (/row-level security|permission denied/i.test(msg)) return new Error("אין לך הרשאה לפעולה הזו.");
  if (/invalid login credentials/i.test(msg)) return new Error("השם או הסיסמה שגויים.");
  if (/rate limit|too many/i.test(msg)) return new Error("נשלחו יותר מדי בקשות. נסו שוב בעוד כמה דקות.");
  return new Error(msg);
}

async function run(promise) {
  let res;
  try { res = await promise; } catch (e) { throw friendly(e); }
  if (res.error) throw friendly(res.error);
  return res.data;
}

export function createSupabaseData(sb) {
  return {
    // ----- sign-in -----
    async getUser() {
      const { data } = await sb.auth.getSession();
      const u = data.session?.user;
      return u ? { id: u.id } : null;
    },
    onSignOut(cb) {
      sb.auth.onAuthStateChange((event) => { if (event === "SIGNED_OUT") cb(); });
    },
    hasAnyMember: () => run(sb.rpc("has_any_member")),
    async bootstrapAdmin(loginName, displayName, password) {
      await run(sb.rpc("bootstrap_admin", {
        p_login_email: await loginEmail(loginName),
        p_login_name: loginName.trim().replace(/\s+/g, " "),
        p_display_name: displayName.trim(),
        p_password: password,
      }));
      return run(sb.auth.signInWithPassword({ email: await loginEmail(loginName), password }));
    },
    async signInWithPassword(name, password) {
      const email = await loginEmail(name);
      return run(sb.auth.signInWithPassword({ email, password }));
    },
    signOut: () => sb.auth.signOut(),

    // ----- members -----
    async createFamilyUser({ loginName, displayName, password }) {
      return run(sb.rpc("create_family_user", {
        p_login_email: await loginEmail(loginName),
        p_login_name: loginName.trim().replace(/\s+/g, " "),
        p_display_name: displayName.trim(),
        p_password: password,
        p_role: "admin",
      }));
    },
    setUserPassword: (userId, password) => run(sb.rpc("set_family_user_password", { p_user: userId, p_password: password })),
    removeMember: (userId) => run(sb.rpc("remove_member", { p_user: userId })),
    loadMembers: () => run(sb.from("members").select("user_id, display_name, login_name, role, created_at").order("created_at")),

    // ----- kids -----
    loadKids: () => run(sb.from("kids").select("*").order("created_at")),
    addKid: (kid) => run(sb.from("kids").insert(kid).select().single()),
    updateKid: (id, patch) => run(sb.from("kids").update(patch).eq("id", id)),
    deleteKid: (id) => run(sb.from("kids").delete().eq("id", id)),
    // Atomic balance change (one UPDATE ... RETURNING in Postgres) so two parents editing the
    // same kid at once never silently overwrite each other's change — see adjust_checking in schema.sql.
    async adjustChecking(kidId, delta, allowNegative) {
      try {
        return await run(sb.rpc("adjust_checking", { p_kid: kidId, p_delta: delta, p_allow_negative: !!allowNegative }));
      } catch (e) {
        if (/אין מספיק כסף/.test(e.message)) { const err = new Error(e.message); err.code = "insufficient"; throw err; }
        throw e;
      }
    },

    // ----- transactions & savings for one kid -----
    loadTx: (kidId) => run(sb.from("kid_transactions").select("*").eq("kid_id", kidId).order("created_at", { ascending: false })),
    loadSavings: (kidId) => run(sb.from("kid_savings_plans").select("*").eq("kid_id", kidId)),
    addTx: (row) => run(sb.from("kid_transactions").insert(row)),
    addSavingsPlan: (row) => run(sb.from("kid_savings_plans").insert(row).select().single()),
    closeSavingsPlan: (id, patch) => run(sb.from("kid_savings_plans").update(patch).eq("id", id)),
    // Deletes the plan AND its opening transaction (plan_id has ON DELETE CASCADE) — used only
    // for "this plan was opened by mistake", never for a real close/early withdrawal.
    deleteSavingsPlan: (id) => run(sb.from("kid_savings_plans").delete().eq("id", id)),

    // ----- realtime: fires cb() on any change to a kid's checking balance (list refresh) -----
    subscribeKids(cb) {
      const ch = sb.channel("kids-list")
        .on("postgres_changes", { event: "*", schema: "public", table: "kids" }, cb)
        .subscribe();
      return () => sb.removeChannel(ch);
    },
    subscribeKidDetail(kidId, cb) {
      const ch = sb.channel("kid-detail-" + kidId)
        .on("postgres_changes", { event: "*", schema: "public", table: "kid_transactions", filter: `kid_id=eq.${kidId}` }, cb)
        .on("postgres_changes", { event: "*", schema: "public", table: "kid_savings_plans", filter: `kid_id=eq.${kidId}` }, cb)
        .subscribe();
      return () => sb.removeChannel(ch);
    },

    // ----- full backup export -----
    async gatherAllData() {
      const [kids, tx, sav] = await Promise.all([
        run(sb.from("kids").select("*").order("created_at")),
        run(sb.from("kid_transactions").select("*").order("created_at", { ascending: false })),
        run(sb.from("kid_savings_plans").select("*")),
      ]);
      return {
        exportedAt: new Date().toISOString(),
        kids: kids.map((k) => ({
          ...k,
          transactions: tx.filter((t) => t.kid_id === k.id),
          savingsPlans: sav.filter((s) => s.kid_id === k.id),
        })),
      };
    },
  };
}
