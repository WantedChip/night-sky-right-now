## Summary
<!-- What does this PR change and why? -->

## Type of change
- [ ] Bug fix
- [ ] New feature / observing upgrade
- [ ] Data / catalog refresh
- [ ] Performance / accessibility / mobile polish
- [ ] Docs / CI / housekeeping

## Checklist
- [ ] `npm test` passes locally with zero failures
- [ ] No inline `<script>` tags added (strict `script-src 'self'` CSP in `public/_headers`)
- [ ] Any new outbound origin is free, privacy-respecting, CORS-open, and added to `connect-src` in `public/_headers`
- [ ] Any new file under `public/` is added to `REQUIRED_ASSETS` in `public/sw.js` (and `CACHE_NAME` bumped if needed)
- [ ] Checked in both standard dark mode and **Scotopic Red-Vision** mode
- [ ] Checked on desktop (`1280×800`) and mobile (`390×844`) with zero horizontal overflow
- [ ] No deployment automation or secrets added (deployments remain manual via `npm run deploy`)

## Verification notes
<!-- Paste test counts, screenshots, or browser verification notes -->
