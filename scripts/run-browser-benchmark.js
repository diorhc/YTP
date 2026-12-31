#!/usr/bin/env node
// @ts-check
/**
 * Unified browser performance benchmark runner.
 *
 * Consolidates browser and YouTube benchmarking into a single runner:
 * 1. Default mode (mock fixture): measures startup, observers, CSS rules and memory.
 * 2. Live mode (--live / --youtube): runs benchmarks against real youtube.com across
 *    Chrome (Chromium) and Firefox, testing 2 configurations (no-script, default)
 *    on both Watch and Home pages across multiple iterations (default 5 runs).
 *    Reports p50 (median) and min–max for:
 *      - Synchronous script startup time (syncMs)
 *      - Largest Contentful Paint (LCP)
 *      - Long Tasks (count and total duration)
 *      - JS Heap usage after settle (heapMb)
 *    Outputs a markdown report table to design-runs/benchmarks/<date>.md.
 *
 * Usage:
 *   node scripts/run-browser-benchmark.js [--runs 5] [--config <default|all-off|both>]
 *   node scripts/run-browser-benchmark.js --live [--browser <chromium|firefox|both>] [--runs 5]
 */

const fs = require('node:fs');
const path = require('node:path');
const { chromium, firefox } = require('@playwright/test');
const { runStartupBudget } = require('./run-startup-budget');

const ROOT = path.resolve(__dirname, '..');
const BUNDLE_PATH = process.env.TEST_BUNDLE_PATH
  ? path.resolve(ROOT, process.env.TEST_BUNDLE_PATH)
  : fs.existsSync(path.join(ROOT, 'youtube.user.js'))
    ? path.join(ROOT, 'youtube.user.js')
    : path.join(ROOT, 'youtube.user.min.js');

const PKG_PATH = path.join(ROOT, 'package.json');
/** @type {{ version?: string }} */
const PKG = JSON.parse(fs.readFileSync(PKG_PATH, 'utf8'));
const SCRIPT_VERSION = PKG.version || '3.1.0';

/**
 * Pre-set YouTube & Google consent cookies to bypass the consent gatekeeper.
 */
const CONSENT_COOKIES = [
  {
    name: 'SOCS',
    value: 'CAESEwgDEgk2OTU3NTg1NjgaAmVuIAEaBgiA_LyaBg',
    domain: '.youtube.com',
    path: '/',
  },
  {
    name: 'CONSENT',
    value: 'PENDING+999',
    domain: '.youtube.com',
    path: '/',
  },
  {
    name: 'SOCS',
    value: 'CAESEwgDEgk2OTU3NTg1NjgaAmVuIAEaBgiA_LyaBg',
    domain: '.google.com',
    path: '/',
  },
  {
    name: 'CONSENT',
    value: 'PENDING+999',
    domain: '.google.com',
    path: '/',
  },
];

/** @param {string} version */
function createLiveProbeScript(version) {
  return `
(() => {
  window.__benchmarkLongTasks__ = { count: 0, totalDuration: 0 };
  if (
    typeof PerformanceObserver !== 'undefined' &&
    PerformanceObserver.supportedEntryTypes &&
    PerformanceObserver.supportedEntryTypes.includes('longtask')
  ) {
    try {
      const obs = new PerformanceObserver(list => {
        for (const entry of list.getEntries()) {
          window.__benchmarkLongTasks__.count++;
          window.__benchmarkLongTasks__.totalDuration += entry.duration;
        }
      });
      obs.observe({ entryTypes: ['longtask'] });
    } catch {}
  }

  window.__benchmarkLcp__ = 0;
  if (
    typeof PerformanceObserver !== 'undefined' &&
    PerformanceObserver.supportedEntryTypes &&
    PerformanceObserver.supportedEntryTypes.includes('largest-contentful-paint')
  ) {
    try {
      const obs = new PerformanceObserver(list => {
        const entries = list.getEntries();
        if (entries.length > 0) {
          window.__benchmarkLcp__ = entries[entries.length - 1].startTime;
        }
      });
      obs.observe({ type: 'largest-contentful-paint', buffered: true });
    } catch {}
  }

  window.GM_info = { script: { version: ${JSON.stringify(version)}, name: 'YouTube +' } };
  window.GM_getValue = (key, def) => {
    try {
      return JSON.parse(localStorage.getItem('gm_' + key) || 'null') ?? def;
    } catch {
      return def;
    }
  };
  window.GM_setValue = (key, val) => {
    try {
      localStorage.setItem('gm_' + key, JSON.stringify(val));
    } catch {}
  };
  window.GM_deleteValue = key => {
    try {
      localStorage.removeItem('gm_' + key);
    } catch {}
  };
})();
`;
}

const EXTRACT_METRICS_SCRIPT = `
(() => {
  const nav = performance.getEntriesByType('navigation')[0];
  const navLcp = window.__benchmarkLcp__ || (nav ? nav.domContentLoadedEventEnd : 0);
  const lt = window.__benchmarkLongTasks__ || { count: 0, totalDuration: 0 };
  const syncMs = window.__ytpSyncStartupMs__ || 0;
  const mem = window.performance && window.performance.memory ? window.performance.memory.usedJSHeapSize : 0;
  const heapMb = mem ? Math.round((mem / (1024 * 1024)) * 10) / 10 : 0;
  return {
    syncMs: Math.round(syncMs * 10) / 10,
    lcp: Math.round(navLcp),
    longTaskCount: lt.count,
    longTaskDuration: Math.round(lt.totalDuration),
    heapMb,
  };
})()
`;

const INJECT_BUNDLE_SCRIPT = `
(() => {
  const code = window.__benchmarkBundleCode__;
  if (!code) return;
  const t0 = performance.now();
  try {
    const fn = new Function(code);
    fn();
  } catch (e) {
    console.error('Userscript execution error:', e);
  }
  window.__ytpSyncStartupMs__ = performance.now() - t0;
})();
`;

/** @param {number[]} values */
function calcStats(values) {
  if (!values.length) return { p50: 0, min: 0, max: 0 };
  const sorted = [...values].sort((a, b) => a - b);
  const min = Math.round(sorted[0] * 10) / 10;
  const max = Math.round(sorted[sorted.length - 1] * 10) / 10;
  const mid = Math.floor(sorted.length / 2);
  const p50 =
    sorted.length % 2 !== 0
      ? Math.round(sorted[mid] * 10) / 10
      : Math.round(((sorted[mid - 1] + sorted[mid]) / 2) * 10) / 10;
  return { p50, min, max };
}

/** @param {{ p50: number, min: number, max: number } | null} stat, @param {string} [unit] */
function fmtStat(stat, unit = '') {
  if (!stat || (stat.p50 === 0 && stat.min === 0 && stat.max === 0)) {
    return '—';
  }
  return `${stat.p50}${unit} (${stat.min}–${stat.max}${unit})`;
}

/** @param {string} bundleRaw */
function stripUserscriptHeader(bundleRaw) {
  const endTag = '// ==/UserScript==';
  const idx = bundleRaw.indexOf(endTag);
  return idx === -1 ? bundleRaw : bundleRaw.slice(idx + endTag.length).trim();
}

/**
 * Parse proxy string into Playwright launch proxy object.
 * @param {string} proxyUrl
 * @returns {{ server: string, username?: string, password?: string }}
 */
function parseProxy(proxyUrl) {
  try {
    const parsed = new URL(proxyUrl);
    const server = `${parsed.protocol}//${parsed.host}`;
    /** @type {{ server: string, username?: string, password?: string }} */
    const res = { server };
    if (parsed.username) res.username = decodeURIComponent(parsed.username);
    if (parsed.password) res.password = decodeURIComponent(parsed.password);
    return res;
  } catch {
    return { server: proxyUrl };
  }
}

/**
 * Detects if the current page hit a consent gatekeeper or captcha.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<{ isBlocked: boolean, reason?: string }>}
 */
async function checkConsentOrCaptcha(page) {
  let url = '';
  try {
    url = page.url();
  } catch {
    return { isBlocked: true, reason: 'Page unreachable or navigation failed' };
  }

  if (url.includes('/sorry/') || url.includes('recaptcha')) {
    return { isBlocked: true, reason: `Captcha wall detected (${url})` };
  }
  if (url.includes('consent.youtube.com') || url.includes('consent.google.com')) {
    return { isBlocked: true, reason: `Consent page redirect (${url})` };
  }

  try {
    const dialogDetected = await page.evaluate(`(() => {
      const selectors = [
        'ytd-consent-bump-v2-lightbox',
        'ytd-consent-bump-lightbox',
        '#dialog[aria-label*="Before you continue"]',
        'tp-yt-paper-dialog[aria-label*="Before you continue"]',
      ];
      for (const sel of selectors) {
        const el = document.querySelector(sel);
        if (el && el.clientHeight > 0 && el.clientWidth > 0) return true;
      }
      return false;
    })()`);

    if (dialogDetected) {
      return { isBlocked: true, reason: 'In-page consent bump lightbox detected' };
    }
  } catch {
    // Page context evaluation error or navigation in progress
  }

  return { isBlocked: false };
}

/**
 * Attempts to click consent acceptance buttons if present.
 * @param {import('@playwright/test').Page} page
 */
async function tryAcceptConsent(page) {
  try {
    const acceptBtn = page
      .locator(
        'button[aria-label*="Accept"], button:has-text("Accept all"), button:has-text("I agree"), form[action*="consent"] button'
      )
      .first();
    if (await acceptBtn.isVisible({ timeout: 1000 })) {
      await acceptBtn.click();
      await page.waitForTimeout(1000);
      return true;
    }
  } catch {
    // Best-effort consent button click
  }
  return false;
}

/**
 * Executes a single benchmark page load and metric extraction run.
 * @param {{
 *   browser: import('@playwright/test').Browser,
 *   pageTarget: { name: string, url: string },
 *   config: string,
 *   cleanBundleCode: string,
 *   probeScript: string,
 *   settleMs: number,
 * }} params
 * @returns {Promise<{ success: boolean, reason?: string, metrics?: { syncMs: number, lcp: number, longTaskCount: number, longTaskDuration: number, heapMb: number } }>}
 */
async function executeSingleRun(params) {
  const context = await params.browser.newContext({
    viewport: { width: 1280, height: 720 },
    locale: 'en-US',
  });

  try {
    // Pre-populate consent cookies to prevent consent bump
    await context.addCookies(CONSENT_COOKIES);

    // 1. Install GM_* shims and telemetry probes
    await context.addInitScript(params.probeScript);

    // 2. Inject bundle if not clean baseline
    if (params.config !== 'no-script') {
      await context.addInitScript(
        `window.__benchmarkBundleCode__ = ${JSON.stringify(params.cleanBundleCode)};\n${INJECT_BUNDLE_SCRIPT}`
      );
    }

    const page = await context.newPage();

    await page.goto(params.pageTarget.url, {
      waitUntil: 'domcontentloaded',
      timeout: 30000,
    });

    // Check consent / captcha right after DOMContentLoaded
    const preCheck = await checkConsentOrCaptcha(page);
    if (preCheck.isBlocked) {
      await tryAcceptConsent(page);
      return { success: false, reason: preCheck.reason };
    }

    // Allow page to settle
    await page.waitForTimeout(params.settleMs);

    // Check again after settle
    const postCheck = await checkConsentOrCaptcha(page);
    if (postCheck.isBlocked) {
      await tryAcceptConsent(page);
      return { success: false, reason: postCheck.reason };
    }

    /** @type {{ syncMs: number, lcp: number, longTaskCount: number, longTaskDuration: number, heapMb: number }} */
    const metrics = await page.evaluate(EXTRACT_METRICS_SCRIPT);

    return { success: true, metrics };
  } catch (err) {
    return { success: false, reason: /** @type {any} */ (err).message || 'Execution error' };
  } finally {
    await context.close();
  }
}

/**
 * Run live YouTube performance benchmark against real youtube.com.
 * @param {{ browsers: string[], runs: number, settleMs: number, outPath: string, proxy?: string, watchUrl: string, homeUrl: string }} options
 */
async function runLiveBenchmark(options) {
  console.log('\n===============================================================');
  console.log('       YouTube+ Live Browser Performance Benchmark (U.5)       ');
  console.log('===============================================================');
  console.log(`Runs per combination : ${options.runs} (+ 1 warmup run per config)`);
  console.log(`Browsers             : ${options.browsers.join(', ')}`);
  console.log(`Pages                : Home (${options.homeUrl}), Watch (${options.watchUrl})`);
  console.log(`Configs              : no-script, default`);
  console.log(`Proxy                : ${options.proxy || 'None (direct connection)'}`);
  console.log(`Output report        : ${options.outPath}`);
  console.log('===============================================================\n');

  if (!options.proxy) {
    console.warn(
      'Внимание: запуск без --proxy. Сеть может быть медленной/ограниченной (доступ к youtube.com).'
    );
  }

  if (!fs.existsSync(BUNDLE_PATH)) {
    throw new Error(`Bundle file not found at ${BUNDLE_PATH}. Run 'npm run build:release' first.`);
  }
  const rawBundle = fs.readFileSync(BUNDLE_PATH, 'utf8');
  const cleanBundleCode = stripUserscriptHeader(rawBundle);
  const probeScript = createLiveProbeScript(SCRIPT_VERSION);

  const pages = [
    { name: 'Home', url: options.homeUrl },
    { name: 'Watch', url: options.watchUrl },
  ];

  const configs = ['no-script', 'default'];

  /** @type {Array<{ browser: string, page: string, config: string, syncMs: any, lcp: any, ltCount: any, ltDuration: any, heapMb: any }>} */
  const summaryRows = [];

  /** @type {Array<{ browser: string, page: string, config: string, run: number, reason: string }>} */
  const discardedRuns = [];

  for (const browserType of options.browsers) {
    const launcher = browserType === 'firefox' ? firefox : chromium;
    console.log(`\n>>> Launching ${browserType.toUpperCase()} browser...`);

    /** @type {import('@playwright/test').LaunchOptions} */
    const launchOptions = {
      headless: true,
    };
    if (options.proxy) {
      launchOptions.proxy = parseProxy(options.proxy);
    }

    let browser;
    try {
      browser = await launcher.launch(launchOptions);
    } catch (launchErr) {
      console.warn(
        `[Live Benchmark] Could not launch ${browserType}: ${/** @type {any} */ (launchErr).message}`
      );
      continue;
    }

    try {
      for (const pageTarget of pages) {
        for (const config of configs) {
          console.log(`\n[${browserType}] Benchmarking ${pageTarget.name} | Config: ${config}`);

          // 1. Warmup run per configuration (not included in statistics)
          process.stdout.write('  [Warmup]... ');
          const warmupRes = await executeSingleRun({
            browser,
            pageTarget,
            config,
            cleanBundleCode,
            probeScript,
            settleMs: options.settleMs,
          });
          if (warmupRes.success && warmupRes.metrics) {
            console.log(
              `done (sync: ${warmupRes.metrics.syncMs}ms, LCP: ${warmupRes.metrics.lcp}ms) [omitted from stats]`
            );
          } else {
            console.log(`skipped (${warmupRes.reason || 'unsuccessful'}) [omitted from stats]`);
          }

          // 2. Measured runs
          const syncSamples = [];
          const lcpSamples = [];
          const ltCountSamples = [];
          const ltDurationSamples = [];
          const heapSamples = [];

          for (let run = 1; run <= options.runs; run++) {
            process.stdout.write(`  Run ${run}/${options.runs}... `);

            const res = await executeSingleRun({
              browser,
              pageTarget,
              config,
              cleanBundleCode,
              probeScript,
              settleMs: options.settleMs,
            });

            if (!res.success || !res.metrics) {
              const reason = res.reason || 'Navigation or check failed';
              console.log(`SKIPPED: ${reason}`);
              discardedRuns.push({
                browser: browserType,
                page: pageTarget.name,
                config,
                run,
                reason,
              });
              continue;
            }

            const metrics = res.metrics;
            syncSamples.push(metrics.syncMs);
            lcpSamples.push(metrics.lcp);
            ltCountSamples.push(metrics.longTaskCount);
            ltDurationSamples.push(metrics.longTaskDuration);
            if (metrics.heapMb > 0) heapSamples.push(metrics.heapMb);

            console.log(
              `sync: ${metrics.syncMs}ms | LCP: ${metrics.lcp}ms | LongTasks: ${metrics.longTaskCount} (${metrics.longTaskDuration}ms) | Heap: ${metrics.heapMb}MB`
            );
          }

          const syncStat = calcStats(syncSamples);
          const lcpStat = calcStats(lcpSamples);
          const ltCountStat = calcStats(ltCountSamples);
          const ltDurStat = calcStats(ltDurationSamples);
          const heapStat = calcStats(heapSamples);

          summaryRows.push({
            browser: browserType,
            page: pageTarget.name,
            config,
            syncMs: config === 'no-script' ? null : syncStat,
            lcp: lcpStat,
            ltCount: ltCountStat,
            ltDuration: ltDurStat,
            heapMb: heapSamples.length ? heapStat : null,
          });
        }
      }
    } finally {
      await browser.close();
    }
  }

  // Format and save markdown report
  const now = new Date();
  const dateStr = now.toISOString().slice(0, 10);
  const timeStr = now.toISOString().slice(11, 19) + ' UTC';

  let md = `# YouTube+ Live Performance Benchmark Report\n\n`;
  md += `**Date**: ${dateStr} ${timeStr}  \n`;
  md += `**Bundle**: \`${path.basename(BUNDLE_PATH)}\`  \n`;
  md += `**Version**: \`${SCRIPT_VERSION}\`  \n`;
  md += `**Proxy**: ${options.proxy ? `\`${options.proxy}\`` : 'None (прямое подключение)'}  \n`;
  md += `**Runs per configuration**: ${options.runs} (+ 1 прогревочный прогон на конфигурацию)  \n`;
  md += `**Settle window**: ${options.settleMs} ms  \n`;
  md += `**Methodology note**: бандл вставлен через addInitScript, без менеджера скриптов — стоимость Tampermonkey/Violentmonkey не учтена.  \n\n`;

  md += `### Summary Results Table (p50 and min–max)\n\n`;
  md += `| Browser | Page | Configuration | Sync Startup (ms) | LCP (ms) | Long Tasks (count / ms) | Heap (MB) |\n`;
  md += `| :--- | :--- | :--- | :--- | :--- | :--- | :--- |\n`;

  for (const row of summaryRows) {
    const syncStr = row.syncMs ? fmtStat(row.syncMs, 'ms') : '—';
    const lcpStr = fmtStat(row.lcp, 'ms');
    const ltStr = `${row.ltCount.p50} (${row.ltCount.min}–${row.ltCount.max}) / ${row.ltDuration.p50}ms (${row.ltDuration.min}–${row.ltDuration.max}ms)`;
    const heapStr = row.heapMb ? fmtStat(row.heapMb, 'MB') : '—';
    md += `| ${row.browser} | ${row.page} | ${row.config} | ${syncStr} | ${lcpStr} | ${ltStr} | ${heapStr} |\n`;
  }

  md += `\n### Discarded Runs (Consent / Captcha / Errors)\n`;
  if (discardedRuns.length > 0) {
    md += `| Browser | Page | Configuration | Run | Reason |\n`;
    md += `| :--- | :--- | :--- | :--- | :--- |\n`;
    for (const d of discardedRuns) {
      md += `| ${d.browser} | ${d.page} | ${d.config} | Run ${d.run} | ${d.reason} |\n`;
    }
    md += `\n*Все отброшенные прогоны исключены из расчёта статистики.*\n`;
  } else {
    md += `None (все прогоны прошли без перенаправлений на согласие или капчу).\n`;
  }

  md += `\n### Metric Definitions\n`;
  md += `- **Sync Startup (ms)**: Synchronous execution time of the userscript bundle upon insertion (0 for no-script baseline).\n`;
  md += `- **LCP (ms)**: Largest Contentful Paint timestamp relative to navigation start.\n`;
  md += `- **Long Tasks**: Number of UI tasks exceeding 50 ms and their cumulative blocking duration.\n`;
  md += `- **Heap (MB)**: \`performance.memory.usedJSHeapSize\` measured after the settle window (Chrome only).\n`;

  const outDir = path.dirname(options.outPath);
  if (!fs.existsSync(outDir)) {
    fs.mkdirSync(outDir, { recursive: true });
  }
  fs.writeFileSync(options.outPath, md, 'utf8');

  console.log('\n===============================================================');
  console.log(`Benchmark completed successfully!`);
  console.log(`Markdown report saved to: ${options.outPath}`);
  console.log('===============================================================\n');
  console.log(md);
}

async function main() {
  const argv = process.argv.slice(2);
  const isLive = argv.includes('--live') || argv.includes('--youtube');

  if (isLive) {
    const runsIdx = argv.indexOf('--runs');
    const runs = runsIdx !== -1 && argv[runsIdx + 1] ? Number(argv[runsIdx + 1]) : 5;

    const browserIdx = argv.indexOf('--browser');
    const browserArg = browserIdx !== -1 && argv[browserIdx + 1] ? argv[browserIdx + 1] : 'both';
    const browsers =
      browserArg === 'chromium'
        ? ['chromium']
        : browserArg === 'firefox'
          ? ['firefox']
          : ['chromium', 'firefox'];

    const dateStr = new Date().toISOString().slice(0, 10);
    const outIdx = argv.indexOf('--out');
    const outPath =
      outIdx !== -1 && argv[outIdx + 1]
        ? path.resolve(ROOT, argv[outIdx + 1])
        : path.join(ROOT, 'design-runs', 'benchmarks', `${dateStr}.md`);

    const settleIdx = argv.indexOf('--settle');
    const settleMs = settleIdx !== -1 && argv[settleIdx + 1] ? Number(argv[settleIdx + 1]) : 2500;

    let proxy;
    const proxyIdx = argv.indexOf('--proxy');
    if (proxyIdx !== -1 && argv[proxyIdx + 1]) {
      proxy = argv[proxyIdx + 1];
    } else {
      const match = argv.find(a => a.startsWith('--proxy='));
      if (match) proxy = match.slice(8);
    }

    if (!proxy) {
      console.warn(
        'Внимание: запуск без --proxy. Сеть может быть медленной/ограниченной (доступ к youtube.com).'
      );
    }

    await runLiveBenchmark({
      browsers,
      runs,
      settleMs,
      outPath,
      proxy,
      watchUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      homeUrl: 'https://www.youtube.com/',
    });
    return;
  }

  // Fallback to local startup budget
  console.log('[Browser Benchmark] Running local fixture benchmark...');
  const result = await runStartupBudget();
  if (result.report) {
    console.log('\n================ Browser Benchmark Summary ================');
    for (const [config, data] of Object.entries(result.report.configs || {})) {
      console.log(`Config: ${config}`);
      console.log(
        `  Sync Startup (p50): ${data.syncMs.p50}ms (min: ${data.syncMs.min}ms, max: ${data.syncMs.max}ms)`
      );
      console.log(
        `  Boot Duration (p50): ${data.bootMs.p50}ms (min: ${data.bootMs.min}ms, max: ${data.bootMs.max}ms)`
      );
      console.log(
        `  CSS Rules Added: ${data.cssRulesAddedByScript.p50} (range: ${data.cssRulesAddedByScript.min}-${data.cssRulesAddedByScript.max})`
      );
      console.log(
        `  Heap After Settle (p50): ${data.heapAfterSettleMb.p50}MB (min: ${data.heapAfterSettleMb.min}MB, max: ${data.heapAfterSettleMb.max}MB)`
      );
      console.log(`  Observers at Boot: ${JSON.stringify(data.observersAtBoot)}`);
    }
    if (result.report.bundle?.readable) {
      const r = result.report.bundle.readable;
      console.log(
        `\nReadable Bundle: ${r.characters} chars (${r.greasyForkLimitPercent}% GF limit)`
      );
      if (r.target) {
        const sign = r.target.diffChars >= 0 ? '+' : '';
        console.log(
          `Target (<= 1.45MB / 70%): ${sign}${r.target.diffChars} chars (${r.target.percentOfTarget}% of target)`
        );
      }
    }
    console.log('===========================================================\n');
  }
}

if (require.main === module) {
  main().catch(err => {
    console.error('[Browser Benchmark] Error:', err);
    process.exit(1);
  });
}

module.exports = { main, runLiveBenchmark };
