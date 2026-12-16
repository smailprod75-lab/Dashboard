import fs from 'node:fs';
import path from 'node:path';
const file = process.argv[2];
if (!file) { console.error('Usage : node apply_dashboard.mjs chemin/vers/public/app.js'); process.exit(1); }
const front = fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), 'front.js'), 'utf8');
let a = fs.readFileSync(file, 'utf8');
if (/^(<<<<<<<|=======|>>>>>>>)/m.test(a)) { console.error('Des marqueurs de conflit restent dans ' + file + '. Lancez d\'abord git checkout --ours public/app.js.'); process.exit(1); }
if (a.includes('await renderDashboard(root)')) { console.log('Déjà appliqué, aucun changement.'); process.exit(0); }
const s = a.indexOf("if(page==='dashboard'){");
const e = a.indexOf("\nif(page==='products')");
if (s < 0 || e < 0 || e < s) { console.error('Bloc dashboard introuvable dans ' + file); process.exit(1); }
a = a.slice(0, s) + "if(page==='dashboard'){await renderDashboard(root);return}" + a.slice(e);
const f = a.indexOf("(async()=>{if(token)");
if (f < 0) { console.error('Point d\'insertion introuvable dans ' + file); process.exit(1); }
a = a.slice(0, f) + front + '\n' + a.slice(f);
fs.writeFileSync(file, a, 'utf8');
console.log('OK : tableau de bord appliqué dans ' + file);
