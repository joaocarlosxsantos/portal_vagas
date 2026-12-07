/** Reserve a new context during the click so browser popup checks see user activation. */
export function reserveExternalTab(): Window | null {
  const tab = window.open("about:blank", "_blank");
  if (!tab) return null;

  try {
    tab.opener = null;
    const referrerPolicy = tab.document.createElement("meta");
    referrerPolicy.name = "referrer";
    referrerPolicy.content = "no-referrer";
    tab.document.head.append(referrerPolicy);
    return tab;
  } catch {
    tab.close();
    return null;
  }
}

export function navigateReservedExternalTab(tab: Window | null, safeUrl: string): void {
  if (!tab) return;
  tab.location.replace(safeUrl);
}
