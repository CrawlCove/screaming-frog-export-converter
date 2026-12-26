/**
 * Screaming Frog → Crawl Cove export converter — pure, no network.
 *
 * Reads the CSV Screaming Frog writes for its Internal tab (File → Export →
 * Internal → All, usually `internal_all.csv`, or Bulk Export → Internal) and
 * emits a Crawl Cove crawl export (crawlcove-export-spec v1.0.0), so a Frog
 * crawl can be loaded into crawlcove-mcp's `load_export`, diffed against a
 * Crawl Cove crawl, or fed to anything else built on the spec.
 *
 * German and French exports are read too (names copied from real ones); Spanish
 * and Italian in part. Keep the aliases in step with the desktop app's importer.
 *
 * Column names are matched by ALIAS after normalising (lower-case, letters and
 * digits only), because the Frog's headers vary by version ("Content" vs
 * "Content Type", "H1-1" vs "h1 – 1", "Size (bytes)" vs "Size"). Every mapping
 * decision is reported, and every field that has no Frog source is left null
 * or at its documented default rather than guessed. The `.seospiderconfig`
 * file is Java serialisation, not a text format, and is NOT converted — see
 * the README's mapping table for what to set by hand.
 */

export interface ExportPage {
  url: string
  finalUrl: string | null
  statusCode: number | null
  contentType: string | null
  depth: number | null
  indexable: boolean
  title: string | null
  titleLength: number | null
  metaDescription: string | null
  metaLength: number | null
  canonical: string | null
  htmlLang: string | null
  robotsMeta: string | null
  xRobotsTag: string | null
  h1Count: number | null
  wordCount: number | null
  linksInternal: number | null
  linksExternal: number | null
  imageCount: number | null
  imagesMissingAlt: number | null
  responseTimeMs: number | null
  byteSize: number | null
  rendered: boolean
  redirectHops: number
  fetchError: string | null
  schemaBlocks: number
  hreflangCount: number
  contentFingerprint: string
  findingsCount: number
}

export interface CrawlExport {
  schemaVersion: '1.0.0'
  exportedAt: string
  auditRunId: number
  runIncomplete: boolean
  pageCount: number
  pages: ExportPage[]
}

export type Field = keyof ExportPage

export interface MappingReport {
  /** Export field → the Frog column it was read from. */
  mapped: Partial<Record<Field, string>>
  /** Export fields with no Frog source in this file (left null / default). */
  unmapped: Field[]
  /** Frog columns this converter does not use. */
  ignoredColumns: string[]
  rows: number
  skippedRows: number
  /** Rows dropped and why (bad row length, empty address, non-http scheme). */
  skipped: Array<{ line: number; reason: string }>
  notes: string[]
}

export interface ConvertResult {
  export: CrawlExport
  mapping: MappingReport
}

export type CsvDelimiter = ',' | ';' | '\t'

/** The commonest separator outside quotes in the header line; a comma on a tie. */
function headerDelimiter(line: string): CsvDelimiter {
  const counts = { ',': 0, ';': 0, '\t': 0 }
  let inQuotes = false
  for (const ch of line) {
    if (ch === '"') inQuotes = !inQuotes
    else if (!inQuotes && (ch === ',' || ch === ';' || ch === '\t')) counts[ch]++
  }
  if (counts['\t'] > counts[','] && counts['\t'] >= counts[';']) return '\t'
  return counts[';'] > counts[','] ? ';' : ','
}

/** The separator a file uses, and its text without Excel's `sep=;` line. */
function sniffDelimiter(text: string): { text: string; delimiter: CsvDelimiter } {
  const lines = text.slice(0, 65536).split(/\r\n|\r|\n/, 2)
  const sep = /^\uFEFF?sep=([,;\t])$/i.exec(lines[0] ?? '')
  if (sep !== null) return { text: text.replace(/^[^\r\n]*(\r\n|\r|\n)?/, ''), delimiter: sep[1] as CsvDelimiter }
  // A first line with no separator is a title line ("Internal - All"): the header is under it.
  return { text, delimiter: headerDelimiter(/[,;\t]/.test(lines[0] ?? '') ? lines[0] : (lines[1] ?? '')) }
}

/** `none` is Google's short form of `noindex, nofollow`; "max-image-preview: none" is about pictures. */
function saysNoindex(directives: string): boolean {
  return /(^|[\s,])(noindex|none)(?=[\s,]|$)/i.test(directives.replace(/max-[a-z-]+\s*:\s*[^\s,]+/gi, ''))
}

/** The header's noindex, for Google or for everyone: a rule for another crawler ("otherbot: noindex, nofollow") holds until the next name. */
function headerSaysNoindex(header: string): boolean {
  let forGoogle = true
  for (const part of header.split(',')) {
    const named = /^\s*(?!max-|unavailable_after)([\w-]+)\s*:\s*(.*)$/is.exec(part)
    if (named) forGoogle = /^googlebot$/i.test(named[1])
    if (forGoogle && saysNoindex(named ? named[2] : part)) return true
  }
  return false
}

/**
 * The text of a CSV file. The Frog writes UTF-8; Excel saves the same file as
 * Windows-1252 or UTF-16.
 */
export function decodeCsv(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes)
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes)
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('windows-1252').decode(bytes)
  }
}

/** RFC 4180 CSV parser: quoted fields, doubled quotes, CRLF or LF, optional BOM. Pure. */
export function parseCsv(text: string, delimiter: CsvDelimiter = ','): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let i = 0
  let inQuotes = false
  if (text.charCodeAt(0) === 0xfeff) i = 1
  while (i < text.length) {
    const c = text[i]
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i += 2
          continue
        }
        inQuotes = false
        i++
        continue
      }
      field += c
      i++
      continue
    }
    if (c === '"') {
      inQuotes = true
      i++
      continue
    }
    if (c === delimiter) {
      row.push(field)
      field = ''
      i++
      continue
    }
    if (c === '\r' || c === '\n') {
      row.push(field)
      field = ''
      rows.push(row)
      row = []
      if (c === '\r' && text[i + 1] === '\n') i++
      i++
      continue
    }
    field += c
    i++
  }
  if (field !== '' || row.length > 0) {
    row.push(field)
    rows.push(row)
  }
  return rows.filter((r) => !(r.length === 1 && r[0] === ''))
}

/** Lower-case letters and digits only, accents dropped: "Código de respuesta" and "Größe (Bytes)" keep every letter. */
const norm = (s: string): string =>
  s.toLowerCase().replace(/ß/g, 'ss').normalize('NFD').replace(/[^a-z0-9]+/g, '')

/** Aliases per export field, normalised the same way as headers. First match wins. */
const ALIASES: Partial<Record<Field, string[]>> = {
  url: ['address', 'url', 'adresse', 'direccion', 'indirizzo'],
  finalUrl: ['redirecturi', 'redirecturl', 'umleitungsurl', 'urlderedirection'],
  statusCode: ['statuscode', 'codehttp', 'codigoderespuesta', 'codicedistato'],
  contentType: ['contenttype', 'content', 'inhaltstyp', 'typedecontenu', 'tipodecontenido', 'tipodicontenuto'],
  depth: ['crawldepth', 'depth', 'crawltiefe', 'crawlprofondeur'],
  indexable: ['indexability', 'indexierbarkeit', 'indexabilite', 'indexabilidad', 'indicizzabilita'],
  title: ['title1', 'title', 'titel1', 'titulo1', 'titolo1'],
  titleLength: ['title1length', 'titlelength'],
  metaDescription: ['metadescription1', 'metadescription'],
  metaLength: ['metadescription1length', 'metadescriptionlength1', 'metadescriptionlength'],
  canonical: ['canonicallinkelement1', 'canonicallinkelement', 'canonical', 'elementdelienenversioncanonique1'],
  htmlLang: ['language', 'htmllang', 'lang'],
  robotsMeta: ['metarobots1', 'metarobots'],
  xRobotsTag: ['xrobotstag1', 'xrobotstag', 'balisexrobots1'],
  wordCount: ['wordcount', 'wortanzahl', 'nombredemots', 'recuentodepalabras', 'conteggiodelleparole'],
  linksInternal: ['uniqueoutlinks', 'einzigartigeoutlinks', 'lienssortantsuniques', 'outlinks', 'lienssortants'],
  linksExternal: ['uniqueexternaloutlinks', 'einzigartigeexterneoutlinks', 'lienssortantsexternesuniques', 'externaloutlinks', 'externeoutlinks', 'lienssortantsexternes'],
  responseTimeMs: ['responsetime', 'antwortzeit', 'tempsdereponse'],
  byteSize: ['sizebytes', 'size', 'grossebytes', 'tailleoctets'],
  contentFingerprint: ['hash', 'hachage']
}
const H1_ALIASES = ['h11', 'h12', 'h1len1', 'h1len2']
const FETCH_ERROR_STATUSES = ['connection timeout', 'connection refused', 'connection error', 'no response', 'dns lookup failed', 'blocked by robots.txt']
const STATUS_TEXT_ALIASES = ['status', 'statut', 'respuesta', 'stato']
/** The Indexability column's yes, per interface language. */
const INDEXABLE_VALUES = ['indexable', 'indexierbar', 'indicizzabile']
/** An Internal export has 40 or more columns; a header this wide with no name we know is another language. */
const WIDE_HEADER = 20

function toInt(v: string | undefined): number | null {
  if (v === undefined) return null
  const t = v.trim()
  if (t === '') return null
  const n = Number(t.replace(/,/g, ''))
  return Number.isFinite(n) ? Math.round(n) : null
}

function toStr(v: string | undefined): string | null {
  if (v === undefined) return null
  const t = v.trim()
  return t === '' ? null : t
}

/** Seconds. The Frog writes the computer's decimal separator, so "0,173" is 0.173 (8 of 88 real exports). */
function toSeconds(v: string | undefined): number | null {
  const t = (v ?? '').trim().replace(',', '.')
  if (t === '') return null
  const n = Number(t)
  return Number.isFinite(n) ? n : null
}

/** Older versions write a title line ("Internal - All") above the header: one value, alone or padded by a spreadsheet. */
function isTitleLine(record: string[]): boolean {
  return record.filter((v) => v.trim() !== '').length === 1 && !record.some((h) => (ALIASES.url as string[]).includes(norm(h)))
}

/** Convert parsed CSV rows (header first) to a Crawl Cove export + mapping report. Pure. */
export function convertRows(rows: string[][], options: { auditRunId?: number; exportedAt?: string } = {}): ConvertResult {
  if (rows.length === 0) throw new Error('empty CSV: no header row')
  const top = rows.length > 1 && isTitleLine(rows[0]) ? 1 : 0
  const header = rows[top].map((h) => h.trim())
  const normHeader = header.map(norm)
  const col = (aliases: string[]): number => {
    for (const a of aliases) {
      const i = normHeader.indexOf(a)
      if (i !== -1) return i
    }
    return -1
  }
  const idx: Partial<Record<Field, number>> = {}
  const mapped: Partial<Record<Field, string>> = {}
  for (const [field, aliases] of Object.entries(ALIASES) as Array<[Field, string[]]>) {
    const i = col(aliases)
    if (i !== -1) {
      idx[field] = i
      mapped[field] = header[i]
    }
  }
  if (idx.url === undefined && header.length >= WIDE_HEADER) {
    throw new Error(`no Address/URL column found; got: ${header.slice(0, 8).join(', ')}, …. If Screaming Frog runs in another language, its column names are translated. Set it to English and export the crawl again (File → Export → Internal → All).`)
  }
  if (idx.url === undefined) throw new Error(`no Address/URL column found; got: ${header.slice(0, 8).join(', ')}${header.length > 8 ? ', …' : ''}. Export the Internal tab (File → Export → Internal → All).`)
  const statusTextIdx = col(STATUS_TEXT_ALIASES)
  const h1Idx = H1_ALIASES.slice(0, 2).map((a) => normHeader.indexOf(a)).filter((i) => i !== -1)
  const h1LenIdx = H1_ALIASES.slice(2).map((a) => normHeader.indexOf(a)).filter((i) => i !== -1)
  if (h1Idx.length > 0) mapped.h1Count = h1Idx.map((i) => header[i]).join(' + ')

  const notes: string[] = []
  if (mapped.contentFingerprint) {
    // The Frog's Hash is an MD5 of the response, not Crawl Cove's 64-bit
    // content fingerprint; the two are never comparable, so it is not carried.
    delete idx.contentFingerprint
    delete mapped.contentFingerprint
    notes.push('Hash ignored: Screaming Frog hashes the whole response (MD5); Crawl Cove fingerprints visible content (64-bit). Not comparable, left empty.')
  }
  const used = new Set<number>([...Object.values(idx), statusTextIdx, ...h1Idx, ...h1LenIdx].filter((i): i is number => i !== undefined && i !== -1))
  if (h1Idx.length > 0) notes.push(`h1Count is counted from the ${h1Idx.length} H1 column(s) the Frog exports, so it is capped at ${h1Idx.length}.`)
  if (mapped.finalUrl) notes.push('redirectHops is 1 when Redirect URI is set, else 0: the Internal export records one hop. Use the Frog\'s Redirect Chains report for full chains.')
  if (mapped.linksInternal) notes.push(`linksInternal reads ${mapped.linksInternal}; the Frog counts internal outlinks there and external ones separately.`)
  if (!['address', 'url'].includes(normHeader[idx.url])) notes.push('The column names in this file are not in English. A column that is not recognised is left null; set Screaming Frog to English and export again to bring every column across.')
  if (!mapped.htmlLang) notes.push('htmlLang: no Language column; enable Config → Spider → Extraction → Language, or leave null.')

  const pages: ExportPage[] = []
  const skipped: Array<{ line: number; reason: string }> = []
  const get = (row: string[], f: Field): string | undefined => (idx[f] === undefined ? undefined : row[idx[f] as number])
  rows.slice(top + 1).forEach((row, n) => {
    const line = top + n + 2
    if (row.length < header.length - 2) {
      skipped.push({ line, reason: `row has ${row.length} field(s), header has ${header.length}` })
      return
    }
    const url = toStr(get(row, 'url'))
    if (url === null) {
      skipped.push({ line, reason: 'empty Address' })
      return
    }
    if (!/^https?:\/\//i.test(url)) {
      skipped.push({ line, reason: `non-http address "${url.slice(0, 60)}"` })
      return
    }
    const statusCode = toInt(get(row, 'statusCode'))
    const rawStatusText = statusTextIdx === -1 ? '' : (row[statusTextIdx] ?? '').trim()
    // "Von robots.txt gesperrt", "Bloqué par robots.txt": one wording for whatever reads the export.
    const statusText = /\brobots\.txt\b/i.test(rawStatusText) ? 'Blocked by robots.txt' : rawStatusText
    const redirectTo = toStr(get(row, 'finalUrl'))
    const isRedirect = statusCode !== null && statusCode >= 300 && statusCode < 400
    const indexRaw = (get(row, 'indexable') ?? '').trim().toLowerCase()
    const robotsMeta = toStr(get(row, 'robotsMeta'))
    const xRobotsTag = toStr(get(row, 'xRobotsTag'))
    const noindex = saysNoindex(robotsMeta ?? '') || headerSaysNoindex(xRobotsTag ?? '')
    const indexable = indexRaw !== '' ? INDEXABLE_VALUES.includes(indexRaw) : statusCode === 200 && !noindex
    const fetchError = (statusCode === null || statusCode === 0) && statusText !== '' ? statusText : FETCH_ERROR_STATUSES.includes(statusText.toLowerCase()) ? statusText : null
    const responseSec = toSeconds(get(row, 'responseTimeMs'))
    const responseTimeMs = responseSec === null ? null : Math.round(responseSec * 1000)
    const title = toStr(get(row, 'title'))
    const metaDescription = toStr(get(row, 'metaDescription'))
    const h1Count = h1Idx.length === 0 ? null : h1Idx.filter((i) => (row[i] ?? '').trim() !== '').length
    pages.push({
      url,
      finalUrl: isRedirect && redirectTo !== null ? redirectTo : url,
      statusCode: statusCode === 0 ? null : statusCode,
      contentType: toStr(get(row, 'contentType')),
      depth: toInt(get(row, 'depth')),
      indexable,
      title,
      titleLength: title === null ? null : (toInt(get(row, 'titleLength')) ?? title.length),
      metaDescription,
      metaLength: metaDescription === null ? null : (toInt(get(row, 'metaLength')) ?? metaDescription.length),
      canonical: toStr(get(row, 'canonical')),
      htmlLang: toStr(get(row, 'htmlLang')),
      robotsMeta,
      xRobotsTag,
      h1Count,
      wordCount: toInt(get(row, 'wordCount')),
      linksInternal: toInt(get(row, 'linksInternal')),
      linksExternal: toInt(get(row, 'linksExternal')),
      imageCount: null,
      imagesMissingAlt: null,
      responseTimeMs,
      byteSize: toInt(get(row, 'byteSize')),
      rendered: false,
      redirectHops: isRedirect && redirectTo !== null ? 1 : 0,
      fetchError,
      schemaBlocks: 0,
      hreflangCount: 0,
      contentFingerprint: '',
      findingsCount: 0
    })
  })

  const ALL_FIELDS: Field[] = ['url', 'finalUrl', 'statusCode', 'contentType', 'depth', 'indexable', 'title', 'titleLength', 'metaDescription', 'metaLength', 'canonical', 'htmlLang', 'robotsMeta', 'xRobotsTag', 'h1Count', 'wordCount', 'linksInternal', 'linksExternal', 'imageCount', 'imagesMissingAlt', 'responseTimeMs', 'byteSize', 'rendered', 'redirectHops', 'fetchError', 'schemaBlocks', 'hreflangCount', 'contentFingerprint', 'findingsCount']
  const derived: Field[] = ['redirectHops', 'fetchError']
  const unmapped = ALL_FIELDS.filter((f) => !(f in mapped) && !derived.includes(f))
  notes.push('Always empty/default (no Internal-tab source): imageCount, imagesMissingAlt (Images tab), schemaBlocks (Structured Data tab), hreflangCount (Hreflang tab), rendered (per-crawl setting), findingsCount (Crawl Cove checks have not run).')
  const exportedAt = options.exportedAt ?? new Date().toISOString()
  return {
    export: { schemaVersion: '1.0.0', exportedAt, auditRunId: options.auditRunId ?? 1, runIncomplete: false, pageCount: pages.length, pages },
    mapping: { mapped, unmapped, ignoredColumns: header.filter((_, i) => !used.has(i)), rows: rows.length - 1 - top, skippedRows: skipped.length, skipped, notes }
  }
}

/** Convert CSV text, separated by commas, semicolons or tabs. Pure. */
export function convertCsv(text: string, options: { auditRunId?: number; exportedAt?: string } = {}): ConvertResult {
  const csv = sniffDelimiter(text)
  return convertRows(parseCsv(csv.text, csv.delimiter), options)
}

/** True when the bytes look like a Java-serialised .seospiderconfig (magic 0xACED). */
export function isJavaSerialised(buf: Uint8Array): boolean {
  return buf.length >= 2 && buf[0] === 0xac && buf[1] === 0xed
}
