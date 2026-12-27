import { Actor } from 'apify';
import { fetchAndAuditUrl } from './auditor.js';

await Actor.init();

const input = (await Actor.getInput()) || {};
const {
    urls = [],
    checkRobotsAndLlms = true,
    extractContactsAndTech = true,
    maxConcurrency = 5,
    timeoutSecs = 15,
} = input;

const cleanUrls = (Array.isArray(urls) ? urls : [])
    .map((item) => (typeof item === 'string' ? item : item?.url))
    .map((u) => String(u || '').trim())
    .filter(Boolean);

if (cleanUrls.length === 0) {
    console.log('No target URLs provided in input.urls.');
    await Actor.exit();
}

const concurrency = Math.max(1, Math.min(20, Number(maxConcurrency) || 5));
let nextIdx = 0;
let auditedOk = 0;
let failedCount = 0;

async function pushResult(result) {
    const isSuccess = !result.error && result.statusCode >= 200 && result.statusCode < 400;
    if (isSuccess) {
        auditedOk += 1;
        // Charge Pay-Per-Event ONLY on successfully fetched & audited pages (zero-failure trust).
        await Actor.pushData(result, 'page-audited');
    } else {
        failedCount += 1;
        // Failed / unreachable URLs are recorded for visibility and NOT charged.
        await Actor.pushData(result);
    }
}

async function worker() {
    while (nextIdx < cleanUrls.length) {
        const idx = nextIdx++;
        const targetUrl = cleanUrls[idx];
        console.log(`[${idx + 1}/${cleanUrls.length}] Auditing ${targetUrl}`);
        const result = await fetchAndAuditUrl(targetUrl, {
            checkRobotsAndLlms,
            extractContactsAndTech,
            timeoutSecs,
        });
        await pushResult(result);
    }
}

const workers = Array.from({ length: Math.min(concurrency, cleanUrls.length) }, () => worker());
await Promise.all(workers);

console.log(`Completed audit: ${auditedOk} succeeded (charged), ${failedCount} failed (free).`);
await Actor.exit();
