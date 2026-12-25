/**
 * Shapes met on 211 Screaming Frog exports published on GitHub: a title line
 * above the header, translated column names, a decimal comma, semicolons.
 * Headers and status texts are copied from those files; the addresses are ours.
 */
import { describe, expect, it } from 'vitest'
import { convertCsv, decodeCsv } from '../src/sfImport.js'

const GERMAN = [
  '"Adresse","Inhaltstyp","Status-Code","Status","Indexierbarkeit","Indexierbarkeitsstatus","Titel 1","Länge von Titel 1","Meta Description 1","H1-1","H1-2","Meta Robots 1","X-Robots-Tag 1","Canonical-Linkelement 1","Größe (Bytes)","Wortanzahl","Crawltiefe","Inlinks","Outlinks","Einzigartige Outlinks","Externe Outlinks","Einzigartige externe Outlinks","Hash","Antwortzeit","Umleitungs-URL","Umleitungs-Typ","Language","Crawlzeitstempel"',
  '"https://a.test/","text/html; charset=UTF-8","200","OK","Indexierbar","","Startseite","10","Willkommen","Hallo","","index,follow","","https://a.test/","76087","1716","0","1917","192","66","9","8","7995353d","1,062","","","de","2024-08-27 17:01:45"',
  '"https://a.test/alt","text/html","301","Moved Permanently","Nicht indexierbar","Umgeleitet","","0","","","","","","","0","0","1","1","0","0","0","0","","0,036","https://a.test/neu","HTTP-Umleitung","","2024-08-27 17:01:46"',
  '"https://a.test/privat","","0","Von robots.txt gesperrt","Nicht indexierbar","Von robots.txt gesperrt","","0","","","","","","","0","0","1","1","0","0","0","0","","0,000","","","",""'
].join('\n')

const FRENCH = [
  '"Adresse","Type de contenu","Code HTTP","Statut","Indexabilité","Statut d\'indexabilité","Title 1","Meta Description 1","H1-1","Meta Robots 1","Balise X-Robots 1","Élément de lien en version canonique 1","Taille (octets)","Nombre de mots","Crawl profondeur","Liens sortants","Liens sortants uniques","Liens sortants externes","Liens sortants externes uniques","Hachage","Temps de réponse","URL de redirection","Language","Horodatage du crawl"',
  '"https://a.test/","text/html; charset=utf-8","200","OK","Non indexable","Canonisé","Accueil","Bienvenue","Bonjour","","","https://a.test/fr","122203","386","0","28","17","8","6","d2d1ff09","0,209","","fr-fr","2026-02-10 15:48:46"',
  '"https://a.test/prive","","0","Bloqué par robots.txt","Non indexable","Bloqué par robots.txt","","","","","","","0","0","1","0","0","0","0","","0,000","","",""'
].join('\n')

describe('Screaming Frog exports as people have them', () => {
  it('reads the title line that older versions write above the header', () => {
    const r = convertCsv('"Internal - All"\n"Address","Content","Status Code","Title 1"\n"https://a.test/","text/html","200","Hi"\n')
    expect(r.export.export.pages).toHaveLength(1)
    expect(r.export.pages[0]).toMatchObject({ url: 'https://a.test/', contentType: 'text/html', title: 'Hi' })
    expect(r.mapping.rows).toBe(1)
  })

  it('reads that title line after a spreadsheet padded it with empty cells', () => {
    expect(convertCsv('Internal - All,,,\nAddress,Content,Status Code,Title 1\nhttps://a.test/,text/html,200,Hi\n').export.pages).toHaveLength(1)
  })

  it('still refuses a file whose second line is no header either', () => {
    expect(() => convertCsv('Notes\nBuy milk\n')).toThrow(/no Address\/URL column/)
  })

  it('numbers the rows as the file does, title line included', () => {
    const r = convertCsv('"Internal - All"\nAddress,Status Code\nhttps://a.test/,200\nmailto:x@a.test,0\n')
    expect(r.mapping.skipped).toEqual([{ line: 4, reason: 'non-http address "mailto:x@a.test"' }])
  })

  it('reads a German export', () => {
    const r = convertCsv(GERMAN)
    expect(r.export.pages[0]).toMatchObject({
      url: 'https://a.test/', statusCode: 200, contentType: 'text/html; charset=UTF-8', depth: 0, indexable: true, title: 'Startseite', metaDescription: 'Willkommen',
      canonical: 'https://a.test/', htmlLang: 'de', robotsMeta: 'index,follow', h1Count: 1, wordCount: 1716, linksInternal: 66, linksExternal: 8, responseTimeMs: 1062, byteSize: 76087
    })
    expect(r.export.pages[1]).toMatchObject({ statusCode: 301, finalUrl: 'https://a.test/neu', redirectHops: 1, indexable: false })
    expect(r.mapping.mapped).toHaveProperty('xRobotsTag')
    expect(r.mapping.mapped).not.toHaveProperty('contentFingerprint')
  })

  it('reads a French export', () => {
    const r = convertCsv(FRENCH)
    expect(r.export.pages[0]).toMatchObject({
      statusCode: 200, contentType: 'text/html; charset=utf-8', depth: 0, indexable: false, title: 'Accueil', canonical: 'https://a.test/fr', htmlLang: 'fr-fr',
      wordCount: 386, linksInternal: 17, linksExternal: 6, responseTimeMs: 209, byteSize: 122203
    })
    expect(r.mapping.mapped).toHaveProperty('xRobotsTag')
  })

  it('an address robots.txt kept the Frog out of is stored in English, which the checks read', () => {
    expect(convertCsv(GERMAN).export.pages[2].fetchError).toBe('Blocked by robots.txt')
    expect(convertCsv(FRENCH).export.pages[1].fetchError).toBe('Blocked by robots.txt')
  })

  it('reads the Spanish and Italian names it knows, and says that some columns may be missing', () => {
    const es = convertCsv('Dirección,Tipo de contenido,Código de respuesta,Respuesta,Indexabilidad,Título 1,Recuento de palabras\nhttps://a.test/,text/html,200,OK,Indexable,Hola,12\n')
    expect(es.export.pages[0]).toMatchObject({ statusCode: 200, contentType: 'text/html', indexable: true, title: 'Hola', wordCount: 12 })
    const it = convertCsv('Indirizzo,Tipo di contenuto,Codice di stato,Stato,Indicizzabilità,Titolo 1,Conteggio delle parole\nhttps://a.test/,text/html,200,OK,Indicizzabile,Ciao,9\n')
    expect(it.export.pages[0]).toMatchObject({ statusCode: 200, indexable: true, title: 'Ciao', wordCount: 9 })
    for (const r of [es, it, convertCsv(GERMAN)]) expect(r.mapping.notes.join(' ')).toMatch(/not in English/)
    expect(convertCsv('Address,Title 1\nhttps://a.test/,Hi\n').mapping.notes.join(' ')).not.toMatch(/not in English/)
  })

  it('names the language as the problem when a wide crawl export has no column name it knows', () => {
    const header = ['アドレス', ...Array.from({ length: 24 }, (_, i) => `列${i}`)].join(',')
    expect(() => convertCsv(`${header}\nhttps://a.test/${',x'.repeat(24)}\n`)).toThrow(/Set it to English/)
  })

  it('reads a decimal comma in Response Time, which an English export has on a European computer', () => {
    const r = convertCsv('Address,Status Code,Response Time\nhttps://a.test/,200,"3,173"\nhttps://a.test/b,200,0.25\n')
    expect(r.export.pages.map((p) => p.responseTimeMs)).toEqual([3173, 250])
  })

  it('reads semicolons, tabs and the sep= line Excel writes', () => {
    for (const [head, d] of [['', ';'], ['', '\t'], ['sep=;\r\n', ';'], ['Internal - All\n', ';']]) {
      const r = convertCsv(`${head}${['Address', 'Status Code', 'Title 1', 'Response Time'].join(d)}\n${['https://a.test/', '200', 'Tea, coffee', '0,5'].join(d)}\n`)
      expect(r.export.pages[0]).toMatchObject({ url: 'https://a.test/', statusCode: 200, title: 'Tea, coffee', responseTimeMs: 500 })
    }
  })

  it('reads a file Excel saved in its own encoding', () => {
    const text = 'Address,Title 1\nhttps://a.test/,Caf\u00e9\n'
    for (const bytes of [Buffer.from(text), Buffer.from(text, 'latin1'), Buffer.from('\uFEFF' + text, 'utf16le')]) {
      expect(convertCsv(decodeCsv(bytes)).export.pages[0].title).toBe('Caf\u00e9')
    }
  })
})
