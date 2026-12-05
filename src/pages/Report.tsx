import { shownId } from '../lib/participantDetails'
import { Fragment, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { AssessmentPanel } from '../components/Assessment'
import { SurveyPanel } from '../components/Survey'
import { STATUS_LABEL } from '../components/AttendanceList'
import { AttendanceTrend, LevelBar, LevelTag } from '../components/charts'
import { CertificatesPanel } from '../components/Certificates'
import { SessionMessages } from '../components/SessionMessages'
import { nextMeeting } from '../lib/messages'
import { LettersPanel, UniExportPanel } from '../components/ClassTools'
import { Paid, UpgradeNote, allowedOrTell } from '../components/Paid'
import { Button, Card, EmptyState, ErrorNote, PageLoader, Stat } from '../components/ui'
import { setEnrolment, setLateAfter, setMinPct, setThresholds } from '../data/classes'
import { useProfile } from '../hooks/useAuth'
import { useClassReport } from '../hooks/useClassReport'
import { useMyClasses } from '../hooks/useClasses'
import { downloadCsv, slug } from '../lib/csv'
import { courseLine, effectiveStatus, formatDate, formatDuration, formatPercent, isoDate } from '../lib/format'
import { locale, t } from '../lib/i18n'
import { allows } from '../lib/plan'
import { has } from '../lib/purpose'
import { type ClassReport, DEFAULT_BAR, DEFAULT_MIN, DEFAULT_WARN, STREAK_FLAG, type StudentRow, counts } from '../lib/report'
import type { PdfSection } from '../lib/reportPdf'
import type { AttendanceStatus, WeeklyClass } from '../lib/types'

const VIEWS = ['students', 'monthly', 'sheet', 'sessions'] as const
type View = (typeof VIEWS)[number]
const VIEW_LABEL: Record<View, string> = { students: 'Students', monthly: 'Monthly', sheet: 'Attendance sheet', sessions: 'Sessions' }

/** "2026-10" -> "Oct 2026" */
const monthLabel = (key: string) =>
  new Date(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1, 1).toLocaleDateString(locale(), { month: 'short', year: 'numeric' })

// One letter per cell on the sheet; the legend under it spells them out.
const MARK: Record<AttendanceStatus | 'absent', [string, string]> = {
  present: ['✓', 'text-good'],
  late: ['L', 'text-[#b25e00]'],
  excused: ['E', 'text-slate-500'],
  mc: ['MC', 'text-sky-700'],
  absent: ['✗', 'text-bad'],
}

const csvCell = (v: string | number) => {
  const text = /^[=+\-@]/.test(String(v)) ? `'${v}` : String(v)
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}
const toCsv = (lines: (string | number)[][]) => lines.map((l) => l.map(csvCell).join(',')).join('\r\n') + '\r\n'

export function Report() {
  const { classId } = useParams()
  const classes = useMyClasses()
  if (classes.loading) return <PageLoader />
  const cls = classes.data?.find((c) => c.id === classId)
  // The lecturer's set-up for the tools: this class's, else the newest from their other classes.
  const savedTools = cls?.tools ?? [...(classes.data ?? [])].filter((c) => c.tools).sort((a, b) => (b.tools?.at ?? 0) - (a.tools?.at ?? 0))[0]?.tools
  if (!cls) {
    return (
      <EmptyState
        title={t('Class not found')}
        text={t('It may have been removed from your timetable.')}
        action={<Link to="/app/reports" className="font-medium text-accent">{t('Back to reports')}</Link>}
      />
    )
  }
  return <ClassReportView key={cls.id} cls={cls} savedTools={savedTools} />
}

/** One class across the semester: who needs a warning, how each session went, and the sheet the faculty asks for. */
function ClassReportView({ cls, savedTools }: { cls: WeeklyClass; savedTools?: WeeklyClass['tools'] }) {
  const { report, loading, failed } = useClassReport(cls)
  const [view, setView] = useState<View>('students')
  const [open, setOpen] = useState<string | null>(null)
  // The two semester tools open in place, one at a time.
  // A link from the live session (?tool=tests) opens the pre-test and post-test straight away.
  const [params] = useSearchParams()
  const [tool, setTool] = useState<'uni' | 'letters' | 'certs' | 'tests' | 'evaluation' | null>(
    params.get('tool') === 'tests' && has('assessment') ? 'tests' : params.get('tool') === 'evaluation' && has('evaluation') ? 'evaluation' : null,
  )
  const [search, setSearch] = useState('')
  const [making, setMaking] = useState(false)
  const profile = useProfile()

  if (loading) return <PageLoader />
  if (failed || !report) return <ErrorNote>{t('The report could not be loaded. Check your connection and reload.')}</ErrorNote>

  const { held, planned, rows, trend, average, warnAfter, barAfter, months } = report
  // The warning / barring ladder is a university rule; other organisations just see the figures.
  const rule = has('barring')
  const warnPct = cls.warnPct ?? DEFAULT_WARN
  const barPct = cls.barPct ?? DEFAULT_BAR
  // Training: the minimum share of the course hours, and who is under it so far.
  const minimum = has('minimum')
  const minPct = cls.minPct ?? DEFAULT_MIN
  const under = rows.filter((r) => r.below)
  const side = rule || minimum
  const due = (level: StudentRow['level']) => rows.filter((r) => r.level === level).length
  const file = `${slug(cls.name)}${cls.section ? `-sec-${slug(cls.section)}` : ''}`

  // The search box narrows every view; the figures at the top stay for the whole class.
  const q = search.trim().toLowerCase()
  const shown: ClassReport = q ? { ...report, rows: rows.filter((r) => r.studentId.toLowerCase().includes(q) || r.studentName.toLowerCase().includes(q)) } : report
  const inARow = rows.filter((r) => !r.to && r.streak >= STREAK_FLAG)

  const downloadPdf = async () => {
    setMaking(true)
    try {
      const { downloadReportPdf } = await import('../lib/reportPdf')
      const pct = (v: number | null) => (v === null ? '-' : `${v.toFixed(1)}%`)
      const letter = { present: 'P', late: 'L', excused: 'E', mc: 'MC', absent: 'A' } as const
      // The sheet, a page-width of dates at a time.
      const sheets: PdfSection[] = []
      for (let i = 0; i < held.length; i += 22) {
        const part = held.slice(i, i + 22)
        sheets.push({
          heading: held.length > 22 ? `${t('Attendance sheet')} (${i / 22 + 1})` : t('Attendance sheet'),
          note: i === 0 ? `P = ${t('Present')}, L = ${t('Late')}, E = ${t('Excused')}, MC = ${t('MC')}, A = ${t('Absent')}, - = ${t('Not enrolled')}` : undefined,
          newPage: true,
          table: {
            compact: true,
            head: [t('Student ID'), t('Name'), ...part.map((x) => formatDate(x.date).replace(/ \d{4}$/, '')), t('Absent'), '%'],
            groups: [{ name: '', rows: rows.map((r) => [r.studentId, r.studentName, ...part.map((x) => (counts(r, x) ? letter[r.marks.get(x.id) ?? 'absent'] : '-')), String(r.absent), pct(r.rate)]) }],
          },
        })
      }
      const names = (list: StudentRow[]) => list.slice(0, 12).map((r) => r.studentName).join(', ') + (list.length > 12 ? ` (+${list.length - 12})` : '')
      const barred = rows.filter((r) => r.level === 'barring')
      const warned = rows.filter((r) => r.level === 'warning')
      await downloadReportPdf({
        fileName: `${file}-semester-report`,
        // A short title: the course goes on the line under it, clear of the details on the right.
        title: t('Semester report'),
        period: [[cls.code, cls.name].filter(Boolean).join(' '), held.length ? `${formatDate(held[0].date)} – ${formatDate(held[held.length - 1].date)}` : ''].filter(Boolean).join('  ·  '),
        meta: [
          [t('Class'), courseLine(cls) || cls.name],
          [t('Lecturer'), profile.name],
          [t('Generated'), formatDate(isoDate())],
        ],
        kpis: [
          { label: t('Classes held'), value: planned > held.length ? `${held.length} / ${planned}` : String(held.length) },
          { label: t('Average attendance'), value: pct(average) },
          ...(rule ? [{ label: t('Warning due'), value: String(warned.length), warn: warned.length > 0 }, { label: t('Barring due'), value: String(barred.length), warn: barred.length > 0 }] : []),
        ],
        findings: minimum && under.length > 0
          ? { heading: t('Needs attention'), items: [`${t('Below {n}% of the hours', { n: minPct })}: ${names(under)}`] }
          : rule && barred.length + warned.length + inARow.length > 0
          ? {
              heading: t('Needs attention'),
              items: [
                ...(barred.length ? [`${t('Barring due')}: ${names(barred)}`] : []),
                ...(warned.length ? [`${t('Warning due')}: ${names(warned)}`] : []),
                ...(inARow.length ? [`${t('{n} or more absences in a row', { n: STREAK_FLAG })}: ${names(inARow)}`] : []),
              ],
            }
          : undefined,
        sections: [
          {
            heading: t('Students'),
            table: {
              left: rule ? 3 : 2,
              head: [t('Student ID'), t('Name'), ...(rule ? [t('Status')] : []), t('Absent'), t('Late'), t('Excused'), t('MC'), ...(minimum ? [t('Hours')] : []), '%', ...(rule ? [t('Can still miss')] : [])],
              groups: [{
                name: '',
                rows: rows.map((r) => [r.studentId, r.studentName, ...(rule ? [r.to ? t('Dropped') : t(levelText(r.level))] : []), String(r.absent), String(r.late), String(r.excused), String(r.mc), ...(minimum ? [hoursOf(r)] : []), pct(r.rate) + (r.below ? ' !' : ''), ...(rule ? [r.to || r.level === 'barring' ? '-' : String(r.canMiss)] : [])]),
              }],
            },
          },
          ...sheets,
        ],
        notes: { heading: t('How this is counted'), items: [minimum ? t(HOURS_NOTE, { n: minPct }) : t(COUNTED_NOTE)] },
        signatures: [t('Lecturer'), t('Head of department')],
        footer: t('Made with Dobry on {date}', { date: formatDate(isoDate()) }),
      })
    } finally {
      setMaking(false)
    }
  }

  const exportSummary = (excel: boolean) =>
    allowedOrTell('export', t('Export to Excel is part of the paid plans.')) &&
    downloadCsv(
      `${file}-semester-report${excel ? '-excel' : ''}.csv`,
      toCsv([
        minimum
          ? ['Student ID', 'Student Name', 'Present', 'Late', 'Excused', 'MC', 'Absent', 'Hours attended', 'Hours scheduled', 'Attendance %', 'Minimum %', 'Below minimum', 'Days without check-out'].map((h) => t(h))
          : [...['Student ID', 'Student Name', 'Present', 'Late', 'Excused', 'MC', 'Absent', 'Attendance %', 'Status', 'Can still miss'], ...(has('clock') ? ['Hours'] : [])].map((h) => t(h)),
        ...rows.map((r) =>
          minimum
            ? [r.studentId, r.studentName, r.present, r.late, r.excused, r.mc, r.absent, (r.minutes / 60).toFixed(2), (r.scheduled / 60).toFixed(2), r.rate === null ? '' : r.rate.toFixed(1), minPct, r.below ? t('Yes') : t('No'), r.noOut]
            : [r.studentId, r.studentName, r.present, r.late, r.excused, r.mc, r.absent, r.rate === null ? '' : r.rate.toFixed(1), t(levelText(r.level)), r.canMiss, ...(has('clock') ? [(r.minutes / 60).toFixed(2)] : [])],
        ),
      ]),
      excel,
    )

  const exportMonthly = (excel: boolean) =>
    allowedOrTell('export', t('Export to Excel is part of the paid plans.')) &&
    downloadCsv(
      `${file}-monthly-attendance${excel ? '-excel' : ''}.csv`,
      toCsv([
        [t('Student ID'), t('Student Name'), ...months.map((m) => `${monthLabel(m.key)} %`), `${t('Semester')} %`],
        ...rows.map((r) => [
          r.studentId,
          r.studentName,
          ...months.map((m) => {
            const rate = r.monthly.get(m.key)?.rate
            return rate === null || rate === undefined ? '' : rate.toFixed(1)
          }),
          r.rate === null ? '' : r.rate.toFixed(1),
        ]),
      ]),
      excel,
    )

  const exportSheet = (excel: boolean) =>
    allowedOrTell('export', t('Export to Excel is part of the paid plans.')) &&
    downloadCsv(
      `${file}-attendance-sheet${excel ? '-excel' : ''}.csv`,
      toCsv([
        [t('Student ID'), t('Student Name'), ...held.map((s) => formatDate(s.date)), t('Absent'), t('Attendance %')],
        ...rows.map((r) => [
          r.studentId,
          r.studentName,
          ...held.map((s) => (counts(r, s) ? t(r.marks.get(s.id) ? STATUS_LABEL[r.marks.get(s.id)!] : 'Absent') : '')),
          r.absent,
          r.rate === null ? '' : r.rate.toFixed(1),
        ]),
      ]),
      excel,
    )

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Link to="/app/reports" className="text-sm font-medium text-accent print:hidden">‹ {t('Reports')}</Link>
          <p className="mt-2 text-sm text-muted">{courseLine(cls) || t('Semester report')}</p>
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{cls.name}</h1>
        </div>
        <div className="flex gap-2 print:hidden">
          <Button variant="secondary" onClick={() => window.print()}>{t('Print')}</Button>
          {held.length > 0 && (
            <Paid feature="pdf" what={t('Downloading as PDF is part of the paid plans.')}>
              <Button busy={making} onClick={downloadPdf}>{t('Download PDF')}</Button>
            </Paid>
          )}
        </div>
      </div>

      {held.length === 0 ? (
        <EmptyState title={t('No sessions held yet')} text={t('The report fills in after the first session of this class.')} />
      ) : (
        <>
          <div className={`grid grid-cols-2 gap-2 ${rule ? 'lg:grid-cols-4' : ''}`}>
            <Stat label={t('Classes held')} value={planned > held.length ? `${held.length} / ${planned}` : held.length} />
            <Stat label={t('Average attendance')} value={formatPercent(average)} />
            {rule && <Stat label={t('Warning due')} value={due('warning')} />}
            {rule && <Stat label={t('Barring due')} value={due('barring')} />}
            {minimum && <Stat label={t('Below {n}%', { n: minPct })} value={under.length} />}
          </div>

          <div className={`grid gap-4 ${side ? 'lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]' : ''}`}>
            <Card className="p-5">
              <h2 className="font-semibold">{t('Attendance by session')}</h2>
              <p className="text-sm text-muted">{t('Share of the class present each time it met.')}</p>
              <div className="mt-3">
                <AttendanceTrend trend={trend} />
              </div>
            </Card>
            {minimum && (
              <Card className="p-5">
                <h2 className="font-semibold">{t('Minimum attendance')}</h2>
                <p className="text-sm text-muted">{t('Participants who attend less than this share of the course hours are flagged.')}</p>
                <p className="tabular mt-4 text-3xl font-semibold">{under.length}</p>
                <p className="text-sm text-muted">{under.length === 1 ? t('participant below the minimum so far') : t('participants below the minimum so far')}</p>
                <label className="mt-5 flex items-center justify-between gap-2 border-t border-line pt-4 text-sm print:hidden">
                  <span className="text-muted">{t('Minimum attendance')}</span>
                  <select
                    value={minPct}
                    onChange={(e) => setMinPct(cls.id, Number(e.target.value)).catch(() => {})}
                    className="h-8 rounded-md border border-line bg-white px-2 !text-sm font-medium"
                  >
                    {[...new Set([50, 60, 70, 75, 80, 85, 90, 95, 100, minPct])].sort((a, b) => a - b).map((n) => (
                      <option key={n} value={n}>{n}%</option>
                    ))}
                  </select>
                </label>
              </Card>
            )}
            {rule && <Card className="p-5">
              <h2 className="font-semibold">{t('Where students stand')}</h2>
              <p className="text-sm text-muted">{t('Against the 80% rule, going by absences without a reason.')}</p>
              <div className="mt-5">
                <LevelBar rows={rows.filter((r) => !r.to)} />
              </div>
              <div className="mt-5 space-y-2 border-t border-line pt-4 text-sm print:hidden">
                {([['warnPct', 'Warning after missing', warnPct, warnAfter], ['barPct', 'Barring after missing', barPct, barAfter]] as const).map(([field, label, value, classes]) => (
                  <label key={field} className="flex items-center justify-between gap-2">
                    <span className="text-muted">{t(label)}</span>
                    <span className="flex items-center gap-2">
                      <select
                        value={value}
                        onChange={(e) => {
                          const n = Number(e.target.value)
                          setThresholds(cls.id, field === 'warnPct' ? n : warnPct, field === 'barPct' ? n : barPct).catch(() => {})
                        }}
                        className="h-8 rounded-md border border-line bg-white px-2 !text-sm font-medium"
                      >
                        {(field === 'warnPct' ? [5, 10, 15] : [15, 20, 25, 30]).filter((n) => (field === 'warnPct' ? n < barPct : n > warnPct)).map((n) => (
                          <option key={n} value={n}>{n}%</option>
                        ))}
                      </select>
                      <span className="tabular w-20 text-right text-xs text-muted">{t('{n} classes', { n: classes })}</span>
                    </span>
                  </label>
                ))}
                <label className="flex items-center justify-between gap-2">
                  <span className="text-muted">{t('Count as late after')}</span>
                  <span className="flex items-center gap-2">
                    <select
                      value={cls.lateAfter ?? ''}
                      onChange={(e) => setLateAfter(cls.id, e.target.value === '' ? null : Number(e.target.value)).catch(() => {})}
                      className="h-8 rounded-md border border-line bg-white px-2 !text-sm font-medium"
                    >
                      <option value="">{t('Only by hand')}</option>
                      {[5, 10, 15, 20, 30].map((n) => (
                        <option key={n} value={n}>{t('{n} min', { n })}</option>
                      ))}
                    </select>
                    <span className="w-20" />
                  </span>
                </label>
              </div>
            </Card>}
          </div>

          <div className="flex flex-wrap gap-2 print:hidden">
            {/* The university's own systems: only lecturers have one to fill in. */}
            {rule && (
              <Button variant={tool === 'uni' ? 'primary' : 'secondary'} onClick={() => setTool(tool === 'uni' ? null : 'uni')} aria-expanded={tool === 'uni'}>
                {t('Export for university system')}
              </Button>
            )}
            {rule && (
              <Button variant={tool === 'letters' ? 'primary' : 'secondary'} onClick={() => setTool(tool === 'letters' ? null : 'letters')} aria-expanded={tool === 'letters'}>
                {t('Letters and barring list')}
                {due('warning') + due('barring') > 0 && <span className="tabular rounded-full bg-bad px-1.5 text-xs font-semibold text-white">{due('warning') + due('barring')}</span>}
              </Button>
            )}
            {!has('clock') && (() => {
              const next = nextMeeting(cls)
              return (
                <SessionMessages
                  kinds={next ? ['before', 'rule', 'after'] : ['rule', 'after']}
                  ctx={{ course: [cls.code, cls.name].filter(Boolean).join(' '), ...(next ?? { date: held[held.length - 1]?.date }), venue: cls.venue || undefined, online: cls.delivery === 'online', required: report.required }}
                />
              )
            })()}
            {has('assessment') && (
              <Button variant={tool === 'tests' ? 'primary' : 'secondary'} onClick={() => setTool(tool === 'tests' ? null : 'tests')} aria-expanded={tool === 'tests'}>
                {t('Pre-test and post-test')}
              </Button>
            )}
            {has('evaluation') && (
              <Button variant={tool === 'evaluation' ? 'primary' : 'secondary'} onClick={() => setTool(tool === 'evaluation' ? null : 'evaluation')} aria-expanded={tool === 'evaluation'}>
                {t('Course evaluation')}
              </Button>
            )}
            {!has('clock') && (
              <Button variant={tool === 'certs' ? 'primary' : 'secondary'} onClick={() => setTool(tool === 'certs' ? null : 'certs')} aria-expanded={tool === 'certs'}>
                {t('Certificates')}
              </Button>
            )}
          </div>
          {tool === 'certs' && (
            <CertificatesPanel
              source={{ kind: 'class', id: cls.id }}
              course={[cls.code, cls.name].filter(Boolean).join(' ')}
              letterhead={savedTools?.letterhead}
              minimum={minimum ? minPct : undefined}
              people={rows.filter((r) => !r.to).map((r) => ({ key: r.key, name: r.studentName, id: r.studentId, rate: r.rate }))}
            />
          )}
          {tool === 'evaluation' && has('evaluation') && (
            <SurveyPanel cls={cls} people={rows.filter((r) => !r.to).map((r) => ({ key: r.key, studentId: r.studentId, studentName: r.studentName }))} />
          )}
          {tool === 'tests' && has('assessment') && (
            <AssessmentPanel cls={cls} people={rows.filter((r) => !r.to).map((r) => ({ key: r.key, studentId: r.studentId, studentName: r.studentName }))} />
          )}
          {tool === 'uni' && rule && (allows('export') ? <UniExportPanel cls={cls} report={report} saved={savedTools} /> : <UpgradeNote what={t('Export to your university system is part of the paid plans.')} />)}
          {tool === 'letters' && rule && (allows('pdf') ? <LettersPanel cls={cls} report={report} saved={savedTools} /> : <UpgradeNote what={t('Warning letters and the barring list are part of the paid plans.')} />)}

          <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
            <div className="flex gap-1 rounded-md bg-white p-1 shadow-card">
              {VIEWS.map((v) => (
                <button
                  key={v}
                  onClick={() => setView(v)}
                  className={`rounded-md px-3 py-1.5 text-sm font-medium transition ${view === v ? 'bg-ink text-white' : 'text-muted hover:text-ink'}`}
                >
                  {t(VIEW_LABEL[v])}
                </button>
              ))}
            </div>
            {view !== 'sessions' && (
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t('Find a student')}
                aria-label={t('Find a student')}
                className="h-10 min-w-0 flex-1 rounded-lg border border-line bg-white px-3 !text-sm sm:max-w-56"
              />
            )}
            {view !== 'sessions' && (
              <div className="flex gap-2">
                <Button variant="secondary" onClick={() => (view === 'sheet' ? exportSheet : view === 'monthly' ? exportMonthly : exportSummary)(false)}>{t('Export CSV')}</Button>
                <Button variant="secondary" onClick={() => (view === 'sheet' ? exportSheet : view === 'monthly' ? exportMonthly : exportSummary)(true)}>{t('Export for Excel')}</Button>
              </div>
            )}
          </div>

          {view === 'students' && <StudentsTable cls={cls} report={shown} open={open} setOpen={setOpen} />}
          {view === 'monthly' && <Monthly report={shown} />}
          {view === 'sheet' && <Sheet report={shown} />}
          {view === 'sessions' && (
            <Card className="overflow-hidden">
              <ul className="divide-y divide-line">
                {[...trend].reverse().map(({ session: s, present, rate }) => (
                  <li key={s.id}>
                    <Link to={`/app/session/${s.id}`} className="flex items-center justify-between gap-4 px-5 py-3.5 hover:bg-slate-50">
                      <span className="font-medium">
                        {formatDate(s.date)}
                        {effectiveStatus(s) === 'active' && <span className="ml-2 text-xs font-semibold text-good">{t('Session Active')}</span>}
                      </span>
                      <span className="tabular text-sm">
                        <span className="font-semibold">{t('{n} present', { n: present })}</span>
                        <span className="ml-2 text-muted">{formatPercent(rate)}</span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          )}

          <p className="text-xs text-muted">
            {minimum ? t(HOURS_NOTE, { n: minPct }) : t(COUNTED_NOTE)}
          </p>
        </>
      )}
    </div>
  )
}

/** How the figures are worked out, under the report on screen and in the PDF. */
const COUNTED_NOTE = 'Late counts as attended. Excused and MC absences are not counted against a student. Classes marked as no class (holidays, breaks, cancelled) are left out, and so are classes before a student joined or after they dropped.'

/** Training: how the hours are worked out, under the report in the PDF. */
const HOURS_NOTE = 'Attendance is the share of the scheduled course hours attended, from check-in to check-out. Time before the start or after the end does not count. A day without a check-out is counted to the scheduled end and shown as such. Excused and MC days count as hours not attended. Participants under {n}% are flagged.'

/** "12.5 / 16 h": hours attended out of the hours scheduled. */
const hoursOf = (r: StudentRow) => `${+(r.minutes / 60).toFixed(1)} / ${+(r.scheduled / 60).toFixed(1)} h`

const levelText = (level: StudentRow['level']) => (level === 'barring' ? 'Barring due' : level === 'warning' ? 'Warning due' : 'On track')

/** The working list: worst first, with what to tell each student. Tap a row for their full record. */
function StudentsTable({ cls, report, open, setOpen }: { cls: WeeklyClass; report: ClassReport; open: string | null; setOpen: (key: string | null) => void }) {
  const { rows, held } = report
  const rule = has('barring')
  const mc = has('mc')
  const clock = has('clock')
  const minimum = has('minimum')
  return (
    <Card className="overflow-x-auto">
      <table className="w-full min-w-[44rem] text-left text-sm">
        <thead className="bg-slate-50 text-xs text-muted">
          <tr>
            <th className="py-2.5 pr-2 pl-5 font-medium">{t('Student ID')}</th>
            <th className="px-2 py-2.5 font-medium">{t('Name')}</th>
            {rule && <th className="px-2 py-2.5 font-medium">{t('Status')}</th>}
            <th className="px-2 py-2.5 text-right font-medium">{t('Absent')}</th>
            <th className="px-2 py-2.5 text-right font-medium">{t('Late')}</th>
            <th className="px-2 py-2.5 text-right font-medium">{t('Excused')}</th>
            {mc && <th className="px-2 py-2.5 text-right font-medium">{t('MC')}</th>}
            <th className="px-2 py-2.5 text-right font-medium">%</th>
            {(clock || minimum) && <th className="py-2.5 pr-5 pl-2 text-right font-medium">{t('Hours')}</th>}
            {rule && <th className="py-2.5 pr-5 pl-2 text-right font-medium">{t('Can still miss')}</th>}
          </tr>
        </thead>
        <tbody className="tabular divide-y divide-line">
          {rows.map((r) => (
            <Fragment key={r.key}>
              <tr onClick={() => setOpen(open === r.key ? null : r.key)} className="cursor-pointer hover:bg-slate-50" aria-expanded={open === r.key}>
                <td className="py-2.5 pr-2 pl-5 font-medium whitespace-nowrap">{shownId(r.studentId)}</td>
                <td className={`px-2 py-2.5 break-words ${r.to ? 'text-muted' : ''}`}>
                  {r.studentName}
                  {r.from && <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap text-slate-600">{t('Joined {date}', { date: formatDate(r.from).replace(/ \d{4}$/, '') })}</span>}
                  {r.below && <span className="ml-2 rounded bg-bad-soft px-1.5 py-0.5 text-[11px] font-semibold whitespace-nowrap text-bad">{t('Below {n}%', { n: report.minPct ?? DEFAULT_MIN })}</span>}
                  {minimum && r.noOut > 0 && <span className="ml-2 rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap text-slate-600">{t('No check-out: {n}', { n: r.noOut })}</span>}
                  {!r.to && r.streak >= STREAK_FLAG && <span className="ml-2 rounded bg-bad-soft px-1.5 py-0.5 text-[11px] font-semibold whitespace-nowrap text-bad">{t('{n} in a row', { n: r.streak })}</span>}
                </td>
                {rule && <td className="px-2 py-2.5">{r.to ? <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">{t('Dropped')}</span> : <LevelTag level={r.level} />}</td>}
                <td className="px-2 py-2.5 text-right font-semibold">{r.absent}</td>
                <td className="px-2 py-2.5 text-right">{r.late}</td>
                <td className="px-2 py-2.5 text-right">{r.excused}</td>
                {mc && <td className="px-2 py-2.5 text-right">{r.mc}</td>}
                <td className={`px-2 py-2.5 text-right font-semibold ${r.below ? 'text-bad' : ''}`}>{formatPercent(r.rate)}</td>
                {clock && <td className="py-2.5 pr-5 pl-2 text-right whitespace-nowrap">{formatDuration(r.minutes)}</td>}
                {minimum && <td className="py-2.5 pr-5 pl-2 text-right whitespace-nowrap">{hoursOf(r)}</td>}
                {rule && <td className="py-2.5 pr-5 pl-2 text-right">{r.to || r.level === 'barring' ? '—' : r.canMiss}</td>}
              </tr>
              {open === r.key && (
                <tr className="bg-slate-50/70">
                  <td colSpan={9} className="px-5 py-3">
                    <p className="text-xs font-medium text-muted">{t('Record for every class held')}</p>
                    <ul className="mt-2 flex flex-wrap gap-1.5">
                      {held.filter((s) => counts(r, s)).map((s) => {
                        const status = r.marks.get(s.id) ?? 'absent'
                        return (
                          <li key={s.id}>
                            <Link to={`/app/session/${s.id}`} className="flex items-center gap-1.5 rounded-md bg-white px-2 py-1 text-xs shadow-card hover:bg-slate-50">
                              <span className={`font-semibold ${MARK[status][1]}`}>{MARK[status][0]}</span>
                              <span>{formatDate(s.date).replace(/ \d{4}$/, '')}</span>
                              <span className="text-muted">{t(status === 'absent' ? 'Absent' : STATUS_LABEL[status])}</span>
                            </Link>
                          </li>
                        )
                      })}
                    </ul>
                    <div className="mt-3 flex flex-wrap items-end gap-3 border-t border-line pt-3 text-xs print:hidden" onClick={(e) => e.stopPropagation()}>
                      {([['from', 'Joined the class on'], ['to', 'Dropped the class on']] as const).map(([field, label]) => (
                        <label key={field} className="font-medium text-muted">
                          {t(label)}
                          <input
                            type="date"
                            value={r[field] ?? ''}
                            onChange={(e) => setEnrolment(cls.id, r.key, { from: r.from, to: r.to, [field]: e.target.value || undefined }).catch(() => {})}
                            className="mt-1 block h-9 rounded-md border border-line bg-white px-2 !text-sm text-ink"
                          />
                        </label>
                      ))}
                      <p className="max-w-xs pb-1 text-muted">{t('Classes before they joined or after they dropped are not counted for this student.')}</p>
                    </div>
                  </td>
                </tr>
              )}
            </Fragment>
          ))}
        </tbody>
      </table>
    </Card>
  )
}

/**
 * The 80% rule month by month: each student's attendance for every month's classes,
 * with any month below the required level marked.
 */
function Monthly({ report }: { report: ClassReport }) {
  const { rows, months, required } = report
  return (
    <>
      <Card className="overflow-x-auto">
        <table className="w-full border-separate border-spacing-0 text-left text-sm">
          <thead className="bg-slate-50 text-xs text-muted">
            <tr>
              <th className="sticky left-0 z-10 bg-slate-50 py-2.5 pr-3 pl-5 font-medium">{t('Student')}</th>
              {months.map((m) => (
                <th key={m.key} className="px-3 py-2.5 text-right font-medium whitespace-nowrap">
                  {monthLabel(m.key)}
                  <span className="block font-normal">{t(m.held === 1 ? '{n} class' : '{n} classes', { n: m.held })}</span>
                </th>
              ))}
              <th className="py-2.5 pr-5 pl-3 text-right font-medium">{t('Semester')}</th>
            </tr>
          </thead>
          <tbody className="tabular">
            {rows.map((r) => (
              <tr key={r.key}>
                <td className="sticky left-0 z-10 border-t border-line bg-white py-2 pr-3 pl-5 whitespace-nowrap">
                  <span className="font-medium">{shownId(r.studentId)}</span>
                  <span className="ml-2 text-muted">{r.studentName}</span>
                </td>
                {months.map((m) => {
                  const cell = r.monthly.get(m.key)
                  const low = cell?.rate !== null && cell?.rate !== undefined && cell.rate < required
                  return (
                    <td
                      key={m.key}
                      title={cell ? t('{a} of {c} classes attended', { a: cell.attended, c: cell.counted }) : undefined}
                      className={`border-t border-line px-3 py-2 text-right ${low ? 'bg-bad-soft font-semibold text-bad' : ''}`}
                    >
                      {formatPercent(cell?.rate ?? null)}
                      {low && <span className="sr-only"> ({t('below {n}%', { n: required })})</span>}
                    </td>
                  )
                })}
                <td className={`border-t border-line py-2 pr-5 pl-3 text-right font-semibold ${r.rate !== null && r.rate < required ? 'text-bad' : ''}`}>
                  {formatPercent(r.rate)}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot className="tabular text-sm">
            <tr className="bg-slate-50">
              <td className="sticky left-0 z-10 border-t border-line bg-slate-50 py-2.5 pr-3 pl-5 font-medium">{t('Class average')}</td>
              {months.map((m) => (
                <td key={m.key} className="border-t border-line px-3 py-2.5 text-right font-semibold">{formatPercent(m.average)}</td>
              ))}
              <td className="border-t border-line py-2.5 pr-5 pl-3 text-right font-semibold">{formatPercent(report.average)}</td>
            </tr>
          </tfoot>
        </table>
      </Card>
      <p className="text-xs text-muted">
        {t('A month in red is below {n}% for that month’s classes. Excused and MC absences are left out.', { n: required })}
      </p>
    </>
  )
}

/** The classic sheet: students down the side, dates across the top. */
function Sheet({ report }: { report: ClassReport }) {
  const { rows, held } = report
  return (
    <>
      <Card className="overflow-x-auto">
        <table className="w-full border-separate border-spacing-0 text-left text-sm">
          <thead className="bg-slate-50 text-xs text-muted">
            <tr>
              <th className="sticky left-0 z-10 bg-slate-50 py-2.5 pr-3 pl-5 font-medium">{t('Student')}</th>
              {held.map((s) => (
                <th key={s.id} className="px-1.5 py-2.5 text-center font-medium whitespace-nowrap">
                  {formatDate(s.date).replace(/ \d{4}$/, '')}
                </th>
              ))}
              <th className="px-2 py-2.5 text-right font-medium">{t('Absent')}</th>
              <th className="py-2.5 pr-5 pl-2 text-right font-medium">%</th>
            </tr>
          </thead>
          <tbody className="tabular">
            {rows.map((r) => (
              <tr key={r.key}>
                <td className="sticky left-0 z-10 border-t border-line bg-white py-2 pr-3 pl-5 whitespace-nowrap">
                  <span className="font-medium">{shownId(r.studentId)}</span>
                  <span className="ml-2 text-muted">{r.studentName}</span>
                </td>
                {held.map((s) => {
                  const status = r.marks.get(s.id) ?? 'absent'
                  if (!counts(r, s)) return <td key={s.id} className="border-t border-line px-1.5 py-2 text-center text-slate-300" title={t('Not enrolled')}>–</td>
                  return (
                    <td key={s.id} className={`border-t border-line px-1.5 py-2 text-center font-semibold ${MARK[status][1]}`} title={t(status === 'absent' ? 'Absent' : STATUS_LABEL[status])}>
                      {MARK[status][0]}
                    </td>
                  )
                })}
                <td className="border-t border-line px-2 py-2 text-right font-semibold">{r.absent}</td>
                <td className="border-t border-line py-2 pr-5 pl-2 text-right font-semibold">{formatPercent(r.rate)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
        {(['present', 'late', 'excused', 'mc', 'absent'] as const).map((status) => (
          <span key={status}>
            <span className={`font-semibold ${MARK[status][1]}`}>{MARK[status][0]}</span> {t(status === 'absent' ? 'Absent' : STATUS_LABEL[status])}
          </span>
        ))}
      </p>
    </>
  )
}
