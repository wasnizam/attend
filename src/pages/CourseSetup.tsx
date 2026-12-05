import { useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { AssessmentPanel, useAssessment } from '../components/Assessment'
import { cleanEvalUrl } from '../components/Evaluation'
import { ListCheckCard } from '../components/ListCheckCard'
import { ListUploader } from '../components/ListUploader'
import { SurveyPanel, useSurvey } from '../components/Survey'
import { Button, Card, EmptyState, ErrorNote, PageLoader, friendlyError, inputClass } from '../components/ui'
import { saveSetup, setCourseEvalUrl, setMinPct } from '../data/classes'
import { useEditableClasses } from '../hooks/useClasses'
import { useRoster } from '../hooks/useRoster'
import { t } from '../lib/i18n'
import { DEFAULT_MIN } from '../lib/report'
import type { WeeklyClass } from '../lib/types'

/**
 * Training: setting up a course, one step at a time, straight after it is made. Everything a
 * course can have (the participant list, the minimum attendance, the tests, the evaluation) is
 * decided here, rather than found later in the report or the live session.
 */
const STEPS = ['list', 'attendance', 'tests', 'evaluation', 'review'] as const
type Step = (typeof STEPS)[number]
const STEP_LABEL: Record<Step, string> = {
  list: 'Participants',
  attendance: 'Attendance rule',
  tests: 'Pre-test and post-test',
  evaluation: 'Course evaluation',
  review: 'Check and finish',
}

export function CourseSetup() {
  const { classId } = useParams()
  const classes = useEditableClasses()
  if (classes.loading) return <PageLoader />
  const cls = classes.data?.find((c) => c.id === classId)
  if (!cls) {
    return (
      <EmptyState
        title={t('Class not found')}
        text={t('It may have been removed from your timetable.')}
        action={<Link to="/app/timetable" className="font-medium text-accent">{t('Back to timetable')}</Link>}
      />
    )
  }
  return <Wizard key={cls.id} cls={cls} />
}

function Wizard({ cls }: { cls: WeeklyClass }) {
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const step: Step = STEPS.includes(params.get('step') as Step) ? (params.get('step') as Step) : 'list'
  const at = STEPS.indexOf(step)
  const go = (next: Step) => {
    setParams({ step: next })
    window.scrollTo({ top: 0 })
  }
  const roster = useRoster(cls.id, cls.organisationId)
  const tests = useAssessment(cls.id)
  const survey = useSurvey(cls.id)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    setError('')
    try {
      await fn()
    } catch (e) {
      setError(friendlyError(e))
    } finally {
      setBusy(false)
    }
  }

  const people = roster.data?.length ?? 0
  const hasTests = (tests.data?.questions.length ?? 0) > 0
  const hasSurvey = Boolean(survey.data)
  const finish = () => run(async () => {
    await saveSetup(cls.id, { done: true })
    navigate('/app')
  })

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <div>
        <Link to="/app/timetable" className="text-sm font-medium text-accent">‹ {t('Timetable')}</Link>
        <p className="mt-2 text-sm text-muted">{t('Set up the course')}</p>
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{cls.name}</h1>
      </div>

      {/* Where the trainer is. Course details were the first step, on the form just filled in. */}
      <ol className="flex flex-wrap gap-x-1 gap-y-2 text-xs">
        <li>
          <Link to={`/app/timetable/${cls.id}`} className="inline-flex items-center gap-1.5 rounded-full bg-canvas px-3 py-1.5 font-medium text-muted hover:text-ink">
            <span className="text-good">✓</span> {t('Course details')}
          </Link>
        </li>
        {STEPS.map((s, i) => (
          <li key={s}>
            <button
              type="button"
              onClick={() => go(s)}
              aria-current={s === step ? 'step' : undefined}
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 font-medium ${s === step ? 'bg-accent text-white' : 'bg-canvas text-muted hover:text-ink'}`}
            >
              <span className="tabular">{i + 2}</span> {t(STEP_LABEL[s])}
            </button>
          </li>
        ))}
      </ol>

      <ErrorNote>{error}</ErrorNote>

      {step === 'list' && (
        <>
          <Intro
            title={t('Who is attending?')}
            text={t('Upload the approved participant list, as it will be sent to the funder or employer. Participants check in with the ID on this list, and their names come from it.')}
          />
          <ListUploader cls={cls} current={roster.data ?? []} />
          {people > 0 ? (
            <>
              <p className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-good-soft px-4 py-3 text-sm text-good">
                {t('{n} participants on the list.', { n: people })}
                <Link to={`/app/timetable/${cls.id}/students`} className="font-semibold underline">{t('See or change the list')}</Link>
              </p>
              <ListCheckCard cls={cls} />
            </>
          ) : (
            <p className="text-sm text-muted">{t('No list yet? You can skip this. Participants then type their own ID and name, and you can upload the list later.')}</p>
          )}
        </>
      )}

      {step === 'attendance' && (
        <>
          <Intro
            title={t('How much must each participant attend?')}
            text={t('Participants check in when they arrive and check out when they leave, so Dobry counts the hours each one attended. Anyone below the minimum is flagged in the course report and gets no certificate.')}
          />
          <Card className="p-5 sm:p-6">
            <label className="flex items-center justify-between gap-3">
              <span className="font-semibold">{t('Minimum attendance')}</span>
              <select
                value={cls.minPct ?? DEFAULT_MIN}
                disabled={busy}
                onChange={(e) => run(() => setMinPct(cls.id, Number(e.target.value)))}
                className={`${inputClass} !h-10 !w-28`}
              >
                {[...new Set([50, 60, 70, 75, 80, 85, 90, 95, 100, cls.minPct ?? DEFAULT_MIN])].sort((a, b) => a - b).map((n) => (
                  <option key={n} value={n}>{n}%</option>
                ))}
              </select>
            </label>
            <p className="mt-2 text-sm text-muted">{t('Of the scheduled course hours. 75% is the usual rule for funded training.')}</p>
          </Card>
        </>
      )}

      {step === 'tests' && (
        <>
          <Intro
            title={t('Does this course have a pre-test and post-test?')}
            text={t('Write the multiple-choice questions now. On the day you open each test from the live session screen, and every participant’s before, after and change is worked out for you.')}
          />
          {cls.setup?.noTests && !hasTests ? (
            <Chosen text={t('No pre-test or post-test for this course.')} undo={t('Add tests after all')} busy={busy} onUndo={() => run(() => saveSetup(cls.id, { noTests: false }))} />
          ) : (
            <>
              <AssessmentPanel cls={cls} people={[]} setup />
              {!hasTests && (
                <Button variant="secondary" block busy={busy} onClick={() => run(async () => { await saveSetup(cls.id, { noTests: true }); go('evaluation') })}>
                  {t('This course has no tests')}
                </Button>
              )}
            </>
          )}
        </>
      )}

      {step === 'evaluation' && (
        <>
          <Intro
            title={t('How will participants evaluate the course?')}
            text={t('Use Dobry’s own evaluation form, a form you were given (such as the funder’s), or both. You open it from the live session screen, usually on the last day.')}
          />
          {cls.setup?.noEvaluation && !hasSurvey && !cls.evalUrl ? (
            <Chosen text={t('No evaluation for this course.')} undo={t('Add an evaluation after all')} busy={busy} onUndo={() => run(() => saveSetup(cls.id, { noEvaluation: false }))} />
          ) : (
            <>
              <SurveyPanel cls={cls} people={[]} setup />
              <FormLink cls={cls} />
              {!hasSurvey && !cls.evalUrl && (
                <Button variant="secondary" block busy={busy} onClick={() => run(async () => { await saveSetup(cls.id, { noEvaluation: true }); go('review') })}>
                  {t('This course has no evaluation')}
                </Button>
              )}
            </>
          )}
        </>
      )}

      {step === 'review' && (
        <>
          <Intro title={t('Check and finish')} text={t('Anything still to do is marked. You can come back to it any time from the course on your timetable.')} />
          <Card className="divide-y divide-line">
            <Row label={t('Participants')} done={people > 0} value={people > 0 ? t('{n} on the list', { n: people }) + (cls.walkIns ? ` · ${t('walk-ins allowed')}` : '') : t('No list yet')} onEdit={() => go('list')} />
            <Row label={t('Minimum attendance')} done value={`${cls.minPct ?? DEFAULT_MIN}%`} onEdit={() => go('attendance')} />
            <Row
              label={t('Pre-test and post-test')}
              done={hasTests || Boolean(cls.setup?.noTests)}
              value={hasTests ? t('{n} questions', { n: tests.data!.questions.length }) : cls.setup?.noTests ? t('None') : t('Questions not written yet')}
              onEdit={() => go('tests')}
            />
            <Row
              label={t('Course evaluation')}
              done={hasSurvey || Boolean(cls.evalUrl) || Boolean(cls.setup?.noEvaluation)}
              value={[hasSurvey && t('Dobry’s form'), cls.evalUrl && t('Your form (link)')].filter(Boolean).join(' + ') || (cls.setup?.noEvaluation ? t('None') : t('Not chosen yet'))}
              onEdit={() => go('evaluation')}
            />
          </Card>
          <Button size="lg" block busy={busy} onClick={finish}>{t('Finish, go to Today')}</Button>
        </>
      )}

      {step !== 'review' && (
        <div className="flex gap-2 pt-2">
          {at > 0 && <Button variant="secondary" block onClick={() => go(STEPS[at - 1])}>‹ {t('Back')}</Button>}
          <Button block onClick={() => go(STEPS[at + 1])}>{t('Next')} ›</Button>
        </div>
      )}
      <p className="text-center text-xs text-muted">{t('Everything here can be changed later.')}</p>
    </div>
  )
}

function Intro({ title, text }: { title: string; text: string }) {
  return (
    <div>
      <h2 className="text-lg font-semibold">{title}</h2>
      <p className="mt-1 text-sm text-muted">{text}</p>
    </div>
  )
}

function Chosen({ text, undo, busy, onUndo }: { text: string; undo: string; busy: boolean; onUndo: () => void }) {
  return (
    <Card className="flex flex-wrap items-center justify-between gap-3 p-5 sm:p-6">
      <p className="text-sm">{text}</p>
      <Button variant="secondary" busy={busy} onClick={onUndo}>{undo}</Button>
    </Card>
  )
}

function Row({ label, value, done, onEdit }: { label: string; value: string; done: boolean; onEdit: () => void }) {
  return (
    <div className="flex items-center gap-3 px-5 py-4">
      <span className={`flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${done ? 'bg-good text-white' : 'bg-[#fff4d6] text-[#8a5a00]'}`}>{done ? '✓' : '!'}</span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold">{label}</p>
        <p className="text-sm text-muted">{value}</p>
      </div>
      <button type="button" onClick={onEdit} className="text-sm font-medium text-accent">{t('Change')}</button>
    </div>
  )
}

/** The link to a form the trainer was given, kept on the course so the live session can show it. */
function FormLink({ cls }: { cls: WeeklyClass }) {
  const [value, setValue] = useState(cls.evalUrl ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const save = async (url: string | null) => {
    setError('')
    setSaved(false)
    if (url !== null && !cleanEvalUrl(url)) return setError(t('Paste the full link to the form, starting with https://'))
    setBusy(true)
    try {
      await setCourseEvalUrl(cls.id, url === null ? null : cleanEvalUrl(url))
      if (url === null) setValue('')
      setSaved(url !== null)
    } catch (e) {
      setError(friendlyError(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Card className="space-y-3 p-5 sm:p-6">
      <div>
        <h2 className="font-semibold">{t('A form you were given (link)')}</h2>
        <p className="mt-1 text-sm text-muted">{t('Such as the funder’s evaluation form. On the day, one tap on the live session screen shows it on everyone’s phone.')}</p>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          type="url"
          inputMode="url"
          value={value}
          maxLength={500}
          placeholder="https://"
          aria-label={t('Evaluation form link')}
          onChange={(e) => {
            setValue(e.target.value)
            setSaved(false)
          }}
          className={`${inputClass} !h-10 flex-1`}
        />
        <Button variant="secondary" busy={busy} disabled={!value.trim() || value.trim() === cls.evalUrl} onClick={() => save(value)}>{t('Save link')}</Button>
        {cls.evalUrl && <Button variant="secondary" disabled={busy} onClick={() => save(null)}>{t('Remove')}</Button>}
      </div>
      {saved && <p className="text-sm text-good">{t('Saved.')}</p>}
      <ErrorNote>{error}</ErrorNote>
    </Card>
  )
}
