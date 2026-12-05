import { shownId } from '../lib/participantDetails'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { closePaper, openPaper, publishScores, saveAssessment, submitAnswers, subscribeAnswers, subscribeAssessment, subscribeMyScore, subscribePaper } from '../data/assessment'
import { useProfile } from '../hooks/useAuth'
import { useLive } from '../hooks/useLive'
import {
  type Answers, type Assessment, DEFAULT_PASS, type MyScore, MAX_OPTIONS, MAX_QUESTIONS, OPTION_MAX, type Paper, QUESTION_MAX, type Question, STAGES, STAGE_LABEL,
  assessmentRows, averages, ready, tidyQuestions,
} from '../lib/assessment'
import { downloadCsv, slug, toCsv } from '../lib/csv'
import { formatPercent, studentKey } from '../lib/format'
import { t } from '../lib/i18n'
import type { Session, WeeklyClass } from '../lib/types'
import { Button, Card, ErrorNote, Stat, friendlyError, inputClass } from './ui'

export const useAssessment = (classId: string | null | undefined) =>
  useLive<Assessment | null>(classId ? (onData, onError) => subscribeAssessment(classId, onData, onError) : null, [classId])

/** Live session (trainer): open the pre-test or post-test for everyone who checked in, and close it. */
export function AssessmentControl({ session }: { session: Session }) {
  const viewer = useProfile()
  const assessment = useAssessment(session.classId)
  const paper = useLive<Paper | null>(session.token ? (onData) => subscribePaper(session.token!, onData) : null, [session.token])
  const open = paper.data?.stage
  const answers = useLive<Answers[]>(
    open && session.classId ? (onData, onError) => subscribeAnswers(session.classId!, session.organisationId, viewer, onData, onError) : null,
    [open, session.classId, session.organisationId, viewer.id, viewer.role],
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (!session.classId || !session.token || assessment.loading) return null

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
  const a = assessment.data
  const handedIn = answers.data?.filter((x) => x.stage === open).length ?? 0

  return (
    <div className="mt-3 rounded-lg border border-line p-4">
      <p className="font-semibold">{t('Pre-test and post-test')}</p>
      {!a || a.questions.length === 0 ? (
        <p className="mt-1 text-sm text-muted">
          {t('Write the questions in the course report first.')}{' '}
          <Link to={`/app/timetable/${session.classId}/setup?step=tests`} className="font-medium text-accent">{t('Write questions')}</Link>
        </p>
      ) : open ? (
        <>
          <p className="mt-1 text-sm text-muted">
            {t('{stage} is open on everyone’s phone.', { stage: t(STAGE_LABEL[open]) })} <span className="tabular font-semibold text-ink">{t('{n} answered', { n: handedIn })}</span>
          </p>
          <ErrorNote>{error}</ErrorNote>
          {open === 'post' && <p className="mt-1 text-sm text-muted">{t('Closing it shows each participant their own pre-test and post-test scores on their phone.')}</p>}
          <Button
            className="mt-3"
            variant="secondary"
            busy={busy}
            onClick={() =>
              run(async () => {
                const handed = answers.data ?? []
                await closePaper(session.token!)
                if (open === 'post' && a) await publishScores({ classId: session.classId!, organisationId: session.organisationId, ownerId: session.ownerId }, a, handed)
              })
            }
          >
            {t('Close the test')}
          </Button>
        </>
      ) : (
        <>
          <p className="mt-1 text-sm text-muted">{t('{n} questions. Participants who checked in answer on their phone, once each.', { n: a.questions.length })}</p>
          <ErrorNote>{error}</ErrorNote>
          <div className="mt-3 flex flex-wrap gap-2">
            {STAGES.map((stage) => (
              <Button key={stage} variant="secondary" busy={busy} onClick={() => run(() => openPaper(session, a, stage))}>
                {t('Open the {stage}', { stage: t(STAGE_LABEL[stage]).toLowerCase() })}
              </Button>
            ))}
          </div>
        </>
      )}
    </div>
  )
}

const blank = (): Question => ({ text: '', options: ['', '', '', ''], answer: 0 })

/** Course report (trainer): write the questions and passing mark, and see everyone's before and after. */
export function AssessmentPanel({ cls, people, setup = false }: { cls: WeeklyClass; people: { key: string; studentId: string; studentName: string }[]; /** Course setup: the questions only, no results. */ setup?: boolean }) {
  const viewer = useProfile()
  const assessment = useAssessment(cls.id)
  const answers = useLive<Answers[]>((onData, onError) => subscribeAnswers(cls.id, cls.organisationId, viewer, onData, onError), [cls.id, cls.organisationId, viewer.id, viewer.role])
  const [editing, setEditing] = useState<{ questions: Question[]; passMark: number } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [sent, setSent] = useState('')

  if (assessment.loading) return null
  if (assessment.error) return <ErrorNote>{t('The questions could not be loaded. Check your connection and reload.')}</ErrorNote>
  const a = assessment.data
  const draft = editing ?? (!a || a.questions.length === 0 ? { questions: [blank()], passMark: DEFAULT_PASS } : null)

  if (draft) {
    const set = (questions: Question[]) => setEditing({ ...draft, questions })
    const edit = (i: number, q: Partial<Question>) => set(draft.questions.map((x, j) => (j === i ? { ...x, ...q } : x)))
    const usable = tidyQuestions(draft.questions)
    const save = async () => {
      setBusy(true)
      setError('')
      try {
        await saveAssessment(cls, { questions: usable, passMark: draft.passMark })
        setEditing(null)
      } catch (e) {
        setError(friendlyError(e))
      } finally {
        setBusy(false)
      }
    }
    return (
      <Card className="space-y-4 p-5 sm:p-6">
        <div>
          <h2 className="font-semibold">{t('Pre-test and post-test questions')}</h2>
          <p className="mt-1 text-sm text-muted">{t('The same questions are asked before and after the course, so each participant’s improvement shows. Tick the correct answer: participants never see it.')}</p>
          {(answers.data?.length ?? 0) > 0 && <p className="mt-2 rounded-lg bg-[#fff4e5] px-3 py-2 text-sm text-[#8a4b00]">{t('Some participants have already answered. Changing the questions or the correct answers changes their marks too.')}</p>}
        </div>
        {draft.questions.map((q, i) => (
          <div key={i} className="space-y-2 rounded-lg border border-line p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold">{t('Question {n}', { n: i + 1 })}</span>
              {draft.questions.length > 1 && (
                <button type="button" className="text-xs font-medium text-bad" onClick={() => set(draft.questions.filter((_, j) => j !== i))}>{t('Remove')}</button>
              )}
            </div>
            <textarea rows={2} value={q.text} maxLength={QUESTION_MAX} onChange={(e) => edit(i, { text: e.target.value })} aria-label={t('Question {n}', { n: i + 1 })} className={`${inputClass} h-auto py-2`} />
            {q.options.map((o, k) => (
              <label key={k} className="flex items-center gap-2">
                <input type="radio" name={`answer-${i}`} checked={q.answer === k} onChange={() => edit(i, { answer: k })} aria-label={t('Correct answer')} className="size-4 accent-[var(--color-good,#16a34a)]" />
                <input value={o} maxLength={OPTION_MAX} onChange={(e) => edit(i, { options: q.options.map((x, j) => (j === k ? e.target.value : x)) })} placeholder={t('Option {n}', { n: k + 1 })} className={`${inputClass} !h-10 flex-1`} />
              </label>
            ))}
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              {q.options.length < MAX_OPTIONS && (
                <button type="button" className="font-medium text-accent" onClick={() => edit(i, { options: [...q.options, ''] })}>{t('+ Add an option')}</button>
              )}
              {!ready(q) && <span className="text-muted">{t('Needs the question, two options and the correct one ticked.')}</span>}
            </div>
          </div>
        ))}
        {draft.questions.length < MAX_QUESTIONS && (
          <Button variant="secondary" onClick={() => set([...draft.questions, blank()])}>{t('+ Add a question')}</Button>
        )}
        <label className="flex items-center justify-between gap-2 border-t border-line pt-4 text-sm">
          <span className="text-muted">{t('Passing mark')}</span>
          <select value={draft.passMark} onChange={(e) => setEditing({ ...draft, passMark: Number(e.target.value) })} className="h-9 rounded-md border border-line bg-white px-2 !text-sm font-medium">
            {[...new Set([40, 50, 60, 70, 75, 80, 90, 100, draft.passMark])].sort((x, y) => x - y).map((n) => <option key={n} value={n}>{n}%</option>)}
          </select>
        </label>
        <ErrorNote>{error}</ErrorNote>
        <div className="flex gap-2">
          {a && a.questions.length > 0 && <Button variant="secondary" block disabled={busy} onClick={() => setEditing(null)}>{t('Cancel')}</Button>}
          <Button block busy={busy} disabled={usable.length === 0} onClick={save}>{t('Save {n} questions', { n: usable.length })}</Button>
        </div>
      </Card>
    )
  }

  const rows = assessmentRows(people, answers.data ?? [], a!)
  // Post-tests handed in on a phone that can show its owner their scores.
  const phones = (answers.data ?? []).filter((x) => x.stage === 'post' && x.receipt).length
  const send = async () => {
    setBusy(true)
    setError('')
    setSent('')
    try {
      const n = await publishScores({ classId: cls.id, organisationId: cls.organisationId, ownerId: cls.ownerId }, a!, answers.data ?? [])
      setSent(t('Scores sent to phones: {n}', { n }))
    } catch (e) {
      setError(friendlyError(e))
    } finally {
      setBusy(false)
    }
  }
  const avg = averages(rows)
  const sign = (n: number | null) => (n === null ? '—' : `${n > 0 ? '+' : ''}${n.toFixed(1)}`)
  const exportSheet = () =>
    downloadCsv(
      `${slug(cls.name)}-pre-post-test-excel.csv`,
      toCsv([
        [t('Student ID'), t('Name'), `${t('Pre-test')} %`, `${t('Post-test')} %`, t('Change'), t('Result')],
        ...rows.map((r) => [r.studentId, r.studentName, r.pre ?? '', r.post ?? '', r.change === null ? '' : r.change, r.passed === null ? '' : r.passed ? t('Pass') : t('Fail')]),
        [],
        [t('Passing mark'), `${a!.passMark}%`],
      ]),
      true,
    )

  return (
    <Card className="space-y-4 p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-semibold">{t('Pre-test and post-test')}</h2>
          <p className="mt-1 text-sm text-muted">{t('{n} questions · passing mark {p}%. Open each test from the live session screen.', { n: a!.questions.length, p: a!.passMark })}</p>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" onClick={() => setEditing({ questions: a!.questions, passMark: a!.passMark })}>{t('Edit questions')}</Button>
          {!setup && <Button variant="secondary" onClick={exportSheet}>{t('Export for Excel')}</Button>}
        </div>
      </div>
      {setup ? null : (<>
      {phones > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-canvas px-4 py-3 text-sm">
          <span className="text-muted">{sent || t('Participants see their own scores on their phone when the post-test closes. Changed a correct answer? Send them again.')}</span>
          <Button variant="secondary" busy={busy} onClick={send}>{t('Send scores again')}</Button>
        </div>
      )}
      <ErrorNote>{error}</ErrorNote>
      <div className="grid grid-cols-3 gap-2">
        <Stat label={t('Average before')} value={formatPercent(avg.pre)} />
        <Stat label={t('Average after')} value={formatPercent(avg.post)} />
        <Stat label={t('Passed')} value={avg.took ? `${avg.passed} / ${avg.took}` : '—'} />
      </div>
      <div className="overflow-x-auto rounded-lg border border-line">
        <table className="w-full min-w-[32rem] text-left text-sm">
          <thead className="bg-slate-50 text-xs text-muted">
            <tr>
              <th className="py-2 pr-2 pl-4 font-medium">{t('Student ID')}</th>
              <th className="px-2 py-2 font-medium">{t('Name')}</th>
              <th className="px-2 py-2 text-right font-medium">{t('Pre-test')}</th>
              <th className="px-2 py-2 text-right font-medium">{t('Post-test')}</th>
              <th className="px-2 py-2 text-right font-medium">{t('Change')}</th>
              <th className="py-2 pr-4 pl-2 text-right font-medium">{t('Result')}</th>
            </tr>
          </thead>
          <tbody className="tabular divide-y divide-line">
            {rows.map((r) => (
              <tr key={r.key}>
                <td className="py-2 pr-2 pl-4 font-medium">{shownId(r.studentId)}</td>
                <td className="px-2 py-2">{r.studentName}</td>
                <td className="px-2 py-2 text-right">{formatPercent(r.pre)}</td>
                <td className="px-2 py-2 text-right">{formatPercent(r.post)}</td>
                <td className={`px-2 py-2 text-right ${r.change !== null && r.change > 0 ? 'text-good' : r.change !== null && r.change < 0 ? 'text-bad' : ''}`}>{sign(r.change)}</td>
                <td className="py-2 pr-4 pl-2 text-right">
                  {r.passed === null ? <span className="text-muted">—</span> : r.passed ? <span className="font-semibold text-good">{t('Pass')}</span> : <span className="font-semibold text-bad">{t('Fail')}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      </>)}
    </Card>
  )
}

/** Participant phone: the open test, once they have checked in. One go per test. */
export function AssessmentPrompt({ token, studentId, active }: { token: string; studentId: string; active: boolean }) {
  const [paper, setPaper] = useState<Paper | null>(null)
  const [picked, setPicked] = useState<number[]>([])
  const [handedIn, setHandedIn] = useState<'done' | 'already' | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => (active ? subscribePaper(token, setPaper) : undefined), [token, active])
  const memo = paper ? `assess.${paper.classId}.${paper.stage}.${studentKey(studentId)}` : ''
  useEffect(() => {
    setPicked([])
    setError('')
    setHandedIn(memo && localStorage.getItem(memo) ? 'done' : null)
  }, [memo])

  if (!active || !paper) return null
  const title = t(STAGE_LABEL[paper.stage])
  if (handedIn) {
    return (
      <Card className="mt-4 p-5 text-center">
        <p className="font-semibold text-good">✓ {handedIn === 'done' ? t('{stage} handed in', { stage: title }) : t('You have already answered the {stage}', { stage: title.toLowerCase() })}</p>
        <p className="mt-1 text-sm text-muted">{paper.stage === 'post' && handedIn === 'done' ? t('Your pre-test and post-test scores show here when the trainer closes the post-test.') : t('Your trainer will go through the results.')}</p>
      </Card>
    )
  }
  const complete = paper.questions.every((_, i) => picked[i] !== undefined)
  const send = async () => {
    setBusy(true)
    setError('')
    try {
      const { result, receipt } = await submitAnswers(paper, studentId, paper.questions.map((_, i) => picked[i]))
      try {
        localStorage.setItem(memo, '1')
        if (receipt) {
          localStorage.setItem(scoreMemo(token, studentId), receipt)
          window.dispatchEvent(new Event('dobry-score'))
        }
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
    <Card className="mt-4 space-y-4 p-5 ring-2 ring-accent">
      <div>
        <p className="text-lg font-semibold tracking-tight">{title}</p>
        <p className="mt-1 text-sm text-muted">{t('{n} questions. Choose one answer for each, then hand it in. You can only hand it in once.', { n: paper.questions.length })}</p>
      </div>
      {paper.questions.map((q, i) => (
        <fieldset key={i} className="space-y-2">
          <legend className="text-sm font-semibold">{i + 1}. {q.text}</legend>
          {q.options.map((o, k) => (
            <label key={k} className={`flex cursor-pointer items-center gap-3 rounded-lg border px-3 py-2.5 text-sm ${picked[i] === k ? 'border-accent bg-accent/10' : 'border-line'}`}>
              <input type="radio" name={`q${i}`} checked={picked[i] === k} onChange={() => setPicked((p) => Object.assign([...p], { [i]: k }))} className="size-4" />
              <span>{o}</span>
            </label>
          ))}
        </fieldset>
      ))}
      <ErrorNote>{error}</ErrorNote>
      <Button size="lg" block busy={busy} disabled={!complete} onClick={send}>{complete ? t('Hand in') : t('Answer every question to hand in')}</Button>
    </Card>
  )
}

const scoreMemo = (token: string, studentId: string) => `assess.score.${token}.${studentKey(studentId)}`
const readMemo = (key: string) => {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

/**
 * Participant phone: their own pre-test and post-test scores, once the trainer closes the
 * post-test. Only the phone that handed in the post-test has the receipt to find them.
 */
export function MyScoreCard({ token, studentId }: { token: string; studentId: string }) {
  const key = scoreMemo(token, studentId)
  const [receipt, setReceipt] = useState(() => readMemo(key))
  const [mine, setMine] = useState<MyScore | null>(null)
  useEffect(() => {
    const again = () => setReceipt(readMemo(key))
    again()
    window.addEventListener('dobry-score', again)
    return () => window.removeEventListener('dobry-score', again)
  }, [key])
  useEffect(() => (receipt ? subscribeMyScore(receipt, setMine) : setMine(null)), [receipt])
  if (!mine) return null
  const change = mine.pre === null ? null : Math.round((mine.post - mine.pre) * 10) / 10
  return (
    <Card className="mt-4 space-y-3 p-5">
      <p className="font-semibold">{t('Your test scores')}</p>
      <div className="grid grid-cols-3 gap-2">
        <Stat label={t('Pre-test')} value={formatPercent(mine.pre)} />
        <Stat label={t('Post-test')} value={formatPercent(mine.post)} />
        <Stat label={t('Change')} value={change === null ? '—' : `${change > 0 ? '+' : ''}${change.toFixed(1)}`} />
      </div>
      <p className={`text-sm font-semibold ${mine.passed ? 'text-good' : 'text-bad'}`}>
        {mine.passed ? t('Passed (passing mark {p}%)', { p: mine.passMark }) : t('Not passed (passing mark {p}%)', { p: mine.passMark })}
      </p>
      <p className="text-xs text-muted">{t('Keep these if a course evaluation form asks for your pre-test and post-test scores.')}</p>
    </Card>
  )
}
