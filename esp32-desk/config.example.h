// Copy to config.local.h (git-ignored) and put your site's address there.
// The board reads ONLY this one address: <your site>/api/bitcoin?lt=desk  (~1–2 KB, no key needed).
#pragma once
#define DESK_URL "https://YOUR-SITE.vercel.app/api/bitcoin?lt=desk"
#define REFRESH_MS (2UL * 60UL * 1000UL)   // ask every 2 minutes (the site fetches the price fresh on each ask → ≤ ~3 min old)
#define RETRY_MS (60UL * 1000UL)           // after a failed ask, try again in 1 minute
// how long each screen stays: PAGE_SECS in esp32-desk.ino
