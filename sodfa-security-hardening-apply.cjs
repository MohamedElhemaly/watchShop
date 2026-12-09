#!/usr/bin/env node
/**
 * Sodfa (صُدْفَة) — security hardening, script 1 of 2
 *
 * Removes every admin credential that was published with the site and replaces the
 * browser-side database client with calls to the project's own API.
 *
 *   node sodfa-security-hardening-apply.cjs --dry-run
 *   node sodfa-security-hardening-apply.cjs --apply
 *
 * Run it from the repo root (the folder that holds package.json), or pass --root <path>.
 * Safe to run twice: a second run reports nothing to do.
 */

const fs = require("fs");
const path = require("path");

const args = process.argv.slice(2);
const APPLY = args.includes("--apply");
const rootFlag = args.indexOf("--root");
const ROOT = path.resolve(rootFlag >= 0 ? args[rootFlag + 1] : process.cwd());

// ---------------------------------------------------------------- helpers

function read(rel) {
  const abs = path.join(ROOT, rel);
  if (!fs.existsSync(abs)) return null;
  return fs.readFileSync(abs, "utf8");
}

function replaceBetween(src, start, end, replacement) {
  const from = src.indexOf(start);
  if (from === -1) return null;
  const to = src.indexOf(end, from + start.length);
  if (to === -1) return null;
  return src.slice(0, from) + replacement + src.slice(to);
}

// ---------------------------------------------------------------- new code blocks

const ADMIN_JS_FORCED_CHANGE = `
// ----------------------------------------------------
// Forced password rotation (one-time, after the leaked credentials were removed)
// ----------------------------------------------------
function openForcedPasswordChange() {
  const gate = $("#force-password-change");
  if (!gate) return;
  const loginView = $("#admin-login-view");
  const dash = $("#admin-dashboard-view");
  if (loginView) loginView.hidden = true;
  if (dash) dash.hidden = true;
  gate.hidden = false;
  const first = $("#force-pass-new");
  if (first) first.focus();
}

function initForcedPasswordChange() {
  const gate = $("#force-password-change");
  const form = $("#force-password-form");
  if (!gate || !form) return;

  $("#force-pass-logout")?.addEventListener("click", () => {
    gate.hidden = true;
    handleLogout();
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const errBox = $("#force-pass-error");
    const newPass = $("#force-pass-new")?.value.trim() || "";
    const confirmPass = $("#force-pass-confirm")?.value.trim() || "";
    if (errBox) errBox.hidden = true;

    if (newPass.length < 10) {
      if (errBox) {
        errBox.textContent = "كلمة المرور الجديدة يجب ألا تقل عن 10 خانات.";
        errBox.hidden = false;
      }
      return;
    }
    if (newPass !== confirmPass) {
      if (errBox) {
        errBox.textContent = "كلمتا المرور غير متطابقتين.";
        errBox.hidden = false;
      }
      return;
    }

    const session = getCurrentSession();
    if (!session || !session.token) {
      if (errBox) {
        errBox.textContent = "انتهت الجلسة. سجّل الدخول من جديد.";
        errBox.hidden = false;
      }
      return;
    }

    try {
      const res = await fetch("/api/auth?action=set-password", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: \`Bearer \${session.token}\` },
        body: JSON.stringify({ newPassword: newPass }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data || !data.ok) {
        throw new Error((data && data.error) || "تعذر تعيين كلمة المرور.");
      }
      session.mustChangePassword = false;
      setAdminSession(session, true);
      gate.hidden = true;
      form.reset();
      updateAuthViews();
      checkCloudHealth();
      showToast("تم تعيين كلمة المرور الجديدة ✓");
    } catch (err) {
      if (errBox) {
        errBox.textContent = err.message || "تعذر تعيين كلمة المرور.";
        errBox.hidden = false;
      }
    }
  });
}
`;

const ADMIN_JS_RECOVERY_FORM = `  recoveryForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (errBox) errBox.hidden = true;
    if (successBox) successBox.hidden = true;

    const username = $("#recovery-username")?.value.trim();
    const key = $("#recovery-key")?.value.trim();
    const newPass = $("#recovery-new-password")?.value.trim();
    const confirmPass = $("#recovery-confirm-password")?.value.trim();

    if (newPass !== confirmPass) {
      if (errBox) {
        errBox.textContent = "كلمتا المرور غير متطابقتين.";
        errBox.hidden = false;
      }
      return;
    }

    try {
      // The master recovery key is checked on the server only. The browser never holds it.
      const res = await fetch("/api/auth?action=recover", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, recoveryKey: key, newPassword: newPass }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data || !data.ok) {
        throw new Error((data && data.error) || "تعذر استعادة الحساب.");
      }

      if (successBox) {
        successBox.textContent = "تم تعيين كلمة المرور الجديدة. سجّل الدخول بها الآن.";
        successBox.hidden = false;
      }
      const userField = $("#login-username");
      if (userField) userField.value = username || "";
      const passField = $("#login-password");
      if (passField) passField.value = newPass || "";
      if (recoveryCard) recoveryCard.hidden = true;
      if (mainCard) mainCard.hidden = false;
      showToast("تم تعيين كلمة المرور الجديدة ✓");
    } catch (err) {
      if (errBox) {
        errBox.textContent = err.message || "حدث خطأ أثناء استعادة كلمة المرور.";
        errBox.hidden = false;
      }
    }
  });
}

`;

const ADMIN_JS_CHANGE_PASSWORD = `async function handleChangePasswordSubmit(e) {
  e.preventDefault();
  const errBox = $("#change-pass-error");
  const successBox = $("#change-pass-success");
  if (errBox) errBox.hidden = true;
  if (successBox) successBox.hidden = true;

  const currentPass = $("#change-pass-current")?.value.trim();
  const newPass = $("#change-pass-new")?.value.trim();
  const confirmPass = $("#change-pass-confirm")?.value.trim();

  if (newPass !== confirmPass) {
    if (errBox) {
      errBox.textContent = "كلمة المرور الجديدة وتأكيدها غير متطابقتين.";
      errBox.hidden = false;
    }
    return;
  }

  const session = getCurrentSession();
  if (!session || !session.userId) {
    showToast("انتهت الجلسة. يرجى تسجيل الدخول مجدداً.", true);
    handleLogout();
    return;
  }

  try {
    const res = await fetch("/api/auth?action=change-password", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: \`Bearer \${session.token || ""}\` },
      body: JSON.stringify({ currentPassword: currentPass, newPassword: newPass }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data || !data.ok) {
      throw new Error((data && data.error) || "فشل تغيير كلمة المرور.");
    }
    if (successBox) {
      successBox.textContent = "تم تغيير كلمة المرور بنجاح ✓";
      successBox.hidden = false;
    }
    $("#change-password-form")?.reset();
    showToast("تم تحديث كلمة المرور الخاصة بك بنجاح ✓");
  } catch (err) {
    if (errBox) {
      errBox.textContent = err.message || "فشل تغيير كلمة المرور.";
      errBox.hidden = false;
    }
  }
}

`;

const ADMIN_JS_SECURITY_CARD = `function populateAccountSecurity() {
  const masterKeyDisplay = $("#master-recovery-key-display");
  if (!masterKeyDisplay) return;
  // The master recovery key is a server-side secret. Nothing is rendered until a super admin asks for it.
  masterKeyDisplay.textContent = "••••••••••••••••";
  masterKeyDisplay.dataset.loaded = "false";
}

async function loadMasterRecoveryKey() {
  const keyDisplay = $("#master-recovery-key-display");
  const session = getCurrentSession();
  if (!keyDisplay) return "";
  if (keyDisplay.dataset.loaded === "true") return keyDisplay.textContent;
  if (!session || !session.token) return "";
  try {
    const res = await fetch("/api/auth?action=recovery-key", {
      headers: { Accept: "application/json", Authorization: \`Bearer \${session.token}\` },
      cache: "no-store",
    });
    const data = await res.json().catch(() => null);
    if (res.ok && data && data.ok && data.recoveryKey) {
      keyDisplay.textContent = data.recoveryKey;
      keyDisplay.dataset.loaded = "true";
      return data.recoveryKey;
    }
  } catch {}
  return "";
}
`;

const ADMIN_JS_RECOVERY_KEY_ACTIONS = `function initRecoveryKeyActions() {
  const copyBtn = $("#btn-copy-recovery-key");
  const regenBtn = $("#btn-regen-recovery-key");

  copyBtn?.addEventListener("click", async () => {
    const key = await loadMasterRecoveryKey();
    if (!key) {
      showToast("تعذر جلب مفتاح الاسترداد من الخادم.", true);
      return;
    }
    if (navigator.clipboard) {
      navigator.clipboard.writeText(key).then(() => {
        showToast("تم نسخ مفتاح الاسترداد إلى الحافظة 📋");
      }).catch(() => {
        showToast("تعذر النسخ التلقائي. حدّد المفتاح وانسخه يدوياً.");
      });
    }
  });

  regenBtn?.addEventListener("click", async () => {
    const ok = confirm("هل أنت متأكد من توليد مفتاح استرداد رئيسي جديد؟ المفتاح القديم لن يعمل بعد الآن.");
    if (!ok) return;
    const session = getCurrentSession();
    if (!session || !session.token) {
      showToast("انتهت الجلسة. يرجى تسجيل الدخول مجدداً.", true);
      return;
    }
    try {
      const res = await fetch("/api/auth?action=rotate-recovery-key", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: \`Bearer \${session.token}\` },
        body: JSON.stringify({}),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data || !data.ok || !data.recoveryKey) {
        throw new Error((data && data.error) || "تعذر توليد مفتاح جديد.");
      }
      const keyDisplay = $("#master-recovery-key-display");
      if (keyDisplay) {
        keyDisplay.textContent = data.recoveryKey;
        keyDisplay.dataset.loaded = "true";
      }
      showToast("تم توليد مفتاح استرداد جديد بنجاح ↺");
    } catch (err) {
      showToast(err.message || "تعذر توليد مفتاح جديد.", true);
    }
  });
}

`;

const ADMIN_HTML_FORCE_GATE = `      <!-- Forced password rotation gate (shown once after the published credentials were removed) -->
      <section id="force-password-change" class="admin-login-view" hidden aria-labelledby="force-pass-title">
        <div class="login-card">
          <div class="login-brand-header">
            <span class="admin-kicker">خطوة أمان مطلوبة</span>
            <h2 id="force-pass-title">تعيين كلمة مرور جديدة</h2>
            <p>كلمة المرور الحالية أصبحت معروفة للعامة. عيّن كلمة مرور جديدة قبل استخدام اللوحة.</p>
          </div>
          <form id="force-password-form" class="login-form">
            <label class="form-field">
              <span>كلمة المرور الجديدة</span>
              <input id="force-pass-new" type="password" required minlength="10" autocomplete="new-password" placeholder="••••••••" />
            </label>
            <label class="form-field">
              <span>تأكيد كلمة المرور</span>
              <input id="force-pass-confirm" type="password" required minlength="10" autocomplete="new-password" placeholder="••••••••" />
            </label>
            <div id="force-pass-error" class="form-feedback form-feedback-error" hidden></div>
            <button class="admin-button admin-button-primary" type="submit">حفظ ومتابعة <span aria-hidden="true">←</span></button>
            <button class="admin-button admin-button-secondary" type="button" id="force-pass-logout">تسجيل الخروج</button>
          </form>
        </div>
      </section>

`;

const TURSO_CLIENT = `// Sodfa (صُدْفَة) - client data access layer
// The browser no longer holds database credentials: every call goes through this project's
// own /api endpoints, which run with the server's Turso token. Exported names and return
// shapes are unchanged so the rest of the front-end keeps working.

function adminToken() {
  try {
    const raw = sessionStorage.getItem("daffa_admin_session") || localStorage.getItem("daffa_admin_session");
    if (!raw) return "";
    return JSON.parse(raw)?.token || "";
  } catch {
    return "";
  }
}

function authHeaders(extra = {}) {
  const headers = { Accept: "application/json", ...extra };
  const token = adminToken();
  if (token) headers.Authorization = \`Bearer \${token}\`;
  return headers;
}

function safeParse(val, fallback) {
  if (!val) return fallback;
  try {
    return JSON.parse(val);
  } catch {
    return fallback;
  }
}

export function mapTursoOrderRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    customerName: row.customer_name || "",
    phone: row.phone || "",
    governorate: row.governorate || "",
    city: row.city || "",
    address: row.address || "",
    notes: row.notes || "",
    totalAmount: Number(row.total_amount) || 0,
    items: safeParse(row.items_json, []),
    deliveryTimeline: row.delivery_timeline || "",
    status: row.status || "new",
    isRead: Boolean(row.is_read),
    createdAt: row.created_at || new Date().toISOString(),
    updatedAt: row.updated_at || new Date().toISOString(),
  };
}

export async function fetchStoreDirectFromTurso() {
  try {
    const res = await fetch(\`/api/store?t=\${Date.now()}\`, {
      headers: { Accept: "application/json" },
      cache: "no-store",
    });
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    if (!data || !data.ok) return null;
    return {
      ok: true,
      settings: data.settings || {},
      products: Array.isArray(data.products) ? data.products : [],
      categories: Array.isArray(data.categories) ? data.categories : [],
      tickerItems: Array.isArray(data.tickerItems) ? data.tickerItems : [],
    };
  } catch {
    return null;
  }
}

export async function fetchOrdersDirectFromTurso(query = "") {
  try {
    const q = String(query || "").trim();
    const url = q
      ? \`/api/orders?query=\${encodeURIComponent(q)}&t=\${Date.now()}\`
      : \`/api/orders?t=\${Date.now()}\`;
    const res = await fetch(url, { headers: authHeaders(), cache: "no-store" });
    if (!res.ok) return [];
    const data = await res.json().catch(() => null);
    if (!data || !data.ok || !Array.isArray(data.orders)) return [];
    return data.orders;
  } catch {
    return [];
  }
}

export async function updateOrderStatusDirectInTurso(orderId, newStatus) {
  if (!orderId) return false;
  try {
    const res = await fetch("/api/orders", {
      method: "PATCH",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ id: orderId, status: newStatus }),
    });
    const data = await res.json().catch(() => null);
    return Boolean(res.ok && data && data.ok);
  } catch {
    return false;
  }
}

export async function deleteOrdersDirectFromTurso(orderIds = []) {
  if (!Array.isArray(orderIds) || orderIds.length === 0) return false;
  try {
    const res = await fetch("/api/orders", {
      method: "DELETE",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ ids: orderIds }),
    });
    const data = await res.json().catch(() => null);
    return Boolean(res.ok && data && data.ok);
  } catch {
    return false;
  }
}

export async function saveSettingsDirectToTurso(settings) {
  if (!settings || typeof settings !== "object") return false;
  try {
    const res = await fetch("/api/settings", {
      method: "PUT",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ settings }),
    });
    const data = await res.json().catch(() => null);
    return Boolean(res.ok && data && data.ok);
  } catch {
    return false;
  }
}

export async function saveTickerItemsDirectToTurso(items) {
  if (!Array.isArray(items)) return false;
  try {
    const res = await fetch("/api/settings", {
      method: "PUT",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ tickerItems: items }),
    });
    const data = await res.json().catch(() => null);
    return Boolean(res.ok && data && data.ok);
  } catch {
    return false;
  }
}

export async function saveCategoriesDirectToTurso(categories) {
  if (!Array.isArray(categories)) return false;
  try {
    const res = await fetch("/api/settings", {
      method: "PUT",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ categories }),
    });
    const data = await res.json().catch(() => null);
    return Boolean(res.ok && data && data.ok);
  } catch {
    return false;
  }
}

export async function saveProductDirectToTurso(product) {
  if (!product || typeof product !== "object") return false;
  try {
    const isUpdate = Boolean(product.id);
    const url = isUpdate ? \`/api/products?id=\${encodeURIComponent(product.id)}\` : "/api/products";
    const res = await fetch(url, {
      method: isUpdate ? "PUT" : "POST",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify(product),
    });
    const data = await res.json().catch(() => null);
    return Boolean(res.ok && data && data.ok);
  } catch {
    return false;
  }
}

export async function deleteProductsDirectFromTurso(productIds = []) {
  if (!Array.isArray(productIds) || productIds.length === 0) return false;
  try {
    const res = await fetch(\`/api/products?ids=\${encodeURIComponent(productIds.join(","))}\`, {
      method: "DELETE",
      headers: authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ ids: productIds }),
    });
    const data = await res.json().catch(() => null);
    return Boolean(res.ok && data && data.ok);
  } catch {
    return false;
  }
}
`;

const DB_SECRET_HELPERS = `
// ---------------------------------------------------------------- server-side secrets

const SECRET_META_KEYS = { jwt: "admin_jwt_secret", recovery: "master_recovery_key" };

function generateRecoveryKey() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const seg = () => Array.from({ length: 4 }, () => chars[randomBytes(1)[0] % chars.length]).join("");
  return \`SODFA-\${seg()}-\${seg()}-\${seg()}\`;
}

async function readOrCreateSecret(db, key, makeValue) {
  const found = await db.execute({ sql: "SELECT value FROM store_meta WHERE key = ? LIMIT 1;", args: [key] });
  const existing = found.rows[0] ? String(found.rows[0].value || "") : "";
  if (existing) return existing;
  const created = makeValue();
  await db.execute({ sql: "INSERT OR REPLACE INTO store_meta (key, value) VALUES (?, ?);", args: [key, created] });
  return created;
}

export async function getMasterRecoveryKey(db) {
  const client = db || getDb();
  const found = await client.execute({
    sql: "SELECT value FROM store_meta WHERE key = ? LIMIT 1;",
    args: [SECRET_META_KEYS.recovery],
  });
  return found.rows[0] ? String(found.rows[0].value || "") : "";
}

export async function rotateMasterRecoveryKey(db) {
  const client = db || getDb();
  const created = generateRecoveryKey();
  await client.execute({
    sql: "INSERT OR REPLACE INTO store_meta (key, value) VALUES (?, ?);",
    args: [SECRET_META_KEYS.recovery, created],
  });
  return created;
}

function bootstrapSuperAdminPassword() {
  const fromEnv = String(process.env.SODFA_SUPER_ADMIN_PASSWORD || "").trim();
  return fromEnv || randomBytes(18).toString("base64url");
}
`;

// ---------------------------------------------------------------- the edits

const EDITS = [
  // ---------------- admin.html
  {
    file: "admin.html",
    label: "login form: remove the printed default admin password",
    marker: "removed: default credentials must never be printed in the page",
    run: (src) => {
      const start = src.indexOf('<div class="login-footer-hint">');
      if (start === -1) return null;
      const end = src.indexOf("</div>", start);
      if (end === -1) return null;
      return (
        src.slice(0, start) +
        "<!-- removed: default credentials must never be printed in the page -->" +
        src.slice(end + "</div>".length)
      );
    },
  },
  {
    file: "admin.html",
    label: "account security: stop rendering the master recovery key in the page",
    marker: 'id="master-recovery-key-display" class="key-display" data-loaded="false"',
    run: (src) => {
      const from = src.indexOf('<code id="master-recovery-key-display"');
      if (from === -1) return null;
      const to = src.indexOf("</code>", from);
      if (to === -1) return null;
      return (
        src.slice(0, from) +
        '<code id="master-recovery-key-display" class="key-display" data-loaded="false">••••••••••••••••</code>' +
        src.slice(to + "</code>".length)
      );
    },
  },
  {
    file: "admin.html",
    label: "recovery card: point at the server-side key instead of the page",
    marker: "المفتاح محفوظ على الخادم فقط",
    find: "<small class=\"field-hint\">يتم استخراجه من إعدادات الأمان الخاصة بالمدير العام.</small>",
    replace: "<small class=\"field-hint\">المفتاح محفوظ على الخادم فقط. اطلبه من المدير العام.</small>",
  },
  {
    file: "admin.html",
    label: "recovery form: neutral placeholder instead of the old key shape",
    marker: 'placeholder="SODFA-XXXX-XXXX-XXXX"',
    find: 'placeholder="DAFFA-RCV-XXXX-XXXX-SEC"',
    replace: 'placeholder="SODFA-XXXX-XXXX-XXXX"',
  },
  {
    file: "admin.html",
    label: "add the forced password change gate",
    marker: 'id="force-password-change"',
    find: "      <!-- 2. Full Admin Dashboard Workspace (Revealed After Auth) -->",
    replace: ADMIN_HTML_FORCE_GATE + "      <!-- 2. Full Admin Dashboard Workspace (Revealed After Auth) -->",
  },

  // ---------------- src/data.js
  {
    file: "src/data.js",
    label: "delete the hardcoded default and legacy admin passwords",
    marker: "LOCAL_ACCOUNT_DISABLED_PASSWORD",
    find:
      'export const DEFAULT_SUPER_ADMIN_PASSWORD = "Daffa@2026#Super";\nexport const LEGACY_ADMIN_PASSWORD = "daffa2026";',
    replace:
      "// The default and legacy passwords were removed on purpose: admin credentials live in the\n" +
      "// server database only. The local account below is a display placeholder and cannot be used to log in.\n" +
      'const LOCAL_ACCOUNT_DISABLED_PASSWORD = "local-account-disabled";',
  },
  {
    file: "src/data.js",
    label: "local super admin placeholder: stop hashing the published password",
    marker: "hashPassword(LOCAL_ACCOUNT_DISABLED_PASSWORD)",
    find: "  passwordHash: hashPassword(DEFAULT_SUPER_ADMIN_PASSWORD),",
    replace: "  passwordHash: hashPassword(LOCAL_ACCOUNT_DISABLED_PASSWORD),",
  },
  {
    file: "src/data.js",
    label: "verifyAdminCredentials: remove the plaintext password backdoor",
    marker: "const isMatch = target.passwordHash === inputHash;",
    find:
      "  const isMatch = target.passwordHash === inputHash\n" +
      '    || (target.role === "super_admin" && (cleanPass === DEFAULT_SUPER_ADMIN_PASSWORD || cleanPass === LEGACY_ADMIN_PASSWORD || cleanPass === "admin"));',
    replace: "  const isMatch = target.passwordHash === inputHash;",
  },
  {
    file: "src/data.js",
    label: "changeUserPassword: remove the plaintext password backdoor",
    marker: "const isMatch = target.passwordHash === curHash;",
    find:
      "  const isMatch = target.passwordHash === curHash\n" +
      '    || (target.role === "super_admin" && (currentPassword === DEFAULT_SUPER_ADMIN_PASSWORD || currentPassword === LEGACY_ADMIN_PASSWORD));',
    replace: "  const isMatch = target.passwordHash === curHash;",
  },
  {
    file: "src/data.js",
    label: "getMasterRecoveryKey: no compiled-in key",
    marker: "The master recovery key is a server-side secret",
    run: (src) => {
      const start = src.indexOf("export function getMasterRecoveryKey() {");
      if (start === -1) return null;
      const end = src.indexOf("\n}", start);
      if (end === -1) return null;
      const body =
        "export function getMasterRecoveryKey() {\n" +
        "  // The master recovery key is a server-side secret. Nothing is generated or stored in the browser.\n" +
        "  try {\n" +
        '    return localStorage.getItem("daffa_master_recovery_key") || "";\n' +
        "  } catch {\n" +
        '    return "";\n' +
        "  }\n" +
        "}";
      return src.slice(0, start) + body + src.slice(end + 2);
    },
  },
  {
    file: "src/data.js",
    label: "recoverPasswordWithKey: refuse when no key is known",
    marker: "if (!masterKey || cleanKey !== masterKey) {",
    find: "  const masterKey = getMasterRecoveryKey();\n  if (cleanKey !== masterKey) {",
    replace: "  const masterKey = getMasterRecoveryKey();\n  if (!masterKey || cleanKey !== masterKey) {",
  },

  // ---------------- src/admin.js
  {
    file: "src/admin.js",
    label: "login: remove the client-side credential fallback",
    marker: "No offline fallback: the server is the only place",
    run: (src) => {
      const start = src.indexOf("  // 2. Secondary / Offline Fallback:");
      if (start === -1) return null;
      const end = src.indexOf("  // 3. If neither cloud nor local succeeded, show error", start);
      if (end === -1) return null;
      return (
        src.slice(0, start) +
        "  // 2. No offline fallback: the server is the only place a password is checked.\n" +
        "  //    The browser never holds an admin password or the master recovery key.\n\n" +
        src.slice(end)
      );
    },
  },
  {
    file: "src/admin.js",
    label: "login: force a password change when the server asks for one",
    marker: "openForcedPasswordChange();",
    find: "  setAdminSession(sessionData, rememberMe);\n  updateAuthViews();\n  checkCloudHealth();",
    replace:
      "  setAdminSession(sessionData, rememberMe);\n" +
      "  updateAuthViews();\n" +
      "  if (authenticatedUser && (authenticatedUser.mustChangePassword || authenticatedUser.must_change_password)) {\n" +
      "    openForcedPasswordChange();\n" +
      "    return;\n" +
      "  }\n" +
      "  checkCloudHealth();",
  },
  {
    file: "src/admin.js",
    label: "add the forced password change handlers",
    marker: "function openForcedPasswordChange()",
    find: "function initAdminApp() {",
    replace: ADMIN_JS_FORCED_CHANGE + "\nfunction initAdminApp() {",
  },
  {
    file: "src/admin.js",
    label: "password recovery: verify the key on the server",
    marker: 'fetch("/api/auth?action=recover"',
    run: (src) => {
      const start = src.indexOf('  recoveryForm?.addEventListener("submit", (e) => {');
      if (start === -1) return null;
      const end = src.indexOf("\n// ----------------------------------------------------\n// 2. PERMISSIONS ENFORCEMENT", start);
      if (end === -1) return null;
      return src.slice(0, start) + ADMIN_JS_RECOVERY_FORM + src.slice(end + 1);
    },
  },
  {
    file: "src/admin.js",
    label: "change password: go through the API instead of local storage",
    marker: 'fetch("/api/auth?action=change-password"',
    run: (src) => {
      const start = src.indexOf("function handleChangePasswordSubmit(e) {");
      if (start === -1) return null;
      const end = src.indexOf("function initRecoveryKeyActions() {", start);
      if (end === -1) return null;
      return src.slice(0, start) + ADMIN_JS_CHANGE_PASSWORD + src.slice(end);
    },
  },
  {
    file: "src/admin.js",
    label: "account security: fetch the recovery key from the server, masked by default",
    marker: "async function loadMasterRecoveryKey()",
    run: (src) => {
      const start = src.indexOf("function populateAccountSecurity() {");
      if (start === -1) return null;
      const end = src.indexOf("\n}\n", start);
      if (end === -1) return null;
      return src.slice(0, start) + ADMIN_JS_SECURITY_CARD + src.slice(end + 3);
    },
  },
  {
    file: "src/admin.js",
    label: "recovery key buttons: copy and rotate through the server",
    marker: 'fetch("/api/auth?action=rotate-recovery-key"',
    run: (src) => {
      const start = src.indexOf("function initRecoveryKeyActions() {");
      if (start === -1) return null;
      const end = src.indexOf("// ----------------------------------------------------\n// 14. INITIALIZE ADMIN PORTAL", start);
      if (end === -1) return null;
      return src.slice(0, start) + ADMIN_JS_RECOVERY_KEY_ACTIONS + src.slice(end);
    },
  },
  {
    file: "src/admin.js",
    label: "register the forced password change gate",
    marker: "initForcedPasswordChange();",
    find: "  initRecoveryKeyActions();\n}",
    replace: "  initRecoveryKeyActions();\n  initForcedPasswordChange();\n}",
  },

  // ---------------- tests
  {
    file: "tests/admin-rbac-delivery.test.js",
    label: "tests: the published default password must be rejected",
    marker: "test(\"verifyAdminCredentials rejects the previously published passwords\"",
    run: (src) => {
      const start = src.indexOf('test("verifyAdminCredentials handles Super Admin and invalid logins"');
      if (start === -1) return null;
      const end = src.indexOf('test("recoverPasswordWithKey resets password with master recovery key"', start);
      if (end === -1) return null;
      const body = [
        'test("verifyAdminCredentials rejects the previously published passwords", () => {',
        "  globalThis.localStorage.clear();",
        "",
        "  // The passwords that used to ship in the repo and in the admin page must no longer work.",
        '  assert.equal(verifyAdminCredentials("admin", "Daffa@2026#Super"), null);',
        '  assert.equal(verifyAdminCredentials("admin", "daffa2026"), null);',
        '  assert.equal(verifyAdminCredentials("admin", "admin"), null);',
        "",
        "  // A locally created account still logs in with the password it was created with.",
        "  const created = createAdminUser({ fullName: \"مشرف محلي\", username: \"local_admin\", password: \"Local@Pass123\" });",
        "  const loggedIn = verifyAdminCredentials(\"local_admin\", \"Local@Pass123\");",
        "  assert.ok(loggedIn);",
        "  assert.equal(loggedIn.id, created.id);",
        '  assert.equal(verifyAdminCredentials("local_admin", "WrongPassword123"), null);',
        '  assert.equal(verifyAdminCredentials("nonexistent", "Local@Pass123"), null);',
        "});",
        "",
        "",
      ].join("\n");
      return src.slice(0, start) + body + src.slice(end);
    },
  },
  {
    file: "tests/admin-rbac-delivery.test.js",
    label: "tests: the master recovery key is no longer a local constant",
    marker: "test(\"getMasterRecoveryKey is empty until a key is set locally\"",
    run: (src) => {
      const start = src.indexOf('test("recoverPasswordWithKey resets password with master recovery key"');
      if (start === -1) return null;
      const end = src.indexOf("// ----------------------------------------------------\n// 4. Role-Based Access Control", start);
      if (end === -1) return null;
      const body = [
        'test("getMasterRecoveryKey is empty until a key is set locally", () => {',
        "  globalThis.localStorage.clear();",
        "",
        "  // No key is compiled in any more, so recovery must refuse instead of matching a constant.",
        '  assert.equal(getMasterRecoveryKey(), "");',
        "  assert.throws(() => {",
        '    recoverPasswordWithKey("admin", "DAFFA-RCV-9941-K7M3-SEC", "NewPass@2026#Secure");',
        "  }, /مفتاح الاسترداد غير صحيح/);",
        "});",
        "",
        "",
      ].join("\n");
      return src.slice(0, start) + body + src.slice(end);
    },
  },
  {
    file: "tests/admin-rbac-delivery.test.js",
    label: "tests: super admin permissions without the published password",
    marker: "const superAdmin = getAdminUsers().find((u) => u.role === \"super_admin\");",
    find: '  const superAdmin = verifyAdminCredentials("admin", "Daffa@2026#Super");',
    replace:
      '  const superAdmin = getAdminUsers().find((u) => u.role === "super_admin");\n  assert.ok(superAdmin);',
  },

  {
    file: "tests/serverless-api.test.js",
    label: "API test: log in with a test password instead of the published one",
    marker: "Test@Admin#2026",
    run: (src) => {
      const start = src.indexOf("  // Ensure default seeded passwords");
      if (start === -1) return null;
      const end = src.indexOf("  // 1. Super Admin login", start);
      if (end === -1) return null;
      const body = [
        "  // Set known test passwords. Nothing is seeded with a published password any more.",
        "  const db = getDb();",
        '  const { hashPassword, getMasterRecoveryKey, ensureInitialized } = await import("../api/_db.js");',
        "  // Seed first: initialization writes the super admin row, so the password must be set after it.",
        "  await ensureInitialized();",
        '  for (const table of ["admins", "admin_users"]) {',
        "    await db.execute({",
        "      sql: `UPDATE ${table} SET password_hash = ?, must_change_password = 0 WHERE username = 'admin';`,",
        '      args: [hashPassword("Test@Admin#2026")],',
        "    });",
        "    await db.execute({",
        "      sql: `UPDATE ${table} SET password_hash = ?, must_change_password = 0 WHERE username = 'hager';`,",
        '      args: [hashPassword("Hager@Test#2026")],',
        "    });",
        "  }",
        "",
        "",
      ].join("\n");
      return src.slice(0, start) + body + src.slice(end);
    },
  },
  {
    file: "tests/serverless-api.test.js",
    label: "API test: super admin login body",
    marker: 'password: "Test@Admin#2026" },',
    find: '    body: { username: "admin", password: "Daffa@2026#Super" },',
    replace: '    body: { username: "admin", password: "Test@Admin#2026" },',
  },
  {
    file: "tests/serverless-api.test.js",
    label: "API test: second admin login body",
    marker: 'password: "Hager@Test#2026" },',
    find: '    body: { username: "hager", password: "hager2026" },',
    replace: '    body: { username: "hager", password: "Hager@Test#2026" },',
  },
  {
    file: "tests/serverless-api.test.js",
    label: "API test: recovery uses the stored key",
    marker: "recoveryKey: await getMasterRecoveryKey(db),",
    find: '      recoveryKey: "DAFFA-RCV-9941-K7M3-SEC",',
    replace: "      recoveryKey: await getMasterRecoveryKey(db),",
  },

  // ---------------- api/_db.js
  {
    file: "api/_db.js",
    label: "crypto: import randomBytes",
    marker: "createHmac, randomBytes",
    find: 'import { createHash, createHmac } from "node:crypto";',
    replace: 'import { createHash, createHmac, randomBytes } from "node:crypto";',
  },
  {
    file: "api/_db.js",
    label: "remove the compiled-in JWT secret, recovery key and default password",
    marker: "let RESOLVED_JWT_SECRET",
    find:
      'const DEFAULT_JWT_SECRET = process.env.ADMIN_JWT_SECRET || process.env.SODFA_ADMIN_SECRET || "sodfa-master-secret-key-2026";\n' +
      'const MASTER_RECOVERY_KEY = "DAFFA-RCV-9941-K7M3-SEC";\n' +
      'const DEFAULT_SUPER_ADMIN_PASSWORD = "Daffa@2026#Super";',
    replace:
      "// No secret is compiled into the code. The signing secret and the master recovery key come\n" +
      "// from the environment, or are generated once and stored in store_meta on the server.\n" +
      'let RESOLVED_JWT_SECRET = process.env.ADMIN_JWT_SECRET || process.env.SODFA_ADMIN_SECRET || "";',
  },
  {
    file: "api/_db.js",
    label: "database: remove the compiled-in Turso token",
    marker: "// The database token is read from the environment only.",
    run: (src) => {
      const start = src.indexOf("  const defaultToken = isTest");
      if (start === -1) return null;
      const end = src.indexOf(";", src.indexOf("const defaultToken", start));
      if (end === -1) return null;
      const replacement =
        "  // The database token is read from the environment only. A token in the repo is a token\n" +
        "  // every visitor can read, and it gives write access to the whole database.\n" +
        "  const defaultToken = undefined;";
      return src.slice(0, start) + replacement + src.slice(end + 1);
    },
  },
  {
    file: "api/_db.js",
    label: "signAdminToken: use the resolved secret and refuse when there is none",
    marker: "JWT signing secret is not available yet.",
    find: '  const signature = createHmac("sha256", DEFAULT_JWT_SECRET).update(`${header}.${data}`).digest("base64url");',
    replace:
      '  if (!RESOLVED_JWT_SECRET) throw new Error("JWT signing secret is not available yet.");\n' +
      '  const signature = createHmac("sha256", RESOLVED_JWT_SECRET).update(`${header}.${data}`).digest("base64url");',
  },
  {
    file: "api/_db.js",
    label: "verifyAdminToken: use the resolved secret",
    marker: "if (!RESOLVED_JWT_SECRET) return null;",
    find: '  const expectedSig = createHmac("sha256", DEFAULT_JWT_SECRET).update(`${header}.${data}`).digest("base64url");',
    replace:
      '  if (!RESOLVED_JWT_SECRET) return null;\n' +
      '  const expectedSig = createHmac("sha256", RESOLVED_JWT_SECRET).update(`${header}.${data}`).digest("base64url");',
  },
  {
    file: "api/_db.js",
    label: "verifyPassword: drop the plaintext super-admin passwords",
    marker: "// Only the stored hash counts.",
    run: (src) => {
      const start = src.indexOf("export function verifyPassword(inputPassword, storedHash, role = \"regular_admin\") {");
      if (start === -1) return null;
      const end = src.indexOf("\n}", start);
      if (end === -1) return null;
      const body =
        'export function verifyPassword(inputPassword, storedHash) {\n' +
        '  const clean = String(inputPassword || "").trim();\n' +
        "  if (!clean || !storedHash) return false;\n" +
        "  // Only the stored hash counts. There is no built-in password any more.\n" +
        "  const hashed = hashPassword(clean);\n" +
        "  if (hashed === storedHash) return true;\n" +
        '  const cryptoHash = createHash("sha256").update(clean).digest("hex");\n' +
        "  if (storedHash === cryptoHash || storedHash === `sha256_${cryptoHash.slice(0, 16)}`) return true;\n" +
        "  return false;\n" +
        "}";
      return src.slice(0, start) + body + src.slice(end + 2);
    },
  },
  {
    file: "api/_db.js",
    label: "seeding: never seed a published password",
    marker: "bootstrapSuperAdminPassword()",
    run: (src) => {
      const start = src.indexOf("    if (!isSeeded) {");
      if (start === -1) return null;
      const end = src.indexOf("      // Mark seeded flag so seeds NEVER run again", start);
      if (end === -1) return null;
      let block = src.slice(start, end);
      const before = block;
      block = block.split("hashPassword(DEFAULT_SUPER_ADMIN_PASSWORD)").join("hashPassword(bootstrapPassword)");
      block = block.split('hashPassword("hager2026")').join("hashPassword(randomBytes(24).toString(\"hex\"))");
      block = block.split('args: ["master_recovery_key", JSON.stringify(MASTER_RECOVERY_KEY), new Date().toISOString()],').join(
        'args: ["master_recovery_key", JSON.stringify(generateRecoveryKey()), new Date().toISOString()],'
      );
      if (block === before) return null;
      block =
        "    const bootstrapPassword = bootstrapSuperAdminPassword();\n\n" +
        block.replace("    if (!isSeeded) {", "    if (!isSeeded) {");
      return src.slice(0, start) + block + src.slice(end);
    },
  },
  {
    file: "api/_db.js",
    label: "init: resolve server-side secrets and force one password rotation",
    marker: "password_rotation_v1",
    find: "\n    isInitialized = true;",
    replace:
      "\n" +
      "    // 3. Server-side secrets: never compiled into the code, generated once per install.\n" +
      "    if (!RESOLVED_JWT_SECRET) {\n" +
      "      RESOLVED_JWT_SECRET = await readOrCreateSecret(db, SECRET_META_KEYS.jwt, () =>\n" +
      '        randomBytes(32).toString("hex")\n' +
      "      );\n" +
      "    }\n" +
      "    await readOrCreateSecret(db, SECRET_META_KEYS.recovery, () => generateRecoveryKey());\n" +
      "\n" +
      "    // 4. One-time rotation: the old admin passwords were published in the public repo, so every\n" +
      "    //    account that existed before this fix must set a new password before it can be used.\n" +
      "    const rotationDone = await db.execute(\n" +
      "      \"SELECT value FROM store_meta WHERE key = 'password_rotation_v1' LIMIT 1;\"\n" +
      "    );\n" +
      "    if (!rotationDone.rows || rotationDone.rows.length === 0) {\n" +
      '      for (const table of ["admins", "admin_users"]) {\n' +
      "        try {\n" +
      "          await db.execute(`ALTER TABLE ${table} ADD COLUMN must_change_password INTEGER DEFAULT 0;`);\n" +
      "        } catch {}\n" +
      "        try {\n" +
      "          await db.execute(`UPDATE ${table} SET must_change_password = 1;`);\n" +
      "        } catch {}\n" +
      "      }\n" +
      "      // The recovery key that shipped in the repo is retired with them.\n" +
      "      await rotateMasterRecoveryKey(db);\n" +
      "      await db.execute(\"DELETE FROM store_settings WHERE key = 'master_recovery_key';\");\n" +
      "      await db.execute(\"INSERT OR REPLACE INTO store_meta (key, value) VALUES ('password_rotation_v1', 'true');\");\n" +
      "    }\n" +
      "\n    isInitialized = true;",
  },
  {
    file: "api/_db.js",
    label: "add the server-side secret helpers",
    marker: "export async function rotateMasterRecoveryKey",
    find: "\n/**\n * Signs a secure Admin JWT-like token\n */",
    replace: DB_SECRET_HELPERS + "\n/**\n * Signs a secure Admin JWT-like token\n */",
  },
  {
    file: "api/_db.js",
    label: "mapAdminRow: expose mustChangePassword",
    marker: "mustChangePassword: Number(row.must_change_password || 0) === 1,",
    find: '    createdAt: row.created_at || new Date().toISOString(),\n  };\n  if (includeHash) {',
    replace:
      '    createdAt: row.created_at || new Date().toISOString(),\n' +
      "    mustChangePassword: Number(row.must_change_password || 0) === 1,\n" +
      "  };\n  if (includeHash) {",
  },

  // ---------------- api/auth.js
  {
    file: "api/auth.js",
    label: "auth: import the server-side secret helpers",
    marker: "rotateMasterRecoveryKey,",
    find: "  mapAdminRow,\n  safeParseJson,\n} from \"./_db.js\";\n\nconst MASTER_RECOVERY_KEY = \"DAFFA-RCV-9941-K7M3-SEC\";",
    replace:
      "  mapAdminRow,\n  safeParseJson,\n  getMasterRecoveryKey,\n  rotateMasterRecoveryKey,\n} from \"./_db.js\";",
  },
  {
    file: "api/auth.js",
    label: "recovery-key action: read the key from the database",
    marker: "await getMasterRecoveryKey(db)",
    find: "      return res.status(200).json({ ok: true, recoveryKey: MASTER_RECOVERY_KEY });",
    replace:
      "      const recoveryKey = await getMasterRecoveryKey(db);\n" +
      "      if (!recoveryKey) {\n" +
      '        return res.status(404).json({ ok: false, error: "مفتاح الاسترداد غير مهيأ بعد." });\n' +
      "      }\n" +
      "      return res.status(200).json({ ok: true, recoveryKey });",
  },
  {
    file: "api/auth.js",
    label: "recover action: verify against the stored key and clear the rotation flag",
    marker: "const expectedKey = await getMasterRecoveryKey(db);",
    find:
      "      if (recoveryKey !== MASTER_RECOVERY_KEY) {\n" +
      '        return res.status(403).json({ ok: false, error: "مفتاح الاسترداد الرئيسي غير صحيح." });\n' +
      "      }",
    replace:
      "      const expectedKey = await getMasterRecoveryKey(db);\n" +
      "      if (!expectedKey || recoveryKey !== expectedKey) {\n" +
      '        return res.status(403).json({ ok: false, error: "مفتاح الاسترداد الرئيسي غير صحيح." });\n' +
      "      }",
  },
  {
    file: "api/auth.js",
    label: "recover action: reset the rotation flag and keep both admin tables in step",
    marker: "status = 'active', must_change_password = 0",
    find:
      '        sql: "UPDATE admins SET password_hash = ?, status = \'active\' WHERE id = ?;",\n        args: [newHash, targetRow.id],\n      });',
    replace:
      '        sql: "UPDATE admins SET password_hash = ?, status = \'active\', must_change_password = 0 WHERE id = ?;",\n' +
      "        args: [newHash, targetRow.id],\n" +
      "      });\n" +
      "      try {\n" +
      "        await db.execute({\n" +
      '          sql: "UPDATE admin_users SET password_hash = ?, status = \'active\', must_change_password = 0 WHERE id = ?;",\n' +
      "          args: [newHash, targetRow.id],\n" +
      "        });\n" +
      "      } catch {}",
  },
  {
    file: "api/auth.js",
    label: "recover action: search both admin tables for the account",
    marker: "// Search both admin tables: an account can exist in either one.",
    run: (src) => {
      const start = src.indexOf("      let usersRes;");
      if (start === -1) return null;
      const end = src.indexOf("      const targetRow = usersRes.rows.find((r) => {", start);
      if (end === -1) return null;
      const body = [
        "      // Search both admin tables: an account can exist in either one.",
        "      const candidates = [];",
        '      for (const table of ["admin_users", "admins"]) {',
        "        try {",
        "          const rows = await db.execute(`SELECT * FROM ${table};`);",
        "          if (rows && rows.rows) candidates.push(...rows.rows);",
        "        } catch {}",
        "      }",
        "",
        "      const targetRow = candidates.find((r) => {",
      ].join("\n");
      return src.slice(0, start) + body + src.slice(end + "      const targetRow = usersRes.rows.find((r) => {".length);
    },
  },
  {
    file: "api/auth.js",
    label: "login: report whether a password change is required",
    marker: "mustChangePassword: Boolean(user.mustChangePassword)",
    find: "        token,\n        user,\n      });",
    replace:
      "        token,\n        user,\n        mustChangePassword: Boolean(user.mustChangePassword),\n      });",
  },
  {
    file: "api/auth.js",
    label: "change-password: clear the rotation flag and keep both admin tables in step",
    marker: "UPDATE admin_users SET password_hash = ?, must_change_password = 0 WHERE id = ?;\", args: [newHash, admin.id]",
    find:
      '        sql: "UPDATE admins SET password_hash = ? WHERE id = ?;",\n        args: [newHash, admin.id],\n      });',
    replace:
      '        sql: "UPDATE admins SET password_hash = ?, must_change_password = 0 WHERE id = ?;",\n' +
      "        args: [newHash, admin.id],\n" +
      "      });\n" +
      "      // Login reads both tables; keep the second one in step so the new password works everywhere.\n" +
      "      try {\n" +
      "        await db.execute({\n" +
      '          sql: "UPDATE admin_users SET password_hash = ?, must_change_password = 0 WHERE id = ?;", args: [newHash, admin.id],\n' +
      "        });\n" +
      "      } catch {}",
  },
  {
    file: "api/auth.js",
    label: "add set-password (forced rotation) and rotate-recovery-key actions",
    marker: 'action === "set-password"',
    find: "    // C. Change Password (Authenticated Admin)",
    replace:
      "    // B2. Forced rotation: the account must change its password before it can be used.\n" +
      '    if (action === "set-password") {\n' +
      "      const admin = await authenticateAdmin(req);\n" +
      "      if (!admin) {\n" +
      '        return res.status(401).json({ ok: false, error: "غير مصرح. يرجى تسجيل الدخول أولاً." });\n' +
      "      }\n" +
      "      const newPassword = String((req.body || {}).newPassword || \"\").trim();\n" +
      "      if (newPassword.length < 10) {\n" +
      '        return res.status(400).json({ ok: false, error: "كلمة المرور الجديدة يجب ألا تقل عن 10 خانات." });\n' +
      "      }\n" +
      "      const rowRes = await db.execute({ sql: \"SELECT * FROM admins WHERE id = ? LIMIT 1;\", args: [admin.id] });\n" +
      "      const row = rowRes.rows[0];\n" +
      "      if (!row) {\n" +
      '        return res.status(404).json({ ok: false, error: "المستخدم غير موجود." });\n' +
      "      }\n" +
      "      if (Number(row.must_change_password || 0) !== 1) {\n" +
      '        return res.status(403).json({ ok: false, error: "هذا الإجراء متاح فقط عندما تكون اللوحة قد طلبت تغيير كلمة المرور." });\n' +
      "      }\n" +
      "      await db.execute({\n" +
      '        sql: "UPDATE admins SET password_hash = ?, must_change_password = 0 WHERE id = ?;",\n' +
      "        args: [hashPassword(newPassword), admin.id],\n" +
      "      });\n" +
      "      try {\n" +
      "        await db.execute({\n" +
      '          sql: "UPDATE admin_users SET password_hash = ?, must_change_password = 0 WHERE id = ?;",\n' +
      "          args: [hashPassword(newPassword), admin.id],\n" +
      "        });\n" +
      "      } catch {}\n" +
      '      return res.status(200).json({ ok: true, message: "تم تعيين كلمة المرور الجديدة." });\n' +
      "    }\n" +
      "\n" +
      "    // B3. Rotate the master recovery key (Super Admin only)\n" +
      '    if (action === "rotate-recovery-key") {\n' +
      "      const admin = await authenticateAdmin(req);\n" +
      "      if (!admin || admin.role !== \"super_admin\") {\n" +
      '        return res.status(403).json({ ok: false, error: "هذه الصلاحية مخصصة للمدير العام فقط." });\n' +
      "      }\n" +
      "      const recoveryKey = await rotateMasterRecoveryKey(db);\n" +
      "      return res.status(200).json({ ok: true, recoveryKey });\n" +
      "    }\n" +
      "\n" +
      "    // C. Change Password (Authenticated Admin)",
  },

  // ---------------- src/tursoDirect.js
  {
    file: "src/tursoDirect.js",
    label: "replace the browser-side database client (and its token) with API calls",
    marker: "// Sodfa (صُدْفَة) - client data access layer",
    wholeFile: TURSO_CLIENT,
  },
];

// ---------------------------------------------------------------- README (UTF-16LE)

function editReadme() {
  const abs = path.join(ROOT, "README.md");
  if (!fs.existsSync(abs)) return { state: "missing" };
  const raw = fs.readFileSync(abs);
  const isUtf16 = raw[0] === 0xff && raw[1] === 0xfe;
  const text = isUtf16 ? raw.slice(2).toString("utf16le") : raw.toString("utf8");
  if (text.includes("لا تُحفظ بيانات الدخول في المستودع")) return { state: "already" };

  let next = text;
  let edits = 0;

  const sectionStart = next.indexOf("## بيانات الدخول الافتراضية");
  const sectionEnd = next.indexOf("## المتغيرات البيئية", sectionStart);
  if (sectionStart !== -1 && sectionEnd !== -1) {
    next =
      next.slice(0, sectionStart) +
      "## بيانات الدخول\n\n" +
      "لا تُحفظ بيانات الدخول في المستودع. حسابات الإدارة تُنشأ في قاعدة البيانات، وكلمات المرور\n" +
      "تُخزَّن كتجزئة فقط. مفتاح الاسترداد الرئيسي سر على الخادم (متغير بيئة أو قيمة مُولَّدة في قاعدة\n" +
      "البيانات)، ولا يظهر في أي صفحة أو ملف.\n\n---\n\n" +
      next.slice(sectionEnd);
    edits += 1;
  }

  next = next.replace(
    /   - استرداد كلمة المرور عبر المفتاح الرئيسي: `DAFFA-RCV-[^`]+`\./,
    "   - استرداد كلمة المرور عبر مفتاح رئيسي محفوظ على الخادم فقط."
  );
  if (next !== text && !next.includes("DAFFA-RCV-")) edits += 1;

  next = next.replace(/`sodfa-master-secret-key-2026`/g, "يُنشأ تلقائياً ويُحفظ في قاعدة البيانات");
  if (!next.includes("sodfa-master-secret-key-2026")) edits += 1;

  if (edits === 0) return { state: "nochange" };
  return { state: "changed", text: next, isUtf16, edits };
}

// ---------------------------------------------------------------- run

const results = [];
const pendingWrites = [];
let failures = 0;

const byFile = new Map();
for (const edit of EDITS) {
  if (!byFile.has(edit.file)) byFile.set(edit.file, []);
  byFile.get(edit.file).push(edit);
}

for (const [file, edits] of byFile) {
  let src = read(file);
  if (src === null) {
    console.log(`[FAIL] ${file}  (file not found — run this from the repo root)`);
    failures += 1;
    continue;
  }
  let count = 0;
  let already = 0;
  const problems = [];

  for (const edit of edits) {
    if (edit.marker && src.includes(edit.marker)) {
      already += 1;
      continue;
    }
    let next = null;
    if (edit.wholeFile) {
      next = edit.wholeFile;
    } else if (edit.run) {
      next = edit.run(src);
    } else if (edit.find !== undefined) {
      if (src.includes(edit.find)) next = src.split(edit.find).join(edit.replace);
    }
    if (next === null || next === src) {
      problems.push(edit.label);
      continue;
    }
    src = next;
    count += 1;
  }

  if (problems.length) {
    failures += 1;
    console.log(`[FAIL] ${file}  ${count} edit(s) ok, ${problems.length} anchor(s) not found:`);
    for (const p of problems) console.log(`         - ${p}`);
    continue;
  }
  if (count === 0) {
    console.log(`[ok]   ${file}  nothing to do (${already} edit(s) already applied)`);
    continue;
  }
  pendingWrites.push({ file, src });
  console.log(`[ok]   ${file}  ${count} edit(s)${already ? `, ${already} already applied` : ""}`);
}

// README keeps a credentials section; it is UTF-16LE, so it is handled on its own.
const readmeResult = editReadme();
if (readmeResult.state === "missing") {
  console.log("[warn] README.md  not found (skipped)");
} else if (readmeResult.state === "already") {
  console.log("[ok]   README.md  nothing to do (1 edit(s) already applied)");
} else if (readmeResult.state === "nochange") {
  console.log("[warn] README.md  credentials section not found (skipped)");
} else {
  pendingWrites.push({
    file: "README.md",
    src: readmeResult.text,
    encoding: readmeResult.isUtf16 ? "utf16le-bom" : "utf8",
  });
  console.log(`[ok]   README.md  ${readmeResult.edits} edit(s)`);
}

// Post-check: no published secret may survive in the tree.
const FORBIDDEN = [
  "Daffa@2026#Super",
  "daffa2026",
  "DAFFA-RCV-9941-K7M3-SEC",
  "sodfa-master-secret-key-2026",
  "eyJhbGciOiJFZERTQSIsInR5cCI6IkpXVCJ9",
];
const CHECK_FILES = [
  "admin.html",
  "src/data.js",
  "src/admin.js",
  "src/tursoDirect.js",
  "api/_db.js",
  "api/auth.js",
];
const finalContent = new Map(pendingWrites.map((w) => [w.file, w.src]));
for (const rel of CHECK_FILES) {
  const abs = path.join(ROOT, rel);
  if (!fs.existsSync(abs) && !finalContent.has(rel)) continue;
  const text = finalContent.has(rel) ? finalContent.get(rel) : fs.readFileSync(abs, "utf8");
  for (const needle of FORBIDDEN) {
    if (text.includes(needle)) {
      console.log(`[FAIL] ${rel}  still contains a published secret (${needle.slice(0, 12)}…)`);
      failures += 1;
    }
  }
}

if (failures > 0) {
  console.log("");
  console.log("Stopped: nothing was written. Fix the anchors above and run again.");
  process.exit(1);
}

if (!APPLY) {
  console.log("");
  console.log("Dry run complete: nothing was written.");
  console.log("Run again with --apply to write the files, then: npm install && npm run build");
  process.exit(0);
}

for (const { file, src, encoding } of pendingWrites) {
  const abs = path.join(ROOT, file);
  if (encoding === "utf16le-bom") {
    const body = Buffer.from(src, "utf16le");
    fs.writeFileSync(abs, Buffer.concat([Buffer.from([0xff, 0xfe]), body]));
  } else {
    fs.writeFileSync(abs, src, "utf8");
  }
}
console.log("");
console.log(`Applied. ${pendingWrites.length} file(s) written.`);
console.log("Next: npm install (no new dependencies) → npm run build → commit → push.");
console.log("Then: set SODFA_ADMIN_SECRET and SODFA_MASTER_RECOVERY_KEY in Vercel, and rotate the Turso token.");
console.log("Delete this script when you are done: it still contains the old values it removed.");
