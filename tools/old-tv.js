#!/usr/bin/env node
/* BIOMOTOR – copies of the platform's code for older TV browsers (Samsung 2020-22, LG 2020-22, older Android TV; Chrome 63 and newer).
   Those browsers do not know newer JavaScript (?. ?? ??=) and would show an empty page. This makes js/old/ while the website is being
   published; index.html loads it only in such a browser, so every other device keeps the normal files.
   Run:  npm i --no-save esbuild@0.28.2 core-js-bundle@3.52.0 @supabase/supabase-js@2.121.0 && node tools/old-tv.js */
const fs = require('fs'), path = require('path');
const ROOT = path.resolve(__dirname, '..'), OUT = path.join(ROOT, 'js/old');
const req = n => { for (const p of [ROOT, process.env.OLD_TV_MODULES].filter(Boolean)) { try { return require.resolve(n, { paths: [p] }); } catch (e) {} } throw new Error('Not installed: ' + n); };
const esb = require(req('esbuild')), T = ['chrome63'];
fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });
const js = (src, name, o) => { fs.writeFileSync(path.join(OUT, name), esb.transformSync(fs.readFileSync(src, 'utf8'), Object.assign({ target: T, charset: 'utf8', logLevel: 'error' }, o)).code); console.log('js/old/' + name); };
// exactly the files index.html replaces: <script>bmOld('app.js')</script>
const L = [...fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').matchAll(/bmOld\('([\w-]+\.js)'\)/g)].map(m => m[1]);
if (!L.includes('app.js')) throw new Error('index.html has no bmOld() lines');
L.forEach(f => js(path.join(ROOT, 'js', f), f));
js(path.join(path.dirname(req('@supabase/supabase-js/package.json')), 'dist/umd/supabase.js'), 'supabase.js', { minify: true });
// missing built-in functions
const dom = `(function(){var E=Element.prototype,D=[E,Document.prototype,DocumentFragment.prototype];
D.forEach(function(p){if(!p.replaceChildren)p.replaceChildren=function(){while(this.firstChild)this.removeChild(this.firstChild);this.append.apply(this,arguments)}});
if(!('isConnected' in Node.prototype))Object.defineProperty(Node.prototype,'isConnected',{get:function(){return document.contains(this)}});
if(window.crypto&&!crypto.randomUUID)crypto.randomUUID=function(){var b=crypto.getRandomValues(new Uint8Array(16));b[6]=b[6]&15|64;b[8]=b[8]&63|128;var h=Array.prototype.map.call(b,function(x){return(x+256).toString(16).slice(1)}).join('');return h.slice(0,8)+'-'+h.slice(8,12)+'-'+h.slice(12,16)+'-'+h.slice(16,20)+'-'+h.slice(20)};
if(!window.ResizeObserver)window.ResizeObserver=function(f){var t=function(){f([],this)}.bind(this);this.observe=function(){addEventListener('resize',t);setTimeout(t,0)};this.unobserve=this.disconnect=function(){removeEventListener('resize',t)}};
if(window.Blob&&!Blob.prototype.text)Blob.prototype.text=function(){return new Response(this).text()};
if(window.Blob&&!Blob.prototype.arrayBuffer)Blob.prototype.arrayBuffer=function(){return new Response(this).arrayBuffer()};
if(window.AbortSignal&&!AbortSignal.timeout)AbortSignal.timeout=function(ms){var c=new AbortController();setTimeout(function(){c.abort()},ms);return c.signal};
})();`;
fs.writeFileSync(path.join(OUT, 'polyfill.js'), fs.readFileSync(path.join(path.dirname(req('core-js-bundle/package.json')), 'minified.js'), 'utf8') + '\n' + dom); console.log('js/old/polyfill.js');
// the style sheet: "inset" and other newer words written the old way, small margins where "gap" is not known
const css = esb.transformSync(fs.readFileSync(path.join(ROOT, 'css/styles.css'), 'utf8'), { loader: 'css', target: T, charset: 'utf8', logLevel: 'error' }).code;
fs.writeFileSync(path.join(OUT, 'styles.css'), css + '\nhtml.bm-nogap .row>*,html.bm-nogap .top>*,html.bm-nogap .nav a>*{margin-right:8px}html.bm-nogap .row>*{margin-bottom:6px}\n'); console.log('js/old/styles.css');
