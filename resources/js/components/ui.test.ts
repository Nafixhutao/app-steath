import { describe, expect, it } from 'vitest';

import { csrfToken, statusLabel } from './ui';

describe('ui helpers', () => {
    it('formats known platform statuses in English', () => {
        expect(statusLabel('running')).toBe('Running');
        expect(statusLabel('FAILED')).toBe('Failed');
        expect(statusLabel('not_deployed')).toBe('Not deployed yet');
        expect(statusLabel('custom_state')).toBe('custom state');
    });

    it('reads XSRF-TOKEN cookie when document is present', () => {
        Object.defineProperty(globalThis, 'document', {
            value: { cookie: 'foo=bar; XSRF-TOKEN=abc%3D123; theme=dark' },
            configurable: true,
        });
        expect(csrfToken()).toBe('abc=123');
    });
});
