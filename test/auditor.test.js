import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { auditHtml, fetchAndAuditUrl } from '../src/auditor.js';

const BAD_HTML = `
<!DOCTYPE html>
<html>
<head>
  <meta name="viewport" content="width=device-width, initial-scale=1.0, user-scalable=no, maximum-scale=1">
  <link rel="stylesheet" href="https://cdn.shopify.com/s/files/theme.css">
</head>
<body>
  <div id="dup">Hero</div>
  <div id="dup"><h3>Skipped heading</h3></div>
  <img src="banner.png">
  <img src="logo@2x.png" alt="Logo">
  <button class="icon-btn"></button>
  <a href="/go"></a>
  <form>
    <input type="text" name="email" placeholder="Email">
  </form>
  <iframe src="https://player.example.com"></iframe>
  <video autoplay src="bg.mp4"></video>
  <table>
    <tr><td>A</td><td>B</td></tr>
    <tr><td>C</td><td>D</td></tr>
  </table>
  <a tabindex="3" href="/contact">Contact</a>
  <footer>
    <a href="mailto:hello@acme-store.io">hello@acme-store.io</a>
    <img src="icon-foo@bar.png" alt="ignore">
    <p>Questions? support@acme-store.io</p>
  </footer>
</body>
</html>
`;

const GOOD_HTML = `
<!DOCTYPE html>
<html lang="en">
<head>
  <title>Accessible Store</title>
  <meta name="description" content="Fully accessible storefront for modern buyers.">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <link rel="canonical" href="https://good.example.org/">
  <meta property="og:title" content="Accessible Store">
  <meta name="generator" content="Astro v5">
  <script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization","name":"GoodCo"}</script>
</head>
<body>
  <a href="#main-content">Skip to main content</a>
  <main id="main-content">
    <h1>Welcome to GoodCo</h1>
    <h2>Featured Item</h2>
    <img src="cup.jpg" alt="Slate ceramic coffee mug">
    <label for="q">Search</label>
    <input id="q" type="search">
    <button type="submit">Find</button>
    <iframe title="Product demo video" src="https://video.good.example.org"></iframe>
    <table>
      <thead><tr><th>Plan</th><th>Price</th></tr></thead>
      <tbody><tr><td>Starter</td><td>$0</td></tr></tbody>
    </table>
  </main>
  <footer>
    <a href="/accessibility-statement">Accessibility Statement</a>
    <a href="mailto:team@goodco.dev">Email Us</a>
  </footer>
</body>
</html>
`;

test('detects critical WCAG/EAA/ADA violations, Shopify stack, emails, and blocked AI bots', () => {
    const res = auditHtml({
        url: 'http://acme-store.io/',
        html: BAD_HTML,
        statusCode: 200,
        headers: { server: 'cloudflare' },
        robotsTxt: 'User-agent: GPTBot\nDisallow: /\nUser-agent: ClaudeBot\nDisallow: /\n',
        llmsTxt: null,
        extractContactsAndTech: true,
    });

    const ids = new Set(res.issues.map((i) => i.id));
    for (const expected of [
        'https-security',
        'html-has-lang',
        'document-title',
        'meta-viewport-zoom',
        'image-alt',
        'button-name',
        'link-name',
        'form-label',
        'landmark-main',
        'skip-link',
        'heading-one',
        'iframe-title',
        'duplicate-ids',
        'tabindex-positive',
        'autoplay-media',
        'table-headers',
        'accessibility-statement',
    ]) {
        assert.ok(ids.has(expected), `Expected issue "${expected}" to be detected`);
    }

    assert.equal(res.riskTier, 'Critical');
    assert.ok(res.complianceScore < 50, `Expected score < 50, got ${res.complianceScore}`);
    assert.equal(res.hasAccessibilityStatement, false);
    assert.deepEqual(res.blockedAiBots, ['GPTBot', 'ClaudeBot']);
    assert.equal(res.hasLlmsTxt, false);
    assert.ok(res.techStack.includes('Shopify'));
    assert.ok(res.techStack.includes('Cloudflare'));
    assert.deepEqual(res.contactEmails, ['hello@acme-store.io', 'support@acme-store.io']);
    assert.match(res.agencyPitchSummary, /Critical risk/);
    assert.match(res.agencyPitchSummary, /GPTBot/);
});

test('scores clean accessible page with schema, robots, and llms.txt as Low risk', () => {
    const res = auditHtml({
        url: 'https://good.example.org/',
        html: GOOD_HTML,
        statusCode: 200,
        headers: {},
        robotsTxt: 'User-agent: *\nAllow: /\n',
        llmsTxt: '# GoodCo\n> Accessible products for everyone.\n',
        extractContactsAndTech: true,
    });

    assert.equal(res.totalIssues, 0);
    assert.equal(res.complianceScore, 100);
    assert.equal(res.riskTier, 'Low');
    assert.equal(res.hasAccessibilityStatement, true);
    assert.equal(res.aiReadinessScore, 100);
    assert.deepEqual(res.schemaTypes, ['Organization']);
    assert.deepEqual(res.blockedAiBots, []);
    assert.equal(res.hasLlmsTxt, true);
    assert.ok(res.techStack.includes('Astro'));
    assert.deepEqual(res.contactEmails, ['team@goodco.dev']);
});

test('detects skipped heading hierarchy (h1 -> h3)', () => {
    const res = auditHtml({
        url: 'https://headings.example.org/',
        html: '<html lang="en"><head><title>T</title></head><body><main><h1>Title</h1><h3>Sub</h3></main></body></html>',
    });
    const issue = res.issues.find((i) => i.id === 'heading-order');
    assert.ok(issue, 'Expected heading-order issue');
    assert.equal(issue.count, 1);
    assert.deepEqual(issue.sampleSelectors, ['h1->h3']);
});

test('fetchAndAuditUrl runs end-to-end against local HTTP server including robots.txt & llms.txt', async () => {
    const server = http.createServer((req, res) => {
        if (req.url === '/robots.txt') {
            res.writeHead(200, { 'Content-Type': 'text/plain' });
            res.end('User-agent: *\nAllow: /\n');
        } else if (req.url === '/llms.txt') {
            res.writeHead(200, { 'Content-Type': 'text/plain' });
            res.end('# Local Fixture\nAccessible test page.\n');
        } else if (req.url === '/404') {
            res.writeHead(404, { 'Content-Type': 'text/plain' });
            res.end('Not found');
        } else {
            res.writeHead(200, { 'Content-Type': 'text/html' });
            res.end(GOOD_HTML);
        }
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    try {
        const okRes = await fetchAndAuditUrl(`http://127.0.0.1:${port}/`, { timeoutSecs: 5 });
        assert.equal(okRes.error, null);
        assert.equal(okRes.statusCode, 200);
        assert.equal(okRes.hasRobotsTxt, true);
        assert.equal(okRes.hasLlmsTxt, true);
        assert.equal(okRes.aiReadinessScore, 100);
        // Served over HTTP triggers https-security only
        assert.equal(okRes.totalIssues, 1);
        assert.equal(okRes.issues[0].id, 'https-security');

        const errRes = await fetchAndAuditUrl(`http://127.0.0.1:${port}/404`, { timeoutSecs: 5 });
        assert.equal(errRes.statusCode, 404);
        assert.equal(errRes.error, 'HTTP 404');
    } finally {
        await new Promise((resolve) => server.close(resolve));
    }
});
