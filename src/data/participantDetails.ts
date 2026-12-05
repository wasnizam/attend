import { collection, doc, onSnapshot, query, where, writeBatch } from 'firebase/firestore'
import { db } from '../lib/firebase'
import type { ParticipantDetails } from '../lib/participantDetails'
import type { WeeklyClass } from '../lib/types'

// Training: rosters/{classId}/details/{studentKey}. Unlike the list itself, nobody outside the
// course's trainer and the organisation's admins can read these.
const details = (rosterId: string) => collection(db, 'rosters', rosterId, 'details')

export function subscribeDetails(rosterId: string, organisationId: string, onData: (d: Map<string, ParticipantDetails>) => void, onError: (e: Error) => void) {
  return onSnapshot(
    query(details(rosterId), where('organisationId', '==', organisationId)),
    (snap) => {
      const out = new Map<string, ParticipantDetails>()
      for (const d of snap.docs) {
        const { idNumber, employer, citizenship, gender } = d.data() as ParticipantDetails
        out.set(d.id, { idNumber, employer, citizenship, gender })
      }
      onData(out)
    },
    onError,
  )
}

const BATCH = 400

/**
 * Saves each participant's details. Typed by hand they are saved in full (a cleared field is
 * removed); from an uploaded sheet they are added to what is there (`merge`).
 */
export async function saveDetails(cls: Pick<WeeklyClass, 'id' | 'organisationId' | 'ownerId'>, entries: [string, ParticipantDetails][], merge = false) {
  for (let i = 0; i < entries.length; i += BATCH) {
    const batch = writeBatch(db)
    for (const [key, d] of entries.slice(i, i + BATCH)) {
      batch.set(doc(details(cls.id), key), { ...d, organisationId: cls.organisationId, ownerId: cls.ownerId }, { merge })
    }
    await batch.commit()
  }
}

export async function removeDetails(cls: Pick<WeeklyClass, 'id'>, keys: string[]) {
  for (let i = 0; i < keys.length; i += BATCH) {
    const batch = writeBatch(db)
    for (const key of keys.slice(i, i + BATCH)) batch.delete(doc(details(cls.id), key))
    await batch.commit()
  }
}
