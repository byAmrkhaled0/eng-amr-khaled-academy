const { test } = require('node:test');
const assert = require('node:assert/strict');
const { JSDOM } = require('jsdom');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../assets/pwa-install.js'), 'utf8');

function create() {
  const dom = new JSDOM('<button id="install">Install</button>', {
    runScripts: 'outside-only', url: 'https://example.test/'
  });
  dom.window.eval(source);
  return dom;
}

test('captures an early prompt and invokes it once on a click', async () => {
  const dom = create(), win = dom.window;
  let prompts = 0, help = 0;
  const event = new win.Event('beforeinstallprompt', { cancelable: true });
  event.prompt = () => { prompts++; return Promise.resolve(); };
  event.userChoice = Promise.resolve({ outcome: 'accepted' });
  win.dispatchEvent(event);
  assert.equal(event.defaultPrevented, true);
  const button = win.document.getElementById('install');
  win.TechnoMindsInstall.bind(button, () => help++);
  await button.onclick();
  assert.equal(prompts, 1);
  assert.equal(button.hidden, false); // Installation is confirmed by appinstalled.
  await button.onclick();
  assert.equal(help, 1);
  win.dispatchEvent(new win.Event('appinstalled'));
  assert.equal(button.hidden, true);
  dom.window.close();
});

test('dismissal keeps the button available and prompt errors show help', async () => {
  const dom = create(), win = dom.window;
  let help = 0;
  const button = win.document.getElementById('install');
  win.TechnoMindsInstall.bind(button, () => help++);
  const dismissed = new win.Event('beforeinstallprompt', { cancelable: true });
  dismissed.prompt = () => Promise.resolve();
  dismissed.userChoice = Promise.resolve({ outcome: 'dismissed' });
  win.dispatchEvent(dismissed);
  await button.onclick();
  assert.equal(button.hidden, false);
  const failed = new win.Event('beforeinstallprompt', { cancelable: true });
  failed.prompt = () => Promise.reject(new Error('Unavailable'));
  win.dispatchEvent(failed);
  await button.onclick();
  assert.equal(help, 1);
  assert.equal(button.disabled, false);
  dom.window.close();
});
