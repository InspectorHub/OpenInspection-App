# OpenInspection Native Client UX Contract

This contract records only user-visible behavior verified in the native client. Business and server policy stays in the existing API and product sources.

## Business and design sources

| Area | Maintained source |
|---|---|
| Supported platforms, downloads, and minimum versions | `README.md` |
| Local development | `docs/guides/development.md` |
| Server setup and sign-in interaction | `src/ui/ServerSetup.tsx`, `src/ui/SignIn.tsx` |
| Signed-in work list and Settings entry | `src/ui/SignedIn.tsx`, `src/ui/Settings.tsx` |
| Bottom tabs, schedule, booking, inspection detail and report sending | `src/ui/TabBar.tsx`, `src/ui/CalendarScreen.tsx`, `src/ui/CreateInspection.tsx`, `src/ui/InspectionDetail.tsx`, `src/hub/api.ts` |
| Messages and their attachments, contacts and notifications | `src/ui/MessagesScreen.tsx`, `src/ui/ContactsScreen.tsx`, `src/ui/NotificationsScreen.tsx`, `src/hub/api.ts` |
| Recycle bin (trash) | `src/ui/TrashScreen.tsx`, `src/hub/api.ts` |
| Invoices and payments | `src/ui/InvoicesScreen.tsx`, `src/hub/api.ts` |
| On-site agreement signing | `src/ui/AgreementSign.tsx`, `src/ui/InspectionDetail.tsx`, `src/hub/api.ts` |
| Bottom tab bar, including the iOS native bar and its web fallback | `src/ui/TabBar.tsx`, `src/ui/native-tab-bar.ts`, `src/ui/SignedIn.tsx` |
| Push registration and notification taps | `src/platform/push.ts`, `src/platform/push-capacitor.ts`, `src/hub/api.ts` |
| Local publish and delivery confirmations | `src/platform/notifications.ts`, `src/ui/InspectionDetail.tsx` |
| Theme and language choice | `src/ui/appearance.ts`, `src/ui/settings/AppearanceSection.tsx` |
| Lock and local-data recovery | `src/ui/Locked.tsx`, `src/ui/ClearLocalDataControl.tsx` |
| Electron bridge and renderer origin | `electron/shared/ipc-contract.ts`, `electron/main/app-origin.ts` |
| Desktop renderer entry and composition | `index-electron.html`, `src/desktop/compose-desktop.ts` |

## Verified routes and flows

The app is a native single-window flow rather than a URL-routed website. A fresh install opens **Choose your server**. A valid server is reviewed before connection; sign-in opens the server's authorization page and returns to the app. A signed-in session opens the Work tab of a bottom-tab workbench (Work, Calendar, Messages, More). Field roles see the local offline work list on Work; staff see the online order list there, without download or editor actions. Calendar is the schedule (day or week) and an entry can be rescheduled to a new date and time; a blocked overlap says so. Where the server allows scheduling others, the same move can reassign the lead inspector, and the inspection detail offers the same reassignment; without that permission no picker is offered. Messages lists one conversation thread per contact, newest first, with unread counts; opening a thread marks it read, a reply posts into the same thread, a file can be attached to the conversation, and an attachment opens in the system viewer. Contacts (from More) — search by name, open one for how to reach them and their inspections, jump to their conversation, and add or edit a contact in the same dialog the web app shows (same fields and validation; an agent's email stays frozen). The recycle bin (from More) lists inspections deleted within the retention window; restoring brings one back exactly as it was, and deleting permanently erases it now behind the web app's confirmation. Both refuse clearly for a role the server refuses. Notifications (from More) list what the server flagged for this person; opening one about an inspection marks it read and opens that inspection, and Mark all read clears the rest. Invoices (from More) show status, total, what was received and what is still owed, and the charges, with the web app's payment actions: send the payment request, which emails the client the payment link, share that link, and the shared payments dialog — the ledger of recorded payments, recording money taken on site (cash, check, other offline methods) dated in the company's timezone, correcting a mistyped payment, and a confirm before an amount over the balance is recorded; no card details are entered in the app, recording refuses clearly offline and for a role without company finance, and creating or editing invoices stays in the web app. Profile and notifications (from More) edit the same server records as the web app: name, phone, email signature, timezone, date and clock shape, and which notifications arrive by email, text or in the app; what is always sent is listed with its reason and cannot be switched off. Signing the agreement on site from the inspection detail — the signer reads the pinned agreement text with the platform language disclosure beside it, picks who is signing when there is more than one signer, and draws their signature, recorded against the same envelope as the emailed link — booking a new inspection, rescheduling, reassigning, replying, saving a contact, restoring or permanently deleting from the recycle bin, the inspection detail page, sending or retracting a report, sending a payment request, recording or correcting a payment, and saving profile or notification choices are online actions that refuse clearly while offline, and the schedule and detail show their last saved copy, labelled as saved, when the server cannot be reached. A publish or a delivery finished in the app also confirms itself with a local notification where the system permission allows. With that permission granted, the device registers for push with the signed-in workspace, so a client message or an office alert can reach a closed app when the server has push credentials configured; without them nothing arrives and the in-app inbox works as before. Tapping a notification opens the inspection it names, or the notifications list. Settings is reached from More (and from the work list header) and returns through its Back control. When the offline lock applies, the lock screen offers the existing sign-in and local-data recovery paths. See the source table above and the manual device flow in `docs/guides/development.md`.

## Settings behavior

- Settings retains its current Sync, This device, Notifications, Photos not attached (when applicable), Your data, Account, and Open source sections, plus Appearance: theme (System, Light, Dark) and language (English, Spanish), both persisted on the device. The shell and the shared editor follow the language; older screens are still English-only and Settings says so.
- Capacitor/Android receives no desktop settings port, so the desktop section is absent there.
- Electron may receive the `DesktopSettingsPort` from `src/desktop/updater-port.ts`. That section shows the app version and a human-readable updater state, offers **Check for updates**, **Open log folder**, and **Open data folder**, and uses bridge methods rather than rendering local filesystem paths.
- When update state is disabled, the panel says exactly **Updates are turned off in this build** and the check action is disabled.
- The panel states exactly **Uploads continue only while InspectorHub is open.**

## Interaction rules

Use native buttons and labels with the shared field-ui theme and `src/ui/kit.tsx` variants. Preserve visible keyboard focus, disabled/busy state, and the established Settings heading hierarchy. The renderer is served from `https://localhost` under the Electron app's strict Content Security Policy; it accesses desktop facilities only through the validated preload bridge.
