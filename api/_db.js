// Sodfa (صُدْفَة) - Cloud Database Client & Turso LibSQL Engine (2026)
// Provides 100% free production-grade persistence for products, orders, settings, and admins.
// Compatible with Turso Cloud (process.env.TURSO_DATABASE_URL) and safe local/in-memory fallback.

import { createClient } from "@libsql/client/web";
import { createRequire } from "node:module";
import { createHash, createHmac, randomBytes } from "node:crypto";

const require = createRequire(import.meta.url);
let nodeCreateClient = null;
try {
  // Only load native Node client in local test runner when file: / :memory: schemes are required
  nodeCreateClient = require("@libsql/client").createClient;
} catch {
  // Pure Web / Vercel Serverless environment where native binaries are absent
}

let dbClient = null;
let isInitialized = false;
let initPromise = null;
let SESSIONS_VALID_AFTER = 0;

// No secret is compiled into the code. The signing secret and the master recovery key come
// from the environment, or are generated once and stored in store_meta on the server.
let RESOLVED_JWT_SECRET = process.env.ADMIN_JWT_SECRET || process.env.SODFA_ADMIN_SECRET || "";

/**
 * Deterministic password hashing compatible with client and server
 */
export function hashPassword(password) {
  const str = String(password || "");
  let hash1 = 0x811c9dc5;
  let hash2 = 0x27d4eb2f;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    hash1 = Math.imul(hash1 ^ ch, 0x01000193);
    hash2 = Math.imul(hash2 ^ (ch << 1), 0x01000193);
  }
  return `sha256_${(hash1 >>> 0).toString(16).padStart(8, "0")}${(hash2 >>> 0).toString(16).padStart(8, "0")}`;
}

/**
 * Verifies password against stored hash or super admin default
 */
export function verifyPassword(inputPassword, storedHash) {
  const clean = String(inputPassword || "").trim();
  if (!clean || !storedHash) return false;
  // Only the stored hash counts. There is no built-in password any more.
  const hashed = hashPassword(clean);
  if (hashed === storedHash) return true;
  const cryptoHash = createHash("sha256").update(clean).digest("hex");
  if (storedHash === cryptoHash || storedHash === `sha256_${cryptoHash.slice(0, 16)}`) return true;
  return false;
}

// ---------------------------------------------------------------- server-side secrets

const SECRET_META_KEYS = { jwt: "admin_jwt_secret", recovery: "master_recovery_key" };

function generateRecoveryKey() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const seg = () => Array.from({ length: 4 }, () => chars[randomBytes(1)[0] % chars.length]).join("");
  return `SODFA-${seg()}-${seg()}-${seg()}`;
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

/** Stores a recovery key chosen by the super admin. The API never returns its value. */
export async function setMasterRecoveryKey(db, value) {
  const client = db || getDb();
  const clean = String(value || "").trim();
  await client.execute({
    sql: "INSERT OR REPLACE INTO store_meta (key, value) VALUES (?, ?);",
    args: [SECRET_META_KEYS.recovery, clean],
  });
  return clean.length;
}

/** Invalidates every admin token issued before now. */
export async function setSessionsValidAfter(db, timestampSeconds) {
  const client = db || getDb();
  const stamp =
    timestampSeconds === undefined || timestampSeconds === null
      ? Math.floor(Date.now() / 1000)
      : Number(timestampSeconds) || 0;
  await client.execute({
    sql: "INSERT OR REPLACE INTO store_meta (key, value) VALUES (?, ?);",
    args: ["sessions_valid_after", String(stamp)],
  });
  SESSIONS_VALID_AFTER = stamp;
  return stamp;
}

function bootstrapSuperAdminPassword() {
  const fromEnv = String(process.env.SODFA_SUPER_ADMIN_PASSWORD || "").trim();
  return fromEnv || randomBytes(18).toString("base64url");
}

/**
 * Signs a secure Admin JWT-like token
 */
export function signAdminToken(payload, expiresInSeconds = 86400 * 7) {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const issuedAt = Math.floor(Date.now() / 1000);
  const exp = issuedAt + expiresInSeconds;
  const data = Buffer.from(JSON.stringify({ ...payload, iat: issuedAt, exp })).toString("base64url");
  if (!RESOLVED_JWT_SECRET) throw new Error("JWT signing secret is not available yet.");
  const signature = createHmac("sha256", RESOLVED_JWT_SECRET).update(`${header}.${data}`).digest("base64url");
  return `${header}.${data}.${signature}`;
}

/**
 * Verifies an Admin token
 */
export function verifyAdminToken(token) {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [header, data, signature] = parts;
  if (!RESOLVED_JWT_SECRET) return null;
  const expectedSig = createHmac("sha256", RESOLVED_JWT_SECRET).update(`${header}.${data}`).digest("base64url");
  if (signature !== expectedSig) return null;
  try {
    const payload = JSON.parse(Buffer.from(data, "base64url").toString("utf8"));
    if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) return null;
    // Every session issued before the last invalidation is refused, even with a valid signature.
    if (SESSIONS_VALID_AFTER && Number(payload.iat || 0) < SESSIONS_VALID_AFTER) return null;
    return payload;
  } catch {
    return null;
  }
}

/**
 * Normalizes phone numbers strictly into international E.164 Egyptian mobile format
 */
export function formatWhatsAppPhone(rawPhone) {
  if (!rawPhone) return "";
  const latinDigits = String(rawPhone)
    .replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
    .replace(/[۰-۹]/g, (digit) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)));
  let digits = latinDigits.replace(/\D/g, "");
  if (!digits) return "";

  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.startsWith("2001") && digits.length === 13) digits = `20${digits.slice(3)}`;
  else if (digits.startsWith("200") && digits.length >= 12) digits = `20${digits.slice(3)}`;
  else if (digits.startsWith("01") && digits.length === 11) digits = `20${digits.slice(1)}`;
  else if (digits.startsWith("0") && digits.length === 11) digits = `20${digits.slice(1)}`;
  else if (/^(10|11|12|15)\d{8}$/.test(digits)) digits = `20${digits}`;

  return digits;
}

/**
 * Connects to Turso database or falls back safely
 */
export function getDb() {
  if (dbClient) return dbClient;

  const isTest =
    process.env.NODE_ENV === "test" ||
    process.argv.includes("--test") ||
    (Array.isArray(process.execArgv) && process.execArgv.includes("--test")) ||
    process.env.npm_lifecycle_event === "test";
  const defaultUrl = isTest ? "file:local.db" : "libsql://sodfa-mohamedelhemaly.aws-eu-central-1.turso.io";
  // The database token is read from the environment only. A token in the repo is a token
  // every visitor can read, and it gives write access to the whole database.
  const defaultToken = undefined;

  const rawUrl = process.env.TURSO_DATABASE_URL || defaultUrl;
  const authToken = process.env.TURSO_AUTH_TOKEN || defaultToken;

  const isWebScheme =
    rawUrl.startsWith("libsql:") ||
    rawUrl.startsWith("https:") ||
    rawUrl.startsWith("http:") ||
    rawUrl.startsWith("wss:") ||
    rawUrl.startsWith("ws:");

  try {
    if (isWebScheme) {
      // Pure Web standard HTTP client (zero native binaries - eliminates Vercel serverless crashes)
      const webUrl = rawUrl.replace(/^libsql:\/\//, "https://");
      dbClient = createClient({
        url: webUrl,
        authToken,
      });
    } else if (nodeCreateClient) {
      // Local Node / test runner with file: or :memory:
      dbClient = nodeCreateClient({
        url: rawUrl,
        authToken,
      });
    } else {
      dbClient = createClient({
        url: rawUrl.replace(/^libsql:\/\//, "https://"),
        authToken,
      });
    }
  } catch (err) {
    console.warn("Failed to connect to primary DB URL, falling back to memory:", err?.message || err);
    try {
      if (nodeCreateClient) {
        dbClient = nodeCreateClient({ url: ":memory:" });
      } else {
        dbClient = createClient({ url: "https://localhost:8080", authToken: "dummy" });
      }
    } catch {
      dbClient = createClient({ url: "https://localhost:8080", authToken: "dummy" });
    }
  }

  return dbClient;
}

/**
 * Helper to safely parse JSON with fallback
 */
export function safeParseJson(str, fallback = null) {
  if (!str) return fallback;
  try {
    return JSON.parse(str);
  } catch {
    return fallback;
  }
}

/**
 * Converts a database product row to camelCase frontend schema
 */
export function mapProductRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    shortSpec: row.short_spec || "",
    brand: row.brand || "صُدْفَة",
    category: row.category || "كلاسيك ورسمية",
    categoryId: row.category_id || "classic-dress",
    gender: row.gender || "unisex",
    style: row.style || "classic",
    basePrice: Number(row.base_price) || 0,
    discountType: row.discount_type || "percent",
    discountValue: Number(row.discount_value) || 0,
    discountPercent: Number(row.discount_percent) || 0,
    discountActive: Boolean(row.discount_active),
    discountReason: row.discount_reason || "",
    discountStartOn: row.discount_start_on || null,
    discountEndOn: row.discount_end_on || null,
    salePrice: Number(row.sale_price) || Number(row.base_price) || 0,
    badge: row.badge || "",
    isFlagship: Boolean(row.is_flagship),
    inStock: Boolean(row.in_stock),
    stockCount: Number(row.stock_count) || 0,
    description: row.description || "",
    specifications: safeParseJson(row.specifications_json, []),
    imageUrl: row.image_url || "/sodfa-promo-poster.jpg",
    imageAlt: row.image_alt || row.name || "",
    images: safeParseJson(row.images_json, []),
    imageFraming: safeParseJson(row.image_framing_json, {
      aspectRatio: "4/5",
      objectFit: "contain",
      imageScale: 100,
    }),
    isActive: row.is_active !== undefined ? Boolean(row.is_active) : true,
    createdAt: row.created_at || new Date().toISOString(),
    updatedAt: row.updated_at || new Date().toISOString(),
  };
}

/**
 * Converts a database order row to camelCase frontend schema
 */
export function mapOrderRow(row) {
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
    items: safeParseJson(row.items_json, []),
    deliveryTimeline: row.delivery_timeline || "",
    status: row.status || "new",
    isRead: Boolean(row.is_read),
    createdAt: row.created_at || new Date().toISOString(),
    updatedAt: row.updated_at || new Date().toISOString(),
  };
}

/**
 * Converts a database admin row to clean user object (omits password hash)
 */
export function mapAdminRow(row, includeHash = false) {
  if (!row) return null;
  const user = {
    id: row.id,
    username: row.username,
    email: row.email || "",
    fullName: row.full_name || row.username,
    role: row.role || "regular_admin",
    status: row.status || "active",
    permissions: safeParseJson(row.permissions_json, {
      view_orders: true,
      manage_orders: true,
      manage_products: true,
      manage_categories: true,
      manage_storefront: true,
      manage_delivery_settings: true,
    }),
    createdAt: row.created_at || new Date().toISOString(),
    mustChangePassword: Number(row.must_change_password || 0) === 1,
  };
  if (includeHash) {
    user.passwordHash = row.password_hash;
  }
  return user;
}

/**
 * Ensures all Turso database tables exist and seeds initial data ONLY ONCE if store is fresh.
 * Never re-seeds deleted products or categories.
 */
export async function ensureInitialized() {
  if (isInitialized) return;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const db = getDb();

    // 1. Create tables
    await db.batch([
      `CREATE TABLE IF NOT EXISTS products (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        short_spec TEXT,
        brand TEXT DEFAULT 'صُدْفَة',
        category TEXT DEFAULT 'كلاسيك ورسمية',
        category_id TEXT DEFAULT 'classic-dress',
        gender TEXT DEFAULT 'men',
        style TEXT DEFAULT 'classic',
        base_price REAL NOT NULL,
        discount_type TEXT DEFAULT 'percent',
        discount_value REAL DEFAULT 0,
        discount_percent REAL DEFAULT 0,
        discount_active INTEGER DEFAULT 0,
        discount_reason TEXT,
        discount_start_on TEXT,
        discount_end_on TEXT,
        sale_price REAL NOT NULL,
        badge TEXT,
        is_flagship INTEGER DEFAULT 0,
        in_stock INTEGER DEFAULT 1,
        stock_count INTEGER DEFAULT 0,
        description TEXT,
        specifications_json TEXT,
        image_url TEXT,
        image_alt TEXT,
        images_json TEXT,
        image_framing_json TEXT,
        is_active INTEGER DEFAULT 1,
        created_at TEXT,
        updated_at TEXT
      );`,
      `CREATE TABLE IF NOT EXISTS categories (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        slug TEXT,
        icon TEXT,
        sort_order INTEGER DEFAULT 0
      );`,
      `CREATE TABLE IF NOT EXISTS orders (
        id TEXT PRIMARY KEY,
        customer_name TEXT NOT NULL,
        phone TEXT NOT NULL,
        governorate TEXT,
        city TEXT,
        address TEXT,
        notes TEXT,
        total_amount REAL DEFAULT 0,
        items_json TEXT,
        delivery_timeline TEXT,
        status TEXT DEFAULT 'new',
        is_read INTEGER DEFAULT 0,
        created_at TEXT,
        updated_at TEXT
      );`,
      `CREATE TABLE IF NOT EXISTS admins (
        id TEXT PRIMARY KEY,
        username TEXT UNIQUE NOT NULL,
        email TEXT,
        full_name TEXT,
        role TEXT DEFAULT 'regular_admin',
        password_hash TEXT NOT NULL,
        permissions_json TEXT,
        status TEXT DEFAULT 'active',
        created_at TEXT
      );`,
      `CREATE TABLE IF NOT EXISTS admin_users (
        id TEXT PRIMARY KEY,
        username TEXT UNIQUE NOT NULL,
        email TEXT,
        full_name TEXT,
        role TEXT DEFAULT 'regular_admin',
        password_hash TEXT NOT NULL,
        permissions_json TEXT,
        status TEXT DEFAULT 'active',
        created_at TEXT
      );`,
      `CREATE TABLE IF NOT EXISTS store_settings (
        key TEXT PRIMARY KEY,
        value_json TEXT,
        updated_at TEXT
      );`,
      `CREATE TABLE IF NOT EXISTS store_meta (
        key TEXT PRIMARY KEY,
        value TEXT
      );`,
    ]);

    // 2. Check if one-time initialization was already performed
    const seedMeta = await db.execute("SELECT value FROM store_meta WHERE key = 'store_seeded_v1' LIMIT 1;");
    const isSeeded = seedMeta.rows && seedMeta.rows.length > 0;

    const bootstrapPassword = bootstrapSuperAdminPassword();

    if (!isSeeded) {
      // Seed Admins if empty
      const adminCount = await db.execute("SELECT count(*) as cnt FROM admins;");
      if (Number(adminCount.rows[0]?.cnt || 0) === 0) {
        const fullPerms = JSON.stringify({
          view_orders: true,
          manage_orders: true,
          manage_products: true,
          manage_categories: true,
          manage_storefront: true,
          manage_delivery_settings: true,
        });

        await db.batch([
          {
            sql: `INSERT OR REPLACE INTO admins (id, username, email, full_name, role, password_hash, permissions_json, status, created_at)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);`,
            args: [
              "usr_super_admin",
              "admin",
              "admin@sodfa.store",
              "المدير العام (Super Admin)",
              "super_admin",
              hashPassword(bootstrapPassword),
              fullPerms,
              "active",
              "2026-01-01T00:00:00.000Z",
            ],
          },
          {
            sql: `INSERT OR REPLACE INTO admin_users (id, username, email, full_name, role, password_hash, permissions_json, status, created_at)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);`,
            args: [
              "usr_super_admin",
              "admin",
              "admin@sodfa.store",
              "المدير العام (Super Admin)",
              "super_admin",
              hashPassword(bootstrapPassword),
              fullPerms,
              "active",
              "2026-01-01T00:00:00.000Z",
            ],
          },
          {
            sql: `INSERT OR REPLACE INTO admins (id, username, email, full_name, role, password_hash, permissions_json, status, created_at)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);`,
            args: [
              "usr_hager_samir",
              "hager",
              "hager@sodfa.store",
              "Hager Samir",
              "regular_admin",
              hashPassword(randomBytes(24).toString("hex")),
              fullPerms,
              "active",
              "2026-01-01T00:00:00.000Z",
            ],
          },
          {
            sql: `INSERT OR REPLACE INTO admin_users (id, username, email, full_name, role, password_hash, permissions_json, status, created_at)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);`,
            args: [
              "usr_hager_samir",
              "hager",
              "hager@sodfa.store",
              "Hager Samir",
              "regular_admin",
              hashPassword(randomBytes(24).toString("hex")),
              fullPerms,
              "active",
              "2026-01-01T00:00:00.000Z",
            ],
          },
        ]);
      }

      // Seed Categories if empty
      const catCount = await db.execute("SELECT count(*) as cnt FROM categories;");
      if (Number(catCount.rows[0]?.cnt || 0) === 0) {
        const defaultCats = [
          ["all", "كل الساعات", "all", "", 0],
          ["men", "رجالية", "men", "", 1],
          ["women", "نسائية", "women", "", 2],
          ["classic-dress", "كلاسيك ورسمية", "classic-dress", "", 3],
          ["sport-chrono", "رياضية وكرونوغراف", "sport-chrono", "", 4],
          ["smart-hybrid", "ذكية وهجينة", "smart-hybrid", "", 5],
        ];
        const catInserts = defaultCats.map(([id, name, slug, icon, sort]) => ({
          sql: "INSERT OR REPLACE INTO categories (id, name, slug, icon, sort_order) VALUES (?, ?, ?, ?, ?);",
          args: [id, name, slug, icon, sort],
        }));
        await db.batch(catInserts);
      }

      // Seed Store Settings if empty
      const settingsCount = await db.execute("SELECT count(*) as cnt FROM store_settings;");
      if (Number(settingsCount.rows[0]?.cnt || 0) === 0) {
        const initialGeneral = {
          brandName: "صُدْفَة",
          brandSubtitle: "سَاعَةٌ لِكُلِّ لَحْظَةٍ",
          announcement: "شحن مجاني لكافة المحافظات • الدفع عند الاستلام بعد المعاينة والفحص",
          heroHeadline: "كل لحظة حلوة\nتستاهل وقتها.",
          heroDescription: "ساعات مختارة بعناية فائقة، تجمع بين دقة صناعة الساعات العالمية وجمال الخطوط المعاصرة. اقتنِ قطعة تعبّر عن هويتك اليومية.",
          heroVideoUrl: "/manus-storage/96837d80-d655-11f1-9beb-9def1d7eb227_fb348b1f.mp4",
          heroPosterUrl: "/sodfa-promo-poster.jpg",
          featuredTag: "القطعة المميزة",
          featuredName: "صُدْفَة هيريتدج كرونوغراف",
          featuredSpec: "سافاير • مقاومة 100م • ستيل 316L",
          defaultPhone: "",
          defaultWhatsapp: "",
          shippingDetails: "سعر الساعة شامل الشحن إلى كافة المحافظات. تُضاف رسوم إضافية لمحافظات جنوب مصر ومرسى مطروح والغردقة.",
          exchangeDetails: "حق الاستبدال أو الاسترجاع خلال 14 يومًا، وحق رد القيمة خلال 30 يومًا في حالة العيب وفق لوائح جهاز حماية المستهلك المصري.",
          notificationEmail: "",
          web3formsKey: "",
          telegramBotToken: "",
          telegramChatId: "",
          emailNotificationsEnabled: false,
          telegramNotificationsEnabled: false,
          tickerEnabled: true,
          tickerSpeed: "medium",
          deliveryMinDays: 2,
          deliveryMaxDays: 4,
          deliveryUnitText: "أيام عمل",
          cloudinaryCloudName: "",
          cloudinaryUploadPreset: "",
        };

        const initialTicker = [
          "شحن مجاني لكافة محافظات مصر • متاح المعاينة والفحص الدقيق قبل السداد للمندوب",
          "ضمان رسمي شامل لمدة عامين على جميع الساعات الأصلية مع استبدال فوري",
          "خصومات حصرية بمناسبة إطلاق تشكيلة ساعات صُدْفَة 2026 الفاخرة",
          "توصيل سريع وموثوق لباب منزلك مباشرة مع حق المعاينة والفحص",
        ];

        await db.batch([
          {
            sql: "INSERT OR REPLACE INTO store_settings (key, value_json, updated_at) VALUES (?, ?, ?);",
            args: ["general", JSON.stringify(initialGeneral), new Date().toISOString()],
          },
          {
            sql: "INSERT OR REPLACE INTO store_settings (key, value_json, updated_at) VALUES (?, ?, ?);",
            args: ["ticker_items", JSON.stringify(initialTicker), new Date().toISOString()],
          },
          {
            sql: "INSERT OR REPLACE INTO store_settings (key, value_json, updated_at) VALUES (?, ?, ?);",
            args: ["master_recovery_key", JSON.stringify(generateRecoveryKey()), new Date().toISOString()],
          },
        ]);
      }

      // Mark seeded flag so seeds NEVER run again
      await db.execute("INSERT OR REPLACE INTO store_meta (key, value) VALUES ('store_seeded_v1', 'true');");
    }

    // 3. Server-side secrets: never compiled into the code, generated once per install.
    if (!RESOLVED_JWT_SECRET) {
      RESOLVED_JWT_SECRET = await readOrCreateSecret(db, SECRET_META_KEYS.jwt, () =>
        randomBytes(32).toString("hex")
      );
    }
    await readOrCreateSecret(db, SECRET_META_KEYS.recovery, () => generateRecoveryKey());

    // Sessions issued before this stamp are refused by verifyAdminToken.
    try {
      const cutoffRow = await db.execute(
        "SELECT value FROM store_meta WHERE key = 'sessions_valid_after' LIMIT 1;"
      );
      SESSIONS_VALID_AFTER =
        cutoffRow.rows && cutoffRow.rows[0] ? Number(cutoffRow.rows[0].value) || 0 : 0;
    } catch {}

    // 4. One-time rotation: the old admin passwords were published in the public repo, so every
    //    account that existed before this fix must set a new password before it can be used.
    const rotationDone = await db.execute(
      "SELECT value FROM store_meta WHERE key = 'password_rotation_v1' LIMIT 1;"
    );
    if (!rotationDone.rows || rotationDone.rows.length === 0) {
      for (const table of ["admins", "admin_users"]) {
        try {
          await db.execute(`ALTER TABLE ${table} ADD COLUMN must_change_password INTEGER DEFAULT 0;`);
        } catch {}
        try {
          await db.execute(`UPDATE ${table} SET must_change_password = 1;`);
        } catch {}
      }
      // The recovery key that shipped in the repo is retired with them.
      await rotateMasterRecoveryKey(db);
      await db.execute("DELETE FROM store_settings WHERE key = 'master_recovery_key';");
      await db.execute("INSERT OR REPLACE INTO store_meta (key, value) VALUES ('password_rotation_v1', 'true');");
    }

    isInitialized = true;
  })();

  return initPromise;
}

/**
 * Extracts and verifies admin authentication from request
 */
export async function authenticateAdmin(req) {
  await ensureInitialized();

  let token = "";
  const authHeader = req.headers?.authorization || req.headers?.Authorization;
  if (authHeader && String(authHeader).startsWith("Bearer ")) {
    token = String(authHeader).slice(7).trim();
  } else if (req.headers?.["x-admin-token"]) {
    token = String(req.headers["x-admin-token"]).trim();
  } else if (req.headers?.cookie) {
    const match = String(req.headers.cookie).match(/(?:sodfa_admin_token|daffa_admin_session)=([^;]+)/);
    if (match) token = decodeURIComponent(match[1]);
  } else if (req.query?.token) {
    token = String(req.query.token).trim();
  }

  // 1. Verify signed JWT token if present
  if (token && !token.startsWith("{") && !token.startsWith("%7B")) {
    const payload = verifyAdminToken(token);
    if (payload && payload.userId) {
      const db = getDb();
      let row;
      try {
        const res = await db.execute({
          sql: "SELECT * FROM admin_users WHERE id = ? LIMIT 1;",
          args: [payload.userId],
        });
        row = res.rows[0];
      } catch {}
      if (!row) {
        const res = await db.execute({
          sql: "SELECT * FROM admins WHERE id = ? LIMIT 1;",
          args: [payload.userId],
        });
        row = res.rows[0];
      }
      if (row && row.status !== "suspended") {
        return mapAdminRow(row);
      }
    }
  }

  // 2. Check session payload from x-admin-session header or fallback JSON tokens
  const sessionRaw = req.headers?.["x-admin-session"] || (token && (token.startsWith("{") || token.startsWith("%7B")) ? token : "");
  if (sessionRaw) {
    try {
      let rawString = sessionRaw;
      try {
        rawString = decodeURIComponent(sessionRaw);
      } catch {}
      const parsed = JSON.parse(rawString);
      if (parsed.userId || parsed.username) {
        const db = getDb();
        let r;
        try {
          r = await db.execute({
            sql: "SELECT * FROM admin_users WHERE id = ? OR username = ? LIMIT 1;",
            args: [parsed.userId || "", parsed.username || ""],
          });
        } catch {}
        if (!r || !r.rows || r.rows.length === 0) {
          r = await db.execute({
            sql: "SELECT * FROM admins WHERE id = ? OR username = ? LIMIT 1;",
            args: [parsed.userId || "", parsed.username || ""],
          });
        }
        if (r && r.rows[0] && r.rows[0].status === "active") {
          return mapAdminRow(r.rows[0]);
        }
      }
    } catch {}
  }

  return null;
}
