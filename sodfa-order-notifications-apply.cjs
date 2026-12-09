#!/usr/bin/env node
/**
 * Sodfa (صُدْفَة) — order notifications, script 2 of 2
 *
 * Turns the order-alert code that was already in the project into something the owner can
 * actually use: a settings screen for Telegram and email, a test button, in-panel alerts for
 * every new order, and orders that are read from the server instead of the browser cache.
 *
 *   node sodfa-order-notifications-apply.cjs --dry-run
 *   node sodfa-order-notifications-apply.cjs --apply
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

function read(rel) {
  const abs = path.join(ROOT, rel);
  if (!fs.existsSync(abs)) return null;
  return fs.readFileSync(abs, "utf8");
}

// ---------------------------------------------------------------- new code

const ADMIN_HTML_BELL = `        <button id="admin-notif-bell" class="admin-button admin-button-quiet" type="button" aria-label="إشعارات الطلبات الجديدة">
          🔔 <span id="admin-notif-badge" class="nav-counter-badge" hidden>0</span>
        </button>
`;

const ADMIN_HTML_TAB_BUTTON = `          <button class="admin-tab-btn" type="button" data-tab="notifications" data-permission="manage_delivery_settings" role="tab" aria-selected="false">
            🔔 إشعارات الطلبات
          </button>
`;

const ADMIN_HTML_TAB = `        <!-- TAB: ORDER NOTIFICATIONS -->
        <section id="tab-notifications" class="admin-tab-content">
          <div class="settings-card">
            <div class="settings-card-header">
              <span class="admin-kicker">تنبيهات الطلبات</span>
              <h2>إشعارات الطلبات الجديدة</h2>
              <p>اختر كيف يصلك تنبيه بكل طلب جديد مع تفاصيله: تيليجرام على الموبايل، أو بريد إلكتروني، مع تنبيه فوري داخل اللوحة.</p>
            </div>

            <form id="notifications-settings-form" class="settings-form-layout">
              <div class="notification-channel-box">
                <h3 style="margin:0 0 10px; font-size:15px; color:var(--teal-950);">تيليجرام (الأسرع للموبايل)</h3>
                <label class="checkbox-label" style="margin-bottom:10px;">
                  <input type="checkbox" id="setting-telegram-enabled" />
                  <span>إرسال رسالة تيليجرام عند كل طلب جديد</span>
                </label>
                <div class="form-row-2">
                  <label class="form-field">
                    <span>رمز البوت (Bot Token)</span>
                    <input id="setting-telegram-token" type="password" placeholder="محفوظ مسبقاً — اتركه فارغاً للإبقاء عليه" dir="ltr" autocomplete="off" />
                  </label>
                  <label class="form-field">
                    <span>معرّف المحادثة (Chat ID)</span>
                    <input id="setting-telegram-chat" type="text" placeholder="محفوظ مسبقاً — اتركه فارغاً للإبقاء عليه" dir="ltr" />
                  </label>
                </div>
                <small class="field-hint" style="display:block; margin-top:6px;">
                  من تيليجرام: افتح <code>@BotFather</code> واعمل بوت جديد وخد الرمز، ابعت له أي رسالة، وبعدين افتح
                  <code>api.telegram.org/bot&lt;الرمز&gt;/getUpdates</code> وخد <code>chat.id</code>.
                </small>
              </div>

              <div class="notification-channel-box" style="margin-top:16px;">
                <h3 style="margin:0 0 10px; font-size:15px; color:var(--teal-950);">بريد إلكتروني</h3>
                <label class="checkbox-label" style="margin-bottom:10px;">
                  <input type="checkbox" id="setting-email-enabled" />
                  <span>إرسال إشعار بالبريد عند كل طلب جديد</span>
                </label>
                <div class="form-row-2">
                  <label class="form-field">
                    <span>البريد الذي يصله الإشعار</span>
                    <input id="setting-notification-email" type="email" placeholder="you@example.com" dir="ltr" />
                  </label>
                  <label class="form-field">
                    <span>مفتاح Web3Forms</span>
                    <input id="setting-web3forms-key" type="password" placeholder="محفوظ مسبقاً — اتركه فارغاً للإبقاء عليه" dir="ltr" autocomplete="off" />
                  </label>
                </div>
                <small class="field-hint" style="display:block; margin-top:6px;">
                  المفتاح المجاني من web3forms.com يُرسل الإشعار إلى البريد المكتوب هنا.
                </small>
              </div>

              <div class="notification-channel-box" style="margin-top:16px;">
                <h3 style="margin:0 0 10px; font-size:15px; color:var(--teal-950);">تنبيه داخل اللوحة والمتصفح</h3>
                <p style="margin:0 0 10px; font-size:12.5px; color:var(--ink-muted);">
                  اللوحة تسأل الخادم عن الطلبات الجديدة كل 30 ثانية، وتظهر تنبيهًا بالطلب وتفاصيله. لتشغيل تنبيه المتصفح
                  (يظهر حتى لو اللوحة في الخلفية) اضغط الزر أدناه ووافق على الإذن.
                </p>
                <button type="button" id="btn-enable-desktop-notif" class="admin-button admin-button-secondary">
                  تفعيل تنبيهات المتصفح
                </button>
              </div>

              <div class="form-actions-row" style="display:flex; gap:10px; flex-wrap:wrap; margin-top:16px;">
                <button class="admin-button admin-button-primary" type="submit">
                  حفظ إعدادات الإشعارات <span aria-hidden="true">✓</span>
                </button>
                <button type="button" id="btn-test-notification" class="admin-button admin-button-secondary">
                  إرسال إشعار تجريبي
                </button>
              </div>

              <div id="notification-test-output" class="form-feedback" hidden></div>
            </form>
          </div>
        </section>

`;

const ADMIN_JS_NOTIFICATIONS = `
// ----------------------------------------------------
// Order notifications (new-order alerts for the owner)
// ----------------------------------------------------
let knownOrderIds = new Set();
let notificationPollTimer = null;
let notificationsPrimed = false;

function notificationDetailsText(order) {
  const items = Array.isArray(order.items)
    ? order.items.map((i) => \`\${i.name} × \${i.quantity}\`).join("، ")
    : "";
  const total = typeof formatEgpNumber === "function" ? formatEgpNumber(order.totalAmount) : order.totalAmount;
  return [
    \`#\${order.id} — \${order.customerName || "عميل"}\`,
    order.phone ? \`هاتف: \${order.phone}\` : "",
    order.governorate ? \`\${order.governorate} — \${order.city || ""}\` : "",
    order.address ? \`العنوان: \${order.address}\` : "",
    items ? \`القطع: \${items}\` : "",
    \`الإجمالي: \${total} ج.م\`,
    order.notes ? \`ملاحظات: \${order.notes}\` : "",
  ].filter(Boolean).join("\\n");
}

function playNotificationTone() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.value = 880;
    gain.gain.value = 0.06;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    setTimeout(() => {
      osc.stop();
      ctx.close().catch(() => {});
    }, 220);
  } catch {}
}

function showNewOrderAlert(order) {
  const details = notificationDetailsText(order);
  showToast(\`طلب جديد 🔔 \${details.replace(/\\n/g, " • ")}\`);
  playNotificationTone();
  if ("Notification" in window && Notification.permission === "granted") {
    try {
      new Notification(\`طلب جديد #\${order.id}\`, {
        body: details,
        icon: "/sodfa-icon-v3.png",
        tag: \`sodfa-order-\${order.id}\`,
      });
    } catch {}
  }
}

function updateNotificationBadge(count) {
  const badge = $("#admin-notif-badge");
  if (!badge) return;
  const unread = orders.filter((o) => !o.isRead).length;
  const value = Number.isFinite(count) ? count : unread;
  if (value > 0) {
    badge.textContent = String(value);
    badge.hidden = false;
  } else {
    badge.hidden = true;
  }
}

async function pollNewOrders() {
  const session = getCurrentSession();
  if (!session || !session.token) return;
  if (typeof document !== "undefined" && document.visibilityState === "hidden") return;

  const list = await fetchOrdersDirectFromTurso();
  if (!Array.isArray(list) || list.length === 0) return;

  if (!notificationsPrimed) {
    // First read after login only records what is already there; no alert storm for old orders.
    list.forEach((o) => knownOrderIds.add(String(o.id)));
    notificationsPrimed = true;
    orders = list;
    saveOrders(orders);
    updateOrdersBadge();
    updateNotificationBadge();
    return;
  }

  const fresh = list.filter((o) => !knownOrderIds.has(String(o.id)));
  list.forEach((o) => knownOrderIds.add(String(o.id)));
  if (fresh.length === 0) return;

  orders = list;
  saveOrders(orders);
  updateOrdersBadge();
  updateNotificationBadge(fresh.length);
  fresh
    .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))
    .forEach((order) => showNewOrderAlert(order));

  const ordersTab = $("#tab-orders");
  if (ordersTab && ordersTab.classList.contains("is-active")) {
    renderOrdersList();
  }
}

function initOrderNotifications() {
  const bell = $("#admin-notif-bell");
  bell?.addEventListener("click", () => {
    switchTab("orders");
  });

  const enableBtn = $("#btn-enable-desktop-notif");
  enableBtn?.addEventListener("click", async () => {
    if (!("Notification" in window)) {
      showToast("هذا المتصفح لا يدعم تنبيهات النظام.", true);
      return;
    }
    const permission = await Notification.requestPermission();
    if (permission === "granted") {
      showToast("تم تفعيل تنبيهات المتصفح ✓");
      new Notification("صُدْفَة", { body: "من هنا سيصلك تنبيه بكل طلب جديد.", icon: "/sodfa-icon-v3.png" });
    } else {
      showToast("لم يتم منح الإذن. يمكنك تفعيله من إعدادات المتصفح.", true);
    }
  });

  pollNewOrders();
  if (notificationPollTimer) clearInterval(notificationPollTimer);
  notificationPollTimer = setInterval(pollNewOrders, 30000);

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") pollNewOrders();
  });
}

function populateNotificationSettings() {
  const settings = getStoreSettings();
  const tgEnabled = $("#setting-telegram-enabled");
  if (tgEnabled) tgEnabled.checked = Boolean(settings.telegramNotificationsEnabled);
  const emailEnabled = $("#setting-email-enabled");
  if (emailEnabled) emailEnabled.checked = Boolean(settings.emailNotificationsEnabled);
  const email = $("#setting-notification-email");
  if (email) email.value = settings.notificationEmail || "";
  ["#setting-telegram-token", "#setting-telegram-chat", "#setting-web3forms-key"].forEach((sel) => {
    const el = $(sel);
    if (el) el.value = "";
  });
}

async function handleNotificationsSubmit(e) {
  e.preventDefault();
  const out = $("#notification-test-output");
  if (out) out.hidden = true;

  const payload = {
    telegramNotificationsEnabled: Boolean($("#setting-telegram-enabled")?.checked),
    emailNotificationsEnabled: Boolean($("#setting-email-enabled")?.checked),
  };
  const token = $("#setting-telegram-token")?.value.trim();
  if (token) payload.telegramBotToken = token;
  const chat = $("#setting-telegram-chat")?.value.trim();
  if (chat) payload.telegramChatId = chat;
  const email = $("#setting-notification-email")?.value.trim();
  if (email) payload.notificationEmail = email;
  const web3formsKey = $("#setting-web3forms-key")?.value.trim();
  if (web3formsKey) payload.web3formsKey = web3formsKey;

  const saved = await saveSettingsDirectToTurso(payload);
  storeSettings = { ...storeSettings, ...payload };
  saveStoreSettings(storeSettings);

  if (out) {
    out.className = saved ? "form-feedback form-feedback-success" : "form-feedback form-feedback-error";
    out.textContent = saved
      ? "تم حفظ إعدادات الإشعارات ✓ استخدم زر الإشعار التجريبي للتأكد."
      : "تعذر حفظ الإعدادات على الخادم. تأكد من تسجيل الدخول والاتصال.";
    out.hidden = false;
  }
  showToast(saved ? "تم حفظ إعدادات الإشعارات ✓" : "تعذر حفظ إعدادات الإشعارات.", !saved);
}

async function handleTestNotification() {
  const out = $("#notification-test-output");
  const btn = $("#btn-test-notification");
  if (btn) {
    btn.disabled = true;
    btn.textContent = "جاري الإرسال... ⏳";
  }
  try {
    const session = getCurrentSession();
    const res = await fetch("/api/orders?action=test-notification", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(session && session.token ? { Authorization: \`Bearer \${session.token}\` } : {}),
      },
      body: JSON.stringify({}),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data || !data.ok) {
      throw new Error((data && data.error) || "تعذر إرسال الإشعار التجريبي.");
    }
    const lines = (data.results || []).map((r) => {
      const name = r.channel === "telegram" ? "تيليجرام" : "البريد";
      if (r.ok) return \`\${name}: تم الإرسال ✓\`;
      if (r.reason === "not_configured") return \`\${name}: غير مضبوط\`;
      return \`\${name}: فشل — \${r.error || "خطأ غير معروف"}\`;
    });
    if (out) {
      out.className = "form-feedback form-feedback-success";
      out.textContent = lines.join(" | ") || "لا توجد قنوات مضبوطة.";
      out.hidden = false;
    }
  } catch (err) {
    if (out) {
      out.className = "form-feedback form-feedback-error";
      out.textContent = err.message || "تعذر إرسال الإشعار التجريبي.";
      out.hidden = false;
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = "إرسال إشعار تجريبي";
    }
  }
}
`;

const API_ORDERS_SEND = `/**
 * Sends the new-order alert through every configured channel.
 * Returns one entry per channel so the admin panel can show what actually happened.
 */
async function sendOrderNotifications(order, db, options = {}) {
  const results = [];
  let settings = {};
  try {
    const settingsRes = await db.execute("SELECT value_json FROM store_settings WHERE key = 'general' LIMIT 1;");
    if (!settingsRes.rows[0]) return results;
    settings = safeParseJson(settingsRes.rows[0].value_json, {});
  } catch (err) {
    console.warn("Notification settings read error:", err?.message || err);
    return results;
  }

  const force = Boolean(options.force);
  const itemsLines = Array.isArray(order.items)
    ? order.items
        .map(
          (i) =>
            \`• <b>\${i.name}</b> × \${i.quantity} \${i.color || i.variant ? \`(\${i.color || i.variant})\` : ""} — \${(i.unitPrice || i.price) * i.quantity} ج.م\`
        )
        .join("\\n")
    : "";

  const telegramText =
    \`🔔 <b>طلب شراء جديد في متجر صُدْفَة</b>\\n\\n\` +
    \`<b>رقم الطلب:</b> <code>#\${order.id}</code>\\n\` +
    \`<b>العميل:</b> \${order.customerName}\\n\` +
    \`<b>الهاتف:</b> <code>\${order.phone}</code>\\n\` +
    \`<b>المحافظة:</b> \${order.governorate} — \${order.city}\\n\` +
    \`<b>العنوان:</b> \${order.address}\\n\\n\` +
    \`<b>المنتجات:</b>\\n\${itemsLines}\\n\\n\` +
    \`<b>الإجمالي:</b> <b>\${order.totalAmount} ج.م</b> (الدفع عند الاستلام)\\n\` +
    \`<b>الملاحظات:</b> \${order.notes || "لا توجد"}\`;

  // 1. Telegram
  const telegramOn = force
    ? Boolean(settings.telegramBotToken && settings.telegramChatId)
    : Boolean(settings.telegramNotificationsEnabled && settings.telegramBotToken && settings.telegramChatId);
  if (!telegramOn) {
    results.push({ channel: "telegram", ok: false, reason: "not_configured" });
  } else {
    try {
      const res = await fetch(\`https://api.telegram.org/bot\${encodeURIComponent(settings.telegramBotToken)}/sendMessage\`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chat_id: settings.telegramChatId, text: telegramText, parse_mode: "HTML" }),
      });
      const body = await res.json().catch(() => null);
      results.push(
        res.ok && body && body.ok
          ? { channel: "telegram", ok: true }
          : { channel: "telegram", ok: false, error: (body && body.description) || \`HTTP \${res.status}\` }
      );
    } catch (err) {
      results.push({ channel: "telegram", ok: false, error: err?.message || "network error" });
    }
  }

  // 2. Email through Web3Forms
  const emailOn = force
    ? Boolean(settings.web3formsKey)
    : Boolean(settings.emailNotificationsEnabled && settings.web3formsKey);
  if (!emailOn) {
    results.push({ channel: "email", ok: false, reason: "not_configured" });
  } else {
    try {
      const emailPayload = {
        access_key: settings.web3formsKey,
        subject: \`طلب شراء جديد #\${order.id} من متجر صُدْفَة\`,
        from_name: "متجر صُدْفَة للساعات",
        ...(settings.notificationEmail ? { email: settings.notificationEmail } : {}),
        order_id: order.id,
        customer_name: order.customerName,
        phone: order.phone,
        governorate: order.governorate,
        city: order.city,
        address: order.address,
        notes: order.notes,
        total: \`\${order.totalAmount} ج.م\`,
        items: Array.isArray(order.items)
          ? order.items.map((i) => \`\${i.name} (عدد: \${i.quantity}, سعر: \${i.unitPrice || i.price} ج.م)\`).join(" | ")
          : "",
      };
      const res = await fetch("https://api.web3forms.com/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(emailPayload),
      });
      const body = await res.json().catch(() => null);
      results.push(
        res.ok
          ? { channel: "email", ok: true }
          : { channel: "email", ok: false, error: (body && body.message) || \`HTTP \${res.status}\` }
      );
    } catch (err) {
      results.push({ channel: "email", ok: false, error: err?.message || "network error" });
    }
  }

  return results;
}
`;

const API_ORDERS_TEST_ACTION = `  // 0. Admin: send a test alert so the owner can confirm the channels work
  if (method === "POST" && String(req.query?.action || req.body?.action || "").toLowerCase() === "test-notification") {
    const admin = await authenticateAdmin(req);
    if (!admin) {
      return res.status(401).json({ ok: false, error: "غير مصرح. يرجى تسجيل الدخول." });
    }
    const now = new Date().toISOString();
    const sampleOrder = {
      id: "DAF-TEST",
      customerName: "عميل تجريبي",
      phone: "01000000000",
      governorate: "البحيرة",
      city: "دمنهور",
      address: "عنوان تجريبي للتأكد من وصول الإشعار",
      notes: "هذا إشعار تجريبي من لوحة الإدارة",
      totalAmount: 1500,
      items: [{ name: "ساعة صُدْفَة تجريبية", quantity: 1, unitPrice: 1500 }],
      deliveryTimeline: "خلال 2 إلى 4 أيام عمل",
      status: "new",
      isRead: false,
      createdAt: now,
      updatedAt: now,
    };
    const results = await sendOrderNotifications(sampleOrder, db, { force: true });
    return res.status(200).json({ ok: true, results });
  }

`;

// ---------------------------------------------------------------- edits

const EDITS = [
  // ---------------- api/store.js
  {
    file: "api/store.js",
    label: "public store payload: never expose notification credentials",
    marker: "const publicSettings = { ...generalSettings };",
    find: '    const generalSettings = settingsMap.get("general") || {};',
    replace:
      '    const generalSettings = settingsMap.get("general") || {};\n' +
      "    // Visitors must never receive notification credentials or tokens with the storefront data.\n" +
      "    const publicSettings = { ...generalSettings };\n" +
      "    for (const secretKey of [\n" +
      '      "web3formsKey",\n' +
      '      "telegramBotToken",\n' +
      '      "telegramChatId",\n' +
      '      "notificationEmail",\n' +
      '      "githubToken",\n' +
      '      "githubPat",\n' +
      "    ]) {\n" +
      "      delete publicSettings[secretKey];\n" +
      "    }",
  },
  {
    file: "api/store.js",
    label: "public store payload: use the stripped settings",
    marker: "      settings: publicSettings,",
    find: "      settings: generalSettings,",
    replace: "      settings: publicSettings,",
  },

  // ---------------- api/orders.js
  {
    file: "api/orders.js",
    label: "notifications: report per-channel results and support a forced test",
    marker: "async function sendOrderNotifications(order, db, options = {}) {",
    run: (src) => {
      const start = src.indexOf("async function sendOrderNotifications(order, db) {");
      if (start === -1) return null;
      const end = src.indexOf("export default async function handler(req, res) {", start);
      if (end === -1) return null;
      return src.slice(0, start) + API_ORDERS_SEND + "\n" + src.slice(end);
    },
  },
  {
    file: "api/orders.js",
    label: "notifications: add the admin test-alert action",
    marker: '"test-notification"', 
    find: "  // 1. POST: Public customer checkout order placement",
    replace: API_ORDERS_TEST_ACTION + "  // 1. POST: Public customer checkout order placement",
  },

  // ---------------- admin.html
  {
    file: "admin.html",
    label: "header: add the new-order bell",
    marker: 'id="admin-notif-bell"',
    find: '        <button id="admin-logout-btn" class="admin-button admin-button-quiet" type="button">تسجيل الخروج</button>',
    replace:
      ADMIN_HTML_BELL +
      '        <button id="admin-logout-btn" class="admin-button admin-button-quiet" type="button">تسجيل الخروج</button>',
  },
  {
    file: "admin.html",
    label: "tabs: add the notifications tab button",
    marker: 'data-tab="notifications"',
    find:
      '          <button class="admin-tab-btn" type="button" data-tab="orders" data-permission="view_orders" role="tab" aria-selected="false">\n' +
      '            📦 طلبات العملاء <span id="admin-orders-counter-badge" class="nav-counter-badge" hidden>0</span>\n' +
      "          </button>",
    replace:
      '          <button class="admin-tab-btn" type="button" data-tab="orders" data-permission="view_orders" role="tab" aria-selected="false">\n' +
      '            📦 طلبات العملاء <span id="admin-orders-counter-badge" class="nav-counter-badge" hidden>0</span>\n' +
      "          </button>\n" +
      ADMIN_HTML_TAB_BUTTON.replace(/\n$/, ""),
  },
  {
    file: "admin.html",
    label: "tabs: add the notifications section",
    marker: 'id="tab-notifications"',
    find: "        <!-- TAB 2: HERO, VIDEO & BANNER SETTINGS -->",
    replace: ADMIN_HTML_TAB + "        <!-- TAB 2: HERO, VIDEO & BANNER SETTINGS -->",
  },

  // ---------------- src/admin.js
  {
    file: "src/admin.js",
    label: "add the notification handlers and the new-order poller",
    marker: "function pollNewOrders()",
    find: "function initAdminApp() {",
    replace: ADMIN_JS_NOTIFICATIONS + "\nfunction initAdminApp() {",
  },
  {
    file: "src/admin.js",
    label: "tabs: open the notifications settings when the tab is selected",
    marker: 'else if (tabName === "notifications") {',
    find:
      '  } else if (tabName === "delivery") {\n    populateDeliverySettings();',
    replace:
      '  } else if (tabName === "notifications") {\n' +
      "    populateNotificationSettings();\n" +
      '  } else if (tabName === "delivery") {\n' +
      "    populateDeliverySettings();",
  },
  {
    file: "src/admin.js",
    label: "wire the notifications form, the test button and the poller",
    marker: 'notifications-settings-form")?.addEventListener("submit", handleNotificationsSubmit)',
    find: '  $("#social-links-settings-form")?.addEventListener("submit", handleSocialLinksSubmit);',
    replace:
      '  $("#social-links-settings-form")?.addEventListener("submit", handleSocialLinksSubmit);\n' +
      '  $("#notifications-settings-form")?.addEventListener("submit", handleNotificationsSubmit);\n' +
      '  $("#btn-test-notification")?.addEventListener("click", handleTestNotification);\n' +
      "  initOrderNotifications();",
  },

  // ---------------- src/main.js
  {
    file: "src/main.js",
    label: "storefront: stop sending the owner's alerts from the visitor's browser",
    marker: "The server sends the owner's alerts",
    find: "  // 3. Fire background notifications (Telegram / Web3Forms) without blocking UI\n  notifyStoreOwner(orderData, currentSettings);",
    replace:
      "  // 3. The server sends the owner's alerts (Telegram / email) when it saves the order.\n" +
      "  //    The browser no longer needs the bot token, so it never receives it.",
  },
  {
    file: "src/main.js",
    label: "storefront: drop the client-side notification sender",
    marker: "Moved to the server: it sends the owner's Telegram and email alerts",
    run: (src) => {
      const start = src.indexOf("// ----------------------------------------------------\n// STORE OWNER BACKGROUND NOTIFICATIONS");
      if (start === -1) return null;
      const end = src.indexOf("function applyStoreSettings(settings = currentSettings) {", start);
      if (end === -1) return null;
      return (
        src.slice(0, start) +
        "// ----------------------------------------------------\n" +
        "// STORE OWNER BACKGROUND NOTIFICATIONS\n" +
        "// Moved to the server: it sends the owner's Telegram and email alerts when the order is saved,\n" +
        "// so the bot token never reaches a visitor's browser.\n" +
        "// ----------------------------------------------------\n\n" +
        src.slice(end)
      );
    },
  },
];

// ---------------------------------------------------------------- run

let failures = 0;
const pendingWrites = [];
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
    if (edit.run) {
      next = edit.run(src);
    } else if (edit.find !== undefined && src.includes(edit.find)) {
      next = src.split(edit.find).join(edit.replace);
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

if (failures > 0) {
  console.log("");
  console.log("Stopped: nothing was written. Fix the anchors above and run again.");
  process.exit(1);
}

if (!APPLY) {
  console.log("");
  console.log("Dry run complete: nothing was written.");
  console.log("Run again with --apply to write the files, then: npm run build");
  process.exit(0);
}

for (const { file, src } of pendingWrites) {
  fs.writeFileSync(path.join(ROOT, file), src, "utf8");
}
console.log("");
console.log(`Applied. ${pendingWrites.length} file(s) written.`);
console.log("Next: npm run build → commit → push, then open الإعدادات ← إشعارات الطلبات and press the test button.");
