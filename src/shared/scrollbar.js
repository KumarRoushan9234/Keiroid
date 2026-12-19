// The scrollbar on web pages: 6px, no arrow buttons, a rounded grey thumb on no track, on both axes, a little firmer
// under the pointer. Chromium's own scrollbar on Windows is 15px wide with arrows. A mid grey with some transparency
// reads on light and dark pages alike, whatever colour scheme the page declares. User-level !important rules beat the
// page's own, so sites that style ::-webkit-scrollbar themselves scroll the same way as the rest.

export const PAGE_SCROLLBAR_CSS = `
::-webkit-scrollbar { width: 6px !important; height: 6px !important; background: transparent !important; }
::-webkit-scrollbar-track, ::-webkit-scrollbar-corner { background: transparent !important; }
::-webkit-scrollbar-button { display: none !important; width: 0 !important; height: 0 !important; }
::-webkit-scrollbar-thumb { background: rgba(128, 128, 128, 0.5) !important; border-radius: 3px !important; min-height: 32px; min-width: 32px; }
::-webkit-scrollbar-thumb:hover { background: rgba(128, 128, 128, 0.85) !important; }
`;

/** Only real web pages: Keiroid's own screens already style theirs. @param {string} url */
export const wantsPageScrollbar = (url) => /^(https?|file):/i.test(url);
