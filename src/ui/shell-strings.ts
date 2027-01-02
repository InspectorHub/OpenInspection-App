import { useSyncExternalStore } from 'react';
import { getAppearance, subscribeAppearance, type AppLanguage } from './appearance';

/**
 * The workbench shell's own copy, in English and Spanish. The shared editor
 * carries its own catalogue (the same two languages); older screens that have
 * not been translated yet keep their English copy where they live, and
 * Settings says so. New shell copy goes here, never inline, so the two
 * languages cannot drift apart screen by screen.
 */
export interface ShellStrings {
  navLabel: string;
  tabWork: string;
  tabCalendar: string;
  tabMessages: string;
  tabMore: string;
  moreTitle: string;
  moreSettings: string;
  moreSettingsHint: string;
  role: string;
  server: string;
  messagesTitle: string;
  messagesBody: string;
  messagesNote: string;
  calendarTitle: string;
  calendarDay: string;
  calendarWeek: string;
  calendarToday: string;
  calendarPrevious: string;
  calendarNext: string;
  scheduleLoading: string;
  scheduleEmpty: string;
  scheduleSavedCopy: string;
  scheduleLoadFailed: string;
  retry: string;
  ordersTitle: string;
  ordersEmpty: string;
  newInspection: string;
  details: string;
  createTitle: string;
  createStepProperty: string;
  createStepCustomer: string;
  createStepServices: string;
  createStepTime: string;
  address: string;
  addressHint: string;
  template: string;
  templateHint: string;
  noTemplates: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  customerSearch: string;
  customerSearchHint: string;
  customerExisting: string;
  services: string;
  servicesHint: string;
  noServices: string;
  date: string;
  time: string;
  review: string;
  continueLabel: string;
  backLabel: string;
  createAction: string;
  creating: string;
  createOffline: string;
  createLoadFailed: string;
  addressTooShort: string;
  templateRequired: string;
  nameRequired: string;
  emailInvalid: string;
  createFailed: string;
  detailTitle: string;
  status: string;
  reportStatus: string;
  scheduled: string;
  client: string;
  inspector: string;
  agreement: string;
  payment: string;
  agreementNotRequired: string;
  agreementSigned: string;
  agreementWaiting: string;
  signOnSite: string;
  signOnSiteTitle: string;
  signDone: string;
  signNoTemplate: string;
  signLoadFailed: string;
  signFailed: string;
  signRefused: string;
  paymentNotRequired: string;
  paymentPaid: string;
  paymentPartial: string;
  paymentUnpaid: string;
  publish: string;
  retract: string;
  retractTitle: string;
  retractBody: string;
  sendReport: string;
  sendSms: string;
  cancel: string;
  deliveryRecords: string;
  noDeliveries: string;
  deliveriesUnavailable: string;
  detailSavedCopy: string;
  detailLoadFailed: string;
  openEditor: string;
  readinessReady: string;
  readinessBlocked: string;
  readinessBlockedOne: string;
  reportPublished: string;
  reportNotPublished: string;
  sentOk: string;
  sentOkOne: string;
  actionFailed: string;
  actionOffline: string;
  messagesEmpty: string;
  messagesLoading: string;
  messagesLoadFailed: string;
  messagesRefused: string;
  messagesUnread: string;
  messagesUnreadOne: string;
  conversationLoading: string;
  conversationLoadFailed: string;
  conversationEmpty: string;
  attachmentOpenFailed: string;
  youLabel: string;
  contactsTitle: string;
  contactsHint: string;
  contactsSearch: string;
  contactsSearchHint: string;
  contactsEmpty: string;
  contactsLoading: string;
  contactsLoadFailed: string;
  contactsRefused: string;
  contactTypeClient: string;
  contactTypeAgent: string;
  contactTypeOther: string;
  contactInspections: string;
  contactInspectionsOne: string;
  contactNoInspections: string;
  contactNotes: string;
  contactMessage: string;
  contactAdd: string;
  contactEdit: string;
  contactNameRequired: string;
  contactEmailInvalid: string;
  contactSaveFailed: string;
  contactEmailTaken: string;
  contactSaveRefused: string;
  trashTitle: string;
  trashHint: string;
  trashEmpty: string;
  trashLoading: string;
  trashLoadFailed: string;
  trashRefused: string;
  trashDeletedOn: string;
  trashDeletedBy: string;
  trashPurgeOn: string;
  trashRestore: string;
  trashRestoring: string;
  trashRestoreFailed: string;
  trashPurge: string;
  trashPurging: string;
  trashPurgeTitle: string;
  trashPurgeBody: string;
  trashPurgeFailed: string;
  notificationsTitle: string;
  notificationsHint: string;
  notificationsEmpty: string;
  notificationsLoading: string;
  notificationsLoadFailed: string;
  notificationsUnread: string;
  markAllRead: string;
  reschedule: string;
  rescheduleTitle: string;
  rescheduleSave: string;
  rescheduleSaving: string;
  rescheduleDone: string;
  rescheduleFailed: string;
  rescheduleConflict: string;
  newDate: string;
  newTime: string;
  notifyPublishedTitle: string;
  notifySentTitle: string;
  /** Lock-screen-safe notification body: never a client name or property address. */
  notifyGenericBody: string;
  appearanceTitle: string;
  theme: string;
  themeSystem: string;
  themeLight: string;
  themeDark: string;
  language: string;
  languageEnglish: string;
  languageSpanish: string;
  languagePartialNote: string;
  invoicesTitle: string;
  invoicesHint: string;
  invoicesEmpty: string;
  invoicesLoading: string;
  invoicesLoadFailed: string;
  invoicesRefused: string;
  invoiceAll: string;
  invoiceNumber: string;
  invoiceAmount: string;
  invoicePaidAmount: string;
  invoiceBalance: string;
  invoiceDue: string;
  invoiceSentOn: string;
  invoicePaidOn: string;
  invoiceLineItems: string;
  invoiceNotes: string;
  invoiceViewInspection: string;
  invoiceStatusDraft: string;
  invoiceStatusSent: string;
  invoiceStatusPartial: string;
  invoiceStatusPaid: string;
  invoiceStatusVoid: string;
  sendPaymentRequest: string;
  sendPaymentRequestTitle: string;
  sendPaymentRequestBody: string;
  paymentRequestSent: string;
  paymentRequestFailed: string;
  paymentRequestNoEmail: string;
  sharePaymentLink: string;
  paymentLinkCopied: string;
  paymentLinkUnavailable: string;
  invoicePayments: string;
  paymentsRefused: string;
  paymentLedgerLoadFailed: string;
  paymentRecorded: string;
  paymentCorrected: string;
  paymentRecordFailed: string;
  paymentCorrectFailed: string;
  paymentAmountInvalid: string;
  paymentDateInvalid: string;
  paymentReasonInvalid: string;
  paymentInvoiceVoid: string;
  paymentAlreadyCorrected: string;
  paymentCorrectionInvalid: string;
  paymentOverpaymentBody: string;
  reassign: string;
  reassignTitle: string;
  reassignSave: string;
  reassignDone: string;
  reassignFailed: string;
  reassignRefused: string;
  reassignConflict: string;
  inspectorUnassigned: string;
  accountTitle: string;
  accountHint: string;
  profileTitle: string;
  profileName: string;
  profileEmail: string;
  profilePhone: string;
  profileSignature: string;
  profileSignatureHint: string;
  profileTimezone: string;
  profileTimezoneHint: string;
  profileDateFormat: string;
  profileTimeFormat: string;
  formatCompany: string;
  profileSave: string;
  profileSaved: string;
  profileSaveFailed: string;
  profileLoadFailed: string;
  notifPrefsTitle: string;
  notifPrefsHint: string;
  notifAlwaysSent: string;
  notifAlwaysSentHint: string;
  notifYouChoose: string;
  notifPrefFailed: string;
  channelEmail: string;
  channelSms: string;
  channelInApp: string;
  channelPush: string;
  // Mobile workbench shell: top brand bar, drawer and the on-device overview.
  openMenu: string;
  openNotifications: string;
  close: string;
  menuTitle: string;
  drawerWorkspace: string;
  drawerWeb: string;
  drawerWebHint: string;
  drawerAccount: string;
  drawerSignOut: string;
  drawerDispatch: string;
  drawerMetrics: string;
  drawerTeam: string;
  overviewGreetingMorning: string;
  overviewGreetingAfternoon: string;
  overviewGreetingEvening: string;
  overviewOnDevice: string;
  statUpcoming: string;
  statInProgress: string;
  statNeedsAttention: string;
  statRecentReports: string;
  statusRequested: string;
  statusScheduled: string;
  statusConfirmed: string;
  statusInProgress: string;
  statusCompleted: string;
  statusCancelled: string;
  statusDraft: string;
  statusSent: string;
  statusDelivered: string;
  statusFailed: string;
  statusPending: string;
  statusUnknown: string;
  roleOwner: string;
  roleManager: string;
  roleStaff: string;
  roleUnknown: string;
  packagePasswordNotAccepted: string;
  packageExportSignInRequired: string;
  packageExportFailed: string;
  packageImportNoFile: string;
  packageImportCouldNotPickFile: string;
  packageImportSignInRequired: string;
  packageImportRevertFailed: string;
  packageImportFailed: string;
  packageJobBusy: string;
}

const EN: ShellStrings = {
  navLabel: 'Main',
  tabWork: 'Work',
  tabCalendar: 'Calendar',
  tabMessages: 'Messages',
  tabMore: 'More',
  moreTitle: 'More',
  moreSettings: 'Settings',
  moreSettingsHint: 'Sync, appearance, language, your data and account.',
  role: 'Role',
  server: 'Server',
  messagesTitle: 'Messages',
  messagesBody: 'Conversations with clients and agents, newest first.',
  messagesNote: 'What was sent for an inspection — report emails and texts — is listed under Delivery records on its detail page.',
  calendarTitle: 'Calendar',
  calendarDay: 'Day',
  calendarWeek: 'Week',
  calendarToday: 'Today',
  calendarPrevious: 'Previous',
  calendarNext: 'Next',
  scheduleLoading: 'Loading the schedule…',
  scheduleEmpty: 'No inspections scheduled here.',
  scheduleSavedCopy: 'Saved copy from {when}. Connect to the internet to refresh it.',
  scheduleLoadFailed: 'The schedule could not be loaded. Check your connection and try again.',
  retry: 'Try again',
  ordersTitle: 'Orders',
  ordersEmpty: 'No upcoming inspections. Book one with New inspection.',
  newInspection: 'New inspection',
  details: 'Details',
  createTitle: 'New inspection',
  createStepProperty: 'Property',
  createStepCustomer: 'Customer',
  createStepServices: 'Services',
  createStepTime: 'Time',
  address: 'Property address',
  addressHint: 'Street address of the property to inspect.',
  template: 'Template',
  templateHint: 'The report template this inspection is built from.',
  noTemplates: 'No templates are available on this server yet. Add one in the web app first.',
  customerName: 'Customer name',
  customerEmail: 'Customer email (optional)',
  customerPhone: 'Customer phone (optional)',
  customerSearch: 'Find an existing customer',
  customerSearchHint: 'Search by name, or fill in the customer below.',
  customerExisting: 'Using the existing customer {name}.',
  services: 'Services',
  servicesHint: 'Optional. Pick what was booked.',
  noServices: 'No services are set up on this server.',
  date: 'Date',
  time: 'Time',
  review: 'Check the details, then create the inspection.',
  continueLabel: 'Continue',
  backLabel: 'Back',
  createAction: 'Create inspection',
  creating: 'Creating…',
  createOffline: 'You are offline. Booking a new inspection needs a connection — reconnect and try again.',
  createLoadFailed: 'Templates and services could not be loaded. Check your connection and try again.',
  addressTooShort: 'Enter the property address (at least 5 characters).',
  templateRequired: 'Choose a template.',
  nameRequired: 'Enter the customer name.',
  emailInvalid: 'That email address does not look right.',
  createFailed: 'The inspection could not be created. Check the details and try again.',
  detailTitle: 'Inspection details',
  status: 'Status',
  reportStatus: 'Report',
  scheduled: 'Scheduled',
  client: 'Customer',
  inspector: 'Inspector',
  agreement: 'Agreement',
  payment: 'Payment',
  agreementNotRequired: 'Not required',
  agreementSigned: 'Signed',
  agreementWaiting: 'Waiting for signature',
  signOnSite: 'Sign agreement on site',
  signOnSiteTitle: 'Sign the agreement on site',
  signDone: 'Agreement signed.',
  signNoTemplate: 'No agreement template exists yet. Create one in Settings on the web before collecting signatures.',
  signLoadFailed: 'The agreement could not be loaded. Check your connection and try again.',
  signFailed: 'Signing failed. Please try again.',
  signRefused: 'Signing on site is not available for your account on this inspection. An owner, manager or the inspector on the job can collect the signature.',
  paymentNotRequired: 'Not required',
  paymentPaid: 'Paid',
  paymentPartial: 'Partly paid',
  paymentUnpaid: 'Unpaid',
  publish: 'Publish report',
  retract: 'Retract report',
  retractTitle: 'Retract this report?',
  retractBody: 'Clients and agents lose access at once and the report goes back to a draft. You can publish it again later.',
  sendReport: 'Send report by email',
  sendSms: 'Send a text message',
  cancel: 'Cancel',
  deliveryRecords: 'Delivery records',
  noDeliveries: 'Nothing has been sent for this inspection yet.',
  deliveriesUnavailable: 'Delivery records could not be loaded for this account.',
  detailSavedCopy: 'Saved copy from {when}. Connect to the internet to refresh it.',
  detailLoadFailed: 'This inspection could not be loaded. Check your connection and try again.',
  openEditor: 'Open in editor',
  readinessReady: 'Ready to publish.',
  readinessBlocked: '{count} items must be finished before publishing.',
  readinessBlockedOne: '1 item must be finished before publishing.',
  reportPublished: 'Published',
  reportNotPublished: 'Not published yet',
  sentOk: 'Sent to {count} recipients.',
  sentOkOne: 'Sent to 1 recipient.',
  actionFailed: 'That did not work. Check your connection and try again.',
  actionOffline: 'You are offline. This needs a connection — reconnect and try again.',
  messagesEmpty: 'No conversations yet. When a client or agent writes, it shows here.',
  messagesLoading: 'Loading conversations…',
  messagesLoadFailed: 'Conversations could not be loaded. Check your connection and try again.',
  messagesRefused: 'Messages are not available for your role. Use the web app for conversations.',
  messagesUnread: '{count} unread',
  messagesUnreadOne: '1 unread',
  conversationLoading: 'Loading the conversation…',
  conversationLoadFailed: 'This conversation could not be loaded. Check your connection and try again.',
  conversationEmpty: 'No messages yet. Write the first one below.',
  attachmentOpenFailed: 'That attachment could not be opened. Check your connection and try again.',
  youLabel: 'You',
  contactsTitle: 'Contacts',
  contactsHint: 'Clients, agents and other people on your inspections.',
  contactsSearch: 'Search contacts',
  contactsSearchHint: 'Search by name.',
  contactsEmpty: 'No contacts match.',
  contactsLoading: 'Loading contacts…',
  contactsLoadFailed: 'Contacts could not be loaded. Check your connection and try again.',
  contactsRefused: 'Contacts are not available for your role. Use the web app for contacts.',
  contactTypeClient: 'Client',
  contactTypeAgent: 'Agent',
  contactTypeOther: 'Other',
  contactInspections: '{count} inspections',
  contactInspectionsOne: '1 inspection',
  contactNoInspections: 'No inspections for this contact yet.',
  contactNotes: 'Notes',
  contactMessage: 'Message',
  contactAdd: 'Add Contact',
  contactEdit: 'Edit contact',
  contactNameRequired: 'Name is required',
  contactEmailInvalid: 'Enter a valid email',
  contactSaveFailed: 'The contact could not be saved. Check your connection and try again.',
  contactEmailTaken: 'Another contact in your company already uses that email address.',
  contactSaveRefused: 'Saving contacts is not available for your role. Use the web app for contacts.',
  trashTitle: 'Recycle bin',
  trashHint: 'Deleted inspections stay here for {days} days. Restore one to bring it back exactly as it was, or delete it permanently now. After {days} days it is erased for good, with its photos and files.',
  trashEmpty: 'The recycle bin is empty.',
  trashLoading: 'Loading the recycle bin…',
  trashLoadFailed: 'The recycle bin could not be loaded. Check your connection and try again.',
  trashRefused: 'The recycle bin is not available for your role. Use the web app for deleted inspections.',
  trashDeletedOn: 'Deleted {date}',
  trashDeletedBy: 'Deleted {date} by {name}',
  trashPurgeOn: 'Permanently erased {date}',
  trashRestore: 'Restore',
  trashRestoring: 'Restoring…',
  trashRestoreFailed: 'The inspection could not be restored. Try again.',
  trashPurge: 'Delete permanently',
  trashPurging: 'Deleting…',
  trashPurgeTitle: 'Delete this inspection permanently?',
  trashPurgeBody: 'This erases the inspection and everything stored with it — findings, photos and files, reports, invoice, agreements and messages — right now. Signer records and signing audit entries are kept. It cannot be undone.',
  trashPurgeFailed: 'The inspection could not be deleted. Try again.',
  notificationsTitle: 'Notifications',
  notificationsHint: 'What the server has flagged for you.',
  notificationsEmpty: 'Nothing here yet.',
  notificationsLoading: 'Loading notifications…',
  notificationsLoadFailed: 'Notifications could not be loaded. Check your connection and try again.',
  notificationsUnread: 'Unread',
  markAllRead: 'Mark all read',
  reschedule: 'Reschedule',
  rescheduleTitle: 'Reschedule {address}',
  rescheduleSave: 'Save new time',
  rescheduleSaving: 'Saving…',
  rescheduleDone: 'Rescheduled. The schedule below is up to date.',
  rescheduleFailed: 'That did not work. Check the date and your connection, then try again.',
  rescheduleConflict: 'That time overlaps other work and your company blocks overlapping bookings. Pick another time.',
  newDate: 'New date',
  newTime: 'New time',
  notifyPublishedTitle: 'Report published',
  notifySentTitle: 'Report sent',
  notifyGenericBody: 'Open the app to see the details.',
  appearanceTitle: 'Appearance',
  theme: 'Theme',
  themeSystem: 'System',
  themeLight: 'Light',
  themeDark: 'Dark',
  language: 'Language',
  languageEnglish: 'English',
  languageSpanish: 'Spanish',
  languagePartialNote: 'The tabs, schedule, booking, inspection details and the editor follow this language. Some older screens are still English only.',
  invoicesTitle: 'Invoices',
  invoicesHint: 'What clients owe, newest first. Payments received on site can be recorded here; creating and editing invoices stays in the web app.',
  invoicesEmpty: 'No invoices yet.',
  invoicesLoading: 'Loading invoices…',
  invoicesLoadFailed: 'Invoices could not be loaded. Check your connection and try again.',
  invoicesRefused: 'Invoices are not available for your role. Use the web app for company finances.',
  invoiceAll: 'All',
  invoiceNumber: 'Invoice {number}',
  invoiceAmount: 'Total',
  invoicePaidAmount: 'Received',
  invoiceBalance: 'Still owed',
  invoiceDue: 'Due',
  invoiceSentOn: 'Sent',
  invoicePaidOn: 'Paid',
  invoiceLineItems: 'Charges',
  invoiceNotes: 'Notes',
  invoiceViewInspection: 'View inspection',
  invoiceStatusDraft: 'Draft',
  invoiceStatusSent: 'Sent',
  invoiceStatusPartial: 'Partly paid',
  invoiceStatusPaid: 'Paid',
  invoiceStatusVoid: 'Void',
  sendPaymentRequest: 'Send payment request',
  sendPaymentRequestTitle: 'Send a payment request?',
  sendPaymentRequestBody: 'The client is emailed a link to pay this invoice online. No card details are entered in this app.',
  paymentRequestSent: 'Payment request sent. The client has the payment link by email.',
  paymentRequestFailed: 'The payment request could not be sent. It may already be paid, or the inspection may have no amount or client email yet.',
  paymentRequestNoEmail: 'Add a client email before sending a payment request.',
  sharePaymentLink: 'Share payment link',
  paymentLinkCopied: 'Payment link copied.',
  paymentLinkUnavailable: 'No payment link yet. Send the payment request first, then the link can be shared.',
  invoicePayments: 'Payments',
  paymentsRefused: 'Recording payments is not available for your role. Use the web app for company finances.',
  paymentLedgerLoadFailed: 'The recorded payments could not be loaded. Nothing was changed — check your connection and try again.',
  paymentRecorded: 'Payment recorded.',
  paymentCorrected: 'Correction recorded.',
  paymentRecordFailed: 'That payment could not be recorded. Nothing was changed — check your connection and try again.',
  paymentCorrectFailed: 'That correction could not be recorded. Nothing was changed — check your connection and try again.',
  paymentAmountInvalid: 'Enter an amount greater than zero.',
  paymentDateInvalid: 'Enter the date the money was received.',
  paymentReasonInvalid: 'Say why the original figure was wrong.',
  paymentInvoiceVoid: 'This invoice is void, so it cannot take a payment.',
  paymentAlreadyCorrected: 'That payment has already been corrected.',
  paymentCorrectionInvalid: 'A correction must lower the recorded amount.',
  paymentOverpaymentBody: 'This amount is more than what is still owed on this invoice. Record it only if the client really paid that much.',
  reassign: 'Reassign',
  reassignTitle: 'Reassign inspector',
  reassignSave: 'Save inspector',
  reassignDone: 'Inspector updated.',
  reassignFailed: 'That did not work. Check your connection and try again.',
  reassignRefused: 'Reassigning is not available for your role. An owner or manager can change who works this job.',
  reassignConflict: 'That inspector already has overlapping work and your company blocks overlapping bookings.',
  inspectorUnassigned: 'Unassigned',
  accountTitle: 'Profile and notifications',
  accountHint: 'Your name and phone on reports and emails, and what the server sends you.',
  profileTitle: 'Your profile',
  profileName: 'Name',
  profileEmail: 'Email',
  profilePhone: 'Phone',
  profileSignature: 'Email signature',
  profileSignatureHint: 'Add your business-card footer to outbound emails.',
  profileTimezone: 'Timezone',
  profileTimezoneHint: 'For example America/New_York. Leave empty to use the company timezone.',
  profileDateFormat: 'Date format',
  profileTimeFormat: 'Clock',
  formatCompany: 'Company setting',
  profileSave: 'Save profile',
  profileSaved: 'Profile saved.',
  profileSaveFailed: 'The profile could not be saved. Check the timezone and try again.',
  profileLoadFailed: 'Your profile could not be loaded. Check your connection and try again.',
  notifPrefsTitle: 'What we send you',
  notifPrefsHint: 'These follow you to every device. They are the same choices as in the web app.',
  notifAlwaysSent: 'Always sent',
  notifAlwaysSentHint: 'These cannot be switched off.',
  notifYouChoose: 'Your choice',
  notifPrefFailed: 'That change could not be saved. Check your connection and try again.',
  channelEmail: 'Email',
  channelSms: 'Text',
  channelInApp: 'In app',
  channelPush: 'Push',
  openMenu: 'Open menu',
  openNotifications: 'Open notifications',
  close: 'Close',
  menuTitle: 'Workspace',
  drawerWorkspace: 'WORKSPACE',
  drawerWeb: 'WEB',
  drawerWebHint: 'Opens in your browser',
  drawerAccount: 'Account',
  drawerSignOut: 'Sign out',
  drawerDispatch: 'Dispatch',
  drawerMetrics: 'Metrics',
  drawerTeam: 'Team',
  overviewGreetingMorning: 'Good morning',
  overviewGreetingAfternoon: 'Good afternoon',
  overviewGreetingEvening: 'Good evening',
  overviewOnDevice: 'On this device',
  statUpcoming: 'UPCOMING',
  statInProgress: 'IN PROGRESS',
  statNeedsAttention: 'NEEDS ATTENTION',
  statRecentReports: 'RECENT REPORTS',
  statusRequested: 'Requested',
  statusScheduled: 'Scheduled',
  statusConfirmed: 'Confirmed',
  statusInProgress: 'In progress',
  statusCompleted: 'Completed',
  statusCancelled: 'Cancelled',
  statusDraft: 'Draft',
  statusSent: 'Sent',
  statusDelivered: 'Delivered',
  statusFailed: 'Failed',
  statusPending: 'Pending',
  statusUnknown: 'Status unknown',
  roleOwner: 'Owner',
  roleManager: 'Manager',
  roleStaff: 'Office staff',
  roleUnknown: 'Team member',
  packagePasswordNotAccepted: 'That password was not accepted. Check it and try again.',
  packageExportSignInRequired: 'A password and an active sign-in are required.',
  packageExportFailed: 'The export could not be completed. Try again.',
  packageImportNoFile: 'Choose a package file first.',
  packageImportCouldNotPickFile: 'The file could not be chosen. Try again.',
  packageImportSignInRequired: 'Sign in again, then try the import again.',
  packageImportRevertFailed: 'The import could not be undone. Try again.',
  packageImportFailed: 'The import could not be completed. Try again.',
  packageJobBusy: 'Another data package operation is already in progress. Wait for it to finish, then try again.',
};

const ES: ShellStrings = {
  navLabel: 'Principal',
  tabWork: 'Trabajo',
  tabCalendar: 'Calendario',
  tabMessages: 'Mensajes',
  tabMore: 'Más',
  moreTitle: 'Más',
  moreSettings: 'Ajustes',
  moreSettingsHint: 'Sincronización, apariencia, idioma, tus datos y tu cuenta.',
  role: 'Rol',
  server: 'Servidor',
  messagesTitle: 'Mensajes',
  messagesBody: 'Conversaciones con clientes y agentes, las más recientes primero.',
  messagesNote: 'Lo que se envió para una inspección — correos y mensajes de texto del informe — aparece en Registros de entrega, en su página de detalles.',
  calendarTitle: 'Calendario',
  calendarDay: 'Día',
  calendarWeek: 'Semana',
  calendarToday: 'Hoy',
  calendarPrevious: 'Anterior',
  calendarNext: 'Siguiente',
  scheduleLoading: 'Cargando el horario…',
  scheduleEmpty: 'No hay inspecciones programadas aquí.',
  scheduleSavedCopy: 'Copia guardada de {when}. Conéctate a internet para actualizarla.',
  scheduleLoadFailed: 'No se pudo cargar el horario. Revisa tu conexión e inténtalo de nuevo.',
  retry: 'Intentar de nuevo',
  ordersTitle: 'Pedidos',
  ordersEmpty: 'No hay inspecciones próximas. Reserva una con Nueva inspección.',
  newInspection: 'Nueva inspección',
  details: 'Detalles',
  createTitle: 'Nueva inspección',
  createStepProperty: 'Propiedad',
  createStepCustomer: 'Cliente',
  createStepServices: 'Servicios',
  createStepTime: 'Hora',
  address: 'Dirección de la propiedad',
  addressHint: 'Dirección de la propiedad que se va a inspeccionar.',
  template: 'Plantilla',
  templateHint: 'La plantilla de informe con la que se crea esta inspección.',
  noTemplates: 'Aún no hay plantillas disponibles en este servidor. Agrega una primero en la app web.',
  customerName: 'Nombre del cliente',
  customerEmail: 'Correo del cliente (opcional)',
  customerPhone: 'Teléfono del cliente (opcional)',
  customerSearch: 'Buscar un cliente existente',
  customerSearchHint: 'Busca por nombre o completa los datos del cliente abajo.',
  customerExisting: 'Usando el cliente existente {name}.',
  services: 'Servicios',
  servicesHint: 'Opcional. Elige lo que se reservó.',
  noServices: 'No hay servicios configurados en este servidor.',
  date: 'Fecha',
  time: 'Hora',
  review: 'Revisa los datos y luego crea la inspección.',
  continueLabel: 'Continuar',
  backLabel: 'Atrás',
  createAction: 'Crear inspección',
  creating: 'Creando…',
  createOffline: 'Estás sin conexión. Reservar una inspección nueva necesita conexión: vuelve a conectarte e inténtalo de nuevo.',
  createLoadFailed: 'No se pudieron cargar las plantillas y los servicios. Revisa tu conexión e inténtalo de nuevo.',
  addressTooShort: 'Ingresa la dirección de la propiedad (al menos 5 caracteres).',
  templateRequired: 'Elige una plantilla.',
  nameRequired: 'Ingresa el nombre del cliente.',
  emailInvalid: 'Esa dirección de correo no parece correcta.',
  createFailed: 'No se pudo crear la inspección. Revisa los datos e inténtalo de nuevo.',
  detailTitle: 'Detalles de la inspección',
  status: 'Estado',
  reportStatus: 'Informe',
  scheduled: 'Programada',
  client: 'Cliente',
  inspector: 'Inspector',
  agreement: 'Acuerdo',
  payment: 'Pago',
  agreementNotRequired: 'No requerido',
  agreementSigned: 'Firmado',
  agreementWaiting: 'Esperando la firma',
  signOnSite: 'Firmar el acuerdo en el lugar',
  signOnSiteTitle: 'Firmar el acuerdo en el lugar',
  signDone: 'Acuerdo firmado.',
  signNoTemplate: 'Aún no hay una plantilla de acuerdo. Crea una en Configuración en la web antes de recoger firmas.',
  signLoadFailed: 'No se pudo cargar el acuerdo. Revisa tu conexión e inténtalo de nuevo.',
  signFailed: 'La firma falló. Inténtalo de nuevo.',
  signRefused: 'Firmar en el lugar no está disponible para tu cuenta en esta inspección. Un propietario, gerente o el inspector del trabajo puede recoger la firma.',
  paymentNotRequired: 'No requerido',
  paymentPaid: 'Pagado',
  paymentPartial: 'Pago parcial',
  paymentUnpaid: 'Sin pagar',
  publish: 'Publicar informe',
  retract: 'Retirar informe',
  retractTitle: '¿Retirar este informe?',
  retractBody: 'Los clientes y agentes pierden el acceso de inmediato y el informe vuelve a ser un borrador. Puedes publicarlo de nuevo más tarde.',
  sendReport: 'Enviar informe por correo',
  sendSms: 'Enviar un mensaje de texto',
  cancel: 'Cancelar',
  deliveryRecords: 'Registros de entrega',
  noDeliveries: 'Aún no se ha enviado nada para esta inspección.',
  deliveriesUnavailable: 'No se pudieron cargar los registros de entrega para esta cuenta.',
  detailSavedCopy: 'Copia guardada de {when}. Conéctate a internet para actualizarla.',
  detailLoadFailed: 'No se pudo cargar esta inspección. Revisa tu conexión e inténtalo de nuevo.',
  openEditor: 'Abrir en el editor',
  readinessReady: 'Listo para publicar.',
  readinessBlocked: 'Hay que terminar {count} elementos antes de publicar.',
  readinessBlockedOne: 'Hay que terminar 1 elemento antes de publicar.',
  reportPublished: 'Publicado',
  reportNotPublished: 'Aún no publicado',
  sentOk: 'Enviado a {count} destinatarios.',
  sentOkOne: 'Enviado a 1 destinatario.',
  actionFailed: 'Eso no funcionó. Revisa tu conexión e inténtalo de nuevo.',
  actionOffline: 'Estás sin conexión. Esto necesita conexión: vuelve a conectarte e inténtalo de nuevo.',
  messagesEmpty: 'Aún no hay conversaciones. Cuando un cliente o agente escriba, aparecerá aquí.',
  messagesLoading: 'Cargando conversaciones…',
  messagesLoadFailed: 'No se pudieron cargar las conversaciones. Revisa tu conexión e inténtalo de nuevo.',
  messagesRefused: 'Los mensajes no están disponibles para tu rol. Usa la app web para las conversaciones.',
  messagesUnread: '{count} sin leer',
  messagesUnreadOne: '1 sin leer',
  conversationLoading: 'Cargando la conversación…',
  conversationLoadFailed: 'No se pudo cargar esta conversación. Revisa tu conexión e inténtalo de nuevo.',
  conversationEmpty: 'Aún no hay mensajes. Escribe el primero abajo.',
  attachmentOpenFailed: 'No se pudo abrir ese adjunto. Revisa tu conexión e inténtalo de nuevo.',
  youLabel: 'Tú',
  contactsTitle: 'Contactos',
  contactsHint: 'Clientes, agentes y otras personas de tus inspecciones.',
  contactsSearch: 'Buscar contactos',
  contactsSearchHint: 'Busca por nombre.',
  contactsEmpty: 'Ningún contacto coincide.',
  contactsLoading: 'Cargando contactos…',
  contactsLoadFailed: 'No se pudieron cargar los contactos. Revisa tu conexión e inténtalo de nuevo.',
  contactsRefused: 'Los contactos no están disponibles para tu rol. Usa la app web para los contactos.',
  contactTypeClient: 'Cliente',
  contactTypeAgent: 'Agente',
  contactTypeOther: 'Otro',
  contactInspections: '{count} inspecciones',
  contactInspectionsOne: '1 inspección',
  contactNoInspections: 'Aún no hay inspecciones para este contacto.',
  contactNotes: 'Notas',
  contactMessage: 'Mensaje',
  contactAdd: 'Agregar contacto',
  contactEdit: 'Editar contacto',
  contactNameRequired: 'El nombre es obligatorio',
  contactEmailInvalid: 'Ingrese un correo electrónico válido',
  contactSaveFailed: 'No se pudo guardar el contacto. Revisa tu conexión e inténtalo de nuevo.',
  contactEmailTaken: 'Otro contacto de tu empresa ya usa esa dirección de correo.',
  contactSaveRefused: 'Guardar contactos no está disponible para tu rol. Usa la app web para los contactos.',
  trashTitle: 'Papelera de reciclaje',
  trashHint: 'Las inspecciones eliminadas permanecen aquí {days} días. Restaure una para recuperarla tal como estaba, o elimínela de forma permanente ahora. Después de {days} días se borra para siempre, con sus fotos y archivos.',
  trashEmpty: 'La papelera de reciclaje está vacía.',
  trashLoading: 'Cargando la papelera de reciclaje…',
  trashLoadFailed: 'No se pudo cargar la papelera de reciclaje. Revisa tu conexión e inténtalo de nuevo.',
  trashRefused: 'La papelera de reciclaje no está disponible para tu rol. Usa la app web para las inspecciones eliminadas.',
  trashDeletedOn: 'Eliminada el {date}',
  trashDeletedBy: 'Eliminada el {date} por {name}',
  trashPurgeOn: 'Se elimina de forma permanente el {date}',
  trashRestore: 'Restaurar',
  trashRestoring: 'Restaurando…',
  trashRestoreFailed: 'No se pudo restaurar la inspección. Inténtelo de nuevo.',
  trashPurge: 'Eliminar de forma permanente',
  trashPurging: 'Eliminando…',
  trashPurgeTitle: '¿Eliminar esta inspección de forma permanente?',
  trashPurgeBody: 'Esto borra ahora mismo la inspección y todo lo guardado con ella: hallazgos, fotos y archivos, informes, factura, acuerdos y mensajes. Los registros de los firmantes y de auditoría de firmas se conservan. No se puede deshacer.',
  trashPurgeFailed: 'No se pudo eliminar la inspección. Inténtelo de nuevo.',
  notificationsTitle: 'Notificaciones',
  notificationsHint: 'Lo que el servidor ha marcado para ti.',
  notificationsEmpty: 'Aún no hay nada aquí.',
  notificationsLoading: 'Cargando notificaciones…',
  notificationsLoadFailed: 'No se pudieron cargar las notificaciones. Revisa tu conexión e inténtalo de nuevo.',
  notificationsUnread: 'Sin leer',
  markAllRead: 'Marcar todo como leído',
  reschedule: 'Reprogramar',
  rescheduleTitle: 'Reprogramar {address}',
  rescheduleSave: 'Guardar la nueva hora',
  rescheduleSaving: 'Guardando…',
  rescheduleDone: 'Reprogramado. El horario de abajo está actualizado.',
  rescheduleFailed: 'Eso no funcionó. Revisa la fecha y tu conexión, luego inténtalo de nuevo.',
  rescheduleConflict: 'Esa hora se solapa con otro trabajo y tu empresa bloquea las reservas solapadas. Elige otra hora.',
  newDate: 'Nueva fecha',
  newTime: 'Nueva hora',
  notifyPublishedTitle: 'Informe publicado',
  notifySentTitle: 'Informe enviado',
  notifyGenericBody: 'Abre la app para ver los detalles.',
  appearanceTitle: 'Apariencia',
  theme: 'Tema',
  themeSystem: 'Sistema',
  themeLight: 'Claro',
  themeDark: 'Oscuro',
  language: 'Idioma',
  languageEnglish: 'Inglés',
  languageSpanish: 'Español',
  languagePartialNote: 'Las pestañas, el horario, la reserva, los detalles de la inspección y el editor siguen este idioma. Algunas pantallas anteriores aún están solo en inglés.',
  invoicesTitle: 'Facturas',
  invoicesHint: 'Lo que deben los clientes, lo más reciente primero. Los pagos recibidos en el sitio se pueden registrar aquí; crear y editar facturas sigue en la app web.',
  invoicesEmpty: 'Aún no hay facturas.',
  invoicesLoading: 'Cargando facturas…',
  invoicesLoadFailed: 'No se pudieron cargar las facturas. Revisa tu conexión e inténtalo de nuevo.',
  invoicesRefused: 'Las facturas no están disponibles para tu rol. Usa la app web para las finanzas de la empresa.',
  invoiceAll: 'Todas',
  invoiceNumber: 'Factura {number}',
  invoiceAmount: 'Total',
  invoicePaidAmount: 'Recibido',
  invoiceBalance: 'Aún se debe',
  invoiceDue: 'Vence',
  invoiceSentOn: 'Enviada',
  invoicePaidOn: 'Pagada',
  invoiceLineItems: 'Cargos',
  invoiceNotes: 'Notas',
  invoiceViewInspection: 'Ver inspección',
  invoiceStatusDraft: 'Borrador',
  invoiceStatusSent: 'Enviada',
  invoiceStatusPartial: 'Pago parcial',
  invoiceStatusPaid: 'Pagada',
  invoiceStatusVoid: 'Anulada',
  sendPaymentRequest: 'Enviar solicitud de pago',
  sendPaymentRequestTitle: '¿Enviar una solicitud de pago?',
  sendPaymentRequestBody: 'Se envía al cliente un enlace por correo para pagar esta factura en línea. En esta app no se ingresan datos de tarjeta.',
  paymentRequestSent: 'Solicitud de pago enviada. El cliente tiene el enlace de pago por correo.',
  paymentRequestFailed: 'No se pudo enviar la solicitud de pago. Puede que ya esté pagada, o que la inspección aún no tenga monto o correo del cliente.',
  paymentRequestNoEmail: 'Agrega un correo del cliente antes de enviar una solicitud de pago.',
  sharePaymentLink: 'Compartir enlace de pago',
  paymentLinkCopied: 'Enlace de pago copiado.',
  paymentLinkUnavailable: 'Aún no hay enlace de pago. Envía primero la solicitud de pago y luego podrás compartir el enlace.',
  invoicePayments: 'Pagos',
  paymentsRefused: 'Registrar pagos no está disponible para tu rol. Usa la app web para las finanzas de la empresa.',
  paymentLedgerLoadFailed: 'No se pudieron cargar los pagos registrados. No se cambió nada: revisa tu conexión e inténtalo de nuevo.',
  paymentRecorded: 'Pago registrado.',
  paymentCorrected: 'Corrección registrada.',
  paymentRecordFailed: 'No se pudo registrar ese pago. No se cambió nada: revisa tu conexión e inténtalo de nuevo.',
  paymentCorrectFailed: 'No se pudo registrar esa corrección. No se cambió nada: revisa tu conexión e inténtalo de nuevo.',
  paymentAmountInvalid: 'Ingresa un monto mayor que cero.',
  paymentDateInvalid: 'Ingresa la fecha en que se recibió el dinero.',
  paymentReasonInvalid: 'Di por qué la cifra original estaba mal.',
  paymentInvoiceVoid: 'Esta factura está anulada, así que no puede recibir un pago.',
  paymentAlreadyCorrected: 'Ese pago ya fue corregido.',
  paymentCorrectionInvalid: 'Una corrección debe reducir el monto registrado.',
  paymentOverpaymentBody: 'Este monto es mayor que lo que aún se debe en esta factura. Regístralo solo si el cliente realmente pagó esa cantidad.',
  reassign: 'Reasignar',
  reassignTitle: 'Reasignar inspector',
  reassignSave: 'Guardar inspector',
  reassignDone: 'Inspector actualizado.',
  reassignFailed: 'Eso no funcionó. Revisa tu conexión e inténtalo de nuevo.',
  reassignRefused: 'Reasignar no está disponible para tu rol. Un propietario o gerente puede cambiar quién hace este trabajo.',
  reassignConflict: 'Ese inspector ya tiene trabajo que se solapa y tu empresa bloquea las reservas solapadas.',
  inspectorUnassigned: 'Sin asignar',
  accountTitle: 'Perfil y notificaciones',
  accountHint: 'Tu nombre y teléfono en informes y correos, y lo que te envía el servidor.',
  profileTitle: 'Tu perfil',
  profileName: 'Nombre',
  profileEmail: 'Correo',
  profilePhone: 'Teléfono',
  profileSignature: 'Firma de correo',
  profileSignatureHint: 'Agrega tu pie de tarjeta de presentación a los correos salientes.',
  profileTimezone: 'Zona horaria',
  profileTimezoneHint: 'Por ejemplo America/New_York. Déjalo vacío para usar la zona horaria de la empresa.',
  profileDateFormat: 'Formato de fecha',
  profileTimeFormat: 'Reloj',
  formatCompany: 'Ajuste de la empresa',
  profileSave: 'Guardar perfil',
  profileSaved: 'Perfil guardado.',
  profileSaveFailed: 'No se pudo guardar el perfil. Revisa la zona horaria e inténtalo de nuevo.',
  profileLoadFailed: 'No se pudo cargar tu perfil. Revisa tu conexión e inténtalo de nuevo.',
  notifPrefsTitle: 'Lo que te enviamos',
  notifPrefsHint: 'Estas opciones te siguen en todos tus dispositivos. Son las mismas que en la app web.',
  notifAlwaysSent: 'Siempre se envía',
  notifAlwaysSentHint: 'Esto no se puede desactivar.',
  notifYouChoose: 'Tu elección',
  notifPrefFailed: 'No se pudo guardar ese cambio. Revisa tu conexión e inténtalo de nuevo.',
  channelEmail: 'Correo',
  channelSms: 'Texto',
  channelInApp: 'En la app',
  channelPush: 'Push',
  openMenu: 'Abrir menú',
  openNotifications: 'Abrir notificaciones',
  close: 'Cerrar',
  menuTitle: 'Espacio de trabajo',
  drawerWorkspace: 'ESPACIO DE TRABAJO',
  drawerWeb: 'WEB',
  drawerWebHint: 'Se abre en tu navegador',
  drawerAccount: 'Cuenta',
  drawerSignOut: 'Cerrar sesión',
  drawerDispatch: 'Despacho',
  drawerMetrics: 'Métricas',
  drawerTeam: 'Equipo',
  overviewGreetingMorning: 'Buenos días',
  overviewGreetingAfternoon: 'Buenas tardes',
  overviewGreetingEvening: 'Buenas noches',
  overviewOnDevice: 'En este dispositivo',
  statUpcoming: 'PRÓXIMAS',
  statInProgress: 'EN CURSO',
  statNeedsAttention: 'REQUIERE ATENCIÓN',
  statRecentReports: 'INFORMES RECIENTES',
  statusRequested: 'Solicitada',
  statusScheduled: 'Programada',
  statusConfirmed: 'Confirmada',
  statusInProgress: 'En curso',
  statusCompleted: 'Completada',
  statusCancelled: 'Cancelada',
  statusDraft: 'Borrador',
  statusSent: 'Enviado',
  statusDelivered: 'Entregado',
  statusFailed: 'Falló',
  statusPending: 'Pendiente',
  statusUnknown: 'Estado desconocido',
  roleOwner: 'Propietario',
  roleManager: 'Gerente',
  roleStaff: 'Personal de oficina',
  roleUnknown: 'Miembro del equipo',
  packagePasswordNotAccepted: 'Esa contraseña no fue aceptada. Revísela e inténtelo de nuevo.',
  packageExportSignInRequired: 'Se requieren una contraseña y una sesión activa.',
  packageExportFailed: 'No se pudo completar la exportación. Inténtelo de nuevo.',
  packageImportNoFile: 'Primero elija un archivo de paquete.',
  packageImportCouldNotPickFile: 'No se pudo elegir el archivo. Inténtelo de nuevo.',
  packageImportSignInRequired: 'Inicie sesión de nuevo y vuelva a intentar la importación.',
  packageImportRevertFailed: 'No se pudo deshacer la importación. Inténtelo de nuevo.',
  packageImportFailed: 'No se pudo completar la importación. Inténtelo de nuevo.',
  packageJobBusy: 'Otra operación de paquete de datos ya está en curso. Espere a que termine e inténtelo de nuevo.',
};

export const SHELL_STRINGS: Record<AppLanguage, ShellStrings> = { en: EN, es: ES };

/** Fills `{name}` placeholders; an unknown placeholder is left as written. */
export function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (whole, key: string) => values[key] ?? whole);
}

/** The shell copy in the chosen language; re-renders when the choice changes. */
export function useShellStrings(): ShellStrings {
  const language = useSyncExternalStore(subscribeAppearance, () => getAppearance().language);
  return SHELL_STRINGS[language];
}

export function useAppearance() {
  return useSyncExternalStore(subscribeAppearance, getAppearance);
}

/**
 * The role is server-supplied text; only a fixed localized label of ours
 * ever reaches the screen, and an unknown role gets the fixed unknown label.
 */
export function localizedRoleLabel(role: string, strings: ShellStrings): string {
  switch (role) {
    case 'owner':
      return strings.roleOwner;
    case 'manager':
      return strings.roleManager;
    case 'inspector':
      return strings.inspector;
    case 'staff':
      return strings.roleStaff;
    default:
      return strings.roleUnknown;
  }
}

/** The localized label for a server status word; an unknown status gets the fixed unknown label, never the raw enum. */
export function localizedStatusLabel(status: string, strings: ShellStrings): string {
  switch (status) {
    case '':
      return '';
    case 'requested':
      return strings.statusRequested;
    case 'scheduled':
      return strings.statusScheduled;
    case 'confirmed':
      return strings.statusConfirmed;
    case 'in_progress':
      return strings.statusInProgress;
    case 'completed':
    case 'done':
      return strings.statusCompleted;
    case 'cancelled':
    case 'canceled':
      return strings.statusCancelled;
    case 'draft':
      return strings.statusDraft;
    case 'published':
      return strings.reportPublished;
    case 'sent':
      return strings.statusSent;
    case 'delivered':
      return strings.statusDelivered;
    case 'failed':
    case 'bounced':
      return strings.statusFailed;
    case 'pending':
    case 'queued':
      return strings.statusPending;
    default:
      return strings.statusUnknown;
  }
}
