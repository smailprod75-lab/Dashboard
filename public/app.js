const $ = s => document.querySelector(s);
const $$ = s => document.querySelectorAll(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = n => new Intl.NumberFormat('fr-DZ', { style: 'currency', currency: 'DZD', maximumFractionDigits: 0 }).format(Number(n || 0));
const when = s => {
  if (!s) return '—';
  const long = String(s).length > 10;
  const iso = long ? String(s).replace(' ', 'T') + 'Z' : String(s) + 'T00:00:00';
  return new Date(iso).toLocaleString('fr-DZ', long ? { dateStyle: 'short', timeStyle: 'short' } : { dateStyle: 'short' });
};
const STATUS = { paid: 'Payée', pending: 'En attente', cancelled: 'Annulée', refunded: 'Remboursée', available: 'Disponible', sold: 'Vendue', expired: 'Expiré', nouvelle: 'Nouvelle', 'traitée': 'Traitée', 'annulée': 'Annulée' };
const PAYMENTS = { manual: 'Espèces / manuel', baridimob: 'BaridiMob', virement: 'Virement', autre: 'Autre' };
const KINDS = { vente: 'Vente', remboursement: 'Remboursement', 'dépense': 'Dépense' };
const badge = s => `<span class="badge ${esc(s)}">${esc(STATUS[s] || s)}</span>`;
const muted = s => `<small class="muted">${esc(s)}</small>`;
const opt = (list, selected, label = x => x) => list.map(x => `<option value="${esc(x)}" ${String(x) === String(selected) ? 'selected' : ''}>${esc(label(x))}</option>`).join('');
const statCard = (label, value, foot, icon) => `<div class="stat-card"><div class="stat-top">${esc(label)} <span class="stat-icon">${icon}</span></div><div class="stat-value">${value}</div><div class="stat-foot">${esc(foot)}</div></div>`;
const table = (headers, rows, empty = 'Aucune donnée pour le moment.') => rows.length
  ? `<div class="table-wrap"><table><thead><tr>${headers.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`
  : `<div class="empty">${empty}</div>`;

let token = localStorage.getItem('sc_token') || '';
let currentRole = 'admin';
let perms = {};
let currentPage = 'dashboard';
let dashPeriod = 'day';
let financeMonth = '';
let meta = { categories: [], durations: [], order_statuses: [], payment_methods: [] };
let codeFilter = { status: '', product_id: '' };
let orderFilter = { status: '', q: '' };
let lastOrders = [];
let lastCustomers = [];

// ---------- Session et API ----------
function showLogin() { $('#app').classList.add('hidden'); $('#loginScreen').classList.remove('hidden'); }
function applyRole() {
  document.querySelector('.top-user small').textContent = currentRole === 'admin' ? 'Administrateur' : 'Revendeur';
  document.querySelector('.eyebrow').textContent = currentRole === 'admin' ? 'ESPACE ADMINISTRATEUR' : 'ESPACE REVENDEUR';
  if (currentRole !== 'admin') [['codes', perms.codes], ['products', perms.products], ['flexy', perms.flexy], ['flexy-historique', perms.flexy]].forEach(([p, ok]) => { const b = document.querySelector(`[data-page="${p}"]`); if (b) b.classList.toggle('hidden', !ok); });
  ['finance', 'settings'].forEach(p => { const b = document.querySelector(`[data-page="${p}"]`); if (b) b.classList.toggle('hidden', currentRole !== 'admin'); });
}
function showApp(email) {
  applyRole();
  $('#loginScreen').classList.add('hidden'); $('#app').classList.remove('hidden');
  $('#userEmail').textContent = email || 'Admin';
  $('#today').textContent = new Date().toLocaleDateString('fr-DZ', { day: '2-digit', month: 'short', year: 'numeric' });
  navigate(currentPage);
}
function logout() { token = ''; localStorage.removeItem('sc_token'); showLogin(); }
async function api(path, opts = {}) {
  const headers = { 'content-type': 'application/json', ...(opts.headers || {}) };
  if (token) headers.authorization = 'Bearer ' + token;
  const res = await fetch('/api' + path, { ...opts, headers });
  let data = {};
  try { data = await res.json(); } catch {}
  if (res.status === 401 && path !== '/auth/login' && path !== '/auth/credentials' && path !== '/auth/reset') { logout(); throw new Error('Session expirée. Reconnecte-toi.'); }
  if (!res.ok) throw new Error(data.error || `Erreur ${res.status}`);
  return data;
}
async function loadMeta() { meta = await api('/categories'); perms = await api('/permissions'); }
function toast(msg) { const el = $('#toast'); el.textContent = msg; el.classList.add('show'); clearTimeout(el._t); el._t = setTimeout(() => el.classList.remove('show'), 3000); }

$('#loginForm').addEventListener('submit', async e => {
  e.preventDefault(); $('#loginError').textContent = '';
  try {
    const data = await api('/auth/login', { method: 'POST', body: JSON.stringify({ email: $('#loginEmail').value, password: $('#loginPassword').value }) });
    token = data.token; localStorage.setItem('sc_token', token); currentRole = data.user.role;
    $('#loginPassword').value = '';
    await loadMeta(); showApp(data.user.email);
  } catch (err) { $('#loginError').textContent = err.message; }
});
$('#logout').addEventListener('click', logout);
$('#forgotBtn').addEventListener('click', () => { $('#loginForm').classList.add('hidden'); $('#resetForm').classList.remove('hidden'); $('#loginError').textContent = ''; });
$('#backToLogin').addEventListener('click', () => { $('#resetForm').classList.add('hidden'); $('#loginForm').classList.remove('hidden'); $('#loginError').textContent = ''; });
$('#resetForm').addEventListener('submit', async e => {
  e.preventDefault(); $('#loginError').textContent = '';
  try {
    const r = await api('/auth/reset', { method: 'POST', body: JSON.stringify({ email: $('#resetEmail').value, recovery_key: $('#resetKey').value, new_password: $('#resetPassword').value }) });
    toast(r.message); $('#resetForm').reset(); $('#backToLogin').click();
  } catch (err) { $('#loginError').textContent = err.message; }
});
$('#nav').addEventListener('click', e => { const b = e.target.closest('[data-page]'); if (b) navigate(b.dataset.page); });

// ---------- Fermeture des fenêtres ----------
const modalEl = $('#modal');
$('#modalX').addEventListener('click', () => modalEl.close());
$('#modalCancel').addEventListener('click', () => modalEl.close());
modalEl.addEventListener('click', e => {
  const r = modalEl.getBoundingClientRect();
  if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) modalEl.close();
});

// ---------- Navigation et modales ----------
const TITLES = {
  dashboard: ['Tableau de bord', 'Bonjour, Admin 👋', 'Voici un aperçu de ton activité.'],
  products: ['Produits', 'Catalogue des abonnements', 'Prix, durées, catégories et stock.'],
  codes: ['Codes & stock', 'Inventaire des codes', 'Importe, suis et contrôle les codes d’accès.'],
  orders: ['Commandes', 'Ventes et paiements', 'Crée des ventes, valide, annule ou rembourse.'],
  customers: ['Clients', 'Gestion des clients', 'Coordonnées, historique et total dépensé.'],
  flexy: ['Flexy', 'Recharges Mobilis, Djezzy et Ooredoo', 'Montant, numéro, opérateur et soldes en un écran.'],
  'flexy-historique': ['Historique Flexy', 'Recharges uniquement', 'Toutes les recharges Mobilis, Djezzy et Ooredoo, séparées du reste.'],
  finance: ['Finances', 'Revenus, dépenses et bénéfices', 'Suis les mouvements et le bénéfice réel.'],
  settings: ['Paramètres', 'Boutique et sécurité', 'Informations, identifiants, sauvegarde et journal.']
};
const PAGES = { dashboard: renderDashboard, products: renderProducts, codes: renderCodes, orders: renderOrders, customers: renderCustomers, flexy: renderFlexy, 'flexy-historique': renderFlexyHistory, finance: renderFinance, settings: renderSettings };

async function navigate(page) {
  currentPage = page;
  $$('.nav-item').forEach(b => b.classList.toggle('active', b.dataset.page === page));
  const t = TITLES[page] || TITLES.dashboard;
  $('#pageName').textContent = t[0]; $('#heading').textContent = t[1]; $('#subheading').textContent = t[2];
  if (page === 'dashboard' && currentRole !== 'admin') $('#heading').textContent = 'Bonjour 👋';
  $('#pageContent').innerHTML = '<div class="empty">Chargement…</div>';
  try { await PAGES[page]($('#pageContent')); }
  catch (err) { $('#pageContent').innerHTML = `<div class="panel error">${esc(err.message)}</div>`; }
}

function openModal(title, html, onSave, afterRender) {
  const dlg = $('#modal'), form = $('#modalForm');
  $('#modalTitle').textContent = title;
  $('#modalBody').innerHTML = html;
  $('#modalSubmit').style.display = onSave ? '' : 'none';
  $('#modalSubmit').disabled = false;
  form.onsubmit = onSave ? async e => {
    e.preventDefault();
    const btn = $('#modalSubmit'); btn.disabled = true;
    try { await onSave(Object.fromEntries(new FormData(form).entries()), form); dlg.close(); }
    catch (err) { toast(err.message); }
    finally { btn.disabled = false; }
  } : e => { e.preventDefault(); dlg.close(); };
  if (afterRender) afterRender(form);
  dlg.showModal();
}

// ---------- Graphique ----------
function shortLabel(l) { return l.length === 7 ? `${l.slice(5, 7)}/${l.slice(2, 4)}` : `${l.slice(8, 10)}/${l.slice(5, 7)}`; }
function barChart(labels, values) {
  const w = 640, h = 240, pad = 30, max = Math.max(1, ...values), bw = (w - pad * 2) / labels.length, step = Math.ceil(labels.length / 6);
  const bars = values.map((v, i) => {
    const bh = (v / max) * (h - pad * 2), x = pad + i * bw + bw * 0.15, y = h - pad - bh;
    return `<rect class="bar" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${(bw * 0.7).toFixed(1)}" height="${bh.toFixed(1)}" rx="3"><title>${esc(shortLabel(labels[i]))} : ${money(v)}</title></rect>`;
  }).join('');
  const ticks = labels.map((l, i) => i % step === 0 ? `<text class="tick" x="${(pad + i * bw + bw / 2).toFixed(1)}" y="${h - 8}" text-anchor="middle">${esc(shortLabel(l))}</text>` : '').join('');
  return `<svg class="chart" viewBox="0 0 ${w} ${h}" role="img" aria-label="Graphique des ventes">${bars}${ticks}</svg>`;
}

// ---------- Tableau de bord ----------
async function renderDashboard(root) {
  const [d, allProducts] = await Promise.all([api('/dashboard?period=' + dashPeriod), api('/products')]);
  const thr = d.stock_threshold ?? 5;
  const low = allProducts.filter(p => p.active && p.requires_code !== 0 && p.stock < thr);
  const alert = low.length && currentRole === 'admin' ? `<div style="background:#382b13;color:#f7c45d;border:1px solid #6b4f1d;border-radius:12px;padding:12px 16px;margin-bottom:18px">⚠ Stock bas : ${low.map(p => `${esc(p.name)} ${esc(p.duration)} (${p.stock})`).join(' · ')}</div>` : '';
  const waNum = p => { let x = String(p || '').replace(/\D/g, ''); if (x.startsWith('00')) x = x.slice(2); if (x.startsWith('0')) x = '213' + x.slice(1); return x.length >= 10 ? x : ''; };
  const waLink = c => {
    const num = waNum(c.phone);
    if (!num || c.status !== 'sold') return '';
    const msg = `Bonjour ${c.customer || ''}, votre abonnement ${c.product} ${c.duration} expire le ${c.expires_at}. Souhaitez-vous le renouveler ?`;
    return ` · <a href="https://wa.me/${num}?text=${encodeURIComponent(msg)}" target="_blank" rel="noopener" style="color:#065f46;font-weight:700">WhatsApp</a>`;
  };
  const expAlert = (d.expiring || []).length ? `<div style="background:#f5f3ff;color:#4c1d95;border:1px solid #ddd6fe;border-radius:12px;padding:12px 16px;margin-bottom:18px">⏳ Codes qui expirent dans les ${d.expiry_days ?? 7} jours : <b>${d.expiring.length}</b><br>${d.expiring.slice(0, 10).map(c => `${esc(c.product)} ${esc(c.duration)} · ${c.status === 'sold' ? esc(c.customer || 'client inconnu') : 'disponible'} · ${esc(c.expires_at)}${waLink(c)}`).join('<br>')}</div>` : '';
  const periods = { day: 'Jour', week: 'Semaine', month: 'Mois' };
  const tabs = Object.entries(periods).map(([k, v]) => `<button class="tab ${k === dashPeriod ? 'active' : ''}" data-period="${k}">${v}</button>`).join('');
  const top = (d.top || []).map((p, i) => `<li><span class="rank">${i + 1}</span><div><b>${esc(p.name)}</b><small>${p.count} vente(s)</small></div><strong>${money(p.revenue)}</strong></li>`).join('') || '<div class="empty">Aucune vente pour le moment.</div>';
  const recent = table(['Client', 'Produit', 'Montant', 'Statut'], (d.recent || []).map(o => `<tr><td>${esc(o.customer)}</td><td>${esc(o.product)}</td><td>${money(o.amount)}</td><td>${badge(o.status)}</td></tr>`));
  const products = (d.products || []).filter(p => p.category !== 'Flexy').map(p => `<article class="product-card"><div class="product-art">${esc(p.category.toUpperCase())}</div><h3>${esc(p.name)}</h3><p>${esc(p.duration)}</p><div class="product-price">${money(p.price)}</div><span class="stock-pill">${p.requires_code === 0 ? 'Recharge' : p.stock + ' code(s) disponible(s)'}</span></article>`).join('') || '<div class="empty">Ajoute ton premier produit.</div>';
  const bkDays = d.last_backup ? Math.floor((Date.now() - new Date(d.last_backup).getTime()) / 86400000) : null;
  const backupAlert = currentRole === 'admin' && (bkDays === null || bkDays >= (d.backup_days ?? 7)) ? `<div style="background:#eff6ff;color:#1e40af;border:1px solid #bfdbfe;border-radius:12px;padding:12px 16px;margin-bottom:18px">💾 Sauvegarde recommandée : ${bkDays === null ? 'aucune sauvegarde enregistrée' : `dernière sauvegarde il y a ${bkDays} jour(s)`}. <button class="link-button" data-go="settings">Sauvegarder</button></div>` : '';
  root.innerHTML = `
  ${alert}${expAlert}${backupAlert}
  <div class="stats">
    ${statCard('Chiffre d’affaires hors Flexy', money(d.totalRevenue), 'Commandes payées', '💰')}
    ${perms.profit ? statCard('Bénéfice hors Flexy', money(d.totalProfit), 'Après prix d’achat', '📈') : ''}
    ${statCard('Nombre de ventes', d.totalSales, `Aujourd’hui : ${d.today.count} · ${money(d.today.revenue)}`, '🛒')}
    ${statCard('Clients', d.customers, `${d.pending} commande(s) en attente`, '♙')}
  </div>
  <div class="stats">
    ${statCard('Flexy : recharges', d.flexy.count, 'Recharges payées', '⚡')}
    ${statCard('Flexy : encaissé', money(d.flexy.revenue), 'Mobilis, Djezzy, Ooredoo', '📶')}
    ${perms.profit ? statCard('Flexy : bénéfice', money(d.flexy.profit), 'Commissions et prix d’achat', '📈') : ''}
  </div>
  <div class="dashboard-grid">
    <div class="panel">
      <div class="panel-head"><div><h2>Ventes</h2><p>Chiffre d’affaires par ${periods[dashPeriod].toLowerCase()}</p></div><div class="tabs">${tabs}</div></div>
      ${barChart(d.chart.labels, d.chart.revenue)}
      <div class="panel-head" style="margin-top:20px"><h2>Dernières transactions</h2><button class="link-button" data-go="orders">Tout voir →</button></div>
      ${recent}
    </div>
    <div class="panel">
      <div class="panel-head"><div><h2>Produits les plus vendus</h2></div></div>
      <ul class="top-list">${top}</ul>
      <div class="panel-head" style="margin-top:22px"><h2>Nos abonnements</h2><button class="link-button" data-go="products">Voir tout →</button></div>
      <div class="product-grid">${products}</div>
    </div>
  </div>`;
  root.querySelectorAll('[data-period]').forEach(b => b.onclick = () => { dashPeriod = b.dataset.period; navigate('dashboard'); });
  root.querySelectorAll('[data-go]').forEach(b => b.onclick = () => navigate(b.dataset.go));
}

// ---------- Produits ----------
function productForm(p) {
  return `<label class="field">Nom du produit<input name="name" required value="${esc(p.name || '')}" placeholder="Ex. IPTV Premium"></label>
  <label class="field">Catégorie<select name="category">${opt(meta.categories, p.category || 'Autres')}</select></label>
  <label class="field">Durée<select name="duration">${opt(meta.durations, p.duration || '1 mois')}</select></label>
  <div class="grid-2">
    <label class="field">Prix de vente (DA)<input name="price" type="number" min="0" required value="${p.price ?? ''}"></label>
    <label class="field">Prix d’achat (DA)<input name="purchase_price" type="number" min="0" required value="${p.purchase_price ?? 0}"></label>
  </div>
  <label class="field">Description<textarea name="description">${esc(p.description || '')}</textarea></label>
  <label class="check"><input type="checkbox" name="requires_code" ${p.requires_code === 0 ? '' : 'checked'}> Vente avec code (décocher pour une recharge sans code)</label>
  <label class="check"><input type="checkbox" name="active" ${p.active === 0 ? '' : 'checked'}> Produit actif</label>`;
}
function productModal(p) {
  const isNew = !p;
  openModal(isNew ? 'Ajouter un produit' : 'Modifier le produit', productForm(p || {}), async (data, form) => {
    const body = { name: data.name, category: data.category, duration: data.duration, price: data.price, purchase_price: data.purchase_price || 0, description: data.description || '', active: form.querySelector('[name=active]').checked, requires_code: form.querySelector('[name=requires_code]').checked };
    await api(isNew ? '/products' : `/products/${p.id}`, { method: isNew ? 'POST' : 'PUT', body: JSON.stringify(body) });
    toast(isNew ? 'Produit ajouté.' : 'Produit modifié.');
    navigate('products');
  });
}
async function renderProducts(root) {
  const products = (await api('/products')).filter(p => p.category !== 'Flexy');
  root.innerHTML = `<div class="panel">
    <div class="section-toolbar"><input class="search-input" id="q" placeholder="Rechercher un produit…"><button class="primary" id="add">＋ Ajouter un produit</button></div>
    <div id="tableContent"></div></div>`;
  const rows = list => list.map(p => `<tr>
    <td><b>${esc(p.name)}</b><br>${muted(p.description || '')}</td>
    <td>${esc(p.category)}</td><td>${esc(p.duration)}</td>
    <td><b>${money(p.price)}</b>${perms.profit ? '<br>' + muted('achat ' + money(p.purchase_price)) : ''}</td>
    <td>${perms.profit ? money(p.price - p.purchase_price) : '—'}</td>
    <td>${p.requires_code === 0 ? 'Recharge' : p.stock}<br>${muted(p.sold + ' vendu(s)')}</td>
    <td>${p.active ? '<span class="badge active">Actif</span>' : '<span class="badge cancelled">Inactif</span>'}</td>
    <td class="actions"><button class="secondary" data-edit="${p.id}">Modifier</button>
      <button class="secondary" data-toggle="${p.id}" data-active="${p.active}">${p.active ? 'Désactiver' : 'Activer'}</button>
      <button class="danger" data-delete="${p.id}">Supprimer</button></td></tr>`);
  const wire = () => {
    $$('#tableContent [data-edit]').forEach(b => b.onclick = () => productModal(products.find(p => p.id === Number(b.dataset.edit))));
    $$('#tableContent [data-toggle]').forEach(b => b.onclick = async () => {
      try { await api(`/products/${b.dataset.toggle}/active`, { method: 'PATCH', body: JSON.stringify({ active: b.dataset.active !== '1' }) }); toast('Produit mis à jour.'); navigate('products'); }
      catch (e) { toast(e.message); }
    });
    $$('#tableContent [data-delete]').forEach(b => b.onclick = async () => {
      if (!confirm('Supprimer ce produit ?')) return;
      try { await api(`/products/${b.dataset.delete}`, { method: 'DELETE' }); toast('Produit supprimé.'); navigate('products'); }
      catch (e) { toast(e.message); }
    });
  };
  const draw = () => {
    const q = $('#q').value.trim().toLowerCase();
    const list = products.filter(p => !q || p.name.toLowerCase().includes(q) || p.category.toLowerCase().includes(q));
    $('#tableContent').innerHTML = table(['Produit', 'Catégorie', 'Durée', 'Prix', 'Marge', 'Stock', 'État', 'Actions'], rows(list), 'Aucun produit. Ajoute le premier.');
    wire();
  };
  $('#q').oninput = draw;
  $('#add').onclick = () => productModal(null);
  draw();
}

// ---------- Codes et stock ----------
async function renderCodes(root) {
  const [s, allProducts, expired] = await Promise.all([api('/codes/summary'), api('/products'), api('/codes?status=expired')]);
  const products = allProducts.filter(p => p.category !== 'Flexy');
  const pmap = Object.fromEntries(allProducts.map(p => [p.id, p]));
  const qs = new URLSearchParams(Object.entries(codeFilter).filter(([, v]) => v));
  const codes = await api('/codes' + (qs.toString() ? '?' + qs : ''));
  const expiredBy = {};
  expired.forEach(c => { expiredBy[c.product_id] = (expiredBy[c.product_id] || 0) + 1; });
  const stockRows = products.map(p => `<tr data-pid="${p.id}" style="cursor:pointer">
    <td><b>${esc(p.name)}</b></td><td>${esc(p.duration)}</td>
    <td><span class="badge available">${p.stock} disponible(s)</span></td>
    <td>${p.sold}</td><td>${expiredBy[p.id] || 0}</td>
    <td>${p.active ? '<span class="badge active">Actif</span>' : '<span class="badge cancelled">Inactif</span>'}</td></tr>`);
  const rows = codes.map(c => {
    const p = pmap[c.product_id];
    return `<tr>
    <td><b>${esc(c.product)}</b><br>${muted(p ? p.duration : '')}</td>
    <td><code>••••••••••••</code></td>
    <td>${badge(c.status)}</td>
    <td>${c.expires_at ? esc(c.expires_at) : muted('Sans expiration')}</td>
    <td>${c.status === 'sold' && c.customer ? esc(c.customer) + '<br>' + muted('commande #' + c.order_id) : '—'}</td>
    <td>${when(c.sold_at)}</td>
    <td class="actions">${c.status === 'available' ? `<button class="danger" data-del="${c.id}">Supprimer</button>` : '—'}</td></tr>`;
  });
  root.innerHTML = `
  <div class="stats">
    ${statCard('Disponibles', s.available, 'Prêts à vendre', '✅')}
    ${statCard('Vendus', s.sold, 'Affectés à une commande', '🛒')}
    ${statCard('Expirés', s.expired, 'Non vendables', '⏳')}
  </div>
  <div class="panel">
    <div class="panel-head"><div><h2>Stock par produit</h2><p>Clique sur une ligne pour voir ses codes</p></div></div>
    ${table(['Produit', 'Durée', 'Disponibles', 'Vendus', 'Expirés', 'État'], stockRows, 'Aucun produit. Ajoute un produit d’abord.')}
  </div>
  <div class="panel" style="margin-top:18px">
    <div class="section-toolbar">
      <div class="filters">
        <select id="fStatus"><option value="">Tous les statuts</option>${opt(['available', 'sold', 'expired'], codeFilter.status, x => STATUS[x])}</select>
        <select id="fProduct"><option value="">Tous les produits</option>${products.map(p => `<option value="${p.id}" ${String(p.id) === codeFilter.product_id ? 'selected' : ''}>${esc(p.name)} · ${esc(p.duration)}</option>`).join('')}</select>
      </div>
      <button class="primary" id="addCodes">＋ Ajouter des codes</button>
    </div>
    ${table(['Produit', 'Code', 'Statut', 'Expire le', 'Client', 'Vendu le', 'Actions'], rows, 'Aucun code pour ce filtre.')}
  </div>`;
  $('#fStatus').onchange = e => { codeFilter.status = e.target.value; navigate('codes'); };
  $('#fProduct').onchange = e => { codeFilter.product_id = e.target.value; navigate('codes'); };
  $('#addCodes').onclick = () => codesModal(products);
  root.querySelectorAll('[data-pid]').forEach(r => r.onclick = () => { codeFilter = { status: 'available', product_id: r.dataset.pid }; navigate('codes'); });
  root.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
    if (!confirm('Supprimer ce code ?')) return;
    try { await api('/codes/' + b.dataset.del, { method: 'DELETE' }); toast('Code supprimé.'); navigate('codes'); }
    catch (e) { toast(e.message); }
  });
}
function importReport(r) {
  const tbl = (headers, rows, empty) => table(headers, rows.map(cols => `<tr>${cols.map(c => `<td>${c}</td>`).join('')}</tr>`), empty);
  const summary = (r.summary || []).map(s => [esc(s.product), s.added, s.duplicates]);
  const bad = (r.unmatched || []).map(u => [`<code>${esc(u.line)}</code>`, esc(u.reason)]);
  openModal('Résultat de l’import', `
    <p><b>${r.added}</b> code(s) ajouté(s) · <b>${r.duplicates}</b> doublon(s) · <b>${r.unmatched_count || 0}</b> ligne(s) non reconnue(s)</p>
    ${tbl(['Produit', 'Ajoutés', 'Doublons'], summary, 'Aucun code ajouté.')}
    ${r.unmatched_count ? '<p class="muted" style="margin-top:14px">Lignes non reconnues :</p>' + tbl(['Ligne', 'Raison'], bad, '') : ''}`, null);
}
function codesModal(products) {
  openModal('Ajouter des codes au stock', `
    <label class="field">Produit
      <select name="product_id">
        <option value="">Détection automatique (chaque ligne indique le produit)</option>
        ${products.map(p => `<option value="${p.id}">${esc(p.name)} · ${esc(p.duration)} · ${money(p.price)}</option>`).join('')}
      </select></label>
    <label class="field">Date d’expiration (facultatif)<input name="expires_at" type="date"></label>
    <label class="field">Codes d’accès<textarea name="codes" rows="8" placeholder="Détection automatique : Netflix 1 mois;ABCD-1234&#10;Produit choisi : ABCD-1234"></textarea></label>
    <label class="field">Ou importer un fichier (.txt ou .csv)<input type="file" id="codeFile" accept=".txt,.csv"></label>
    <p class="muted">En détection automatique, chaque ligne doit être « Produit;Code », par exemple « Netflix 1 mois;ABCD-1234 ». Les doublons sont ignorés.</p>`,
    async data => {
      if (data.product_id) {
        const codes = data.codes.split(/\r?\n/).map(l => l.split(/[;,\t|]/)[0].trim()).filter(Boolean).join('\n');
        const r = await api('/codes', { method: 'POST', body: JSON.stringify({ product_id: data.product_id, expires_at: data.expires_at || null, codes }) });
        toast(r.message); navigate('codes');
      } else {
        const r = await api('/codes/auto', { method: 'POST', body: JSON.stringify({ content: data.codes, expires_at: data.expires_at || null }) });
        navigate('codes');
        setTimeout(() => importReport(r), 0);
      }
    },
    form => {
      form.querySelector('#codeFile').onchange = async e => {
        const file = e.target.files[0]; if (!file) return;
        const text = (await file.text()).replace(/^\uFEFF/, '').trim();
        const ta = form.querySelector('[name=codes]');
        ta.value = [ta.value.trim(), text].filter(Boolean).join('\n');
      };
    });
}

// ---------- Clients ----------
async function renderCustomers(root) {
  root.innerHTML = `<div class="panel">
    <div class="section-toolbar"><input class="search-input" id="q" placeholder="Rechercher par nom, téléphone ou email…"><div class="filters"><button class="secondary" id="exportCustomers">Exporter CSV</button><button class="primary" id="addCustomer">＋ Ajouter un client</button></div></div>
    <div id="tableContent"></div></div>`;
  const load = async () => {
    const list = await api('/customers?q=' + encodeURIComponent($('#q').value.trim()));
    lastCustomers = list;
    $('#tableContent').innerHTML = table(['Nom', 'Téléphone', 'Email', 'Achats payés', 'Total dépensé', 'Actions'], list.map(c => `<tr>
      <td><b>${esc(c.name)}</b>${c.notes ? '<br>' + muted(c.notes) : ''}</td>
      <td>${esc(c.phone || '—')}</td><td>${esc(c.email || '—')}</td><td>${c.orders_paid}</td><td><b>${money(c.total_spent)}</b></td>
      <td class="actions"><button class="secondary" data-hist="${c.id}">Historique</button>
        <button class="secondary" data-edit="${c.id}">Modifier</button>
        <button class="danger" data-del="${c.id}">Supprimer</button></td></tr>`), 'Aucun client pour le moment.');
    $$('#tableContent [data-hist]').forEach(b => b.onclick = () => customerHistory(b.dataset.hist));
    $$('#tableContent [data-edit]').forEach(b => b.onclick = () => customerModal(list.find(c => c.id === Number(b.dataset.edit))));
    $$('#tableContent [data-del]').forEach(b => b.onclick = async () => {
      if (!confirm('Supprimer ce client ?')) return;
      try { await api('/customers/' + b.dataset.del, { method: 'DELETE' }); toast('Client supprimé.'); navigate('customers'); }
      catch (e) { toast(e.message); }
    });
  };
  let timer;
  $('#q').oninput = () => { clearTimeout(timer); timer = setTimeout(load, 250); };
  $('#addCustomer').onclick = () => customerModal(null);
  $('#exportCustomers').onclick = () => exportCsv('clients', ['Nom', 'Téléphone', 'Email', 'Achats payés', 'Total dépensé', 'Notes'], lastCustomers.map(c => [c.name, c.phone, c.email, c.orders_paid, c.total_spent, c.notes]));
  await load();
  await renderDemandes(root);
}
async function renderDemandes(root) {
  const list = await api('/demandes');
  const box = document.createElement('div');
  box.className = 'panel';
  box.style.marginTop = '18px';
  box.innerHTML = `<div class="panel-head"><div><h2>Demandes des visiteurs</h2><p>Envoyées depuis la page catalogue</p></div></div>
    ${table(['Date', 'Nom', 'Téléphone', 'Produit', 'Note', 'Statut', 'Action'], list.map(d => `<tr>
      <td>${when(d.created_at)}</td><td><b>${esc(d.name)}</b></td><td>${esc(d.phone)}</td><td>${esc(d.product_label || '—')}</td><td>${esc(d.note || '—')}</td>
      <td>${badge(d.status)}</td>
      <td class="actions">${d.status === 'nouvelle' ? `<button class="primary" data-dok="${d.id}">Traitée</button> <button class="danger" data-dko="${d.id}">Annuler</button>` : '—'}</td></tr>`), 'Aucune demande pour le moment.')}`;
  root.appendChild(box);
  box.querySelectorAll('[data-dok]').forEach(b => b.onclick = async () => {
    try { await api('/demandes/' + b.dataset.dok, { method: 'PATCH', body: JSON.stringify({ status: 'traitée' }) }); toast('Demande traitée.'); navigate('customers'); }
    catch (e) { toast(e.message); }
  });
  box.querySelectorAll('[data-dko]').forEach(b => b.onclick = async () => {
    try { await api('/demandes/' + b.dataset.dko, { method: 'PATCH', body: JSON.stringify({ status: 'annulée' }) }); toast('Demande annulée.'); navigate('customers'); }
    catch (e) { toast(e.message); }
  });
}
function customerModal(c) {
  const isNew = !c;
  openModal(isNew ? 'Ajouter un client' : 'Modifier le client', `
    <label class="field">Nom complet<input name="name" required value="${esc(c?.name || '')}"></label>
    <label class="field">Email<input name="email" type="email" value="${esc(c?.email || '')}"></label>
    <label class="field">Téléphone<input name="phone" value="${esc(c?.phone || '')}" placeholder="05 / 06 / 07…"></label>
    <label class="field">Notes<textarea name="notes">${esc(c?.notes || '')}</textarea></label>`,
    async data => {
      await api(isNew ? '/customers' : `/customers/${c.id}`, { method: isNew ? 'POST' : 'PUT', body: JSON.stringify(data) });
      toast(isNew ? 'Client ajouté.' : 'Client modifié.'); navigate('customers');
    });
}
async function customerHistory(id) {
  const h = await api(`/customers/${id}/history`);
  const prods = await api('/products');
  const sellable = new Set(prods.filter(p => p.active && p.category !== 'Flexy').map(p => String(p.id)));
  openModal('Historique · ' + h.customer.name, `
    <p><b>Total payé :</b> ${money(h.total_spent)}</p>
    ${table(['N°', 'Produit', 'Montant', 'Statut', 'Date', ''], h.orders.map(o => `<tr><td>#${o.id}</td><td>${esc(o.product)}</td><td>${money(o.amount)}</td><td>${badge(o.status)}</td><td>${when(o.created_at)}</td><td>${sellable.has(String(o.product_id)) ? `<button class="secondary" data-renew="${o.product_id}">Renouveler</button>` : ''}</td></tr>`), 'Aucune commande.')}`, null);
  document.querySelectorAll('[data-renew]').forEach(b => b.onclick = () => {
    $('#modal').close();
    setTimeout(() => orderModal({ customer_id: h.customer.id, product_id: b.dataset.renew }), 0);
  });
}

// ---------- Commandes ----------
async function findOrCreateCustomer(name, phone) {
  const ph = String(phone || '').trim();
  if (ph) {
    const found = await api('/customers?q=' + encodeURIComponent(ph));
    const exact = found.find(c => String(c.phone || '').replace(/\s/g, '') === ph.replace(/\s/g, ''));
    if (exact) return exact.id;
  }
  const nm = String(name || '').trim();
  if (!nm) throw new Error('Nom ou téléphone du client requis.');
  const r = await api('/customers', { method: 'POST', body: JSON.stringify({ name: nm, phone: ph }) });
  return r.id;
}
function flexyResult(r, number, isRecharge) {
  const body = isRecharge
    ? `<p>Recharge enregistrée pour le numéro <b>${esc(number)}</b>.</p><p class="muted">Aucun code n’a été utilisé.</p>`
    : `<p>Carte attribuée :</p><p style="font-size:20px;font-weight:700;letter-spacing:1px"><code>${esc(r.access_code)}</code></p><button class="secondary" id="copyCode">Copier le code</button>`;
  openModal(`Vente Flexy · commande #${r.id}`, body, null);
  const btn = document.getElementById('copyCode');
  if (btn) btn.onclick = async () => {
    try { await navigator.clipboard.writeText(r.access_code); toast('Code copié.'); }
    catch { toast('Copie impossible : sélectionne le code à la souris.'); }
  };
}
async function flexyModal() {
  const products = (await api('/products')).filter(p => p.active && p.category === 'Flexy');
  if (!products.length) return toast('Aucun produit Flexy actif. Crée-le dans Produits.');
  const opts = products.map(p => `<option value="${p.id}" data-price="${p.price}" data-recharge="${p.requires_code === 0 ? 1 : 0}">${esc(p.name)} · ${money(p.price)} · ${p.requires_code === 0 ? 'recharge' : 'stock ' + p.stock}</option>`).join('');
  openModal('Vente Flexy', `
    <label class="field">Produit<select name="product_id" required>${opts}</select></label>
    <label class="field">Numéro à recharger (recharge uniquement)<input name="number" inputmode="numeric" placeholder="Ex. 0557063536"></label>
    <div class="grid-2">
      <label class="field">Nom du client<input name="cname" placeholder="Si client nouveau"></label>
      <label class="field">Téléphone<input name="cphone" inputmode="tel" placeholder="05 / 06 / 07…"></label>
    </div>
    <div class="grid-2">
      <label class="field">Paiement<select name="payment_method">${opt(meta.payment_methods, 'manual', x => PAYMENTS[x])}</select></label>
      <label class="field">Remise (DA)<input name="discount" type="number" min="0" value="0"></label>
    </div>
    <div class="total-line">Total : <b id="flexyTotal">—</b></div>`,
    async (data, form) => {
      const sel = form.querySelector('[name=product_id]');
      const isRecharge = sel.selectedOptions[0].dataset.recharge === '1';
      const number = String(data.number || '').trim();
      if (isRecharge && !number) throw new Error('Numéro à recharger obligatoire.');
      const customerId = await findOrCreateCustomer(data.cname, data.cphone);
      const payload = { customer_id: customerId, product_id: data.product_id, payment_method: data.payment_method, discount: data.discount || 0, status: 'paid' };
      if (isRecharge) payload.recharge_number = number;
      const r = await api('/orders', { method: 'POST', body: JSON.stringify(payload) });
      navigate('orders');
      setTimeout(() => flexyResult(r, number, isRecharge), 0);
    },
    form => {
      const sel = form.querySelector('[name=product_id]'), disc = form.querySelector('[name=discount]'), out = form.querySelector('#flexyTotal');
      const update = () => { const price = Number(sel.selectedOptions[0]?.dataset.price || 0); out.textContent = money(Math.max(0, price - Number(disc.value || 0))); };
      sel.onchange = update; disc.oninput = update; update();
    });
}
const setStatus = (id, body) => api(`/orders/${id}/status`, { method: 'PATCH', body: JSON.stringify(body) });
function orderActions(o) {
  const b = [`<button class="secondary" data-detail="${o.id}">Détails</button>`, `<button class="secondary" data-print="${o.id}">Facture</button>`, `<button class="secondary" data-ticket="${o.id}">Ticket</button>`];
  if (o.status === 'pending' && perms.pay) b.push(`<button class="primary" data-paid="${o.id}">Valider</button>`);
  if (o.status === 'pending' && perms.refund) b.push(`<button class="danger" data-cancel="${o.id}">Annuler</button>`);
  if (o.status === 'paid' && perms.refund) b.push(`<button class="danger" data-refund="${o.id}" data-amount="${o.amount}">Rembourser</button>`);
  return b.join(' ');
}
async function renderOrders(root) {
  root.innerHTML = `<div class="panel">
    <div class="section-toolbar">
      <div class="filters">
        <select id="fStatus"><option value="">Tous les statuts</option>${opt(meta.order_statuses, orderFilter.status, x => STATUS[x])}</select>
        <input class="search-input" id="q" placeholder="Client, produit ou N°…" value="${esc(orderFilter.q)}">
      </div>
      <div class="filters"><button class="secondary" id="exportOrders">Exporter CSV</button><button class="primary" id="addOrder">＋ Nouvelle commande</button></div>
    </div>
    <div id="tableContent"></div></div>`;
  const load = async () => {
    const qs = new URLSearchParams(Object.entries(orderFilter).filter(([, v]) => v));
    const list = await api('/orders' + (qs.toString() ? '?' + qs : ''));
    lastOrders = list;
    $('#tableContent').innerHTML = table(['N°', 'Client', 'Produit', 'Montant', 'Paiement', 'Statut', 'Date', 'Actions'], list.map(o => `<tr>
      <td>#${o.id}</td>
      <td><b>${esc(o.customer)}</b><br>${muted(o.phone || '')}</td>
      <td>${esc(o.product)}${o.discount ? '<br>' + muted('remise ' + money(o.discount)) : ''}</td>
      <td><b>${money(o.amount)}</b></td>
      <td>${esc(PAYMENTS[o.payment_method] || o.payment_method)}</td>
      <td>${badge(o.status)}</td><td>${when(o.created_at)}</td>
      <td class="actions">${orderActions(o)}</td></tr>`), 'Aucune commande.');
    const act = async (fn, msg) => { try { await fn(); toast(msg); navigate('orders'); } catch (e) { toast(e.message); } };
    $$('#tableContent [data-detail]').forEach(b => b.onclick = () => orderDetail(b.dataset.detail));
    $$('#tableContent [data-print]').forEach(b => b.onclick = () => printDoc(b.dataset.print, 'facture'));
    $$('#tableContent [data-ticket]').forEach(b => b.onclick = () => printDoc(b.dataset.ticket, 'ticket'));
    $$('#tableContent [data-paid]').forEach(b => b.onclick = () => act(() => setStatus(b.dataset.paid, { status: 'paid' }), 'Paiement validé.'));
    $$('#tableContent [data-cancel]').forEach(b => b.onclick = () => { if (confirm('Annuler cette commande ? Le code repart en stock.')) act(() => setStatus(b.dataset.cancel, { status: 'cancelled' }), 'Commande annulée.'); });
    $$('#tableContent [data-refund]').forEach(b => b.onclick = () => refundModal(b.dataset.refund, Number(b.dataset.amount)));
  };
  let timer;
  $('#fStatus').onchange = e => { orderFilter.status = e.target.value; load(); };
  $('#q').oninput = e => { orderFilter.q = e.target.value.trim(); clearTimeout(timer); timer = setTimeout(load, 250); };
  $('#addOrder').onclick = orderModal;
  $('#exportOrders').onclick = () => exportCsv('commandes', ['N°', 'Client', 'Téléphone', 'Produit', 'Montant', 'Remise', 'Paiement', 'Statut', 'Date'], lastOrders.map(o => [o.id, o.customer, o.phone, o.product, o.amount, o.discount, o.payment_method, o.status, o.created_at]));
  await load();
}
function refundModal(id, amount) {
  openModal('Rembourser la commande #' + id, `
    <label class="field">Montant à rembourser (DA)<input name="refund_amount" type="number" min="0" max="${amount}" value="${amount}" required></label>
    <label class="check"><input type="checkbox" name="release_code"> Remettre le code en stock</label>`,
    async (data, form) => {
      await setStatus(id, { status: 'refunded', refund_amount: data.refund_amount, release_code: form.querySelector('[name=release_code]').checked });
      toast('Remboursement enregistré.'); navigate('orders');
    });
}
async function orderModal(pre = {}) {
  const [customers, products] = await Promise.all([api('/customers'), api('/products')]);
  const active = products.filter(p => p.active && p.category !== 'Flexy');
  openModal('Nouvelle commande', `
    <label class="field">Client<select name="customer_id" required>${customers.map(c => `<option value="${c.id}" ${String(c.id) === String(pre.customer_id) ? 'selected' : ''}>${esc(c.name)} ${esc(c.phone || '')}</option>`).join('')}</select></label>
    <label class="field">Produit<select name="product_id" required>${active.map(p => `<option value="${p.id}" data-price="${p.price}" ${String(p.id) === String(pre.product_id) ? 'selected' : ''}>${esc(p.name)} · ${money(p.price)} (${p.requires_code === 0 ? 'recharge' : 'stock ' + p.stock})</option>`).join('')}</select></label>
    <div class="grid-2">
      <label class="field">Remise (DA)<input name="discount" type="number" min="0" value="0"></label>
      <label class="field">Paiement<select name="payment_method">${opt(meta.payment_methods, 'manual', x => PAYMENTS[x])}</select></label>
    </div>
    <label class="field">Statut<select name="status"><option value="pending">En attente</option><option value="paid">Payée</option></select></label>
    <div class="total-line">Total : <b id="orderTotal">—</b></div>`,
    async data => {
      const r = await api('/orders', { method: 'POST', body: JSON.stringify(data) });
      toast(r.access_code ? `Commande #${r.id} créée. Code : ${r.access_code}` : `Commande #${r.id} créée (recharge).`); navigate('orders');
    },
    form => {
      const sel = form.querySelector('[name=product_id]'), disc = form.querySelector('[name=discount]'), out = form.querySelector('#orderTotal');
      const update = () => { const price = Number(sel.selectedOptions[0]?.dataset.price || 0); out.textContent = money(Math.max(0, price - Number(disc.value || 0))); };
      sel.onchange = update; disc.oninput = update; update();
    });
}
const DOC_CSS = `
#docView{display:none;position:fixed;inset:0;z-index:60;background:rgba(2,6,17,.85);overflow:auto;padding:24px;color:#111;font-family:Arial,sans-serif;text-align:left}
#docView.show{display:block}
#docView .doc-toolbar{display:flex;gap:10px;justify-content:flex-end;max-width:800px;margin:0 auto 14px}
#docView .doc-sheet{background:#fff;color:#111;margin:0 auto;padding:28px;border-radius:8px;box-shadow:0 20px 60px #0008}
#docView.facture .doc-sheet{max-width:794px;font-size:14px}
#docView.ticket .doc-sheet{max-width:302px;font:12px monospace}
#docView h1{font-size:22px;margin:0 0 6px}
#docView.ticket h1{font-size:15px;text-align:center}
#docView h2{font-size:18px;margin:14px 0 8px}
#docView p{margin:4px 0}
#docView table{width:100%;border-collapse:collapse;margin-top:18px}
#docView td,#docView th{padding:8px;border-bottom:1px solid #ddd;text-align:left}
#docView hr{border:0;border-top:1px dashed #000;margin:8px 0}
#docView .total{font-size:18px;font-weight:bold}
@page invoice{size:A4;margin:16mm}
@page ticket{size:80mm auto;margin:3mm}
#docView.facture{page:invoice}
#docView.ticket{page:ticket}
@media print{
  body > *:not(#docView){display:none!important}
  #docView{position:static;background:none;padding:0;display:block!important}
  #docView .doc-toolbar{display:none}
  #docView .doc-sheet{box-shadow:none;margin:0;padding:0;max-width:none;border-radius:0}
}`;
function ensureDocStyles() {
  if (document.getElementById('docStyles')) return;
  const st = document.createElement('style');
  st.id = 'docStyles'; st.textContent = DOC_CSS;
  document.head.appendChild(st);
}
async function printDoc(id, format) {
  let d;
  try { d = await api(`/orders/${id}/invoice?format=${format}`); } catch (e) { return toast(e.message); }
  ensureDocStyles();
  const s = d.shop, o = d.order;
  const pay = esc(PAYMENTS[o.payment_method] || o.payment_method);
  const sheet = format === 'ticket'
    ? `<h1>${esc(s.shop_name)}</h1><p style="text-align:center">${esc(s.shop_address)}<br>${esc(s.shop_phone)}</p><hr>
       <p>Ticket ${esc(d.number)}<br>${esc(when(d.date))}</p><hr>
       <p>${esc(o.product)}</p><p>Prix : ${money(o.list_price)}${o.discount ? '<br>Remise : -' + money(o.discount) : ''}</p>
       <p><b>Total : ${money(o.amount)}</b></p><p>Paiement : ${pay}</p><hr>
       <p style="text-align:center">${esc(s.invoice_footer)}</p>`
    : `<h1>${esc(s.shop_name)}</h1><p>${esc(s.shop_address)}<br>${esc(s.shop_phone)} ${esc(s.shop_email)}</p>
       <h2>Facture ${esc(d.number)}</h2><p>Date : ${esc(when(d.date))}<br>Client : ${esc(o.customer)} ${esc(o.phone || '')}</p>
       <table><thead><tr><th>Produit</th><th>Prix</th><th>Remise</th><th>Montant</th></tr></thead>
       <tbody><tr><td>${esc(o.product)}</td><td>${money(o.list_price)}</td><td>${money(o.discount)}</td><td>${money(o.amount)}</td></tr></tbody></table>
       <p>Paiement : ${pay} · Statut : ${esc(STATUS[o.status] || o.status)}</p>
       <p class="total">Total : ${money(o.amount)}</p><p>${esc(s.invoice_footer)}</p>`;
  let view = $('#docView');
  if (!view) {
    view = document.createElement('div');
    view.id = 'docView';
    document.body.appendChild(view);
    view.addEventListener('click', e => { if (e.target === view) view.classList.remove('show'); });
  }
  view.className = format === 'ticket' ? 'ticket show' : 'facture show';
  view.innerHTML = `<div class="doc-toolbar"><button class="primary" id="docPrint">Imprimer</button><button class="secondary" id="docClose">Fermer</button></div><div class="doc-sheet">${sheet}</div>`;
  $('#docPrint').onclick = () => window.print();
  $('#docClose').onclick = () => view.classList.remove('show');
}

function exportCsv(name, headers, rows) {
  const cell = v => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const csv = '\uFEFF' + [headers, ...rows].map(r => r.map(cell).join(';')).join('\r\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url; a.download = `${name}-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click(); URL.revokeObjectURL(url);
}
async function orderDetail(id) {
  const o = await api(`/orders/${id}`);
  const row = (k, v) => `<tr><td><b>${esc(k)}</b></td><td>${v}</td></tr>`;
  openModal(`Commande #${o.id}`, `<table>
    ${row('Statut', badge(o.status))}
    ${row('Client', esc(o.customer) + (o.phone ? ' · ' + esc(o.phone) : ''))}
    ${row('Produit', esc(o.product))}
    ${row('Prix catalogue', money(o.list_price))}
    ${row('Remise', money(o.discount))}
    ${row('Montant', money(o.amount))}
    ${row('Paiement', esc(PAYMENTS[o.payment_method] || o.payment_method))}
    ${o.recharge_number ? row('Numéro rechargé', esc(o.recharge_number)) : ''}
    ${row('Code remis', o.access_code ? `<code>${esc(o.access_code)}</code>` : '—')}
    ${row('Créée le', when(o.created_at))}
    ${row('Payée le', when(o.paid_at))}
    ${row('Annulée le', when(o.cancelled_at))}
    ${row('Remboursée le', when(o.refunded_at))}
    ${row('Montant remboursé', o.refund_amount ? money(o.refund_amount) : '—')}
  </table>`, null);
}

let flexySel = { amount: null, operator: null, number: '' };
function ensureFlexyStyles() {
  if (document.getElementById('flexyStyles')) return;
  const st = document.createElement('style');
  st.id = 'flexyStyles';
  st.textContent = `
.flexy-row{display:grid;grid-template-columns:1fr 1fr;gap:18px;margin-top:18px}
.fchips{display:flex;flex-wrap:wrap;gap:8px}
.fchip{border:1px solid var(--line);background:#fff;border-radius:10px;padding:12px 0;min-width:84px;font-weight:700;color:var(--ink2)}
.fchip:hover{background:var(--slate-soft)}
.fchip.on{background:var(--brand);border-color:var(--brand);color:#fff}
.fscreen{font-size:36px;font-weight:700;letter-spacing:.08em;background:#f8fafc;border:1px solid var(--line);border-radius:12px;padding:12px 16px;min-height:70px;margin-bottom:12px}
.fpad{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
.fkey{border:1px solid var(--line);background:#fff;border-radius:12px;padding:16px 0;font-size:20px;font-weight:700;color:var(--ink)}
.fkey:hover{background:var(--slate-soft)}
.fkey.ok{background:var(--green);border-color:var(--green);color:#fff}
.fops{display:flex;flex-direction:column;gap:10px}
.fop{border:1px solid var(--line);border-radius:12px;padding:12px 14px;display:flex;justify-content:space-between;align-items:center;gap:10px;cursor:pointer;background:#fff}
.fop:hover{border-color:#c7d2fe}
.fop small{display:block;color:var(--muted);font-size:12px;margin-top:2px}
.fop.on{border-color:var(--brand);box-shadow:0 0 0 3px var(--brand-soft)}
.fop-tools{display:flex;gap:6px;flex-shrink:0}
.fop-tools button{padding:6px 9px;font-size:12px}
.finfo{margin-top:12px;padding:12px;border-radius:10px;background:var(--brand-soft);color:var(--ink2);font-size:13px}
@media(max-width:900px){.flexy-row{grid-template-columns:1fr}.fscreen{font-size:28px}}`;
  document.head.appendChild(st);
}
async function renderFlexy(root) {
  ensureFlexyStyles();
  const st = await api('/flexy');
  const opLabel = key => (st.operators.find(o => o.key === key) || {}).label || '';
  root.innerHTML = `
  <div class="panel">
    <div class="panel-head"><div><h2>Montant</h2><p>Choisis le montant de la recharge</p></div></div>
    <div class="fchips">${st.amounts.map(a => `<button class="fchip" data-amt="${a}">${a} DA</button>`).join('')}</div>
  </div>
  <div class="flexy-row">
    <div class="panel">
      <div class="panel-head"><div><h2>Numéro à recharger</h2><p>Saisis le numéro avec le pavé</p></div></div>
      <div class="fscreen" id="fnum"></div>
      <div class="fpad">${['1','2','3','4','5','6','7','8','9','⌫','0','✓'].map(k => `<button class="fkey${k === '✓' ? ' ok' : ''}" data-key="${k}">${k}</button>`).join('')}</div>
    </div>
    <div class="panel">
      <div class="panel-head"><div><h2>Opérateur</h2><p>Solde et commission de chaque opérateur</p></div></div>
      <div class="fops">${st.operators.map(o => `<div class="fop" data-op="${o.key}">
        <div><b>${esc(o.label)}</b>${currentRole === 'admin' ? `<small>Solde : ${money(o.balance)} · Commission : ${o.commission} %</small>` : ''}</div>
        ${currentRole === 'admin' ? `<div class="fop-tools"><button class="secondary" data-bal="${o.key}">Solde</button><button class="secondary" data-com="${o.key}">Commission</button></div>` : ''}
      </div>`).join('')}</div>
      <label class="field" style="margin-top:14px">Nom du client (facultatif)<input id="fname" placeholder="Ex. Ahmed"></label>
      <label class="field">Téléphone du client (facultatif)<input id="fphone" inputmode="tel" placeholder="05 / 06 / 07…"></label>
      <button class="primary full" id="fsave">Enregistrer la recharge</button>
      <div class="finfo" id="finfo"></div>
    </div>
  </div>
  <div class="panel" style="margin-top:18px">
    <div class="panel-head"><div><h2>Recharges du jour</h2></div></div>
    ${st.today.length ? table(['Opération', 'Nombre', 'Total'], st.today.map(r => `<tr><td>${esc(r.name)}</td><td>${r.n}</td><td>${money(r.total)}</td></tr>`)) : '<div class="empty">Aucune recharge aujourd’hui.</div>'}
  </div>`;
  const paint = () => {
    root.querySelectorAll('.fchip').forEach(b => b.classList.toggle('on', Number(b.dataset.amt) === flexySel.amount));
    root.querySelectorAll('.fop').forEach(b => b.classList.toggle('on', b.dataset.op === flexySel.operator));
    root.querySelector('#fnum').textContent = flexySel.number || '—';
    root.querySelector('#finfo').textContent = `Montant : ${flexySel.amount ? money(flexySel.amount) : 'non choisi'} · Opérateur : ${flexySel.operator ? opLabel(flexySel.operator) : 'non choisi'}`;
  };
  const save = async () => {
    try {
      if (!flexySel.operator) throw new Error('Choisis un opérateur.');
      if (!flexySel.amount) throw new Error('Choisis un montant.');
      if (!/^\d{9,10}$/.test(flexySel.number)) throw new Error('Numéro invalide : 9 ou 10 chiffres.');
      const r = await api('/flexy/sale', { method: 'POST', body: JSON.stringify({
        operator: flexySel.operator, amount: flexySel.amount, number: flexySel.number,
        customer_name: root.querySelector('#fname').value, customer_phone: root.querySelector('#fphone').value }) });
      flexySel = { amount: null, operator: null, number: '' };
      toast(`Recharge enregistrée. Nouveau solde : ${money(r.balance)}`);
      navigate('flexy');
    } catch (e) { toast(e.message); }
  };
  root.querySelectorAll('.fchip').forEach(b => b.onclick = () => { flexySel.amount = Number(b.dataset.amt); paint(); });
  root.querySelectorAll('.fop').forEach(b => b.onclick = () => { flexySel.operator = b.dataset.op; paint(); });
  root.querySelectorAll('.fkey').forEach(b => b.onclick = () => {
    const k = b.dataset.key;
    if (k === '✓') return save();
    if (k === '⌫') flexySel.number = flexySel.number.slice(0, -1);
    else if (flexySel.number.length < 10) flexySel.number += k;
    paint();
  });
  root.querySelectorAll('[data-bal]').forEach(b => b.onclick = e => { e.stopPropagation(); flexyEdit(b.dataset.bal, 'balance', st); });
  root.querySelectorAll('[data-com]').forEach(b => b.onclick = e => { e.stopPropagation(); flexyEdit(b.dataset.com, 'commission', st); });
  root.querySelector('#fsave').onclick = save;
  paint();
}
function flexyEdit(op, kind, st) {
  const o = st.operators.find(x => x.key === op);
  const isBal = kind === 'balance';
  openModal(`${isBal ? 'Solde' : 'Commission'} · ${o.label}`, `
    <label class="field">${isBal ? 'Solde actuel (DA)' : 'Commission (%)'}<input name="v" type="number" min="0" ${isBal ? '' : 'max="100" step="0.5"'} required value="${isBal ? o.balance : o.commission}"></label>
    <p class="muted">${isBal ? 'Le solde diminue automatiquement à chaque recharge. Corrige-le ici après un rechargement de ton compte.' : 'Commission reçue de l’opérateur : le prix d’achat de chaque recharge est réduit de ce pourcentage.'}</p>`,
    async data => {
      await api('/flexy/balance', { method: 'POST', body: JSON.stringify({ operator: op, [isBal ? 'balance' : 'commission']: data.v }) });
      toast('Réglage enregistré.'); navigate('flexy');
    });
}

const FLEX_LABEL = { mobilis: 'Mobilis', djezzy: 'Djezzy', ooredoo: 'Ooredoo' };
async function renderFlexyHistory(root) {
  const today = new Date().toISOString().slice(0, 10);
  const first = today.slice(0, 8) + '01';
  root.innerHTML = `
  <div class="panel">
    <div class="section-toolbar">
      <div class="filters">
        <input type="date" id="hFrom" value="${first}" class="search-input" style="min-width:0">
        <input type="date" id="hTo" value="${today}" class="search-input" style="min-width:0">
        <select id="hOp"><option value="">Tous les opérateurs</option><option value="mobilis">Mobilis</option><option value="djezzy">Djezzy</option><option value="ooredoo">Ooredoo</option></select>
      </div>
      <button class="secondary" id="hExport">Exporter CSV</button>
    </div>
    <div id="hContent"></div>
  </div>`;
  let data = null;
  const draw = () => {
    const tot = data.totals;
    $('#hContent').innerHTML = `
      <div class="stats">
        ${statCard('Recharges payées', tot.count, 'Sur la période choisie', '⚡')}
        ${statCard('Total encaissé', money(tot.amount), 'Recharges payées', '💰')}
        ${Object.entries(data.byOperator).map(([k, v]) => statCard(FLEX_LABEL[k], money(v.amount), `${v.count} recharge(s)`, '📶')).join('')}
      </div>
      ${table(['Date', 'Opérateur', 'Numéro', 'Montant', 'Client', 'Statut', 'Paiement'], data.rows.map(r => `<tr>
        <td>${when(r.created_at)}</td>
        <td><b>${esc(r.operator)}</b></td>
        <td>${esc(r.recharge_number || '—')}</td>
        <td>${money(r.amount)}</td>
        <td>${esc(r.customer)}${r.phone ? '<br>' + muted(r.phone) : ''}</td>
        <td>${badge(r.status)}</td>
        <td>${esc(PAYMENTS[r.payment_method] || r.payment_method)}</td></tr>`), 'Aucune recharge sur cette période.')}`;
  };
  const load = async () => {
    const qs = new URLSearchParams({ from: $('#hFrom').value, to: $('#hTo').value, operator: $('#hOp').value });
    data = await api('/flexy/history?' + qs);
    draw();
  };
  $('#hFrom').onchange = load;
  $('#hTo').onchange = load;
  $('#hOp').onchange = load;
  $('#hExport').onclick = () => exportCsv('flexy-historique',
    ['Date', 'Opérateur', 'Numéro', 'Montant', 'Client', 'Téléphone', 'Statut', 'Paiement'],
    data.rows.map(r => [r.created_at, r.operator, r.recharge_number, r.amount, r.customer, r.phone, r.status, r.payment_method]));
  await load();
}

// ---------- Finances ----------
async function renderFinance(root) {
  const month = financeMonth || new Date().toISOString().slice(0, 7);
  const [f, expenses, monthly] = await Promise.all([api('/finance?month=' + month), api('/expenses?month=' + month), api('/finance/monthly')]);
  root.innerHTML = `
  <div class="section-toolbar"><input type="month" id="month" class="search-input" value="${month}"><button class="primary" id="addExp">＋ Ajouter une dépense</button></div>
  <div class="stats">
    ${statCard('Ventes brutes', money(f.sales), `${f.sales_count} vente(s)`, '💰')}
    ${statCard('Revenu net', money(f.net_revenue), `Remboursements : ${money(f.refunds)}`, '🧾')}
    ${statCard('Coût des codes', money(f.cost_of_codes), 'Prix d’achat des ventes', '🏷')}
    ${statCard('Bénéfice réel', money(f.profit), `Dépenses : ${money(f.expenses)}`, '📈')}
  </div>
  <div class="panel" style="margin-top:18px"><div class="panel-head"><div><h2>Flexy (calculé à part)</h2><p>Recharges opérateurs, sans mélange avec le reste</p></div></div>
    <div class="stats" style="margin-bottom:0">
      ${statCard('Ventes Flexy', money(f.flexy.sales), `${f.flexy.sales_count} vente(s)`, '⚡')}
      ${statCard('Remboursements Flexy', money(f.flexy.refunds), 'Recharges remboursées', '↩')}
      ${statCard('Coût Flexy', money(f.flexy.cost), 'Prix d’achat des recharges', '🏷')}
      ${statCard('Bénéfice Flexy', money(f.flexy.profit), 'Commissions', '📈')}
    </div>
  </div>
  <div class="dashboard-grid">
    <div class="panel"><div class="panel-head"><h2>Mouvements du mois</h2></div>
      ${table(['Type', 'Date', 'Libellé', 'Montant'], f.movements.map(m => `<tr><td>${esc(KINDS[m.type] || m.type)}</td><td>${when(m.date)}</td><td>${esc(m.label)}</td><td class="${m.type === 'vente' ? 'pos' : 'neg'}">${money(m.amount)}</td></tr>`), 'Aucun mouvement ce mois-ci.')}
    </div>
    <div class="panel"><div class="panel-head"><h2>Dépenses</h2></div>
      ${table(['Date', 'Libellé', 'Montant', ''], expenses.map(x => `<tr><td>${when(x.spent_at)}</td><td>${esc(x.label)}<br>${muted(x.category)}</td><td>${money(x.amount)}</td><td><button class="danger" data-delexp="${x.id}">Supprimer</button></td></tr>`), 'Aucune dépense.')}
    </div>
  </div>
  <div class="panel" style="margin-top:18px"><div class="panel-head"><div><h2>Rapport sur 12 mois</h2></div></div>
    ${table(['Mois', 'Ventes', 'Remboursements', 'Coût des codes', 'Dépenses', 'Bénéfice hors Flexy', 'Bénéfice Flexy'], monthly.months.map(m => `<tr><td>${esc(m.month)}</td><td>${money(m.sales)}</td><td>${money(m.refunds)}</td><td>${money(m.cost_of_codes)}</td><td>${money(m.expenses)}</td><td><b>${money(m.profit)}</b></td><td>${money(m.flexy.profit)}</td></tr>`))}
  </div>`;
  $('#month').onchange = e => { financeMonth = e.target.value; navigate('finance'); };
  $('#addExp').onclick = () => openModal('Ajouter une dépense', `
    <label class="field">Libellé<input name="label" required placeholder="Ex. Abonnement serveur"></label>
    <label class="field">Catégorie<input name="category" value="Autres"></label>
    <div class="grid-2">
      <label class="field">Montant (DA)<input name="amount" type="number" min="1" required></label>
      <label class="field">Date<input name="spent_at" type="date" value="${new Date().toISOString().slice(0, 10)}" required></label>
    </div>`,
    async data => { await api('/expenses', { method: 'POST', body: JSON.stringify(data) }); toast('Dépense ajoutée.'); navigate('finance'); });
  root.querySelectorAll('[data-delexp]').forEach(b => b.onclick = async () => {
    if (!confirm('Supprimer cette dépense ?')) return;
    try { await api('/expenses/' + b.dataset.delexp, { method: 'DELETE' }); toast('Dépense supprimée.'); navigate('finance'); }
    catch (e) { toast(e.message); }
  });
}

// ---------- Paramètres ----------
async function downloadBackup() {
  try {
    const res = await fetch('/api/backup', { headers: { authorization: 'Bearer ' + token } });
    if (!res.ok) throw new Error('Sauvegarde impossible.');
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement('a');
    a.href = url; a.download = `streamcards-sauvegarde-${new Date().toISOString().slice(0, 10)}.json`;
    a.click(); URL.revokeObjectURL(url);
  } catch (e) { toast(e.message); }
}
async function renderSettings(root) {
  const s = await api('/settings');
  root.innerHTML = `
  <div class="dashboard-grid">
    <div class="panel">
      <div class="panel-head"><div><h2>Boutique</h2><p>Apparaît sur les factures et tickets</p></div></div>
      <form id="shopForm">
        <label class="field">Nom de la boutique<input name="shop_name" required value="${esc(s.shop_name)}"></label>
        <label class="field">Adresse<textarea name="shop_address">${esc(s.shop_address)}</textarea></label>
        <div class="grid-2">
          <label class="field">Téléphone<input name="shop_phone" value="${esc(s.shop_phone)}"></label>
          <label class="field">Email<input name="shop_email" type="email" value="${esc(s.shop_email)}"></label>
        </div>
        <label class="field">Seuil d’alerte de stock (codes)<input name="seuil_stock" type="number" min="0" step="1" value="${esc(s.seuil_stock)}"></label>
        <label class="field">Alerte d’expiration (jours à l’avance)<input name="alerte_expiration_jours" type="number" min="1" max="365" step="1" value="${esc(s.alerte_expiration_jours)}"></label>
        <label class="field">Rappel de sauvegarde (après combien de jours)<input name="rappel_sauvegarde_jours" type="number" min="1" max="365" step="1" value="${esc(s.rappel_sauvegarde_jours)}"></label>
        <label class="field">Devise<input name="currency" value="${esc(s.currency)}"></label>
        <label class="field">Pied de facture<input name="invoice_footer" value="${esc(s.invoice_footer)}"></label>
        <button class="primary" type="submit">Enregistrer</button>
      </form>
    </div>
    <div class="panel">
      <div class="panel-head"><div><h2>Sécurité</h2><p>Mot de passe : 12 caractères minimum. Tu seras déconnecté après le changement.</p></div></div>
      <form id="credForm">
        <label class="field">Mot de passe actuel<input name="current_password" type="password" required autocomplete="current-password"></label>
        <label class="field">Nouvel email (facultatif)<input name="new_email" type="email"></label>
        <label class="field">Nouveau mot de passe (facultatif)<input name="new_password" type="password" minlength="12" autocomplete="new-password"></label>
        <button class="primary" type="submit">Mettre à jour</button>
      </form>
      <div class="panel-head" style="margin-top:22px"><div><h2>Sauvegarde</h2><p>Télécharge toutes les données au format JSON</p></div></div>
      <button class="secondary" id="backup">Télécharger la sauvegarde</button>
    </div>
  </div>
  <div class="panel" style="margin-top:18px"><div class="panel-head"><div><h2>Journal des opérations</h2><p>Filtrable par action, utilisateur et période</p></div></div>
    <div id="journal"></div>
  </div>`;
  $('#shopForm').onsubmit = async e => {
    e.preventDefault();
    try { await api('/settings', { method: 'PUT', body: JSON.stringify(Object.fromEntries(new FormData(e.target).entries())) }); toast('Paramètres enregistrés.'); }
    catch (err) { toast(err.message); }
  };
  $('#credForm').onsubmit = async e => {
    e.preventDefault();
    try { const r = await api('/auth/credentials', { method: 'POST', body: JSON.stringify(Object.fromEntries(new FormData(e.target).entries())) }); toast(r.message); logout(); }
    catch (err) { toast(err.message); }
  };
  $('#backup').onclick = downloadBackup;
  await renderTeam(root);
  await renderPermissions(root);
  await renderJournal(root);
}

async function renderTeam(root) {
  if (currentRole !== 'admin') return;
  const list = await api('/users');
  root.insertAdjacentHTML('beforeend', `
  <div class="panel" style="margin-top:18px">
    <div class="panel-head"><div><h2>Équipe</h2><p>Un revendeur crée commandes et clients, sans accès aux finances ni aux paramètres.</p></div>
      <button class="primary" id="addUser">＋ Ajouter un compte</button></div>
    ${table(['Email', 'Rôle', 'État', 'Actions'], list.map(u => `<tr>
      <td><b>${esc(u.email)}</b></td>
      <td>${u.role === 'admin' ? 'Administrateur' : 'Revendeur'}</td>
      <td>${u.active ? '<span class="badge active">Actif</span>' : '<span class="badge cancelled">Désactivé</span>'}</td>
      <td class="actions">
        <button class="secondary" data-upw="${u.id}">Mot de passe</button>
        <button class="secondary" data-urole="${u.id}" data-role="${u.role}">${u.role === 'admin' ? 'Passer revendeur' : 'Passer admin'}</button>
        <button class="secondary" data-uactive="${u.id}" data-active="${u.active}">${u.active ? 'Désactiver' : 'Activer'}</button>
        <button class="danger" data-udel="${u.id}">Supprimer</button></td></tr>`), 'Aucun compte.')}
  </div>
  <div class="panel" style="margin-top:18px">
    <div class="panel-head"><div><h2>Clé de secours</h2><p>Permet de réinitialiser ton mot de passe depuis l’écran de connexion. Elle ne s’affiche qu’une fois.</p></div>
      <button class="secondary" id="genKey">Générer une clé</button></div>
    <div id="keyBox"></div>
  </div>`);
  const act = async fn => { try { await fn(); } catch (e) { toast(e.message); } };
  root.querySelector('#addUser').onclick = () => openModal('Ajouter un compte', `
    <label class="field">Email<input name="email" type="email" required></label>
    <label class="field">Mot de passe (12 caractères minimum)<input name="password" type="password" minlength="12" required autocomplete="new-password"></label>
    <label class="field">Rôle<select name="role"><option value="vendeur">Revendeur</option><option value="admin">Administrateur</option></select></label>`,
    async data => { await api('/users', { method: 'POST', body: JSON.stringify(data) }); toast('Compte créé.'); navigate('settings'); });
  root.querySelectorAll('[data-upw]').forEach(b => b.onclick = () => openModal('Nouveau mot de passe', `
    <label class="field">Mot de passe (12 caractères minimum)<input name="password" type="password" minlength="12" required autocomplete="new-password"></label>`,
    async data => { await api('/users/' + b.dataset.upw, { method: 'PATCH', body: JSON.stringify({ password: data.password }) }); toast('Mot de passe modifié.'); }));
  root.querySelectorAll('[data-urole]').forEach(b => b.onclick = () => act(async () => {
    await api('/users/' + b.dataset.urole, { method: 'PATCH', body: JSON.stringify({ role: b.dataset.role === 'admin' ? 'vendeur' : 'admin' }) });
    toast('Rôle modifié.'); navigate('settings');
  }));
  root.querySelectorAll('[data-uactive]').forEach(b => b.onclick = () => act(async () => {
    await api('/users/' + b.dataset.uactive, { method: 'PATCH', body: JSON.stringify({ active: b.dataset.active !== '1' }) });
    toast('Compte mis à jour.'); navigate('settings');
  }));
  root.querySelectorAll('[data-udel]').forEach(b => b.onclick = () => act(async () => {
    if (!confirm('Supprimer ce compte ?')) return;
    await api('/users/' + b.dataset.udel, { method: 'DELETE' });
    toast('Compte supprimé.'); navigate('settings');
  }));
  root.querySelector('#genKey').onclick = () => act(async () => {
    const r = await api('/auth/recovery-key', { method: 'POST' });
    root.querySelector('#keyBox').innerHTML = `<p>Clé : <code>${esc(r.key)}</code></p><p class="muted">Note-la maintenant. Elle ne sera plus affichée, et une nouvelle clé remplace l’ancienne.</p>`;
  });
}

async function renderJournal(root) {
  const box = root.querySelector('#journal');
  box.innerHTML = `
    <div class="filters" style="margin-bottom:12px">
      <input class="search-input" id="jq" placeholder="Action ou détail…" style="min-width:0">
      <select id="ju"><option value="">Tous les utilisateurs</option></select>
      <input type="date" id="jfrom" class="search-input" style="min-width:0">
      <input type="date" id="jto" class="search-input" style="min-width:0">
    </div>
    <div id="jtable"></div>`;
  const users = await api('/users');
  box.querySelector('#ju').insertAdjacentHTML('beforeend', users.map(u => `<option value="${esc(u.email)}">${esc(u.email)}</option>`).join(''));
  const load = async () => {
    const qs = new URLSearchParams({ limit: 100, q: box.querySelector('#jq').value.trim(), user: box.querySelector('#ju').value, from: box.querySelector('#jfrom').value, to: box.querySelector('#jto').value });
    const list = await api('/audit?' + qs);
    box.querySelector('#jtable').innerHTML = table(['Date', 'Utilisateur', 'Action', 'Détail'], list.map(a => `<tr><td>${when(a.created_at)}</td><td>${esc(a.user_email)}</td><td>${esc(a.action)}</td><td>${esc(a.detail)}</td></tr>`), 'Aucune opération pour ces critères.');
  };
  let timer;
  box.querySelector('#jq').oninput = () => { clearTimeout(timer); timer = setTimeout(load, 250); };
  ['#ju', '#jfrom', '#jto'].forEach(sel => box.querySelector(sel).onchange = load);
  await load();
}

async function renderPermissions(root) {
  if (currentRole !== 'admin') return;
  const s = await api('/settings');
  const items = [['perm_pay', 'Valider les paiements des commandes en attente'], ['perm_customers', 'Ajouter et modifier les clients'], ['perm_refund', 'Annuler et rembourser les commandes'], ['perm_profit', 'Voir le bénéfice, les prix d’achat et les marges'], ['perm_products', 'Voir la liste des produits'], ['perm_codes', 'Voir les codes et le stock'], ['perm_flexy', 'Utiliser Flexy et son historique']];
  root.insertAdjacentHTML('beforeend', `
  <div class="panel" style="margin-top:18px">
    <div class="panel-head"><div><h2>Permissions du revendeur</h2><p>Coche ce que le revendeur peut faire. L’administrateur garde tous les droits. Le revendeur doit se reconnecter pour appliquer un changement.</p></div></div>
    <form id="permForm">
      ${items.map(([k, label]) => `<label class="check"><input type="checkbox" name="${k}" ${s[k] === '1' ? 'checked' : ''}> ${esc(label)}</label>`).join('')}
      <button class="primary" type="submit" style="margin-top:12px">Enregistrer les permissions</button>
    </form>
  </div>`);
  root.querySelector('#permForm').onsubmit = async e => {
    e.preventDefault();
    const body = {};
    items.forEach(([k]) => { body[k] = e.target.querySelector(`[name=${k}]`).checked ? '1' : '0'; });
    try { await api('/settings', { method: 'PUT', body: JSON.stringify(body) }); toast('Permissions enregistrées.'); }
    catch (err) { toast(err.message); }
  };
}

// ---------- Démarrage ----------
(async () => {
  if (!token) return showLogin();
  try { const me = await api('/auth/me'); currentRole = me.user.role; await loadMeta(); showApp(me.user.email); }
  catch { logout(); }
})();
