// Usage (after `npx expo export --platform web`):   node scripts/postweb.js /your-repo-name
// Makes the exported "dist" folder ready for GitHub Pages and for "Add to Home Screen" on iPhone:
//  - .nojekyll (so the _expo folder is served), 404.html copy, web manifest, iPhone home-screen icon + meta tags.
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const dist = path.join(root, 'dist');
let base = (process.argv[2] || '').trim();
if (base && !base.startsWith('/')) base = '/' + base;
base = base.replace(/\/+$/, '');   // '' for a root site (username.github.io)
if (!fs.existsSync(path.join(dist, 'index.html'))) { console.error('dist/index.html not found. Run:  npx expo export --platform web'); process.exit(1); }

const icon = path.join(root, 'assets', 'icon.png');
if (fs.existsSync(icon)) fs.copyFileSync(icon, path.join(dist, 'apple-touch-icon.png'));
fs.writeFileSync(path.join(dist, 'manifest.webmanifest'), JSON.stringify({
  name: 'Anaxios - Deduction Game', short_name: 'Anaxios', start_url: `${base}/`, scope: `${base}/`, display: 'standalone',
  orientation: 'portrait', background_color: '#14162b', theme_color: '#14162b',
  icons: [{ src: `${base}/apple-touch-icon.png`, sizes: '1024x1024', type: 'image/png', purpose: 'any' }],
}, null, 2));

// privacy policy page  ->  <site>/privacy/
const pv = path.join(__dirname, 'privacy.html');
if (fs.existsSync(pv)) { fs.mkdirSync(path.join(dist, 'privacy'), { recursive: true }); fs.copyFileSync(pv, path.join(dist, 'privacy', 'index.html')); console.log('privacy page: ' + base + '/privacy/'); }

let html = fs.readFileSync(path.join(dist, 'index.html'), 'utf8');
const tags = [
  '<meta name="apple-mobile-web-app-capable" content="yes">',
  '<meta name="mobile-web-app-capable" content="yes">',
  '<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">',
  '<meta name="apple-mobile-web-app-title" content="Anaxios">',
  '<meta name="theme-color" content="#14162b">',
  `<link rel="apple-touch-icon" href="${base}/apple-touch-icon.png">`,
  `<link rel="manifest" href="${base}/manifest.webmanifest">`,
  '<style>html,body{background:#05060f;overscroll-behavior:none;-webkit-touch-callout:none}</style>',
].join('');
if (html.indexOf('manifest.webmanifest') < 0) html = html.replace('</head>', `${tags}</head>`);
html = html.replace(/<meta name="viewport"[^>]*>/, '<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, viewport-fit=cover">');
html = html.replace(/<title>[^<]*<\/title>/, '<title>Anaxios - Deduction Game</title>');
fs.writeFileSync(path.join(dist, 'index.html'), html);
fs.writeFileSync(path.join(dist, '404.html'), html);
fs.writeFileSync(path.join(dist, '.nojekyll'), '');
console.log(`Done. Upload the "dist" folder to GitHub Pages (site address ends with ${base || '/'}).`);
