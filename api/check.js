'use strict';
const dns = require('dns').promises;
const net = require('net');

const MAX_BYTES = 1500000;
const TIMEOUT_MS = 10000;

function isPrivateIp(ip) {
  if (!ip) return true;
  ip = String(ip).toLowerCase();
  if (ip === '::1' || ip.startsWith('fe80:') || ip.startsWith('fc') || ip.startsWith('fd')) return true;
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  if (net.isIPv4(ip)) {
    const p = ip.split('.').map(Number);
    if (p[0] === 10 || p[0] === 127 || p[0] === 0) return true;
    if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return true;
    if (p[0] === 192 && p[1] === 168) return true;
    if (p[0] === 169 && p[1] === 254) return true;
    if (p[0] === 100 && p[1] >= 64 && p[1] <= 127) return true;
    if (p[0] >= 224) return true;
    if (p[0] === 192 && p[1] === 0) return true;
    if (p[0] === 198 && (p[1] === 18 || p[1] === 19)) return true;
  }
  return false;
}

async function validateUrl(raw) {
  let u;
  try { u = new URL(String(raw || '').trim()); } catch { throw new Error('Enter a valid URL, for example https://example.com'); }
  if (!['http:', 'https:'].includes(u.protocol)) throw new Error('Only http and https URLs can be checked.');
  const host = u.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new Error('Local and private addresses cannot be checked.');
  }
  if (net.isIP(host)) {
    if (isPrivateIp(host)) throw new Error('Private or reserved IP addresses cannot be checked.');
  } else {
    let records;
    try { records = await dns.lookup(host, { all: true }); }
    catch { throw new Error('That domain could not be resolved. Check the URL and try again.'); }
    if (!records.length || records.some(r => isPrivateIp(r.address))) {
      throw new Error('That address resolves to a private or reserved network and cannot be checked.');
    }
  }
  u.username = ''; u.password = '';
  return u;
}

async function fetchPage(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      signal: ctrl.signal,
      headers: { 'user-agent': 'Uzair-Upastra-Team-QA-Checker/1.0 (+delivery quality check)', 'accept': 'text/html,application/xhtml+xml' }
    });
    // Re-validate redirect target host roughly
    try { await validateUrl(res.url || url); } catch (e) { throw new Error('The page redirected to an address that cannot be checked.'); }
    const reader = res.body && res.body.getReader ? res.body.getReader() : null;
    let text = '';
    if (reader) {
      const dec = new TextDecoder();
      let total = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.length;
        if (total > MAX_BYTES) { try { await reader.cancel(); } catch {} break; }
        text += dec.decode(value, { stream: true });
      }
      text += dec.decode();
    } else {
      text = (await res.text()).slice(0, MAX_BYTES);
    }
    return { status: res.status, finalUrl: res.url || url, html: text, contentType: res.headers.get('content-type') || '' };
  } finally { clearTimeout(timer); }
}

function stripTags(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/&#39;|&apos;/gi, "'").replace(/&quot;/gi, '"')
    .replace(/\s+/g, ' ').trim();
}
function attr(tag, name) {
  const m = tag.match(new RegExp(name + '\\s*=\\s*["\']([^"\']*)["\']', 'i')) || tag.match(new RegExp(name + '\\s*=\\s*([^\\s>]+)', 'i'));
  return m ? m[1] : '';
}
function snippet(text, idx, len) {
  const s = Math.max(0, idx - 45);
  return text.slice(s, idx + (len || 40) + 45).trim();
}

function analyzePage(html, pageUrl, statusCode) {
  const findings = [];
  const add = (status, category, title, detail, location) => findings.push({ status, category, title, detail, page: pageUrl, location: location || '' });
  const text = stripTags(html);
  const lower = text.toLowerCase();
  const isHome = (() => { try { const p = new URL(pageUrl).pathname; return p === '/' || p === ''; } catch { return true; } })();

  if (statusCode >= 400) {
    add('NOT DONE', 'Pages & Links', 'Page returns ' + statusCode, 'This page is broken for visitors. Fix the page or remove links to it.', pageUrl);
    return { findings, text, title: '' };
  }
  if (statusCode >= 300) add('PARTIAL', 'Pages & Links', 'Page redirects (' + statusCode + ')', 'Check the redirect goes to the correct final page.', pageUrl);

  // Dummy / placeholder
  const dummy = [
    [/lorem ipsum|dolor sit amet|consectetur adipiscing/i, 'Latin placeholder text'],
    [/mail@comp\.com|your@|email@example|info@example/i, 'Placeholder email address'],
    [/your address|123 main street|street address here/i, 'Placeholder address'],
    [/\bemial\b/i, 'Misspelled placeholder label "Emial"'],
    [/123[-.\s]?456[-.\s]?7890|000[-.\s]?000[-.\s]?0000|your phone number/i, 'Placeholder phone number'],
    [/placeholder text|sample text|dummy text|insert text here|text goes here/i, 'Placeholder text'],
    [/get discount up to 50% for member only/i, 'Possible invented discount offer — confirm the client approved this offer']
  ];
  let dummyFound = 0;
  for (const [re, label] of dummy) {
    const m = lower.match(re) || String(html).toLowerCase().match(re);
    if (m) { dummyFound++; add('NOT DONE', 'Content', label + ' found', 'Remove or replace it with real client content before delivery.', snippet(text, Math.max(0, lower.indexOf(m[0].toLowerCase())), m[0].length)); }
  }
  if (!dummyFound) add('DONE', 'Content', 'No dummy or Latin placeholder text found', 'Checked visible text for common placeholder patterns.', isHome ? 'Homepage' : pageUrl);

  if (text.length < 180) add('PARTIAL', 'Content', 'Very little readable text on this page', 'The page may be JavaScript-only or nearly empty. Read it manually in a browser before delivery.', text.slice(0, 160) || '(no text)');

  // SEO
  const titleM = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleM ? stripTags(titleM[1]) : '';
  if (!title) add('NOT DONE', 'SEO', 'Missing page title', 'Add a unique SEO title for this page.', '<title>');
  else if (title.length < 15 || title.length > 70) add('PARTIAL', 'SEO', 'Page title length needs review (' + title.length + ' characters)', title, '<title>');
  else add('DONE', 'SEO', 'Page title present', title, '<title>');

  const metaTags = html.match(/<meta[^>]+>/gi) || [];
  let metaDesc = '';
  for (const t of metaTags) if (/name\s*=\s*["']description["']/i.test(t)) metaDesc = attr(t, 'content');
  if (!metaDesc) add('PARTIAL', 'SEO', 'Missing meta description', 'Add a unique meta description for search results.', '<meta name="description">');
  else if (metaDesc.length < 50 || metaDesc.length > 175) add('PARTIAL', 'SEO', 'Meta description length needs review (' + metaDesc.length + ' characters)', metaDesc, '<meta name="description">');
  else add('DONE', 'SEO', 'Meta description present', metaDesc, '<meta name="description">');

  const h1s = html.match(/<h1[\s>]/gi) || [];
  if (h1s.length === 0) add('PARTIAL', 'SEO', 'No H1 heading found', 'Each page should have one clear H1 heading.', 'Page headings');
  else if (h1s.length > 1) add('PARTIAL', 'SEO', h1s.length + ' H1 headings found', 'Use one main H1 per page where possible.', 'Page headings');
  else add('DONE', 'SEO', 'One H1 heading found', stripTags((html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || [])[1] || ''), 'H1');

  if (!/<meta[^>]+name\s*=\s*["']viewport["']/i.test(html)) add('PARTIAL', 'Mobile', 'Missing mobile viewport tag', 'Add a viewport meta tag and check the page on a phone.', '<head>');
  else if (isHome) add('DONE', 'Mobile', 'Mobile viewport tag present', 'Still check the layout visually on a real phone width before delivery.', '<head>');

  // Links
  const anchors = html.match(/<a\b[^>]*>/gi) || [];
  let dead = 0, empty = 0;
  const hrefs = [];
  for (const a of anchors) {
    const h = attr(a, 'href').trim();
    if (h) hrefs.push(h);
    if (h === '#' || h.toLowerCase().startsWith('javascript:void')) dead++;
    if (!h) empty++;
  }
  if (dead) add('NOT DONE', 'Pages & Links', dead + ' dead link(s) pointing to "#"', 'Link each button/menu item to its real page or remove it.', 'Links on this page');
  if (empty) add('PARTIAL', 'Pages & Links', empty + ' link(s) with no destination', 'Check these links in the builder and set real destinations.', 'Links on this page');
  if (!dead && anchors.length) add('DONE', 'Pages & Links', 'No "#" dead links found', anchors.length + ' links checked on this page.', 'Links');

  // Images
  const imgs = html.match(/<img\b[^>]*>/gi) || [];
  let noAlt = 0, noSrc = 0;
  for (const im of imgs) { if (!attr(im, 'alt').trim()) noAlt++; if (!attr(im, 'src').trim() && !attr(im, 'data-src').trim()) noSrc++; }
  if (noSrc) add('NOT DONE', 'Images', noSrc + ' image(s) with no source', 'Broken image slots must be filled or removed.', 'Images');
  if (imgs.length && noAlt) add('PARTIAL', 'Images', noAlt + ' of ' + imgs.length + ' image(s) missing alt text', 'Add short descriptive alt text for SEO and accessibility.', 'Images');
  else if (imgs.length) add('DONE', 'Images', 'All ' + imgs.length + ' image(s) have alt text', '', 'Images');

  // Forms + contact (mainly meaningful on home/contact, but report presence)
  const forms = html.match(/<form\b/gi) || [];
  if (isHome) {
    if (forms.length) add('PARTIAL', 'Forms & Contact', forms.length + ' form(s) found — test enquiry still required', 'Send one test enquiry and confirm it is received at the correct inbox. This checker never submits forms.', 'Form');
    else add('PARTIAL', 'Forms & Contact', 'No form found on the homepage', 'If this site needs enquiries, add a form or a clear contact/booking route.', 'Homepage');

    const emails = [...new Set((text.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi) || []).filter(e => !/example|comp\.com/i.test(e)))];
    const phones = [...new Set(text.match(/(\+?\d[\d\s().-]{7,}\d)/g) || [])].filter(p => (p.replace(/\D/g, '').length >= 9));
    if (emails.length) add('DONE', 'Forms & Contact', 'Email address visible', emails.slice(0, 3).join(', '), 'Page text');
    if (phones.length) add('DONE', 'Forms & Contact', 'Phone number visible', phones.slice(0, 3).join(', '), 'Page text');
    if (!emails.length && !phones.length) add('PARTIAL', 'Forms & Contact', 'No visible email or phone number', 'Add real contact details, or confirm the client wants form-only contact.', 'Homepage');

    const social = ['facebook.com','instagram.com','linkedin.com','youtube.com','tiktok.com','x.com','twitter.com','wa.me','whatsapp'];
    const foundSocial = social.filter(s => String(html).toLowerCase().includes(s));
    if (foundSocial.length) add('DONE', 'Forms & Contact', 'Social / WhatsApp links found', foundSocial.join(', '), 'Links');
    else add('PARTIAL', 'Forms & Contact', 'No social or WhatsApp links found', 'Add the client\'s real social links if they have them. Never guess a handle.', 'Links');
  }
  return { findings, text, title, hrefs };
}

function internalLinks(html, baseUrl) {
  const base = new URL(baseUrl);
  const out = [], seen = new Set();
  const anchors = String(html).match(/<a\b[^>]*>/gi) || [];
  for (const a of anchors) {
    let h = attr(a, 'href').trim();
    if (!h || h.startsWith('#') || /^(mailto:|tel:|javascript:)/i.test(h)) continue;
    let u;
    try { u = new URL(h, base); } catch { continue; }
    if (u.origin !== base.origin) continue;
    if (/\.(png|jpe?g|gif|webp|svg|css|js|pdf|zip|mp4|ico|xml|txt)$/i.test(u.pathname)) continue;
    u.hash = '';
    const key = u.toString();
    if (seen.has(key) || key === base.toString()) continue;
    seen.add(key); out.push(key);
  }
  // Prefer likely important pages first
  const rank = u => /contact|about|service|shop|product|book|pricing|faq/i.test(u) ? 0 : 1;
  return out.sort((x, y) => rank(x) - rank(y)).slice(0, 6);
}

function summarize(findings, pages) {
  const counts = { DONE: 0, PARTIAL: 0, 'NOT DONE': 0 };
  const cats = {};
  for (const f of findings) {
    counts[f.status] = (counts[f.status] || 0) + 1;
    cats[f.category] = cats[f.category] || { DONE: 0, PARTIAL: 0, 'NOT DONE': 0 };
    cats[f.category][f.status]++;
  }
  let score = 100 - Math.min(60, counts['NOT DONE'] * 12) - Math.min(40, counts.PARTIAL * 5);
  score = Math.max(0, Math.min(100, score));
  const status = counts['NOT DONE'] ? 'NOT DONE' : (counts.PARTIAL ? 'PARTIAL' : 'DONE');
  return { counts, categories: cats, score, status, pagesChecked: pages.filter(p => p.ok).length, pagesTotal: pages.length };
}

async function checkUrl(rawUrl) {
  const start = await validateUrl(rawUrl);
  const pages = [];
  let findings = [];
  let main;
  try {
    main = await fetchPage(start.toString());
  } catch (e) {
    const msg = e && e.name === 'AbortError' ? 'The site took too long to respond (over 10 seconds).' : ('The site could not be loaded: ' + (e.message || 'fetch failed'));
    findings.push({ status: 'PARTIAL', category: 'Pages & Links', title: 'Site blocked or unreachable for the checker', detail: msg + ' This page was NOT checked. Try again, or use the paste fallback below.', page: start.toString(), location: 'Homepage' });
    pages.push({ url: start.toString(), ok: false, statusCode: 0, title: '' });
    return { ok: true, url: start.toString(), finalUrl: start.toString(), checkedAt: new Date().toISOString(), pages, findings, ...summarize(findings, pages) };
  }
  const mainAnalysis = analyzePage(main.html, main.finalUrl, main.status);
  findings = findings.concat(mainAnalysis.findings);
  pages.push({ url: main.finalUrl, ok: main.status < 400, statusCode: main.status, title: mainAnalysis.title || '' });

  if (main.status < 400) {
    const links = internalLinks(main.html, main.finalUrl);
    for (const link of links) {
      try {
        await validateUrl(link);
        const p = await fetchPage(link);
        const a = analyzePage(p.html, p.finalUrl, p.status);
        // For internal pages keep defects + SEO, drop repeated DONE noise except title
        findings = findings.concat(a.findings.filter(f => f.status !== 'DONE' || f.title === 'Page title present'));
        pages.push({ url: p.finalUrl, ok: p.status < 400, statusCode: p.status, title: a.title || '' });
      } catch (e) {
        findings.push({ status: 'PARTIAL', category: 'Pages & Links', title: 'Internal page could not be loaded — not checked', detail: (e && e.name === 'AbortError' ? 'Timed out after 10 seconds.' : (e.message || 'Fetch failed')) + ' Open this page manually before delivery.', page: link, location: link });
        pages.push({ url: link, ok: false, statusCode: 0, title: '' });
      }
    }
    if (!links.length) findings.push({ status: 'PARTIAL', category: 'Pages & Links', title: 'No internal pages found to follow', detail: 'Only the entered page was checked. Check the other pages manually.', page: main.finalUrl, location: 'Navigation' });
  }
  return { ok: true, url: start.toString(), finalUrl: main.finalUrl, checkedAt: new Date().toISOString(), pages, findings, ...summarize(findings, pages) };
}

function checkHtml(html, label) {
  const pageUrl = label || 'Pasted page content';
  const a = analyzePage(String(html || ''), pageUrl, 200);
  const pages = [{ url: pageUrl, ok: true, statusCode: 200, title: a.title || '' }];
  return { ok: true, url: pageUrl, finalUrl: pageUrl, checkedAt: new Date().toISOString(), pages, findings: a.findings, ...summarize(a.findings, pages) };
}

async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  try {
    let url = '', html = '', label = '';
    if (req.method === 'GET') {
      const u = new URL(req.url, 'http://localhost');
      url = u.searchParams.get('url') || '';
    } else if (req.method === 'POST') {
      let body = req.body;
      if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = {}; } }
      if (!body || typeof body !== 'object') {
        // Read raw stream (local test / some runtimes)
        const chunks = [];
        for await (const c of req) chunks.push(c);
        try { body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { body = {}; }
      }
      url = body.url || ''; html = body.html || ''; label = body.label || '';
    } else {
      res.statusCode = 405; return res.end(JSON.stringify({ ok: false, error: 'Use GET or POST.' }));
    }
    if (html) { res.statusCode = 200; return res.end(JSON.stringify(checkHtml(html.slice(0, MAX_BYTES), label))); }
    if (!url) { res.statusCode = 400; return res.end(JSON.stringify({ ok: false, error: 'Enter a website URL first.' })); }
    const report = await checkUrl(url);
    res.statusCode = 200; return res.end(JSON.stringify(report));
  } catch (e) {
    res.statusCode = 400;
    return res.end(JSON.stringify({ ok: false, error: e.message || 'Check failed.' }));
  }
}

module.exports = handler;
module.exports.checkUrl = checkUrl;
module.exports.checkHtml = checkHtml;
module.exports.validateUrl = validateUrl;
