const { chromium } = require('playwright-core');
const { createApp } = require('../server');
const { fixture } = require('./fixture.cjs');
const assert = require('node:assert/strict');
const { once } = require('node:events');

(async () => {
  const { options } = fixture();
  const app = createApp(options);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  let browser;
  try {
    const baseURL = 'http://127.0.0.1:' + server.address().port;
    browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || 'chrome', headless: true });
    const page = await browser.newPage({baseURL});
    const phone = await browser.newPage({baseURL, viewport:{width:390,height:844}});
    const errors = [], requests = [];
    for (const tab of [page,phone]) {
      tab.setDefaultTimeout(7000);
      tab.on('pageerror', e => { errors.push(e.message); console.error(e.message); });
      await tab.route('**/*', route => {
        const req = route.request();
        if (!req.url().startsWith(baseURL)) return route.abort();
        requests.push(req.url() + (req.postData() || ''));
        return route.continue();
      });
    }
    await page.goto('/p/organic-cotton-shop-tee');
    await page.locator('[data-s]:enabled').first().click();
    await page.click('#add');
    await page.goto('/checkout');
    await page.click('#place');
    await page.waitForSelector('img.qr');
    const code = await page.evaluate(async () => {
      const img = document.querySelector('img.qr');
      await img.decode();
      const c = document.createElement('canvas');
      c.width = img.naturalWidth; c.height = img.naturalHeight;
      const ctx = c.getContext('2d');
      ctx.drawImage(img,0,0);
      return window.jsQR(ctx.getImageData(0,0,c.width,c.height).data,c.width,c.height).data;
    });
    assert.match(code,/^sealpay:SP-.*:0x[a-f0-9]{64}$/);
    assert(!requests.some(r => r.includes(code.split(':')[2])));
    await phone.goto('/courier');
    await phone.click('#other-scan');
    await phone.fill('#manual',code);
    await phone.click('#manual-go');
    await page.getByText('Delivery confirmed', {exact:true}).waitFor();
    await page.goto('/how-it-works');
    await page.locator('#buyer button.act').last().click();
    await page.locator('#buyer button.act').filter({hasText:'Pay'}).click();
    await page.waitForSelector('#buyer img.qr');
    await page.goto('/admin');
    await page.click('[data-refuse]');
    await page.waitForSelector('.state.refunded');
    assert.deepEqual(errors,[]);
    console.log('PASS storefront, QR decode, no pre-scan secret, separate mobile session, walkthrough, cancellation');
  } finally {
    await browser?.close();
    server.closeAllConnections();
    server.close();
    app.locals.store.close();
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
