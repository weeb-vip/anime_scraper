import { parseItemSpec } from './itemSpecs'

describe('parseItemSpec', () => {
  it('takes a bare MAL URL', () => {
    expect(parseItemSpec('https://myanimelist.net/anime/5114')).toEqual({
      kind: 'anime',
      data: { url: 'https://myanimelist.net/anime/5114' },
    })
    expect(parseItemSpec('https://myanimelist.net/character/11/Ed')).toEqual({
      kind: 'character',
      data: {
        url: 'https://myanimelist.net/character/11/Ed',
        type: 'character',
      },
    })
  })

  it('takes the stored data of a failed item, keeping what its handler needs', () => {
    const spec = parseItemSpec(
      JSON.stringify({
        kind: 'person',
        url: 'https://myanimelist.net/people/118/Romi_Park',
        givenName: 'Romi',
        familyName: 'Park',
      }),
    )
    expect(spec).toEqual({
      kind: 'person',
      data: {
        url: 'https://myanimelist.net/people/118/Romi_Park',
        givenName: 'Romi',
        familyName: 'Park',
        type: 'voice_actor',
      },
    })
    expect(
      parseItemSpec(
        JSON.stringify({
          kind: 'cast',
          url: 'https://myanimelist.net/anime/5114',
          id: 'uuid',
        }),
      ).data,
    ).toEqual({
      url: 'https://myanimelist.net/anime/5114',
      id: 'uuid',
      type: 'characters_staff',
    })
  })

  it('refuses what it cannot run', () => {
    expect(() => parseItemSpec('https://example.com/anime/1')).toThrow(
      'not a myanimelist.net URL',
    )
    expect(() => parseItemSpec('{nope')).toThrow('not valid JSON')
    expect(() =>
      parseItemSpec('https://myanimelist.net/anime/season/2027/winter'),
    ).toThrow('cannot run a season page')
    expect(() =>
      parseItemSpec(
        JSON.stringify({
          kind: 'cast',
          url: 'https://myanimelist.net/anime/5114',
        }),
      ),
    ).toThrow('needs the id')
  })
})
