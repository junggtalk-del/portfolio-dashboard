// Copy to config.local.h (git-ignored) and put your site's address there.
// The board reads ONLY this one address: <your site>/api/bitcoin?lt=desk  (~2 KB, CDN-cached, no key needed).
#pragma once
#define DESK_URL "https://YOUR-SITE.vercel.app/api/bitcoin?lt=desk"
#define REFRESH_MS (5UL * 60UL * 1000UL)   // ask every 5 minutes
#define RETRY_MS (60UL * 1000UL)           // after a failed ask, try again in 1 minute
#define PAGE_MS (10UL * 1000UL)            // each screen stays 10 seconds
