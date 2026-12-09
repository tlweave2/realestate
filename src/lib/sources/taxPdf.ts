// Runs scripts/parse_tax_list.py (python3 + pdfplumber, both in the Docker image) on a PDF.
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

export async function runTaxPdf(pdf: ArrayBuffer | Buffer, mode: "default" | "default_situs" | "auction" | "auto") {
  const dir = await mkdtemp(join(tmpdir(), "taxlist-"));
  try {
    const path = join(dir, "list.pdf");
    await writeFile(path, Buffer.isBuffer(pdf) ? pdf : Buffer.from(pdf));
    const { stdout } = await promisify(execFile)("python3", ["-I", join(process.cwd(), "scripts/parse_tax_list.py"), mode, path], { maxBuffer: 64 * 1024 * 1024, timeout: 300_000 });
    return stdout;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
