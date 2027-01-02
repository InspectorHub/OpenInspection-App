import { useShellStrings } from './shell-strings';

/** The one identity block: the localized role label and the server origin. */
export function IdentityBlock({ roleLabel, origin }: { roleLabel: string; origin: string }) {
  const strings = useShellStrings();
  return (
    <dl className="grid grid-cols-[auto_1fr] items-baseline gap-x-4 gap-y-2 text-base">
      <dt className="text-ih-fg-3">{strings.role}</dt>
      <dd data-testid="identity-role" className="text-ih-fg-1">
        {roleLabel}
      </dd>
      <dt className="text-ih-fg-3">{strings.server}</dt>
      <dd className="break-all font-ih-mono text-sm text-ih-fg-1">{origin}</dd>
    </dl>
  );
}
