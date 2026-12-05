/**
 * The most specific navigation entry that owns the current path. Matching a
 * detail route (`/dashboard/projects/42`) to its section keeps the nav item
 * highlighted; choosing the longest match stops `/dashboard` from claiming
 * every child route.
 */
export function activeNavigationHref(path: string, links: readonly { href: string }[]): string | undefined {
    return links
        .filter((link) => path === link.href || path.startsWith(`${link.href}/`))
        .sort((a, b) => b.href.length - a.href.length)[0]?.href;
}
