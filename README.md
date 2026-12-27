# WCAG 2.2 / EU EAA / ADA & AI-Readiness Bulk Website Compliance Auditor

Audit dozens or thousands of websites in parallel for **WCAG 2.2 AA accessibility issues**, **EU European Accessibility Act (EAA) readiness**, **US ADA lawsuit-risk signals**, **AI-crawler visibility (`robots.txt` & `llms.txt`)**, **CMS/e-commerce tech stack**, and **public contact emails** — with **zero headless-browser overhead** and an **agency-ready outreach pitch summary** on every row.

Built for **web/SEO/accessibility agencies**, **Clay & n8n lead-enrichment pipelines**, and **AI agents via MCP Server**.

---

## Key Features

- **18 Concrete WCAG 2.1/2.2 AA, EU EAA & US ADA Checks**:
  - `html-has-lang` (3.1.1 A), `document-title` (2.4.2 A), `meta-viewport-zoom` (1.4.4 AA pinch-to-zoom blocking)
  - `image-alt` (1.1.1 A), `button-name` (4.1.2 A), `link-name` (2.4.4 A), `form-label` (1.3.1 / 3.3.2 A)
  - `landmark-main` (1.3.1 / 2.4.1 AA), `skip-link` (2.4.1 A), `heading-one` & `heading-order` (1.3.1 AA)
  - `iframe-title` (4.1.2 A), `duplicate-ids` (4.1.1 A), `tabindex-positive` (2.4.3 A), `autoplay-media` (1.4.2 A), `table-headers` (1.3.1 A)
  - `accessibility-statement` (EU EAA / EN 301 549 link detection) & `https-security`
- **AI-Crawler & GEO Readiness Score (`0–100`)**:
  - Parses `/robots.txt` to detect whether `GPTBot`, `ClaudeBot`, `PerplexityBot`, or `OAI-SearchBot` are blocked.
  - Checks `/llms.txt`, JSON-LD structured data (`@type`), canonical tag, meta description, and OpenGraph metadata.
- **B2B Lead Enrichment (Clay / n8n Ready)**:
  - Detects **Shopify, WooCommerce, WordPress, Webflow, Wix, Squarespace, Magento, Next.js, Astro, and Cloudflare**.
  - Extracts up to 5 clean public business contact emails (`mailto:` & body text, filtering image filenames and system addresses).
  - Generates a concise 2-sentence `agencyPitchSummary` ready to drop into outbound sequences.
- **Ultra-Fast & Pure HTTP + Cheerio**:
  - No Chromium/Playwright boot cost or proxy bloat. Runs cleanly in 256 MB RAM.

---

## Transparent Pay-Per-Event Pricing

- **`$0.01` per successfully audited page** (`page-audited` event).
- **Zero charge for failed, timed-out, or HTTP 4xx/5xx URLs.**

---

## Example Input

```json
{
  "urls": [
    "https://example-shop.com/",
    "https://another-agency-prospect.com/"
  ],
  "checkRobotsAndLlms": true,
  "extractContactsAndTech": true,
  "maxConcurrency": 5,
  "timeoutSecs": 15
}
```

## Example Output

```json
{
  "url": "https://example-shop.com/",
  "statusCode": 200,
  "complianceScore": 44,
  "riskTier": "Critical",
  "totalIssues": 8,
  "criticalIssues": 4,
  "seriousIssues": 2,
  "moderateIssues": 2,
  "minorIssues": 0,
  "hasAccessibilityStatement": false,
  "aiReadinessScore": 45,
  "hasMetaDescription": true,
  "hasCanonical": true,
  "hasOpenGraph": true,
  "schemaTypes": ["Product"],
  "hasRobotsTxt": true,
  "blockedAiBots": ["GPTBot", "ClaudeBot"],
  "hasLlmsTxt": false,
  "platform": "Shopify, Cloudflare",
  "techStack": ["Shopify", "Cloudflare"],
  "contactEmails": ["hello@example-shop.com"],
  "agencyPitchSummary": "example-shop.com (Shopify, Cloudflare) scored 44/100 (Critical risk) with 4 critical and 2 serious WCAG/ADA issues (html-has-lang, image-alt, button-name) and is missing an Accessibility Statement link (EU EAA requirement). Also blocks AI crawlers (GPTBot, ClaudeBot) in robots.txt.",
  "issues": [
    {
      "id": "html-has-lang",
      "wcagCriterion": "WCAG 3.1.1 (A)",
      "severity": "critical",
      "count": 1,
      "description": "Missing or empty lang attribute on <html> element; screen readers cannot select the correct voice.",
      "sampleSelectors": ["html"]
    }
  ],
  "error": null
}
```

## MCP / AI Agent & Automation Compatibility

This Actor accepts a flat JSON input (`urls`) and outputs flat, typed JSON objects suitable for direct use with:
- **Apify MCP Server** (Claude, Cursor, ChatGPT agents)
- **Clay** HTTP API enrichment
- **n8n / Make / Zapier** official Apify integrations

*Disclaimer: Automated static HTML checks identify common WCAG 2.2 AA, EU EAA, and US ADA indicators quickly at scale, but do not replace manual screen-reader testing or legal compliance advice.*
