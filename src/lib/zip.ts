// A small ZIP writer for "Download the files": the files are a few small
// text files, so they're stored as they are (method 0, no compression) and
// need no library. Each file gets a CRC-32, names are marked UTF-8 (flag bit
// 11), and the central directory and its end record follow — what every
// unzip tool reads. No ZIP64, so it stops at 65,535 files or 4 GB.

const TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

/** CRC-32 (the one zip, PNG and gzip use). */
export function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < bytes.length; i++) c = TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

export interface ZipFile {
  /** where it goes, from the folder the zip is unpacked in: "shipyard-store/core.mjs" */
  path: string
  data: string | Uint8Array
}

/** Zip's own clock: local time in 2-second steps, counted from 1980. */
function dosTime(d: Date): { time: number; date: number } {
  const year = Math.min(2107, Math.max(1980, d.getFullYear()))
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  }
}

const UTF8_NAMES = 0x0800
// made on Unix (3) by version 2.0, so the file mode below is honoured: rw-r--r--
const MADE_BY = (3 << 8) | 20
const REGULAR_FILE = (0o100644 << 16) >>> 0

/** One .zip holding these files, stored uncompressed. Paths must stay inside the folder it's unpacked in. */
export function zip(files: ZipFile[], when = new Date()): Uint8Array<ArrayBuffer> {
  const utf8 = new TextEncoder()
  const { time, date } = dosTime(when)
  const local: Uint8Array[] = []
  const central: Uint8Array[] = []
  const seen = new Set<string>()
  let offset = 0
  for (const f of files) {
    // a path that climbs out (../) or starts at the root would land outside the repo when unpacked
    const parts = f.path.split('/')
    if (!f.path || f.path.startsWith('/') || f.path.includes('\\') || parts.some((p) => p === '' || p === '.' || p === '..')) {
      throw new Error(`“${f.path}” isn’t a file path inside the folder.`)
    }
    if (seen.has(f.path)) throw new Error(`Two files at ${f.path}.`)
    seen.add(f.path)
    const name = utf8.encode(f.path)
    const data = typeof f.data === 'string' ? utf8.encode(f.data) : f.data
    const crc = crc32(data)

    const head = new Uint8Array(30 + name.length)
    const h = new DataView(head.buffer)
    h.setUint32(0, 0x04034b50, true) // local file header
    h.setUint16(4, 20, true) // version needed to extract: 2.0
    h.setUint16(6, UTF8_NAMES, true)
    h.setUint16(8, 0, true) // stored
    h.setUint16(10, time, true)
    h.setUint16(12, date, true)
    h.setUint32(14, crc, true)
    h.setUint32(18, data.length, true) // compressed size = size
    h.setUint32(22, data.length, true)
    h.setUint16(26, name.length, true)
    h.setUint16(28, 0, true) // no extra field
    head.set(name, 30)

    const entry = new Uint8Array(46 + name.length)
    const e = new DataView(entry.buffer)
    e.setUint32(0, 0x02014b50, true) // central directory header
    e.setUint16(4, MADE_BY, true)
    e.setUint16(6, 20, true)
    e.setUint16(8, UTF8_NAMES, true)
    e.setUint16(10, 0, true)
    e.setUint16(12, time, true)
    e.setUint16(14, date, true)
    e.setUint32(16, crc, true)
    e.setUint32(20, data.length, true)
    e.setUint32(24, data.length, true)
    e.setUint16(28, name.length, true)
    // extra field, comment, disk number and internal attributes all 0
    e.setUint32(38, REGULAR_FILE, true)
    e.setUint32(42, offset, true) // where its local header starts
    entry.set(name, 46)

    local.push(head, data)
    central.push(entry)
    offset += head.length + data.length
  }
  const size = central.reduce((n, c) => n + c.length, 0)
  if (files.length > 0xffff || offset + size > 0xffffffff) throw new Error('Too much for one zip file.')

  const end = new Uint8Array(22)
  const z = new DataView(end.buffer)
  z.setUint32(0, 0x06054b50, true) // end of central directory
  // this disk and the directory's disk: both 0
  z.setUint16(8, files.length, true)
  z.setUint16(10, files.length, true)
  z.setUint32(12, size, true)
  z.setUint32(16, offset, true)
  // no comment

  const out = new Uint8Array(offset + size + end.length)
  let at = 0
  for (const part of [...local, ...central, end]) {
    out.set(part, at)
    at += part.length
  }
  return out
}
