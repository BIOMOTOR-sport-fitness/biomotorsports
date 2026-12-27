#!/usr/bin/env node
/* BIOMOTOR smoke test – opens the real platform in a headless Chrome and visits EVERY page as Owner, Coach and Athlete,
   with the demo case loaded and with "hacker" text (<img onerror>, quotes) inside names. It fails when
     • any page throws a JavaScript error,
     • any page shows "undefined" / "NaN" / "[object Object]",
     • any injected name runs as code (XSS) or breaks a button,
     • the cloud-merge rules lose a change made on another device.
   Run:  npm i --no-save playwright && npx playwright install chromium && node tools/smoke-test.js
   (GitHub runs it before every deploy – a failure stops the deploy.) No internet or Supabase needed: cloud is switched off
   and Chart.js is replaced by a small stand-in. */
const http = require('http'), fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..');
const CLICKS = +(process.env.SMOKE_CLICKS || 8);
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.json': 'application/json', '.webmanifest': 'application/json' };
const CHART_STUB = `(function(){const D=()=>new Proxy(function(){},{get:(t,k)=>k===Symbol.toPrimitive?()=>'':(t[k]??=D()),set:(t,k,v)=>(t[k]=v,true),apply:()=>undefined});
class Chart{constructor(c,g){if(!c)throw new Error('Chart: no canvas');g=g||{};this.config=g;this.data=g.data||{datasets:[]};this.options=g.options||{};(this.data.datasets||[]).forEach((d,i)=>{if(!d||!Array.isArray(d.data))throw new Error('chart dataset '+i+' has no data array')})}
update(){}destroy(){}resize(){}reset(){}render(){}stop(){}toBase64Image(){return 'data:image/png;base64,'}getDatasetMeta(){return {data:[]}}isDatasetVisible(){return true}setDatasetVisibility(){}static register(){}static getChart(){}}
Chart.defaults=D();Chart.registry=D();Chart.overrides=D();window.Chart=Chart})();`;
const SKIP_CLICK = /delete|remove|logout|sign ?out|reset|clear|wipe|erase|danger|restore|import|upload|camera|start|record|print|download|export|pdf|share|whatsapp|email|send|invite|pay|suspend|archive|revoke|leave|demo|install|update/i;

function serve() {
  return new Promise(ok => { const s = http.createServer((q, r) => {
    let f = decodeURIComponent(q.url.split('?')[0].split('#')[0]); if (f.endsWith('/')) f += 'index.html';
    const p = path.join(ROOT, f); if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { r.writeHead(404); return r.end(); }
    r.writeHead(200, { 'content-type': MIME[path.extname(p)] || 'application/octet-stream' }); fs.createReadStream(p).pipe(r);
  }).listen(0, '127.0.0.1', () => ok(s)); });
}

(async () => {
  let chromium; try { ({ chromium } = require('playwright')); } catch (e) { console.error('Playwright is not installed: npm i --no-save playwright && npx playwright install chromium'); process.exit(2); }
  const srv = await serve(), base = `http://127.0.0.1:${srv.address().port}`;
  const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH, args: ['--no-sandbox'] } : {});
  const problems = []; let ctxName = 'boot';
  let wide = false; // v305: third round = broken dates and amounts too, so there only running code and broken buttons count, not error text
  const add = (kind, msg) => (wide && !/^XSS|setup/.test(kind)) || problems.push(`[${ctxName}] ${kind}: ${String(msg).slice(0, 300)}`);

  async function session(xss) { // 0 = normal data, 1 = "hacker" text in names, 2 = in every text of every record
    wide = xss === 2;
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await ctx.route('**/*', r => { const u = r.request().url();
      if (u.startsWith(base)) return u.endsWith('sk/config.sk') ? r.fulfill({ status: 200, body: 'url =\nkey =\n', contentType: 'text/plain' }) : r.continue();
      if (/chart(\.umd)?(\.min)?\.js/i.test(u)) return r.fulfill({ status: 200, body: CHART_STUB, contentType: 'text/javascript' });
      return r.abort(); });
    const pg = await ctx.newPage();
    pg.on('pageerror', e => add('JS error', e.message + ' ' + (e.stack || '').split('\n').slice(1, 3).join(' ')));
    pg.on('console', m => { if (m.type() === 'error' && !/net::ERR|Failed to load resource/.test(m.text())) add('console.error', m.text()); });
    pg.on('dialog', d => { add('browser dialog (blocks the app)', d.message()); d.dismiss().catch(() => {}); });
    await pg.addInitScript(() => { try { sessionStorage.setItem('bm_upd_tried', 'test'); } catch (e) {} });
    await pg.goto(base + '/index.html'); await pg.waitForTimeout(1200);
    const login = role => pg.evaluate(role => { try { closeModal(); } catch (e) {}
      const U = role === 'Owner' ? { id: 'u_demo_owner', name: 'Test Owner', email: 'o@test', role: 'Owner', owner: true, status: 'Active' }
        : role === 'Coach' ? { id: 'u_t_coach', name: 'Test Coach', email: 'c@test', role: 'Coach', status: 'Active' }
        : { id: 'u_t_ath', name: 'Test Athlete', email: 'a@test', role: 'Athlete', status: 'Active', athlete: (db.athletes[0] || {}).id };
      if (!db.users.some(u => u.id === U.id)) db.users.push(U); window.ME = U; authUser = () => ME;
      return axNav(U).flatMap(g => g[1].map(x => x[0])); }, role);
    const ensure = async role => { let ok = false; try { ok = await pg.evaluate(() => typeof render === 'function' && /(index\.html|\/)$/.test(location.pathname)); } catch (e) {}
      if (!ok) { add('left the app', pg.url()); await pg.goto(base + '/index.html'); await pg.waitForTimeout(1000); await login(role); } };
    ctxName = 'setup'; await login('Owner');
    await pg.evaluate(() => { location.hash = 'periodisation'; }); await pg.waitForTimeout(2500);
    await pg.evaluate(() => ppdDemo()); await pg.waitForTimeout(600);
    for (let i = 0; i < 3; i++) { await pg.evaluate(() => { const b = document.querySelector('#modalBody button.pri'); if (b && b.offsetParent) b.click(); }); await pg.waitForTimeout(500); }
    if (!(await pg.evaluate(() => db.athletes.length))) add('setup', 'demo case did not load');
    if (xss) await pg.evaluate(mode => { const X = `X"'><img src=x onerror=__x()>');__x();//`; window.__xl = []; window.__x = () => __xl.push(location.hash);
      const K = /^(name|title|notes?|sport|position|school|city|tagline|cue|desc|comment|msg|text|label|n|venue|location|parent|medical|goal|focus|reason)$/i;
      const walk = (o, d) => { if (d > 6 || !o || typeof o !== 'object') return; for (const k of Object.keys(o)) { const v = o[k]; if (typeof v === 'string' && K.test(k)) o[k] = v + X; else if (typeof v === 'object') walk(v, d + 1); } };
      ['athletes', 'teams', 'events', 'programs', 'pdPrograms', 'sessions', 'workouts', 'testlib', 'payments', 'messages'].forEach(c => walk(db[c], 0)); db.org.name += X;
      if (mode < 2) return save();
      // v305: every other text of a record too (dates, amounts, colours, links …), then the same cleaning that every record from the cloud gets
      const R = /^(id|athlete|aid|test|team|session|program|status|kind|act|drill|role|type|slug|mode|cat|category|method|unit|better|theme)$/;
      const all = (o, d) => { if (d > 8 || !o || typeof o !== 'object') return; for (const k of Object.keys(o)) { const v = o[k]; if (typeof v === 'string') { if (!R.test(k) && !v.endsWith(X)) o[k] = v + X; } else if (typeof v === 'object') all(v, d + 1); } };
      Object.keys(db).forEach(c => { if (!['meta', '__sc'].includes(c)) all(db[c], 0); }); bmSafeIds(db); save(); }, xss);
    const all = await pg.evaluate(() => Object.keys(P));
    for (const role of ['Owner', 'Coach', 'Athlete']) {
      ctxName = role + ' login'; const nav = await login(role), pages = role === 'Owner' ? [...new Set([...nav, ...all])] : nav;
      for (const k of pages) {
        ctxName = `${xss ? 'XSS ' + xss + ' ' : ''}${role} › ${k}`; await ensure(role);
        await pg.evaluate(k => { try { closeModal(); } catch (e) {} location.hash = k; render(); }, k); await pg.waitForTimeout(350);
        const bad = await pg.evaluate(() => { const t = document.getElementById('view').innerText, m = t.match(/.{0,50}\b(undefined|NaN|\[object Object\])\b.{0,30}/); return m ? m[0] : ''; });
        if (bad && !xss) add('bad text on page', bad);
        if (xss) { const x = await pg.evaluate(() => (window.__xl || []).splice(0)); if (x.length) add('XSS – injected name ran as code', k);
          const h = await pg.evaluate(() => { const C = window.__hc = window.__hc || {}; for (const e of document.querySelectorAll('*')) for (const a of e.attributes) if (/^on/.test(a.name) && !(a.value in C)) { try { new Function('event', a.value); C[a.value] = 1; } catch (x) { C[a.value] = 1; return a.name + '=' + a.value.slice(0, 160); } } return ''; });
          if (h) add('XSS – a quote in a name breaks this button (use jsq)', h); }
        if (!CLICKS) continue;
        const n = await pg.evaluate(() => { const L = [...document.querySelectorAll('#view button,#view [onclick]')].filter(b => b.offsetParent); L.forEach((b, i) => b.dataset.fz = i); return L.length; });
        for (let i = 0, done = 0; i < n && done < CLICKS; i++) {
          const el = await pg.$(`#view [data-fz="${i}"]`); if (!el) continue;
          const lab = ((await el.innerText().catch(() => '')) || '') + ' ' + ((await el.getAttribute('onclick')) || '') + ' ' + ((await el.getAttribute('title')) || '');
          if (SKIP_CLICK.test(lab)) continue; done++; ctxName = `${xss ? 'XSS ' + xss + ' ' : ''}${role} › ${k} › click “${lab.trim().slice(0, 30)}”`;
          await el.click({ timeout: 800, noWaitAfter: true }).catch(() => {}); await pg.waitForTimeout(120); await ensure(role);
          if (xss) { const x = await pg.evaluate(() => (window.__xl || []).splice(0)); if (x.length) add('XSS – injected name ran as code', 'after click'); }
          await pg.evaluate(k => { try { closeModal(); } catch (e) {} if (location.hash !== '#' + k) location.hash = k; render();
            [...document.querySelectorAll('#view button,#view [onclick]')].filter(b => b.offsetParent).forEach((b, j) => b.dataset.fz = j); }, k);
        }
      }
    }
    if (!xss) { // cloud merge rules (pure logic, no network)
      ctxName = 'cloud merge';
      const r = await pg.evaluate(() => { const B = { athletes: [{ id: 'a', n: 1 }, { id: 'b', n: 1 }, { id: 'c', n: 1 }], org: { name: 'X', city: 'P' } };
        const L = { athletes: [{ id: 'a', n: 2 }, { id: 'b', n: 1 }, { id: 'd', n: 1 }], org: { name: 'X2', city: 'P' } };          // edit a, delete c, add d, rename org
        const R = { athletes: [{ id: 'a', n: 1, x: 9 }, { id: 'b', n: 5 }, { id: 'c', n: 1 }, { id: 'e', n: 1 }], org: { name: 'X', city: 'Q' } }; // edit a.x, b, add e, city
        const M = cMerge(B, L, R), g = id => M.athletes.find(z => z.id === id);
        return [g('a') && g('a').n === 2 && g('a').x === 9, g('b') && g('b').n === 5, !g('c'), !!g('d'), !!g('e'), M.org.name === 'X2' && M.org.city === 'Q',
          cBigLoss({ athletes: [1, 2, 3, 4, 5, 6] }, { athletes: [] }).length === 1]; });
      r.forEach((v, i) => { if (!v) add('merge rule failed', 'case ' + (i + 1)); });
    }
    await ctx.close();
  }
  await session(0); await session(1); await session(2);
  await browser.close(); srv.close();
  const uniq = [...new Set(problems)];
  if (uniq.length) { console.log(`\nSMOKE TEST FAILED – ${uniq.length} problem(s):`); uniq.forEach(p => console.log(' ✗ ' + p)); process.exit(1); }
  console.log('\nSmoke test passed: every page opened for Owner, Coach and Athlete with no errors, no XSS, merge rules OK.');
})().catch(e => { console.error(e); process.exit(1); });
