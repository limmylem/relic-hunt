import { PageTitle } from '../components/ui';

/**
 * PLACEHOLDER legal text. Must be reviewed by a lawyer before public launch
 * (see docs/LAUNCH_CHECKLIST.md).
 */
const Draft = () => (
  <p className="mb-4 rounded-xl bg-ember-500/15 p-3 text-sm text-ember-500">
    Draft: this text has not been reviewed by a lawyer yet.
  </p>
);

export function Terms() {
  return (
    <article className="prose-invert max-w-2xl space-y-3 text-sm text-parchment-300">
      <PageTitle title="Terms of play" />
      <Draft />
      <p>
        The Last Relic is a free game. Items and Gold in the game have no real-world value. They
        cannot be bought, sold or exchanged for money, and we never pay out prizes in money.
      </p>
      <p>
        One account per person. Multiple accounts, bots, scripts and exploiting bugs are not allowed
        and may lead to removal from a season or a ban.
      </p>
      <p>
        Be kind in chat. We may hide messages, mute or ban accounts that harass others or post
        illegal content.
      </p>
      <p>
        Seasons, rules and balance may change. We may pause or roll back a season to fix errors.
      </p>
    </article>
  );
}

export function Privacy() {
  return (
    <article className="max-w-2xl space-y-3 text-sm text-parchment-300">
      <PageTitle title="Privacy" />
      <Draft />
      <p>
        We store your email address or Discord id to sign you in, your display name and profile, and
        your game history.
      </p>
      <p>
        To stop multi-account abuse we store salted hashes of your IP address and device id. We
        never store them in plain form.
      </p>
      <p>
        You can download all your data or delete your account at any time from Settings. Deleting
        removes your personal data; anonymised game records stay so other players' history remains
        correct.
      </p>
      <p>We use one essential session cookie. No advertising trackers.</p>
    </article>
  );
}
