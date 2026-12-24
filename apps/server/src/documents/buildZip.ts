import JSZip from "jszip";

import type { DocumentContent } from "@von/contracts";

/**
 * ZIP archives fold produced files together. `archiveMembers` carry either UTF-8 text or the
 * bytes of an already-built document (read from disk before this builder runs — builders never
 * touch the file system themselves). The archive stays as small as a document archive needs.
 */

export interface ArchiveMember {
  readonly name: string;
  readonly text?: string | undefined;
  readonly bytes?: Uint8Array | undefined;
}

export const buildZip = async (
  content: DocumentContent,
  members: ReadonlyArray<ArchiveMember>,
): Promise<Uint8Array> => {
  const zip = new JSZip();
  if (members.length === 0) {
    // An archive with nothing in it still says what it was: a manifest keeps it openable.
    zip.file("manifest.json", `${JSON.stringify({ title: content.title, files: [] }, null, 2)}\n`);
  }
  const used = new Set<string>();
  for (const member of members) {
    let name = member.name.length > 0 ? member.name : "file";
    for (let attempt = 2; used.has(name); attempt += 1) {
      const dot = name.lastIndexOf(".");
      name =
        dot > 0 ? `${name.slice(0, dot)} (${attempt})${name.slice(dot)}` : `${name} (${attempt})`;
    }
    used.add(name);
    if (member.text !== undefined) zip.file(name, member.text);
    else if (member.bytes !== undefined) zip.file(name, member.bytes);
  }
  const buffer = await zip.generateAsync({
    type: "nodebuffer",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  });
  return new Uint8Array(buffer);
};
