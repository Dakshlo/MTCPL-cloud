/**
 * Pages that take the whole window, menu and top bar included: the personal
 * ledger and the Cash Employees behind it. A plain module, because the layout
 * (server) and MenuCatchUp (browser) both have to agree on it.
 */
export const coversMenu = (pathname: string) => /^\/x3k9q27z(\/|$)/.test(pathname);
