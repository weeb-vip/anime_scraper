/**
 * @jest-environment jsdom
 */
import * as fs from 'fs'
import * as path from 'path'
import {
  malCharacterIdFromUrl,
  readMangaCharacters,
  RawMangaCharacter,
  toMangaCharacters,
} from './mangaCharacters'

/*
  The fixture is MAL's own markup for /manga/267/Hellsing/characters, trimmed
  to the character list. Hellsing because its characters are also in two anime
  (Hellsing, Hellsing Ultimate) -- the case the shared character row is for.
*/
const FIXTURE: string = fs.readFileSync(
  path.join(__dirname, '__fixtures__', 'hellsing-characters.html'),
  'utf8',
)

describe('readMangaCharacters', () => {
  let raw: RawMangaCharacter[]

  beforeAll(() => {
    document.body.innerHTML = FIXTURE
    raw = readMangaCharacters()
  })

  it('reads every character on the page', () => {
    expect(raw).toHaveLength(35)
  })

  it('reads name, link, image and role from one entry', () => {
    expect(raw[0]).toEqual({
      name: 'Alucard',
      href: 'https://myanimelist.net/character/601/Alucard',
      image:
        'https://cdn.myanimelist.net/r/42x62/images/characters/15/74607.jpg?s=47c3d0a9a44852f8fe971601ae85a20d',
      role: 'Main',
    })
  })

  it('keeps MAL\'s "Family, Given" names whole, as the anime page writes them', () => {
    expect(raw.map((r) => r.name)).toContain('Victoria, Seras')
    expect(raw.map((r) => r.name)).toContain(
      'Fairbrook Wingates Hellsing, Integra',
    )
  })

  it('reads Main and Supporting roles', () => {
    const roles: string[] = raw.map((r) => r.role)

    expect(roles.filter((r) => r === 'Main')).toHaveLength(4)
    expect(roles.filter((r) => r === 'Supporting')).toHaveLength(31)
  })

  it('returns nothing on a page with no character list', () => {
    document.body.innerHTML = '<div id="content"><p>No characters</p></div>'

    expect(readMangaCharacters()).toEqual([])
  })
})

describe('toMangaCharacters', () => {
  beforeAll(() => {
    document.body.innerHTML = FIXTURE
  })

  it('keys every character on its MAL character id', () => {
    const characters = toMangaCharacters(readMangaCharacters())

    expect(characters).toHaveLength(35)
    expect(characters[0]).toEqual({
      malCharacterId: 601,
      name: 'Alucard',
      url: 'https://myanimelist.net/character/601/Alucard',
      image:
        'https://cdn.myanimelist.net/r/42x62/images/characters/15/74607.jpg?s=47c3d0a9a44852f8fe971601ae85a20d',
      role: 'Main',
    })
    expect(new Set(characters.map((c) => c.malCharacterId)).size).toBe(35)
  })

  it('drops rows it cannot key, rather than writing them by name', () => {
    const characters = toMangaCharacters([
      { name: 'No Link', href: null, image: null, role: 'Main' },
      {
        name: 'Bad Link',
        href: 'https://myanimelist.net/people/1/x',
        image: null,
        role: 'Main',
      },
      {
        name: null,
        href: 'https://myanimelist.net/character/9/x',
        image: null,
        role: 'Main',
      },
    ])

    expect(characters).toEqual([])
  })

  it('keeps the first of a repeated id and defaults a missing role', () => {
    const characters = toMangaCharacters([
      {
        name: 'Alucard',
        href: 'https://myanimelist.net/character/601/Alucard',
        image: null,
        role: null,
      },
      {
        name: 'Alucard',
        href: 'https://myanimelist.net/character/601/Alucard',
        image: null,
        role: 'Main',
      },
    ])

    expect(characters).toHaveLength(1)
    expect(characters[0].role).toBe('Unknown')
    expect(characters[0].image).toBeNull()
  })
})

describe('malCharacterIdFromUrl', () => {
  it('reads the id from a character URL', () => {
    expect(
      malCharacterIdFromUrl(
        'https://myanimelist.net/character/624/Seras_Victoria',
      ),
    ).toBe(624)
  })

  it('returns null for anything else', () => {
    expect(
      malCharacterIdFromUrl('https://myanimelist.net/people/1/x'),
    ).toBeNull()
    expect(malCharacterIdFromUrl(null)).toBeNull()
  })
})
