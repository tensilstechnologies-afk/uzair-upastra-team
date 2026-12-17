# Uzair — Upastra Team

All-in-one team toolkit: QA Delivery Check (URL-only, server-side fetch via `/api/check`), Prompt Builder, SEO Pack, Website Content, Client Messages & Social, Delivery Checklists, and Saved Library (browser localStorage).

## Deploy on Vercel

- Project name: `uzair-upastra-team`
- Framework preset: Other
- Root directory: `./`
- Build command: none
- Output directory: none / default
- Production branch: `main` (if deploying from GitHub)
- No environment variables or API keys needed.

After deploying, verify:
1. Open the production URL — title and header must read "Uzair — Upastra Team".
2. In QA Delivery Check, enter `https://example.com` and press Run QA Check — a DONE / PARTIAL / NOT DONE report must appear without pasting anything.
3. Repeat with a real client site URL.

Note: the checker reads server-rendered HTML, follows up to 6 internal pages, and never submits forms — always send one manual test form enquiry and confirm it is received.
