// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { HubError, type OnSiteAgreement } from '../hub/api';
import { AgreementSign, type AgreementSignApi } from './AgreementSign';
import { onlineNetwork } from '../test-support/network';

afterEach(cleanup);

beforeAll(() => {
  // jsdom has no canvas rasterizer; the pad only needs the calls to exist.
  HTMLCanvasElement.prototype.getContext = (() =>
    new Proxy({}, { get: () => () => undefined, set: () => true })) as never;
  HTMLCanvasElement.prototype.toDataURL = () => 'data:image/png;base64,AAAA';
  HTMLElement.prototype.setPointerCapture = () => undefined;
});

const AGREEMENT: OnSiteAgreement = {
  name: 'Standard Agreement',
  content: '<h2>Terms</h2><p>The client agrees to the <strong>inspection</strong>.</p><script>alert(1)</script>',
  signers: [
    { id: 's1', name: 'Jane Doe', email: 'jane@example.test', role: 'client', status: 'sent' },
    { id: 's2', name: 'John Doe', email: 'john@example.test', role: 'co_client', status: 'signed' },
  ],
  disclosure: {
    label: 'Not part of this agreement',
    html: '<section role="note"><p>This agreement is provided in English.</p></section>',
  },
};

function fakeApi(overrides: Partial<AgreementSignApi> = {}): AgreementSignApi {
  return {
    getAgreement: vi.fn(() => Promise.resolve(AGREEMENT)),
    signAgreement: vi.fn(() => Promise.resolve({ alreadySigned: false })),
    ...overrides,
  };
}

function draw() {
  const canvas = screen.getByLabelText(/signature pad/i);
  fireEvent.pointerDown(canvas, { pointerId: 1, pointerType: 'touch', clientX: 10, clientY: 10, pressure: 0.5 });
  fireEvent.pointerMove(canvas, { pointerId: 1, pointerType: 'touch', clientX: 40, clientY: 30, pressure: 0.5 });
  fireEvent.pointerUp(canvas, { pointerId: 1, pointerType: 'touch', clientX: 40, clientY: 30, pressure: 0.5 });
}

describe('AgreementSign', () => {
  it('shows the agreement and disclosure as text, never as injected markup', async () => {
    render(<AgreementSign network={onlineNetwork} api={fakeApi()} inspectionId="insp-1" onBack={vi.fn()} onSigned={vi.fn()} />);
    expect(await screen.findByText('Standard Agreement')).toBeInTheDocument();
    expect(screen.getByTestId('agreement-body')).toHaveTextContent('The client agrees to the inspection.');
    expect(screen.getByTestId('agreement-body').querySelector('script')).toBeNull();
    expect(screen.getByRole('note')).toHaveTextContent('This agreement is provided in English.');
    const select = screen.getByLabelText('Who is signing') as HTMLSelectElement;
    expect(select.value).toBe('s1');
    expect(screen.getByRole('option', { name: /John Doe — already signed/ })).toBeDisabled();
  });

  it('records the drawn signature for the picked signer and reports it signed', async () => {
    const api = fakeApi();
    const onSigned = vi.fn();
    const user = userEvent.setup();
    render(<AgreementSign network={onlineNetwork} api={api} inspectionId="insp-1" onBack={vi.fn()} onSigned={onSigned} />);
    await screen.findByText('Standard Agreement');
    const submit = screen.getByRole('button', { name: 'Sign Agreement' });
    expect(submit).toBeDisabled();
    draw();
    expect(submit).toBeEnabled();
    await user.click(submit);
    await waitFor(() => expect(api.signAgreement).toHaveBeenCalledTimes(1));
    expect(api.signAgreement).toHaveBeenCalledWith('insp-1', {
      signerId: 's1',
      signatureBase64: 'data:image/png;base64,AAAA',
    });
    expect(await screen.findByText('Agreement signed.')).toBeInTheDocument();
    expect(onSigned).toHaveBeenCalledTimes(1);
  });

  it('says plainly when there is no template to sign', async () => {
    const api = fakeApi({ getAgreement: vi.fn(() => Promise.resolve(null)) });
    render(<AgreementSign network={onlineNetwork} api={api} inspectionId="insp-1" onBack={vi.fn()} onSigned={vi.fn()} />);
    expect(await screen.findByText(/no agreement template exists yet/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sign Agreement' })).toBeNull();
  });

  it('refuses clearly when the account may not collect the signature', async () => {
    const api = fakeApi({
      getAgreement: vi.fn(() => Promise.reject(new HubError('refused', 403))),
    });
    render(<AgreementSign network={onlineNetwork} api={api} inspectionId="insp-1" onBack={vi.fn()} onSigned={vi.fn()} />);
    expect(await screen.findByText(/not available for your account/i)).toBeInTheDocument();
  });

  it('does not submit offline — the signature is not queued', async () => {
    const api = fakeApi();
    const user = userEvent.setup();
    render(
      <AgreementSign
        api={api}
        inspectionId="insp-1"
        onBack={vi.fn()}
        onSigned={vi.fn()}
        network={{ online: () => Promise.resolve(false), onChange: () => () => undefined }}
      />,
    );
    await screen.findByText('Standard Agreement');
    draw();
    await user.click(screen.getByRole('button', { name: 'Sign Agreement' }));
    expect(await screen.findByText(/offline/i)).toBeInTheDocument();
    expect(api.signAgreement).not.toHaveBeenCalled();
    // The refusal unlocks the dialog's submit latch: a second tap is
    // refused the same way instead of meeting a dead button, and the
    // drawing is still on the pad.
    await user.click(screen.getByRole('button', { name: 'Sign Agreement' }));
    expect(await screen.findByText(/offline/i)).toBeInTheDocument();
    expect(api.signAgreement).not.toHaveBeenCalled();
  });
});
