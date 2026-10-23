/* LiczMiCzas v2 – proces w tle: kliknięcie ikony wtyczki otwiera aplikację w karcie (pełny układ, nie okienko).
 * Gdy karta z aplikacją już jest otwarta – przełącza na nią zamiast otwierać drugą (jedna karta = jeden licznik). */
const APP_URL = chrome.runtime.getURL("app.html");

chrome.action.onClicked.addListener(async () => {
  const [tab] = await chrome.tabs.query({ url: APP_URL });
  if (tab) {
    await chrome.tabs.update(tab.id, { active: true });
    if (tab.windowId != null) await chrome.windows.update(tab.windowId, { focused: true });
  } else await chrome.tabs.create({ url: APP_URL });
});
