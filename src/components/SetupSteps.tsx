import { Link } from 'react-router-dom'
import { t } from '../lib/i18n'

/** Training: the steps of setting up a course. The course details form is the first. */
export const SETUP_STEPS = ['list', 'attendance', 'tests', 'evaluation', 'review'] as const
export type SetupStep = (typeof SETUP_STEPS)[number]
export const SETUP_LABEL: Record<SetupStep, string> = {
  list: 'Participants',
  attendance: 'Attendance rule',
  tests: 'Pre-test and post-test',
  evaluation: 'Course evaluation',
  review: 'Check and finish',
}

/**
 * Where the trainer is in setting up a course. Before the course exists (on its details form) the
 * later steps are shown but cannot be opened yet.
 */
export function SetupSteps({ current, classId, onPick }: { current: SetupStep | 'details'; classId?: string; onPick?: (step: SetupStep) => void }) {
  const pill = 'inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 font-medium'
  const here = `${pill} bg-accent text-white`
  const other = `${pill} bg-canvas text-muted`
  return (
    <ol className="flex flex-wrap gap-x-1 gap-y-2 text-xs" aria-label={t('Set up the course')}>
      <li>
        {current === 'details' ? (
          <span className={here} aria-current="step"><span className="tabular">1</span> {t('Course details')}</span>
        ) : (
          <Link to={`/app/timetable/${classId}`} className={`${other} hover:text-ink`}>
            <span className="text-good">✓</span> {t('Course details')}
          </Link>
        )}
      </li>
      {SETUP_STEPS.map((s, i) => (
        <li key={s}>
          {onPick ? (
            <button type="button" onClick={() => onPick(s)} aria-current={s === current ? 'step' : undefined} className={s === current ? here : `${other} hover:text-ink`}>
              <span className="tabular">{i + 2}</span> {t(SETUP_LABEL[s])}
            </button>
          ) : (
            <span className={`${other} opacity-70`}>
              <span className="tabular">{i + 2}</span> {t(SETUP_LABEL[s])}
            </span>
          )}
        </li>
      ))}
    </ol>
  )
}
