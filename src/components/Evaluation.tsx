import { useEffect, useState } from 'react'
import { setEvalUrl, subscribeSessionLink } from '../data/sessions'
import { useEditableClasses } from '../hooks/useClasses'
import { useLive } from '../hooks/useLive'
import { t } from '../lib/i18n'
import type { Session, SessionLink } from '../lib/types'
import { SurveyLive } from './Survey'
import { Button, Card, ErrorNote, buttonClass, friendlyError, inputClass } from './ui'

/** A pasted link as a plain https address, or null if it is not one. */
export function cleanEvalUrl(raw: string): string | null {
  const text = raw.trim()
  if (!text || text.length > 500) return null
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`)
    if (url.protocol !== 'https:' || !url.hostname.includes('.')) return null
    return url.href
  } catch {
    return null
  }
}

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname
  } catch {
    return url
  }
}

/**
 * Live session (trainer): paste the link to a course evaluation form, such as the one the funder
 * gives for the programme, and show it on everyone's phone. The form itself stays where it is.
 */
export function EvaluationControl({ session }: { session: Session }) {
  const link = useLive<SessionLink | null>(session.token ? (onData) => subscribeSessionLink(session.token!, onData) : null, [session.token])
  const classes = useEditableClasses()
  const remembered = classes.data?.find((c) => c.id === session.classId)?.evalUrl ?? ''
  const showing = link.data?.evalUrl ?? null
  const [typed, setTyped] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  if (!session.token || link.loading) return null
  const value = typed ?? remembered

  const run = async (url: string | null) => {
    setBusy(true)
    setError('')
    try {
      await setEvalUrl(session, url)
      setTyped(null)
    } catch (e) {
      setError(friendlyError(e))
    } finally {
      setBusy(false)
    }
  }
  const show = () => {
    const url = cleanEvalUrl(value)
    if (!url) return setError(t('Paste the full link to the form, starting with https://'))
    run(url)
  }

  return (
    <div className="mt-3 rounded-lg border border-line p-4">
      <p className="font-semibold">{t('Course evaluation')}</p>
      <SurveyLive session={session} />
      <p className="mt-4 border-t border-line pt-3 text-sm font-semibold">{t('A form you were given (link)')}</p>
      {showing ? (
        <>
          <p className="mt-1 text-sm text-muted">
            {t('Showing on everyone’s phone:')} <span className="font-medium break-all text-ink">{hostOf(showing)}</span>
          </p>
          <ErrorNote>{error}</ErrorNote>
          <Button className="mt-3" variant="secondary" busy={busy} onClick={() => run(null)}>{t('Stop showing')}</Button>
        </>
      ) : (
        <>
          <p className="mt-1 text-sm text-muted">{t('Such as the funder’s evaluation form. Participants get a button to open it, under their test scores.')}</p>
          <div className="mt-3 flex flex-col gap-2 sm:flex-row">
            <input
              type="url"
              inputMode="url"
              value={value}
              maxLength={500}
              placeholder="https://"
              aria-label={t('Evaluation form link')}
              onChange={(e) => setTyped(e.target.value)}
              className={`${inputClass} !h-10 flex-1`}
            />
            <Button variant="secondary" busy={busy} disabled={!value.trim()} onClick={show}>{t('Show to participants')}</Button>
          </div>
          <ErrorNote>{error}</ErrorNote>
        </>
      )}
    </div>
  )
}

/** Participant phone: a button to the course evaluation form, while the trainer is showing it. */
export function EvaluationPrompt({ token }: { token: string }) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => subscribeSessionLink(token, (l) => setUrl(l?.evalUrl ? cleanEvalUrl(l.evalUrl) : null)), [token])
  if (!url) return null
  return (
    <Card className="mt-4 space-y-3 p-5">
      <div>
        <p className="font-semibold">{t('Evaluation form')}</p>
        <p className="mt-1 text-sm text-muted">{t('Your trainer asks you to fill in the course evaluation form.')}</p>
      </div>
      <a href={url} target="_blank" rel="noopener noreferrer" className={buttonClass({ size: 'lg', block: true })}>
        {t('Open the evaluation form')}
      </a>
      <p className="text-center text-xs text-muted">{t('Opens {site}', { site: hostOf(url) })}</p>
    </Card>
  )
}
