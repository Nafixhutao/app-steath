import { describe, expect, it } from 'vitest';

import { activeNavigationHref } from './navigation';

describe('activeNavigationHref', () => {
    const links = [
        { href: '/dashboard' },
        { href: '/dashboard/projects' },
        { href: '/dashboard/services' },
        { href: '/dashboard/backups' },
    ];

    it('matches exact root route without being shadowed by children', () => {
        expect(activeNavigationHref('/dashboard', links)).toBe('/dashboard');
    });

    it('picks the most specific section prefix for nested routes', () => {
        expect(activeNavigationHref('/dashboard/projects/proj-123', links)).toBe('/dashboard/projects');
        expect(activeNavigationHref('/dashboard/services/svc-1/deployments/dep-2', links)).toBe('/dashboard/services');
    });

    it('does not match partial segment prefixes without a slash boundary', () => {
        expect(activeNavigationHref('/dashboard/service-other', links)).toBe('/dashboard');
    });

    it('returns undefined when no link matches', () => {
        expect(activeNavigationHref('/admin/users', links)).toBeUndefined();
    });
});
