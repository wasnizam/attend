import type { GeoPoint, Timestamp } from 'firebase/firestore'
import type { Plan } from './plan'
import type { Purpose } from './purpose'

export type Role = 'lecturer' | 'admin'
export type UserStatus = 'active' | 'disabled'
export type SessionStatus = 'scheduled' | 'active' | 'ended'
/** mc = absent with a medical certificate. Like excused, it does not count against the student. */
export type AttendanceStatus = 'present' | 'late' | 'excused' | 'mc'

/** How a class is delivered. Online and hybrid sessions check in with a typed code. */
export type Delivery = 'in_person' | 'online' | 'hybrid'

/** What kind of class it is. Attendance is reported separately for each kind. */
export type ClassKind = 'lecture' | 'tutorial' | 'lab'

/** Optional labels a university uses to tell classes apart. */
export interface CourseDetails {
  kind?: ClassKind
  code?: string
  section?: string
  venue?: string
  delivery?: Delivery
  /** Zoom / Teams / Meet link for online and hybrid classes. Only the lecturer sees it. */
  meetingUrl?: string
}

/** Location check. flag = warn the lecturer only; block = refuse check-ins from too far away. */
export type GeoMode = 'flag' | 'block'

export interface Geofence {
  /** Where the class is held. */
  geoPoint?: GeoPoint | null
  /** How far from that point still counts as "here", in metres. */
  geoRadius?: number
  /** Cosine of the class's latitude, stored so the security rules can measure distance. */
  geoCos?: number
  geoMode?: GeoMode | null
}

/** A "still here?" presence check. It is open until expiresAt. */
export interface Checkpoint {
  n: number
  expiresAt: Timestamp
}

/** One weekly meeting of a class. */
export interface Slot {
  /** Date.getDay(): 0 = Sunday … 6 = Saturday */
  day: number
  startTime: string
  endTime: string
}

export interface UserProfile {
  id: string
  name: string
  email: string
  role: Role
  status: UserStatus
  organisationId: string
  createdAt: Timestamp | null
  /** Set when the person deleted their own account; it is removed within 30 days. */
  deletionRequested?: Timestamp | null
}

export interface Organisation {
  id: string
  /** What the organisation uses Dobry for. Missing means education. */
  purpose?: Purpose
  /** What they pay for. Missing means early access (everything open). */
  plan?: Plan
  /** When the 14-day Pro trial began. */
  trialStarted?: Timestamp | null
  /** Pro runs until this moment. Written by the payment webhook only. */
  paidUntil?: Timestamp | null
  /** Workplace Pro: staff covered by the paid tier. Lecturers: lecturers covered (the Faculty plan). */
  seats?: number
  /** Counted and written by the server only: lecturers who can sign in, and a workplace's staff. */
  usage?: { lecturers?: number; staff?: number }
  /** Workplace: shifts are switched on (several shifts, rotation, the shift plan). */
  shifts?: boolean
  /** Workplace: when a normal day's overtime starts (see buildPayroll). Missing means 'fullDay'. */
  otRule?: 'fullDay' | 'end'
  /** Workplace: the company's time zone (IANA name), so a report read from elsewhere can warn. */
  timezone?: string
  /** Where the organisation is, for public holidays; workplaces may stay open on them. */
  holidays?: { country: string; region?: string | null; open?: boolean } | null
  /** Workplace: a clock-in from a phone that is not the person's own is flagged, or refused. */
  phoneCheck?: 'flag' | 'block'
  /** Set by the owner of Dobry: nobody in the organisation can use the app until restored. */
  suspended?: boolean
  /** The owner of Dobry's private note about this customer. */
  ownerNote?: string
  /** Back office: labels, the team member who looks after them, and what they pay. */
  tags?: string[]
  accountManager?: string
  price?: { amount: number; currency: 'MYR' | 'USD'; cycle: 'month' | 'semester' | 'year' }
  /** Set by the payment server: the customer and subscription in Stripe, and the plan bought. */
  stripeCustomerId?: string
  stripeSubscriptionId?: string
  stripeStatus?: string
  stripePlanId?: string
  /** Set by the payment server while a card is failing; cleared when a payment goes through. */
  paymentFailure?: { at?: Timestamp; amount: number; currency: 'MYR' | 'USD'; attempt: number; nextTry?: Timestamp | null }
  /** They have cancelled: Pro runs to the end of what is paid, then stops. */
  stripeCancelAtPeriodEnd?: boolean
  /** A standing discount on what they pay, until a date (none = for as long as it lasts). */
  discount?: { kind: 'percent' | 'amount'; value: number; label: string; code?: string; until?: string } | null
  createdAt?: Timestamp | null
  /** Where the account came from, as the browser remembered it at sign-up (written by the server). */
  source?: { source: string; medium: string; campaign: string; landing: string; referrer: string }
  /** The owner stopped the follow-up tips (written by the unsubscribe link). */
  marketingOff?: boolean
  /** When each follow-up email went (written by the daily job). */
  followUps?: Record<string, Timestamp>
  name: string
  ownerId: string
  inviteCode: string
}

export interface Session extends CourseDetails, Geofence {
  /** Copied from the shift when the day is opened: see WeeklyClass. */
  graceMin?: number | null
  flexible?: boolean
  rotating?: boolean
  daysPerWeek?: number | null
  minStaff?: number | null
  breakMin?: number | null
  countEarly?: boolean
  phoneCheck?: 'flag' | 'block' | null
  /** Training: copied from the course when it goes live. See WeeklyClass.walkIns. */
  walkIns?: boolean
  id: string
  organisationId: string
  ownerId: string
  ownerName: string
  name: string
  description: string
  /** Local calendar date, YYYY-MM-DD */
  date: string
  /** HH:mm */
  startTime: string
  /** HH:mm */
  endTime: string
  expected: number | null
  mode: 'qr'
  /** Set when the session was started from a weekly timetable class. */
  classId?: string | null
  /** With no class list: the most people the plan lets check in. The security rules hold scans to it. */
  cap?: number | null
  /** The class whose student list this session checks IDs against, if any. */
  rosterId?: string | null
  status: SessionStatus
  token: string | null
  presentCount: number
  createdAt: Timestamp | null
  startedAt: Timestamp | null
  endedAt: Timestamp | null
  /** The QR stops accepting check-ins after this moment, even if nobody ends the session. */
  expiresAt: Timestamp | null
  /** Rotating QR: the code a scan must carry, and the one before it. Null when off. */
  qrCode?: string | null
  qrCodePrev?: string | null
  /** The presence check that is open (or was last opened), and how many there have been. */
  checkpoint?: Checkpoint | null
  checkpointCount?: number
  /** When each presence check closed (ms), in order: check 1 is index 0. */
  checkpointTimes?: number[]
}

/** Public, participant-readable summary stored at sessionLinks/{token}. */
/** Who is planned on which shift, for one staff list and one week. */
export interface ShiftPlan {
  id: string
  organisationId: string
  ownerId: string
  /** The staff list (the shift that keeps it). */
  rosterId: string
  /** The Monday the week starts on (YYYY-MM-DD). */
  week: string
  /** Staff key -> date -> shift ID, or 'off' for a rest day. A missing date is not planned. */
  cells: Record<string, Record<string, string>>
}

export interface SessionLink {
  token: string
  sessionId: string
  organisationId: string
  ownerId: string
  name: string
  date: string
  startTime: string
  endTime: string
  status: 'active' | 'ended'
  expiresAt: Timestamp
  venue?: string
  /** True while the rotating code is on: a check-in needs the code from a scan or typed in. */
  needsCode?: boolean
  checkpoint?: Checkpoint | null
  /** Set when the session checks location. The class's coordinates are never published. */
  geo?: GeoMode | null
  /** The organisation's purpose, so the check-in page uses the right words. */
  purpose?: Purpose
  rosterId?: string | null
  /** Workplace: "block" means only a person's own phone can clock them in. */
  phoneCheck?: 'flag' | 'block' | null
  /** Training: a course evaluation form the trainer is showing participants, or null. */
  evalUrl?: string | null
  /** Training: someone not on the approved list may still check in, and is flagged. */
  walkIns?: boolean
}

export interface AttendanceRecord {
  id: string
  sessionId: string
  organisationId: string
  ownerId: string
  sessionName: string
  date: string
  studentKey: string
  studentId: string
  studentName: string
  timestamp: Timestamp | null
  status: AttendanceStatus
  method?: 'qr' | 'manual'
  /** Who added a record by hand (method 'manual'). */
  markedBy?: string
  /** A random label for the phone that checked in. The same label on two people is worth a look. */
  device?: string
  /** A manager looked at a phone flag on this record and cleared it. */
  phoneChecked?: boolean
  /** Workplace: the manager allowed this person to leave early, and why. */
  earlyOk?: EarlyReason
  /** Workplace: half a day off, in the morning or the afternoon. */
  halfDay?: 'am' | 'pm'
  /** Training: checked in although the ID is not on the approved list (a walk-in or substitute). */
  offList?: boolean
  /** Training: the name the participant typed, kept only when it differs from the listed name. */
  typedName?: string
}

/** Training: where the trainer got to in setting up a course, and what they chose to leave out. */
export interface CourseSetup {
  done: boolean
  /** The trainer said the course has no pre-test and post-test. */
  noTests?: boolean
  /** The trainer said the course has no evaluation. */
  noEvaluation?: boolean
}

export type EarlyReason = 'clinic' | 'personal' | 'work' | 'other'

/** A class that repeats every week of a semester. It becomes a real session the day it is started. */
export interface WeeklyClass extends CourseDetails, Geofence {
  id: string
  organisationId: string
  ownerId: string
  ownerName: string
  name: string
  description: string
  /** Weekdays it runs on, as Date.getDay() numbers: 0 = Sunday … 6 = Saturday. */
  days: number[]
  /** Every weekly meeting. Older classes only have days + one time; use classSlots(). */
  slots?: Slot[]
  /**
   * The lecturer's own set-up for the class tools: the university export format, the letter
   * wording per language and the letterhead. Kept with the class so it follows them to every
   * device; a class without any uses the most recent one from their other classes.
   */
  tools?: ClassToolSettings
  /** First and last day of the semester (YYYY-MM-DD). The class only runs between them. */
  startDate?: string | null
  endDate?: string | null
  startTime: string
  endTime: string
  expected: number | null
  /** Number of students on the uploaded class list (0 or missing = no list). */
  rosterCount?: number
  /** Share of the semester's classes a student may miss before a warning, and before barring. */
  warnPct?: number
  barPct?: number
  /** Training: the share of the course hours a participant must attend. Missing means 75. */
  minPct?: number
  /** Training: people not on the approved list may check in, and are flagged. Missing means no. */
  walkIns?: boolean
  /** Training: the step-by-step course setup. Missing on courses made before it existed. */
  setup?: CourseSetup
  /** Training: the course evaluation form link last shown to participants, offered again next time. */
  evalUrl?: string
  /** Meetings that were called off: key is meetingKey(date, slot), value is the reason. */
  cancelled?: Record<string, string>
  /** Meetings that fall on a public holiday (meeting key → reason), kept by the holiday sync. */
  holidayKeys?: Record<string, string>
  /** Holiday meetings someone chose to hold anyway: the sync leaves them on. */
  holidayKept?: Record<string, boolean>
  /** What the holidays were last worked out from (see lib/holidays). */
  holidaySync?: string
  /** Classes: a scan this many minutes after the start counts as late. Missing means lateness is only marked by hand. */
  lateAfter?: number | null
  /** Students who joined late or dropped the course, by student key: classes outside these dates are not counted for them. */
  enrol?: Record<string, { from?: string; to?: string }>
  /** Workplace: minutes after the start before a clock-in counts as late. Missing means 10. */
  graceMin?: number | null
  /** Workplace: flexible hours, so nobody is ever late. */
  flexible?: boolean
  /** Workplace: people rotate between shifts, so who is missing from this one is not counted. */
  rotating?: boolean
  /** Workplace: use another shift's staff list instead of keeping its own. */
  rosterFrom?: string | null
  /** Workplace: how many days a week each person on this shift's list works. Used for people who rotate. */
  daysPerWeek?: number | null
  /** Workplace: fewer people than this clocked in raises a warning. */
  minStaff?: number | null
  /** Workplace: unpaid break in minutes, taken off any day longer than five hours. */
  breakMin?: number | null
  /** Workplace: time before the start counts as hours when someone arrives early. Off by default. */
  countEarly?: boolean
  createdAt: Timestamp | null
}

export interface ClassToolSettings {
  uni?: Record<string, unknown>
  letters?: Partial<Record<'en' | 'ms', Record<string, unknown>>>
  letterhead?: string
  /** When it was last changed (milliseconds), to pick the newest across classes. */
  at?: number
}
