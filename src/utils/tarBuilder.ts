/**
 * Pure zero-dependency POSIX USTAR archive builder for bundling Fedora Flatpak files.
 */
export interface TarEntryInput {
  name: string;
  content: string | Uint8Array;
  mode?: number; // octal file mode, e.g. 0o644 or 0o755
}

function writeAscii(target: Uint8Array, offset: number, value: string, maxLength: number): void {
  const bytes = new TextEncoder().encode(value);
  const len = Math.min(bytes.length, maxLength);
  for (let i = 0; i < len; i += 1) {
    target[offset + i] = bytes[i];
  }
}

function writeOctal(target: Uint8Array, offset: number, value: number, width: number): void {
  const octal = value.toString(8).padStart(width - 1, '0');
  writeAscii(target, offset, `${octal}\0`, width);
}

export function createTarArchive(entries: TarEntryInput[]): Uint8Array {
  const blocks: Uint8Array[] = [];
  const mtime = Math.floor(Date.now() / 1000);

  for (const entry of entries) {
    const cleanName = entry.name.replace(/^\/+/, '').slice(0, 99);
    const data =
      typeof entry.content === 'string' ? new TextEncoder().encode(entry.content) : entry.content;

    const header = new Uint8Array(512);
    writeAscii(header, 0, cleanName, 100);
    writeOctal(header, 100, entry.mode ?? 0o644, 8);
    writeOctal(header, 108, 0, 8); // uid
    writeOctal(header, 116, 0, 8); // gid
    writeOctal(header, 124, data.length, 12); // size
    writeOctal(header, 136, mtime, 12); // mtime
    // Checksum field filled with 8 spaces prior to calculation
    for (let i = 148; i < 156; i += 1) {
      header[i] = 0x20;
    }
    header[156] = 0x30; // '0' regular file
    writeAscii(header, 257, 'ustar\0', 6);
    writeAscii(header, 263, '00', 2);
    writeAscii(header, 265, 'fedora', 32);
    writeAscii(header, 297, 'fedora', 32);

    let checksum = 0;
    for (let i = 0; i < 512; i += 1) {
      checksum += header[i];
    }
    const checksumStr = checksum.toString(8).padStart(6, '0');
    writeAscii(header, 148, `${checksumStr}\0 `, 8);

    blocks.push(header);

    if (data.length > 0) {
      const paddedLength = Math.ceil(data.length / 512) * 512;
      const body = new Uint8Array(paddedLength);
      body.set(data, 0);
      blocks.push(body);
    }
  }

  // Two 512-byte zero blocks mark end-of-archive in POSIX tar
  blocks.push(new Uint8Array(1024));

  const totalSize = blocks.reduce((acc, block) => acc + block.length, 0);
  const output = new Uint8Array(totalSize);
  let cursor = 0;
  for (const block of blocks) {
    output.set(block, cursor);
    cursor += block.length;
  }

  return output;
}
