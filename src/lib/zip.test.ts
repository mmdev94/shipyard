import assert from 'node:assert/strict'
import { test } from 'node:test'
import { crc32, zip } from './zip.ts'

const utf8 = new TextEncoder()
const text = new TextDecoder()

/** Reads a zip back the way unzip tools do: end record → central directory → each local header. */
function unzip(buf: Uint8Array) {
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  const end = buf.length - 22
  assert.equal(v.getUint32(end, true), 0x06054b50, 'ends with the end-of-directory record')
  const count = v.getUint16(end + 10, true)
  assert.equal(v.getUint16(end + 8, true), count, 'entries on this disk = entries in all')
  const size = v.getUint32(end + 12, true)
  let p = v.getUint32(end + 16, true)
  assert.equal(p + size, end, 'the directory sits right before the end record')
  const files = []
  for (let i = 0; i < count; i++) {
    assert.equal(v.getUint32(p, true), 0x02014b50)
    const flags = v.getUint16(p + 8, true)
    const method = v.getUint16(p + 10, true)
    const crc = v.getUint32(p + 16, true)
    const packed = v.getUint32(p + 20, true)
    const length = v.getUint32(p + 24, true)
    const n = v.getUint16(p + 28, true)
    const extra = v.getUint16(p + 30, true)
    const comment = v.getUint16(p + 32, true)
    const mode = v.getUint32(p + 38, true) >>> 16
    const at = v.getUint32(p + 42, true)
    const name = text.decode(buf.subarray(p + 46, p + 46 + n))
    // the local header says the same
    assert.equal(v.getUint32(at, true), 0x04034b50)
    assert.equal(v.getUint16(at + 6, true), flags)
    assert.equal(v.getUint32(at + 14, true), crc)
    assert.equal(v.getUint32(at + 18, true), packed)
    const ln = v.getUint16(at + 26, true)
    assert.equal(text.decode(buf.subarray(at + 30, at + 30 + ln)), name)
    const start = at + 30 + ln + v.getUint16(at + 28, true)
    const data = buf.subarray(start, start + packed)
    assert.equal(crc32(data), crc, `${name}: the stored CRC matches the bytes`)
    files.push({ name, flags, method, packed, length, mode, data: text.decode(data) })
    p += 46 + n + extra + comment
  }
  return files
}

test('CRC-32 check value: "123456789" → 0xCBF43926', () => {
  assert.equal(crc32(utf8.encode('123456789')), 0xcbf43926)
  assert.equal(crc32(new Uint8Array()), 0)
  assert.equal(crc32(utf8.encode('The quick brown fox jumps over the lazy dog')), 0x414fa339)
})

test('round trip: every file comes back at its path, byte for byte', () => {
  const files = [
    { path: 'shipyard-store/client.mjs', data: 'export const x = 1\n' },
    { path: 'store.config.json', data: '{\n  "app": "café"\n}\n' },
    { path: '.github/workflows/ms-computer.yml', data: 'name: Deploy to ms.computer\n' },
    { path: 'web/übung/leer.txt', data: '' },
    { path: 'bytes.bin', data: new Uint8Array([0, 255, 10, 13]) },
  ]
  const out = unzip(zip(files, new Date(2026, 11, 5, 14, 30, 10)))
  assert.deepEqual(
    out.map((f) => f.name),
    files.map((f) => f.path),
  )
  for (const [i, f] of out.entries()) {
    const want = files[i].data
    assert.equal(f.data, typeof want === 'string' ? want : text.decode(want))
    assert.equal(f.method, 0, 'stored, not compressed')
    assert.equal(f.packed, f.length)
    assert.equal(f.flags & 0x0800, 0x0800, 'names are marked UTF-8')
    assert.equal(f.mode, 0o100644, 'a plain file, rw-r--r--')
  }
})

test('the date and time are the zip clock’s (2-second steps)', () => {
  const buf = zip([{ path: 'a.txt', data: 'a' }], new Date(2026, 11, 5, 14, 30, 11))
  const v = new DataView(buf.buffer)
  const time = v.getUint16(10, true)
  const date = v.getUint16(12, true)
  assert.deepEqual([time >> 11, (time >> 5) & 63, (time & 31) * 2], [14, 30, 10])
  assert.deepEqual([(date >> 9) + 1980, (date >> 5) & 15, date & 31], [2026, 12, 5])
})

test('an empty zip is just the end record', () => {
  const buf = zip([])
  assert.equal(buf.length, 22)
  assert.deepEqual(unzip(buf), [])
})

test('paths that would land outside the folder are refused', () => {
  for (const path of ['', '/etc/passwd', '../up.txt', 'a/../../b', 'a//b', './a', 'a\\b', 'dir/']) {
    assert.throws(() => zip([{ path, data: 'x' }]), /isn’t a file path/, path)
  }
  assert.throws(() => zip([{ path: 'a', data: '1' }, { path: 'a', data: '2' }]), /Two files at a/)
})
