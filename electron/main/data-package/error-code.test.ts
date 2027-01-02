import { describe, expect, it } from 'vitest';
import { dataPackageErrorCode } from './error-code';

describe('dataPackageErrorCode', () => {
  it('keeps the step-up refusal code for export, import and revert fallbacks', () => {
    for (const fallback of ['export-failed', 'import-failed', 'revert-failed']) {
      expect(dataPackageErrorCode(new Error('step-up-failed'), false, fallback)).toBe('step-up-failed');
    }
    expect(dataPackageErrorCode({ code: 'step-up-failed' }, false, 'export-failed')).toBe('step-up-failed');
  });

  it('reports cancellation and otherwise the generic code, never the raw message', () => {
    expect(dataPackageErrorCode(new Error('cancelled'), false, 'export-failed')).toBe('cancelled');
    expect(dataPackageErrorCode(new Error('socket reset'), true, 'import-failed')).toBe('cancelled');
    expect(dataPackageErrorCode(new Error('Bearer secret leaked in message'), false, 'export-failed')).toBe('export-failed');
    expect(dataPackageErrorCode('step-up-failed', false, 'export-failed')).toBe('export-failed');
  });
});
