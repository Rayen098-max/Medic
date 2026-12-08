/**
 * tests/e2e/smoke_customer_portal.cjs
 * Automated Headless Chrome Smoke Test:
 * - Opens /r/demo
 * - Waits 15 seconds through the full intro sequence & 3D scene mount
 * - Fails on any uncaught page error, fatal console error, or empty #root
 */

const puppeteer = require('puppeteer');
const fs = require('fs');
const path = require('path');

const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const TARGET_URL = process.env.TEST_TARGET_URL || 'https://medic-tau.vercel.app/r/demo';

async function runSmokeTest() {
  console.log('========================================================');
  console.log(' AUTOMATED PRE-DEPLOY SMOKE TEST: CUSTOMER PORTAL');
  console.log('========================================================');
  console.log(`Target URL: ${TARGET_URL}`);
  console.log(`Chrome Binary: ${CHROME_PATH}`);

  if (!fs.existsSync(CHROME_PATH)) {
    console.error(`Chrome binary not found at ${CHROME_PATH}`);
    process.exit(1);
  }

  const browser = await puppeteer.launch({
    executablePath: CHROME_PATH,
    headless: 'new',
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--use-gl=swiftshader']
  });

  const page = await browser.newPage();
  await page.setViewport({ width: 390, height: 844 }); // Test at standard mobile viewport

  const pageErrors = [];
  const fatalErrors = [];

  page.on('pageerror', err => {
    console.error(`   [PAGE ERROR]: ${err.message}`);
    pageErrors.push(err.message);
  });

  page.on('console', msg => {
    if (msg.type() === 'error') {
      const text = msg.text();
      // Filter non-fatal 404s like missing favicon
      if (!text.includes('favicon.ico') && !text.includes('Failed to load resource')) {
        console.error(`   [CONSOLE ERROR]: ${text}`);
        fatalErrors.push(text);
      }
    }
  });

  try {
    console.log(`Navigating to ${TARGET_URL}...`);
    await page.goto(TARGET_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });

    console.log(`Waiting 15 seconds through intro animation and 3D scene mount...`);
    await new Promise(r => setTimeout(r, 15000));

    // Verify DOM state
    const domState = await page.evaluate(() => {
      const root = document.getElementById('root');
      if (!root) return { exists: false, childCount: 0, text: '', hasCanvas: false };
      return {
        exists: true,
        childCount: root.children.length,
        text: root.innerText.trim(),
        hasCanvas: !!document.querySelector('canvas')
      };
    });

    console.log(`DOM Check:`);
    console.log(`- #root exists: ${domState.exists}`);
    console.log(`- #root child elements: ${domState.childCount}`);
    console.log(`- <canvas> rendered: ${domState.hasCanvas}`);
    console.log(`- Visible text snippet: "${domState.text.slice(0, 80).replace(/\n/g, ' ')}..."`);
    console.log(`- Total page errors: ${pageErrors.length}`);
    console.log(`- Total console errors: ${fatalErrors.length}`);

    // Assertions
    if (!domState.exists) {
      throw new Error("Assertion failed: #root element does not exist in the DOM.");
    }
    if (domState.childCount === 0) {
      throw new Error("Assertion failed: #root is completely empty (Black Screen crash).");
    }
    if (!domState.hasCanvas) {
      throw new Error("Assertion failed: 3D WebGL <canvas> did not render.");
    }
    if (pageErrors.length > 0) {
      throw new Error(`Assertion failed: ${pageErrors.length} uncaught page error(s) occurred:\n${pageErrors.join('\n')}`);
    }
    if (fatalErrors.length > 0) {
      throw new Error(`Assertion failed: ${fatalErrors.length} console error(s) occurred:\n${fatalErrors.join('\n')}`);
    }

    console.log('\n========================================================');
    console.log(' ✓ SMOKE TEST PASSED: No crash, DOM rendered, 0 errors.');
    console.log('========================================================\n');
  } catch (err) {
    console.error('\n========================================================');
    console.error(` ✗ SMOKE TEST FAILED: ${err.message}`);
    console.error('========================================================\n');
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
}

runSmokeTest();
