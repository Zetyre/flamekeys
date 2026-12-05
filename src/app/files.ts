/** Reading files the user picks or drops, and handing files back. Nothing leaves the machine. */
import { binaryToBytes, bytesToBinary } from '../core/xml';

export function pickFiles(accept: string, multiple = false, directory = false): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.multiple = multiple;
    if (directory) { input.setAttribute('webkitdirectory', ''); input.multiple = true; }
    input.style.display = 'none';
    document.body.appendChild(input);
    let done = false;
    const finish = (files: File[]) => { if (done) return; done = true; input.remove(); resolve(files); };
    input.onchange = () => finish(Array.from(input.files ?? []));
    input.addEventListener('cancel', () => finish([]));
    input.click();
  });
}

export async function readBinaryFile(file: File): Promise<string> {
  return bytesToBinary(new Uint8Array(await file.arrayBuffer()));
}

export function download(name: string, data: Uint8Array | string, type = 'application/octet-stream'): void {
  const blob = new Blob([data as BlobPart], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function downloadBinary(name: string, binary: string): void {
  download(name, binaryToBytes(binary));
}

export function stem(fileName: string): string {
  return fileName.replace(/\.[^.]+$/, '');
}
