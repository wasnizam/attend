import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { closeSurvey, openSurvey, removeSurvey, saveSurvey, submitSurvey, subscribeResponses, subscribeSurvey, subscribeSurveyForm } from '../data/survey'
import { useProfile } from '../hooks/useAuth'
import { useLive } from '../hooks/useLive'
import { downloadCsv, slug, toCsv } from '../lib/csv'
import { studentKey } from '../lib/format'
import { t } from '../lib/i18n'
import {
  COMMENT_MAX, MAX_QUESTIONS, MAX_STATEMENTS, SCALE, SCALE_LABEL, SECTIONS, SECTION_LABEL, STATEMENT_MAX, type Section, type Survey, type SurveyForm,
  type SurveyResponse, standardSurvey, summarise, tidySurvey,
} from '../lib/survey'
import type { Session, WeeklyClass } from '../lib/types'
import { Button, Card, ErrorNote, Stat, friendlyError, inputClass } from './ui'

export const useSurvey = (classId: string | null | undefined) =>
  useLive<Survey | null>(classId ? (onData, onError) => subscribeSurvey(classId, onData, onError) : null, [classId])

const fmt = (n: number | null) => (n === null ? '—' : n.toFixed(1))
const pct = (n: number | null) => (n === null ? '—' : `${Math.round(n)}%`)

/** Live session (trainer): open the course's evaluation for everyone who checked in, and close it. */
export function SurveyLive({ session }: { session: Session }) {
  const viewer = useProfile()
  const survey = useSurvey(session.classId)
  const form = useLive<SurveyForm | null>(session.token ? (onData) => subscribeSurveyForm(session.token!, onData) : null, [session.token])
  const open = !!form.data
  const answered = useLive<SurveyResponse[]>(
    open && session.classId ? (onData, onError) => subscribeResponses(session.classId!, session.organisationId, viewer, onData, onError) : null,
    [open, session.classId, session.organisationId, viewer.id, viewer.role],
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (!session.classId || !session.token || survey.loading || form.loading) return null
  const s = survey.data
  const run = async (fn: () => Promise<void>) => {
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
  if (!s || s.statements.length === 0) {
    return (
      <p className="mt-1 text-sm text-muted">
        {t('Dobry’s own course evaluation is not set up for this course.')}{' '}
        <Link to={`/app/timetable/${session.classId}/setup?step=evaluation`} className="font-medium text-accent">{t('Set it up')}</Link>
      </p>
    )
  }
  return (
    <div>
      {open ? (
        <p className="mt-1 text-sm text-muted">
          {t('The evaluation is open on everyone’s phone.')} <span className="tabular font-semibold text-ink">{t('{n} answered', { n: answered.data?.length ?? 0 })}</span>
        </p>
      ) : (
        <p className="mt-1 text-sm text-muted">{t('{n} statements, rated 1 to 5. Usually opened on the last day.', { n: s.statements.length })}</p>
      )}
      <ErrorNote>{error}</ErrorNote>
      <Button className="mt-3" variant="secondary" busy={busy} onClick={() => run(() => (open ? closeSurvey(session.token!) : openSurvey(session, s)))}>
        {open ? t('Close the evaluation') : t('Open the evaluation')}
      </Button>
    </div>
  )
}

/** Course report (trainer): choose to use the evaluation, change its statements, and see the results. */
export function SurveyPanel({ cls, people, setup = false }: { cls: WeeklyClass; people: { key: string; studentId: string; studentName: string }[]; /** Course setup: the statements only, no results. */ setup?: boolean }) {
  const viewer = useProfile()
  const survey = useSurvey(cls.id)
  const responses = useLive<SurveyResponse[]>((onData, onError) => subscribeResponses(cls.id, cls.organisationId, viewer, onData, onError), [cls.id, cls.organisationId, viewer.id, viewer.role])
  const [editing, setEditing] = useState<Survey | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  if (survey.loading) return null
  if (survey.error) return <ErrorNote>{t('The evaluation could not be loaded. Check your connection and reload.')}</ErrorNote>
  const run = async (fn: () => Promise<void>) => {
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
  const s = survey.data

  if (!s && !editing) {
    return (
      <Card className="space-y-3 p-5 sm:p-6">
        <h2 className="font-semibold">{t('Course evaluation')}</h2>
        <p className="text-sm text-muted">
          {t('Participants rate the course, the organisation and the trainer from 1 to 5, say whether they will use what they learned, and can add comments. It follows the usual way training is evaluated, so it suits any course. You can change every statement.')}
        </p>
        <ErrorNote>{error}</ErrorNote>
        <div className="flex flex-wrap gap-2">
          <Button busy={busy} onClick={() => run(() => saveSurvey(cls, standardSurvey()))}>{t('Use the course evaluation')}</Button>
          <Button variant="secondary" onClick={() => setEditing(standardSurvey())}>{t('Change the statements first')}</Button>
        </div>
      </Card>
    )
  }

  if (editing) {
    const set = (next: Partial<Survey>) => setEditing({ ...editing, ...next })
    const usable = tidySurvey(editing)
    return (
      <Card className="space-y-4 p-5 sm:p-6">
        <div>
          <h2 className="font-semibold">{t('Course evaluation statements')}</h2>
          <p className="mt-1 text-sm text-muted">{t('Participants rate each statement from 1 (strongly disagree) to 5 (strongly agree).')}</p>
          {(responses.data?.length ?? 0) > 0 && <p className="mt-2 rounded-lg bg-[#fff4e5] px-3 py-2 text-sm text-[#8a4b00]">{t('Some participants have already answered. Their ratings follow the statements by position, so change wording rather than order.')}</p>}
        </div>
        {SECTIONS.map((section) => (
          <div key={section} className="space-y-2">
            <p className="text-sm font-semibold">{t(SECTION_LABEL[section])}</p>
            {editing.statements.map((st, i) =>
              st.section !== section ? null : (
                <div key={i} className="flex items-center gap-2">
                  <input
                    value={st.text}
                    maxLength={STATEMENT_MAX}
                    aria-label={t('Statement')}
                    onChange={(e) => set({ statements: editing.statements.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)) })}
                    className={`${inputClass} !h-10 flex-1`}
                  />
                  <button type="button" aria-label={t('Remove')} className="size-9 shrink-0 rounded-md text-muted hover:bg-bad-soft hover:text-bad" onClick={() => set({ statements: editing.statements.filter((_, j) => j !== i) })}>×</button>
                </div>
              ),
            )}
            {editing.statements.length < MAX_STATEMENTS && (
              <button type="button" className="text-xs font-medium text-accent" onClick={() => set({ statements: [...editing.statements, { section: section as Section, text: '' }] })}>{t('+ Add a statement')}</button>
            )}
          </div>
        ))}
        <div className="space-y-2 border-t border-line pt-4">
          <p className="text-sm font-semibold">{t('Open questions (answers optional)')}</p>
          {editing.questions.map((q, i) => (
            <div key={i} className="flex items-center gap-2">
              <input value={q} maxLength={STATEMENT_MAX} aria-label={t('Question {n}', { n: i + 1 })} onChange={(e) => set({ questions: editing.questions.map((x, j) => (j === i ? e.target.value : x)) })} className={`${inputClass} !h-10 flex-1`} />
              <button type="button" aria-label={t('Remove')} className="size-9 shrink-0 rounded-md text-muted hover:bg-bad-soft hover:text-bad" onClick={() => set({ questions: editing.questions.filter((_, j) => j !== i) })}>×</button>
            </div>
          ))}
          {editing.questions.length < MAX_QUESTIONS && (
            <button type="button" className="text-xs font-medium text-accent" onClick={() => set({ questions: [...editing.questions, ''] })}>{t('+ Add a question')}</button>
          )}
        </div>
        <ErrorNote>{error}</ErrorNote>
        <div className="flex gap-2">
          <Button variant="secondary" block disabled={busy} onClick={() => setEditing(null)}>{t('Cancel')}</Button>
          <Button block busy={busy} disabled={usable.statements.length === 0} onClick={() => run(async () => { await saveSurvey(cls, usable); setEditing(null) })}>
            {t('Save {n} statements', { n: usable.statements.length })}
          </Button>
        </div>
      </Card>
    )
  }

  const sum = summarise(s!, responses.data ?? [])
  const names = new Map(people.map((p) => [p.key, p]))
  const exportSheet = () =>
    downloadCsv(
      `${slug(cls.name)}-course-evaluation-excel.csv`,
      toCsv([
        [t('Statement'), t('Section'), t('Average (1 to 5)'), t('Agree (4 or 5)')],
        ...sum.statements.map((x) => [x.text, t(SECTION_LABEL[x.section]), x.average ?? '', x.agree === null ? '' : `${Math.round(x.agree)}%`]),
        [t('Overall'), '', sum.overall ?? '', sum.agree === null ? '' : `${Math.round(sum.agree)}%`],
        [],
        [t('Student ID'), t('Name'), ...s!.statements.map((_, i) => `${i + 1}`), ...s!.questions],
        ...(responses.data ?? []).map((r) => [names.get(r.studentKey)?.studentId ?? r.studentKey, names.get(r.studentKey)?.studentName ?? '', ...s!.statements.map((_, i) => r.ratings[i] ?? ''), ...s!.questions.map((_, i) => r.comments[i] ?? '')]),
      ]),
      true,
    )

  return (
    <Card className="space-y-4 p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold">{t('Course evaluation')}</h2>
          <p className="mt-1 text-sm text-muted">{t('{n} statements. Open it from the live session screen, usually on the last day.', { n: s!.statements.length })}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => setEditing(s!)}>{t('Edit statements')}</Button>
          {sum.responses > 0 && <Button variant="secondary" onClick={exportSheet}>{t('Export for Excel')}</Button>}
        </div>
      </div>
      {setup ? null : (<>
      <div className="grid grid-cols-3 gap-2">
        <Stat label={t('Answered')} value={sum.responses} />
        <Stat label={t('Overall (1 to 5)')} value={fmt(sum.overall)} />
        <Stat label={t('Agree')} value={pct(sum.agree)} />
      </div>
      {sum.responses > 0 && (
        <>
          <div className="overflow-x-auto rounded-lg border border-line">
            <table className="w-full min-w-[28rem] text-left text-sm">
              <thead className="bg-slate-50 text-xs text-muted">
                <tr>
                  <th className="py-2 pr-2 pl-4 font-medium">{t('Statement')}</th>
                  <th className="px-2 py-2 text-right font-medium">{t('Average')}</th>
                  <th className="py-2 pr-4 pl-2 text-right font-medium">{t('Agree')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {sum.sections.map((sec) => [
                  <tr key={sec.section} className="bg-canvas">
                    <td className="py-2 pr-2 pl-4 font-semibold">{t(SECTION_LABEL[sec.section])}</td>
                    <td className="tabular px-2 py-2 text-right font-semibold">{fmt(sec.average)}</td>
                    <td />
                  </tr>,
                  ...sum.statements.map((x, i) =>
                    x.section !== sec.section ? null : (
                      <tr key={`${sec.section}-${i}`}>
                        <td className="py-2 pr-2 pl-4">{x.text}</td>
                        <td className="tabular px-2 py-2 text-right">{fmt(x.average)}</td>
                        <td className="tabular py-2 pr-4 pl-2 text-right">{pct(x.agree)}</td>
                      </tr>
                    ),
                  ),
                ])}
              </tbody>
            </table>
          </div>
          {sum.comments.map((c, i) =>
            c.answers.length === 0 ? null : (
              <div key={i}>
                <p className="text-sm font-semibold">{c.question}</p>
                <ul className="mt-1 space-y-1 text-sm">
                  {c.answers.map((a, j) => <li key={j} className="rounded-lg bg-canvas px-3 py-2 break-words whitespace-pre-wrap">{a}</li>)}
                </ul>
              </div>
            ),
          )}
        </>
      )}
      <ErrorNote>{error}</ErrorNote>
      {sum.responses === 0 && (
        <button
          type="button"
          disabled={busy}
          className="text-xs font-medium text-muted hover:text-bad"
          onClick={() => window.confirm(t('Stop using the course evaluation for this course?')) && run(() => removeSurvey(cls.id))}
        >
          {t('Stop using the course evaluation')}
        </button>
      )}
      </>)}
    </Card>
  )
}

/** Participant phone: the evaluation, once they have checked in. One go each. */
export function SurveyPrompt({ token, studentId, active }: { token: string; studentId: string; active: boolean }) {
  const [form, setForm] = useState<SurveyForm | null>(null)
  const [ratings, setRatings] = useState<number[]>([])
  const [comments, setComments] = useState<string[]>([])
  const [handedIn, setHandedIn] = useState<'done' | 'already' | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => (active ? subscribeSurveyForm(token, setForm) : undefined), [token, active])
  const memo = form ? `survey.${form.classId}.${studentKey(studentId)}` : ''
  useEffect(() => {
    setRatings([])
    setComments([])
    setError('')
    let seen = false
    try {
      seen = !!memo && !!localStorage.getItem(memo)
    } catch {
      // A private window: it is only a reminder.
    }
    setHandedIn(seen ? 'done' : null)
  }, [memo])

  if (!active || !form) return null
  if (handedIn) {
    return (
      <Card className="mt-4 p-5 text-center">
        <p className="font-semibold text-good">✓ {handedIn === 'done' ? t('Evaluation handed in. Thank you.') : t('You have already handed in the evaluation.')}</p>
      </Card>
    )
  }
  const complete = form.statements.every((_, i) => ratings[i] !== undefined)
  const send = async () => {
    setBusy(true)
    setError('')
    try {
      const result = await submitSurvey(form, studentId, form.statements.map((_, i) => ratings[i]), form.questions.map((_, i) => (comments[i] ?? '').trim().slice(0, COMMENT_MAX)))
      try {
        localStorage.setItem(memo, '1')
      } catch {
        // A private window: it is only a reminder.
      }
      setHandedIn(result)
    } catch (e) {
      setError(friendlyError(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Card className="mt-4 space-y-5 p-5 ring-2 ring-accent">
      <div>
        <p className="text-lg font-semibold tracking-tight">{t('Course evaluation')}</p>
        <p className="mt-1 text-sm text-muted">{t('Rate each statement from 1 (strongly disagree) to 5 (strongly agree). You can hand it in once.')}</p>
      </div>
      {SECTIONS.filter((sec) => form.statements.some((x) => x.section === sec)).map((sec) => (
        <div key={sec} className="space-y-3">
          <p className="text-sm font-semibold text-muted uppercase">{t(SECTION_LABEL[sec])}</p>
          {form.statements.map((st, i) =>
            st.section !== sec ? null : (
              <fieldset key={i}>
                <legend className="text-sm font-medium">{st.text}</legend>
                <div className="mt-2 grid grid-cols-5 gap-1.5">
                  {SCALE.map((n) => (
                    <label key={n} title={t(SCALE_LABEL[n])} className={`flex h-10 cursor-pointer items-center justify-center rounded-lg border text-sm font-semibold ${ratings[i] === n ? 'border-accent bg-accent text-white' : 'border-line'}`}>
                      <input type="radio" name={`s${i}`} className="sr-only" checked={ratings[i] === n} onChange={() => setRatings((r) => Object.assign([...r], { [i]: n }))} aria-label={`${n}: ${t(SCALE_LABEL[n])}`} />
                      {n}
                    </label>
                  ))}
                </div>
              </fieldset>
            ),
          )}
        </div>
      ))}
      <p className="flex justify-between text-xs text-muted"><span>1 = {t('Strongly disagree')}</span><span>5 = {t('Strongly agree')}</span></p>
      {form.questions.map((q, i) => (
        <label key={i} className="block text-sm font-medium">
          {q} <span className="font-normal text-muted">({t('optional')})</span>
          <textarea rows={3} maxLength={COMMENT_MAX} value={comments[i] ?? ''} onChange={(e) => setComments((c) => Object.assign([...c], { [i]: e.target.value }))} className={`${inputClass} mt-1 h-auto py-2`} />
        </label>
      ))}
      <ErrorNote>{error}</ErrorNote>
      <Button size="lg" block busy={busy} disabled={!complete} onClick={send}>{complete ? t('Hand in') : t('Rate every statement to hand in')}</Button>
    </Card>
  )
}
