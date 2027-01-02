/**
 * The closed error code a data-package job failure is reported with. The
 * step-up refusal keeps its own code — the UI has a specific sentence for
 * it (wrong password or code, try again) that collapsing every failure to
 * the generic code made unreachable. Everything else is the caller's
 * generic code, or `cancelled` when cancellation was requested.
 */
export function dataPackageErrorCode(error: unknown, cancelRequested: boolean, fallback: string): string {
  const carried =
    error instanceof Error
      ? error.message
      : typeof error === 'object' && error !== null && 'code' in error
        ? String((error as { code: unknown }).code)
        : '';
  if (carried === 'step-up-failed') return 'step-up-failed';
  if (cancelRequested || carried === 'cancelled') return 'cancelled';
  return fallback;
}
