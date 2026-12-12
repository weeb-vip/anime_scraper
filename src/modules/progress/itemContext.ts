import { AsyncLocalStorage } from 'async_hooks'

/**
 * The item a piece of code is running on behalf of.
 *
 * Every task the cluster runs is wrapped (see ItemTracker.wrapTask) so its
 * handler -- and everything it awaits -- runs inside one of these. That is how
 * a queue() call inside a handler knows its parent, and how a log line written
 * deep inside myanimelist.service.ts can be tagged with the item it is about
 * without threading an id through every call.
 */
export interface ItemScope {
  id: string
  attempt: number
  /** Warning lines logged during this attempt; any make the outcome "partial". */
  warnings: string[]
  /** A better label for the item, learned while scraping (e.g. the anime's title). */
  label?: string
}

const storage = new AsyncLocalStorage<ItemScope>()

export function runInItemScope<T>(scope: ItemScope, fn: () => T): T {
  return storage.run(scope, fn)
}

export function currentItemScope(): ItemScope | undefined {
  return storage.getStore()
}

/** Keeps at most this many warnings per attempt; the rest are counted, not kept. */
const MAX_WARNINGS = 20

export function noteItemWarning(message: string): void {
  const scope = storage.getStore()
  if (!scope) {
    return
  }
  if (scope.warnings.length < MAX_WARNINGS) {
    scope.warnings.push(
      message.length > 300 ? message.slice(0, 297) + '...' : message,
    )
  }
}

/** Gives the current item a better label than its URL, once the page says what it is. */
export function labelCurrentItem(label: string | null | undefined): void {
  const scope = storage.getStore()
  if (scope && label && label.trim()) {
    scope.label = label.trim()
  }
}

/** The prefix a log line carries when it belongs to an item: `[item:anime:5114] `. */
export function itemTag(id: string | undefined): string {
  return id ? `[item:${id}] ` : ''
}
