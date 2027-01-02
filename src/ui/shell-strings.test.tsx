// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createMemoryKeyValue } from '../platform/kv';
import { chooseLanguage, resetAppearanceForTests } from './appearance';
import { IdentityBlock } from './IdentityBlock';
import { localizedRoleLabel, localizedStatusLabel, SHELL_STRINGS } from './shell-strings';
import { roleLabel } from './SignedIn';

afterEach(() => {
  cleanup();
  resetAppearanceForTests();
});

describe('localized status and role labels', () => {
  it('known statuses and roles read in the shell language, never as raw enums', () => {
    const es = SHELL_STRINGS.es;
    expect(localizedStatusLabel('requested', es)).toBe(es.statusRequested);
    expect(localizedStatusLabel('requested', SHELL_STRINGS.en)).toBe('Requested');
    expect(localizedStatusLabel('scheduled', es)).toBe(es.statusScheduled);
    expect(localizedStatusLabel('in_progress', es)).toBe(es.statusInProgress);
    expect(localizedStatusLabel('sent', es)).toBe(es.statusSent);
    expect(localizedRoleLabel('owner', es)).toBe(es.roleOwner);
    expect(localizedRoleLabel('staff', es)).toBe(es.roleStaff);
    expect(roleLabel('manager', es)).toBe(es.roleManager);
  });

  it('unknown statuses and roles get the fixed unknown label, not server text', () => {
    const es = SHELL_STRINGS.es;
    expect(localizedStatusLabel('some_new_status', es)).toBe(es.statusUnknown);
    expect(localizedStatusLabel('<b>scheduled</b>', es)).toBe(es.statusUnknown);
    expect(localizedRoleLabel('superadmin', es)).toBe(es.roleUnknown);
    expect(localizedStatusLabel('', es)).toBe('');
  });

  it('the identity block reads Role and Server in the shell language', () => {
    chooseLanguage(createMemoryKeyValue(), 'es');
    render(<IdentityBlock roleLabel={roleLabel('owner', SHELL_STRINGS.es)} origin="https://example.test" />);
    expect(screen.getByText(SHELL_STRINGS.es.role)).toBeInTheDocument();
    expect(screen.getByText(SHELL_STRINGS.es.server)).toBeInTheDocument();
    expect(screen.getByTestId('identity-role')).toHaveTextContent(SHELL_STRINGS.es.roleOwner);
    expect(screen.queryByText('Role')).toBeNull();
    expect(screen.queryByText('Server')).toBeNull();
  });
});
