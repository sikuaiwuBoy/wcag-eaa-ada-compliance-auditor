import { load } from 'cheerio';

const SEVERITY_WEIGHTS = {
    critical: 12,
    serious: 7,
    moderate: 4,
    minor: 2,
};

const AI_BOTS = ['GPTBot', 'ClaudeBot', 'PerplexityBot', 'OAI-SearchBot'];

const EMAIL_IGNORE_EXT_RE = /\.(png|jpe?g|gif|svg|webp|ico|css|js|woff2?|ttf|eot|pdf|zip|mp4|webm)$/i;
const EMAIL_IGNORE_DOMAINS = [
    'example.com',
    'example.org',
    'sentry.io',
    'wixpress.com',
    'shopify.com',
    'w3.org',
    'schema.org',
    'googleusercontent.com',
    'cloudflare.com',
    'domain.com',
    'email.com',
];

const A11Y_STATEMENT_RE = /accessibility|a11y|barrierefreiheit|accessibilit|accesibilidad|toegankelijkheid|accessibilita|tilgaengelighed|wcag/i;

function normalizeUrl(rawUrl) {
    const trimmed = String(rawUrl || '').trim();
    if (!trimmed) return null;
    try {
        const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
        const parsed = new URL(candidate);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
        return parsed.toString();
    } catch {
        return null;
    }
}

function getSelectorSample($, el) {
    const tag = el.tagName?.toLowerCase() || 'el';
    const id = $(el).attr('id');
    if (id) return `${tag}#${id}`;
    const cls = ($(el).attr('class') || '').trim().split(/\s+/).filter(Boolean).slice(0, 2);
    if (cls.length) return `${tag}.${cls.join('.')}`;
    const name = $(el).attr('name');
    if (name) return `${tag}[name="${name}"]`;
    const src = $(el).attr('src');
    if (src) return `${tag}[src="${src.slice(0, 40)}"]`;
    const href = $(el).attr('href');
    if (href) return `${tag}[href="${href.slice(0, 40)}"]`;
    return tag;
}

function pushIssue(issues, { id, wcagCriterion, severity, count, description, sampleSelectors = [] }) {
    if (count > 0) {
        issues.push({
            id,
            wcagCriterion,
            severity,
            count,
            description,
            sampleSelectors: sampleSelectors.slice(0, 5),
        });
    }
}

function isHiddenOrIgnored($, el) {
    const $el = $(el);
    if ($el.attr('aria-hidden') === 'true') return true;
    const role = ($el.attr('role') || '').toLowerCase();
    if (role === 'presentation' || role === 'none') return true;
    const style = ($el.attr('style') || '').replace(/\s+/g, '').toLowerCase();
    if (style.includes('display:none') || style.includes('visibility:hidden')) return true;
    if ($el.attr('hidden') !== undefined) return true;
    return false;
}

function parseBlockedAiBots(robotsTxt) {
    if (!robotsTxt || typeof robotsTxt !== 'string') return { present: false, blockedBots: [] };
    const lines = robotsTxt.split(/\r?\n/);
    let currentAgents = [];
    const rulesByAgent = new Map();

    for (const raw of lines) {
        const line = raw.split('#')[0].trim();
        if (!line) continue;
        const colonIdx = line.indexOf(':');
        if (colonIdx === -1) continue;
        const field = line.slice(0, colonIdx).trim().toLowerCase();
        const value = line.slice(colonIdx + 1).trim();

        if (field === 'user-agent') {
            if (currentAgents.length && rulesByAgent.has(currentAgents[currentAgents.length - 1])) {
                // Starting a new group
                currentAgents = [value.toLowerCase()];
            } else {
                currentAgents.push(value.toLowerCase());
            }
            for (const a of currentAgents) {
                if (!rulesByAgent.has(a)) rulesByAgent.set(a, []);
            }
        } else if (field === 'disallow' || field === 'allow') {
            for (const a of currentAgents) {
                if (!rulesByAgent.has(a)) rulesByAgent.set(a, []);
                rulesByAgent.get(a).push({ field, value });
            }
        }
    }

    const blockedBots = [];
    for (const bot of AI_BOTS) {
        const key = bot.toLowerCase();
        const rules = rulesByAgent.get(key) || rulesByAgent.get('*') || [];
        const hasDisallowRoot = rules.some((r) => r.field === 'disallow' && r.value === '/');
        const hasAllowRoot = rules.some((r) => r.field === 'allow' && r.value === '/');
        if (hasDisallowRoot && !hasAllowRoot) {
            blockedBots.push(bot);
        }
    }

    return { present: true, blockedBots };
}

function detectTechStack(html, $, headers = {}) {
    const lowerHtml = (html || '').toLowerCase();
    const server = String(headers.server || headers['x-powered-by'] || '').toLowerCase();
    const generator = ($('meta[name="generator"]').attr('content') || '').toLowerCase();
    const stacks = [];

    if (lowerHtml.includes('cdn.shopify.com') || lowerHtml.includes('shopify.theme') || generator.includes('shopify')) {
        stacks.push('Shopify');
    }
    if (lowerHtml.includes('woocommerce') || lowerHtml.includes('wc-block')) {
        stacks.push('WooCommerce');
    }
    if (lowerHtml.includes('/wp-content/') || lowerHtml.includes('/wp-includes/') || generator.includes('wordpress')) {
        stacks.push('WordPress');
    }
    if (lowerHtml.includes('webflow.com') || generator.includes('webflow') || lowerHtml.includes('w-nav')) {
        stacks.push('Webflow');
    }
    if (lowerHtml.includes('static.wixstatic.com') || generator.includes('wix.com')) {
        stacks.push('Wix');
    }
    if (lowerHtml.includes('squarespace.com') || generator.includes('squarespace')) {
        stacks.push('Squarespace');
    }
    if (lowerHtml.includes('mage/cookies') || lowerHtml.includes('magento') || lowerHtml.includes('varien/')) {
        stacks.push('Magento');
    }
    if (lowerHtml.includes('/_next/static') || lowerHtml.includes('__next_data__')) {
        stacks.push('Next.js');
    }
    if (generator.includes('astro') || lowerHtml.includes('astro-island')) {
        stacks.push('Astro');
    }
    if (server.includes('cloudflare') || headers['cf-ray']) {
        stacks.push('Cloudflare');
    }

    return stacks;
}

function extractContactEmails($, html) {
    const candidates = new Set();

    $('a[href^="mailto:"]').each((_, el) => {
        const href = ($(el).attr('href') || '').slice(7).split('?')[0].trim();
        if (href) candidates.add(href.toLowerCase());
    });

    const visibleText = $('body').text() || '';
    const emailRe = /\b[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,10}\b/g;
    for (const match of visibleText.match(emailRe) || []) {
        candidates.add(match.toLowerCase());
    }
    // Check raw HTML lightly only if none found (some footers obfuscate spacing)
    if (candidates.size === 0 && html) {
        for (const match of html.match(emailRe) || []) {
            candidates.add(match.toLowerCase());
        }
    }

    const filtered = [];
    for (const email of candidates) {
        if (EMAIL_IGNORE_EXT_RE.test(email)) continue;
        if (email.length > 80) continue;
        const domain = email.split('@')[1] || '';
        if (!domain || !domain.includes('.')) continue;
        if (EMAIL_IGNORE_DOMAINS.some((d) => domain === d || domain.endsWith(`.${d}`))) continue;
        if (email.startsWith('noreply@') || email.startsWith('no-reply@')) continue;
        if (/\d{10,}/.test(email.split('@')[0])) continue;
        filtered.push(email);
        if (filtered.length >= 5) break;
    }

    return filtered;
}

function extractSchemaTypes($) {
    const types = new Set();
    $('script[type="application/ld+json"]').each((_, el) => {
        const raw = ($(el).html() || '').trim();
        if (!raw) return;
        try {
            const parsed = JSON.parse(raw);
            const walk = (node) => {
                if (!node || typeof node !== 'object') return;
                if (Array.isArray(node)) {
                    node.forEach(walk);
                    return;
                }
                if (node['@type']) {
                    const t = Array.isArray(node['@type']) ? node['@type'] : [node['@type']];
                    t.forEach((v) => {
                        if (typeof v === 'string') types.add(v);
                    });
                }
                if (node['@graph']) walk(node['@graph']);
            };
            walk(parsed);
        } catch {
            // Invalid JSON-LD is ignored safely
        }
    });
    return Array.from(types);
}

function computeComplianceScore(issues) {
    let penalty = 0;
    for (const issue of issues) {
        const base = SEVERITY_WEIGHTS[issue.severity] || 2;
        // First occurrence carries full weight; repeated occurrences add diminishing penalty
        const extra = Math.min(issue.count - 1, 5) * Math.max(1, Math.round(base * 0.25));
        penalty += base + extra;
    }
    return Math.max(0, Math.min(100, 100 - penalty));
}

function getRiskTier(score) {
    if (score < 50) return 'Critical';
    if (score < 70) return 'High';
    if (score < 85) return 'Medium';
    return 'Low';
}

function buildAgencyPitchSummary({ url, complianceScore, riskTier, criticalIssues, seriousIssues, issues, hasAccessibilityStatement, hasLlmsTxt, blockedAiBots, platform }) {
    let hostname = url;
    try {
        hostname = new URL(url).hostname;
    } catch {
        // Keep raw URL
    }
    const topIssues = issues
        .slice()
        .sort((a, b) => (SEVERITY_WEIGHTS[b.severity] || 0) - (SEVERITY_WEIGHTS[a.severity] || 0))
        .slice(0, 3)
        .map((i) => i.id)
        .join(', ');

    const stackText = platform ? ` (${platform})` : '';
    const eaaText = hasAccessibilityStatement ? '' : ' and is missing an Accessibility Statement link (EU EAA requirement)';
    const aiText = blockedAiBots.length
        ? ` Also blocks AI crawlers (${blockedAiBots.join(', ')}) in robots.txt.`
        : !hasLlmsTxt
            ? ' No /llms.txt detected for AI search visibility.'
            : ' AI-crawler readiness looks strong.';

    if (issues.length === 0) {
        return `${hostname}${stackText} scored ${complianceScore}/100 (${riskTier} risk) with zero major automated WCAG/EAA failures.${aiText}`;
    }

    return `${hostname}${stackText} scored ${complianceScore}/100 (${riskTier} risk) with ${criticalIssues} critical and ${seriousIssues} serious WCAG/ADA issues (${topIssues})${eaaText}.${aiText}`;
}

export function auditHtml({
    url,
    html,
    statusCode = 200,
    headers = {},
    robotsTxt = null,
    llmsTxt = null,
    extractContactsAndTech = true,
}) {
    const $ = load(html || '');
    const issues = [];

    // 1. https-security
    if (/^http:\/\//i.test(url)) {
        pushIssue(issues, {
            id: 'https-security',
            wcagCriterion: 'Baseline Security',
            severity: 'serious',
            count: 1,
            description: 'Page is served over unencrypted HTTP instead of HTTPS.',
            sampleSelectors: ['url'],
        });
    }

    // 2. html-has-lang (WCAG 3.1.1 A - Critical)
    const lang = ($('html').attr('lang') || '').trim();
    if (!lang) {
        pushIssue(issues, {
            id: 'html-has-lang',
            wcagCriterion: 'WCAG 3.1.1 (A)',
            severity: 'critical',
            count: 1,
            description: 'Missing or empty lang attribute on <html> element; screen readers cannot select the correct voice.',
            sampleSelectors: ['html'],
        });
    }

    // 3. document-title (WCAG 2.4.2 A - Serious)
    const title = ($('title').first().text() || '').trim();
    if (!title) {
        pushIssue(issues, {
            id: 'document-title',
            wcagCriterion: 'WCAG 2.4.2 (A)',
            severity: 'serious',
            count: 1,
            description: 'Missing or empty <title> element.',
            sampleSelectors: ['head > title'],
        });
    }

    // 4. meta-viewport-zoom (WCAG 1.4.4 AA - Critical)
    const viewport = ($('meta[name="viewport"]').attr('content') || '').toLowerCase().replace(/\s+/g, '');
    if (viewport && (viewport.includes('user-scalable=no') || viewport.includes('user-scalable=0') || /maximum-scale=1(\.0+)?(,|$)/.test(viewport))) {
        pushIssue(issues, {
            id: 'meta-viewport-zoom',
            wcagCriterion: 'WCAG 1.4.4 (AA)',
            severity: 'critical',
            count: 1,
            description: 'Viewport meta tag disables pinch-to-zoom, blocking low-vision users.',
            sampleSelectors: ['meta[name="viewport"]'],
        });
    }

    // 5. image-alt (WCAG 1.1.1 A - Critical)
    const badImgs = [];
    $('img').each((_, el) => {
        if (isHiddenOrIgnored($, el)) return;
        if ($(el).attr('alt') === undefined) {
            badImgs.push(getSelectorSample($, el));
        }
    });
    pushIssue(issues, {
        id: 'image-alt',
        wcagCriterion: 'WCAG 1.1.1 (A)',
        severity: 'critical',
        count: badImgs.length,
        description: 'Images missing alt attribute.',
        sampleSelectors: badImgs,
    });

    // 6. button-name (WCAG 4.1.2 A - Critical)
    const badButtons = [];
    $('button').each((_, el) => {
        if (isHiddenOrIgnored($, el)) return;
        const $el = $(el);
        const text = $el.text().trim();
        const ariaLabel = ($el.attr('aria-label') || '').trim();
        const ariaLabelledBy = ($el.attr('aria-labelledby') || '').trim();
        const titleAttr = ($el.attr('title') || '').trim();
        const imgAlt = ($el.find('img[alt]').first().attr('alt') || '').trim();
        if (!text && !ariaLabel && !ariaLabelledBy && !titleAttr && !imgAlt) {
            badButtons.push(getSelectorSample($, el));
        }
    });
    pushIssue(issues, {
        id: 'button-name',
        wcagCriterion: 'WCAG 4.1.2 (A)',
        severity: 'critical',
        count: badButtons.length,
        description: 'Buttons lack an accessible name (text, aria-label, aria-labelledby, or title).',
        sampleSelectors: badButtons,
    });

    // 7. link-name (WCAG 2.4.4 A - Serious)
    const badLinks = [];
    $('a[href]').each((_, el) => {
        if (isHiddenOrIgnored($, el)) return;
        const $el = $(el);
        const text = $el.text().trim();
        const ariaLabel = ($el.attr('aria-label') || '').trim();
        const ariaLabelledBy = ($el.attr('aria-labelledby') || '').trim();
        const titleAttr = ($el.attr('title') || '').trim();
        const imgAlt = ($el.find('img[alt]').first().attr('alt') || '').trim();
        if (!text && !ariaLabel && !ariaLabelledBy && !titleAttr && !imgAlt) {
            badLinks.push(getSelectorSample($, el));
        }
    });
    pushIssue(issues, {
        id: 'link-name',
        wcagCriterion: 'WCAG 2.4.4 (A)',
        severity: 'serious',
        count: badLinks.length,
        description: 'Links lack discernible accessible text.',
        sampleSelectors: badLinks,
    });

    // 8. form-label (WCAG 1.3.1 / 3.3.2 A - Critical)
    const labelForIds = new Set();
    $('label[for]').each((_, el) => {
        const fid = ($(el).attr('for') || '').trim();
        if (fid) labelForIds.add(fid);
    });
    const badInputs = [];
    $('input, select, textarea').each((_, el) => {
        if (isHiddenOrIgnored($, el)) return;
        const tag = el.tagName?.toLowerCase();
        const type = ($(el).attr('type') || '').toLowerCase();
        if (tag === 'input' && ['hidden', 'submit', 'button', 'image', 'reset'].includes(type)) return;
        const $el = $(el);
        const id = ($el.attr('id') || '').trim();
        const hasFor = id && labelForIds.has(id);
        const hasWrappingLabel = $el.closest('label').length > 0;
        const hasAria = Boolean(($el.attr('aria-label') || '').trim() || ($el.attr('aria-labelledby') || '').trim() || ($el.attr('title') || '').trim());
        if (!hasFor && !hasWrappingLabel && !hasAria) {
            badInputs.push(getSelectorSample($, el));
        }
    });
    pushIssue(issues, {
        id: 'form-label',
        wcagCriterion: 'WCAG 1.3.1 / 3.3.2 (A)',
        severity: 'critical',
        count: badInputs.length,
        description: 'Form controls missing associated <label> or accessible ARIA label.',
        sampleSelectors: badInputs,
    });

    // 9. landmark-main (WCAG 1.3.1 / 2.4.1 AA - Moderate)
    if ($('main, [role="main"]').length === 0) {
        pushIssue(issues, {
            id: 'landmark-main',
            wcagCriterion: 'WCAG 1.3.1 / 2.4.1 (AA)',
            severity: 'moderate',
            count: 1,
            description: 'Missing <main> or role="main" landmark region.',
            sampleSelectors: ['body'],
        });
    }

    // 10. skip-link (WCAG 2.4.1 A - Moderate)
    const hasSkipLink = $('a[href^="#"]').slice(0, 6).toArray().some((el) => {
        const txt = $(el).text().toLowerCase();
        const href = ($(el).attr('href') || '').toLowerCase();
        return txt.includes('skip') || href.includes('main') || href.includes('content');
    });
    if (!hasSkipLink) {
        pushIssue(issues, {
            id: 'skip-link',
            wcagCriterion: 'WCAG 2.4.1 (A)',
            severity: 'moderate',
            count: 1,
            description: 'No "Skip to main content" link detected near the top of the document.',
            sampleSelectors: ['body'],
        });
    }

    // 11. heading-one (WCAG 1.3.1 / 2.4.6 AA - Moderate)
    const h1Count = $('h1').length;
    if (h1Count === 0) {
        pushIssue(issues, {
            id: 'heading-one',
            wcagCriterion: 'WCAG 1.3.1 / 2.4.6 (AA)',
            severity: 'moderate',
            count: 1,
            description: 'Page is missing a primary <h1> heading.',
            sampleSelectors: ['body'],
        });
    } else if (h1Count > 1) {
        pushIssue(issues, {
            id: 'heading-one',
            wcagCriterion: 'WCAG 1.3.1 / 2.4.6 (AA)',
            severity: 'minor',
            count: h1Count - 1,
            description: `Multiple <h1> headings found (${h1Count}); recommend a single primary <h1>.`,
            sampleSelectors: $('h1').toArray().slice(0, 5).map((el) => getSelectorSample($, el)),
        });
    }

    // 12. heading-order (WCAG 1.3.1 AA - Moderate)
    let prevLevel = 0;
    const skippedHeadings = [];
    $('h1, h2, h3, h4, h5, h6').each((_, el) => {
        if (isHiddenOrIgnored($, el)) return;
        const level = Number(el.tagName[1]);
        if (prevLevel > 0 && level > prevLevel + 1) {
            skippedHeadings.push(`h${prevLevel}->h${level}`);
        }
        prevLevel = level;
    });
    pushIssue(issues, {
        id: 'heading-order',
        wcagCriterion: 'WCAG 1.3.1 (AA)',
        severity: 'moderate',
        count: skippedHeadings.length,
        description: 'Heading levels skip sequentially (breaks screen-reader document outline).',
        sampleSelectors: skippedHeadings,
    });

    // 13. iframe-title (WCAG 4.1.2 A - Serious)
    const badIframes = [];
    $('iframe').each((_, el) => {
        if (isHiddenOrIgnored($, el)) return;
        const t = ($(el).attr('title') || '').trim();
        if (!t) badIframes.push(getSelectorSample($, el));
    });
    pushIssue(issues, {
        id: 'iframe-title',
        wcagCriterion: 'WCAG 4.1.2 (A)',
        severity: 'serious',
        count: badIframes.length,
        description: '<iframe> elements missing descriptive title attribute.',
        sampleSelectors: badIframes,
    });

    // 14. duplicate-ids (WCAG 4.1.1 A - Serious)
    const idCounts = new Map();
    $('[id]').each((_, el) => {
        const id = ($(el).attr('id') || '').trim();
        if (!id) return;
        idCounts.set(id, (idCounts.get(id) || 0) + 1);
    });
    const dupIds = Array.from(idCounts.entries()).filter(([, c]) => c > 1).map(([id]) => `#${id}`);
    pushIssue(issues, {
        id: 'duplicate-ids',
        wcagCriterion: 'WCAG 4.1.1 (A)',
        severity: 'serious',
        count: dupIds.length,
        description: 'Duplicate id attributes found in DOM; breaks label and ARIA references.',
        sampleSelectors: dupIds,
    });

    // 15. tabindex-positive (WCAG 2.4.3 A - Moderate)
    const posTab = [];
    $('[tabindex]').each((_, el) => {
        const val = Number($(el).attr('tabindex'));
        if (Number.isFinite(val) && val > 0) posTab.push(getSelectorSample($, el));
    });
    pushIssue(issues, {
        id: 'tabindex-positive',
        wcagCriterion: 'WCAG 2.4.3 (A)',
        severity: 'moderate',
        count: posTab.length,
        description: 'Positive tabindex (> 0) disrupts natural keyboard navigation order.',
        sampleSelectors: posTab,
    });

    // 16. autoplay-media (WCAG 1.4.2 A - Serious)
    const badMedia = [];
    $('video[autoplay], audio[autoplay]').each((_, el) => {
        if ($(el).attr('muted') === undefined) {
            badMedia.push(getSelectorSample($, el));
        }
    });
    pushIssue(issues, {
        id: 'autoplay-media',
        wcagCriterion: 'WCAG 1.4.2 (A)',
        severity: 'serious',
        count: badMedia.length,
        description: 'Media autoplays without muted attribute.',
        sampleSelectors: badMedia,
    });

    // 17. table-headers (WCAG 1.3.1 A - Moderate)
    const badTables = [];
    $('table').each((_, el) => {
        if (isHiddenOrIgnored($, el)) return;
        const rows = $(el).find('tr').length;
        const ths = $(el).find('th').length;
        if (rows >= 2 && ths === 0) {
            badTables.push(getSelectorSample($, el));
        }
    });
    pushIssue(issues, {
        id: 'table-headers',
        wcagCriterion: 'WCAG 1.3.1 (A)',
        severity: 'moderate',
        count: badTables.length,
        description: 'Multi-row data table is missing <th> header cells.',
        sampleSelectors: badTables,
    });

    // 18. accessibility-statement (EU EAA 2025/2026 - Moderate)
    let hasAccessibilityStatement = false;
    $('a[href]').each((_, el) => {
        const href = ($(el).attr('href') || '');
        const text = ($(el).text() || '');
        if (A11Y_STATEMENT_RE.test(href) || A11Y_STATEMENT_RE.test(text)) {
            hasAccessibilityStatement = true;
        }
    });
    if (!hasAccessibilityStatement) {
        pushIssue(issues, {
            id: 'accessibility-statement',
            wcagCriterion: 'EU EAA (EN 301 549)',
            severity: 'moderate',
            count: 1,
            description: 'No Accessibility Statement link detected (required for EU EAA covered services).',
            sampleSelectors: ['footer'],
        });
    }

    // Score WCAG/EAA/ADA compliance
    const complianceScore = computeComplianceScore(issues);
    const riskTier = getRiskTier(complianceScore);
    const criticalIssues = issues.filter((i) => i.severity === 'critical').length;
    const seriousIssues = issues.filter((i) => i.severity === 'serious').length;
    const moderateIssues = issues.filter((i) => i.severity === 'moderate').length;
    const minorIssues = issues.filter((i) => i.severity === 'minor').length;

    // AI-Readiness & SEO Signals
    const metaDescription = ($('meta[name="description"]').attr('content') || '').trim();
    const canonicalUrl = ($('link[rel="canonical"]').attr('href') || '').trim();
    const hasOpenGraph = Boolean($('meta[property="og:title"]').attr('content'));
    const schemaTypes = extractSchemaTypes($);
    const robotsAnalysis = parseBlockedAiBots(robotsTxt);
    const hasLlmsTxt = Boolean(llmsTxt && llmsTxt.trim().length >= 10);

    let aiReadinessScore = 0;
    if (title) aiReadinessScore += 10;
    if (metaDescription) aiReadinessScore += 15;
    if (canonicalUrl) aiReadinessScore += 10;
    if (hasOpenGraph) aiReadinessScore += 10;
    if (schemaTypes.length > 0) aiReadinessScore += 20;
    if (robotsAnalysis.present && robotsAnalysis.blockedBots.length === 0) aiReadinessScore += 15;
    else if (!robotsAnalysis.present) aiReadinessScore += 5;
    if (hasLlmsTxt) aiReadinessScore += 20;
    aiReadinessScore = Math.max(0, Math.min(100, aiReadinessScore));

    // Tech stack & public contact emails
    const techStack = extractContactsAndTech ? detectTechStack(html, $, headers) : [];
    const contactEmails = extractContactsAndTech ? extractContactEmails($, html) : [];
    const platform = techStack.length ? techStack.join(', ') : '';

    const agencyPitchSummary = buildAgencyPitchSummary({
        url,
        complianceScore,
        riskTier,
        criticalIssues,
        seriousIssues,
        issues,
        hasAccessibilityStatement,
        hasLlmsTxt,
        blockedAiBots: robotsAnalysis.blockedBots,
        platform,
    });

    return {
        url,
        statusCode,
        complianceScore,
        riskTier,
        totalIssues: issues.length,
        criticalIssues,
        seriousIssues,
        moderateIssues,
        minorIssues,
        hasAccessibilityStatement,
        aiReadinessScore,
        hasMetaDescription: Boolean(metaDescription),
        hasCanonical: Boolean(canonicalUrl),
        hasOpenGraph,
        schemaTypes,
        hasRobotsTxt: robotsAnalysis.present,
        blockedAiBots: robotsAnalysis.blockedBots,
        hasLlmsTxt,
        platform,
        techStack,
        contactEmails,
        agencyPitchSummary,
        issues,
        auditedAt: new Date().toISOString(),
        error: null,
    };
}

async function fetchTextWithTimeout(url, timeoutMs, accept = 'text/html,application/xhtml+xml,*/*') {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const res = await fetch(url, {
            method: 'GET',
            redirect: 'follow',
            signal: controller.signal,
            headers: {
                'User-Agent': 'Mozilla/5.0 (compatible; PackCropComplianceBot/1.0; +https://packcrop.com/)',
                Accept: accept,
            },
        });
        const text = await res.text();
        const headers = {};
        res.headers.forEach((v, k) => {
            headers[k.toLowerCase()] = v;
        });
        return { ok: res.ok, status: res.status, url: res.url || url, headers, text };
    } finally {
        clearTimeout(timer);
    }
}

export async function fetchAndAuditUrl(rawUrl, options = {}) {
    const {
        checkRobotsAndLlms = true,
        extractContactsAndTech = true,
        timeoutSecs = 15,
    } = options;

    const normalized = normalizeUrl(rawUrl);
    if (!normalized) {
        return {
            url: String(rawUrl || ''),
            statusCode: 0,
            error: 'Invalid URL',
            auditedAt: new Date().toISOString(),
        };
    }

    const timeoutMs = Math.max(5, Math.min(60, Number(timeoutSecs) || 15)) * 1000;
    try {
        const pageRes = await fetchTextWithTimeout(normalized, timeoutMs);
        if (pageRes.status >= 400) {
            return {
                url: normalized,
                statusCode: pageRes.status,
                error: `HTTP ${pageRes.status}`,
                auditedAt: new Date().toISOString(),
            };
        }

        let robotsTxt = null;
        let llmsTxt = null;
        if (checkRobotsAndLlms) {
            const origin = new URL(pageRes.url).origin;
            const [robotsRes, llmsRes] = await Promise.allSettled([
                fetchTextWithTimeout(`${origin}/robots.txt`, Math.min(timeoutMs, 8000), 'text/plain,*/*'),
                fetchTextWithTimeout(`${origin}/llms.txt`, Math.min(timeoutMs, 8000), 'text/plain,*/*'),
            ]);
            if (robotsRes.status === 'fulfilled' && robotsRes.value.status === 200) {
                const ct = robotsRes.value.headers['content-type'] || '';
                if (!ct.includes('text/html')) robotsTxt = robotsRes.value.text;
            }
            if (llmsRes.status === 'fulfilled' && llmsRes.value.status === 200) {
                const ct = llmsRes.value.headers['content-type'] || '';
                if (!ct.includes('text/html')) llmsTxt = llmsRes.value.text;
            }
        }

        return auditHtml({
            url: pageRes.url,
            html: pageRes.text,
            statusCode: pageRes.status,
            headers: pageRes.headers,
            robotsTxt,
            llmsTxt,
            extractContactsAndTech,
        });
    } catch (err) {
        return {
            url: normalized,
            statusCode: 0,
            error: err?.name === 'AbortError' ? `Timeout after ${timeoutSecs}s` : String(err?.message || err),
            auditedAt: new Date().toISOString(),
        };
    }
}
