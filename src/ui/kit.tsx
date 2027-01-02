import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react';

/**
 * The page frame: full height, safe-area padding, a plain column on a phone and a single
 * card centred on a tablet. Form and sign-in screens stay at the narrow column at every
 * width; `wide` screens (work list, hub lists, diagnostics) step up with the viewport so a
 * desktop window is not a phone-width strip: 2xl at md, 5xl at lg, 6xl at xl. The tab bar
 * follows the same tiers so its edges line up with the content card.
 * Colours come only from the field-ui theme tokens.
 */
export function Screen({ children, wide = false, brand }: { children: ReactNode; wide?: boolean; brand?: ReactNode }) {
  // `brand` defaults to the plain product name. Callers that render their own
  // MobileHeader pass `brand={null}` so the two brand lines do not stack.
  const brandNode = brand === undefined ? <p className="font-ih-display text-lg font-bold tracking-tight text-ih-primary-text">InspectorHub</p> : brand;
  return (
    <div className="safe-pad flex min-h-dvh flex-col items-center justify-start md:justify-center">
      <main className={`flex w-full max-w-md flex-col gap-6 ${wide ? 'md:max-w-2xl lg:max-w-5xl xl:max-w-6xl' : ''} md:rounded-ih-modal md:border md:border-ih-border md:bg-ih-bg-card md:p-8 md:shadow-ih-popover`}>
        {brandNode}
        {children}
      </main>
    </div>
  );
}

export function Heading({ children }: { children: ReactNode }) {
  return <h1 className="font-ih-display text-2xl font-bold tracking-tight text-ih-fg-1">{children}</h1>;
}

export function Body({ children }: { children: ReactNode }) {
  return <p className="text-base leading-relaxed text-ih-fg-2">{children}</p>;
}

type Tone = 'info' | 'watch' | 'bad';

const TONE_CLASSES: Record<Tone, string> = {
  info: 'bg-ih-info-bg text-ih-info-fg',
  watch: 'bg-ih-watch-bg text-ih-watch-fg',
  bad: 'bg-ih-bad-bg text-ih-bad-fg',
};

/** A message with a role: errors announce themselves (`alert`), everything else is a polite status. */
export function Notice({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <div role={tone === 'bad' ? 'alert' : 'status'} className={`rounded-ih-card px-3 py-2 text-sm leading-relaxed ${TONE_CLASSES[tone]}`}>
      {children}
    </div>
  );
}

/**
 * A titled block that asks something of the person: a tone, a heading and the controls that answer it. `alert` is for what is
 * wrong (announced when it appears), `status` for everything else. The heading and the text take the tone's own colours.
 */
export function Panel({ tone, role, titleId, children }: { tone: Tone; role: 'alert' | 'status'; titleId: string; children: ReactNode }) {
  return (
    <section role={role} aria-labelledby={titleId} className={`flex flex-col gap-3 rounded-ih-card p-4 ${TONE_CLASSES[tone]}`}>
      {children}
    </section>
  );
}

/** The heading of a `Panel`: a real second-level heading, below the screen's own. */
export function PanelHeading({ id, children }: { id: string; children: ReactNode }) {
  return (
    <h2 id={id} className="font-ih-display text-lg font-bold tracking-tight">
      {children}
    </h2>
  );
}

/**
 * How a full screen is left: a "‹ <where it goes back to>" link at the top left, at least 44px tall. The label names the screen it returns to;
 * `ariaLabel` is the spoken form and always contains the visible label. A root screen has none.
 */
export function BackLink({ label, ariaLabel, onClick }: { label: string; ariaLabel?: string; onClick(): void }) {
  return (
    <button
      type="button"
      {...(ariaLabel === undefined ? {} : { 'aria-label': ariaLabel })}
      className="inline-flex min-h-11 items-center gap-1 self-start text-base font-semibold text-ih-primary-text focus-visible:outline-none focus-visible:shadow-ih-focus"
      onClick={onClick}
    >
      <span aria-hidden="true">&lsaquo;</span>
      <span>{label}</span>
    </button>
  );
}

type Variant = 'primary' | 'secondary' | 'quiet' | 'danger';

const BUTTON_BASE = 'min-h-11 w-full rounded-ih-button px-4 text-base font-semibold focus-visible:outline-none focus-visible:shadow-ih-focus';

/** A disabled control is dimmed; that drops the primary button's text to about 3:1 in the dark scheme. */
const DISABLED = 'disabled:cursor-not-allowed disabled:opacity-60';
/** A busy control is working, not unavailable: it keeps full contrast and shows the progress cursor. */
const BUSY = 'cursor-progress';

const VARIANT_CLASSES: Record<Variant, string> = {
  primary: 'bg-ih-primary text-ih-primary-fg',
  secondary: 'border border-ih-border-strong bg-ih-bg-card text-ih-fg-1 hover:bg-ih-bg-muted',
  quiet: 'text-ih-primary-text hover:bg-ih-bg-muted',
  /** For an action that cannot be undone. The text token flips with the scheme, like the primary button's. */
  danger: 'bg-ih-bad text-ih-fg-inverse',
};

export function Button({
  variant = 'primary',
  busy = false,
  disabled,
  className = '',
  onClick,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; busy?: boolean; ref?: Ref<HTMLButtonElement> }) {
  // A busy button stays focusable (`aria-disabled`, clicks dropped) instead
  // of becoming `disabled`, which would drop keyboard focus to the body
  // mid-action and leave a screen reader with nothing to announce.
  return (
    <button
      type="button"
      className={`${BUTTON_BASE} ${VARIANT_CLASSES[variant]} ${busy ? BUSY : DISABLED} ${className}`}
      disabled={disabled}
      aria-disabled={busy || undefined}
      aria-busy={busy || undefined}
      onClick={(event) => {
        if (busy) {
          // Dropped whole: the click must not bubble to an ancestor handler
          // and trigger the parent action the busy state is holding off.
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        onClick?.(event);
      }}
      {...rest}
    />
  );
}

export const INPUT_CLASSES =
  'min-h-11 w-full rounded-ih-input border border-ih-border-strong bg-ih-bg-card px-3 text-base text-ih-fg-1 placeholder:text-ih-fg-3 focus:border-ih-primary focus:outline-none focus:shadow-ih-focus';
