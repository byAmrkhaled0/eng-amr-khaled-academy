const fs = require('fs');
const path = require('path');
const crypto = require('node:crypto');

const root = path.resolve(__dirname, '..');
const dist = path.join(root, 'dist');
const { version: releaseVersion } = require(path.join(root, 'package.json'));
const releaseCacheVersion = releaseVersion.replace(/\./g, '-');
const releaseCacheName = `technominds-v${releaseCacheVersion}-backend-compatibility`;
require('./sync-shared-assets');
const entriesToCopy = [
  'index.html',
  'learning-path.html',
  'about.html',
  'practical.html',
  'materials.html',
  'theory-lectures.html',
  'questions.html',
  'exams.html',
  'student.html',
  'parent.html',
  'reviews.html',
  'teacher-login.html',
  'privacy.html',
  'terms.html',
  'assets',
  'robots.txt',
  'sitemap.xml',
  'llms.txt',
  'site-manifest.json',
  'teacher-manifest.json',
  'service-worker.js',
  'offline.html',
  '404.html'
];

// Fail before copying any public asset; diagnostics never include secret values.
require('./secret-control').assertPublicSecrets(root, entriesToCopy);

fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(dist, { recursive: true });

function copyRecursive(src, dest) {
  if (!fs.existsSync(src)) return;
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const item of fs.readdirSync(src)) {
      copyRecursive(path.join(src, item), path.join(dest, item));
    }
    return;
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
}

for (const entry of entriesToCopy) {
  copyRecursive(path.join(root, entry), path.join(dist, entry));
}

require('./critical-bundles').buildCriticalBundles(dist);
if(fs.existsSync(path.join(dist,'teacher-login.html')))require('./admin-app-bundle').buildAdminApp(dist);

// Fingerprint public assets, including nested images, fonts and lazy scripts.
const assetRevisions = require('./asset-revisions').prepareAssetRevisions(dist, releaseVersion);
if(fs.existsSync(path.join(dist,'teacher-login.html')))require('./admin-preload').injectAdminPreload(dist,assetRevisions,releaseVersion);
const htmlFingerprint = fs.readdirSync(dist).filter(name=>name.endsWith('.html')).sort()
  .map(name=>crypto.createHash('sha256').update(fs.readFileSync(path.join(dist,name))).digest('hex'));
const manifestFingerprint = ['site-manifest.json','teacher-manifest.json'].filter(name=>fs.existsSync(path.join(dist,name)))
  .map(name=>crypto.createHash('sha256').update(fs.readFileSync(path.join(dist,name))).digest('hex'));
const workerFile = path.join(dist, 'service-worker.js');
const workerFingerprint = fs.existsSync(workerFile)
  ? crypto.createHash('sha256').update(fs.readFileSync(workerFile)).digest('hex') : '';
const releaseFingerprint = crypto.createHash('sha256').update(JSON.stringify([assetRevisions,htmlFingerprint,manifestFingerprint,workerFingerprint])).digest('hex').slice(0, 12);
if (fs.existsSync(workerFile)) {
  const sourceWorker = fs.readFileSync(workerFile, 'utf8');
  const dependencies = require('./asset-revisions').shellDependencies(dist,sourceWorker,assetRevisions);
  const worker = sourceWorker
    .replace(/const CACHE_NAME = "[^"]+";/, `const CACHE_NAME = "${releaseCacheName}-${releaseFingerprint}";`)
    .replace('const ASSET_REVISIONS = {};', `const ASSET_REVISIONS = ${JSON.stringify(assetRevisions)};`)
    .replace('const SHELL_ASSET_DEPENDENCIES = [];', `const SHELL_ASSET_DEPENDENCIES = ${JSON.stringify(dependencies)};`)
    .replace(/const ASSET_VERSION = "[^"]+";/, `const ASSET_VERSION = "${releaseVersion}";`);
  fs.writeFileSync(workerFile, worker);
}

console.log(`Vercel build ready: static files copied to dist/ (v${releaseVersion})`);
