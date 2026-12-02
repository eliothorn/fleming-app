# Store listing — Stephen Fleming Realty

Everything App Store Connect and Google Play Console ask for, in the order they ask
for it, so it can be pasted rather than composed under pressure. Character limits
are Apple's and Google's, and every field below is inside them.

Facts this is built on: bundle id `com.dangelore.flemingrealty`, Apple team
**D'ANGELO REALTY GROUP INC**, app served from https://www.flemingrealty.org,
office line 717-774-7791, contact inspections@dangelore.com.

---

## 1. App Store Connect — App Information

| Field | Value |
|---|---|
| Name (30) | `Stephen Fleming Realty` |
| Subtitle (30) | `Rentals, requests and repairs` |
| Primary category | Business |
| Secondary category | Productivity |
| Content rights | Does not contain, show, or access third-party content |
| Age rating | 4+ (no objectionable content; answer "No" to every questionnaire item) |
| Privacy Policy URL | `https://www.flemingrealty.org/privacy` |
| Support URL | `https://www.flemingrealty.org/support` |
| Marketing URL | `https://www.flemingrealty.org` (optional) |
| Copyright | `© 2026 D'Angelo Realty Group, Inc.` |

Seller name will show as **D'Angelo Realty Group Inc** under the app name.
That is the enrolled legal entity and cannot be changed to the trade name.
Worth telling Steve before he sees it.

## 2. App Store Connect — Version Information

**Promotional text** (170, editable without a new build):

> Report a problem, add a photo, and watch it get fixed. For residents, owners and
> contractors of Stephen Fleming Realty.

**Description** (4000):

> The Stephen Fleming Realty app puts your rental in your pocket.
>
> RESIDENTS
> Report a maintenance problem in a few taps and attach a photo so the office
> sees exactly what you see. Follow it from reported to scheduled to done, with a
> notification at each step. See your lease, your unit and who to call.
>
> OWNERS
> See the properties you own, what's open on each of them, and your account
> balance held by the office.
>
> CONTRACTORS
> Jobs assigned to you, with the address, the unit, entry notes and a photo of
> the problem, so you turn up knowing what you're walking into.
>
> OFFICE STAFF
> The whole portfolio at a glance: urgent, open and completed work across every
> property, contractor assignment, inspections with photo reports, and a map of
> where today's work is.
>
> Everything in the app is the same system the office runs on, so a request made
> here is the same request the office sees, with nothing to re-key and nothing
> lost between a phone call and a ticket.
>
> Sign-in is by email link. There is no password to remember. Use the email
> address the office has on file for you.
>
> This app is for tenants, owners, contractors and staff of Stephen Fleming
> Realty (D'Angelo Realty Group, Inc.), Mechanicsburg, PA.

**Keywords** (100, comma-separated, no spaces after commas):

```
rental,tenant,landlord,maintenance,repair,work order,property manager,apartment,mechanicsburg
```

**What's New** (first release):

> First release.

## 3. App Store Connect — App Privacy (the "nutrition label")

Answer **Yes, we collect data from this app**, then declare exactly these and
nothing else. There is no analytics or advertising SDK in the app, so do not
tick anything under Usage Data, Diagnostics or Identifiers.

| Data type | Category | Linked to user | Used for tracking | Purpose |
|---|---|---|---|---|
| Email Address | Contact Info | Yes | No | App Functionality |
| Name | Contact Info | Yes | No | App Functionality |
| Phone Number | Contact Info | Yes | No | App Functionality |
| Physical Address | Contact Info | Yes | No | App Functionality |
| Photos or Videos | User Content | Yes | No | App Functionality |
| Other Financial Info (owner balances, rent) | Financial Info | Yes | No | App Functionality |

Push notification device tokens do not need declaring; Apple exempts them when
they are used only to deliver notifications.

The privacy page at /privacy already describes all of the above in plain
language, which is what Apple checks the label against.

## 4. App Store Connect — App Review Information

**Contact:** Eliot Horn, elihorn@udel.edu, and a phone number Apple can reach
during US business hours.

**Sign-in required:** Yes. This is the part that needs a decision, see §6.

**Notes for the reviewer** (paste as-is once the review account exists):

> This app is for tenants, owners, contractors and staff of a property
> management company in Pennsylvania. Real accounts are matched to the
> company's records by email address, which is why a review account is provided
> below rather than open sign-up.
>
> Sign in with the email and password below (the "Sign in with a password
> instead" link under the email field).
>
> Sign in: enter the email below and tap "Email me a sign-in link", then type
> the 8-digit code from that email into the app (or use the password path
> under "Sign in with a password instead").
>
> To exercise the native features:
> 1. Home > Report an issue > Add a photo of the problem. This opens the
>    device camera, or the photo library. The request is created in the
>    company's live system with the photo attached.
> 2. Profile > Notifications > Turn on, and allow notifications when prompted.
> 3. Profile > Delete my account demonstrates in-app account deletion.
>
> The app loads its interface from our server so that residents, owners and
> staff always see the same live data as the office. The camera and photo
> library, push notifications and the home-screen presence are native.

Note: native push is not yet *delivered* on iOS or Android (the sender does
not exist yet; see the audit of 2026-09-14), so step 2 proves the permission
prompt, not a received notification. Do not promise a notification arrives
until that is built.

## 5. Screenshots

Apple requires one set per size class. Minimum to pass review:

| Device | Pixels | Count |
|---|---|---|
| iPhone 6.7" (15 Pro Max) | 1290 × 2796 | 3 to 5 |
| iPhone 6.5" (11 Pro Max) | 1284 × 2778 or 1242 × 2688 | 3 to 5 |
| iPad Pro 12.9" (6th gen) | 2048 × 2732 | 3 to 5, only because `TARGETED_DEVICE_FAMILY = "1,2"` includes iPad |

Suggested order: resident home with an open request, the report-an-issue form
with a photo attached, the office pulse view, a contractor's job card, an
inspection report.

**Do not screenshot production.** The employee view shows real residents'
names and addresses. Run the app locally with `BUILDIUM_LIVE=false` and the
Supabase variables blanked so it falls back to the fictional demo data, and
screenshot that.

If iPad screenshots are a hassle, set `TARGETED_DEVICE_FAMILY = "1"` in
`project.pbxproj` (iPhone only) and Apple stops asking for them.

## 6. The review-account problem — needs a decision

Apple will not review an app they cannot get into, and a reviewer cannot receive
a sign-in link sent to a flemingrealty.org mailbox. So the review account must
use the password path, and it has to land somewhere that looks like a real,
working app, or it fails Guideline 4.2 for being empty.

| Option | Problem |
|---|---|
| Give them a staff account | Hands every resident's name, address and balance to an Apple reviewer |
| Match them to a real tenant | Same problem for one person, and that person never agreed to it |
| Leave them unmatched | They see "Pending assignment" and an empty app, which is exactly what 4.2 rejects |
| **Placeholder tenant on a vacant unit** | Clean. Ask Steve to add a tenant named "App Review" with email `appreview@flemingrealty.org` to any vacant unit in Buildium. The app matches it as a resident with a real unit and no real person behind it. Then set a password on that account and give Apple the details. |

The last row is the recommendation. It is a five-minute job for the office and
it keeps real people's data out of the review.

---

## 7. Google Play Console

Account: an **organization** account for D'Angelo Realty Group, Inc. (decided
2026-12-02), D-U-N-S 084866185 from the Apple enrollment. Organization accounts
are exempt from the 12-testers-for-14-days closed test that Google imposes on
personal accounts made after 13 Nov 2023. The legal name and address on the
Google payments profile must match the D-U-N-S record exactly, or Google gives
28 days to fix it before removing the app.

### Store listing

| Field | Value |
|---|---|
| App name (30) | `Stephen Fleming Realty` |
| Short description (80) | `Report repairs, track requests and see your lease. For Stephen Fleming Realty.` |
| Category | Business |
| Contact email (shown publicly) | inspections@dangelore.com |
| Website | `https://www.flemingrealty.org` |
| Privacy policy | `https://www.flemingrealty.org/privacy` |
| App icon | `store/play/icon-512.png` (512 × 512) |
| Feature graphic | `store/play/feature-graphic.png` (1024 × 500) |
| Phone screenshots | `store/play/screenshots/` (1080 × 1920; Play rejects anything longer than 2:1, so the 19.5:9 iPhone sets cannot be reused) |

**Full description** (4000). Differs from the App Store text in one place: the
Android build does not offer notifications yet (no Firebase project), so it
does not promise one at each step.

> The Stephen Fleming Realty app puts your rental in your pocket.
>
> RESIDENTS
> Report a maintenance problem in a few taps and attach a photo so the office
> sees exactly what you see. Follow it from reported to scheduled to done. See
> your lease, your balance and who to call, and open the Resident Center to pay
> rent.
>
> OWNERS
> See the properties you own, what's open on each of them, and your account
> balance held by the office.
>
> CONTRACTORS
> Jobs assigned to you, with the address, the unit, entry notes and a photo of
> the problem, so you turn up knowing what you're walking into.
>
> OFFICE STAFF
> The whole portfolio at a glance: urgent, open and completed work across every
> property, contractor assignment, inspections with photo reports, and a map of
> where today's work is.
>
> Everything in the app is the same system the office runs on, so a request made
> here is the same request the office sees, with nothing to re-key and nothing
> lost between a phone call and a ticket.
>
> Sign-in is by a code sent to your email. There is no password to remember.
> Use the email address the office has on file for you.
>
> This app is for tenants, owners, contractors and staff of Stephen Fleming
> Realty (D'Angelo Realty Group, Inc.), Mechanicsburg, PA.

### App content (Policy > App content)

| Form | Answer |
|---|---|
| Privacy policy | `https://www.flemingrealty.org/privacy` |
| Ads | No ads |
| App access | All or some functionality is restricted. Give the review account below |
| Content rating (IARC) | Category: Utility, Productivity, Communication or Other. Violence, sexuality, language, drugs, gambling: all No. "Can users interact or exchange content?" **Yes**: residents' requests and photos reach office staff and contractors. Nothing is shared publicly. "Shares user location?" No. Expected result: Everyone / PEGI 3 with a "Users Interact" note |
| Target audience | 18 and over only |
| News app | No |
| Government app | No |
| Financial features | My app doesn't provide any financial features (the Pay rent link opens Buildium's own site; no payment happens in the app) |
| Health | No health features |
| Advertising ID | No (no ads or analytics SDK; confirm the merged manifest has no `AD_ID` permission) |

**App access, review instructions** (password in `.env.local` as `ASC_DEMO_PASSWORD`, the same account Apple uses):

> This app is for tenants, owners, contractors and staff of a property
> management company in Pennsylvania. Accounts are matched to the company's
> records by email, so please use this review account.
>
> On the sign-in screen tap "Sign in with a password instead" and enter:
> Email: appreview@flemingrealty.org
> Password: (from .env.local)
>
> The account is a resident with fictional data. Try Home > Report an issue >
> Add a photo (camera or photo library), and Profile > Delete my account.

**Data safety:**

| Data type (Play's names) | Collected | Shared | Optional? | Purpose |
|---|---|---|---|---|
| Personal info: Name | Yes | No | Required | App functionality, Account management |
| Personal info: Email address | Yes | No | Required | App functionality, Account management |
| Personal info: Phone number | Yes | No | Optional | App functionality |
| Personal info: Address | Yes | No | Required | App functionality |
| Financial info: Other financial info (rent, balances) | Yes | No | Required | App functionality |
| Photos and videos: Photos | Yes | No | Optional | App functionality |
| App activity: Other user-generated content (maintenance requests) | Yes | No | Optional | App functionality |

- Encrypted in transit: **Yes** (HTTPS throughout).
- Users can request deletion: **Yes**. In-app at Profile > Delete my account.
- **Delete account URL** (required separately, must work without the app):
  `https://www.flemingrealty.org/support#delete-account`
- "Shared" means sent to a third party. Buildium, Supabase and Vercel process
  data on the company's behalf, which Google counts as service providers, not
  sharing.

### Build and signing

- `applicationId` `com.dangelore.flemingrealty`, `targetSdk` 36, `minSdk` 24.
- Enrol in **Play App Signing** (the default). Google holds the app signing
  key; we only hold the upload key, which Google can reset if it is lost.
- Upload keystore: `fleming-app/upload-keystore.jks` (gitignored, never commit:
  the repo is public), alias and passwords in `.env.local` as
  `ANDROID_KEY_ALIAS`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_PASSWORD`.
  Back the file up somewhere other than this laptop.
- Local build: `store/android-build.sh` (reads `.env.local`, signs, writes the
  `.aab`). Codemagic's `android-play` workflow is the alternative.
- Notifications are hidden on Android (`lib/pushClient.js`, state `hidden`)
  until there is a Firebase project, `android/app/google-services.json`, and an
  FCM sender in `lib/push.js`. Without Firebase, the push plugin crashes the app.
