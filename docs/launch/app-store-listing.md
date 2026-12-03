# App Store listing: Ossus Archives 1.4.1

Copy for App Store Connect (#412, refreshed in #546, release #111). iPhone only (`ios.supportsTablet` is `false` in `app.json`). Paste each block as is. Counts are `wc -m` on the exact block text with no trailing newline.

Only features in the code on `feature/111-ios-launch` are listed. Not shipped, so not mentioned: Android, Scanner V2 (#74), themes, ratings, Archives filters (#61; today's Canon / Legends pills are shipped), an offline catalog, Aurebesh (the Account sheet shows a disabled "coming soon" toggle).

Sources name files, not line numbers, because lines move. `OWNER:` marks something only the owner can fill in or decide.

## Name — 14 / 30

```text
Ossus Archives
```

The on-device display name is `OssusArchives` (`app.json`). The two can differ.

## Subtitle — 28 / 30

```text
Canon & Legends book tracker
```

## Promotional text — 148 / 170

```text
Photograph a shelf of spines and add every book at once. Track what you own, have read and want to read across Canon and Legends, in timeline order.
```

## Description — 1399 / 4000

```text
Ossus Archives is a tracker for Star Wars novels. Browse the books across Canon and Legends, keep track of what you own and have read, and add books by scanning them.

ARCHIVES
Browse adult, young adult and middle grade novels. Filter by Canon or Legends. Sort by in-universe chronology or publish date.

TIMELINE
Page through the books in in-universe order, from BBY to ABY. Each cover is a 3D hologram that tilts as you move your phone.

LIBRARY
Mark books Owned, Read or Wishlist, and star your favorites. Filter your library by Favorites, Wishlist, Read or Not read.

SCAN
Point the camera at a barcode to find a book by its ISBN. Or photograph a row of spines, confirm the matches, and add the whole shelf at once. Recognition runs on your device. Shelf adds made offline sync when you reconnect.

BOOK DETAILS
Synopsis, series and number in the series, publisher, publish date, ISBNs, and the book's place on the timeline. Characters and timeline notes from Wookieepedia. A link to find the book on Amazon.

SEARCH
Search by title, author or series.

SYNC
Sign in with Apple or Google. Your shelves sync to your account. Delete your account at any time from the Account sheet.

Ossus Archives is an independent fan project. It is not affiliated with, endorsed by or sponsored by Lucasfilm Ltd. or The Walt Disney Company. As an Amazon Associate, Ossus Archives earns from qualifying purchases.
```

Where each claim comes from:

| Claim | Source |
| --- | --- |
| Canon / Legends filter | `app/(tabs)/archives/index.tsx` |
| Adult, YA, middle grade | `supabase/migrations/20260410000000_create_books_and_user_books.sql` |
| Sort by chronology or publish date | `hooks/useCatalogSort.ts` |
| Timeline in BBY/ABY order | `lib/timeline.ts`, `app/(tabs)/timeline/index.tsx` |
| Covers tilt with the phone | `components/holo-stage-canvas.tsx`, `app.json` |
| Owned, Read, Wishlist, favorites | `components/book-detail-toolbar.tsx`, `app/book/[id].tsx` |
| Library filters | `app/(tabs)/library/index.tsx` |
| Barcode and shelf scan | `components/scan-mode-switcher.tsx`, `components/barcode-scan-panel.tsx` |
| On-device recognition | `lib/ocr.ts`, `lib/spine-match.ts` |
| Offline shelf adds | `lib/shelf-queue.ts` |
| Detail fields | `app/book/[id].tsx` |
| Wookieepedia characters and timeline | `components/enrichment/enrichment-section.tsx` |
| Amazon link | `lib/amazon.ts`, `app/book/[id].tsx` |
| Search by title, author, series | `app/(tabs)/search/index.tsx` |
| Apple and Google sign-in | `app/(auth)/login.tsx` |
| In-app account deletion | `app/profile.tsx` |

## Keywords — 97 / 100

```text
novel,reading,library,shelf,collection,isbn,barcode,scanner,timeline,bby,aby,wishlist,saga,series
```

No words from the name or subtitle (App Store indexes both). No trademarked terms ("star wars", "jedi", "sith"): App Review Guideline 2.3.7 bars them in keywords.

## Category

- Primary: **Books**
- Secondary: **Entertainment**

## Age rating questionnaire

The app shows catalog book covers and publisher synopses. It has no user-generated content, chat, ads or purchases.

| Question | Answer | Why |
| --- | --- | --- |
| Cartoon or fantasy violence | Infrequent/Mild | Synopses and covers of Star Wars novels describe battles. |
| Realistic violence | None | |
| Prolonged graphic or sadistic violence | None | |
| Profanity or crude humor | None | |
| Mature or suggestive themes | None | |
| Horror or fear themes | OWNER: decide (suggest Infrequent/Mild) | The catalog has horror novels: *Death Troopers* ("horrific secret") and *Red Harvest* ("reanimates the dead") in `data/books.csv`. |
| Sexual content or nudity | None | |
| Alcohol, tobacco or drug use | None | |
| Medical or treatment information | None | |
| Simulated gambling | None | |
| Contests | None | |
| Unrestricted web access | No | Links open fixed pages (Amazon search, Wookieepedia, privacy policy) via `openInAppBrowser` (`lib/external-link.ts`). There is no address bar. |
| User-generated content | No | Shelves are private to the user (RLS, `supabase/migrations/20260410000000_create_books_and_user_books.sql`). |
| Messaging or chat | No | |
| Advertising | No | Amazon affiliate links are not ads; disclosed in-app (`app/profile.tsx`). |
| Parental controls / age assurance | No | |
| Made for Kids | No | Policy: not directed to children under 13 (`admin/app/privacy/page.tsx`). |

App Store Connect works out the rating from these answers. OWNER: if its questions differ from this table, answer what it shows.

## App Privacy label

Tracking: **No**. The app has no ad SDK, no analytics SDK of our own (`package.json`) and does not use the advertising identifier. The Amazon link carries the ISBN, the Books category and our Associates tag (`lib/amazon.ts`).

Data our code collects (all **linked to the user**, purpose **App Functionality**, **not used for tracking**):

| Data type | Collected from | Source |
| --- | --- | --- |
| Contact Info → Email Address | Apple or Google sign-in, stored by Supabase Auth | `signInWithApple`, `signInWithGoogle` in `lib/auth.tsx` |
| Contact Info → Name | Apple full name, saved as `user_metadata.full_name` | `signInWithApple`, `flushPendingAppleName` in `lib/auth.tsx` |
| Identifiers → User ID | Supabase user id; every shelf row keys on it | `user_books.user_id` in `supabase/migrations` |
| User Content → Other User Content | Shelf flags: owned, read, want to read, favorite | `lib/hooks.tsx`, `lib/shelf-queue.ts` |

Not collected by our code:

- **Photos or camera images.** Text recognition runs on the device (`lib/ocr.ts`). Shelf photos are temporary files that the app deletes (`hooks/useShelfScan.ts`). A barcode scan sends only the ISBN, as a catalog query (`components/barcode-scan-panel.tsx`).
- **Motion.** Tilt and the shelf scanner's steady-hold check are used on the device only (`components/holo-stage-canvas.tsx`, `hooks/useShelfScan.ts`).
- **Location, contacts, browsing history, purchases, health, financial info, diagnostics, usage data.** Web Analytics runs on the website only (`admin/app/layout.tsx`).

OWNER: decide before submitting:

- **Google Sign-In SDK.** Its own privacy manifest (`PrivacyInfo.xcprivacy` in the GoogleSignIn pod) also lists Phone Number, Coarse Location, Device ID, Other Usage Data and Other Data, all linked and not for tracking. Some have the purpose Analytics. Apple counts data collected by SDKs, so "not collected" above is about our code only. The manifest covers everything the SDK might collect. Check Google's App Privacy guidance for Google Sign-In, then decide which of these to declare.
- **Identifiers → Device ID (not linked).** `expo-updates` sends Expo a random per-install ID on update checks (`EAS-Client-ID` header). It is not tied to the account, as the policy says. The cautious answer is to declare it for App Functionality.
- **Name from Google.** The app passes on only the Google ID token. Supabase Auth may copy its name and picture into `user_metadata`; check one Google user in the dashboard. Name is declared either way.

### Where the privacy policy and the code disagree

Checked against the policy dated November 24, 2026 (#434). Fixed there: Apple name, favorites, the Expo update ID, the delete path.

1. **Cover images are not in the policy.** The app loads covers straight from other hosts. `data/books.csv` uses `images2.penguinrandomhouse.com`, `covers.openlibrary.org` and `books.google.com`. The login screen loads the Google logo from `www.gstatic.com`. These hosts see the device's IP address.
2. **Coarse location.** The policy says the app does not collect location. The Google SDK's manifest lists Coarse Location (see above).
3. **Google's name and photo.** The policy mentions a name only for Apple. See "Name from Google" above.
4. **Wording only.** The policy says deletion revokes the Apple token; the app also revokes its Google access (`signOutAfterAccountDeletion` in `lib/account.ts`). Apple's revoke is best effort and needs the server keys in #95.

Permission prompts that don't match the app (all need a native change, so not in this release branch):

- `cameraPermission` in `app.json` says "scan book barcodes", but the camera also photographs shelves.
- `NSMotionUsageDescription` in `app.json` mentions only cover tilt, but the shelf scanner also uses motion (`hooks/useShelfScan.ts`).
- The `expo-camera` plugin adds a default microphone message to `Info.plist`. The app never records audio. Setting `microphonePermission: false` removes it.

Matches the code: on-device recognition and ISBN-only lookup, deletion of account and shelves (`supabase/functions/delete-account/index.ts`), the delete path, affiliate links, no advertising identifiers.

## App Review notes — 1384 / 4000

```text
Sign-in: tap Continue with Apple and use your own Apple ID, or tap Continue with Google. There is no password sign-in. All features need sign-in, because shelves are stored per account.

Account deletion: tap the person icon at the top right of any tab to open the Account sheet. Tap Delete account at the bottom, then Delete. Apple users then confirm with Apple so we can revoke the Sign in with Apple token. Deletion permanently removes the account and all shelves.

Camera: used only for scanning. Tap the barcode icon at the top right of any tab and grant camera access. Barcode mode looks up a book by its ISBN. Shelf mode photographs a row of book spines; text recognition runs on the device and photos are not uploaded. The app does not record audio.

Motion: tilting the phone moves the 3D covers on the Timeline tab and book pages. Shelf mode uses motion to take a photo when the phone is held steady.

Amazon links: Find on Amazon on a book page opens an Amazon search for that book's ISBN in an in-app browser, with our Amazon Associates tag. These are affiliate links. The disclosure is in the Account sheet, under About > Affiliate disclosure. There are no in-app purchases.

Content: characters and timeline notes on book pages come from Wookieepedia, credited with a link and license on the page. This is an independent fan app, not affiliated with Lucasfilm or Disney.
```

Sources: `AuthGate` in `app/_layout.tsx`; `app/(auth)/login.tsx`; `components/tab-header-actions.tsx`; `app/profile.tsx`; `lib/account.ts`; `app/scan.tsx`; `hooks/useShelfScan.ts`; `lib/external-link.ts`; `components/enrichment/wookieepedia-card.tsx`.

Before pasting:

- Google sign-in works for any reviewer only once the OAuth consent screen is in production (#49).
- Account deletion must work in production, including the Apple keys (#95).
- OWNER: Review contact name, phone and email: `[OWNER: fill in App Store Connect only]`.
- OWNER: demo account: `[OWNER: decide; enter any login in App Store Connect only, never here]`. The app has no password sign-in, so the notes point reviewers to their own Apple ID.

## What's New in 1.4.1 — 1059 / 4000

Covers changes since 1.3.0, from #111.

```text
Your covers are holograms now. Books on the Timeline and book pages appear in 3D and tilt as you move your phone.

NEW
- Tap a book to zoom its cover into the book page. Long-press for a preview.
- Bigger covers in Archives and Library, with the series, Canon or Legends and timeline era on each row.
- A sort menu that shows your current choice.
- Shelf scans made offline are saved and added to Owned when you reconnect.
- Delete your account from the Account sheet.

BETTER
- Clearer loading, error and empty states, with plain error messages.
- Search finds names typed without accents, apostrophes or initials' periods.
- Smoother scrolling and faster shelf-scan matching.
- Better VoiceOver, higher contrast, larger tap areas, and fixes for Larger Text and Reduce Motion.

FIXED
- View Shelf after a scan opens your Library.
- Shelf changes save more reliably, including after a failed save or a change on another device.
- Publish dates no longer show a day early in US time zones.
- Sign out works offline.
- The Amazon link uses the book's main ISBN.
```

## URLs

| Field | URL | Route |
| --- | --- | --- |
| Support URL | `https://ossusarchives.com/support` | `admin/app/support/page.tsx` |
| Privacy Policy URL | `https://ossusarchives.com/privacy` | `admin/app/privacy/page.tsx` |
| Marketing URL (optional) | `https://ossusarchives.com/` | `admin/app/page.tsx` |

Base URL: `https://ossusarchives.com`, the fallback in `admin/app/sitemap.ts` and `admin/app/robots.ts` (overridable by `NEXT_PUBLIC_SITE_URL`). The app hard-codes the same privacy URL (`lib/external-link.ts`). Both pages exist and are statically rendered (`admin/app/support/page.tsx`, `admin/app/privacy/page.tsx`). On 2026-12-03 both live URLs returned 200 and the live policy showed the November 24, 2026 date. The Marketing URL page still shows "Join the TestFlight"; OWNER: leave the field blank or update that page at launch. Contact address on both pages: `admin/app/_components/info-page.tsx`.
