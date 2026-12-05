import { useState } from 'react'
import { setWalkIns } from '../data/classes'
import { t } from '../lib/i18n'
import type { WeeklyClass } from '../lib/types'
import { Card, ErrorNote, friendlyError } from './ui'

/** Training: how check-ins are checked against the course's participant list. */
export function ListCheckCard({ cls }: { cls: WeeklyClass }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const toggle = async (on: boolean) => {
    setBusy(true)
    setError('')
    try {
      await setWalkIns(cls, on)
    } catch (e) {
      setError(friendlyError(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Card className="p-5 sm:p-6">
      <h2 className="font-semibold">{t('Checking against this list')}</h2>
      <p className="mt-1 text-sm text-muted">
        {t('Participants type their ID and their name. You are told when a name is typed differently from this list, or when an ID is used again from another phone.')}
      </p>
      <label className="mt-4 flex cursor-pointer items-center justify-between gap-3 rounded-lg bg-canvas px-4 py-3">
        <span>
          <span className="block text-sm font-semibold">{t('Let people who are not on the list check in')}</span>
          <span className="block text-xs text-muted">
            {cls.walkIns
              ? t('On: a walk-in or a substitute can check in, and is marked “Not on the participant list” for you to sort out.')
              : t('Off: an ID that is not on the list is turned away and told to speak to you.')}
          </span>
        </span>
        <input type="checkbox" role="switch" aria-label={t('Let people who are not on the list check in')} checked={Boolean(cls.walkIns)} disabled={busy} onChange={(e) => toggle(e.target.checked)} className="size-5 shrink-0 accent-accent" />
      </label>
      <ErrorNote>{error}</ErrorNote>
    </Card>
  )
}
