// Sodfa (صُدْفَة) - client data access layer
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
  if (token) headers.Authorization = `Bearer ${token}`;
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
    const res = await fetch(`/api/store?t=${Date.now()}`, {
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
      ? `/api/orders?query=${encodeURIComponent(q)}&t=${Date.now()}`
      : `/api/orders?t=${Date.now()}`;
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
    const url = isUpdate ? `/api/products?id=${encodeURIComponent(product.id)}` : "/api/products";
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
    const res = await fetch(`/api/products?ids=${encodeURIComponent(productIds.join(","))}`, {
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
