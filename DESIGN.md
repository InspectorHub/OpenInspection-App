---
version: alpha
name: OpenInspection Native Client
description: The inspector mobile workbench: an offline-first field editor plus the online order, schedule and delivery tools around it, in a quiet, task-first interface.
colors:
  primary: "#6265f0"
  background: "#f8fafc"
  surface: "#ffffff"
  foreground: "#0f172a"
  mutedForeground: "#475569"
typography:
  sans:
    fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif"
  mono:
    fontFamily: "ui-monospace, 'SF Mono', Menlo, monospace"
rounded:
  button: "6px"
  input: "8px"
  card: "8px"
  modal: "12px"
  pill: "4px"
spacing:
  screen-gap: "1.5rem"
  section-gap: "0.75rem"
  card-padding: "0.875rem"
  settings-width: "42rem"
components:
  button-primary: { backgroundColor: "{colors.primary}", textColor: "{colors.surface}", rounded: "{rounded.button}", height: "2.75rem" }
  button-secondary: { backgroundColor: "{colors.surface}", textColor: "{colors.mutedForeground}", rounded: "{rounded.button}" }
  input: { backgroundColor: "{colors.surface}", textColor: "{colors.foreground}", rounded: "{rounded.input}" }
  notice: { backgroundColor: "{colors.background}", textColor: "{colors.mutedForeground}", rounded: "{rounded.card}", padding: "0.5rem 0.75rem" }
  screen: { backgroundColor: "{colors.background}", textColor: "{colors.foreground}", width: "{spacing.settings-width}", rounded: "{rounded.modal}" }
---

# OpenInspection Native Client Design

## Overview

### Creative North Star

This is the inspector's mobile workbench: the compact console an inspector returns to between site visits to see the day's work, open a job, book the next one, and send the finished report — with clear status, familiar controls, and reliable access to work saved on the device. The interface prioritizes a legible task path over decorative branding.

Two kinds of surface live here, and they behave differently on purpose:

- **The editor is offline-first.** Downloaded inspections open, edit and queue uploads with no network; the device copy is the working copy and sync reconciles it later. Nothing about the editor may start depending on a live connection.
- **The workbench around it is online-first with a read cache.** The calendar, the inspection detail page (status, agreement and payment gates, delivery records, on-site agreement signing), booking a new inspection, sending or retracting a report, messages and their attachments, contacts, notifications, invoices and payments, and the recycle bin read and write the server directly. Where a read can be shown stale without misleading — the schedule, an inspection's detail — the last good answer is cached on the device and shown, labelled as saved, when the server cannot be reached. Writes are never queued silently: offline, they say so and do nothing.

### Product context and register

- **Audience and primary job:** Inspectors and office staff running the day from a phone: today's work, the schedule, booking, report delivery, and offline field work. Owner, manager, inspector and staff accounts sign in; agent accounts do not (agents use the web report links).
- **Target market(s) and evidence:** The app is a public native client; see `README.md` and `docs/guides/development.md`.
- **Locale(s) and language policy:** English and Spanish. The shell (tabs, schedule, booking, detail, appearance settings) and the shared editor speak both; older screens are still English-only and say so in Settings until they are translated. Date presentation follows the app's existing locale helper in `src/platform/format-locale.ts`.
- **Usage scene:** Android and iOS phones and tablets plus a Windows desktop window, often used alongside inspection work and sometimes without a network. iOS is distributed invite-only through TestFlight (see `README.md` for availability); its screens are the same as Android's, not a separate design; the one native piece of chrome is the iOS tab bar (see Layout).
- **Register:** Product. Server setup, work, schedule, account, and recovery tasks use one shared interface across the Android, iOS, and desktop shells. The operation logic matches the web app: the same booking fields, the same publish readiness check, the same recipient rules for sending a report or a text — the phone is a smaller window on the same job, not a different workflow.
- **Memorable signature:** The work list and recovery actions remain available around local inspection data, including when offline; the bottom tabs put the schedule and delivery one tap from the work.
- **Restraint:** Keep settings compact and scannable. The Electron-only settings block uses the existing section rhythm and semantic theme tokens.
- **Anti-references:** Avoid marketing-page hero layouts, decorative dashboards, and status colors used without labels. The work tab's overview is a task-shaped count strip (four labelled numbers derived from the same on-device snapshot the list reads, each marked "on this device"), not a decorative dashboard — it reports what is next, in progress, needs attention and recently reported, with quiet tone bars rather than large color blocks.
- **Token ownership/runtime mapping:** The field-ui package theme remains the canonical source for semantic colors, radii, and shadows. This file records intent and a small subset of values; it does not generate CSS. Runtime mapping is `src/styles.css` importing `@inspectorhub/field-ui/theme.css`, with system-font overrides in `src/styles.css`; shared control conventions are in `src/ui/kit.tsx`. The send dialogs, the message thread, the contact dialog, the invoice cells, the payments dialog and the on-site agreement signing dialog are the shared `@inspectorhub/hub-ui` surfaces (on `@inspectorhub/shared-ui`), the same implementation as the web app, painting with the same tokens; the app supplies data, words and transport, and takes the packages from npm like field-ui (see the development guide).

## Colors

The light palette uses a cool slate app background, white content surface, dark readable text, and the field-ui indigo primary. The listed colors mirror the package's light scheme; borders and status tones remain owned by that package and are intentionally not duplicated here. Dark mode is selected through `html[data-color-scheme]` and preserves the same hierarchy with the package's dark values. The person chooses System, Light or Dark in Settings (persisted on the device); System follows the device setting, and the native system bars follow the resolved scheme. Do not add screen-local color values. Forced-colors mode uses the system highlight outline in `src/styles.css`.

## Typography

The native client deliberately overrides the package's web-font-first stacks with the operating-system system stack in `src/styles.css`. Headings use the same system family with a stronger weight and tighter tracking; body copy stays at the platform's 16px base; paths and technical values use the system monospace stack. Labels and actions use sentence case and familiar field-work terms.

## Layout

Above the bottom tabs, every signed-in tab carries a sticky **brand bar** (`src/ui/MobileHeader.tsx`): the InspectorHub mark and the tenant/company name on the left, a notifications bell with an unread badge and a hamburger on the right. The hamburger opens the **workbench drawer** (`src/ui/MobileDrawer.tsx`), a right sheet holding the web app's workspace links (Inspections, Calendar, Messages, Contacts, Invoices, plus Dispatch/Metrics/Team which open in the browser), System/Light/Dark theme and English/Spanish language controls, and the account block (email, role, tenant, Settings, sign out). The drawer is a pushed surface: while it is open the native tab bar hides, and it closes on Escape, backdrop tap or navigation. This keeps the mobile-web header language while the bottom tabs remain the primary navigation.

The **Work** tab opens with a small `HomeOverview` (`src/ui/HomeOverview.tsx`): a greeting with the tenant name and four on-device counts — UPCOMING, IN PROGRESS, NEEDS ATTENTION, RECENT REPORTS — derived from the single `WorkListSnapshot` the list below already reads (the list reports it through `onSnapshot`); no extra database read or server call is made. The counts are explicitly scoped "on this device" so they cannot be mistaken for a server-wide dashboard.

Signed in, the app is a bottom-tab workbench: **Work** (the offline work list, or for office staff the online order list), **Calendar** (the schedule, with rescheduling), **Messages** (one conversation thread per contact, with replies and attachments — a file uploads into the thread and sends as a message carrying it, and an attachment opens in the system viewer), and **More** (Contacts, Notifications, Invoices, the recycle bin, profile and notification choices, Settings, account, sign out). Unread message and notification counts ride on the tab bar as worded badges. Contacts can be added and edited in the app through the shared hub-ui contact dialog — the same form, fields and validation as the web app, saving to the same server routes; creating or editing invoices stays in the web app. The recycle bin restores a deleted inspection exactly as it was, or deletes it permanently behind the web app's confirmation, under the same server delete permission. An invoice offers the web app's payment actions — send the payment request (the client is emailed the payment link), share that link, and the shared payments dialog, where money taken on site (cash, check, other offline methods) is recorded against the same payment ledger the web app writes, dated in the company's timezone, with the same correction path and the same confirm before an amount over the balance is recorded — and no card details are ever entered in the app. The inspection detail can also collect the client's agreement signature on site — hand the device over, the signer reads the pinned agreement text (with the platform language disclosure beside it) and draws their signature, recorded against the same signing envelope and audit chain as the emailed link, online only and under the same may-act gate as sending the agreement. The calendar move and the inspection detail can also reassign the lead inspector, through the same schedule route the web dispatch board uses, offered only when the server allows this person to schedule others. Profile fields and notification choices write the same server records as the web app's profile settings. A publish or a delivery finished in the app confirms itself with a local notification where the system permission allows. True push, where the server reaches a closed app, registers this device with the signed-in workspace once the notification permission is granted (Android through FCM, iOS through APNs) — a grant in the ask, Settings or system Settings registers at once — and unregisters on sign-out and on clear-local-data; whether anything arrives is the server's side — with no push credentials configured there, registration still answers, Settings says the server is not set up to send push yet, and the in-app inbox is unaffected. A registration failure is shown in Settings with a retry rather than swallowed. A tapped notification marks its in-app twin read and opens what it names by entity type (an inspection, a conversation, Invoices, or the notifications list); a cold-start tap is queued until the workbench mounts, and a tap while the editor is open is held until the editor closes. Tabs are trimmed by role: staff see no download or editor actions, because their work is booking and delivery, not field capture. The editor and the booking flow are task surfaces above the tabs, each with a worded way back; the tab bar hides while they are open so a job fills the screen. Pushed detail and list surfaces keep the tab bar, and choosing a tab returns to that tab's root. On iOS the tab bar is the native UITabBar (Liquid Glass on iOS 26, the classic bar before it) with SF Symbol icons and worded labels; on Android it is a native Material-style bar from `@capgo/capacitor-native-navigation` (a floating capsule), which reports its height to the WebView so in-page touches keep working. Windows and web keep the web tab bar, also the fallback if a native bar is unavailable. The shared screen is a centered, single-column card on wider viewports and a full-width column on phones, with room left at the bottom for the tab bar. Existing screen and section gaps come from Tailwind's established spacing rhythm and `src/ui/kit.tsx`; settings remains a natural-height page that can scroll. A compact desktop settings section sits among the existing settings sections. The Electron shell uses the same renderer UI and theme as Android and iOS; only privileged folder actions and updater presentation are desktop-specific. Beyond that native tab bar, iOS adds no layout of its own: the same screens run in the Capacitor web view on iPhone and iPad, so safe-area insets, the on-screen keyboard and the room left for the native bar are the platform concerns, and there is no hardware or gesture back key to rely on (see "How a surface is left" below).

## Elevation & Depth

Static content relies on surface and border contrast. The existing screen card and modal/popover primitives may use the shared theme's subtle shadows. Do not introduce a new shadow token for desktop settings.

## Shapes

Buttons use the shared 6px radius; inputs and cards use 8px; modal surfaces use 12px; compact pills use 4px. These values are defined by `@inspectorhub/field-ui/theme.css`. Avoid one-off geometry in the desktop panel.

## Components

### Foundational visual states

Reuse `Button`, `Screen`, `Notice`, and section heading conventions from `src/ui/kit.tsx` and `src/ui/Settings.tsx`. Focus-visible uses the theme focus shadow plus a forced-colors outline. Busy controls preserve size and use the shared progress cursor; disabled actions remain visibly unavailable.

### Buttons and actions

Use the shared primary, secondary, quiet, and danger variants. Actions name their result, use real buttons, and keep folder access visually secondary to the inspection workflow.

### Navigation and data display

Screens have one first-level heading and settings sections use second-level headings. Long server addresses wrap; technical values use monospace where the existing screen does so. The web tab bar is a labelled navigation landmark with worded tabs (never icon-only), at least 44px tall, clear of the safe-area inset; the current tab is marked in text weight and colour and with `aria-current`, not colour alone. The iOS native tab bar carries the same worded labels with icons and system badges, and the system marks the current tab. Lists that came from the read cache say when they were saved. Status, gate and delivery states are worded badges with one meaning per colour, matching the web app's vocabulary.

### Forms and overlays

Forms use app-owned validation and the existing dialog primitives. No browser-native alert, confirm, or prompt UI is allowed. Destructive local-data clearing retains its existing confirmation flow.

**How a surface is left.** Every surface has a visible, worded exit, at least 44px tall; an icon alone is never the only way out, and iOS has no back key to fall back on.

- Full screens: a "‹ <screen it returns to>" link at the top left (`BackLink` in `src/ui/kit.tsx`), whose spoken name contains the visible text. A root screen has none.
- Informational dialogs: one primary "Close". No corner cross.
- Confirm and form dialogs: "Cancel" plus the named action. A different cancel word ("Not now", "Keep my data") only where it says what happens to the thing asked about.
- Finishing a task flow (an import result, a copied-out section) ends with "Done"; "Close" is for reading-only surfaces.
- Notices: "Dismiss" only when the dismissal is remembered. Toasts leave by themselves.
- Escape and the Android back key close every overlay. A tap on the backdrop closes it too, except while its action runs and in confirms that guard unsaved data. Screens that have a place to go back to answer the back key with that place, never with leaving the app.

### Iconography

The host UI uses text labels and small inline glyphs rather than a separate icon package. Icon-like glyphs remain decorative when a text label is available.

### Motion

Routine navigation is immediate. Follow system reduced-motion behavior already provided by shared styles; motion must not delay access to local work.

### Content and data visualization

Write short, direct copy in the chosen language. Use the exact action name again in feedback, and explain offline or recovery consequences where the existing workflow does.

## Do's and Don'ts

- **Do:** Preserve the same Settings hierarchy and theme tokens across Android, iOS, and Electron.
- **Do:** Keep local-data and log-folder access explicit and open those folders through the desktop bridge.
- **Don't:** Add private service strategy or a second color/font/radius system to the public app.
- **Don't:** Hide important status behind hover, color alone, or a narrow desktop-only control.
