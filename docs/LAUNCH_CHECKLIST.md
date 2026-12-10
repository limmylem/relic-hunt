# Launch checklist

## Must do before public launch

- [ ] Legal review of Terms and Privacy (`apps/web/src/pages/Legal.tsx` is placeholder text).
- [ ] Age requirements and consent for the target countries (13+/16+ under GDPR).
- [ ] Production secrets set (`SIGNAL_SALT`, SMTP, Discord) and `DEV_ECHO_MAGIC_LINK=false`.
- [ ] `features.realMoneyPrizes` is `false` and `features.monetisation` is `false` (default).
- [ ] Backups on, and a restore tested (see `DEPLOY.md`).
- [ ] Email deliverability: SPF, DKIM and DMARC for the `MAIL_FROM` domain.
- [ ] Error reporting hooked up (`ERROR_WEBHOOK_URL`) and someone watching it.
- [ ] At least one admin besides you, with moderation duties agreed.
- [ ] Run `pnpm sim 20 50 200 --seeds 5` with the final config and save the output.
- [ ] Run a full mini-season (time multiplier 24–60) with real testers end to end,
      including the ritual, season end, hall of fame and the next season's registration.
- [ ] Load test the busiest paths (`/api/player`, gather, market orders) at 2× the expected peak.
- [ ] `pnpm audit --prod` clean of high and critical issues.

## Good to have

- [ ] Discord server with a clue channel (`DISCORD_WEBHOOK_URL`).
- [ ] Share image check: paste `/watch` into Discord, X and WhatsApp to see the preview.
- [ ] Accessibility pass with a screen reader on the Play, Market and Trades pages.
- [ ] Review the shared-signal rule (DECISIONS #18) against early reports of false positives.

## Never

- No selling of items, Gold, energy or boosts for money. Cosmetics only, and only after M13 review.
- No paid random boxes. No cash prizes.
