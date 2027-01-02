import { useCallback, useEffect, useId, useState } from 'react';
import type { HubApi, NotificationChannel, NotificationPreferences, UserProfile } from '../hub/api';
import type { Network } from '../platform/network';
import { BackLink, Body, Button, Heading, INPUT_CLASSES, Notice, Screen } from './kit';
import { useShellStrings, type ShellStrings } from './shell-strings';
import { useBackHandler } from './use-back-handler';
import { useOnline } from './worklist/useOnline';

export type AccountApi = Pick<HubApi, 'getProfile' | 'updateProfile' | 'getNotificationPreferences' | 'setNotificationPreference'>;

export interface AccountScreenProps {
  api: AccountApi;
  onBack(): void;
  network: Pick<Network, 'online' | 'onChange'>;
}

const CHANNELS: NotificationChannel[] = ['email', 'sms', 'in_app', 'push'];

function channelLabel(channel: string, strings: ShellStrings): string {
  if (channel === 'email') return strings.channelEmail;
  if (channel === 'sms') return strings.channelSms;
  if (channel === 'in_app') return strings.channelInApp;
  if (channel === 'push') return strings.channelPush;
  return channel;
}

/**
 * The high-frequency account settings: the profile the server prints on
 * reports and emails (name, phone, signature, timezone, date and clock
 * shape) and the notification choices — the same records and the same
 * routes the web app's profile settings write, so a change here is the
 * change everywhere. Photo, licence details and credentials stay in the
 * web app. Writes refuse clearly offline.
 */
export function AccountScreen({ api, onBack, network }: AccountScreenProps) {
  const strings = useShellStrings();
  const online = useOnline(network);
  const nameId = useId();
  const phoneId = useId();
  const timezoneId = useId();
  const dateFormatId = useId();
  const timeFormatId = useId();
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [signatureEnabled, setSignatureEnabled] = useState(false);
  const [timezone, setTimezone] = useState('');
  const [dateFormat, setDateFormat] = useState('');
  const [timeFormat, setTimeFormat] = useState('');
  const [prefs, setPrefs] = useState<NotificationPreferences | null>(null);
  const [failed, setFailed] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [reloads, setReloads] = useState(0);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const [loadedProfile, loadedPrefs] = await Promise.all([api.getProfile(), api.getNotificationPreferences()]);
      setProfile(loadedProfile);
      setName(loadedProfile.name ?? '');
      setPhone(loadedProfile.phone ?? '');
      setSignatureEnabled(loadedProfile.signatureEnabled);
      setTimezone(loadedProfile.timezone ?? '');
      setDateFormat(loadedProfile.dateFormat ?? '');
      setTimeFormat(loadedProfile.timeFormat ?? '');
      setPrefs(loadedPrefs);
    } catch {
      setFailed(true);
    }
  }, [api]);

  useEffect(() => {
    void load();
  }, [load, reloads]);

  useBackHandler(() => {
    onBack();
    return true;
  });

  async function saveProfile(): Promise<void> {
    if (online === false) {
      setError(strings.actionOffline);
      return;
    }
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await api.updateProfile({
        name: name.trim(),
        phone: phone.trim(),
        signatureEnabled,
        timezone: timezone.trim(),
        dateFormat,
        timeFormat,
      });
      setNotice(strings.profileSaved);
    } catch {
      setError(strings.profileSaveFailed);
    } finally {
      setSaving(false);
    }
  }

  async function toggle(classId: string, channel: NotificationChannel, enabled: boolean): Promise<void> {
    if (prefs === null) return;
    if (online === false) {
      setError(strings.actionOffline);
      return;
    }
    const before = prefs;
    setPrefs({
      ...prefs,
      youChoose: prefs.youChoose.map((row) =>
        row.id === classId ? { ...row, channels: { ...row.channels, [channel]: enabled } } : row,
      ),
    });
    setError(null);
    try {
      await api.setNotificationPreference(classId, channel, enabled);
    } catch {
      setPrefs(before);
      setError(strings.notifPrefFailed);
    }
  }

  return (
    <Screen wide>
      <BackLink label={strings.backLabel} ariaLabel={`${strings.backLabel}: ${strings.moreTitle}`} onClick={onBack} />
      <Heading>{strings.accountTitle}</Heading>
      <Body>{strings.accountHint}</Body>
      {notice !== null && <Notice tone="info">{notice}</Notice>}
      {error !== null && <Notice tone="bad">{error}</Notice>}
      {failed ? (
        <>
          <Notice tone="bad">{strings.profileLoadFailed}</Notice>
          <Button variant="secondary" onClick={() => setReloads((count) => count + 1)}>
            {strings.retry}
          </Button>
        </>
      ) : profile === null || prefs === null ? (
        <div role="status" aria-busy="true">
          <Body>{strings.scheduleLoading}</Body>
        </div>
      ) : (
        <>
          <section aria-label={strings.profileTitle} className="flex flex-col gap-3">
            <h2 className="font-ih-display text-lg font-bold tracking-tight text-ih-fg-1">{strings.profileTitle}</h2>
            <dl className="grid grid-cols-[auto_1fr] items-baseline gap-x-4 gap-y-2 text-base">
              <dt className="text-ih-fg-3">{strings.profileEmail}</dt>
              <dd className="break-all text-ih-fg-1">{profile.email}</dd>
            </dl>
            <div className="flex flex-col gap-2">
              <label htmlFor={nameId} className="text-base font-semibold text-ih-fg-1">
                {strings.profileName}
              </label>
              <input id={nameId} className={INPUT_CLASSES} value={name} maxLength={100} onChange={(event) => setName(event.target.value)} />
            </div>
            <div className="flex flex-col gap-2">
              <label htmlFor={phoneId} className="text-base font-semibold text-ih-fg-1">
                {strings.profilePhone}
              </label>
              <input
                id={phoneId}
                className={INPUT_CLASSES}
                type="tel"
                value={phone}
                maxLength={30}
                onChange={(event) => setPhone(event.target.value)}
              />
            </div>
            <label className="flex min-h-11 cursor-pointer items-center gap-3 text-base text-ih-fg-1">
              <input
                type="checkbox"
                checked={signatureEnabled}
                onChange={(event) => setSignatureEnabled(event.target.checked)}
                className="h-5 w-5 accent-current"
              />
              <span>
                {strings.profileSignature}
                <span className="block text-sm text-ih-fg-3">{strings.profileSignatureHint}</span>
              </span>
            </label>
            <div className="flex flex-col gap-2">
              <label htmlFor={timezoneId} className="text-base font-semibold text-ih-fg-1">
                {strings.profileTimezone}
              </label>
              <input
                id={timezoneId}
                className={INPUT_CLASSES}
                value={timezone}
                placeholder="America/New_York"
                onChange={(event) => setTimezone(event.target.value)}
              />
              <p className="text-sm text-ih-fg-3">{strings.profileTimezoneHint}</p>
            </div>
            <div className="flex flex-col gap-2">
              <label htmlFor={dateFormatId} className="text-base font-semibold text-ih-fg-1">
                {strings.profileDateFormat}
              </label>
              <select id={dateFormatId} className={INPUT_CLASSES} value={dateFormat} onChange={(event) => setDateFormat(event.target.value)}>
                <option value="">{strings.formatCompany}</option>
                <option value="us">MM/DD/YYYY</option>
                <option value="iso">YYYY-MM-DD</option>
                <option value="eu">DD/MM/YYYY</option>
              </select>
            </div>
            <div className="flex flex-col gap-2">
              <label htmlFor={timeFormatId} className="text-base font-semibold text-ih-fg-1">
                {strings.profileTimeFormat}
              </label>
              <select id={timeFormatId} className={INPUT_CLASSES} value={timeFormat} onChange={(event) => setTimeFormat(event.target.value)}>
                <option value="">{strings.formatCompany}</option>
                <option value="12h">12-hour</option>
                <option value="24h">24-hour</option>
              </select>
            </div>
            <Button busy={saving} onClick={() => void saveProfile()}>
              {strings.profileSave}
            </Button>
          </section>

          <section aria-label={strings.notifPrefsTitle} className="flex flex-col gap-3">
            <h2 className="font-ih-display text-lg font-bold tracking-tight text-ih-fg-1">{strings.notifPrefsTitle}</h2>
            <Body>{strings.notifPrefsHint}</Body>
            <h3 className="text-base font-bold text-ih-fg-2">{strings.notifYouChoose}</h3>
            <ul className="flex flex-col gap-3">
              {prefs.youChoose.map((row) => (
                <li key={row.id} className="rounded-ih-card border border-ih-border bg-ih-bg-card p-3">
                  <p className="text-base font-semibold text-ih-fg-1">{row.label}</p>
                  <div className="mt-1 flex flex-wrap gap-x-5 gap-y-1">
                    {CHANNELS.filter((channel) => channel !== 'push' || row.channels.push !== null).map((channel) => (
                      <label key={channel} className="flex min-h-11 cursor-pointer items-center gap-2 text-base text-ih-fg-1">
                        <input
                          type="checkbox"
                          aria-label={`${row.label}: ${channelLabel(channel, strings)}`}
                          checked={row.channels[channel] === true}
                          onChange={(event) => void toggle(row.id, channel, event.target.checked)}
                          className="h-5 w-5 accent-current"
                        />
                        {channelLabel(channel, strings)}
                      </label>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
            {prefs.alwaysSent.length > 0 && (
              <>
                <h3 className="text-base font-bold text-ih-fg-2">{strings.notifAlwaysSent}</h3>
                <Body>{strings.notifAlwaysSentHint}</Body>
                <ul className="flex flex-col gap-2">
                  {prefs.alwaysSent.map((row) => (
                    <li key={row.id} className="rounded-ih-card border border-ih-border bg-ih-bg-card px-3 py-2 text-base text-ih-fg-1">
                      {row.label}
                      <span className="block text-sm text-ih-fg-3">
                        {row.channels.map((channel) => channelLabel(channel, strings)).join(' · ')}
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
        </>
      )}
    </Screen>
  );
}
