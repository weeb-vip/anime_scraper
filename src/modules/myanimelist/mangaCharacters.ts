// The characters tab of a MAL manga page: /manga/<id>/<slug>/characters.
//
// Same character list as an anime's /characters tab, minus the voice actors --
// a manga has no cast. Each character is its own table:
//
//   <table class="js-manga-character-table">
//     <td><a href=".../character/601/Alucard"><img data-src="..."></a></td>
//     <td>
//       <div class="spaceit_pad"><a href=".../character/601/Alucard">
//         <h3 class="h3_character_name">Alucard</h3></a></div>
//       <div class="spaceit_pad"><small>Main</small></div>
//     </td>
//   </table>
//
// The character's MAL id is in the href and is the only identity worth keying
// on: it is what lets Alucard from the Hellsing manga and Alucard from Hellsing
// Ultimate be the same row. Names collide and get rewritten; the id does not.

export interface RawMangaCharacter {
  readonly name: string | null
  readonly href: string | null
  readonly image: string | null
  readonly role: string | null
}

export interface MangaCharacter {
  readonly malCharacterId: number
  readonly name: string
  readonly url: string
  readonly image: string | null
  readonly role: string
}

// Runs in the page, so it has to be self-contained: puppeteer serialises the
// function body and nothing it closes over comes along.
export function readMangaCharacters(): RawMangaCharacter[] {
  const norm = (s: string | null | undefined): string | null => {
    const out: string = (s || '').replace(/\s+/g, ' ').trim()

    return out || null
  }

  return Array.from(
    document.querySelectorAll('table.js-manga-character-table'),
  ).map((table: Element) => {
    const nameAnchor: Element | null =
      table.querySelector('h3.h3_character_name')?.closest('a') || null
    const anyAnchor: Element | null = table.querySelector(
      'a[href*="/character/"]',
    )
    const img: Element | null = table.querySelector('img')

    return {
      name: norm(table.querySelector('h3.h3_character_name')?.textContent),
      href: (nameAnchor || anyAnchor)?.getAttribute('href') || null,
      // lazyload: the real URL is in data-src, src is a placeholder.
      image: img?.getAttribute('data-src') || img?.getAttribute('src') || null,
      role: norm(table.querySelector('.spaceit_pad small')?.textContent),
    }
  })
}

// https://myanimelist.net/character/601/Alucard -> 601
export function malCharacterIdFromUrl(
  url: string | null | undefined,
): number | null {
  const match: RegExpMatchArray | null = (url || '').match(/\/character\/(\d+)/)

  return match ? parseInt(match[1], 10) : null
}

// Drops what cannot be keyed: a row without a character id has no identity to
// dedupe on, and writing it would recreate exactly the per-title duplicates the
// id is there to prevent. Repeats of the same id (MAL does not emit them, but a
// partial reload could) keep the first.
export function toMangaCharacters(raw: RawMangaCharacter[]): MangaCharacter[] {
  const seen: Set<number> = new Set()
  const out: MangaCharacter[] = []

  for (const row of raw || []) {
    const malCharacterId: number | null = malCharacterIdFromUrl(row.href)
    if (!malCharacterId || !row.name || seen.has(malCharacterId)) {
      continue
    }
    seen.add(malCharacterId)
    out.push({
      malCharacterId,
      name: row.name,
      url: row.href.split('?')[0],
      image: row.image || null,
      role: row.role || 'Unknown',
    })
  }

  return out
}
