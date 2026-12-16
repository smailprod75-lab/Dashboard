const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
const fail = (message, status = 400) => json({ error: message }, status);
const now = () => new Date().toISOString();

function b64url(bytes) { return btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_'); }
function unb64url(s) { return Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')), c => c.charCodeAt(0)); }
async function hashPassword(password, salt = crypto.getRandomValues(new Uint8Array(16))) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name:'PBKDF2', salt, iterations:100000, hash:'SHA-256' }, key, 256);
  return `${b64url(salt)}.${b64url(bits)}`;
}
async function verifyPassword(password, stored) {
  const [s, expected] = stored.split('.');
  const actual = (await hashPassword(password, unb64url(s))).split('.')[1];
  if (actual.length !== expected.length) return false;
  let diff = 0; for (let i=0;i<actual.length;i++) diff |= actual.charCodeAt(i)^expected.charCodeAt(i);
  return diff === 0;
}
async function sign(payload, secret) {
  const head = b64url(new TextEncoder().encode(JSON.stringify({alg:'HS256',typ:'JWT'})));
  const body = b64url(new TextEncoder().encode(JSON.stringify(payload)));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), {name:'HMAC',hash:'SHA-256'}, false, ['sign']);
  const sig = b64url(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(`${head}.${body}`)));
  return `${head}.${body}.${sig}`;
}
async function authenticate(request, env) {
  const token = request.headers.get('authorization')?.replace(/^Bearer\s+/i,'');
  if (!token || !env.JWT_SECRET) return null;
  const parts = token.split('.'); if (parts.length !== 3) return null;
  const key = await crypto.subtle.importKey('raw',new TextEncoder().encode(env.JWT_SECRET),{name:'HMAC',hash:'SHA-256'},false,['verify']);
  const valid = await crypto.subtle.verify('HMAC',key,unb64url(parts[2]),new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
  if (!valid) return null;
  try { const p=JSON.parse(new TextDecoder().decode(unb64url(parts[1]))); if(p.exp < Date.now()/1000) return null; return p; } catch { return null; }
}
const body = async req => { try { return await req.json(); } catch { return {}; } };
const asInt = v => Number.isInteger(Number(v)) && Number(v)>=0 ? Number(v) : null;

const WINDOWS = { day: 30, week: 12, month: 12 };
function bucketKey(d, period) {
  const day = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  if (period === 'month') return day.toISOString().slice(0, 7);
  if (period === 'week') day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
  return day.toISOString().slice(0, 10);
}
function bucketLabels(period) {
  const t = new Date(), n = WINDOWS[period] || 30, out = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = period === 'month'
      ? new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() - i, 1))
      : new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate() - (period === 'week' ? i * 7 : i)));
    out.push(bucketKey(d, period));
  }
  return [...new Set(out)];
}

async function handleApi(request, env) {
  const url = new URL(request.url), path = url.pathname;
  if (path === '/api/health') return json({ ok:true, app:env.APP_NAME || 'StreamCards' });

  if (path === '/api/auth/login' && request.method === 'POST') {
    if (!env.ADMIN_EMAIL || !env.ADMIN_PASSWORD || !env.JWT_SECRET) return fail('Configure ADMIN_EMAIL, ADMIN_PASSWORD et JWT_SECRET dans Cloudflare Worker Secrets.', 503);
    const input = await body(request); const email = String(input.email||'').trim().toLowerCase(); const password = String(input.password||'');
    if (email !== env.ADMIN_EMAIL.trim().toLowerCase() || password !== env.ADMIN_PASSWORD) return fail('Identifiants incorrects.',401);
    let user = await env.DB.prepare('SELECT id,email,role,password_hash FROM users WHERE email=?').bind(email).first();
    if (!user) {
      const hashed = await hashPassword(password);
      const result = await env.DB.prepare('INSERT INTO users(email,password_hash,role) VALUES(?,?,?)').bind(email,hashed,'admin').run();
      user = {id:result.meta.last_row_id,email,role:'admin'};
    } else if (!(await verifyPassword(password,user.password_hash))) return fail('Identifiants incorrects.',401);
    const token = await sign({sub:user.id,email:user.email,role:user.role,exp:Math.floor(Date.now()/1000)+86400},env.JWT_SECRET);
    return json({token,user:{id:user.id,email:user.email,role:user.role}});
  }

  const user = await authenticate(request,env);
  if (!user) return fail('Session expirée ou non autorisée. Connecte-toi.',401);
  if (path === '/api/dashboard' && request.method === 'GET') {
    const period = ['day', 'week', 'month'].includes(url.searchParams.get('period')) ? url.searchParams.get('period') : 'day';
    const [paid, customers, pending, stock, recent, products, top] = await Promise.all([
      env.DB.prepare("SELECT o.amount, o.created_at, COALESCE(p.purchase_price,0) cost FROM orders o JOIN products p ON p.id=o.product_id WHERE o.status='paid'").all(),
      env.DB.prepare('SELECT COUNT(*) count FROM customers').first(),
      env.DB.prepare("SELECT COUNT(*) count FROM orders WHERE status='pending'").first(),
      env.DB.prepare("SELECT COUNT(*) count FROM access_codes WHERE status='available'").first(),
      env.DB.prepare('SELECT o.id,o.amount,o.status,o.created_at,c.name customer,p.name product FROM orders o JOIN customers c ON c.id=o.customer_id JOIN products p ON p.id=o.product_id ORDER BY o.id DESC LIMIT 8').all(),
      env.DB.prepare("SELECT p.*, (SELECT COUNT(*) FROM access_codes c WHERE c.product_id=p.id AND c.status='available') stock FROM products p ORDER BY p.id DESC LIMIT 6").all(),
      env.DB.prepare("SELECT p.name, COUNT(o.id) count, COALESCE(SUM(o.amount),0) revenue FROM orders o JOIN products p ON p.id=o.product_id WHERE o.status='paid' GROUP BY p.id ORDER BY count DESC, revenue DESC LIMIT 5").all()
    ]);
    const labels = bucketLabels(period);
    const series = Object.fromEntries(labels.map(k => [k, { revenue: 0, count: 0, profit: 0 }]));
    const todayKey = bucketKey(new Date(), 'day');
    let totalRevenue = 0, totalProfit = 0;
    const today = { count: 0, revenue: 0 };
    for (const o of paid.results) {
      const amount = Number(o.amount) || 0, profit = amount - (Number(o.cost) || 0);
      const d = new Date(o.created_at.replace(' ', 'T') + 'Z');
      totalRevenue += amount;
      totalProfit += profit;
      if (bucketKey(d, 'day') === todayKey) { today.count++; today.revenue += amount; }
      const key = bucketKey(d, period);
      if (series[key]) { series[key].revenue += amount; series[key].count++; series[key].profit += profit; }
    }
    return json({
      today, customers: customers.count, pending: pending.count, stock: stock.count,
      totalRevenue, totalProfit, totalSales: paid.results.length,
      recent: recent.results, products: products.results, top: top.results,
      chart: {
        period, labels,
        revenue: labels.map(k => series[k].revenue),
        count: labels.map(k => series[k].count),
        profit: labels.map(k => series[k].profit)
      }
    });
  }
  if (path === '/api/products' && request.method === 'GET') return json((await env.DB.prepare('SELECT p.*, (SELECT COUNT(*) FROM access_codes c WHERE c.product_id=p.id AND c.status=\'available\') stock FROM products p ORDER BY p.id DESC').all()).results);
  if (path === '/api/products' && request.method === 'POST') {
    const b=await body(request), name=String(b.name||'').trim(), category=String(b.category||'Autres'), duration=String(b.duration||'1 mois'), price=asInt(b.price), purchasePrice=asInt(b.purchase_price ?? 0);
    if(!name || price===null || purchasePrice===null) return fail('Nom, prix de vente et prix d’achat valides requis.');
    const r=await env.DB.prepare('INSERT INTO products(name,category,duration,price,purchase_price,description,active) VALUES(?,?,?,?,?,?,?)').bind(name,category,duration,price,purchasePrice,String(b.description||''),b.active===false?0:1).run();
    return json({id:r.meta.last_row_id,message:'Produit ajouté.'},201);
  }
  const productMatch=path.match(/^\/api\/products\/(\d+)$/);
  if(productMatch && request.method==='PUT') {
    const b=await body(request), name=String(b.name||'').trim(), category=String(b.category||'Autres').trim(), duration=String(b.duration||'1 mois').trim(), price=asInt(b.price), purchasePrice=asInt(b.purchase_price ?? 0);
    if(!name || price===null || purchasePrice===null) return fail('Nom, prix de vente et prix d’achat valides requis.');
    const existing=await env.DB.prepare('SELECT id FROM products WHERE id=?').bind(productMatch[1]).first();
    if(!existing) return fail('Produit introuvable.',404);
    await env.DB.prepare('UPDATE products SET name=?,category=?,duration=?,price=?,purchase_price=?,description=?,active=? WHERE id=?').bind(name,category||'Autres',duration||'1 mois',price,purchasePrice,String(b.description||''),b.active===false?0:1,productMatch[1]).run();
    return json({message:'Produit modifié.'});
  }
  if(productMatch && request.method==='DELETE') {
    const used=await env.DB.prepare('SELECT (SELECT COUNT(*) FROM access_codes WHERE product_id=?) + (SELECT COUNT(*) FROM orders WHERE product_id=?) AS total').bind(productMatch[1],productMatch[1]).first();
    if(used?.total) return fail('Ce produit possède déjà des codes ou des commandes. Désactive-le au lieu de le supprimer.',409);
    const result=await env.DB.prepare('DELETE FROM products WHERE id=?').bind(productMatch[1]).run();
    if(!result.meta.changes) return fail('Produit introuvable.',404);
    return json({message:'Produit supprimé.'});
  }
  if(path==='/api/codes' && request.method==='GET') return json((await env.DB.prepare('SELECT c.id,c.product_id,c.status,c.created_at,p.name product FROM access_codes c JOIN products p ON p.id=c.product_id ORDER BY c.id DESC LIMIT 300').all()).results);
  if(path==='/api/codes' && request.method==='POST') {
    const b=await body(request), productId=asInt(b.product_id), codes=Array.isArray(b.codes)?b.codes:String(b.codes||'').split(/\r?\n/);
    const clean=[...new Set(codes.map(x=>String(x).trim()).filter(Boolean))].slice(0,500);
    if(!productId || !clean.length) return fail('Sélectionne un produit et saisis au moins un code.');
    const product=await env.DB.prepare('SELECT id FROM products WHERE id=?').bind(productId).first(); if(!product) return fail('Produit introuvable.',404);
    let added=0; for(const code of clean){ try { await env.DB.prepare('INSERT INTO access_codes(product_id,code) VALUES(?,?)').bind(productId,code).run(); added++; } catch{} }
    return json({added,message:`${added} code(s) ajouté(s).`},201);
  }
  if(path==='/api/customers' && request.method==='GET') return json((await env.DB.prepare('SELECT * FROM customers ORDER BY id DESC').all()).results);
  if(path==='/api/customers' && request.method==='POST') {
    const b=await body(request), name=String(b.name||'').trim(); if(!name) return fail('Le nom du client est obligatoire.');
    const r=await env.DB.prepare('INSERT INTO customers(name,email,phone,notes) VALUES(?,?,?,?)').bind(name,String(b.email||''),String(b.phone||''),String(b.notes||'')).run(); return json({id:r.meta.last_row_id,message:'Client ajouté.'},201);
  }
  if(path==='/api/orders' && request.method==='GET') return json((await env.DB.prepare('SELECT o.*,c.name customer,c.phone,p.name product,ac.code access_code FROM orders o JOIN customers c ON c.id=o.customer_id JOIN products p ON p.id=o.product_id LEFT JOIN access_codes ac ON ac.id=o.code_id ORDER BY o.id DESC').all()).results);
  if(path==='/api/orders' && request.method==='POST') {
    const b=await body(request), customerId=asInt(b.customer_id), productId=asInt(b.product_id), amount=asInt(b.amount);
    if(!customerId||!productId||amount===null) return fail('Client, produit et montant requis.');
    const [customer,product,code]=await Promise.all([env.DB.prepare('SELECT id FROM customers WHERE id=?').bind(customerId).first(),env.DB.prepare('SELECT id FROM products WHERE id=? AND active=1').bind(productId).first(),env.DB.prepare("SELECT id,code FROM access_codes WHERE product_id=? AND status='available' ORDER BY id LIMIT 1").bind(productId).first()]);
    if(!customer||!product) return fail('Client ou produit invalide.');
    if(!code) return fail('Stock épuisé : aucun code disponible pour ce produit.',409);
    const status=b.status==='paid'?'paid':'pending';
    const result=await env.DB.batch([env.DB.prepare('INSERT INTO orders(customer_id,product_id,code_id,amount,status,payment_method) VALUES(?,?,?,?,?,?)').bind(customerId,productId,code.id,amount,status,String(b.payment_method||'manual')),env.DB.prepare("UPDATE access_codes SET status='sold' WHERE id=? AND status='available'").bind(code.id)]);
    if(result[1].meta.changes!==1) return fail('Code déjà vendu, réessaie.',409);
    return json({id:result[0].meta.last_row_id,access_code:code.code,message:'Commande créée.'},201);
  }
  const orderMatch=path.match(/^\/api\/orders\/(\d+)\/status$/);
  if(orderMatch && request.method==='PATCH') { const b=await body(request), status=['pending','paid','cancelled'].includes(b.status)?b.status:null; if(!status)return fail('Statut invalide.'); await env.DB.prepare('UPDATE orders SET status=? WHERE id=?').bind(status,orderMatch[1]).run(); return json({message:'Statut modifié.'}); }
  if(path==='/api/auth/me' && request.method==='GET') return json({user:{email:user.email,role:user.role}});
  return fail('Route inconnue.',404);
}

export default {
 async fetch(request,env) {
  const url=new URL(request.url);
  if(url.pathname.startsWith('/api/')) { try { return await handleApi(request,env); } catch(e) { return fail('Erreur serveur : '+(e?.message||'inconnue'),500); } }
  return env.ASSETS.fetch(request);
 }
};
