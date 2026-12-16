let dashPeriod = 'day';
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
async function renderDashboard(root) {
  const d = await api('/dashboard?period=' + dashPeriod);
  cache.products = d.products || [];
  const periods = { day: 'Jour', week: 'Semaine', month: 'Mois' };
  const tabs = Object.entries(periods).map(([k, v]) => `<button class="tab ${k === dashPeriod ? 'active' : ''}" data-period="${k}">${v}</button>`).join('');
  const top = (d.top || []).map((p, i) => `<li><span class="rank">${i + 1}</span><div><b>${esc(p.name)}</b><small>${p.count} vente(s)</small></div><strong>${money(p.revenue)}</strong></li>`).join('') || '<div class="empty">Aucune vente pour le moment.</div>';
  const recent = table(['Client', 'Produit', 'Montant', 'Statut'], (d.recent || []).map(o => `<tr><td>${esc(o.customer)}</td><td>${esc(o.product)}</td><td>${money(o.amount)}</td><td>${statusBadge(o.status)}</td></tr>`));
  const products = (d.products || []).map(p => `<article class="product-card"><div class="product-art">${esc(p.category.toUpperCase())}</div><h3>${esc(p.name)}</h3><p>${esc(p.duration)} · ${esc(p.description || 'Abonnement numérique')}</p><div class="product-price">${money(p.price)} <small>/ durée</small></div><span class="stock-pill">${p.stock} code(s) disponible(s)</span></article>`).join('') || '<div class="empty">Ajoute ton premier produit.</div>';
  root.innerHTML = `
  <div class="stats">
    <div class="stat-card"><div class="stat-top">Chiffre d'affaires total <span class="stat-icon">💰</span></div><div class="stat-value">${money(d.totalRevenue)}</div><div class="stat-foot">Commandes payées</div></div>
    <div class="stat-card"><div class="stat-top">Bénéfice estimé <span class="stat-icon">📈</span></div><div class="stat-value">${money(d.totalProfit)}</div><div class="stat-foot">Après prix d'achat</div></div>
    <div class="stat-card"><div class="stat-top">Nombre de ventes <span class="stat-icon">🛒</span></div><div class="stat-value">${d.totalSales}</div><div class="stat-foot">Aujourd'hui : ${d.today.count} · ${money(d.today.revenue)}</div></div>
    <div class="stat-card"><div class="stat-top">Clients <span class="stat-icon">♙</span></div><div class="stat-value">${d.customers}</div><div class="stat-foot">${d.pending} commande(s) en attente</div></div>
  </div>
  <div class="dashboard-grid">
    <div class="panel">
      <div class="panel-head"><div><h2>Ventes</h2><p>Chiffre d'affaires par ${periods[dashPeriod].toLowerCase()}</p></div><div class="tabs">${tabs}</div></div>
      ${barChart(d.chart.labels, d.chart.revenue)}
      <div class="panel-head" style="margin-top:20px"><div><h2>Dernières transactions</h2></div><button class="link-button" data-action="orders">Tout voir →</button></div>
      ${recent}
    </div>
    <div class="panel">
      <div class="panel-head"><div><h2>Produits les plus vendus</h2><p>Classement par nombre de ventes</p></div></div>
      <ul class="top-list">${top}</ul>
      <div class="panel-head" style="margin-top:22px"><div><h2>Nos abonnements</h2><p>Catalogue et stock disponible</p></div><button class="link-button" data-action="products">Voir tout →</button></div>
      <div class="product-grid">${products}</div>
    </div>
  </div>`;
  root.querySelectorAll('[data-period]').forEach(b => b.onclick = () => { dashPeriod = b.dataset.period; navigate('dashboard'); });
  root.querySelectorAll('[data-action]').forEach(b => b.onclick = () => navigate(b.dataset.action));
}
