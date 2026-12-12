import { classifyItem } from './itemTracker'
import { ItemKind } from './progress.types'

/**
 * What the `items` command queues: one page of any kind, with the data its
 * handler needs. scraper-api's retry builds these from the failed items'
 * stored `data`, so a retried voice actor keeps the names its row is keyed on
 * and a retried character keeps the anime it belongs to.
 */
export interface ItemSpec {
  kind: ItemKind
  data: Record<string, unknown>
}

/** The kinds `items` can run, and the type tag their handler dispatch uses. */
export const RETRYABLE_KINDS: Partial<Record<ItemKind, string | null>> = {
  anime: null,
  cast: 'characters_staff',
  episodes: 'episodes',
  character: 'character',
  person: 'voice_actor',
  manga: 'manga',
  manga_cast: 'manga_characters',
}

function isMalUrl(value: unknown): value is string {
  if (typeof value !== 'string') {
    return false
  }
  try {
    const url = new URL(value)
    return (
      (url.protocol === 'https:' || url.protocol === 'http:') &&
      url.hostname.replace(/^www\./, '') === 'myanimelist.net'
    )
  } catch {
    return false
  }
}

/**
 * Parses one `items` argument: a MAL URL, or a JSON object with at least a
 * `url` (and `kind`, or a `type` tag). Throws with the reason when it cannot
 * be run.
 */
export function parseItemSpec(arg: string): ItemSpec {
  const trimmed: string = arg.trim()
  let data: Record<string, unknown>
  if (trimmed.startsWith('{')) {
    let parsed: unknown
    try {
      parsed = JSON.parse(trimmed)
    } catch (err) {
      throw new Error(`not valid JSON: ${trimmed.slice(0, 80)}`)
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error(`not an object: ${trimmed.slice(0, 80)}`)
    }
    data = { ...(parsed as Record<string, unknown>) }
  } else {
    data = { url: trimmed }
  }

  if (!isMalUrl(data.url)) {
    throw new Error(
      `not a myanimelist.net URL: ${String(data.url).slice(0, 80)}`,
    )
  }

  const requested: unknown = data.kind
  delete data.kind
  const kind: ItemKind =
    typeof requested === 'string' && requested in RETRYABLE_KINDS
      ? (requested as ItemKind)
      : classifyItem(data)
  if (!(kind in RETRYABLE_KINDS)) {
    throw new Error(`cannot run a ${kind} page on its own: ${data.url}`)
  }

  const type: string | null | undefined = RETRYABLE_KINDS[kind]
  if (type) {
    data.type = type
  } else {
    delete data.type
  }
  if (
    (kind === 'cast' || kind === 'episodes' || kind === 'manga_cast') &&
    !data.id
  ) {
    throw new Error(
      `a ${kind} item needs the id of its anime or manga: ${data.url}`,
    )
  }
  return { kind, data }
}
