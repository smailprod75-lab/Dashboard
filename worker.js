const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const fail = (message, status = 400) => json({ error: message }, status);

const CATEGORIES = ['Netflix', 'IPTV', 'Disney+', 'Spotify', 'YouTube Premium', 'Flexy', 'Autres'];
const DURATIONS = ['1 mois', '3 mois', '6 mois', '12 mois', 'Sans durée'];
const ORDER_STATUSES = ['pending', 'paid', 'cancelled', 'refunded'];
const ORDER_TRANSITIONS = { pending: ['paid', 'cancelled'], paid: ['refunded'], cancelled: [], refunded: [] };
const PAYMENT_METHODS = ['manual', 'baridimob', 'virement', 'autre'];
const SETTINGS_DEFAULTS = { shop_name: 'StreamCards', shop_address: '', shop_phone: '', shop_email: '', currency: 'DA', invoice_footer: 'Merci de votre confiance.', bal_mobilis: '0', bal_djezzy: '0', bal_ooredoo: '0', com_mobilis: '0', com_djezzy: '0', com_ooredoo: '0', seuil_stock: '5', alerte_expiration_jours: '7', rappel_sauvegarde_jours: '7', perm_pay: '1', perm_customers: '1', perm_refund: '0', perm_profit: '0', perm_products: '1', perm_codes: '1', perm_flexy: '1' };
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^\d{4}-\d{2}$/;
const ORDER_SELECT = 'SELECT o.*, c.name customer, c.phone, p.name product, p.price list_price, ac.code access_code FROM orders o JOIN customers c ON c.id=o.customer_id JOIN products p ON p.id=o.product_id LEFT JOIN access_codes ac ON ac.id=o.code_id';

function b64url(bytes) { return btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_'); }
function unb64url(s) { return Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)); }
async function hashPassword(password, salt = crypto.getRandomValues(new Uint8Array(16))) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' }, key, 256);
  return `${b64url(salt)}.${b64url(bits)}`;
}
async function verifyPassword(password, stored) {
  const [s, expected] = stored.split('.');
  const actual = (await hashPassword(password, unb64url(s))).split('.')[1];
  if (actual.length !== expected.length) return false;
  let diff = 0; for (let i = 0; i < actual.length; i++) diff |= actual.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}
async function sign(payload, secret) {
  const head = b64url(new TextEncoder().encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })));
  const data = b64url(new TextEncoder().encode(JSON.stringify(payload)));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = b64url(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${head}.${data}`)));
  return `${head}.${data}.${sig}`;
}
async function authenticate(request, env) {
  const token = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '');
  if (!token || !env.JWT_SECRET) return null;
  const parts = token.split('.'); if (parts.length !== 3) return null;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.JWT_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  const valid = await crypto.subtle.verify('HMAC', key, unb64url(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
  if (!valid) return null;
  try { const p = JSON.parse(new TextDecoder().decode(unb64url(parts[1]))); if (p.exp < Date.now() / 1000) return null; return p; } catch { return null; }
}
const body = async req => { try { return await req.json(); } catch { return {}; } };
const asInt = v => (v === null || v === undefined || v === '') ? null : (Number.isInteger(Number(v)) && Number(v) >= 0 ? Number(v) : null);
const nowSec = () => Math.floor(Date.now() / 1000);
const isFalse = v => v === false || v === 0 || v === 'false';

function bucketKey(d, period) {
  const day = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  if (period === 'month') return day.toISOString().slice(0, 7);
  if (period === 'week') day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
  return day.toISOString().slice(0, 10);
}
function bucketLabels(period) {
  const t = new Date(), n = { day: 30, week: 12, month: 12 }[period] || 30, out = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = period === 'month'
      ? new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() - i, 1))
      : new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate() - (period === 'week' ? i * 7 : i)));
    out.push(bucketKey(d, period));
  }
  return [...new Set(out)];
}
const monthParam = url => MONTH_RE.test(url.searchParams.get('month') || '') ? url.searchParams.get('month') : null;

async function audit(env, user, action, detail = '') {
  await env.DB.prepare('INSERT INTO audit_log(user_email,action,detail) VALUES(?,?,?)').bind(user?.email || 'système', action, String(detail).slice(0, 500)).run();
}

// ---------- Authentification ----------
async function isLocked(env, email) {
  const r = await env.DB.prepare('SELECT locked_until FROM login_attempts WHERE email=?').bind(email).first();
  return !!(r && r.locked_until > nowSec());
}
async function registerFailure(env, email) {
  const r = await env.DB.prepare('SELECT failures FROM login_attempts WHERE email=?').bind(email).first();
  const failures = (r?.failures || 0) + 1;
  const lock = failures >= 5 ? nowSec() + 900 : 0;
  await env.DB.prepare('INSERT INTO login_attempts(email,failures,locked_until) VALUES(?,?,?) ON CONFLICT(email) DO UPDATE SET failures=excluded.failures, locked_until=excluded.locked_until').bind(email, lock ? 0 : failures, lock).run();
}
async function login(request, env) {
  if (!env.JWT_SECRET) return fail('JWT_SECRET manquant dans les secrets Cloudflare.', 503);
  const input = await body(request);
  const email = String(input.email || '').trim().toLowerCase();
  const password = String(input.password || '');
  if (await isLocked(env, email)) return fail('Trop de tentatives. Réessaie dans 15 minutes.', 429);
  const count = (await env.DB.prepare('SELECT COUNT(*) c FROM users').first()).c;
  let user = await env.DB.prepare('SELECT id,email,role,password_hash,active FROM users WHERE email=?').bind(email).first();
  if (!user) {
    // Création du premier compte uniquement, à partir des secrets, quand la table est vide
    const bootstrap = count === 0 && env.ADMIN_EMAIL && env.ADMIN_PASSWORD;
    if (!bootstrap || email !== env.ADMIN_EMAIL.trim().toLowerCase() || password !== env.ADMIN_PASSWORD) {
      await registerFailure(env, email); return fail('Identifiants incorrects.', 401);
    }
    const r = await env.DB.prepare('INSERT INTO users(email,password_hash,role) VALUES(?,?,?)').bind(email, await hashPassword(password), 'admin').run();
    user = { id: r.meta.last_row_id, email, role: 'admin' };
  } else if (!(await verifyPassword(password, user.password_hash))) {
    await registerFailure(env, email); return fail('Identifiants incorrects.', 401);
  }
  if (user.active === 0) return fail('Compte désactivé. Contacte l’administrateur.', 403);
  await env.DB.prepare('DELETE FROM login_attempts WHERE email=?').bind(email).run();
  const token = await sign({ sub: user.id, email: user.email, role: user.role, exp: nowSec() + 86400 }, env.JWT_SECRET);
  await audit(env, user, 'connexion', 'succès');
  return json({ token, user: { id: user.id, email: user.email, role: user.role } });
}
async function changeCredentials(request, env, user) {
  const b = await body(request);
  const current = String(b.current_password || ''), newEmail = String(b.new_email || '').trim().toLowerCase(), newPassword = String(b.new_password || '');
  const row = await env.DB.prepare('SELECT id,email,password_hash FROM users WHERE id=?').bind(user.sub).first();
  if (!row || !(await verifyPassword(current, row.password_hash))) return fail('Mot de passe actuel incorrect.', 401);
  if (newEmail && !EMAIL_RE.test(newEmail)) return fail('Email invalide.');
  if (newPassword && newPassword.length < 12) return fail('Le nouveau mot de passe doit contenir au moins 12 caractères.');
  const email = newEmail || row.email;
  const hash = newPassword ? await hashPassword(newPassword) : row.password_hash;
  await env.DB.prepare('UPDATE users SET email=?,password_hash=? WHERE id=?').bind(email, hash, row.id).run();
  await audit(env, user, 'compte.modifié', 'identifiants administrateur');
  return json({ message: 'Identifiants mis à jour. Reconnecte-toi.' });
}

// ---------- Tableau de bord ----------
async function dashboard(url, env, user) {
  const period = ['day', 'week', 'month'].includes(url.searchParams.get('period')) ? url.searchParams.get('period') : 'day';
  const [paid, customers, pending, stock, recent, products, top] = await Promise.all([
    env.DB.prepare("SELECT o.amount, o.created_at, COALESCE(p.purchase_price,0) cost, p.category FROM orders o JOIN products p ON p.id=o.product_id WHERE o.status='paid'").all(),
    env.DB.prepare('SELECT COUNT(*) count FROM customers').first(),
    env.DB.prepare("SELECT COUNT(*) count FROM orders WHERE status='pending'").first(),
    env.DB.prepare("SELECT COUNT(*) count FROM access_codes WHERE status='available'").first(),
    env.DB.prepare('SELECT o.id,o.amount,o.status,o.created_at,c.name customer,p.name product FROM orders o JOIN customers c ON c.id=o.customer_id JOIN products p ON p.id=o.product_id ORDER BY o.id DESC LIMIT 8').all(),
    env.DB.prepare("SELECT p.*, (SELECT COUNT(*) FROM access_codes c WHERE c.product_id=p.id AND c.status='available' AND (c.expires_at IS NULL OR c.expires_at >= date('now'))) stock FROM products p ORDER BY p.id DESC LIMIT 6").all(),
    env.DB.prepare("SELECT p.name || ' · ' || p.duration AS name, COUNT(o.id) count, COALESCE(SUM(o.amount),0) revenue FROM orders o JOIN products p ON p.id=o.product_id WHERE o.status='paid' AND p.category <> 'Flexy' GROUP BY p.id ORDER BY count DESC, revenue DESC LIMIT 5").all()
  ]);
  const labels = bucketLabels(period);
  const series = Object.fromEntries(labels.map(k => [k, { revenue: 0, count: 0, profit: 0 }]));
  const todayKey = bucketKey(new Date(), 'day');
  let totalRevenue = 0, totalProfit = 0;
  const today = { count: 0, revenue: 0 };
  const flexy = { count: 0, revenue: 0, profit: 0 };
  let mainCount = 0;
  for (const o of paid.results) {
    const amount = Number(o.amount) || 0, profit = amount - (Number(o.cost) || 0);
    if (o.category === 'Flexy') { flexy.count++; flexy.revenue += amount; flexy.profit += profit; continue; }
    mainCount++;
    const d = new Date(o.created_at.replace(' ', 'T') + 'Z');
    totalRevenue += amount; totalProfit += profit;
    if (bucketKey(d, 'day') === todayKey) { today.count++; today.revenue += amount; }
    const key = bucketKey(d, period);
    if (series[key]) { series[key].revenue += amount; series[key].count++; series[key].profit += profit; }
  }
  const dset = await getSettings(env);
  const expDays = Math.min(Math.max(Number(dset.alerte_expiration_jours) || 7, 1), 365);
  const expiring = await env.DB.prepare(`SELECT c.id, p.name product, p.duration, c.expires_at, c.status, cu.name customer, cu.phone
    FROM access_codes c JOIN products p ON p.id=c.product_id
    LEFT JOIN orders o ON o.id=(SELECT o2.id FROM orders o2 WHERE o2.code_id=c.id AND o2.status IN ('paid','pending') ORDER BY o2.id DESC LIMIT 1)
    LEFT JOIN customers cu ON cu.id=o.customer_id
    WHERE c.expires_at IS NOT NULL AND c.expires_at >= date('now') AND c.expires_at <= date('now','+${expDays} days')
      AND c.status IN ('available','sold')
    ORDER BY CASE WHEN c.status='sold' THEN 0 ELSE 1 END, c.expires_at LIMIT 50`).all();
  const out = {
    today, customers: customers.count, pending: pending.count, stock: stock.count,
    totalRevenue, totalProfit, totalSales: mainCount,
    recent: recent.results, products: products.results, top: top.results, expiring: expiring.results, flexy,
    chart: { period, labels, revenue: labels.map(k => series[k].revenue), count: labels.map(k => series[k].count), profit: labels.map(k => series[k].profit) }
  };
  const sset = await getSettings(env);
  out.stock_threshold = Number.isFinite(Number(sset.seuil_stock)) ? Number(sset.seuil_stock) : 5;
  out.expiry_days = expDays;
  out.backup_days = Number(sset.rappel_sauvegarde_jours) || 7;
  const lastBk = await env.DB.prepare("SELECT value FROM shop_settings WHERE key='last_backup'").first();
  out.last_backup = lastBk ? lastBk.value : null;
  if (user.role !== 'admin') { delete out.last_backup; const pm = await permsFor(env, user); if (!pm.profit) { delete out.totalProfit; delete out.chart.profit; if (out.flexy) delete out.flexy.profit; } }
  return json(out);
}

// ---------- Produits ----------
function productInput(b) {
  const name = String(b.name || '').trim();
  const category = String(b.category || '').trim();
  const duration = String(b.duration || '').trim();
  const price = asInt(b.price);
  const purchase = (b.purchase_price === undefined || b.purchase_price === '') ? 0 : asInt(b.purchase_price);
  if (!name) return { error: 'Le nom du produit est obligatoire.' };
  if (!CATEGORIES.includes(category)) return { error: 'Catégorie invalide.' };
  if (!DURATIONS.includes(duration)) return { error: 'Durée invalide : choisis 1, 3, 6 ou 12 mois.' };
  if (price === null) return { error: 'Prix de vente invalide.' };
  if (purchase === null) return { error: "Prix d'achat invalide." };
  if (purchase > price) return { error: "Le prix d'achat ne peut pas dépasser le prix de vente." };
  return { value: { name, category, duration, price, purchase_price: purchase, description: String(b.description || '').trim().slice(0, 500), active: isFalse(b.active) ? 0 : 1, requires_code: isFalse(b.requires_code) ? 0 : 1 } };
}
async function products(request, env, user, url) {
  const m = request.method, path = url.pathname;
  const id = path.match(/^\/api\/products\/(\d+)$/), toggle = path.match(/^\/api\/products\/(\d+)\/active$/);
  if (path === '/api/products' && m === 'GET') {
    const rows = await env.DB.prepare(`SELECT p.*,
      (SELECT COUNT(*) FROM access_codes c WHERE c.product_id=p.id AND c.status='available' AND (c.expires_at IS NULL OR c.expires_at >= date('now'))) stock,
      (SELECT COUNT(*) FROM access_codes c WHERE c.product_id=p.id AND c.status='sold') sold
      FROM products p ORDER BY p.id DESC`).all();
    if (user.role !== 'admin' && !(await permsFor(env, user)).profit) return json(rows.results.map(({ purchase_price, ...p }) => p));
    return json(rows.results);
  }
  if (path === '/api/products' && m === 'POST') {
    const parsed = productInput(await body(request));
    if (parsed.error) return fail(parsed.error);
    const v = parsed.value;
    const r = await env.DB.prepare('INSERT INTO products(name,category,duration,price,purchase_price,description,active,requires_code) VALUES(?,?,?,?,?,?,?,?)').bind(v.name, v.category, v.duration, v.price, v.purchase_price, v.description, v.active, v.requires_code).run();
    await audit(env, user, 'produit.ajouté', v.name);
    return json({ id: r.meta.last_row_id, message: 'Produit ajouté.' }, 201);
  }
  if (id && m === 'PUT') {
    const parsed = productInput(await body(request));
    if (parsed.error) return fail(parsed.error);
    const v = parsed.value;
    const exists = await env.DB.prepare('SELECT id FROM products WHERE id=?').bind(id[1]).first();
    if (!exists) return fail('Produit introuvable.', 404);
    await env.DB.prepare('UPDATE products SET name=?,category=?,duration=?,price=?,purchase_price=?,description=?,active=?,requires_code=? WHERE id=?').bind(v.name, v.category, v.duration, v.price, v.purchase_price, v.description, v.active, v.requires_code, id[1]).run();
    await audit(env, user, 'produit.modifié', v.name);
    return json({ message: 'Produit modifié.' });
  }
  if (toggle && m === 'PATCH') {
    const active = isFalse((await body(request)).active) ? 0 : 1;
    const r = await env.DB.prepare('UPDATE products SET active=? WHERE id=?').bind(active, toggle[1]).run();
    if (!r.meta.changes) return fail('Produit introuvable.', 404);
    await audit(env, user, active ? 'produit.activé' : 'produit.désactivé', toggle[1]);
    return json({ message: active ? 'Produit activé.' : 'Produit désactivé.' });
  }
  if (id && m === 'DELETE') {
    const used = await env.DB.prepare('SELECT (SELECT COUNT(*) FROM access_codes WHERE product_id=?) + (SELECT COUNT(*) FROM orders WHERE product_id=?) AS total').bind(id[1], id[1]).first();
    if (used.total) return fail('Ce produit a déjà des codes ou des commandes. Désactive-le au lieu de le supprimer.', 409);
    const r = await env.DB.prepare('DELETE FROM products WHERE id=?').bind(id[1]).run();
    if (!r.meta.changes) return fail('Produit introuvable.', 404);
    await audit(env, user, 'produit.supprimé', id[1]);
    return json({ message: 'Produit supprimé.' });
  }
  return fail('Route inconnue.', 404);
}

const HEADER_WORDS = ['produit', 'product', 'categorie', 'catégorie', 'category', 'libellé', 'libelle', 'code'];
const normLabel = s => String(s ?? '').toLowerCase().replace(/[·•|]/g, ' ').replace(/\s+/g, ' ').trim();
function matchProduct(label, products) {
  const k = normLabel(label);
  const exact = products.filter(p => [`${p.name} ${p.duration}`, `${p.category} ${p.duration}`].some(x => normLabel(x) === k));
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) return null;
  const byName = products.filter(p => normLabel(p.name) === k || normLabel(p.category) === k);
  return byName.length === 1 ? byName[0] : null;
}

// ---------- Codes et stock ----------
async function codes(request, env, user, url) {
  const m = request.method, path = url.pathname, id = path.match(/^\/api\/codes\/(\d+)$/);
  if (path === '/api/codes/summary' && m === 'GET') {
    const s = await env.DB.prepare(`SELECT
      SUM(CASE WHEN status='available' AND (expires_at IS NULL OR expires_at >= date('now')) THEN 1 ELSE 0 END) available,
      SUM(CASE WHEN status='sold' THEN 1 ELSE 0 END) sold,
      SUM(CASE WHEN status='available' AND expires_at < date('now') THEN 1 ELSE 0 END) expired
      FROM access_codes`).first();
    return json({ available: s.available || 0, sold: s.sold || 0, expired: s.expired || 0 });
  }
  if (path === '/api/codes' && m === 'GET') {
    const status = url.searchParams.get('status') || null, productId = asInt(url.searchParams.get('product_id'));
    const rows = await env.DB.prepare(`SELECT * FROM (
        SELECT c.id, c.product_id, p.name AS product,
          CASE WHEN c.status='available' AND c.expires_at IS NOT NULL AND c.expires_at < date('now') THEN 'expired' ELSE c.status END AS status,
          c.expires_at, c.sold_at, o.id AS order_id, cu.name AS customer, c.created_at
        FROM access_codes c JOIN products p ON p.id=c.product_id
        LEFT JOIN orders o ON o.id=(SELECT o2.id FROM orders o2 WHERE o2.code_id=c.id AND o2.status<>'cancelled' ORDER BY o2.id DESC LIMIT 1) LEFT JOIN customers cu ON cu.id=o.customer_id
      ) WHERE (? IS NULL OR status=?) AND (? IS NULL OR product_id=?) ORDER BY id DESC LIMIT 500`).bind(status, status, productId, productId).all();
    return json(rows.results);
  }
  if (path === '/api/codes' && m === 'POST') {
    const b = await body(request), productId = asInt(b.product_id);
    const expires = b.expires_at ? String(b.expires_at).trim() : null;
    if (expires && !DATE_RE.test(expires)) return fail("Date d'expiration invalide (format AAAA-MM-JJ).");
    const list = Array.isArray(b.codes) ? b.codes : String(b.codes || '').split(/\r?\n/);
    const clean = [...new Set(list.map(x => String(x).trim()).filter(Boolean))];
    if (!productId || !clean.length) return fail('Sélectionne un produit et saisis au moins un code.');
    if (clean.length > 5000) return fail('Maximum 5000 codes par import.');
    const product = await env.DB.prepare('SELECT id FROM products WHERE id=?').bind(productId).first();
    if (!product) return fail('Produit introuvable.', 404);
    let added = 0;
    for (let i = 0; i < clean.length; i += 100) {
      const stmts = clean.slice(i, i + 100).map(code => env.DB.prepare('INSERT OR IGNORE INTO access_codes(product_id,code,expires_at) VALUES(?,?,?)').bind(productId, code, expires));
      const res = await env.DB.batch(stmts);
      added += res.reduce((n, r) => n + (r.meta.changes || 0), 0);
    }
    await audit(env, user, 'codes.importés', `${added} code(s), produit #${productId}`);
    return json({ added, duplicates: clean.length - added, message: `${added} code(s) ajouté(s), ${clean.length - added} doublon(s) ignoré(s).` }, 201);
  }
  if (path === '/api/codes/auto' && m === 'POST') {
    const b = await body(request);
    const defaultExp = b.expires_at ? String(b.expires_at).trim() : null;
    if (defaultExp && !DATE_RE.test(defaultExp)) return fail("Date d'expiration invalide (format AAAA-MM-JJ).");
    const lines = String(b.content || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    if (!lines.length) return fail('Le fichier ou la saisie est vide.');
    if (lines.length > 5000) return fail('Maximum 5000 lignes par import.');
    const products = (await env.DB.prepare('SELECT id, name, category, duration FROM products WHERE active=1').all()).results;
    const isDate = x => /^\d{4}-\d{2}-\d{2}$/.test(x) || /^\d{2}\/\d{2}\/\d{4}$/.test(x);
    const toIso = x => { const m = x.match(/^(\d{2})\/(\d{2})\/(\d{4})$/); return m ? `${m[3]}-${m[2]}-${m[1]}` : x; };
    const groups = new Map(), unmatched = [];
    let skipped = 0;
    for (const line of lines) {
      const raw = line.split(/[;,\t|]/).map(x => x.trim()).filter(Boolean);
      if (raw.some(x => HEADER_WORDS.includes(normLabel(x)))) { skipped++; continue; }
      const dates = raw.filter(isDate).map(toIso);
      const parts = raw.filter(x => !isDate(x));
      if (parts.length < 2) { unmatched.push({ line, reason: 'Format attendu : Produit;Expire le (facultatif);Code' }); continue; }
      if (dates.length && !DATE_RE.test(dates[0])) { unmatched.push({ line, reason: 'Date d’expiration invalide' }); continue; }
      const code = parts[parts.length - 1], label = parts.slice(0, -1).join(' ');
      const exp = dates[0] || defaultExp;
      const p = matchProduct(label, products);
      if (!p) { unmatched.push({ line, reason: `Produit « ${label} » introuvable ou ambigu` }); continue; }
      const key = `${p.id}|${exp || ''}`;
      if (!groups.has(key)) groups.set(key, { product: p, expires: exp, codes: new Set() });
      groups.get(key).codes.add(code);
    }
    let added = 0, total = 0;
    const summary = [];
    for (const { product, expires: exp, codes: set } of groups.values()) {
      const list = [...set];
      let n = 0;
      total += list.length;
      for (let i = 0; i < list.length; i += 100) {
        const res = await env.DB.batch(list.slice(i, i + 100).map(code => env.DB.prepare('INSERT OR IGNORE INTO access_codes(product_id,code,expires_at) VALUES(?,?,?)').bind(product.id, code, exp)));
        n += res.reduce((sum, r) => sum + (r.meta.changes || 0), 0);
      }
      added += n;
      summary.push({ product: `${product.name} · ${product.duration}${exp ? ' · expire le ' + exp : ''}`, added: n, duplicates: list.length - n });
    }
    await audit(env, user, 'codes.import_auto', `${added} code(s)`);
    return json({ added, duplicates: total - added, skipped, unmatched_count: unmatched.length, unmatched: unmatched.slice(0, 50), summary,
      message: `${added} code(s) ajouté(s), ${total - added} doublon(s), ${unmatched.length} ligne(s) non reconnue(s).` }, 201);
  }
  if (id && m === 'DELETE') {
    const st = await env.DB.prepare('SELECT status FROM access_codes WHERE id=?').bind(id[1]).first();
    if (!st || st.status !== 'available') return fail('Code introuvable ou déjà vendu.', 409);
    // Une ancienne commande annulée peut encore pointer vers ce code : on la détache, sans supprimer la commande
    const [, r] = await env.DB.batch([
      env.DB.prepare('UPDATE orders SET code_id=NULL WHERE code_id=?').bind(id[1]),
      env.DB.prepare("DELETE FROM access_codes WHERE id=? AND status='available'").bind(id[1])
    ]);
    if (!r.meta.changes) return fail('Code introuvable ou déjà vendu.', 409);
    await audit(env, user, 'code.supprimé', id[1]);
    return json({ message: 'Code supprimé.' });
  }
  return fail('Route inconnue.', 404);
}

// ---------- Clients ----------
function customerInput(b) {
  const name = String(b.name || '').trim();
  if (!name) return { error: 'Le nom du client est obligatoire.' };
  const email = String(b.email || '').trim();
  if (email && !EMAIL_RE.test(email)) return { error: 'Email invalide.' };
  return { value: { name, email, phone: String(b.phone || '').replace(/\s+/g, ' ').trim(), notes: String(b.notes || '').slice(0, 1000) } };
}
async function customers(request, env, user, url) {
  const m = request.method, path = url.pathname, id = path.match(/^\/api\/customers\/(\d+)$/), hist = path.match(/^\/api\/customers\/(\d+)\/history$/);
  if (user.role !== 'admin' && m !== 'GET' && m !== 'DELETE' && !(await permsFor(env, user)).customers) return fail('Action non autorisée pour ton compte.', 403);
  if (path === '/api/customers' && m === 'GET') {
    const q = `%${(url.searchParams.get('q') || '').trim()}%`;
    const rows = await env.DB.prepare(`SELECT c.*,
      (SELECT COUNT(*) FROM orders o WHERE o.customer_id=c.id AND o.status='paid') orders_paid,
      (SELECT COALESCE(SUM(o.amount),0) FROM orders o WHERE o.customer_id=c.id AND o.status='paid') total_spent
      FROM customers c WHERE c.name LIKE ? OR c.phone LIKE ? OR c.email LIKE ? ORDER BY c.id DESC`).bind(q, q, q).all();
    return json(rows.results);
  }
  if (path === '/api/customers' && m === 'POST') {
    const parsed = customerInput(await body(request));
    if (parsed.error) return fail(parsed.error);
    const v = parsed.value;
    const r = await env.DB.prepare('INSERT INTO customers(name,email,phone,notes) VALUES(?,?,?,?)').bind(v.name, v.email, v.phone, v.notes).run();
    await audit(env, user, 'client.ajouté', v.name);
    return json({ id: r.meta.last_row_id, message: 'Client ajouté.' }, 201);
  }
  if (id && m === 'PUT') {
    const parsed = customerInput(await body(request));
    if (parsed.error) return fail(parsed.error);
    const v = parsed.value;
    const r = await env.DB.prepare('UPDATE customers SET name=?,email=?,phone=?,notes=? WHERE id=?').bind(v.name, v.email, v.phone, v.notes, id[1]).run();
    if (!r.meta.changes) return fail('Client introuvable.', 404);
    await audit(env, user, 'client.modifié', v.name);
    return json({ message: 'Client modifié.' });
  }
  if (hist && m === 'GET') {
    const c = await env.DB.prepare('SELECT * FROM customers WHERE id=?').bind(hist[1]).first();
    if (!c) return fail('Client introuvable.', 404);
    const orders = await env.DB.prepare('SELECT o.id, o.product_id, o.amount, o.status, o.payment_method, o.created_at, p.name product FROM orders o JOIN products p ON p.id=o.product_id WHERE o.customer_id=? ORDER BY o.id DESC').bind(c.id).all();
    const total = orders.results.filter(o => o.status === 'paid').reduce((n, o) => n + Number(o.amount || 0), 0);
    return json({ customer: c, orders: orders.results, total_spent: total });
  }
  if (id && m === 'DELETE') {
    const used = await env.DB.prepare('SELECT COUNT(*) n FROM orders WHERE customer_id=?').bind(id[1]).first();
    if (used.n) return fail('Ce client a des commandes. Impossible de le supprimer.', 409);
    const r = await env.DB.prepare('DELETE FROM customers WHERE id=?').bind(id[1]).run();
    if (!r.meta.changes) return fail('Client introuvable.', 404);
    await audit(env, user, 'client.supprimé', id[1]);
    return json({ message: 'Client supprimé.' });
  }
  return fail('Route inconnue.', 404);
}

// ---------- Commandes, remboursements, factures ----------
async function orders(request, env, user, url) {
  const m = request.method, path = url.pathname;
  const id = path.match(/^\/api\/orders\/(\d+)$/), status = path.match(/^\/api\/orders\/(\d+)\/status$/), invoice = path.match(/^\/api\/orders\/(\d+)\/invoice$/);
  if (path === '/api/orders' && m === 'GET') {
    const st = url.searchParams.get('status') || null, q = `%${(url.searchParams.get('q') || '').trim()}%`;
    const rows = await env.DB.prepare(`${ORDER_SELECT} WHERE (? IS NULL OR o.status=?) AND (c.name LIKE ? OR p.name LIKE ? OR CAST(o.id AS TEXT) LIKE ?) ORDER BY o.id DESC LIMIT 300`).bind(st, st, q, q, q).all();
    return json(rows.results);
  }
  if (id && m === 'GET') {
    const o = await env.DB.prepare(`${ORDER_SELECT} WHERE o.id=?`).bind(id[1]).first();
    if (!o) return fail('Commande introuvable.', 404);
    return json(o);
  }
  if (path === '/api/orders' && m === 'POST') {
    const b = await body(request);
    const customerId = asInt(b.customer_id), productId = asInt(b.product_id), discount = asInt(b.discount ?? 0);
    if (!customerId || !productId) return fail('Client et produit requis.');
    if (discount === null) return fail('Remise invalide.');
    const payment = PAYMENT_METHODS.includes(b.payment_method) ? b.payment_method : 'manual';
    const newStatus = b.status === 'paid' ? 'paid' : 'pending';
    const [customer, product] = await Promise.all([
      env.DB.prepare('SELECT id FROM customers WHERE id=?').bind(customerId).first(),
      env.DB.prepare('SELECT id, price, requires_code FROM products WHERE id=? AND active=1').bind(productId).first()
    ]);
    if (!customer || !product) return fail('Client ou produit invalide ou désactivé.');
    if (discount > product.price) return fail('La remise ne peut pas dépasser le prix du produit.');
    const amount = product.price - discount;
    const needsCode = !!product.requires_code;
    const recharge = String(b.recharge_number || '').trim();
    if (!needsCode && !recharge) return fail('Numéro à recharger obligatoire pour ce produit.');
    let code = null;
    if (needsCode) {
      code = await env.DB.prepare("SELECT id, code FROM access_codes WHERE product_id=? AND status='available' AND (expires_at IS NULL OR expires_at >= date('now')) ORDER BY id LIMIT 1").bind(productId).first();
      if (!code) return fail('Stock épuisé : aucun code disponible pour ce produit.', 409);
      // Réservation atomique : un code ne peut être vendu qu'une seule fois
      const claim = await env.DB.prepare("UPDATE access_codes SET status='sold', sold_at=datetime('now') WHERE id=? AND status='available'").bind(code.id).run();
      if (!claim.meta.changes) return fail('Code déjà vendu, réessaie.', 409);
    }
    let orderId;
    try {
      const r = await env.DB.prepare(`INSERT INTO orders(customer_id,product_id,code_id,amount,discount,status,payment_method,paid_at,recharge_number) VALUES(?,?,?,?,?,?,?,${newStatus === 'paid' ? "datetime('now')" : 'NULL'},?)`).bind(customerId, productId, code ? code.id : null, amount, discount, newStatus, payment, recharge || null).run();
      orderId = r.meta.last_row_id;
    } catch (e) {
      if (code) await env.DB.prepare("UPDATE access_codes SET status='available', sold_at=NULL WHERE id=?").bind(code.id).run();
      throw e;
    }
    if (code) await env.DB.prepare('UPDATE access_codes SET order_id=? WHERE id=?').bind(orderId, code.id).run();
    await audit(env, user, 'commande.créée', `#${orderId}, ${amount} DA`);
    return json({ id: orderId, access_code: code ? code.code : null, amount, message: 'Commande créée.' }, 201);
  }
  if (status && m === 'PATCH') {
    const b = await body(request), target = String(b.status || '');
    if (user.role !== 'admin') { const pm = await permsFor(env, user); if (target === 'paid' ? !pm.pay : !pm.refund) return fail('Action non autorisée pour ton compte. Demande à l’administrateur.', 403); }
    if (!ORDER_STATUSES.includes(target)) return fail('Statut invalide.');
    const o = await env.DB.prepare('SELECT * FROM orders WHERE id=?').bind(status[1]).first();
    if (!o) return fail('Commande introuvable.', 404);
    if (!ORDER_TRANSITIONS[o.status].includes(target)) return fail(`Passage de « ${o.status} » à « ${target} » impossible.`, 409);
    if (target === 'paid') {
      await env.DB.prepare("UPDATE orders SET status='paid', paid_at=datetime('now') WHERE id=?").bind(o.id).run();
    } else if (target === 'cancelled') {
      await env.DB.prepare("UPDATE orders SET status='cancelled', cancelled_at=datetime('now') WHERE id=?").bind(o.id).run();
      await env.DB.prepare("UPDATE access_codes SET status='available', sold_at=NULL, order_id=NULL WHERE id=? AND order_id=?").bind(o.code_id, o.id).run();
    } else if (target === 'refunded') {
      const refund = (b.refund_amount === undefined || b.refund_amount === '') ? o.amount : asInt(b.refund_amount);
      if (refund === null || refund > o.amount) return fail('Montant de remboursement invalide.');
      await env.DB.prepare("UPDATE orders SET status='refunded', refund_amount=?, refunded_at=datetime('now') WHERE id=?").bind(refund, o.id).run();
      if (b.release_code === true) await env.DB.prepare("UPDATE access_codes SET status='available', sold_at=NULL, order_id=NULL WHERE id=? AND order_id=?").bind(o.code_id, o.id).run();
    }
    await audit(env, user, `commande.${target}`, `#${o.id}`);
    return json({ message: 'Statut modifié.' });
  }
  if (invoice && m === 'GET') {
    const o = await env.DB.prepare(`${ORDER_SELECT} WHERE o.id=?`).bind(invoice[1]).first();
    if (!o) return fail('Commande introuvable.', 404);
    return json({
      number: 'VNT-' + String(o.id).padStart(6, '0'), date: o.created_at, format: url.searchParams.get('format') === 'ticket' ? 'ticket' : 'facture',
      shop: await getSettings(env),
      order: { id: o.id, status: o.status, amount: o.amount, discount: o.discount, list_price: o.list_price, payment_method: o.payment_method, product: o.product, customer: o.customer, phone: o.phone, access_code: o.access_code }
    });
  }
  return fail('Route inconnue.', 404);
}

// ---------- Dépenses et finances ----------
async function expenses(request, env, user, url) {
  const m = request.method, id = url.pathname.match(/^\/api\/expenses\/(\d+)$/);
  if (url.pathname === '/api/expenses' && m === 'GET') {
    const month = monthParam(url);
    const rows = await env.DB.prepare("SELECT * FROM expenses WHERE (? IS NULL OR substr(spent_at,1,7)=?) ORDER BY spent_at DESC, id DESC").bind(month, month).all();
    return json(rows.results);
  }
  if (url.pathname === '/api/expenses' && m === 'POST') {
    const b = await body(request);
    const label = String(b.label || '').trim(), amount = asInt(b.amount);
    const spent = String(b.spent_at || new Date().toISOString().slice(0, 10));
    if (!label) return fail('Libellé obligatoire.');
    if (!amount) return fail('Montant invalide.');
    if (!DATE_RE.test(spent)) return fail('Date invalide (AAAA-MM-JJ).');
    const r = await env.DB.prepare('INSERT INTO expenses(label,category,amount,spent_at) VALUES(?,?,?,?)').bind(label, String(b.category || 'Autres').slice(0, 60), amount, spent).run();
    await audit(env, user, 'dépense.ajoutée', `${label}, ${amount} DA`);
    return json({ id: r.meta.last_row_id, message: 'Dépense ajoutée.' }, 201);
  }
  if (id && m === 'DELETE') {
    const r = await env.DB.prepare('DELETE FROM expenses WHERE id=?').bind(id[1]).run();
    if (!r.meta.changes) return fail('Dépense introuvable.', 404);
    await audit(env, user, 'dépense.supprimée', id[1]);
    return json({ message: 'Dépense supprimée.' });
  }
  return fail('Route inconnue.', 404);
}
async function periodTotals(env, month, flexy) {
  const cat = flexy ? "p.category = 'Flexy'" : "p.category <> 'Flexy'";
  const [sales, costs, refunds] = await Promise.all([
    env.DB.prepare(`SELECT COALESCE(SUM(o.amount),0) total, COUNT(*) n FROM orders o JOIN products p ON p.id=o.product_id WHERE ${cat} AND o.status IN ('paid','refunded') AND strftime('%Y-%m', COALESCE(o.paid_at,o.created_at))=?`).bind(month).first(),
    env.DB.prepare(`SELECT COALESCE(SUM(CASE WHEN p.requires_code=0 OR ac.status='sold' THEN COALESCE(p.purchase_price,0) ELSE 0 END),0) total FROM orders o JOIN products p ON p.id=o.product_id LEFT JOIN access_codes ac ON ac.id=o.code_id WHERE ${cat} AND o.status IN ('paid','refunded') AND strftime('%Y-%m', COALESCE(o.paid_at,o.created_at))=?`).bind(month).first(),
    env.DB.prepare(`SELECT COALESCE(SUM(o.refund_amount),0) total FROM orders o JOIN products p ON p.id=o.product_id WHERE ${cat} AND o.status='refunded' AND strftime('%Y-%m', o.refunded_at)=?`).bind(month).first()
  ]);
  const net = sales.total - refunds.total;
  return { sales: sales.total, sales_count: sales.n, refunds: refunds.total, net_revenue: net, cost_of_codes: costs.total, profit: net - costs.total };
}
async function finance(url, env) {
  if (url.pathname === '/api/finance/monthly') return monthlyReport(env);
  const month = monthParam(url) || bucketKey(new Date(), 'month');
  const [main, flex, exp, movements] = await Promise.all([
    periodTotals(env, month, false),
    periodTotals(env, month, true),
    env.DB.prepare("SELECT COALESCE(SUM(amount),0) total FROM expenses WHERE substr(spent_at,1,7)=?").bind(month).first(),
    env.DB.prepare(`SELECT * FROM (
        SELECT 'vente' AS type, COALESCE(o.paid_at,o.created_at) AS date, o.amount AS amount, p.name AS label FROM orders o JOIN products p ON p.id=o.product_id WHERE p.category <> 'Flexy' AND o.status='paid' AND strftime('%Y-%m', COALESCE(o.paid_at,o.created_at))=?
        UNION ALL
        SELECT 'remboursement', o.refunded_at, o.refund_amount, p.name FROM orders o JOIN products p ON p.id=o.product_id WHERE p.category <> 'Flexy' AND o.status='refunded' AND strftime('%Y-%m', o.refunded_at)=?
        UNION ALL
        SELECT 'dépense', spent_at, amount, label FROM expenses WHERE substr(spent_at,1,7)=?
      ) ORDER BY date DESC LIMIT 200`).bind(month, month, month).all()
  ]);
  return json({
    month, sales: main.sales, sales_count: main.sales_count, refunds: main.refunds, net_revenue: main.net_revenue,
    cost_of_codes: main.cost_of_codes, expenses: exp.total, profit: main.profit - exp.total, movements: movements.results,
    flexy: { sales: flex.sales, sales_count: flex.sales_count, refunds: flex.refunds, net_revenue: flex.net_revenue, cost: flex.cost_of_codes, profit: flex.profit }
  });
}
async function monthlyReport(env) {
  const grp = async flexy => {
    const cat = flexy ? "p.category = 'Flexy'" : "p.category <> 'Flexy'";
    const [sales, refunds, costs] = await Promise.all([
      env.DB.prepare(`SELECT strftime('%Y-%m', COALESCE(o.paid_at,o.created_at)) m, SUM(o.amount) s FROM orders o JOIN products p ON p.id=o.product_id WHERE ${cat} AND o.status IN ('paid','refunded') GROUP BY m`).all(),
      env.DB.prepare(`SELECT strftime('%Y-%m', o.refunded_at) m, SUM(o.refund_amount) s FROM orders o JOIN products p ON p.id=o.product_id WHERE ${cat} AND o.status='refunded' GROUP BY m`).all(),
      env.DB.prepare(`SELECT strftime('%Y-%m', COALESCE(o.paid_at,o.created_at)) m, SUM(CASE WHEN p.requires_code=0 OR ac.status='sold' THEN COALESCE(p.purchase_price,0) ELSE 0 END) s FROM orders o JOIN products p ON p.id=o.product_id LEFT JOIN access_codes ac ON ac.id=o.code_id WHERE ${cat} AND o.status IN ('paid','refunded') GROUP BY m`).all()
    ]);
    const map = rs => Object.fromEntries(rs.results.map(r => [r.m, Number(r.s) || 0]));
    return { S: map(sales), R: map(refunds), C: map(costs) };
  };
  const [main, flex, exp] = await Promise.all([grp(false), grp(true), env.DB.prepare("SELECT substr(spent_at,1,7) m, SUM(amount) s FROM expenses GROUP BY m").all()]);
  const E = Object.fromEntries(exp.results.map(r => [r.m, Number(r.s) || 0]));
  return json({
    months: bucketLabels('month').map(m => {
      const net = (main.S[m] || 0) - (main.R[m] || 0), cost = main.C[m] || 0, ex = E[m] || 0;
      const fnet = (flex.S[m] || 0) - (flex.R[m] || 0), fcost = flex.C[m] || 0;
      return { month: m, sales: main.S[m] || 0, refunds: main.R[m] || 0, cost_of_codes: cost, expenses: ex, profit: net - cost - ex,
        flexy: { sales: flex.S[m] || 0, refunds: flex.R[m] || 0, cost: fcost, profit: fnet - fcost } };
    })
  });
}

// ---------- Paramètres, audit, sauvegarde ----------
async function getSettings(env) {
  const rows = await env.DB.prepare('SELECT key, value FROM shop_settings').all();
  const s = { ...SETTINGS_DEFAULTS };
  for (const r of rows.results) if (r.key in s) s[r.key] = r.value;
  return s;
}
async function settings(request, env, user) {
  if (request.method === 'GET') return json(await getSettings(env));
  if (request.method === 'PUT') {
    const b = await body(request);
    if (b.seuil_stock !== undefined && !(Number.isInteger(Number(b.seuil_stock)) && Number(b.seuil_stock) >= 0)) return fail('Seuil de stock invalide : nombre entier, 0 ou plus (0 désactive l’alerte).');
    if (Object.keys(b).some(k => k.startsWith('perm_') && !['0', '1'].includes(String(b[k])))) return fail('Valeur de permission invalide.');
    const inRange = (v, max) => Number.isInteger(Number(v)) && Number(v) >= 1 && Number(v) <= max;
    if (b.alerte_expiration_jours !== undefined && !inRange(b.alerte_expiration_jours, 365)) return fail('Délai d’alerte d’expiration : entre 1 et 365 jours.');
    if (b.rappel_sauvegarde_jours !== undefined && !inRange(b.rappel_sauvegarde_jours, 365)) return fail('Délai de rappel de sauvegarde : entre 1 et 365 jours.');
    const stmts = Object.keys(SETTINGS_DEFAULTS).filter(k => b[k] !== undefined).map(k =>
      env.DB.prepare('INSERT INTO shop_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').bind(k, String(b[k]).trim().slice(0, 300)));
    if (stmts.length) await env.DB.batch(stmts);
    await audit(env, user, 'paramètres.modifiés', `${stmts.length} champ(s)`);
    return json({ message: 'Paramètres enregistrés.' });
  }
  return fail('Route inconnue.', 404);
}
async function auditList(url, env) {
  const limit = Math.min(asInt(url.searchParams.get('limit')) || 100, 500);
  const q = `%${(url.searchParams.get('q') || '').trim()}%`;
  const who = (url.searchParams.get('user') || '').trim();
  const from = DATE_RE.test(url.searchParams.get('from') || '') ? url.searchParams.get('from') : '1970-01-01';
  const to = DATE_RE.test(url.searchParams.get('to') || '') ? url.searchParams.get('to') : '2999-12-31';
  const rows = await env.DB.prepare(`SELECT * FROM audit_log WHERE (action LIKE ? OR detail LIKE ?) AND (? = '' OR user_email = ?) AND date(created_at) BETWEEN ? AND ? ORDER BY id DESC LIMIT ?`).bind(q, q, who, who, from, to, limit).all();
  return json(rows.results);
}
async function backup(env, user) {
  const tables = ['products', 'customers', 'orders', 'access_codes', 'expenses', 'shop_settings', 'audit_log'];
  const out = { created_at: new Date().toISOString() };
  for (const t of tables) out[t] = (await env.DB.prepare(`SELECT * FROM ${t}`).all()).results;
  await setSetting(env, 'last_backup', new Date().toISOString());
  await audit(env, user, 'sauvegarde', out.created_at);
  return new Response(JSON.stringify(out, null, 2), { headers: { 'content-type': 'application/json; charset=utf-8', 'content-disposition': `attachment; filename="streamcards-sauvegarde-${out.created_at.slice(0, 10)}.json"`, 'cache-control': 'no-store' } });
}

// ---------- Flexy (recharges des opérateurs) ----------
const FLEXY_OPERATORS = { mobilis: 'Mobilis', djezzy: 'Djezzy', ooredoo: 'Ooredoo' };
const FLEXY_AMOUNTS = [40, 50, 90, 100, 150, 190, 200, 300, 500, 1000];
async function setSetting(env, key, value) {
  await env.DB.prepare('INSERT INTO shop_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').bind(key, String(value)).run();
}
async function flexyState(env) {
  const s = await getSettings(env);
  const operators = Object.entries(FLEXY_OPERATORS).map(([key, label]) => ({ key, label, balance: Number(s[`bal_${key}`]) || 0, commission: Number(s[`com_${key}`]) || 0 }));
  const today = await env.DB.prepare("SELECT p.name, COUNT(o.id) n, COALESCE(SUM(o.amount),0) total FROM orders o JOIN products p ON p.id=o.product_id WHERE p.category='Flexy' AND o.status='paid' AND date(o.created_at)=date('now') GROUP BY p.name ORDER BY total DESC").all();
  return { operators, amounts: FLEXY_AMOUNTS, today: today.results };
}
async function flexySale(request, env, user) {
  const b = await body(request);
  const op = Object.prototype.hasOwnProperty.call(FLEXY_OPERATORS, b.operator) ? b.operator : null;
  const amount = asInt(b.amount);
  const number = String(b.number || '').replace(/\s+/g, '');
  if (!op) return fail('Opérateur invalide.');
  if (!amount || !FLEXY_AMOUNTS.includes(amount)) return fail('Montant invalide.');
  if (!/^\d{9,10}$/.test(number)) return fail('Numéro invalide : 9 ou 10 chiffres.');
  const s = await getSettings(env);
  const commission = Number(s[`com_${op}`]) || 0;
  const purchase = Math.round(amount * (1 - commission / 100));
  const name = `${FLEXY_OPERATORS[op]} ${amount} DA`;
  let product = await env.DB.prepare("SELECT id FROM products WHERE name=? AND category='Flexy' AND duration='Sans durée' AND price=?").bind(name, amount).first();
  if (product) {
    await env.DB.prepare('UPDATE products SET purchase_price=? WHERE id=?').bind(purchase, product.id).run();
  } else {
    const r = await env.DB.prepare("INSERT INTO products(name,category,duration,price,purchase_price,description,active,requires_code) VALUES(?,?,?,?,?,?,1,0)").bind(name, 'Flexy', 'Sans durée', amount, purchase, 'Recharge opérateur').run();
    product = { id: r.meta.last_row_id };
  }
  const phone = String(b.customer_phone || '').trim();
  const cname = String(b.customer_name || '').trim();
  let customer = phone ? await env.DB.prepare('SELECT id FROM customers WHERE phone=?').bind(phone).first() : null;
  if (!customer) {
    const r = await env.DB.prepare('INSERT INTO customers(name,email,phone,notes) VALUES(?,?,?,?)').bind(cname || `Client ${number}`, '', phone, '').run();
    customer = { id: r.meta.last_row_id };
  }
  const r = await env.DB.prepare("INSERT INTO orders(customer_id,product_id,code_id,amount,discount,status,payment_method,paid_at,recharge_number) VALUES(?,?,NULL,?,0,'paid','manual',datetime('now'),?)").bind(customer.id, product.id, amount, number).run();
  const balance = (Number(s[`bal_${op}`]) || 0) - amount;
  await setSetting(env, `bal_${op}`, balance);
  await audit(env, user, 'flexy.recharge', `${name} · ${number} · commande #${r.meta.last_row_id}`);
  return json({ id: r.meta.last_row_id, balance, message: 'Recharge enregistrée.' }, 201);
}
async function flexyBalance(request, env, user) {
  const b = await body(request);
  if (!Object.prototype.hasOwnProperty.call(FLEXY_OPERATORS, b.operator)) return fail('Opérateur invalide.');
  if (b.balance !== undefined && b.balance !== '') {
    const v = Number(b.balance);
    if (!Number.isFinite(v) || v < 0) return fail('Solde invalide.');
    await setSetting(env, `bal_${b.operator}`, Math.round(v));
  }
  if (b.commission !== undefined && b.commission !== '') {
    const c = Number(b.commission);
    if (!Number.isFinite(c) || c < 0 || c > 100) return fail('Commission invalide (de 0 à 100 %).');
    await setSetting(env, `com_${b.operator}`, c);
  }
  await audit(env, user, 'flexy.réglages', b.operator);
  return json({ message: 'Réglages enregistrés.' });
}

// ---------- Historique Flexy (uniquement les recharges) ----------
async function flexyHistory(url, env) {
  const opKey = Object.prototype.hasOwnProperty.call(FLEXY_OPERATORS, url.searchParams.get('operator')) ? url.searchParams.get('operator') : '';
  const label = opKey ? FLEXY_OPERATORS[opKey] : '';
  const from = DATE_RE.test(url.searchParams.get('from') || '') ? url.searchParams.get('from') : '1970-01-01';
  const to = DATE_RE.test(url.searchParams.get('to') || '') ? url.searchParams.get('to') : '2999-12-31';
  const res = await env.DB.prepare(`SELECT o.id, o.amount, o.status, o.recharge_number, o.payment_method, o.created_at, p.name product, c.name customer, c.phone
    FROM orders o JOIN products p ON p.id=o.product_id JOIN customers c ON c.id=o.customer_id
    WHERE p.category='Flexy' AND date(o.created_at) BETWEEN ? AND ? AND (? = '' OR p.name LIKE ?)
    ORDER BY o.id DESC LIMIT 500`).bind(from, to, label, `${label} %`).all();
  const operatorOf = name => {
    const hit = Object.values(FLEXY_OPERATORS).find(l => name.startsWith(l + ' '));
    return hit || '—';
  };
  const byOperator = {};
  for (const k of Object.keys(FLEXY_OPERATORS)) byOperator[k] = { count: 0, amount: 0 };
  let count = 0, amount = 0;
  const rows = res.results.map(r => {
    const operator = operatorOf(r.product);
    if (r.status === 'paid') {
      count++; amount += Number(r.amount) || 0;
      const key = Object.keys(FLEXY_OPERATORS).find(k => FLEXY_OPERATORS[k] === operator);
      if (key) { byOperator[key].count++; byOperator[key].amount += Number(r.amount) || 0; }
    }
    return { ...r, operator };
  });
  return { rows, totals: { count, amount }, byOperator };
}

// ---------- Équipe et clé de secours ----------
const ROLES = ['admin', 'vendeur'];
const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function makeRecoveryKey() {
  const bytes = crypto.getRandomValues(new Uint8Array(20));
  let raw = '';
  for (const b of bytes) raw += RECOVERY_ALPHABET[b % 32];
  return raw.match(/.{4}/g).join('-');
}
async function listUsers(env) {
  const rows = await env.DB.prepare('SELECT id, email, role, active, created_at FROM users ORDER BY id').all();
  return json(rows.results);
}
async function createUser(request, env, user) {
  const b = await body(request);
  const email = String(b.email || '').trim().toLowerCase();
  const password = String(b.password || '');
  const role = ROLES.includes(b.role) ? b.role : 'vendeur';
  if (!EMAIL_RE.test(email)) return fail('Email invalide.');
  if (password.length < 12) return fail('Le mot de passe doit contenir au moins 12 caractères.');
  const exists = await env.DB.prepare('SELECT id FROM users WHERE email=?').bind(email).first();
  if (exists) return fail('Un compte existe déjà avec cet email.', 409);
  const r = await env.DB.prepare('INSERT INTO users(email,password_hash,role,active) VALUES(?,?,?,1)').bind(email, await hashPassword(password), role).run();
  await audit(env, user, 'utilisateur.créé', `${email} (${role})`);
  return json({ id: r.meta.last_row_id, message: 'Compte créé.' }, 201);
}
async function updateUser(request, env, user, id) {
  const b = await body(request);
  const target = await env.DB.prepare('SELECT id, email FROM users WHERE id=?').bind(id).first();
  if (!target) return fail('Utilisateur introuvable.', 404);
  const self = String(target.id) === String(user.sub);
  if (self && (b.active === false || (b.role !== undefined && b.role !== 'admin'))) return fail('Tu ne peux pas retirer tes propres droits.', 409);
  if (b.active !== undefined) await env.DB.prepare('UPDATE users SET active=? WHERE id=?').bind(b.active ? 1 : 0, id).run();
  if (b.role !== undefined) {
    if (!ROLES.includes(b.role)) return fail('Rôle invalide.');
    await env.DB.prepare('UPDATE users SET role=? WHERE id=?').bind(b.role, id).run();
  }
  if (b.password !== undefined && b.password !== '') {
    if (String(b.password).length < 12) return fail('Le mot de passe doit contenir au moins 12 caractères.');
    await env.DB.prepare('UPDATE users SET password_hash=? WHERE id=?').bind(await hashPassword(String(b.password)), id).run();
  }
  await audit(env, user, 'utilisateur.modifié', target.email);
  return json({ message: 'Utilisateur mis à jour.' });
}
async function deleteUser(env, user, id) {
  if (String(id) === String(user.sub)) return fail('Tu ne peux pas supprimer ton propre compte.', 409);
  const target = await env.DB.prepare('SELECT email FROM users WHERE id=?').bind(id).first();
  if (!target) return fail('Utilisateur introuvable.', 404);
  await env.DB.prepare('DELETE FROM users WHERE id=?').bind(id).run();
  await audit(env, user, 'utilisateur.supprimé', target.email);
  return json({ message: 'Utilisateur supprimé.' });
}
async function users(request, env, user, url) {
  const m = request.method, id = url.pathname.match(/^\/api\/users\/(\d+)$/);
  if (url.pathname === '/api/users' && m === 'GET') return listUsers(env);
  if (url.pathname === '/api/users' && m === 'POST') return createUser(request, env, user);
  if (id && m === 'PATCH') return updateUser(request, env, user, id[1]);
  if (id && m === 'DELETE') return deleteUser(env, user, id[1]);
  return fail('Route inconnue.', 404);
}
async function makeRecovery(env, user) {
  const key = makeRecoveryKey();
  await env.DB.prepare('UPDATE users SET recovery_hash=? WHERE id=?').bind(await hashPassword(key.replace(/-/g, '')), user.sub).run();
  await audit(env, user, 'clé de secours.générée', user.email);
  return json({ key, message: 'Clé générée. Note-la maintenant : elle ne sera plus affichée.' }, 201);
}
async function resetPassword(request, env) {
  const b = await body(request);
  const email = String(b.email || '').trim().toLowerCase();
  const key = String(b.recovery_key || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const password = String(b.new_password || '');
  if (!email || !key) return fail('Email et clé de secours requis.');
  if (password.length < 12) return fail('Le nouveau mot de passe doit contenir au moins 12 caractères.');
  if (await isLocked(env, email)) return fail('Trop de tentatives. Réessaie dans 15 minutes.', 429);
  const row = await env.DB.prepare('SELECT id, email, recovery_hash FROM users WHERE email=?').bind(email).first();
  if (!row || !row.recovery_hash || !(await verifyPassword(key, row.recovery_hash))) {
    await registerFailure(env, email);
    return fail('Email ou clé de secours incorrect.', 401);
  }
  await env.DB.prepare('UPDATE users SET password_hash=?, recovery_hash=NULL WHERE id=?').bind(await hashPassword(password), row.id).run();
  await env.DB.prepare('DELETE FROM login_attempts WHERE email=?').bind(email).run();
  await audit(env, { email }, 'mot de passe.réinitialisé', 'clé de secours utilisée');
  return json({ message: 'Mot de passe réinitialisé. Connecte-toi avec le nouveau.' });
}

// ---------- Permissions du vendeur ----------
const PERM_DEFAULTS = { pay: true, customers: true, refund: false, profit: false, products: true, codes: true, flexy: true };
async function permsFor(env, user) {
  if (user && user.role === 'admin') return Object.fromEntries(Object.keys(PERM_DEFAULTS).map(k => [k, true]));
  const s = await getSettings(env);
  return Object.fromEntries(Object.keys(PERM_DEFAULTS).map(k => [k, s[`perm_${k}`] !== undefined ? s[`perm_${k}`] === '1' : PERM_DEFAULTS[k]]));
}

// ---------- Catalogue public et demandes des visiteurs ----------
async function publicCatalog(env) {
  const s = await getSettings(env);
  const rows = await env.DB.prepare(`SELECT p.id, p.name, p.category, p.duration, p.price,
    (SELECT COUNT(*) FROM access_codes c WHERE c.product_id=p.id AND c.status='available' AND (c.expires_at IS NULL OR c.expires_at >= date('now'))) stock
    FROM products p WHERE p.active=1 AND p.category <> 'Flexy' AND p.requires_code=1 ORDER BY p.category, p.name, p.id`).all();
  return json({
    shop: { name: s.shop_name, phone: s.shop_phone, address: s.shop_address, currency: s.currency },
    products: rows.results.map(p => ({ id: p.id, name: p.name, category: p.category, duration: p.duration, price: p.price, available: p.stock > 0 }))
  });
}
async function publicDemande(request, env) {
  const b = await body(request);
  if (b.website) return json({ message: 'Demande envoyée. Nous te contacterons rapidement.' }, 201);
  const name = String(b.name || '').trim().slice(0, 80);
  const phone = String(b.phone || '').replace(/[^\d+ ]/g, '').trim().slice(0, 20);
  const note = String(b.note || '').trim().slice(0, 300);
  const productId = asInt(b.product_id);
  if (!name) return fail('Ton nom est requis.');
  if (phone.replace(/\D/g, '').length < 9) return fail('Un numéro de téléphone valide est requis.');
  let label = '';
  if (productId) {
    const p = await env.DB.prepare("SELECT name, duration FROM products WHERE id=? AND active=1 AND category <> 'Flexy' AND requires_code=1").bind(productId).first();
    if (!p) return fail('Produit introuvable.', 404);
    label = `${p.name} · ${p.duration}`;
  }
  const recent = await env.DB.prepare("SELECT COUNT(*) n FROM demandes WHERE phone=? AND created_at >= datetime('now','-1 day')").bind(phone).first();
  if (recent.n >= 5) return fail('Trop de demandes aujourd’hui. Réessaie demain.', 429);
  await env.DB.prepare('INSERT INTO demandes(name,phone,product_id,product_label,note) VALUES(?,?,?,?,?)').bind(name, phone, productId || null, label, note).run();
  return json({ message: 'Demande envoyée. Nous te contacterons rapidement.' }, 201);
}
async function demandesList(env) {
  const rows = await env.DB.prepare('SELECT * FROM demandes ORDER BY id DESC LIMIT 200').all();
  return json(rows.results);
}
async function demandeUpdate(request, env, user, path) {
  const id = path.match(/^\/api\/demandes\/(\d+)$/);
  if (!id) return fail('Route inconnue.', 404);
  const b = await body(request);
  if (!['nouvelle', 'traitée', 'annulée'].includes(b.status)) return fail('Statut invalide.');
  const r = await env.DB.prepare('UPDATE demandes SET status=? WHERE id=?').bind(b.status, id[1]).run();
  if (!r.meta.changes) return fail('Demande introuvable.', 404);
  await audit(env, user, 'demande.' + b.status, `#${id[1]}`);
  return json({ message: 'Demande mise à jour.' });
}

// ---------- Routeur ----------
async function handleApi(request, env) {
  const url = new URL(request.url), path = url.pathname, m = request.method;
  if (path === '/api/health') return json({ ok: true, app: env.APP_NAME || 'StreamCards' });
  if (path === '/api/auth/login' && m === 'POST') return login(request, env);
  if (path === '/api/auth/reset' && m === 'POST') return resetPassword(request, env);
  if (path === '/api/public/catalog' && m === 'GET') return publicCatalog(env);
  if (path === '/api/public/demande' && m === 'POST') return publicDemande(request, env);
  const user = await authenticate(request, env);
  if (!user) return fail('Session expirée ou non autorisée. Connecte-toi.', 401);
  const row = await env.DB.prepare('SELECT id,email,role,active FROM users WHERE id=?').bind(user.sub).first();
  if (!row || !row.active) return fail('Compte désactivé ou introuvable. Reconnecte-toi.', 401);
  user.role = row.role; user.email = row.email;
  if (row.role !== 'admin') {
    const adminOnly = path.startsWith('/api/finance') || path.startsWith('/api/expenses') || path.startsWith('/api/settings') || path === '/api/audit' || path === '/api/backup' || path.startsWith('/api/users') || path === '/api/auth/recovery-key';
    const writes = m !== 'GET' && (path.startsWith('/api/products') || path.startsWith('/api/codes') || path.startsWith('/api/flexy/balance') || (path.startsWith('/api/customers') && m === 'DELETE'));
    if (adminOnly || writes) return fail('Action réservée à l’administrateur.', 403);
  }
  if (path === '/api/auth/me' && m === 'GET') return json({ user: { email: user.email, role: user.role } });
  if (path === '/api/auth/credentials' && m === 'POST') return changeCredentials(request, env, user);
  if (path === '/api/auth/recovery-key' && m === 'POST') return makeRecovery(env, user);
  if (path === '/api/categories' && m === 'GET') return json({ categories: CATEGORIES, durations: DURATIONS, order_statuses: ORDER_STATUSES, payment_methods: PAYMENT_METHODS });
  if (path === '/api/demandes' && m === 'GET') return demandesList(env);
  if (path.startsWith('/api/demandes/') && m === 'PATCH') return demandeUpdate(request, env, user, path);
  if (path === '/api/permissions' && m === 'GET') return json(await permsFor(env, user));
  const pm0 = await permsFor(env, user);
  if (user.role !== 'admin' && ((!pm0.products && path.startsWith('/api/products') && m === 'GET') || (!pm0.codes && path.startsWith('/api/codes') && m === 'GET') || (!pm0.flexy && path.startsWith('/api/flexy')))) return fail('Action non autorisée pour ton compte.', 403);
  if (path === '/api/dashboard' && m === 'GET') return dashboard(url, env, user);
  if (path.startsWith('/api/products')) return products(request, env, user, url);
  if (path.startsWith('/api/codes')) return codes(request, env, user, url);
  if (path.startsWith('/api/customers')) return customers(request, env, user, url);
  if (path.startsWith('/api/orders')) return orders(request, env, user, url);
  if (path.startsWith('/api/expenses')) return expenses(request, env, user, url);
  if (path.startsWith('/api/finance')) return finance(url, env);
  if (path === '/api/flexy' && m === 'GET') {
    const st = await flexyState(env);
    if (user.role !== 'admin') st.operators = st.operators.map(o => ({ key: o.key, label: o.label }));
    return json(st);
  }
  if (path === '/api/flexy/history' && m === 'GET') return json(await flexyHistory(url, env));
  if (path === '/api/flexy/sale' && m === 'POST') return flexySale(request, env, user);
  if (path === '/api/flexy/balance' && m === 'POST') return flexyBalance(request, env, user);
  if (path.startsWith('/api/users')) return users(request, env, user, url);
  if (path === '/api/settings') return settings(request, env, user);
  if (path === '/api/audit' && m === 'GET') return auditList(url, env);
  if (path === '/api/backup' && m === 'GET') return backup(env, user);
  return fail('Route inconnue.', 404);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      try { return await handleApi(request, env); }
      catch (e) { return fail('Erreur serveur : ' + (e?.message || 'inconnue'), 500); }
    }
    return env.ASSETS.fetch(request);
  }
};
